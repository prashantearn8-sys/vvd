/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect, useCallback, useMemo } from "react";
import {
  FolderOpen,
  Zap,
  AlignLeft,
  Table as TableIcon,
  Image as ImageIcon,
} from "lucide-react";
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import { formatBytes, yieldFrame } from "../utils/imageProcessor";
import { saveFile } from "../utils/db";
import { sanitizeFilename } from "../utils/sanitizer";
import { useToast } from "../context/ToastContext";
import { useFileDrop } from "../context/FileDropContext";
import { logger } from "../utils/logger";
import ModuleIconBadge from "./ModuleIconBadge";
import {
  BorderSpec,
  DocColor,
  DocImage,
  DocParagraph,
  DocRun,
  DocTable,
  DocTableCell,
  ParsedWordDocument,
  computeTableColumnWidths,
  parseWordDocumentRich,
} from "../utils/docxParser";

interface WordToPdfViewProps {
  onSuccess: () => void;
  initialFile?: File | null;
}

type PageSizePreset = "A4" | "LETTER";
type OrientationPreset = "AUTO" | "PORTRAIT" | "LANDSCAPE";
type MarginPreset = "COMPACT" | "NORMAL" | "WIDE";
type FontScalePreset = "SMALL" | "MEDIUM" | "LARGE";

const PAGE_DIMENSIONS: Record<PageSizePreset, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  LETTER: { width: 612, height: 792 },
};

const MARGIN_VALUES: Record<MarginPreset, number> = {
  COMPACT: 32,
  NORMAL: 48,
  WIDE: 68,
};

const FONT_SCALE_MULTIPLIER: Record<FontScalePreset, number> = {
  SMALL: 0.9,
  MEDIUM: 1.0,
  LARGE: 1.15,
};

interface EmbeddedFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}

interface WrappedSegment {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  fontSize: number;
  color: DocColor;
  width: number;
}

interface WrappedLine {
  segments: WrappedSegment[];
  plainText: string;
  totalWidth: number;
  maxFontSize: number;
  lineHeight: number;
  hasNonWinAnsi: boolean;
  align: DocParagraph["align"];
  indentX: number;
  spaceAfterLine: number;
}

const DEFAULT_TEXT_COLOR: DocColor = { r: 0.08, g: 0.08, b: 0.08, hex: "#141414" };

/**
 * Normalizes invisible / control / whitespace characters while keeping
 * all valid WinAnsi and Unicode symbols intact.
 */
function cleanTextForPdf(text: string): string {
  return text
    .replace(/\u00A0/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, "--")
    .replace(/\u2026/g, "...")
    .replace(/\t/g, "    ")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
}

function selectFont(fonts: EmbeddedFonts, bold: boolean, italic: boolean): PDFFont {
  if (bold && italic) return fonts.boldItalic;
  if (bold) return fonts.bold;
  if (italic) return fonts.italic;
  return fonts.regular;
}

function canEncodeInFont(font: PDFFont, text: string): boolean {
  if (!text) return true;
  try {
    font.encodeText(text);
    return true;
  } catch {
    return false;
  }
}

