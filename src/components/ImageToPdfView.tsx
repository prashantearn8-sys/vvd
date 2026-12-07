/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect, useCallback } from "react";
import {
  Camera,
  RotateCw,
  Trash2,
  ArrowUp,
  ArrowDown,
  Plus,
  Zap,
  ClipboardPaste,
  Sparkles,
  Smartphone,
  FileText,
} from "lucide-react";
import { PDFDocument, degrees } from "pdf-lib";
import { formatBytes, loadImageFromFile, yieldFrame } from "../utils/imageProcessor";
import { saveFile } from "../utils/db";
import { createTrackedObjectURL, revokeTrackedObjectURL } from "../utils/urlTracker";
import { sanitizeFilename } from "../utils/sanitizer";
import { useToast } from "../context/ToastContext";
import { useFileDrop } from "../context/FileDropContext";
import { logger } from "../utils/logger";
import {
  ScanFilterMode,
  SCAN_FILTER_LABELS,
  applyDocumentFilterToCanvas,
  renderFilteredImageBlob,
} from "../utils/documentScanner";
import ModuleIconBadge from "./ModuleIconBadge";
import MobileScannerModal from "./MobileScannerModal";

interface ImageToPdfViewProps {
  onSuccess: () => void;
  initialFiles?: File[] | null;
}

type PageSizePreset = "auto" | "a4" | "letter";
type PageMarginPreset = "none" | "small" | "standard";

interface ImageItem {
  id: string;
  file: File;
  url: string;
  filteredUrl?: string;
  rotation: number;
  filter: ScanFilterMode;
  isScanned?: boolean;
}

const FILTER_CYCLE: ScanFilterMode[] = ["original", "magic", "bw", "grayscale"];

const PAGE_DIMENSIONS: Record<Exclude<PageSizePreset, "auto">, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

const MARGIN_PT: Record<PageMarginPreset, number> = {
  none: 0,
  small: 24,
  standard: 48,
};

