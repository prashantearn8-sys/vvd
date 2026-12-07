/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import JSZip from "jszip";
import { logger } from "./logger";

export interface DocColor {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
  hex: string; // "#RRGGBB"
}

export interface DocRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  fontSizePt?: number;
  color?: DocColor;
}

export interface DocImage {
  dataUrl: string;
  mimeType: "image/jpeg" | "image/png";
  bytes: Uint8Array;
  width: number; // natural pixels
  height: number; // natural pixels
  displayWidthPt?: number; // from wp:extent cx (EMU / 12700)
  displayHeightPt?: number; // from wp:extent cy (EMU / 12700)
}

export interface DocParagraph {
  runs: DocRun[];
  text: string;
  style: "title" | "h1" | "h2" | "h3" | "body" | "list";
  listMarker?: string;
  listLevel?: number;
  bold?: boolean;
  italic?: boolean;
  align: "left" | "center" | "right" | "justify";
  fontSizePt?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  indentLeftPt?: number;
  color?: DocColor;
  shading?: DocColor;
  images?: DocImage[];
}

export interface BorderSpec {
  visible: boolean;
  widthPt: number;
  color: DocColor;
  style: "single" | "double" | "dashed" | "dotted" | "none";
}

export interface CellBorders {
  top?: BorderSpec;
  bottom?: BorderSpec;
  left?: BorderSpec;
  right?: BorderSpec;
}

export interface CellMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface DocTableCell {
  colIndex: number;
  rowIndex: number;
  colSpan: number;
  rowSpan: number;
  isMergedContinuation: boolean;
  widthPt?: number;
  widthPct?: number;
  paragraphs: DocParagraph[];
  images: DocImage[];
  shading?: DocColor;
  vAlign: "top" | "center" | "bottom";
  borders: CellBorders;
  margins?: Partial<CellMargins>;
  isHeaderCell?: boolean;
  textColorOverride?: DocColor;
}

export interface DocTableRow {
  cells: DocTableCell[];
  isHeader: boolean;
  cantSplit: boolean;
  minHeightPt?: number;
  exactHeightPt?: number;
}

export interface DocTable {
  rows: DocTableRow[];
  totalCols: number;
  gridColWidthsPt: number[]; // column widths in points (from tblGrid / tcW, or 0 if auto)
  tableWidthPt?: number;
  tableWidthPct?: number; // 0..1
  align: "left" | "center" | "right";
  defaultBorders: {
    top: BorderSpec;
    bottom: BorderSpec;
    left: BorderSpec;
    right: BorderSpec;
    insideH: BorderSpec;
    insideV: BorderSpec;
  };
  defaultMargins: CellMargins;
  hasExplicitBorders: boolean;
}

export type DocBlock =
  | ({ type: "paragraph" } & DocParagraph)
  | ({ type: "table" } & DocTable)
  | ({ type: "image" } & DocImage)
  | { type: "pageBreak" };

export interface ParsedWordDocument {
  blocks: DocBlock[];
  pageSetup: {
    widthPt?: number;
    heightPt?: number;
    orientation: "portrait" | "landscape";
    marginTopPt?: number;
    marginBottomPt?: number;
    marginLeftPt?: number;
    marginRightPt?: number;
  };
}

interface StyleDef {
  id: string;
  name: string;
  type: string;
  basedOn?: string;
  bold?: boolean;
  italic?: boolean;
  fontSizePt?: number;
  color?: DocColor;
  align?: "left" | "center" | "right" | "justify";
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  // Table style specifics
  tblBorders?: Partial<DocTable["defaultBorders"]>;
  tblCellMar?: Partial<CellMargins>;
  firstRowShading?: DocColor;
  firstRowBold?: boolean;
  firstRowColor?: DocColor;
  bandRowShading?: DocColor;
  lastRowBold?: boolean;
  lastRowTopBorder?: BorderSpec;
}

const DEFAULT_BORDER_COLOR: DocColor = {
  r: 0.72,
  g: 0.74,
  b: 0.78,
  hex: "#B8BDC7",
};

const NONE_BORDER: BorderSpec = {
  visible: false,
  widthPt: 0,
  color: DEFAULT_BORDER_COLOR,
  style: "none",
};

const DEFAULT_VISIBLE_BORDER: BorderSpec = {
  visible: true,
  widthPt: 0.5,
  color: DEFAULT_BORDER_COLOR,
  style: "single",
};

const DEFAULT_CELL_MARGINS: CellMargins = {
  top: 4,
  bottom: 4,
  left: 6,
  right: 6,
};

function localNameOf(node: Node | null | undefined): string {
  if (!node || node.nodeType !== 1) return "";
  const el = node as Element;
  if (el.localName) return el.localName.toLowerCase();
  const raw = el.nodeName.toLowerCase();
  const colonIdx = raw.indexOf(":");
  return colonIdx >= 0 ? raw.slice(colonIdx + 1) : raw;
}

function getDirectChildren(parent: Element | null | undefined, targetLocal?: string): Element[] {
  if (!parent) return [];
  const res: Element[] = [];
  const target = targetLocal?.toLowerCase();
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType !== 1) continue;
    const ln = localNameOf(child);
    if (!target || ln === target) {
      res.push(child as Element);
    }
  }
  return res;
}

function getDirectChild(parent: Element | null | undefined, targetLocal: string): Element | null {
  if (!parent) return null;
  const target = targetLocal.toLowerCase();
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === 1 && localNameOf(child) === target) {
      return child as Element;
    }
  }
  return null;
}

function getAttr(el: Element | null | undefined, name: string): string | null {
  if (!el) return null;
  const direct = el.getAttribute(`w:${name}`) ?? el.getAttribute(name);
  if (direct !== null) return direct;
  // Check any namespace-prefixed attribute matching localName
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    const attrLocal = attr.localName || attr.name.split(":").pop() || "";
    if (attrLocal.toLowerCase() === name.toLowerCase()) {
      return attr.value;
    }
  }
  return null;
}