let sharedMeasureCanvas: HTMLCanvasElement | null = null;
function measureTextAccurate(
  text: string,
  font: PDFFont,
  fontSize: number,
  bold: boolean,
  italic: boolean
): { width: number; winAnsi: boolean } {
  if (!text) return { width: 0, winAnsi: true };
  if (canEncodeInFont(font, text)) {
    try {
      return { width: font.widthOfTextAtSize(text, fontSize), winAnsi: true };
    } catch {
      // fall through to canvas measurement
    }
  }
  if (!sharedMeasureCanvas) {
    sharedMeasureCanvas = document.createElement("canvas");
  }
  const ctx = sharedMeasureCanvas.getContext("2d");
  if (ctx) {
    ctx.font = `${italic ? "italic " : ""}${bold ? "bold " : ""}${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    return { width: ctx.measureText(text).width, winAnsi: false };
  }
  return { width: text.length * fontSize * 0.58, winAnsi: false };
}

/**
 * Wraps a DocParagraph (with mixed bold/italic/color runs) strictly within `availWidth`
 * so text NEVER overflows or gets truncated inside a table cell or page column.
 */
function wrapParagraphRuns(
  para: DocParagraph,
  availWidth: number,
  defaultFontSize: number,
  scaleMult: number,
  fonts: EmbeddedFonts,
  isInTable: boolean,
  overrideBold?: boolean,
  overrideColor?: DocColor
): WrappedLine[] {
  const safeAvail = Math.max(12, availWidth);
  const runsSource: DocRun[] =
    para.runs && para.runs.length > 0
      ? para.runs
      : [
          {
            text: para.text,
            bold: Boolean(para.bold),
            italic: Boolean(para.italic),
            underline: false,
            strike: false,
            fontSizePt: para.fontSizePt,
            color: para.color,
          },
        ];

  // Build normalized token stream preserving run formatting
  interface StyledToken {
    text: string;
    isSpace: boolean;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    fontSize: number;
    color: DocColor;
    font: PDFFont;
  }

  const tokens: StyledToken[] = [];

  if (para.listMarker) {
    const markerSize = Math.max(6.5, Math.min(28, (para.fontSizePt || defaultFontSize) * scaleMult));
    const markerBold = Boolean(overrideBold || para.bold);
    tokens.push({
      text: cleanTextForPdf(para.listMarker),
      isSpace: false,
      bold: markerBold,
      italic: false,
      underline: false,
      strike: false,
      fontSize: markerSize,
      color: para.color || overrideColor || DEFAULT_TEXT_COLOR,
      font: selectFont(fonts, markerBold, false),
    });
  }

  for (const run of runsSource) {
    const cleaned = cleanTextForPdf(run.text);
    if (!cleaned) continue;
    const rawPt = isInTable
      ? Math.min(run.fontSizePt || para.fontSizePt || defaultFontSize, 13)
      : run.fontSizePt || para.fontSizePt || defaultFontSize;
    const fontSize = Math.max(6.5, Math.round(rawPt * scaleMult * 10) / 10);
    const bold = Boolean(run.bold || overrideBold);
    const italic = Boolean(run.italic);
    const color = run.color || overrideColor || para.color || DEFAULT_TEXT_COLOR;
    const font = selectFont(fonts, bold, italic);

    // Split into alternating non-space words and whitespace chunks
    const parts = cleaned.match(/\S+|\s+/g) || [];
    for (const part of parts) {
      tokens.push({
        text: part,
        isSpace: /^\s+$/.test(part),
        bold,
        italic,
        underline: Boolean(run.underline),
        strike: Boolean(run.strike),
        fontSize,
        color,
        font,
      });
    }
  }

  if (tokens.length === 0) return [];

  const lines: WrappedLine[] = [];
  let curSegments: WrappedSegment[] = [];
  let curWidth = 0;
  let curMaxFont = defaultFontSize * scaleMult;
  let curNonWinAnsi = false;

  const pushSegmentToCurrentLine = (
    text: string,
    tok: StyledToken,
    width: number,
    winAnsi: boolean
  ) => {
    if (!winAnsi) curNonWinAnsi = true;
    if (tok.fontSize > curMaxFont) curMaxFont = tok.fontSize;
    const prev = curSegments[curSegments.length - 1];
    if (
      prev &&
      prev.bold === tok.bold &&
      prev.italic === tok.italic &&
      prev.underline === tok.underline &&
      prev.strike === tok.strike &&
      prev.fontSize === tok.fontSize &&
      prev.color.hex === tok.color.hex
    ) {
      prev.text += text;
      prev.width += width;
    } else {
      curSegments.push({
        text,
        bold: tok.bold,
        italic: tok.italic,
        underline: tok.underline,
        strike: tok.strike,
        fontSize: tok.fontSize,
        color: tok.color,
        width,
      });
    }
    curWidth += width;
  };

  const commitCurrentLine = (isLastOfParagraph: boolean) => {
    // Trim trailing whitespace on wrapped lines
    while (curSegments.length > 0) {
      const last = curSegments[curSegments.length - 1];
      if (/^\s+$/.test(last.text)) {
        curWidth -= last.width;
        curSegments.pop();
      } else {
        const trimmed = last.text.replace(/\s+$/, "");
        if (trimmed.length !== last.text.length) {
          const m = measureTextAccurate(
            trimmed,
            selectFont(fonts, last.bold, last.italic),
            last.fontSize,
            last.bold,
            last.italic
          );
          curWidth = Math.max(0, curWidth - (last.width - m.width));
          last.text = trimmed;
          last.width = m.width;
        }
        break;
      }
    }

    if (curSegments.length === 0) {
      curWidth = 0;
      curMaxFont = defaultFontSize * scaleMult;
      curNonWinAnsi = false;
      return;
    }

    const lineMult = isInTable ? 1.32 : 1.42;
    lines.push({
      segments: curSegments,
      plainText: curSegments.map((s) => s.text).join(""),
      totalWidth: curWidth,
      maxFontSize: curMaxFont,
      lineHeight: Math.max(8, curMaxFont * lineMult),
      hasNonWinAnsi: curNonWinAnsi,
      align: para.align || "left",
      indentX: 0,
      spaceAfterLine: isLastOfParagraph ? (isInTable ? 2.5 : para.spaceAfterPt ?? 5) : 0,
    });

    curSegments = [];
    curWidth = 0;
    curMaxFont = defaultFontSize * scaleMult;
    curNonWinAnsi = false;
  };

  for (const tok of tokens) {
    // Skip leading whitespace at the start of a wrapped line
    if (tok.isSpace && curSegments.length === 0) continue;

    const measured = measureTextAccurate(
      tok.text,
      tok.font,
      tok.fontSize,
      tok.bold,
      tok.italic
    );

    if (curWidth + measured.width <= safeAvail + 0.5) {
      pushSegmentToCurrentLine(tok.text, tok, measured.width, measured.winAnsi);
      continue;
    }

    if (tok.isSpace) {
      // Space pushed past width -> wrap line and drop the space
      commitCurrentLine(false);
      continue;
    }

    // Word does not fit on current line
    if (curSegments.length > 0) {
      commitCurrentLine(false);
    }

    // Check if the single word itself fits on a fresh line
    if (measured.width <= safeAvail + 0.5) {
      pushSegmentToCurrentLine(tok.text, tok, measured.width, measured.winAnsi);
    } else {
      // Hard-break long unbreakable word (URL / code / narrow column) character by character
      let chunk = "";
      let chunkWidth = 0;
      let chunkWinAnsi = true;
      for (const ch of Array.from(tok.text)) {
        const cm = measureTextAccurate(ch, tok.font, tok.fontSize, tok.bold, tok.italic);
        if (chunk.length > 0 && chunkWidth + cm.width > safeAvail + 0.5) {
          pushSegmentToCurrentLine(chunk, tok, chunkWidth, chunkWinAnsi);
          commitCurrentLine(false);
          chunk = ch;
          chunkWidth = cm.width;
          chunkWinAnsi = cm.winAnsi;
        } else {
          chunk += ch;
          chunkWidth += cm.width;
          if (!cm.winAnsi) chunkWinAnsi = false;
        }
      }
      if (chunk.length > 0) {
        pushSegmentToCurrentLine(chunk, tok, chunkWidth, chunkWinAnsi);
      }
    }
  }

  commitCurrentLine(true);
  return lines;
}

/**
 * Draws a single border segment on a PDFPage supporting single, double, dashed, and dotted styles.
 */
function drawPdfBorderSegment(
  page: PDFPage,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  spec: BorderSpec | undefined
) {
  if (!spec || !spec.visible || spec.widthPt <= 0) return;
  const col = rgb(spec.color.r, spec.color.g, spec.color.b);
  const dashArray =
    spec.style === "dashed"
      ? [3, 2]
      : spec.style === "dotted"
      ? [1, 1.5]
      : undefined;

  if (spec.style === "double") {
    const isHoriz = Math.abs(y1 - y2) < 0.01;
    const offset = Math.max(0.8, spec.widthPt * 0.7);
    const thin = Math.max(0.4, spec.widthPt * 0.55);
    if (isHoriz) {
      page.drawLine({ start: { x: x1, y: y1 + offset / 2 }, end: { x: x2, y: y2 + offset / 2 }, thickness: thin, color: col });
      page.drawLine({ start: { x: x1, y: y1 - offset / 2 }, end: { x: x2, y: y2 - offset / 2 }, thickness: thin, color: col });
    } else {
      page.drawLine({ start: { x: x1 - offset / 2, y: y1 }, end: { x: x2 - offset / 2, y: y2 }, thickness: thin, color: col });
      page.drawLine({ start: { x: x1 + offset / 2, y: y1 }, end: { x: x2 + offset / 2, y: y2 }, thickness: thin, color: col });
    }
    return;
  }

  page.drawLine({
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
    thickness: spec.widthPt,
    color: col,
    dashArray,
  });
}

export default function WordToPdfView({ onSuccess, initialFile }: WordToPdfViewProps) {
  const { showToast } = useToast();
  const { registerDropHandler } = useFileDrop();

  const [file, setFile] = useState<File | null>(null);
  const [parsedDoc, setParsedDoc] = useState<ParsedWordDocument | null>(null);
  const [pageSize, setPageSize] = useState<PageSizePreset>("A4");
  const [orientation, setOrientation] = useState<OrientationPreset>("AUTO");
  const [marginPreset, setMarginPreset] = useState<MarginPreset>("NORMAL");
  const [fontScale, setFontScale] = useState<FontScalePreset>("MEDIUM");
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressMsg, setProgressMsg] = useState<string>("");
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const blocks = parsedDoc?.blocks || [];

  const handleLoadWordFile = useCallback(
    async (selectedFile: File) => {
      const lower = selectedFile.name.toLowerCase();
      const isSupported =
        lower.endsWith(".docx") ||
        lower.endsWith(".doc") ||
        lower.endsWith(".rtf") ||
        lower.endsWith(".txt") ||
        selectedFile.type.includes("word") ||
        selectedFile.type.includes("officedocument") ||
        selectedFile.type === "text/plain";

      if (!isSupported) {
        showToast(
          `Unsupported file: ${selectedFile.name}. Please select a Word (.docx, .doc, .rtf) or text document.`,
          "error"
        );
        return;
      }

      setFile(selectedFile);
      setIsParsing(true);
      try {
        await yieldFrame();
        const extracted = await parseWordDocumentRich(selectedFile);
        setParsedDoc(extracted);
        showToast(
          `Loaded "${selectedFile.name}" (${extracted.blocks.length} blocks parsed).`,
          "success"
        );
      } catch (err: any) {
        logger.error("Word parse error:", err);
        showToast(`Could not parse Word file: ${err?.message || err}`, "error");
        setFile(null);
        setParsedDoc(null);
      } finally {
        setIsParsing(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (initialFile) {
      handleLoadWordFile(initialFile);
    }
  }, [initialFile, handleLoadWordFile]);

  useEffect(() => {
    return registerDropHandler((files) => {
      const first = files[0];
      if (first) {
        handleLoadWordFile(first);
        return true;
      }
      return false;
    });
  }, [registerDropHandler, handleLoadWordFile]);

  const stats = useMemo(() => {
    let paragraphs = 0;
    let words = 0;
    let tables = 0;
    let images = 0;

    for (const b of blocks) {
      if (b.type === "paragraph") {
        paragraphs++;
        words += b.text.trim().split(/\s+/).filter(Boolean).length;
      } else if (b.type === "table") {
        tables++;
        for (const r of b.rows) {
          for (const c of r.cells) {
            if (c.isMergedContinuation) continue;
            for (const p of c.paragraphs) {
              words += p.text.trim().split(/\s+/).filter(Boolean).length;
            }
            images += c.images.length;
          }
        }
      } else if (b.type === "image") {
        images++;
      }
    }

    return { paragraphs, words, tables, images };
  }, [blocks]);

  const handleReset = () => {
    setFile(null);
    setParsedDoc(null);
    setIsParsing(false);
    setIsProcessing(false);
    setProgressMsg("");
  };

  const handleConvertToPdf = async () => {
    if (!file || !parsedDoc || blocks.length === 0 || isProcessing) return;

    setIsProcessing(true);
    setProgressMsg("INITIALIZING_PDF_TYPESETTER...");

    try {
      await yieldFrame();

      const pdfDoc = await PDFDocument.create();
      const fonts: EmbeddedFonts = {
        regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
        bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
        italic: await pdfDoc.embedFont(StandardFonts.HelveticaOblique),
        boldItalic: await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique),
      };

      const baseDims = PAGE_DIMENSIONS[pageSize];
      const effectiveOrientation: "portrait" | "landscape" =
        orientation === "AUTO"
          ? parsedDoc.pageSetup.orientation
          : orientation === "LANDSCAPE"
          ? "landscape"
          : "portrait";

      const pageW = effectiveOrientation === "landscape" ? baseDims.height : baseDims.width;
      const pageH = effectiveOrientation === "landscape" ? baseDims.width : baseDims.height;
      const margin = MARGIN_VALUES[marginPreset];
      const scaleMult = FONT_SCALE_MULTIPLIER[fontScale];
      const maxContentWidth = pageW - margin * 2;
      const usablePageHeight = pageH - margin * 2;

      let currentPage = pdfDoc.addPage([pageW, pageH]);
      let cursorY = pageH - margin;

      const addNewPage = () => {
        currentPage = pdfDoc.addPage([pageW, pageH]);
        cursorY = pageH - margin;
      };

      const ensureSpace = (neededHeight: number) => {
        if (cursorY - neededHeight < margin) {
          addNewPage();
        }
      };

      // Cache embedded images so repeated logos/icons embed only once
      const embeddedImgCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();
      const getEmbeddedPdfImage = async (img: DocImage) => {
        const key = `${img.mimeType}_${img.bytes.length}_${img.width}x${img.height}_${img.dataUrl.slice(0, 48)}`;
        const cached = embeddedImgCache.get(key);
        if (cached) return cached;
        const embedded =
          img.mimeType === "image/png"
            ? await pdfDoc.embedPng(img.bytes)
            : await pdfDoc.embedJpg(img.bytes);
        embeddedImgCache.set(key, embedded);
        return embedded;
      };

      /**
       * Renders a line with non-WinAnsi Unicode glyphs (e.g. ₹, Hindi, Arabic, CJK, symbols)
       * onto a transparent high-DPI canvas and embeds it cleanly at exact position & alignment.
       */
      const drawUnicodeLineOnPage = async (
        page: PDFPage,
        line: WrappedLine,
        boxX: number,
        boxWidth: number,
        baselineY: number
      ) => {
        const dpiScale = 3.0;
        const canvasW = Math.max(24, Math.ceil(boxWidth * dpiScale));
        const canvasH = Math.max(18, Math.ceil(line.lineHeight * 1.15 * dpiScale));
        const canvas = document.createElement("canvas");
        canvas.width = canvasW;
        canvas.height = canvasH;
        const ctx = canvas.getContext("2d");

        if (ctx) {
          ctx.clearRect(0, 0, canvasW, canvasH);
          ctx.scale(dpiScale, dpiScale);
          ctx.textBaseline = "alphabetic";

          // Compute accurate line width in canvas coordinates for alignment
          let measuredTotal = 0;
          const segWidths: number[] = [];
          for (const seg of line.segments) {
            ctx.font = `${seg.italic ? "italic " : ""}${seg.bold ? "bold " : ""}${seg.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
            const w = ctx.measureText(seg.text).width;
            segWidths.push(w);
            measuredTotal += w;
          }

          let drawX = 0;
          if (line.align === "center") {
            drawX = Math.max(0, (boxWidth - measuredTotal) / 2);
          } else if (line.align === "right") {
            drawX = Math.max(0, boxWidth - measuredTotal);
          }

          const baselineOffsetCanvas = line.maxFontSize * 1.05;
          for (let i = 0; i < line.segments.length; i++) {
            const seg = line.segments[i];
            ctx.font = `${seg.italic ? "italic " : ""}${seg.bold ? "bold " : ""}${seg.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
            ctx.fillStyle = seg.color.hex;
            ctx.fillText(seg.text, drawX, baselineOffsetCanvas);
            if (seg.underline) {
              ctx.fillRect(drawX, baselineOffsetCanvas + 1.2, segWidths[i], Math.max(0.6, seg.fontSize * 0.06));
            }
            if (seg.strike) {
              ctx.fillRect(drawX, baselineOffsetCanvas - seg.fontSize * 0.3, segWidths[i], Math.max(0.6, seg.fontSize * 0.06));
            }
            drawX += segWidths[i];
          }
        }

        const pngBlob: Blob = await new Promise((res, rej) =>
          canvas.toBlob((b) => (b ? res(b) : rej(new Error("Canvas line export failed"))), "image/png")
        );
        canvas.width = 0;
        canvas.height = 0;

        const pngBytes = await pngBlob.arrayBuffer();
        const embeddedPng = await pdfDoc.embedPng(pngBytes);
        const drawH = line.lineHeight * 1.15;
        page.drawImage(embeddedPng, {
          x: boxX,
          y: baselineY - (drawH - line.maxFontSize * 1.05),
          width: boxWidth,
          height: drawH,
        });
      };

      /**
       * Draws a wrapped line (vector Helvetica when WinAnsi-safe, transparent high-DPI PNG otherwise)
       * at exact horizontal alignment inside [boxX, boxX + boxWidth].
       */
      const drawWrappedLine = async (
        page: PDFPage,
        line: WrappedLine,
        boxX: number,
        boxWidth: number,
        baselineY: number
      ) => {
        if (line.segments.length === 0) return;
        if (line.hasNonWinAnsi) {
          await drawUnicodeLineOnPage(page, line, boxX, boxWidth, baselineY);
          return;
        }

        let startX = boxX;
        if (line.align === "center") {
          startX = boxX + Math.max(0, (boxWidth - line.totalWidth) / 2);
        } else if (line.align === "right") {
          startX = boxX + Math.max(0, boxWidth - line.totalWidth);
        }

        let xCursor = startX;
        for (const seg of line.segments) {
          const activeFont = selectFont(fonts, seg.bold, seg.italic);
          const col = rgb(seg.color.r, seg.color.g, seg.color.b);
          page.drawText(seg.text, {
            x: xCursor,
            y: baselineY,
            size: seg.fontSize,
            font: activeFont,
            color: col,
          });
          if (seg.underline) {
            page.drawLine({
              start: { x: xCursor, y: baselineY - 1.5 },
              end: { x: xCursor + seg.width, y: baselineY - 1.5 },
              thickness: Math.max(0.5, seg.fontSize * 0.06),
              color: col,
            });
          }
          if (seg.strike) {
            page.drawLine({
              start: { x: xCursor, y: baselineY + seg.fontSize * 0.3 },
              end: { x: xCursor + seg.width, y: baselineY + seg.fontSize * 0.3 },
              thickness: Math.max(0.5, seg.fontSize * 0.06),
              color: col,
            });
          }
          xCursor += seg.width;
        }
      };

      /**
       * Full-fidelity OpenXML Table Renderer:
       * - True column widths from tblGrid / tcW / content-proportional
       * - Full colSpan (gridSpan) & rowSpan (vMerge) layout & height distribution
       * - Dynamic multi-line wrapping (zero truncation, zero overflow)
       * - Full cell shading, edge-by-edge borders, vertical/horizontal alignment, cell images
       * - Automatic repeating header rows across page breaks & clean pagination
       */
      const renderTableBlock = async (table: DocTable) => {
        const colWidths = computeTableColumnWidths(table, maxContentWidth);
        const totalTableWidth = colWidths.reduce((a, b) => a + b, 0);

        let tableStartX = margin;
        if (table.align === "center") {
          tableStartX = margin + Math.max(0, (maxContentWidth - totalTableWidth) / 2);
        } else if (table.align === "right") {
          tableStartX = margin + Math.max(0, maxContentWidth - totalTableWidth);
        }

        const colOffsets: number[] = [];
        let accX = tableStartX;
        for (let c = 0; c < colWidths.length; c++) {
          colOffsets.push(accX);
          accX += colWidths[c];
        }

        const getSpannedWidth = (colIndex: number, colSpan: number): number => {
          let w = 0;
          const end = Math.min(colWidths.length, colIndex + colSpan);
          for (let c = colIndex; c < end; c++) w += colWidths[c];
          return Math.max(12, w);
        };

        interface PreparedCellLayout {
          cell: DocTableCell;
          cellX: number;
          cellW: number;
          padTop: number;
          padBottom: number;
          padLeft: number;
          padRight: number;
          lines: WrappedLine[];
          imageDims: Array<{ img: DocImage; drawW: number; drawH: number }>;
          contentHeight: number;
          neededHeight: number;
        }

        const preparedRows: PreparedCellLayout[][] = [];
        const baseCellFontSize = 9.5;

        // Pass 1: Wrap every cell's paragraphs & measure cell images
        for (let rIdx = 0; rIdx < table.rows.length; rIdx++) {
          const row = table.rows[rIdx];
          const prepCells: PreparedCellLayout[] = [];

          for (const cell of row.cells) {
            const cellW = getSpannedWidth(cell.colIndex, cell.colSpan);
            const cellX = colOffsets[cell.colIndex] ?? tableStartX;
            const padTop = cell.margins?.top ?? table.defaultMargins.top;
            const padBottom = cell.margins?.bottom ?? table.defaultMargins.bottom;
            const padLeft = cell.margins?.left ?? table.defaultMargins.left;
            const padRight = cell.margins?.right ?? table.defaultMargins.right;

            if (cell.isMergedContinuation) {
              prepCells.push({
                cell,
                cellX,
                cellW,
                padTop,
                padBottom,
                padLeft,
                padRight,
                lines: [],
                imageDims: [],
                contentHeight: 0,
                neededHeight: 0,
              });
              continue;
            }

            const innerW = Math.max(8, cellW - padLeft - padRight);
            const allLines: WrappedLine[] = [];

            for (let pIdx = 0; pIdx < cell.paragraphs.length; pIdx++) {
              const p = cell.paragraphs[pIdx];
              const wrapped = wrapParagraphRuns(
                p,
                innerW,
                baseCellFontSize,
                scaleMult,
                fonts,
                true,
                cell.isHeaderCell && !p.runs.some((r) => r.bold === false),
                cell.textColorOverride
              );
              // Don't add extra trailing space after the final paragraph in a cell
              if (pIdx === cell.paragraphs.length - 1 && wrapped.length > 0) {
                wrapped[wrapped.length - 1].spaceAfterLine = 0;
              }
              allLines.push(...wrapped);
            }

            const imageDims: Array<{ img: DocImage; drawW: number; drawH: number }> = [];
            let imagesTotalH = 0;
            for (const cImg of cell.images) {
              const natW = cImg.displayWidthPt || cImg.width * 0.5;
              const natH = cImg.displayHeightPt || cImg.height * 0.5;
              const maxH = Math.min(180, usablePageHeight * 0.4);
              const ratio = Math.min(1, innerW / Math.max(1, natW), maxH / Math.max(1, natH));
              const drawW = Math.max(8, natW * ratio);
              const drawH = Math.max(8, natH * ratio);
              imageDims.push({ img: cImg, drawW, drawH });
              imagesTotalH += drawH + 3;
            }

            const textTotalH = allLines.reduce(
              (sum, l) => sum + l.lineHeight + l.spaceAfterLine,
              0
            );
            const contentHeight = textTotalH + imagesTotalH;
            const minLineFallback = Math.round(13 * scaleMult);
            const neededHeight = Math.max(minLineFallback, contentHeight) + padTop + padBottom;

            prepCells.push({
              cell,
              cellX,
              cellW,
              padTop,
              padBottom,
              padLeft,
              padRight,
              lines: allLines,
              imageDims,
              contentHeight,
              neededHeight,
            });
          }

          preparedRows.push(prepCells);
        }

        // Pass 2: Compute row heights (single-row cells first, then distribute vMerge rowSpan height)
        const rowHeights = table.rows.map((row) => {
          const baseMin = Math.round(16 * scaleMult);
          const specified = row.exactHeightPt ?? row.minHeightPt ?? 0;
          return Math.max(baseMin, specified);
        });

        for (let rIdx = 0; rIdx < preparedRows.length; rIdx++) {
          for (const pc of preparedRows[rIdx]) {
            if (!pc.cell.isMergedContinuation && pc.cell.rowSpan <= 1) {
              if (pc.neededHeight > rowHeights[rIdx]) {
                rowHeights[rIdx] = pc.neededHeight;
              }
            }
          }
        }

        // Distribute vertically merged cells (rowSpan > 1) so content never overflows
        for (let rIdx = 0; rIdx < preparedRows.length; rIdx++) {
          for (const pc of preparedRows[rIdx]) {
            if (!pc.cell.isMergedContinuation && pc.cell.rowSpan > 1) {
              const endRow = Math.min(table.rows.length - 1, rIdx + pc.cell.rowSpan - 1);
              let spanH = 0;
              for (let rr = rIdx; rr <= endRow; rr++) spanH += rowHeights[rr];
              if (pc.neededHeight > spanH) {
                rowHeights[endRow] += pc.neededHeight - spanH;
              }
            }
          }
        }

        // Identify repeating header row indices at the top of the table
        const headerRowIndices: number[] = [];
        for (let r = 0; r < Math.min(3, table.rows.length); r++) {
          if (table.rows[r].isHeader) {
            headerRowIndices.push(r);
          } else {
            break;
          }
        }
        const totalHeaderHeight = headerRowIndices.reduce((s, idx) => s + rowHeights[idx], 0);
        const canRepeatHeaders =
          headerRowIndices.length > 0 && totalHeaderHeight < usablePageHeight * 0.35;

        // Check if table has ANY explicit shading or header styling; if not and row 0 is tblHeader, apply subtle header fill
        const tableHasAnyShading = table.rows.some((r) => r.cells.some((c) => Boolean(c.shading)));

        // Helper to draw a contiguous slice of table rows [sliceStart .. sliceEnd] onto currentPage
        const drawTableSlice = async (
          sliceIndices: number[],
          isSliceTopOfTable: boolean,
          isSliceBottomOfTable: boolean
        ) => {
          const sliceRowTopYs = new Map<number, number>();
          let y = cursorY;
          for (const rIdx of sliceIndices) {
            sliceRowTopYs.set(rIdx, y);
            y -= rowHeights[rIdx];
          }
          const sliceSet = new Set(sliceIndices);
          const firstSliceRow = sliceIndices[0];
          const lastSliceRow = sliceIndices[sliceIndices.length - 1];

          // 1. Draw cell backgrounds & content
          for (const rIdx of sliceIndices) {
            const rowTopY = sliceRowTopYs.get(rIdx)!;
            for (const pc of preparedRows[rIdx]) {
              const cell = pc.cell;
              if (cell.isMergedContinuation) continue;

              // Calculate visible vertical height of this cell within the current page slice
              const cellEndRow = Math.min(table.rows.length - 1, rIdx + cell.rowSpan - 1);
              let drawH = 0;
              for (let rr = rIdx; rr <= cellEndRow; rr++) {
                if (sliceSet.has(rr)) {
                  drawH += rowHeights[rr];
                }
              }
              if (drawH <= 0) continue;

              const cellBottomY = rowTopY - drawH;

              // Cell background fill
              let fillColor = cell.shading;
              if (!fillColor && !tableHasAnyShading && cell.isHeaderCell) {
                fillColor = { r: 0.94, g: 0.95, b: 0.97, hex: "#F0F2F7" };
              }
              if (fillColor && fillColor.hex !== "#FFFFFF") {
                currentPage.drawRectangle({
                  x: pc.cellX,
                  y: cellBottomY,
                  width: pc.cellW,
                  height: drawH,
                  color: rgb(fillColor.r, fillColor.g, fillColor.b),
                });
              }

              // Vertical alignment offset inside cell
              const availInnerH = Math.max(0, drawH - pc.padTop - pc.padBottom);
              let extraTopOffset = 0;
              if (cell.vAlign === "center" && pc.contentHeight < availInnerH) {
                extraTopOffset = (availInnerH - pc.contentHeight) / 2;
              } else if (cell.vAlign === "bottom" && pc.contentHeight < availInnerH) {
                extraTopOffset = availInnerH - pc.contentHeight;
              }

              let innerY = rowTopY - pc.padTop - extraTopOffset;
              const innerX = pc.cellX + pc.padLeft;
              const innerW = Math.max(8, pc.cellW - pc.padLeft - pc.padRight);

              // Draw embedded cell images
              for (const idim of pc.imageDims) {
                try {
                  const emb = await getEmbeddedPdfImage(idim.img);
                  const imgDrawX = innerX + Math.max(0, (innerW - idim.drawW) / 2);
                  currentPage.drawImage(emb, {
                    x: imgDrawX,
                    y: innerY - idim.drawH,
                    width: idim.drawW,
                    height: idim.drawH,
                  });
                  innerY -= idim.drawH + 3;
                } catch (e) {
                  logger.warn("Skipped image inside table cell:", e);
                }
              }

              // Draw wrapped cell text lines
              for (const line of pc.lines) {
                const baselineY = innerY - line.maxFontSize * 0.88;
                if (baselineY < cellBottomY - 2) break;
                await drawWrappedLine(currentPage, line, innerX, innerW, baselineY);
                innerY -= line.lineHeight + line.spaceAfterLine;
              }
            }
          }

          // 2. Draw cell borders edge-by-edge (after fills so borders stay sharp and never get overpainted)
          for (const rIdx of sliceIndices) {
            const rowTopY = sliceRowTopYs.get(rIdx)!;
            for (const pc of preparedRows[rIdx]) {
              const cell = pc.cell;
              if (cell.isMergedContinuation) continue;

              const cellEndRow = Math.min(table.rows.length - 1, rIdx + cell.rowSpan - 1);
              let drawH = 0;
              let actualLastVisibleRow = rIdx;
              for (let rr = rIdx; rr <= cellEndRow; rr++) {
                if (sliceSet.has(rr)) {
                  drawH += rowHeights[rr];
                  actualLastVisibleRow = rr;
                }
              }
              if (drawH <= 0) continue;

              const xLeft = pc.cellX;
              const xRight = pc.cellX + pc.cellW;
              const yTop = rowTopY;
              const yBottom = rowTopY - drawH;

              const isOuterTop = rIdx === 0 || (rIdx === firstSliceRow && !isSliceTopOfTable);
              const isOuterBottom =
                cellEndRow === table.rows.length - 1 ||
                (actualLastVisibleRow === lastSliceRow && !isSliceBottomOfTable);
              const isOuterLeft = cell.colIndex === 0;
              const isOuterRight = cell.colIndex + cell.colSpan >= table.totalCols;

              const topBorder =
                cell.borders.top ?? (isOuterTop ? table.defaultBorders.top : table.defaultBorders.insideH);
              const bottomBorder =
                cell.borders.bottom ??
                (isOuterBottom ? table.defaultBorders.bottom : table.defaultBorders.insideH);
              const leftBorder =
                cell.borders.left ?? (isOuterLeft ? table.defaultBorders.left : table.defaultBorders.insideV);
              const rightBorder =
                cell.borders.right ??
                (isOuterRight ? table.defaultBorders.right : table.defaultBorders.insideV);

              drawPdfBorderSegment(currentPage, xLeft, yTop, xRight, yTop, topBorder);
              drawPdfBorderSegment(currentPage, xLeft, yBottom, xRight, yBottom, bottomBorder);
              drawPdfBorderSegment(currentPage, xLeft, yTop, xLeft, yBottom, leftBorder);
              drawPdfBorderSegment(currentPage, xRight, yTop, xRight, yBottom, rightBorder);
            }
          }

          cursorY = y;
        };

        /**
         * Fallback for a single mega-row whose height exceeds the entire usable page height:
         * Splits the row's wrapped lines cleanly across consecutive PDF pages so no text is ever lost.
         */
        const drawOversizedSingleRow = async (rIdx: number) => {
          const prepRow = preparedRows[rIdx];
          const maxLineCounts = Math.max(
            1,
            ...prepRow.filter((p) => !p.cell.isMergedContinuation).map((p) => p.lines.length)
          );
          let lineCursor = 0;

          while (lineCursor < maxLineCounts) {
            const availH = cursorY - margin;
            if (availH < 36) {
              addNewPage();
              if (canRepeatHeaders && !headerRowIndices.includes(rIdx)) {
                await drawTableSlice(headerRowIndices, false, false);
              }
            }
            const chunkAvailH = Math.max(36, cursorY - margin - 4);
            // Determine how many lines fit in chunkAvailH across all cells in this row
            let linesToTake = 0;
            let usedH = 0;
            const samplePadTop = prepRow[0]?.padTop ?? table.defaultMargins.top;
            const samplePadBottom = prepRow[0]?.padBottom ?? table.defaultMargins.bottom;
            usedH = samplePadTop + samplePadBottom;

            while (lineCursor + linesToTake < maxLineCounts) {
              let maxThisLineH = 0;
              for (const pc of prepRow) {
                if (pc.cell.isMergedContinuation) continue;
                const l = pc.lines[lineCursor + linesToTake];
                if (l) {
                  maxThisLineH = Math.max(maxThisLineH, l.lineHeight + l.spaceAfterLine);
                }
              }
              if (linesToTake > 0 && usedH + maxThisLineH > chunkAvailH) break;
              usedH += Math.max(10, maxThisLineH);
              linesToTake++;
            }
            linesToTake = Math.max(1, linesToTake);

            const sliceTopY = cursorY;
            const sliceBottomY = cursorY - usedH;

            for (const pc of prepRow) {
              if (pc.cell.isMergedContinuation) continue;
              if (pc.cell.shading && pc.cell.shading.hex !== "#FFFFFF") {
                currentPage.drawRectangle({
                  x: pc.cellX,
                  y: sliceBottomY,
                  width: pc.cellW,
                  height: usedH,
                  color: rgb(pc.cell.shading.r, pc.cell.shading.g, pc.cell.shading.b),
                });
              }
              let innerY = sliceTopY - pc.padTop;
              const innerX = pc.cellX + pc.padLeft;
              const innerW = Math.max(8, pc.cellW - pc.padLeft - pc.padRight);
              for (let k = lineCursor; k < lineCursor + linesToTake; k++) {
                const l = pc.lines[k];
                if (!l) break;
                const baselineY = innerY - l.maxFontSize * 0.88;
                await drawWrappedLine(currentPage, l, innerX, innerW, baselineY);
                innerY -= l.lineHeight + l.spaceAfterLine;
              }
              const isOuterLeft = pc.cell.colIndex === 0;
              const isOuterRight = pc.cell.colIndex + pc.cell.colSpan >= table.totalCols;
              drawPdfBorderSegment(
                currentPage,
                pc.cellX,
                sliceTopY,
                pc.cellX + pc.cellW,
                sliceTopY,
                pc.cell.borders.top ?? table.defaultBorders.insideH
              );
              drawPdfBorderSegment(
                currentPage,
                pc.cellX,
                sliceBottomY,
                pc.cellX + pc.cellW,
                sliceBottomY,
                pc.cell.borders.bottom ?? table.defaultBorders.insideH
              );
              drawPdfBorderSegment(
                currentPage,
                pc.cellX,
                sliceTopY,
                pc.cellX,
                sliceBottomY,
                pc.cell.borders.left ?? (isOuterLeft ? table.defaultBorders.left : table.defaultBorders.insideV)
              );
              drawPdfBorderSegment(
                currentPage,
                pc.cellX + pc.cellW,
                sliceTopY,
                pc.cellX + pc.cellW,
                sliceBottomY,
                pc.cell.borders.right ?? (isOuterRight ? table.defaultBorders.right : table.defaultBorders.insideV)
              );
            }

            cursorY = sliceBottomY;
            lineCursor += linesToTake;
            if (lineCursor < maxLineCounts) {
              addNewPage();
              if (canRepeatHeaders && !headerRowIndices.includes(rIdx)) {
                await drawTableSlice(headerRowIndices, false, false);
              }
            }
          }
        };

        // Group rows cleanly onto pages (respecting vMerge rowSpan groups and repeating headers)
        let r = 0;
        let currentPageSlice: number[] = [];
        let sliceAccumH = 0;
        let isFirstSlice = true;

        const flushCurrentSlice = async (isFinalSlice: boolean) => {
          if (currentPageSlice.length === 0) return;
          await drawTableSlice(currentPageSlice, isFirstSlice, isFinalSlice);
          isFirstSlice = false;
          currentPageSlice = [];
          sliceAccumH = 0;
        };

        while (r < table.rows.length) {
          // Determine the atomic vertical group starting at row r (including any overlapping vMerge spans)
          let groupEnd = r;
          let scan = r;
          while (scan <= groupEnd && scan < table.rows.length) {
            for (const pc of preparedRows[scan]) {
              if (!pc.cell.isMergedContinuation && pc.cell.rowSpan > 1) {
                const end = Math.min(table.rows.length - 1, scan + pc.cell.rowSpan - 1);
                if (end > groupEnd) groupEnd = end;
              }
            }
            scan++;
          }

          let groupH = 0;
          for (let k = r; k <= groupEnd; k++) groupH += rowHeights[k];

          const remainingOnPage = cursorY - margin - sliceAccumH;

          if (groupH <= remainingOnPage) {
            for (let k = r; k <= groupEnd; k++) {
              currentPageSlice.push(k);
              sliceAccumH += rowHeights[k];
            }
            r = groupEnd + 1;
            continue;
          }

          // Group does not fit in remaining space on current page
          if (currentPageSlice.length > 0) {
            await flushCurrentSlice(false);
            addNewPage();
            if (canRepeatHeaders && r > headerRowIndices[headerRowIndices.length - 1]) {
              await drawTableSlice(headerRowIndices, false, false);
            }
            continue;
          }

          // Current slice is empty, check if we're partway down the page and moving to a fresh page helps
          if (cursorY < pageH - margin - 2 && groupH <= usablePageHeight) {
            addNewPage();
            if (canRepeatHeaders && r > headerRowIndices[headerRowIndices.length - 1]) {
              await drawTableSlice(headerRowIndices, false, false);
            }
            continue;
          }

          // Group itself is taller than a full page
          if (groupEnd > r) {
            // Multi-row vMerge group taller than a full page: emit row by row cleanly
            const singleH = rowHeights[r];
            if (singleH <= cursorY - margin) {
              currentPageSlice.push(r);
              sliceAccumH += singleH;
              r++;
            } else if (singleH <= usablePageHeight) {
              addNewPage();
              if (canRepeatHeaders && r > headerRowIndices[headerRowIndices.length - 1]) {
                await drawTableSlice(headerRowIndices, false, false);
              }
            } else {
              await drawOversizedSingleRow(r);
              r++;
            }
          } else {
            // Single oversized row taller than a full page
            await drawOversizedSingleRow(r);
            r++;
          }
        }

        await flushCurrentSlice(true);
        cursorY -= 10;
      };

      // Main document block compilation loop
      for (let idx = 0; idx < blocks.length; idx++) {
        if (idx % 10 === 0) {
          setProgressMsg(`TYPESETTING_BLOCK_${idx + 1}_OF_${blocks.length}...`);
          await yieldFrame();
        }

        const block = blocks[idx];

        if (block.type === "pageBreak") {
          addNewPage();
          continue;
        }

        if (block.type === "image") {
          try {
            const embeddedImg = await getEmbeddedPdfImage(block);
            const natW = block.displayWidthPt || block.width * 0.72;
            const natH = block.displayHeightPt || block.height * 0.72;
            const maxImgW = maxContentWidth;
            const maxImgH = usablePageHeight * 0.7;
            const ratio = Math.min(1, maxImgW / Math.max(1, natW), maxImgH / Math.max(1, natH));
            const drawW = natW * ratio;
            const drawH = natH * ratio;

            ensureSpace(drawH + 12);
            currentPage.drawImage(embeddedImg, {
              x: margin + (maxContentWidth - drawW) / 2,
              y: cursorY - drawH,
              width: drawW,
              height: drawH,
            });
            cursorY -= drawH + 12;
          } catch (imgEmbedErr) {
            logger.warn("Skipped image during PDF compilation:", imgEmbedErr);
          }
          continue;
        }

        if (block.type === "table") {
          await renderTableBlock(block);
          continue;
        }

        if (block.type === "paragraph") {
          const styleSizes: Record<DocParagraph["style"], number> = {
            title: 21,
            h1: 16.5,
            h2: 13.8,
            h3: 12.2,
            body: 10.8,
            list: 10.8,
          };

          const basePt =
            block.style === "body" || block.style === "list"
              ? block.fontSizePt || styleSizes[block.style]
              : Math.max(block.fontSizePt || 0, styleSizes[block.style]);
          const forceBoldHeading =
            block.style === "title" ||
            block.style === "h1" ||
            block.style === "h2" ||
            block.style === "h3";

          const listIndent = block.style === "list" ? 14 + (block.listLevel || 0) * 12 : 0;
          const leftIndent = Math.min(maxContentWidth * 0.35, Math.max(listIndent, block.indentLeftPt || 0));
          const availW = maxContentWidth - leftIndent;

          const wrappedLines = wrapParagraphRuns(
            block,
            availW,
            basePt,
            scaleMult,
            fonts,
            false,
            forceBoldHeading
          );

          if (wrappedLines.length === 0) continue;

          const extraTopSpace =
            block.spaceBeforePt !== undefined
              ? block.spaceBeforePt
              : block.style === "title" || block.style === "h1"
              ? 8
              : block.style === "h2" || block.style === "h3"
              ? 6
              : 0;
          if (extraTopSpace > 0 && cursorY < pageH - margin - 2) {
            cursorY = Math.max(margin, cursorY - extraTopSpace);
          }

          for (const line of wrappedLines) {
            ensureSpace(line.lineHeight + 2);
            const baselineY = cursorY - line.maxFontSize * 0.88;
            if (block.shading && block.shading.hex !== "#FFFFFF") {
              currentPage.drawRectangle({
                x: margin + leftIndent - 2,
                y: cursorY - line.lineHeight,
                width: availW + 4,
                height: line.lineHeight,
                color: rgb(block.shading.r, block.shading.g, block.shading.b),
              });
            }
            await drawWrappedLine(currentPage, line, margin + leftIndent, availW, baselineY);
            cursorY -= line.lineHeight + line.spaceAfterLine;
          }
        }
      }

      setProgressMsg("SAVING_PDF_DOCUMENT...");
      const pdfBytes = await pdfDoc.save({
        useObjectStreams: true,
        objectsPerTick: Infinity,
      });

      const pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
      const cleanName = sanitizeFilename(file.name.replace(/\.[^/.]+$/, ""));
      const defaultFilename = `${cleanName}_monotranscoder`;

      await saveFile("word_to_pdf", {
        blob: pdfBlob,
        filename: defaultFilename,
        size: pdfBlob.size,
        format: "application/pdf",
        originalName: sanitizeFilename(file.name),
        originalSize: file.size,
      });

      showToast("Word document converted to PDF successfully.", "success");
      onSuccess();
    } catch (err: any) {
      logger.error("Word to PDF conversion error:", err);
      showToast(`Failed to convert Word to PDF: ${err?.message || err}`, "error");
    } finally {
      setIsProcessing(false);
      setProgressMsg("");
    }
  };

  return (
    <section
      className="space-y-6 animate-fade-in"
      id="word-to-pdf-view"
      aria-labelledby="word-to-pdf-heading"
    >
      <div className="border-b-2 border-zinc-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1
            id="word-to-pdf-heading"
            className="text-xl font-bold uppercase tracking-tight text-white font-sans"
          >
            Word to PDF Converter
          </h1>
          <p className="text-xs text-zinc-400 font-mono">
            Converts .docx, .rtf, and .txt files locally with accurate tables (merged cells, column widths, multi-line wrapping, shading &amp; borders), headings, lists, and images.
          </p>
        </div>
      </div>

      {!file ? (
        <div
          id="word-to-pdf-drag-drop"
          role="button"
          tabIndex={0}
          aria-label="Upload Word file to convert to PDF. Drag and drop or press enter to browse."
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (e.dataTransfer.files?.[0]) {
              handleLoadWordFile(e.dataTransfer.files[0]);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-12 text-center cursor-pointer transition-all ${
            isDragOver
              ? "border-white bg-zinc-900"
              : "border-zinc-700 hover:border-white hover:bg-zinc-950"
          }`}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleLoadWordFile(f);
            }}
            accept=".docx,.doc,.rtf,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,text/plain"
            className="hidden"
            aria-label="Select Word Document"
          />
          <div className="mx-auto mb-4 flex items-center justify-center">
            <ModuleIconBadge view="word_to_pdf" size="lg" />
          </div>
          <h3 className="font-sans font-bold text-base uppercase mb-1 text-white">
            DRAG AND DROP OR BROWSE WORD DOCUMENT (.DOCX)
          </h3>
          <p className="text-[11px] text-zinc-400 font-mono max-w-sm mx-auto mb-4 uppercase">
            Preserves OpenXML tables, merged cells, column proportions, paragraphs, lists, and embedded images with zero server uploads.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="px-4 py-2 bg-white text-black font-mono font-bold text-xs uppercase hover:bg-zinc-200 transition-all shadow-[2px_2px_0px_0px_#ffffff] cursor-pointer rounded"
            aria-label="Select Word File"
          >
            SELECT_WORD_FILE
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Document Preview & Extracted Structure */}
          <div className="lg:col-span-7 bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <span className="font-mono font-bold text-xs uppercase text-zinc-300 flex items-center gap-1.5">
                <AlignLeft className="w-4 h-4 text-teal-400" /> DOCUMENT_CONTENT_PREVIEW
              </span>
              <span className="text-[11px] font-mono text-emerald-400 font-bold tabular-nums">
                {isParsing ? "PARSING..." : `${stats.words} WORDS · ${stats.tables} TABLES`}
              </span>
            </div>

            <div className="bg-white text-zinc-900 border border-zinc-800 rounded-lg p-5 max-h-[480px] overflow-y-auto space-y-2.5 font-sans">
              {blocks.slice(0, 80).map((b, i) => {
                if (b.type === "paragraph") {
                  const alignClass =
                    b.align === "center"
                      ? "text-center"
                      : b.align === "right"
                      ? "text-right"
                      : "text-left";
                  if (b.style === "title" || b.style === "h1") {
                    return (
                      <h3 key={i} className={`text-base font-bold text-zinc-950 pt-1 ${alignClass}`}>
                        {b.text}
                      </h3>
                    );
                  }
                  if (b.style === "h2" || b.style === "h3") {
                    return (
                      <h4 key={i} className={`text-sm font-bold text-zinc-900 pt-1 ${alignClass}`}>
                        {b.text}
                      </h4>
                    );
                  }
                  return (
                    <p
                      key={i}
                      className={`text-xs leading-relaxed text-zinc-800 ${alignClass} ${
                        b.style === "list" ? "pl-4" : ""
                      } ${b.bold ? "font-bold text-zinc-950" : ""}`}
                    >
                      {b.listMarker ? `${b.listMarker}${b.text}` : b.text}
                    </p>
                  );
                }
                if (b.type === "table") {
                  const previewColW = computeTableColumnWidths(b, 100);
                  const totalW = previewColW.reduce((s, w) => s + w, 0) || 100;
                  const colPcts = previewColW.map((w) => (w / totalW) * 100);
                  return (
                    <div
                      key={i}
                      className="border border-zinc-300 rounded overflow-x-auto my-2 bg-white"
                    >
                      <table className="w-full text-[11px] text-left border-collapse table-fixed">
                        <colgroup>
                          {colPcts.map((pct, cIdx) => (
                            <col key={cIdx} style={{ width: `${pct.toFixed(2)}%` }} />
                          ))}
                        </colgroup>
                        <tbody>
                          {b.rows.slice(0, 30).map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.cells.map((cell, cIdx) => {
                                if (cell.isMergedContinuation) return null;
                                const bgHex =
                                  cell.shading?.hex ||
                                  (cell.isHeaderCell ? "#F0F2F7" : undefined);
                                return (
                                  <td
                                    key={cIdx}
                                    colSpan={cell.colSpan}
                                    rowSpan={cell.rowSpan}
                                    style={{
                                      backgroundColor: bgHex,
                                      verticalAlign: cell.vAlign === "center" ? "middle" : cell.vAlign,
                                    }}
                                    className="p-1.5 border border-zinc-300 text-zinc-900 break-words"
                                  >
                                    {cell.images.map((im, imIdx) => (
                                      <img
                                        key={imIdx}
                                        src={im.dataUrl}
                                        alt=""
                                        className="max-h-12 object-contain mx-auto mb-1"
                                      />
                                    ))}
                                    {cell.paragraphs.map((p, pIdx) => (
                                      <div
                                        key={pIdx}
                                        className={`leading-snug ${
                                          p.align === "center"
                                            ? "text-center"
                                            : p.align === "right"
                                            ? "text-right"
                                            : "text-left"
                                        } ${
                                          p.bold || cell.isHeaderCell ? "font-semibold" : ""
                                        }`}
                                      >
                                        {p.listMarker ? `${p.listMarker}${p.text}` : p.text}
                                      </div>
                                    ))}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {b.rows.length > 30 && (
                        <div className="px-2 py-1 text-[10px] font-mono text-zinc-500 bg-zinc-50 border-t border-zinc-200">
                          + {b.rows.length - 30} more table rows will be rendered in the PDF
                        </div>
                      )}
                    </div>
                  );
                }
                if (b.type === "image") {
                  return (
                    <div
                      key={i}
                      className="my-2 flex justify-center bg-zinc-100 p-2 rounded border border-zinc-200"
                    >
                      <img
                        src={b.dataUrl}
                        alt="Embedded document graphic"
                        referrerPolicy="no-referrer"
                        className="max-h-40 object-contain rounded"
                      />
                    </div>
                  );
                }
                if (b.type === "pageBreak") {
                  return (
                    <div
                      key={i}
                      className="border-t border-dashed border-zinc-300 my-2 pt-1 text-center text-[9px] font-mono text-zinc-400 uppercase"
                    >
                      Page Break
                    </div>
                  );
                }
                return null;
              })}
              {blocks.length > 80 && (
                <p className="text-[11px] font-mono text-zinc-500 pt-2 border-t border-zinc-200">
                  + {blocks.length - 80} additional content blocks ready for PDF compilation...
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-zinc-800 text-[11px] font-mono tabular-nums">
              <div className="bg-black border border-zinc-800 p-2.5 rounded">
                <span className="text-zinc-500 block text-[10px]">PARAGRAPHS</span>
                <strong className="text-sky-400">{stats.paragraphs}</strong>
              </div>
              <div className="bg-black border border-zinc-800 p-2.5 rounded">
                <span className="text-zinc-500 block text-[10px]">WORD_COUNT</span>
                <strong className="text-emerald-400">{stats.words}</strong>
              </div>
              <div className="bg-black border border-zinc-800 p-2.5 rounded">
                <span className="text-zinc-500 block text-[10px]">TABLES</span>
                <strong className="text-amber-400 flex items-center gap-1">
                  <TableIcon className="w-3 h-3 text-amber-400" /> {stats.tables}
                </strong>
              </div>
              <div className="bg-black border border-zinc-800 p-2.5 rounded">
                <span className="text-zinc-500 block text-[10px]">IMAGES</span>
                <strong className="text-violet-400 flex items-center gap-1">
                  <ImageIcon className="w-3 h-3 text-violet-400" /> {stats.images}
                </strong>
              </div>
            </div>
          </div>

          {/* Right: Typesetting Parameters & Action */}
          <div className="lg:col-span-5 bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <h3 className="font-mono font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 text-white">
                  <FolderOpen className="w-4 h-4 text-teal-400" /> TYPESET_CONFIG.CFG
                </h3>
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-[10px] font-mono font-bold uppercase underline hover:text-red-400 cursor-pointer text-zinc-400"
                >
                  [CHANGE_FILE]
                </button>
              </div>

              <div className="bg-black border border-zinc-800 p-3.5 rounded-lg space-y-1.5 text-xs font-mono">
                <div className="flex justify-between">
                  <span className="text-zinc-400">SOURCE_FILE:</span>
                  <strong className="text-emerald-400 truncate max-w-[180px]" title={file.name}>
                    {file.name}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">SOURCE_SIZE:</span>
                  <strong className="text-amber-400 tabular-nums">{formatBytes(file.size)}</strong>
                </div>
              </div>

              {/* Page Size Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase text-zinc-300">
                  PAGE SIZE FORMAT:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(["A4", "LETTER"] as PageSizePreset[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setPageSize(sz)}
                      className={`py-2 px-3 rounded-lg font-mono text-xs font-bold uppercase border-2 transition-all cursor-pointer ${
                        pageSize === sz
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                      }`}
                    >
                      {sz === "A4" ? "A4 (210 × 297 MM)" : "US LETTER (8.5 × 11 IN)"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Orientation Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase text-zinc-300">
                  PAGE ORIENTATION:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["AUTO", "PORTRAIT", "LANDSCAPE"] as OrientationPreset[]).map((ori) => (
                    <button
                      key={ori}
                      type="button"
                      onClick={() => setOrientation(ori)}
                      className={`py-2 px-2 rounded-lg font-mono text-xs font-bold uppercase border-2 transition-all cursor-pointer ${
                        orientation === ori
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                      }`}
                    >
                      {ori === "AUTO"
                        ? `AUTO (${parsedDoc?.pageSetup.orientation === "landscape" ? "LAND" : "PORT"})`
                        : ori}
                    </button>
                  ))}
                </div>
              </div>

              {/* Margin Preset */}
              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase text-zinc-300">
                  PAGE MARGINS:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["COMPACT", "NORMAL", "WIDE"] as MarginPreset[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMarginPreset(m)}
                      className={`py-2 px-2 rounded-lg font-mono text-xs font-bold uppercase border-2 transition-all cursor-pointer ${
                        marginPreset === m
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font Scale */}
              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase text-zinc-300">
                  TYPOGRAPHY SCALE:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["SMALL", "MEDIUM", "LARGE"] as FontScalePreset[]).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => setFontScale(sc)}
                      className={`py-2 px-2 rounded-lg font-mono text-xs font-bold uppercase border-2 transition-all cursor-pointer ${
                        fontScale === sc
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                      }`}
                    >
                      {sc}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleConvertToPdf}
              disabled={isProcessing || isParsing}
              aria-label="Convert Word to PDF Now"
              className="w-full py-3.5 bg-white text-black hover:bg-zinc-200 border-2 border-white font-sans font-bold text-sm uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[3px_3px_0px_0px_#ffffff] active:translate-y-0.5 rounded transition-all disabled:opacity-50"
            >
              <Zap className="w-4 h-4" />
              <span>{isProcessing ? progressMsg || "CONVERTING..." : "CONVERT WORD TO PDF NOW"}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