export default function ImageToPdfView({ onSuccess, initialFiles }: ImageToPdfViewProps) {
  const { showToast } = useToast();
  const { registerDropHandler, pasteFromClipboard } = useFileDrop();
  const [items, setItems] = useState<ImageItem[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);
  const [pageSize, setPageSize] = useState<PageSizePreset>("auto");
  const [pageMargin, setPageMargin] = useState<PageMarginPreset>("none");
  const [filteringId, setFilteringId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<ImageItem[]>([]);
  itemsRef.current = items;

  useEffect(() => {
    return () => {
      itemsRef.current.forEach((it) => {
        revokeTrackedObjectURL(it.url);
        if (it.filteredUrl) revokeTrackedObjectURL(it.filteredUrl);
      });
    };
  }, []);

  const addFiles = useCallback(
    (
      fileList: FileList | File[],
      opts?: { defaultFilter?: ScanFilterMode; isScanned?: boolean; silentToast?: boolean }
    ) => {
      const validExts = [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".avif"];
      const newItems: ImageItem[] = [];
      const defaultFilter = opts?.defaultFilter ?? "original";

      for (let i = 0; i < fileList.length; i++) {
        const f = fileList[i];
        const isImg =
          f.type.startsWith("image/") ||
          validExts.some((ext) => f.name.toLowerCase().endsWith(ext));
        if (isImg) {
          const url = createTrackedObjectURL(f);
          newItems.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${i}`,
            file: f,
            url,
            rotation: 0,
            filter: defaultFilter,
            isScanned: opts?.isScanned,
          });
        } else {
          showToast(`Skipping unsupported file: ${f.name}`, "error");
        }
      }

      if (newItems.length > 0) {
        setItems((prev) => [...prev, ...newItems]);
        if (!opts?.silentToast) {
          showToast(
            opts?.isScanned
              ? `Scanned page added (${newItems.length}).`
              : `Added ${newItems.length} image(s) to PDF Maker.`,
            "success"
          );
        }
      }
    },
    [showToast]
  );

  // Handle initialFiles prop from global drop router
  useEffect(() => {
    if (initialFiles && initialFiles.length > 0) {
      addFiles(initialFiles);
    }
  }, [initialFiles, addFiles]);

  // Register global drop handler while view is active
  useEffect(() => {
    return registerDropHandler((files) => {
      if (files.length > 0) {
        addFiles(files);
        return true;
      }
      return false;
    });
  }, [registerDropHandler, addFiles]);

  // Native phone camera capture -> automatically enhance with Magic Scan if desired
  const handleNativeCameraCapture = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const capturedFiles = Array.from(fileList);
      addFiles(capturedFiles, { isScanned: true, defaultFilter: "original" });
      // Default to A4 when user starts via scanner for crisp printable documents
      setPageSize((curr) => (curr === "auto" ? "a4" : curr));
    },
    [addFiles]
  );

  // Live scanner modal already baked the chosen scan filter into the captured JPEG
  const handleLiveScannerCapture = useCallback(
    (file: File, filterMode: ScanFilterMode) => {
      const url = createTrackedObjectURL(file);
      setItems((prev) => [
        ...prev,
        {
          id: `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          file,
          url,
          rotation: 0,
          // Keep filter as "original" on the already-enhanced scan so we don't double-filter at export
          filter: "original",
          isScanned: true,
        },
      ]);
      setPageSize((curr) => (curr === "auto" ? "a4" : curr));
      showToast(`Page scanned (${SCAN_FILTER_LABELS[filterMode]})`, "success");
    },
    [showToast]
  );

  const handleSetItemFilter = async (index: number, nextFilter: ScanFilterMode) => {
    const target = items[index];
    if (!target || target.filter === nextFilter) return;

    if (nextFilter === "original") {
      setItems((prev) =>
        prev.map((it, i) => {
          if (i !== index) return it;
          if (it.filteredUrl) revokeTrackedObjectURL(it.filteredUrl);
          return { ...it, filter: "original", filteredUrl: undefined };
        })
      );
      return;
    }

    setFilteringId(target.id);
    try {
      const blob = await renderFilteredImageBlob(target.file, nextFilter, 1200);
      const nextUrl = createTrackedObjectURL(blob);
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== target.id) return it;
          if (it.filteredUrl) revokeTrackedObjectURL(it.filteredUrl);
          return { ...it, filter: nextFilter, filteredUrl: nextUrl };
        })
      );
    } catch {
      showToast("Could not apply scan filter to this image.", "error");
    } finally {
      setFilteringId(null);
    }
  };

  const handleCycleItemFilter = (index: number) => {
    const current = items[index];
    if (!current) return;
    const nextIdx = (FILTER_CYCLE.indexOf(current.filter) + 1) % FILTER_CYCLE.length;
    handleSetItemFilter(index, FILTER_CYCLE[nextIdx]);
  };

  const handleRotate = (index: number) => {
    setItems((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, rotation: (item.rotation + 90) % 360 } : item
      )
    );
  };

  const handleRemove = (index: number) => {
    setItems((prev) => {
      const itemToRemove = prev[index];
      if (itemToRemove) {
        revokeTrackedObjectURL(itemToRemove.url);
        if (itemToRemove.filteredUrl) revokeTrackedObjectURL(itemToRemove.filteredUrl);
      }
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleMove = (index: number, direction: "up" | "down") => {
    setItems((prev) => {
      const copy = [...prev];
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= copy.length) return prev;
      const temp = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = temp;
      return copy;
    });
  };

  const handleReset = () => {
    items.forEach((it) => {
      revokeTrackedObjectURL(it.url);
      if (it.filteredUrl) revokeTrackedObjectURL(it.filteredUrl);
    });
    setItems([]);
    setIsProcessing(false);
  };

  const handleCompilePdf = async () => {
    if (items.length === 0) return;
    setIsProcessing(true);

    try {
      await yieldFrame();

      const pdfDoc = await PDFDocument.create();
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const margin = MARGIN_PT[pageMargin];

      try {
        for (let idx = 0; idx < items.length; idx++) {
          const { file, rotation, filter } = items[idx];
          const lowerName = file.name.toLowerCase();
          const isJpeg =
            file.type === "image/jpeg" || lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg");
          const isPng = file.type === "image/png" || lowerName.endsWith(".png");

          // Zero-canvas fast path when Auto Fit + No Margin + Original (no pixel filter)
          if (pageSize === "auto" && margin === 0 && filter === "original" && (isJpeg || isPng)) {
            try {
              const rawBytes = await file.arrayBuffer();
              const embeddedImage = isJpeg
                ? await pdfDoc.embedJpg(rawBytes)
                : await pdfDoc.embedPng(rawBytes);
              const page = pdfDoc.addPage([embeddedImage.width, embeddedImage.height]);
              page.drawImage(embeddedImage, {
                x: 0,
                y: 0,
                width: embeddedImage.width,
                height: embeddedImage.height,
              });
              if (rotation % 360 !== 0) {
                page.setRotation(degrees(rotation % 360));
              }
              continue;
            } catch {
              // Fallback to canvas path if image header is non-standard
            }
          }

          const { img, cleanup } = await loadImageFromFile(file);
          try {
            const is90or270 = Math.abs(rotation % 180) === 90;
            const canvasWidth = is90or270 ? img.height : img.width;
            const canvasHeight = is90or270 ? img.width : img.height;

            canvas.width = canvasWidth;
            canvas.height = canvasHeight;

            if (ctx) {
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.fillStyle = "#FFFFFF";
              ctx.fillRect(0, 0, canvasWidth, canvasHeight);
              ctx.translate(canvasWidth / 2, canvasHeight / 2);
              ctx.rotate((rotation * Math.PI) / 180);
              ctx.drawImage(img, -img.width / 2, -img.height / 2);
              ctx.setTransform(1, 0, 0, 1, 0, 0);

              if (filter !== "original") {
                applyDocumentFilterToCanvas(ctx, canvasWidth, canvasHeight, filter);
              }
            }

            const jpgBlob: Blob = await new Promise((res, rej) =>
              canvas.toBlob(
                (b) => (b ? res(b) : rej(new Error("Canvas export failed"))),
                "image/jpeg",
                0.91
              )
            );
            const jpgBytes = await jpgBlob.arrayBuffer();
            const embeddedImage = await pdfDoc.embedJpg(jpgBytes);

            if (pageSize === "auto") {
              const pageW = canvasWidth + margin * 2;
              const pageH = canvasHeight + margin * 2;
              const page = pdfDoc.addPage([pageW, pageH]);
              page.drawImage(embeddedImage, {
                x: margin,
                y: margin,
                width: canvasWidth,
                height: canvasHeight,
              });
            } else {
              const [baseW, baseH] = PAGE_DIMENSIONS[pageSize];
              // Auto-orient page (landscape vs portrait) to match image orientation
              const isLandscape = canvasWidth > canvasHeight;
              const pageW = isLandscape ? baseH : baseW;
              const pageH = isLandscape ? baseW : baseH;
              const availW = Math.max(40, pageW - margin * 2);
              const availH = Math.max(40, pageH - margin * 2);
              const scale = Math.min(availW / canvasWidth, availH / canvasHeight);
              const drawW = canvasWidth * scale;
              const drawH = canvasHeight * scale;
              const drawX = (pageW - drawW) / 2;
              const drawY = (pageH - drawH) / 2;

              const page = pdfDoc.addPage([pageW, pageH]);
              page.drawImage(embeddedImage, {
                x: drawX,
                y: drawY,
                width: drawW,
                height: drawH,
              });
            }
          } finally {
            cleanup();
          }
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }

      const pdfBytes = await pdfDoc.save({ useObjectStreams: false, objectsPerTick: Infinity });
      const pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
      const firstCleanName = sanitizeFilename(
        items[0]?.file.name.replace(/\.[^/.]+$/, "") || "scanned_document"
      );
      const defaultFilename = `${firstCleanName}_pdfmaker`;

      let totalOriginalSize = 0;
      items.forEach((it) => (totalOriginalSize += it.file.size));

      await saveFile("image_to_pdf", {
        blob: pdfBlob,
        filename: defaultFilename,
        size: pdfBlob.size,
        format: "application/pdf",
        originalName: `${items.length} page(s) compiled`,
        originalSize: totalOriginalSize,
      });

      showToast(`Created PDF with ${items.length} page(s).`, "success");
      onSuccess();
    } catch (err: any) {
      logger.error("PDF Maker compilation error:", err);
      showToast(`PDF creation failed: ${err?.message || err}`, "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const lastThumbUrl =
    items.length > 0 ? items[items.length - 1].filteredUrl || items[items.length - 1].url : undefined;

  return (
    <section
      className="space-y-5 sm:space-y-6 animate-fade-in"
      id="image-to-pdf-view"
      aria-labelledby="image-to-pdf-heading"
    >
      {/* Hidden File & Native Mobile Camera Inputs */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={(e) => {
          if (e.target.files?.length) {
            addFiles(e.target.files);
          }
          e.target.value = "";
        }}
        accept="image/*,.jpg,.jpeg,.png,.webp,.bmp,.avif"
        multiple
        className="hidden"
        aria-label="Select images"
      />
      <input
        type="file"
        ref={nativeCameraInputRef}
        onChange={(e) => {
          handleNativeCameraCapture(e.target.files);
          e.target.value = "";
        }}
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-label="Capture document with phone camera"
      />

      <div className="border-b border-zinc-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1
            id="image-to-pdf-heading"
            className="text-xl sm:text-2xl font-bold uppercase tracking-tight text-white font-sans"
          >
            PDF MAKER &amp; SCANNER
          </h1>
          <p className="text-xs text-zinc-400 font-mono mt-1">
            Scan multi-page documents with your mobile camera or combine photos into a crisp PDF locally.
          </p>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={handleReset}
            className="self-start sm:self-auto text-xs font-mono font-bold text-zinc-400 hover:text-red-400 uppercase underline cursor-pointer"
            aria-label="Clear all pages"
          >
            Clear All ({items.length})
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div
          id="image-to-pdf-drag-drop"
          role="button"
          tabIndex={0}
          aria-label="Scan documents or upload images to create a PDF"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (e.dataTransfer.files?.length) {
              addFiles(e.dataTransfer.files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-2xl p-6 sm:p-12 text-center cursor-pointer transition-all ${
            isDragOver
              ? "border-white bg-zinc-900"
              : "border-zinc-700 hover:border-white hover:bg-zinc-950"
          }`}
        >
          <div className="mx-auto mb-4 flex items-center justify-center">
            <ModuleIconBadge view="image_to_pdf" size="lg" />
          </div>
          <h3 className="font-sans font-bold text-base sm:text-lg uppercase mb-1.5 text-white">
            Scan Document or Drop Photos to Build PDF
          </h3>
          <p className="text-xs text-zinc-400 font-mono max-w-md mx-auto mb-6 leading-relaxed">
            Use the live mobile document scanner with Magic Scan &amp; B&amp;W filters, or select JPG, PNG, WebP, and AVIF images from your device.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 max-w-md mx-auto">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsScannerOpen(true);
              }}
              className="min-h-[46px] px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-mono font-bold text-xs uppercase rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
              aria-label="Open mobile document scanner"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>Scan Document</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="min-h-[46px] px-5 py-2.5 bg-white text-black hover:bg-zinc-200 font-mono font-bold text-xs uppercase rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
              aria-label="Select photos from device"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Select Photos</span>
            </button>
          </div>

          {/* Direct System Camera fallback for mobile devices */}
          <div className="mt-4 flex items-center justify-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                nativeCameraInputRef.current?.click();
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 hover:text-emerald-400 transition-colors cursor-pointer py-1 px-2"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Or capture directly with phone camera app</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 bg-zinc-950 border border-zinc-800 rounded-xl p-3">
            <span className="font-mono text-xs text-zinc-400 uppercase flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-emerald-400" />
              <span>
                Pages: <strong className="text-white font-bold">{items.length}</strong>
              </span>
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="min-h-[38px] flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/50 text-emerald-300 font-mono text-xs font-bold uppercase rounded-lg cursor-pointer transition-colors"
                aria-label="Scan another page with camera"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Scan Page</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[38px] flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 border border-zinc-700 hover:border-white text-white font-mono text-xs uppercase rounded-lg cursor-pointer transition-colors"
                aria-label="Add more photos"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Photos</span>
              </button>

              <button
                type="button"
                onClick={() => pasteFromClipboard()}
                className="hidden sm:flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 bg-zinc-900 border border-zinc-700 hover:border-white text-white font-mono text-xs uppercase rounded-lg cursor-pointer transition-colors"
                aria-label="Paste image from clipboard"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Paste</span>
              </button>
            </div>
          </div>

          {/* Page Size & Margin Layout Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-zinc-950 border border-zinc-800 rounded-xl p-3">
            <div className="space-y-1.5">
              <span className="text-[10px] font-mono text-zinc-400 uppercase block">Page Size</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { key: "auto", label: "Auto Fit" },
                    { key: "a4", label: "A4 Doc" },
                    { key: "letter", label: "Letter" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setPageSize(opt.key)}
                    className={`min-h-[36px] px-2 py-1.5 rounded-lg text-[11px] font-mono font-bold uppercase border cursor-pointer transition-colors ${
                      pageSize === opt.key
                        ? "bg-white text-black border-white"
                        : "bg-black text-zinc-400 border-zinc-800 hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-[10px] font-mono text-zinc-400 uppercase block">Margins</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { key: "none", label: "None" },
                    { key: "small", label: "Small" },
                    { key: "standard", label: "Standard" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setPageMargin(opt.key)}
                    className={`min-h-[36px] px-2 py-1.5 rounded-lg text-[11px] font-mono font-bold uppercase border cursor-pointer transition-colors ${
                      pageMargin === opt.key
                        ? "bg-white text-black border-white"
                        : "bg-black text-zinc-400 border-zinc-800 hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Page Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {items.map((item, idx) => (
              <div
                key={item.id}
                className="bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 sm:p-3 space-y-2.5 flex flex-col justify-between"
              >
                <div className="relative aspect-[3/4] sm:aspect-square bg-black border border-zinc-800 rounded-lg overflow-hidden flex items-center justify-center">
                  <img
                    src={item.filteredUrl || item.url}
                    alt={`Page ${idx + 1}`}
                    style={{ transform: `rotate(${item.rotation}deg)` }}
                    className="max-h-full max-w-full object-contain transition-transform duration-200"
                  />
                  <div className="absolute top-1.5 left-1.5 bg-black/80 text-white font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border border-zinc-700">
                    P{idx + 1}
                  </div>
                  {item.isScanned && (
                    <div className="absolute top-1.5 right-1.5 bg-emerald-500/90 text-black font-mono text-[9px] font-bold px-1.5 py-0.5 rounded uppercase">
                      Scan
                    </div>
                  )}
                  {filteringId === item.id && (
                    <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                      <span className="w-5 h-5 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 text-left font-mono text-xs">
                  <div className="truncate text-white font-bold text-[11px] sm:text-xs" title={item.file.name}>
                    {item.file.name}
                  </div>
                  <div className="text-zinc-400 text-[10px] flex items-center justify-between gap-1">
                    <span className="text-zinc-300">{formatBytes(item.file.size)}</span>
                    <button
                      type="button"
                      onClick={() => handleCycleItemFilter(idx)}
                      disabled={filteringId === item.id}
                      title="Cycle document scan filter (Original / Magic Scan / B&W / Grayscale)"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 hover:border-emerald-400 text-emerald-300 text-[10px] font-bold uppercase cursor-pointer"
                    >
                      <Sparkles className="w-2.5 h-2.5" />
                      <span>{SCAN_FILTER_LABELS[item.filter]}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1 pt-2 border-t border-zinc-800">
                  <button
                    type="button"
                    onClick={() => handleRotate(idx)}
                    title="Rotate 90° clockwise"
                    className="min-h-[36px] p-1.5 bg-zinc-900 border border-zinc-800 hover:border-white text-white rounded-lg flex items-center justify-center cursor-pointer transition-colors"
                    aria-label={`Rotate page ${idx + 1}`}
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMove(idx, "up")}
                    disabled={idx === 0}
                    title="Move earlier"
                    className="min-h-[36px] p-1.5 bg-zinc-900 border border-zinc-800 hover:border-white text-white rounded-lg flex items-center justify-center cursor-pointer transition-colors disabled:opacity-30 disabled:pointer-events-none"
                    aria-label={`Move page ${idx + 1} earlier`}
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMove(idx, "down")}
                    disabled={idx === items.length - 1}
                    title="Move later"
                    className="min-h-[36px] p-1.5 bg-zinc-900 border border-zinc-800 hover:border-white text-white rounded-lg flex items-center justify-center cursor-pointer transition-colors disabled:opacity-30 disabled:pointer-events-none"
                    aria-label={`Move page ${idx + 1} later`}
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemove(idx)}
                    title="Delete page"
                    className="min-h-[36px] p-1.5 bg-zinc-900 border border-zinc-800 hover:border-red-500 hover:text-red-400 text-white rounded-lg flex items-center justify-center cursor-pointer transition-colors"
                    aria-label={`Remove page ${idx + 1}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}

            {/* Quick Scan / Add Tile */}
            <div className="border-2 border-dashed border-zinc-800 rounded-xl p-3 flex flex-col items-center justify-center gap-2.5 text-center min-h-[200px] bg-zinc-950/50">
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/50 text-emerald-300 font-mono text-[11px] font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Scan Next</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 font-mono text-[11px] font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Photo</span>
              </button>
            </div>
          </div>

          <div className="max-w-md mx-auto pt-2">
            <button
              type="button"
              onClick={handleCompilePdf}
              disabled={isProcessing}
              aria-label="Create PDF document"
              className="w-full min-h-[48px] py-3.5 bg-white text-black hover:bg-zinc-200 border-2 border-white font-sans font-bold text-sm uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[3px_3px_0px_0px_#ffffff] active:translate-y-0.5 rounded-xl transition-all disabled:opacity-50"
            >
              {isProcessing ? (
                <>
                  <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                  <span role="status" aria-live="polite">
                    CREATING PDF DOCUMENT...
                  </span>
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4" />
                  <span>
                    CREATE PDF ({items.length} {items.length === 1 ? "PAGE" : "PAGES"})
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Full-Screen Live Mobile Document Scanner Modal */}
      <MobileScannerModal
        isOpen={isScannerOpen}
        scannedCount={items.length}
        lastThumbUrl={lastThumbUrl}
        onClose={() => setIsScannerOpen(false)}
        onCapturePage={handleLiveScannerCapture}
        onOpenNativeCamera={() => nativeCameraInputRef.current?.click()}
      />
    </section>
  );
}