export function parseHexColor(val: string | null | undefined): DocColor | undefined {
  if (!val) return undefined;
  const cleaned = val.trim().replace(/^#/, "").toUpperCase();
  if (
    !cleaned ||
    cleaned === "AUTO" ||
    cleaned === "NONE" ||
    cleaned === "TRANSPARENT" ||
    !/^[0-9A-F]{6}$/.test(cleaned)
  ) {
    return undefined;
  }
  const r = parseInt(cleaned.slice(0, 2), 16) / 255;
  const g = parseInt(cleaned.slice(2, 4), 16) / 255;
  const b = parseInt(cleaned.slice(4, 6), 16) / 255;
  return { r, g, b, hex: `#${cleaned}` };
}

function twipsToPt(twips: number): number {
  return twips / 20;
}

function parseBoolProp(el: Element | null): boolean | undefined {
  if (!el) return undefined;
  const val = (getAttr(el, "val") || "").toLowerCase();
  if (val === "0" || val === "false" || val === "off") return false;
  return true;
}

function parseBorderElement(el: Element | null): BorderSpec | undefined {
  if (!el) return undefined;
  const val = (getAttr(el, "val") || "").toLowerCase();
  if (val === "none" || val === "nil") {
    return { ...NONE_BORDER };
  }
  const szRaw = parseInt(getAttr(el, "sz") || "4", 10);
  // Word border sz is in eighths of a point (minimum visible ~0.4pt, cap at 3pt)
  const widthPt = Number.isFinite(szRaw) ? Math.max(0.4, Math.min(3.0, szRaw / 8)) : 0.5;
  const color = parseHexColor(getAttr(el, "color")) || {
    r: 0.25,
    g: 0.27,
    b: 0.3,
    hex: "#40454D",
  };
  let style: BorderSpec["style"] = "single";
  if (val.includes("dash")) style = "dashed";
  else if (val.includes("dot")) style = "dotted";
  else if (val.includes("double")) style = "double";
  return { visible: true, widthPt, color, style };
}

function parseBordersContainer(el: Element | null): Partial<DocTable["defaultBorders"]> {
  if (!el) return {};
  const result: Partial<DocTable["defaultBorders"]> = {};
  const map: Array<[keyof DocTable["defaultBorders"], string[]]> = [
    ["top", ["top"]],
    ["bottom", ["bottom"]],
    ["left", ["left", "start"]],
    ["right", ["right", "end"]],
    ["insideH", ["insideh"]],
    ["insideV", ["insidev"]],
  ];
  for (const [key, names] of map) {
    for (const n of names) {
      const child = getDirectChild(el, n);
      if (child) {
        const parsed = parseBorderElement(child);
        if (parsed) result[key] = parsed;
        break;
      }
    }
  }
  return result;
}

function parseCellMargins(el: Element | null): Partial<CellMargins> {
  if (!el) return {};
  const res: Partial<CellMargins> = {};
  const readSide = (names: string[]): number | undefined => {
    for (const n of names) {
      const child = getDirectChild(el, n);
      if (child) {
        const w = parseInt(getAttr(child, "w") || "", 10);
        const type = (getAttr(child, "type") || "dxa").toLowerCase();
        if (Number.isFinite(w) && (type === "dxa" || type === "")) {
          return Math.max(1.5, Math.min(24, twipsToPt(w)));
        }
      }
    }
    return undefined;
  };
  const top = readSide(["top"]);
  const bottom = readSide(["bottom"]);
  const left = readSide(["left", "start"]);
  const right = readSide(["right", "end"]);
  if (top !== undefined) res.top = top;
  if (bottom !== undefined) res.bottom = bottom;
  if (left !== undefined) res.left = left;
  if (right !== undefined) res.right = right;
  return res;
}

function parseShading(el: Element | null): DocColor | undefined {
  if (!el) return undefined;
  const val = (getAttr(el, "val") || "clear").toLowerCase();
  if (val === "nil") return undefined;
  const fill = parseHexColor(getAttr(el, "fill"));
  if (fill) {
    // Ignore pure white fill when clear unless explicitly needed
    return fill;
  }
  if (val === "solid") {
    return parseHexColor(getAttr(el, "color"));
  }
  return undefined;
}

function parseAlign(val: string | null): "left" | "center" | "right" | "justify" | undefined {
  const v = (val || "").toLowerCase();
  if (v === "center") return "center";
  if (v === "right" || v === "end") return "right";
  if (v === "both" || v === "distribute") return "justify";
  if (v === "left" || v === "start") return "left";
  return undefined;
}

function parseStylesXml(xmlText: string): {
  styles: Map<string, StyleDef>;
  defaultFontSizePt: number;
} {
  const styles = new Map<string, StyleDef>();
  let defaultFontSizePt = 11;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, "application/xml");
    const root = doc.documentElement;
    if (!root) return { styles, defaultFontSizePt };

    // Read docDefaults
    const docDefaults = getDirectChild(root, "docDefaults");
    const rPrDefault = getDirectChild(docDefaults, "rPrDefault");
    const defRPr = getDirectChild(rPrDefault, "rPr");
    const defSz = getDirectChild(defRPr, "sz");
    if (defSz) {
      const halfPts = parseInt(getAttr(defSz, "val") || "", 10);
      if (Number.isFinite(halfPts) && halfPts >= 12 && halfPts <= 72) {
        defaultFontSizePt = halfPts / 2;
      }
    }

    const styleEls = getDirectChildren(root, "style");
    for (const sEl of styleEls) {
      const id = getAttr(sEl, "styleId") || "";
      if (!id) continue;
      const type = (getAttr(sEl, "type") || "").toLowerCase();
      const nameEl = getDirectChild(sEl, "name");
      const name = (getAttr(nameEl, "val") || id).toLowerCase();
      const basedOnEl = getDirectChild(sEl, "basedOn");
      const basedOn = getAttr(basedOnEl, "val") || undefined;

      const def: StyleDef = { id, name, type, basedOn };

      const pPr = getDirectChild(sEl, "pPr");
      if (pPr) {
        const jc = getDirectChild(pPr, "jc");
        def.align = parseAlign(getAttr(jc, "val"));
        const spacing = getDirectChild(pPr, "spacing");
        if (spacing) {
          const before = parseInt(getAttr(spacing, "before") || "", 10);
          const after = parseInt(getAttr(spacing, "after") || "", 10);
          if (Number.isFinite(before)) def.spaceBeforePt = Math.min(36, twipsToPt(before));
          if (Number.isFinite(after)) def.spaceAfterPt = Math.min(36, twipsToPt(after));
        }
      }

      const rPr = getDirectChild(sEl, "rPr");
      if (rPr) {
        def.bold = parseBoolProp(getDirectChild(rPr, "b"));
        def.italic = parseBoolProp(getDirectChild(rPr, "i"));
        const sz = getDirectChild(rPr, "sz");
        if (sz) {
          const halfPts = parseInt(getAttr(sz, "val") || "", 10);
          if (Number.isFinite(halfPts) && halfPts > 0) def.fontSizePt = halfPts / 2;
        }
        def.color = parseHexColor(getAttr(getDirectChild(rPr, "color"), "val"));
      }

      const tblPr = getDirectChild(sEl, "tblPr");
      if (tblPr) {
        const b = parseBordersContainer(getDirectChild(tblPr, "tblBorders"));
        if (Object.keys(b).length > 0) def.tblBorders = b;
        const m = parseCellMargins(getDirectChild(tblPr, "tblCellMar"));
        if (Object.keys(m).length > 0) def.tblCellMar = m;
      }

      // Conditional table formatting (firstRow, band1Horz, lastRow)
      const tblStylePrs = getDirectChildren(sEl, "tblStylePr");
      for (const tsp of tblStylePrs) {
        const condType = (getAttr(tsp, "type") || "").toLowerCase();
        const tcPr = getDirectChild(tsp, "tcPr");
        const condRPr = getDirectChild(tsp, "rPr");
        const shd = parseShading(getDirectChild(tcPr, "shd"));
        if (condType === "firstrow") {
          if (shd) def.firstRowShading = shd;
          const b = parseBoolProp(getDirectChild(condRPr, "b"));
          if (b !== undefined) def.firstRowBold = b;
          const col = parseHexColor(getAttr(getDirectChild(condRPr, "color"), "val"));
          if (col) def.firstRowColor = col;
        } else if (condType === "band1horz") {
          if (shd) def.bandRowShading = shd;
        } else if (condType === "lastrow") {
          const b = parseBoolProp(getDirectChild(condRPr, "b"));
          if (b !== undefined) def.lastRowBold = b;
          const bdrs = parseBordersContainer(getDirectChild(tcPr, "tcBorders"));
          if (bdrs.top) def.lastRowTopBorder = bdrs.top;
        }
      }

      styles.set(id, def);
    }
  } catch (err) {
    logger.warn("Could not parse word/styles.xml:", err);
  }

  return { styles, defaultFontSizePt };
}

interface NumberingInfo {
  numToAbstract: Map<string, string>;
  // abstractId -> level -> numFmt
  abstractFormats: Map<string, Map<number, string>>;
}

function parseNumberingXml(xmlText: string): NumberingInfo {
  const numToAbstract = new Map<string, string>();
  const abstractFormats = new Map<string, Map<number, string>>();

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, "application/xml");
    const root = doc.documentElement;
    if (!root) return { numToAbstract, abstractFormats };

    for (const abs of getDirectChildren(root, "abstractNum")) {
      const absId = getAttr(abs, "abstractNumId");
      if (!absId) continue;
      const lvlMap = new Map<number, string>();
      for (const lvl of getDirectChildren(abs, "lvl")) {
        const ilvl = parseInt(getAttr(lvl, "ilvl") || "0", 10);
        const numFmt = (getAttr(getDirectChild(lvl, "numFmt"), "val") || "bullet").toLowerCase();
        lvlMap.set(Number.isFinite(ilvl) ? ilvl : 0, numFmt);
      }
      abstractFormats.set(absId, lvlMap);
    }

    for (const num of getDirectChildren(root, "num")) {
      const numId = getAttr(num, "numId");
      const absId = getAttr(getDirectChild(num, "abstractNumId"), "val");
      if (numId && absId) {
        numToAbstract.set(numId, absId);
      }
    }
  } catch (err) {
    logger.warn("Could not parse word/numbering.xml:", err);
  }

  return { numToAbstract, abstractFormats };
}

