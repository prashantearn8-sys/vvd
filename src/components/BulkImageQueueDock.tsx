/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Plus,
  Trash2,
  UploadCloud,
  X,
  ArrowLeft,
  ArrowRight,
  Image as ImageIcon,
} from "lucide-react";
import { formatBytes } from "../utils/imageProcessor";

interface BulkImageQueueDockProps {
  files: File[];
  activeIndex: number;
  onSelectIndex: (idx: number) => void;
  onRemoveIndex: (idx: number) => void;
  onReorder?: (fromIdx: number, toIdx: number) => void;
  onAddFilesTrigger: () => void;
  onDropFiles: (dropped: File[]) => void;
  onClearAll: () => void;
  accentColor?: "emerald" | "cyan";
  previewUrl: string;
}

export default function BulkImageQueueDock({
  files,
  activeIndex,
  onSelectIndex,
  onRemoveIndex,
  onReorder,
  onAddFilesTrigger,
  onDropFiles,
  onClearAll,
  accentColor = "emerald",
  previewUrl,
}: BulkImageQueueDockProps) {
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [thumbUrls, setThumbUrls] = useState<string[]>([]);
  const [activeDimensions, setActiveDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Create and clean up thumbnail object URLs for all queued files
  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setThumbUrls(urls);
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [files]);

  // Read pixel dimensions of the active image
  useEffect(() => {
    if (!previewUrl) {
      setActiveDimensions(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) {
        setActiveDimensions({
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      }
    };
    img.src = previewUrl;
    return () => {
      cancelled = true;
    };
  }, [previewUrl]);

  // Keyboard Left / Right arrow navigation when not focused in an input
  useEffect(() => {
    if (files.length <= 1) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onSelectIndex(activeIndex > 0 ? activeIndex - 1 : files.length - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onSelectIndex(activeIndex < files.length - 1 ? activeIndex + 1 : 0);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [files.length, activeIndex, onSelectIndex]);

  const totalBatchBytes = files.reduce((sum, f) => sum + f.size, 0);
  const activeFile = files[activeIndex] || files[0];

  const getShortFormat = (f: File): string => {
    const ext = f.name.split(".").pop()?.toUpperCase() || "";
    if (ext === "JPEG" || ext === "JPG" || f.type === "image/jpeg") return "JPG";
    if (ext === "PNG" || f.type === "image/png") return "PNG";
    if (ext === "WEBP" || f.type === "image/webp") return "WEBP";
    if (ext === "AVIF" || f.type === "image/avif") return "AVIF";
    if (ext === "BMP" || f.type === "image/bmp") return "BMP";
    return ext || "IMG";
  };

  const accentBorder =
    accentColor === "cyan" ? "border-cyan-400" : "border-emerald-400";
  const accentBg =
    accentColor === "cyan" ? "bg-cyan-400 text-black" : "bg-emerald-400 text-black";
  const accentText =
    accentColor === "cyan" ? "text-cyan-400" : "text-emerald-400";
  const accentRing =
    accentColor === "cyan"
      ? "ring-2 ring-cyan-400/40"
      : "ring-2 ring-emerald-400/40";

  const handleStepPrev = () => {
    if (files.length <= 1) return;
    onSelectIndex(activeIndex > 0 ? activeIndex - 1 : files.length - 1);
  };

  const handleStepNext = () => {
    if (files.length <= 1) return;
    onSelectIndex(activeIndex < files.length - 1 ? activeIndex + 1 : 0);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          onDropFiles(Array.from(e.dataTransfer.files));
        }
      }}
      className={`bg-zinc-950 border-2 rounded-xl overflow-hidden transition-all ${
        isDragOver ? "border-white ring-2 ring-white/40" : "border-zinc-800"
      }`}
    >
      {/* Top Batch Studio Header & Thumbnail Strip — only shown when multiple images are queued */}
      {files.length > 1 && (
        <>
          <div className="bg-zinc-900/90 border-b border-zinc-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                accentColor === "cyan" ? "bg-cyan-400" : "bg-emerald-400"
              }`}
            />
            <span className="text-xs font-mono font-bold uppercase tracking-wider text-white tabular-nums">
              BATCH STUDIO QUEUE ({files.length}{" "}
              {files.length === 1 ? "IMAGE" : "IMAGES"})
            </span>
          </div>
          <span className="px-2 py-0.5 bg-black border border-zinc-700 rounded text-[11px] font-mono text-zinc-300 tabular-nums">
            TOTAL: <strong className="text-white">{formatBytes(totalBatchBytes)}</strong>
          </span>
          {files.length > 1 && (
            <span className="hidden sm:inline-block text-[10px] font-mono text-zinc-400">
              TIP: CLICK ANY THUMBNAIL OR PRESS ← / → KEYS
            </span>
          )}
        </div>

        {/* Right Controls: View Switcher + Add + Clear */}
        <div className="flex flex-wrap items-center gap-2">
          {files.length > 1 && (
            <div className="flex items-center bg-black border border-zinc-700 rounded p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                title="Thumbnail Contact Sheet View"
                className={`px-2 py-1 rounded text-[10px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === "grid"
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>THUMBS</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                title="Compact Details List View"
                className={`px-2 py-1 rounded text-[10px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === "list"
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <List className="w-3 h-3" />
                <span>LIST</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onAddFilesTrigger}
            className={`px-2.5 py-1.5 bg-black hover:bg-zinc-900 border border-zinc-700 hover:border-white rounded text-[11px] font-mono font-bold ${accentText} flex items-center gap-1 cursor-pointer transition-colors`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ADD IMAGES</span>
          </button>

          <button
            type="button"
            onClick={onClearAll}
            className="px-2.5 py-1.5 bg-black hover:bg-red-950/40 border border-zinc-700 hover:border-red-500/60 rounded text-[11px] font-mono font-bold text-zinc-300 hover:text-red-400 flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>CLEAR ALL</span>
          </button>
        </div>
      </div>

      {/* Contact Sheet Thumbnail Grid OR Compact List */}
      <div className="p-3.5 bg-black/60 border-b border-zinc-800">
        {viewMode === "grid" ? (
          <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 gap-2.5 max-h-[230px] overflow-y-auto pr-0.5">
            {files.map((f, idx) => {
              const isSelected = idx === activeIndex;
              const thumb = thumbUrls[idx];
              const fmt = getShortFormat(f);
              return (
                <div
                  key={`${f.name}-${f.size}-${idx}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectIndex(idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectIndex(idx);
                    }
                  }}
                  aria-label={`Select image ${idx + 1}: ${f.name}`}
                  className={`group relative rounded-lg overflow-hidden border-2 bg-zinc-900 cursor-pointer transition-all flex flex-col ${
                    isSelected
                      ? `${accentBorder} ${accentRing}`
                      : "border-zinc-800 hover:border-zinc-500"
                  }`}
                >
                  {/* Square Thumbnail */}
                  <div className="relative aspect-square w-full bg-zinc-950 overflow-hidden flex items-center justify-center">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={f.name}
                        className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-105"
                        loading="lazy"
                      />
                    ) : (
                      <ImageIcon className="w-5 h-5 text-zinc-600" />
                    )}

                    {/* Top-Left Index Badge */}
                    <span
                      className={`absolute top-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tabular-nums leading-none shadow ${
                        isSelected
                          ? accentBg
                          : "bg-black/85 text-zinc-200 border border-zinc-700"
                      }`}
                    >
                      #{idx + 1}
                    </span>

                    {/* Top-Right Remove Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveIndex(idx);
                      }}
                      title={`Remove ${f.name}`}
                      aria-label={`Remove ${f.name} from queue`}
                      className="absolute top-1 right-1 w-5 h-5 rounded bg-black/85 hover:bg-red-500 text-zinc-200 hover:text-white border border-zinc-700 hover:border-red-400 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>

                    {/* Optional Reorder Arrows on Hover */}
                    {onReorder && files.length > 1 && (
                      <div className="absolute bottom-1 right-1 hidden group-hover:flex items-center gap-0.5 bg-black/85 border border-zinc-700 rounded px-1 py-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            onReorder(idx, idx - 1);
                          }}
                          title="Move Left"
                          className="text-zinc-300 hover:text-white disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowLeft className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === files.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onReorder(idx, idx + 1);
                          }}
                          title="Move Right"
                          className="text-zinc-300 hover:text-white disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowRight className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Bottom File Name & Size Metadata */}
                  <div
                    className={`px-1.5 py-1 border-t text-left ${
                      isSelected
                        ? "bg-zinc-900 border-zinc-700"
                        : "bg-black border-zinc-800/80"
                    }`}
                  >
                    <div
                      className="text-[10px] font-mono text-zinc-200 truncate font-medium"
                      title={f.name}
                    >
                      {f.name}
                    </div>
                    <div className="flex items-center justify-between text-[9px] font-mono text-zinc-400 tabular-nums mt-0.5">
                      <span>{formatBytes(f.size)}</span>
                      <span className="uppercase text-zinc-300 font-bold">
                        {fmt}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Quick "+ Add More" Tile at end of grid */}
            <button
              type="button"
              onClick={onAddFilesTrigger}
              className="aspect-square rounded-lg border-2 border-dashed border-zinc-800 hover:border-zinc-400 bg-zinc-950/60 hover:bg-zinc-900 flex flex-col items-center justify-center gap-1 text-zinc-400 hover:text-white transition-colors cursor-pointer min-h-[84px]"
              title="Add more images to queue"
            >
              <Plus className="w-5 h-5" />
              <span className="text-[10px] font-mono font-bold uppercase">
                ADD MORE
              </span>
            </button>
          </div>
        ) : (
          /* Compact High-Density Table/List Mode */
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[220px] overflow-y-auto pr-1">
            {files.map((f, idx) => {
              const isSelected = idx === activeIndex;
              const thumb = thumbUrls[idx];
              const fmt = getShortFormat(f);
              return (
                <div
                  key={`${f.name}-${f.size}-${idx}`}
                  onClick={() => onSelectIndex(idx)}
                  className={`flex items-center justify-between gap-2.5 p-2 rounded-lg border cursor-pointer transition-all ${
                    isSelected
                      ? `${accentBorder} bg-zinc-900 text-white`
                      : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                        isSelected
                          ? accentBg
                          : "bg-zinc-900 text-zinc-400 border border-zinc-700"
                      }`}
                    >
                      #{idx + 1}
                    </span>
                    <div className="w-9 h-9 rounded bg-black border border-zinc-700 overflow-hidden shrink-0 flex items-center justify-center">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={f.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImageIcon className="w-4 h-4 text-zinc-600" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div
                        className="text-xs font-mono font-bold truncate text-white"
                        title={f.name}
                      >
                        {f.name}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400 tabular-nums flex items-center gap-2">
                        <span>{formatBytes(f.size)}</span>
                        <span>•</span>
                        <span className="uppercase text-zinc-300">{fmt}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveIndex(idx);
                    }}
                    aria-label={`Remove ${f.name}`}
                    className="p-1.5 rounded bg-black hover:bg-red-500 text-zinc-400 hover:text-white border border-zinc-800 hover:border-red-400 shrink-0 cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
        </>
      )}

      {/* Integrated Active Image Inspector & Fast Stepper */}
      {previewUrl && activeFile && (
        <div className="flex flex-col">
          {/* Active Image Subheader with Stepper */}
          <div className="bg-zinc-900/70 border-b border-zinc-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-2 min-w-0">
              {files.length > 1 && (
                <span
                  className={`px-2 py-0.5 rounded font-bold text-[11px] tabular-nums ${accentBg}`}
                >
                  IMAGE #{activeIndex + 1} OF {files.length}
                </span>
              )}
              <span
                className="font-bold text-white truncate max-w-[180px] sm:max-w-[280px]"
                title={activeFile.name}
              >
                {activeFile.name}
              </span>
              <span className="text-zinc-400 tabular-nums text-[11px] shrink-0">
                ({formatBytes(activeFile.size)}
                {activeDimensions
                  ? ` · ${activeDimensions.width}×${activeDimensions.height}px`
                  : ""}
                )
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {files.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={handleStepPrev}
                    className="px-2 py-1 bg-black hover:bg-zinc-800 border border-zinc-700 hover:border-white rounded text-[11px] font-mono font-bold text-white flex items-center gap-1 cursor-pointer transition-colors"
                    title="Previous Image (Left Arrow)"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>PREV</span>
                  </button>
                  <span className="px-2 py-0.5 text-[11px] font-mono font-bold text-zinc-300 tabular-nums">
                    {activeIndex + 1} / {files.length}
                  </span>
                  <button
                    type="button"
                    onClick={handleStepNext}
                    className="px-2 py-1 bg-black hover:bg-zinc-800 border border-zinc-700 hover:border-white rounded text-[11px] font-mono font-bold text-white flex items-center gap-1 cursor-pointer transition-colors"
                    title="Next Image (Right Arrow)"
                  >
                    <span>NEXT</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => onRemoveIndex(activeIndex)}
                className="px-2 py-1 bg-black hover:bg-red-950/60 border border-zinc-700 hover:border-red-500/60 rounded text-[10px] font-mono font-bold text-zinc-400 hover:text-red-400 cursor-pointer transition-colors ml-1"
                title={
                  files.length > 1
                    ? "Remove currently previewed image from queue"
                    : "Remove image"
                }
              >
                {files.length > 1 ? `REMOVE #${activeIndex + 1}` : "REMOVE"}
              </button>
            </div>
          </div>

          {/* Main Image Canvas with Left/Right Quick-Flip Overlay Buttons */}
          <div className="p-5 bg-zinc-900/40 flex flex-col items-center justify-center min-h-[240px] relative select-none">
            {files.length > 1 && (
              <button
                type="button"
                onClick={handleStepPrev}
                aria-label="Previous image"
                className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/85 hover:bg-white text-white hover:text-black border border-zinc-700 flex items-center justify-center shadow-lg transition-colors cursor-pointer z-10"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={previewUrl}
              alt={`Preview of ${activeFile.name}`}
              className="max-w-full max-h-[280px] object-contain border border-zinc-700 p-1 bg-black shadow animate-fade-in"
              referrerPolicy="no-referrer"
            />

            {files.length > 1 && (
              <button
                type="button"
                onClick={handleStepNext}
                aria-label="Next image"
                className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/85 hover:bg-white text-white hover:text-black border border-zinc-700 flex items-center justify-center shadow-lg transition-colors cursor-pointer z-10"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}

            <div className="mt-3 text-[10px] font-mono text-zinc-400 flex items-center gap-1.5">
              <UploadCloud className="w-3.5 h-3.5" />
              <span>
                {isDragOver
                  ? "DROP IMAGES NOW TO APPEND TO QUEUE"
                  : "Drag & drop more images anywhere on this dock to append to the batch"}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