function resolveStyleChain(styles: Map<string, StyleDef>, styleId?: string): StyleDef | undefined {
  if (!styleId) return undefined;
  const chain: StyleDef[] = [];
  const visited = new Set<string>();
  let currId: string | undefined = styleId;
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const def = styles.get(currId);
    if (!def) break;
    chain.unshift(def);
    currId = def.basedOn;
  }
  if (chain.length === 0) return undefined;
  const merged: StyleDef = {
    id: chain[chain.length - 1].id,
    name: chain[chain.length - 1].name,
    type: chain[chain.length - 1].type,
  };
  for (const item of chain) {
    if (item.bold !== undefined) merged.bold = item.bold;
    if (item.italic !== undefined) merged.italic = item.italic;
    if (item.fontSizePt !== undefined) merged.fontSizePt = item.fontSizePt;
    if (item.color !== undefined) merged.color = item.color;
    if (item.align !== undefined) merged.align = item.align;
    if (item.spaceBeforePt !== undefined) merged.spaceBeforePt = item.spaceBeforePt;
    if (item.spaceAfterPt !== undefined) merged.spaceAfterPt = item.spaceAfterPt;
    if (item.tblBorders) merged.tblBorders = { ...(merged.tblBorders || {}), ...item.tblBorders };
    if (item.tblCellMar) merged.tblCellMar = { ...(merged.tblCellMar || {}), ...item.tblCellMar };
    if (item.firstRowShading) merged.firstRowShading = item.firstRowShading;
    if (item.firstRowBold !== undefined) merged.firstRowBold = item.firstRowBold;
    if (item.firstRowColor) merged.firstRowColor = item.firstRowColor;
    if (item.bandRowShading) merged.bandRowShading = item.bandRowShading;
    if (item.lastRowBold !== undefined) merged.lastRowBold = item.lastRowBold;
    if (item.lastRowTopBorder) merged.lastRowTopBorder = item.lastRowTopBorder;
  }
  return merged;
}

function formatListNumber(counter: number, fmt: string): string {
  if (fmt === "bullet" || fmt === "none") return "• ";
  if (fmt === "lowerletter") {
    const ch = String.fromCharCode(97 + ((counter - 1) % 26));
    return `${ch}. `;
  }
  if (fmt === "upperletter") {
    const ch = String.fromCharCode(65 + ((counter - 1) % 26));
    return `${ch}. `;
  }
  if (fmt === "lowerroman" || fmt === "upperroman") {
    const romans: Array<[number, string]> = [
      [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"],
      [100, "c"], [90, "xc"], [50, "l"], [40, "xl"],
      [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
    ];
    let n = Math.max(1, counter);
    let out = "";
    for (const [val, sym] of romans) {
      while (n >= val) {
        out += sym;
        n -= val;
      }
    }
    return `${fmt === "upperroman" ? out.toUpperCase() : out}. `;
  }
  return `${counter}. `;
}

/**
 * Unwraps w:sdt (Content Controls) and yields logical block children in exact document order.
 */
function collectLogicalBlockNodes(container: Element): Element[] {
  const result: Element[] = [];
  for (let i = 0; i < container.childNodes.length; i++) {
    const node = container.childNodes[i];
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const ln = localNameOf(el);
    if (ln === "p" || ln === "tbl") {
      result.push(el);
    } else if (ln === "sdt") {
      const sdtContent = getDirectChild(el, "sdtContent");
      if (sdtContent) {
        result.push(...collectLogicalBlockNodes(sdtContent));
      }
    } else if (ln === "customxml" || ln === "smarttag" || ln === "ins") {
      result.push(...collectLogicalBlockNodes(el));
    }
  }
  return result;
}

/**
 * Collects w:r runs inside a paragraph while skipping w:del (deleted text)
 * and descending into w:hyperlink, w:ins, w:smartTag, w:sdtContent.
 */
function collectParagraphRunNodes(parent: Element): Element[] {
  const runs: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const ln = localNameOf(el);
    if (ln === "r") {
      runs.push(el);
    } else if (ln === "del" || ln === "ppr" || ln === "bookmarkstart" || ln === "bookmarkend") {
      continue;
    } else if (
      ln === "hyperlink" ||
      ln === "ins" ||
      ln === "smarttag" ||
      ln === "sdt" ||
      ln === "sdtcontent" ||
      ln === "fldsimple" ||
      ln === "customxml"
    ) {
      runs.push(...collectParagraphRunNodes(el));
    }
  }
  return runs;
}

/**
 * Parses a .docx, .rtf, .doc, or .txt File into rich structured blocks with full OpenXML table fidelity.
 */
export async function parseWordDocumentRich(file: File): Promise<ParsedWordDocument> {
  const arrayBuffer = await file.arrayBuffer();
  const lowerName = file.name.toLowerCase();

  const headerBytes = new Uint8Array(arrayBuffer.slice(0, 4));
  const isZipHeader =
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x50 &&
    headerBytes[1] === 0x4b &&
    headerBytes[2] === 0x03 &&
    headerBytes[3] === 0x04;

  if (isZipHeader || lowerName.endsWith(".docx")) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docXmlFile = zip.file("word/document.xml");
    if (!docXmlFile) {
      throw new Error("Invalid .docx structure: missing word/document.xml.");
    }

    // Parse relationships for embedded media
    const relsMap = new Map<string, string>();
    const relsFile = zip.file("word/_rels/document.xml.rels");
    if (relsFile) {
      const relsXml = await relsFile.async("string");
      const parser = new DOMParser();
      const relsDom = parser.parseFromString(relsXml, "application/xml");
      const relNodes = Array.from(relsDom.getElementsByTagName("Relationship"));
      for (const rel of relNodes) {
        const id = rel.getAttribute("Id");
        const target = rel.getAttribute("Target");
        if (id && target) {
          relsMap.set(id, target.replace(/^\/+/, ""));
        }
      }
    }

    // Parse styles.xml
    const stylesFile = zip.file("word/styles.xml");
    const { styles, defaultFontSizePt } = stylesFile
      ? parseStylesXml(await stylesFile.async("string"))
      : { styles: new Map<string, StyleDef>(), defaultFontSizePt: 11 };

    // Parse numbering.xml
    const numberingFile = zip.file("word/numbering.xml");
    const numberingInfo = numberingFile
      ? parseNumberingXml(await numberingFile.async("string"))
      : { numToAbstract: new Map(), abstractFormats: new Map() };

    const listCounters = new Map<string, number>();

    // Cache decoded embedded images by relId
    const imageCache = new Map<string, DocImage | null>();
    const loadEmbeddedImage = async (
      embedId: string,
      displayWidthPt?: number,
      displayHeightPt?: number
    ): Promise<DocImage | null> => {
      const cached = imageCache.get(embedId);
      if (cached !== undefined) {
        if (!cached) return null;
        return {
          ...cached,
          displayWidthPt: displayWidthPt ?? cached.displayWidthPt,
          displayHeightPt: displayHeightPt ?? cached.displayHeightPt,
        };
      }

      const targetPath = relsMap.get(embedId);
      if (!targetPath) {
        imageCache.set(embedId, null);
        return null;
      }

      const normalizedPath = targetPath.startsWith("word/")
        ? targetPath
        : targetPath.startsWith("../")
        ? targetPath.replace(/^\.\.\//, "")
        : `word/${targetPath}`;

      const mediaFile = zip.file(normalizedPath);
      if (!mediaFile) {
        imageCache.set(embedId, null);
        return null;
      }

      try {
        const imgBytes = await mediaFile.async("uint8array");
        const lowerTarget = normalizedPath.toLowerCase();
        if (
          lowerTarget.endsWith(".png") ||
          lowerTarget.endsWith(".jpg") ||
          lowerTarget.endsWith(".jpeg") ||
          lowerTarget.endsWith(".webp") ||
          lowerTarget.endsWith(".gif") ||
          lowerTarget.endsWith(".bmp")
        ) {
          let mimeType: "image/jpeg" | "image/png" = lowerTarget.endsWith(".png")
            ? "image/png"
            : "image/jpeg";
          const rawMime = lowerTarget.endsWith(".png")
            ? "image/png"
            : lowerTarget.endsWith(".webp")
            ? "image/webp"
            : lowerTarget.endsWith(".gif")
            ? "image/gif"
            : lowerTarget.endsWith(".bmp")
            ? "image/bmp"
            : "image/jpeg";

          const rawBlob = new Blob([imgBytes], { type: rawMime });
          const rawDataUrl = await new Promise<string>((res) => {
            const reader = new FileReader();
            reader.onloadend = () => res(String(reader.result || ""));
            reader.readAsDataURL(rawBlob);
          });

          const loadedImg = await new Promise<HTMLImageElement | null>((res) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = () => res(null);
            img.src = rawDataUrl;
          });

          const width = loadedImg?.naturalWidth || 400;
          const height = loadedImg?.naturalHeight || 300;
          let finalBytes = imgBytes;
          let finalDataUrl = rawDataUrl;

          // Transcode WEBP/GIF/BMP to PNG so pdf-lib can always embed it
          if (rawMime !== "image/png" && rawMime !== "image/jpeg" && loadedImg) {
            const c = document.createElement("canvas");
            c.width = width;
            c.height = height;
            const ctx = c.getContext("2d");
            if (ctx) {
              ctx.drawImage(loadedImg, 0, 0);
              const pngBlob = await new Promise<Blob | null>((res) =>
                c.toBlob((b) => res(b), "image/png")
              );
              if (pngBlob) {
                finalBytes = new Uint8Array(await pngBlob.arrayBuffer());
                finalDataUrl = c.toDataURL("image/png");
                mimeType = "image/png";
              }
            }
            c.width = 0;
            c.height = 0;
          }

          const docImg: DocImage = {
            dataUrl: finalDataUrl,
            mimeType,
            bytes: finalBytes,
            width,
            height,
            displayWidthPt,
            displayHeightPt,
          };
          imageCache.set(embedId, docImg);
          return docImg;
        }
      } catch (err) {
        logger.warn("Skipped embedded DOCX image:", err);
      }

      imageCache.set(embedId, null);
      return null;
    };

    const extractImagesFromRun = async (run: Element): Promise<DocImage[]> => {
      const imgs: DocImage[] = [];
      const drawings = [
        ...Array.from(run.getElementsByTagName("w:drawing")),
        ...Array.from(run.getElementsByTagName("drawing")),
      ];
      for (const drawing of drawings) {
        let displayWidthPt: number | undefined;
        let displayHeightPt: number | undefined;
        const extents = [
          ...Array.from(drawing.getElementsByTagName("wp:extent")),
          ...Array.from(drawing.getElementsByTagName("extent")),
        ];
        if (extents[0]) {
          const cx = parseInt(extents[0].getAttribute("cx") || "", 10);
          const cy = parseInt(extents[0].getAttribute("cy") || "", 10);
          // 1 pt = 12700 EMU
          if (Number.isFinite(cx) && cx > 0) displayWidthPt = cx / 12700;
          if (Number.isFinite(cy) && cy > 0) displayHeightPt = cy / 12700;
        }
        const blips = [
          ...Array.from(drawing.getElementsByTagName("a:blip")),
          ...Array.from(drawing.getElementsByTagName("blip")),
        ];
        for (const blip of blips) {
          const embedId = blip.getAttribute("r:embed") || blip.getAttribute("embed");
          if (embedId) {
            const loaded = await loadEmbeddedImage(embedId, displayWidthPt, displayHeightPt);
            if (loaded) imgs.push(loaded);
          }
        }
      }

      // Also check legacy VML imagedata (<w:pict><v:shape><v:imagedata r:id="..."/>)
      if (drawings.length === 0) {
        const vmlImgs = [
          ...Array.from(run.getElementsByTagName("v:imagedata")),
          ...Array.from(run.getElementsByTagName("imagedata")),
        ];
        for (const vImg of vmlImgs) {
          const embedId = vImg.getAttribute("r:id") || vImg.getAttribute("id");
          if (embedId) {
            const loaded = await loadEmbeddedImage(embedId);
            if (loaded) imgs.push(loaded);
          }
        }
      }

      return imgs;
    };

    const parseParagraphElement = async (
      pNode: Element,
      inTableCell: boolean,
      defaultCellBold?: boolean,
      defaultCellColor?: DocColor
    ): Promise<{ paragraphs: DocParagraph[]; images: DocImage[]; hasPageBreakBefore: boolean; hasPageBreakAfter: boolean }> => {
      const paragraphs: DocParagraph[] = [];
      const images: DocImage[] = [];
      let hasPageBreakBefore = false;
      let hasPageBreakAfter = false;

      let style: DocParagraph["style"] = "body";
      let align: DocParagraph["align"] = "left";
      let spaceBeforePt: number | undefined;
      let spaceAfterPt: number | undefined;
      let indentLeftPt: number | undefined;
      let listMarker: string | undefined;
      let listLevel: number | undefined;
      let shading: DocColor | undefined;

      const pPr = getDirectChild(pNode, "pPr");
      const pStyleId = getAttr(getDirectChild(pPr, "pStyle"), "val") || undefined;
      const resolvedStyle = resolveStyleChain(styles, pStyleId);

      if (resolvedStyle) {
        const sName = `${resolvedStyle.id} ${resolvedStyle.name}`.toLowerCase();
        if (sName.includes("title")) style = "title";
        else if (sName.includes("heading 1") || sName.includes("heading1") || resolvedStyle.id === "1") style = "h1";
        else if (sName.includes("heading 2") || sName.includes("heading2") || resolvedStyle.id === "2") style = "h2";
        else if (sName.includes("heading 3") || sName.includes("heading3") || resolvedStyle.id === "3") style = "h3";
        else if (sName.includes("list")) style = "list";

        if (resolvedStyle.align) align = resolvedStyle.align;
        if (resolvedStyle.spaceBeforePt !== undefined) spaceBeforePt = resolvedStyle.spaceBeforePt;
        if (resolvedStyle.spaceAfterPt !== undefined) spaceAfterPt = resolvedStyle.spaceAfterPt;
      } else if (pStyleId) {
        const sv = pStyleId.toLowerCase();
        if (sv.includes("title")) style = "title";
        else if (sv.includes("heading1") || sv === "h1" || sv === "1") style = "h1";
        else if (sv.includes("heading2") || sv === "h2" || sv === "2") style = "h2";
        else if (sv.includes("heading3") || sv === "h3" || sv === "3") style = "h3";
        else if (sv.includes("list")) style = "list";
      }

      let pDefaultBold = resolvedStyle?.bold ?? defaultCellBold ?? false;
      let pDefaultItalic = resolvedStyle?.italic ?? false;
      let pDefaultFontSize = resolvedStyle?.fontSizePt ?? (inTableCell ? Math.min(defaultFontSizePt, 10) : defaultFontSizePt);
      let pDefaultColor = resolvedStyle?.color ?? defaultCellColor;

      if (pPr) {
        if (getDirectChild(pPr, "pageBreakBefore")) {
          const val = parseBoolProp(getDirectChild(pPr, "pageBreakBefore"));
          if (val !== false) hasPageBreakBefore = true;
        }

        const jcVal = parseAlign(getAttr(getDirectChild(pPr, "jc"), "val"));
        if (jcVal) align = jcVal;

        const spacing = getDirectChild(pPr, "spacing");
        if (spacing) {
          const before = parseInt(getAttr(spacing, "before") || "", 10);
          const after = parseInt(getAttr(spacing, "after") || "", 10);
          if (Number.isFinite(before)) spaceBeforePt = Math.min(36, twipsToPt(before));
          if (Number.isFinite(after)) spaceAfterPt = Math.min(36, twipsToPt(after));
        }

        const ind = getDirectChild(pPr, "ind");
        if (ind) {
          const leftTwips = parseInt(getAttr(ind, "left") || getAttr(ind, "start") || "", 10);
          if (Number.isFinite(leftTwips) && leftTwips > 0) {
            indentLeftPt = Math.min(120, twipsToPt(leftTwips));
          }
        }

        shading = parseShading(getDirectChild(pPr, "shd"));

        const pRPr = getDirectChild(pPr, "rPr");
        if (pRPr) {
          const b = parseBoolProp(getDirectChild(pRPr, "b"));
          if (b !== undefined) pDefaultBold = b;
          const it = parseBoolProp(getDirectChild(pRPr, "i"));
          if (it !== undefined) pDefaultItalic = it;
          const sz = getDirectChild(pRPr, "sz");
          if (sz) {
            const halfPts = parseInt(getAttr(sz, "val") || "", 10);
            if (Number.isFinite(halfPts) && halfPts > 0) pDefaultFontSize = halfPts / 2;
          }
          const col = parseHexColor(getAttr(getDirectChild(pRPr, "color"), "val"));
          if (col) pDefaultColor = col;
        }

        const numPr = getDirectChild(pPr, "numPr");
        if (numPr) {
          const numId = getAttr(getDirectChild(numPr, "numId"), "val");
          const ilvlRaw = parseInt(getAttr(getDirectChild(numPr, "ilvl"), "val") || "0", 10);
          const ilvl = Number.isFinite(ilvlRaw) ? ilvlRaw : 0;
          if (numId && numId !== "0") {
            if (style === "body") style = "list";
            listLevel = ilvl;
            const absId = numberingInfo.numToAbstract.get(numId);
            const fmt = (absId && numberingInfo.abstractFormats.get(absId)?.get(ilvl)) || "bullet";
            const key = `${numId}_${ilvl}`;
            const nextCount = (listCounters.get(key) || 0) + 1;
            listCounters.set(key, nextCount);
            listMarker = formatListNumber(nextCount, fmt);
          }
        }
      }

      if (style === "list" && !listMarker) {
        listMarker = "• ";
      }

      const runNodes = collectParagraphRunNodes(pNode);
      let currentLineRuns: DocRun[] = [];
      let maxFontSizePt = 0;

      const flushLine = () => {
        const joined = currentLineRuns.map((r) => r.text).join("");
        if (joined.trim().length > 0) {
          const nonEmptyRuns = currentLineRuns.filter((r) => r.text.trim().length > 0);
          const allBold = nonEmptyRuns.length > 0 && nonEmptyRuns.every((r) => r.bold);
          const allItalic = nonEmptyRuns.length > 0 && nonEmptyRuns.every((r) => r.italic);
          let inferredStyle = style;
          if (!inTableCell && inferredStyle === "body" && maxFontSizePt > 0) {
            if (maxFontSizePt >= 20) inferredStyle = "title";
            else if (maxFontSizePt >= 16) inferredStyle = "h1";
            else if (maxFontSizePt >= 14) inferredStyle = "h2";
            else if (maxFontSizePt >= 12.5 && allBold) inferredStyle = "h3";
          }

          paragraphs.push({
            runs: currentLineRuns,
            text: joined,
            style: inferredStyle,
            listMarker: paragraphs.length === 0 ? listMarker : undefined,
            listLevel,
            bold: allBold,
            italic: allItalic,
            align,
            fontSizePt: maxFontSizePt > 0 ? maxFontSizePt : pDefaultFontSize,
            spaceBeforePt: paragraphs.length === 0 ? spaceBeforePt : 0,
            spaceAfterPt,
            indentLeftPt,
            color: pDefaultColor,
            shading,
          });
        }
        currentLineRuns = [];
      };

      for (const run of runNodes) {
        // Extract embedded images inside this run
        const runImages = await extractImagesFromRun(run);
        if (runImages.length > 0) {
          images.push(...runImages);
        }

        const rPr = getDirectChild(run, "rPr");
        let rBold = pDefaultBold;
        let rItalic = pDefaultItalic;
        let rUnderline = false;
        let rStrike = false;
        let rFontSize = pDefaultFontSize;
        let rColor = pDefaultColor;

        if (rPr) {
          const b = parseBoolProp(getDirectChild(rPr, "b"));
          if (b !== undefined) rBold = b;
          const it = parseBoolProp(getDirectChild(rPr, "i"));
          if (it !== undefined) rItalic = it;
          const uEl = getDirectChild(rPr, "u");
          if (uEl) {
            const uVal = (getAttr(uEl, "val") || "single").toLowerCase();
            rUnderline = uVal !== "none";
          }
          const st = parseBoolProp(getDirectChild(rPr, "strike"));
          if (st !== undefined) rStrike = st;

          const szEl = getDirectChild(rPr, "sz");
          if (szEl) {
            const halfPts = parseInt(getAttr(szEl, "val") || "", 10);
            if (Number.isFinite(halfPts) && halfPts > 0) {
              rFontSize = halfPts / 2;
              if (rFontSize > maxFontSizePt) maxFontSizePt = rFontSize;
            }
          }
          const col = parseHexColor(getAttr(getDirectChild(rPr, "color"), "val"));
          if (col) rColor = col;
        }

        let runBuf = "";
        const pushRunBuf = () => {
          if (runBuf.length > 0) {
            // Merge with previous run if identical formatting
            const prev = currentLineRuns[currentLineRuns.length - 1];
            if (
              prev &&
              prev.bold === rBold &&
              prev.italic === rItalic &&
              prev.underline === rUnderline &&
              prev.strike === rStrike &&
              prev.fontSizePt === rFontSize &&
              prev.color?.hex === rColor?.hex
            ) {
              prev.text += runBuf;
            } else {
              currentLineRuns.push({
                text: runBuf,
                bold: rBold,
                italic: rItalic,
                underline: rUnderline,
                strike: rStrike,
                fontSizePt: rFontSize,
                color: rColor,
              });
            }
            runBuf = "";
          }
        };

        for (let ci = 0; ci < run.childNodes.length; ci++) {
          const child = run.childNodes[ci];
          if (child.nodeType !== 1) continue;
          const childEl = child as Element;
          const cn = localNameOf(childEl);
          if (cn === "t") {
            runBuf += childEl.textContent || "";
          } else if (cn === "tab") {
            runBuf += "    ";
          } else if (cn === "nbhyphen") {
            runBuf += "-";
          } else if (cn === "sym") {
            const charCode = parseInt(getAttr(childEl, "char") || "", 16);
            if (Number.isFinite(charCode) && charCode > 0 && charCode < 0x10000) {
              runBuf += String.fromCharCode(charCode);
            }
          } else if (cn === "br" || cn === "cr") {
            const brType = (getAttr(childEl, "type") || "").toLowerCase();
            pushRunBuf();
            if (brType === "page" && !inTableCell) {
              flushLine();
              hasPageBreakAfter = true;
            } else {
              flushLine();
            }
          }
        }
        pushRunBuf();
      }

      flushLine();
      return { paragraphs, images, hasPageBreakBefore, hasPageBreakAfter };
    };

    /**
     * Parses a <w:tbl> element using DIRECT child traversal (never corrupting nested tables),
     * preserving gridCol widths, tcW widths, gridSpan (colSpan), vMerge (rowSpan),
     * cell shading, borders, margins, alignment, multi-paragraph cells, and cell images.
     */
    const parseTableElement = async (tblNode: Element): Promise<DocTable | null> => {
      const tblPr = getDirectChild(tblNode, "tblPr");
      const tblStyleId = getAttr(getDirectChild(tblPr, "tblStyle"), "val") || undefined;
      const tblStyle = resolveStyleChain(styles, tblStyleId);

      // Table alignment
      const alignRaw = parseAlign(getAttr(getDirectChild(tblPr, "jc"), "val"));
      const align: "left" | "center" | "right" =
        alignRaw === "center" || alignRaw === "right" ? alignRaw : "left";

      // Table preferred width
      let tableWidthPt: number | undefined;
      let tableWidthPct: number | undefined;
      const tblW = getDirectChild(tblPr, "tblW");
      if (tblW) {
        const wVal = parseInt(getAttr(tblW, "w") || "", 10);
        const wType = (getAttr(tblW, "type") || "dxa").toLowerCase();
        if (Number.isFinite(wVal) && wVal > 0) {
          if (wType === "dxa") tableWidthPt = twipsToPt(wVal);
          else if (wType === "pct") tableWidthPct = Math.min(1, wVal / 5000);
        }
      }

      // Table look flags
      const tblLook = getDirectChild(tblPr, "tblLook");
      const firstRowEnabled = tblLook ? getAttr(tblLook, "firstRow") !== "0" : true;
      const hBandEnabled = tblLook ? getAttr(tblLook, "noHBand") !== "1" : true;
      const lastRowEnabled = tblLook ? getAttr(tblLook, "lastRow") === "1" : false;

      // Table borders: merge style borders + explicit tblPr/tblBorders
      const styleBorders = tblStyle?.tblBorders || {};
      const explicitTblBorders = parseBordersContainer(getDirectChild(tblPr, "tblBorders"));
      const mergedBorders = { ...styleBorders, ...explicitTblBorders };
      const hasExplicitBorders = Object.keys(mergedBorders).length > 0;

      // If Word table defines NO borders at all (neither in tblPr nor style), use subtle grid default
      // unless tblStyle explicitly says "TableNormal" / borderless
      const isExplicitlyBorderless =
        hasExplicitBorders &&
        Object.values(mergedBorders).every((b) => b && !b.visible);

      const fallbackBorder: BorderSpec = isExplicitlyBorderless
        ? { ...NONE_BORDER }
        : { ...DEFAULT_VISIBLE_BORDER };

      const defaultBorders: DocTable["defaultBorders"] = {
        top: mergedBorders.top ?? fallbackBorder,
        bottom: mergedBorders.bottom ?? fallbackBorder,
        left: mergedBorders.left ?? fallbackBorder,
        right: mergedBorders.right ?? fallbackBorder,
        insideH: mergedBorders.insideH ?? fallbackBorder,
        insideV: mergedBorders.insideV ?? fallbackBorder,
      };

      // Default cell margins
      const defaultMargins: CellMargins = {
        ...DEFAULT_CELL_MARGINS,
        ...(tblStyle?.tblCellMar || {}),
        ...parseCellMargins(getDirectChild(tblPr, "tblCellMar")),
      };

      // Column grid widths from <w:tblGrid><w:gridCol w:w="..."/>
      const tblGrid = getDirectChild(tblNode, "tblGrid");
      const gridColWidthsPt: number[] = [];
      if (tblGrid) {
        for (const gc of getDirectChildren(tblGrid, "gridCol")) {
          const wTwips = parseInt(getAttr(gc, "w") || "", 10);
          gridColWidthsPt.push(Number.isFinite(wTwips) && wTwips > 0 ? twipsToPt(wTwips) : 0);
        }
      }

      // Collect DIRECT <w:tr> rows (also unwrapping any w:sdt wrapping rows)
      const collectDirectRows = (el: Element): Element[] => {
        const list: Element[] = [];
        for (let i = 0; i < el.childNodes.length; i++) {
          const c = el.childNodes[i];
          if (c.nodeType !== 1) continue;
          const ce = c as Element;
          const ln = localNameOf(ce);
          if (ln === "tr") list.push(ce);
          else if (ln === "sdt") {
            const sc = getDirectChild(ce, "sdtContent");
            if (sc) list.push(...collectDirectRows(sc));
          }
        }
        return list;
      };

      const trNodes = collectDirectRows(tblNode);
      if (trNodes.length === 0) return null;

      // Track active vMerge origin cell per logical column index
      const activeVMergeOrigin = new Map<number, DocTableCell>();
      const rows: DocTableRow[] = [];
      let totalCols = gridColWidthsPt.length;

      for (let rIdx = 0; rIdx < trNodes.length; rIdx++) {
        const tr = trNodes[rIdx];
        const trPr = getDirectChild(tr, "trPr");
        const isHeaderRow = Boolean(getDirectChild(trPr, "tblHeader"));
        const cantSplit = Boolean(getDirectChild(trPr, "cantSplit"));

        let minHeightPt: number | undefined;
        let exactHeightPt: number | undefined;
        const trHeight = getDirectChild(trPr, "trHeight");
        if (trHeight) {
          const hVal = parseInt(getAttr(trHeight, "val") || "", 10);
          const hRule = (getAttr(trHeight, "hRule") || "atLeast").toLowerCase();
          if (Number.isFinite(hVal) && hVal > 0) {
            const pts = twipsToPt(hVal);
            if (hRule === "exact") exactHeightPt = pts;
            else minHeightPt = pts;
          }
        }

        const gridBefore = Math.max(
          0,
          parseInt(getAttr(getDirectChild(trPr, "gridBefore"), "val") || "0", 10) || 0
        );

        const rowCells: DocTableCell[] = [];
        let colCursor = 0;

        // Leading empty gridBefore cells if any
        for (let gb = 0; gb < gridBefore; gb++) {
          rowCells.push({
            colIndex: colCursor,
            rowIndex: rIdx,
            colSpan: 1,
            rowSpan: 1,
            isMergedContinuation: false,
            paragraphs: [],
            images: [],
            vAlign: "top",
            borders: {},
          });
          activeVMergeOrigin.delete(colCursor);
          colCursor++;
        }

        // Collect DIRECT <w:tc> cells (unwrapping w:sdt if needed)
        const collectDirectCells = (rowEl: Element): Element[] => {
          const list: Element[] = [];
          for (let i = 0; i < rowEl.childNodes.length; i++) {
            const c = rowEl.childNodes[i];
            if (c.nodeType !== 1) continue;
            const ce = c as Element;
            const ln = localNameOf(ce);
            if (ln === "tc") list.push(ce);
            else if (ln === "sdt") {
              const sc = getDirectChild(ce, "sdtContent");
              if (sc) list.push(...collectDirectCells(sc));
            }
          }
          return list;
        };

        const tcNodes = collectDirectCells(tr);
        const isStyledFirstRow = rIdx === 0 && firstRowEnabled && (isHeaderRow || Boolean(tblStyle?.firstRowShading || tblStyle?.firstRowBold));
        const isStyledLastRow = rIdx === trNodes.length - 1 && lastRowEnabled;
        const isBandedRow = rIdx > 0 && rIdx % 2 === 1 && hBandEnabled && Boolean(tblStyle?.bandRowShading);

        for (const tc of tcNodes) {
          const tcPr = getDirectChild(tc, "tcPr");

          // colSpan via gridSpan
          const gridSpanEl = getDirectChild(tcPr, "gridSpan");
          const colSpan = Math.max(1, parseInt(getAttr(gridSpanEl, "val") || "1", 10) || 1);

          // Cell preferred width
          let widthPt: number | undefined;
          let widthPct: number | undefined;
          const tcW = getDirectChild(tcPr, "tcW");
          if (tcW) {
            const wVal = parseInt(getAttr(tcW, "w") || "", 10);
            const wType = (getAttr(tcW, "type") || "dxa").toLowerCase();
            if (Number.isFinite(wVal) && wVal > 0) {
              if (wType === "dxa") widthPt = twipsToPt(wVal);
              else if (wType === "pct") widthPct = Math.min(1, wVal / 5000);
            }
          }

          // Vertical merge handling (vMerge)
          const vMergeEl = getDirectChild(tcPr, "vMerge");
          let isVMergeContinue = false;
          let isVMergeRestart = false;
          if (vMergeEl) {
            const vmVal = (getAttr(vMergeEl, "val") || "").toLowerCase();
            if (vmVal === "restart") {
              isVMergeRestart = true;
            } else {
              isVMergeContinue = true;
            }
          }

          // Borders on this cell
          const tcBordersRaw = parseBordersContainer(getDirectChild(tcPr, "tcBorders"));
          const cellBorders: CellBorders = {
            top: tcBordersRaw.top,
            bottom: tcBordersRaw.bottom,
            left: tcBordersRaw.left,
            right: tcBordersRaw.right,
          };
          if (isStyledLastRow && tblStyle?.lastRowTopBorder && !cellBorders.top) {
            cellBorders.top = tblStyle.lastRowTopBorder;
          }

          // Vertical alignment
          const vAlignRaw = (getAttr(getDirectChild(tcPr, "vAlign"), "val") || "top").toLowerCase();
          const vAlign: DocTableCell["vAlign"] =
            vAlignRaw === "center" ? "center" : vAlignRaw === "bottom" ? "bottom" : "top";

          // Cell shading (explicit cell fill > style conditional fill)
          let shading = parseShading(getDirectChild(tcPr, "shd"));
          if (!shading) {
            if (isStyledFirstRow && tblStyle?.firstRowShading) {
              shading = tblStyle.firstRowShading;
            } else if (isBandedRow && tblStyle?.bandRowShading) {
              shading = tblStyle.bandRowShading;
            }
          }

          const cellMargins = parseCellMargins(getDirectChild(tcPr, "tcMar"));

          if (isVMergeContinue) {
            const origin = activeVMergeOrigin.get(colCursor);
            if (origin) {
              origin.rowSpan += 1;
              // Propagate bottom border from final continued cell onto origin cell
              if (cellBorders.bottom) {
                origin.borders.bottom = cellBorders.bottom;
              }
            }
            rowCells.push({
              colIndex: colCursor,
              rowIndex: rIdx,
              colSpan,
              rowSpan: 1,
              isMergedContinuation: true,
              widthPt,
              widthPct,
              paragraphs: [],
              images: [],
              shading,
              vAlign,
              borders: cellBorders,
              margins: Object.keys(cellMargins).length > 0 ? cellMargins : undefined,
            });
            colCursor += colSpan;
            continue;
          }

          // Parse all logical blocks inside this <w:tc> (paragraphs + nested tables flattened cleanly)
          const cellParagraphs: DocParagraph[] = [];
          const cellImages: DocImage[] = [];
          const defaultCellBold =
            (isStyledFirstRow && (tblStyle?.firstRowBold ?? isHeaderRow)) ||
            (isStyledLastRow && tblStyle?.lastRowBold) ||
            false;
          const defaultCellColor = isStyledFirstRow ? tblStyle?.firstRowColor : undefined;

          const tcChildren = collectLogicalBlockNodes(tc);
          for (const childNode of tcChildren) {
            const cn = localNameOf(childNode);
            if (cn === "p") {
              const parsed = await parseParagraphElement(
                childNode,
                true,
                defaultCellBold,
                defaultCellColor
              );
              cellParagraphs.push(...parsed.paragraphs);
              cellImages.push(...parsed.images);
            } else if (cn === "tbl") {
              // Flatten nested table rows cleanly into readable lines inside this cell
              const nestedRows = collectDirectRows(childNode);
              for (const nTr of nestedRows) {
                const nCells = collectDirectCells(nTr);
                const cellTexts: string[] = [];
                for (const nTc of nCells) {
                  const nParts: string[] = [];
                  for (const np of collectLogicalBlockNodes(nTc)) {
                    if (localNameOf(np) === "p") {
                      const pRes = await parseParagraphElement(np, true, defaultCellBold, defaultCellColor);
                      for (const pp of pRes.paragraphs) {
                        if (pp.text.trim()) nParts.push(pp.text.trim());
                      }
                      cellImages.push(...pRes.images);
                    }
                  }
                  if (nParts.length > 0) cellTexts.push(nParts.join(" "));
                }
                if (cellTexts.length > 0) {
                  const line = cellTexts.join("  |  ");
                  cellParagraphs.push({
                    runs: [
                      {
                        text: line,
                        bold: defaultCellBold,
                        italic: false,
                        underline: false,
                        strike: false,
                        fontSizePt: Math.min(defaultFontSizePt, 9.5),
                        color: defaultCellColor,
                      },
                    ],
                    text: line,
                    style: "body",
                    align: "left",
                    fontSizePt: Math.min(defaultFontSizePt, 9.5),
                    color: defaultCellColor,
                  });
                }
              }
            }
          }

          const cellObj: DocTableCell = {
            colIndex: colCursor,
            rowIndex: rIdx,
            colSpan,
            rowSpan: 1,
            isMergedContinuation: false,
            widthPt,
            widthPct,
            paragraphs: cellParagraphs,
            images: cellImages,
            shading,
            vAlign,
            borders: cellBorders,
            margins: Object.keys(cellMargins).length > 0 ? cellMargins : undefined,
            isHeaderCell: isHeaderRow || isStyledFirstRow,
            textColorOverride: defaultCellColor,
          };

          rowCells.push(cellObj);

          // Update active vMerge tracking
          if (isVMergeRestart) {
            for (let c = colCursor; c < colCursor + colSpan; c++) {
              activeVMergeOrigin.set(c, cellObj);
            }
          } else {
            for (let c = colCursor; c < colCursor + colSpan; c++) {
              activeVMergeOrigin.delete(c);
            }
          }

          colCursor += colSpan;
        }

        if (colCursor > totalCols) totalCols = colCursor;
        rows.push({
          cells: rowCells,
          isHeader: isHeaderRow,
          cantSplit,
          minHeightPt,
          exactHeightPt,
        });
      }

      if (rows.length === 0 || totalCols === 0) return null;

      // Ensure gridColWidthsPt has length === totalCols
      while (gridColWidthsPt.length < totalCols) {
        gridColWidthsPt.push(0);
      }

      // Fill missing gridCol widths from single-span cells that have explicit tcW in points
      for (let c = 0; c < totalCols; c++) {
        if (gridColWidthsPt[c] <= 0) {
          for (const row of rows) {
            const match = row.cells.find(
              (cell) => !cell.isMergedContinuation && cell.colIndex === c && cell.colSpan === 1 && cell.widthPt && cell.widthPt > 0
            );
            if (match?.widthPt) {
              gridColWidthsPt[c] = match.widthPt;
              break;
            }
          }
        }
      }

      return {
        rows,
        totalCols,
        gridColWidthsPt,
        tableWidthPt,
        tableWidthPct,
        align,
        defaultBorders,
        defaultMargins,
        hasExplicitBorders,
      };
    };

    const xmlText = await docXmlFile.async("string");
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, "application/xml");

    const body =
      xmlDoc.getElementsByTagName("w:body")[0] ||
      xmlDoc.getElementsByTagName("body")[0];
    if (!body) {
      throw new Error("Could not locate document body in word/document.xml.");
    }

    // Parse page setup from w:sectPr
    const pageSetup: ParsedWordDocument["pageSetup"] = {
      orientation: "portrait",
    };
    const sectPr = getDirectChild(body, "sectPr");
    if (sectPr) {
      const pgSz = getDirectChild(sectPr, "pgSz");
      if (pgSz) {
        const w = parseInt(getAttr(pgSz, "w") || "", 10);
        const h = parseInt(getAttr(pgSz, "h") || "", 10);
        const orient = (getAttr(pgSz, "orient") || "").toLowerCase();
        if (Number.isFinite(w) && w > 0) pageSetup.widthPt = twipsToPt(w);
        if (Number.isFinite(h) && h > 0) pageSetup.heightPt = twipsToPt(h);
        if (orient === "landscape" || (pageSetup.widthPt && pageSetup.heightPt && pageSetup.widthPt > pageSetup.heightPt)) {
          pageSetup.orientation = "landscape";
        }
      }
      const pgMar = getDirectChild(sectPr, "pgMar");
      if (pgMar) {
        const t = parseInt(getAttr(pgMar, "top") || "", 10);
        const b = parseInt(getAttr(pgMar, "bottom") || "", 10);
        const l = parseInt(getAttr(pgMar, "left") || "", 10);
        const r = parseInt(getAttr(pgMar, "right") || "", 10);
        if (Number.isFinite(t)) pageSetup.marginTopPt = twipsToPt(t);
        if (Number.isFinite(b)) pageSetup.marginBottomPt = twipsToPt(b);
        if (Number.isFinite(l)) pageSetup.marginLeftPt = twipsToPt(l);
        if (Number.isFinite(r)) pageSetup.marginRightPt = twipsToPt(r);
      }
    }

    const blocks: DocBlock[] = [];
    const bodyNodes = collectLogicalBlockNodes(body);

    for (const node of bodyNodes) {
      const tag = localNameOf(node);
      if (tag === "p") {
        const parsed = await parseParagraphElement(node, false);
        if (parsed.hasPageBreakBefore && blocks.length > 0) {
          blocks.push({ type: "pageBreak" });
        }
        for (const img of parsed.images) {
          blocks.push({ type: "image", ...img });
        }
        for (const p of parsed.paragraphs) {
          blocks.push({ type: "paragraph", ...p });
        }
        if (parsed.hasPageBreakAfter) {
          blocks.push({ type: "pageBreak" });
        }
      } else if (tag === "tbl") {
        const table = await parseTableElement(node);
        if (table) {
          blocks.push({ type: "table", ...table });
        }
      }
    }

    if (blocks.length === 0) {
      const fallbackText = (body.textContent || "").trim();
      if (fallbackText) {
        blocks.push({
          type: "paragraph",
          runs: [{ text: fallbackText, bold: false, italic: false, underline: false, strike: false }],
          text: fallbackText,
          style: "body",
          align: "left",
        });
      }
    }

    return { blocks, pageSetup };
  }

  // Fallback for plain text / RTF / legacy .doc text extraction
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let rawString = decoder.decode(arrayBuffer);

  if (lowerName.endsWith(".rtf") || rawString.startsWith("{\\rtf")) {
    rawString = rawString
      .replace(/\\par[d]?/g, "\n")
      .replace(/\{\\[^{}]+\}/g, "")
      .replace(/\\[a-zA-Z]+\d*\s?/g, "")
      .replace(/[{}]/g, "");
  }

  const lines = rawString.split(/\r?\n/);
  const blocks: DocBlock[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      blocks.push({
        type: "paragraph",
        runs: [{ text: trimmed, bold: false, italic: false, underline: false, strike: false }],
        text: trimmed,
        style: "body",
        align: "left",
      });
    }
  }

  if (blocks.length === 0) {
    throw new Error("No readable text content found in the selected document.");
  }

  return {
    blocks,
    pageSetup: { orientation: "portrait" },
  };
}

/**
 * Computes final column widths in points for a table given maxContentWidth.
 * Respects DOCX tblGrid/tcW widths, falls back to content-proportional widths if auto,
 * and ensures every column has enough width without overflowing the page.
 */
export function computeTableColumnWidths(table: DocTable, maxContentWidth: number): number[] {
  const n = Math.max(1, table.totalCols);
  const raw = table.gridColWidthsPt.slice(0, n);
  while (raw.length < n) raw.push(0);

  // Measure content weights for columns that have 0/auto width (or as fallback)
  const contentMaxLen = new Array<number>(n).fill(4);
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (cell.isMergedContinuation) continue;
      if (cell.colSpan === 1 && cell.colIndex < n) {
        const textLen = cell.paragraphs.reduce((acc, p) => Math.max(acc, p.text.trim().length), 0);
        const clamped = Math.max(4, Math.min(48, textLen));
        if (clamped > contentMaxLen[cell.colIndex]) {
          contentMaxLen[cell.colIndex] = clamped;
        }
      }
    }
  }

  // Also check single-span widthPct if any
  const pctWidths = new Array<number>(n).fill(0);
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (!cell.isMergedContinuation && cell.colSpan === 1 && cell.widthPct && cell.colIndex < n) {
        if (pctWidths[cell.colIndex] === 0) {
          pctWidths[cell.colIndex] = cell.widthPct;
        }
      }
    }
  }

  const hasAllGridWidths = raw.every((w) => w > 0);
  const hasSomeGridWidths = raw.some((w) => w > 0);
  const hasAllPctWidths = pctWidths.every((p) => p > 0);

  let targetTableWidth = maxContentWidth;
  if (table.tableWidthPct && table.tableWidthPct > 0.1) {
    targetTableWidth = Math.min(maxContentWidth, maxContentWidth * table.tableWidthPct);
  } else if (table.tableWidthPt && table.tableWidthPt > 40) {
    targetTableWidth = Math.min(maxContentWidth, table.tableWidthPt);
  } else if (hasAllGridWidths) {
    const gridSum = raw.reduce((a, b) => a + b, 0);
    // Use exact Word table width if it fits nicely, otherwise scale proportionally to maxContentWidth
    targetTableWidth = gridSum > maxContentWidth ? maxContentWidth : Math.max(gridSum, Math.min(maxContentWidth, gridSum));
  }

  let widths: number[];
  if (hasAllGridWidths) {
    const sum = raw.reduce((a, b) => a + b, 0);
    widths = raw.map((w) => (w / sum) * targetTableWidth);
  } else if (hasAllPctWidths) {
    const sum = pctWidths.reduce((a, b) => a + b, 0);
    widths = pctWidths.map((p) => (p / sum) * targetTableWidth);
  } else if (hasSomeGridWidths) {
    const knownSum = raw.reduce((a, b) => a + b, 0);
    const missingIndices = raw.map((w, idx) => (w <= 0 ? idx : -1)).filter((idx) => idx >= 0);
    const remaining = Math.max(missingIndices.length * 36, targetTableWidth - knownSum);
    const weightSum = missingIndices.reduce((acc, idx) => acc + contentMaxLen[idx], 0) || missingIndices.length;
    widths = raw.map((w, idx) => (w > 0 ? w : (contentMaxLen[idx] / weightSum) * remaining));
    const total = widths.reduce((a, b) => a + b, 0);
    if (total > targetTableWidth || total < targetTableWidth * 0.98) {
      widths = widths.map((w) => (w / total) * targetTableWidth);
    }
  } else {
    // Pure content-proportional distribution (with sqrt dampening so huge cells don't starve short ones)
    const weights = contentMaxLen.map((len) => Math.max(2.5, Math.pow(len, 0.65)));
    const weightSum = weights.reduce((a, b) => a + b, 0);
    widths = weights.map((w) => (w / weightSum) * targetTableWidth);
  }

  // Enforce a sensible minimum column width so no column collapses to unreadable slivers
  const minColW = Math.min(24, targetTableWidth / Math.max(1, n * 1.5));
  let deficit = 0;
  for (let i = 0; i < n; i++) {
    if (widths[i] < minColW) {
      deficit += minColW - widths[i];
      widths[i] = minColW;
    }
  }
  if (deficit > 0) {
    const donors = widths
      .map((w, idx) => ({ idx, surplus: Math.max(0, w - minColW) }))
      .filter((d) => d.surplus > 0);
    const totalSurplus = donors.reduce((acc, d) => acc + d.surplus, 0);
    if (totalSurplus > 0) {
      for (const d of donors) {
        widths[d.idx] -= (d.surplus / totalSurplus) * deficit;
      }
    }
  }

  return widths;
}
