/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect, useCallback } from "react";
import JSZip from "jszip";
import {
  RotateCw,
  RotateCcw,
  FlipHorizontal,
  FlipVertical,
  RefreshCw,
  Zap,
  Crop,
} from "lucide-react";
import { ImageFormat } from "../types";
import {
  normalizeSupportedEncodeFormat,
  yieldFrame,
} from "../utils/imageProcessor";
import { saveFile, BulkOutputItem } from "../utils/db";
import {
  createTrackedObjectURL,
  revokeTrackedObjectURL,
} from "../utils/urlTracker";
import { sanitizeFilename } from "../utils/sanitizer";
import { useToast } from "../context/ToastContext";
import { useFileDrop } from "../context/FileDropContext";
import ModuleIconBadge from "./ModuleIconBadge";
import BulkImageQueueDock from "./BulkImageQueueDock";
import BulkApplyAllBar from "./BulkApplyAllBar";

interface RotateFlipImageViewProps {
  onSuccess: () => void;
  initialFile?: File | null;
  initialFiles?: File[] | null;
  initialPreset?: string;
}

type AspectCrop = "original" | "1:1" | "16:9" | "4:3" | "9:16";
type OutputFmtOption = "SAME" | "JPG" | "PNG" | "WEBP";

interface TransformSettings {
  rotation: number;
  fineAngle: number;
  flipH: boolean;
  flipV: boolean;
  aspectCrop: AspectCrop;
  outputFmt: OutputFmtOption;
}

function extFromMime(mime: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("avif")) return "avif";
  return "jpg";
}

export default function RotateFlipImageView({
  onSuccess,
  initialFile,
  initialFiles,
  initialPreset,
}: RotateFlipImageViewProps) {
  const { showToast } = useToast();
  const { registerDropHandler } = useFileDrop();

  const defaultSettings = useCallback(
    (): TransformSettings => ({
      rotation: initialPreset === "rotate" ? 90 : 0,
      fineAngle: 0,
      flipH: initialPreset === "flip",
      flipV: false,
      aspectCrop: "original",
      outputFmt: "SAME",
    }),
    [initialPreset]
  );

  const [files, setFiles] = useState<File[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [settingsList, setSettingsList] = useState<TransformSettings[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressText, setProgressText] = useState<string>("PROCESSING...");
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string>("");
  const liveCanvasRef = useRef<HTMLCanvasElement>(null);

  const file = files[activeIndex] || null;
  const activeSettings: TransformSettings =
    settingsList[activeIndex] || defaultSettings();
  const { rotation, fineAngle, flipH, flipV, aspectCrop, outputFmt } =
    activeSettings;

  const updateActiveSettings = useCallback(
    (
      updater:
        | Partial<TransformSettings>
        | ((prev: TransformSettings) => TransformSettings)
    ) => {
      setSettingsList((prev) =>
        prev.map((item, idx) => {
          if (idx !== activeIndex) return item;
          return typeof updater === "function"
            ? updater(item)
            : { ...item, ...updater };
        })
      );
    },
    [activeIndex]
  );

  const setRotation = (val: number | ((r: number) => number)) =>
    updateActiveSettings((curr) => ({
      ...curr,
      rotation: typeof val === "function" ? val(curr.rotation) : val,
    }));
  const setFineAngle = (val: number) =>
    updateActiveSettings({ fineAngle: val });
  const setFlipH = (val: boolean | ((v: boolean) => boolean)) =>
    updateActiveSettings((curr) => ({
      ...curr,
      flipH: typeof val === "function" ? val(curr.flipH) : val,
    }));
  const setFlipV = (val: boolean | ((v: boolean) => boolean)) =>
    updateActiveSettings((curr) => ({
      ...curr,
      flipV: typeof val === "function" ? val(curr.flipV) : val,
    }));
  const setAspectCrop = (val: AspectCrop) =>
    updateActiveSettings({ aspectCrop: val });
  const setOutputFmt = (val: OutputFmtOption) =>
    updateActiveSettings({ outputFmt: val });

  const handleApplyToAll = () => {
    setSettingsList((prev) => prev.map(() => ({ ...activeSettings })));
    showToast(
      `Applied transform settings to all ${files.length} images.`,
      "success"
    );
  };

  const allSynced =
    settingsList.length <= 1 ||
    settingsList.every(
      (s) =>
        s.rotation === activeSettings.rotation &&
        s.fineAngle === activeSettings.fineAngle &&
        s.flipH === activeSettings.flipH &&
        s.flipV === activeSettings.flipV &&
        s.aspectCrop === activeSettings.aspectCrop &&
        s.outputFmt === activeSettings.outputFmt
    );

  useEffect(() => {
    if (initialPreset === "flip") {
      setSettingsList((prev) => prev.map((s) => ({ ...s, flipH: true })));
    } else if (initialPreset === "rotate") {
      setSettingsList((prev) => prev.map((s) => ({ ...s, rotation: 90 })));
    }
  }, [initialPreset]);

  const setPreviewForFile = useCallback((f: File) => {
    if (previewUrlRef.current) {
      revokeTrackedObjectURL(previewUrlRef.current);
    }
    const url = createTrackedObjectURL(f);
    previewUrlRef.current = url;
    setPreviewUrl(url);
  }, []);

  const validateAndSetupFiles = useCallback(
    (incoming: File[]) => {
      const validExts = [
        ".jpg",
        ".jpeg",
        ".png",
        ".webp",
        ".bmp",
        ".gif",
        ".avif",
      ];
      const valid = incoming.filter((f) => {
        const isImageMime = f.type.startsWith("image/");
        const hasValidExt = validExts.some((ext) =>
          f.name.toLowerCase().endsWith(ext)
        );
        return isImageMime || hasValidExt;
      });

      if (valid.length === 0) {
        showToast("Please select valid image files (JPG, PNG, WebP, AVIF).", "error");
        return;
      }

      setFiles((prev) => {
        const next = [...prev, ...valid];
        if (prev.length === 0 && next.length > 0) {
          setActiveIndex(0);
          setPreviewForFile(next[0]);
        }
        return next;
      });
      setSettingsList((prev) => {
        const base = prev.length > 0 ? prev[0] : defaultSettings();
        return [...prev, ...valid.map(() => ({ ...base }))];
      });
    },
    [showToast, setPreviewForFile, defaultSettings]
  );

  useEffect(() => {
    if (initialFiles && initialFiles.length > 0 && files.length === 0) {
      validateAndSetupFiles(initialFiles);
    } else if (initialFile && files.length === 0) {
      validateAndSetupFiles([initialFile]);
    }
  }, [initialFile, initialFiles, files.length, validateAndSetupFiles]);

  useEffect(() => {
    return registerDropHandler((dropped) => {
      if (dropped.length > 0) {
        validateAndSetupFiles(dropped);
        return true;
      }
      return false;
    });
  }, [registerDropHandler, validateAndSetupFiles]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        revokeTrackedObjectURL(previewUrlRef.current);
        previewUrlRef.current = "";
      }
    };
  }, []);

  const selectQueueItem = (idx: number) => {
    if (idx < 0 || idx >= files.length) return;
    setActiveIndex(idx);
    setPreviewForFile(files[idx]);
  };

  const removeQueueItem = (idx: number) => {
    setFiles((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length === 0) {
        if (previewUrlRef.current) {
          revokeTrackedObjectURL(previewUrlRef.current);
          previewUrlRef.current = "";
        }
        setPreviewUrl("");
        setActiveIndex(0);
      } else {
        const nextIdx = Math.min(activeIndex, next.length - 1);
        setActiveIndex(nextIdx);
        setPreviewForFile(next[nextIdx]);
      }
      return next;
    });
    setSettingsList((prev) => prev.filter((_, i) => i !== idx));
  };

  const reorderQueueItem = (fromIdx: number, toIdx: number) => {
    setFiles((prev) => {
      if (toIdx < 0 || toIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      setActiveIndex(toIdx);
      setPreviewForFile(next[toIdx]);
      return next;
    });
    setSettingsList((prev) => {
      if (toIdx < 0 || toIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const handleReset = () => {
    if (previewUrlRef.current) {
      revokeTrackedObjectURL(previewUrlRef.current);
      previewUrlRef.current = "";
    }
    setFiles([]);
    setSettingsList([]);
    setActiveIndex(0);
    setPreviewUrl("");
    setIsProcessing(false);
  };

  const renderTransformedToCanvas = (
    img: HTMLImageElement,
    canvas: HTMLCanvasElement,
    cfg: TransformSettings
  ) => {
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;

    // Determine crop box on source
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (cfg.aspectCrop !== "original") {
      const ratioMap: Record<Exclude<AspectCrop, "original">, number> = {
        "1:1": 1,
        "16:9": 16 / 9,
        "4:3": 4 / 3,
        "9:16": 9 / 16,
      };
      const targetR = ratioMap[cfg.aspectCrop];
      const currR = srcW / srcH;
      if (currR > targetR) {
        sw = Math.round(srcH * targetR);
      } else {
        sh = Math.round(srcW / targetR);
      }
      sx = Math.round((srcW - sw) / 2);
      sy = Math.round((srcH - sh) / 2);
    }

    const normRot = ((cfg.rotation % 360) + 360) % 360;
    const swapDims = normRot === 90 || normRot === 270;
    const outW = swapDims ? sh : sw;
    const outH = swapDims ? sw : sh;

    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, outW, outH);
    ctx.translate(outW / 2, outH / 2);
    const totalDeg = normRot + cfg.fineAngle;
    ctx.rotate((totalDeg * Math.PI) / 180);
    ctx.scale(cfg.flipH ? -1 : 1, cfg.flipV ? -1 : 1);
    ctx.drawImage(img, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
  };

  // Update live preview canvas whenever transform settings or previewUrl change
  useEffect(() => {
    if (!previewUrl || !liveCanvasRef.current) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled && liveCanvasRef.current) {
        renderTransformedToCanvas(img, liveCanvasRef.current, activeSettings);
      }
    };
    img.src = previewUrl;
    return () => {
      cancelled = true;
    };
  }, [previewUrl, rotation, fineAngle, flipH, flipV, aspectCrop]);

  const transformSingleFile = async (
    targetFile: File,
    cfg: TransformSettings
  ): Promise<{ blob: Blob; mime: ImageFormat; previewDataUrl: string }> => {
    const url = URL.createObjectURL(targetFile);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`Failed to decode ${targetFile.name}`));
        el.src = url;
      });
      const canvas = document.createElement("canvas");
      renderTransformedToCanvas(img, canvas, cfg);

      const mime: ImageFormat =
        cfg.outputFmt === "PNG"
          ? "image/png"
          : cfg.outputFmt === "WEBP"
          ? "image/webp"
          : cfg.outputFmt === "JPG"
          ? "image/jpeg"
          : normalizeSupportedEncodeFormat(targetFile.type);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Canvas encode failed"))),
          mime,
          0.94
        );
      });
      const previewDataUrl = canvas.toDataURL("image/jpeg", 0.85);
      return { blob, mime, previewDataUrl };
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleExport = async () => {
    if (files.length === 0) return;
    setIsProcessing(true);

    try {
      await yieldFrame();

      if (files.length === 1) {
        const singleFile = files[0];
        const { blob, mime, previewDataUrl } = await transformSingleFile(
          singleFile,
          activeSettings
        );
        const cleanName = sanitizeFilename(
          singleFile.name.replace(/\.[^/.]+$/, "")
        );
        const ext = extFromMime(mime);
        await saveFile("rotate_flip_img", {
          blob,
          filename: `${cleanName}_rotated.${ext}`,
          size: blob.size,
          format: mime,
          originalName: sanitizeFilename(singleFile.name),
          originalSize: singleFile.size,
          previewPages: [previewDataUrl],
          statusNote: `Rotated ${rotation + fineAngle}°${
            flipH ? " • Flipped H" : ""
          }${flipV ? " • Flipped V" : ""}`,
        });
        showToast("Image rotated/flipped successfully.", "success");
        onSuccess();
      } else {
        const zip = new JSZip();
        const bulkItems: BulkOutputItem[] = [];
        const previews: string[] = [];
        let totalOrigBytes = 0;

        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const itemCfg = settingsList[i] || activeSettings;
          totalOrigBytes += f.size;
          setProgressText(`TRANSFORMING ${i + 1} / ${files.length}...`);
          await yieldFrame();
          const { blob, mime, previewDataUrl } = await transformSingleFile(
            f,
            itemCfg
          );
          if (previews.length < 8) previews.push(previewDataUrl);
          const cleanName = sanitizeFilename(f.name.replace(/\.[^/.]+$/, ""));
          const ext = extFromMime(mime);
          const outFilename = `${cleanName}_rotated.${ext}`;
          zip.file(outFilename, blob);
          bulkItems.push({
            blob,
            filename: outFilename,
            size: blob.size,
            format: mime,
            originalName: f.name,
            originalSize: f.size,
          });
        }

        const zipBlob = await zip.generateAsync({ type: "blob" });
        await saveFile("rotate_flip_img", {
          blob: zipBlob,
          filename: `rotated_flipped_${bulkItems.length}_images.zip`,
          size: zipBlob.size,
          format: "application/zip",
          originalName: `${files.length} Images`,
          originalSize: totalOrigBytes,
          previewPages: previews,
          statusNote: `Bulk Transformed ${bulkItems.length} Images • Direct No-ZIP & ZIP Ready`,
          bulkItems,
        });
        showToast(
          `Transformed ${bulkItems.length} images successfully.`,
          "success"
        );
        onSuccess();
      }
    } catch (err: any) {
      showToast(err?.message || "Failed to transform image.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <section
      className="space-y-6 animate-fade-in"
      id="rotate-flip-img-view"
      aria-labelledby="rotate-flip-img-heading"
    >
      <div className="border-b-2 border-zinc-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1
            id="rotate-flip-img-heading"
            className="text-xl font-bold uppercase tracking-tight text-white font-sans"
          >
            ROTATE, FLIP &amp; CROP IMAGE (SINGLE &amp; BULK) // IMG_TRANSFORM.PRG
          </h1>
          <p className="text-xs text-zinc-400 font-mono">
            Rotate 90°/180°/270°, straighten custom angles, mirror horizontally or vertically, and crop aspect ratios across single or bulk images locally.
          </p>
        </div>
      </div>

      <input
        type="file"
        ref={fileInputRef}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            validateAndSetupFiles(Array.from(e.target.files));
          }
          e.target.value = "";
        }}
        accept="image/*,.jpg,.jpeg,.png,.webp,.bmp,.avif"
        multiple
        className="hidden"
      />

      {files.length === 0 ? (
        <div
          role="button"
          tabIndex={0}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              validateAndSetupFiles(Array.from(e.dataTransfer.files));
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-6 sm:p-12 text-center cursor-pointer transition-all ${
            isDragOver
              ? "border-white bg-zinc-900"
              : "border-zinc-700 hover:border-white hover:bg-zinc-950"
          }`}
        >
          <div className="mx-auto mb-4 flex items-center justify-center">
            <ModuleIconBadge view="rotate_flip_img" size="lg" />
          </div>
          <h3 className="font-sans font-bold text-base uppercase mb-1 text-white">
            DRAG &amp; DROP SINGLE OR BULK IMAGES TO ROTATE OR FLIP
          </h3>
          <p className="text-[11px] text-zinc-400 font-mono max-w-md mx-auto mb-4 uppercase">
            Supports JPG, PNG, WebP, AVIF, and BMP. Bulk rotate or mirror multiple photos at once and download directly without ZIP.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="px-4 py-2 bg-white text-black font-mono font-bold text-xs uppercase hover:bg-zinc-200 transition-all shadow-[2px_2px_0px_0px_#ffffff] cursor-pointer rounded"
          >
            SELECT_IMAGES
          </button>
        </div>
      ) : (
        <div className="max-w-4xl mx-auto space-y-6">
          <BulkImageQueueDock
            files={files}
            activeIndex={activeIndex}
            onSelectIndex={selectQueueItem}
            onRemoveIndex={removeQueueItem}
            onReorder={reorderQueueItem}
            onAddFilesTrigger={() => fileInputRef.current?.click()}
            onDropFiles={(dropped) => validateAndSetupFiles(dropped)}
            onClearAll={handleReset}
            accentColor="cyan"
            previewUrl={previewUrl}
          />

          {file && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Live Transformed Preview Canvas */}
              <div className="lg:col-span-6 bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                  <span className="text-xs font-mono font-bold uppercase text-white">
                    LIVE TRANSFORM OUTPUT PREVIEW
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setRotation(0);
                      setFineAngle(0);
                      setFlipH(false);
                      setFlipV(false);
                      setAspectCrop("original");
                    }}
                    className="px-2.5 py-1 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 rounded text-[11px] font-mono font-bold text-zinc-300 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>RESET ANGLES</span>
                  </button>
                </div>

                <div className="bg-black border border-zinc-800 rounded-lg p-4 flex items-center justify-center min-h-[260px]">
                  <canvas
                    ref={liveCanvasRef}
                    className="max-w-full max-h-[280px] w-auto h-auto border border-zinc-700 shadow"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between text-[11px] font-mono text-zinc-400 tabular-nums">
                  <span>
                    ROTATION: <strong className="text-white">{rotation + fineAngle}°</strong>
                  </span>
                  <span>
                    MIRROR:{" "}
                    <strong className="text-cyan-400">
                      {flipH && flipV
                        ? "HORIZ + VERT"
                        : flipH
                        ? "HORIZONTAL"
                        : flipV
                        ? "VERTICAL"
                        : "NONE"}
                    </strong>
                  </span>
                  <span>
                    CROP: <strong className="text-white uppercase">{aspectCrop}</strong>
                  </span>
                </div>
              </div>

              {/* Transform Controls */}
              <div className="lg:col-span-6 bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 space-y-5 flex flex-col justify-between">
                <div className="space-y-5">
                  <BulkApplyAllBar
                    fileCount={files.length}
                    activeIndex={activeIndex}
                    unitLabel="images"
                    onApplyToAll={handleApplyToAll}
                    settingSummary={`${rotation + fineAngle}°${flipH ? " · H" : ""}${
                      flipV ? " · V" : ""
                    }`}
                    allSynced={allSynced}
                  />
                  <div>
                    <label className="text-xs font-mono font-bold uppercase text-zinc-400 block mb-2">
                      1. ROTATE IMAGE (90° STEPS)
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <button
                        type="button"
                        onClick={() => setRotation((r) => (r + 270) % 360)}
                        className="py-2.5 px-3 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 hover:border-white rounded-lg font-mono text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4 text-cyan-400" />
                        <span>-90° LEFT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRotation((r) => (r + 90) % 360)}
                        className="py-2.5 px-3 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 hover:border-white rounded-lg font-mono text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCw className="w-4 h-4 text-cyan-400" />
                        <span>+90° RIGHT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRotation((r) => (r + 180) % 360)}
                        className="py-2.5 px-3 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 hover:border-white rounded-lg font-mono text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>180° FLIP</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRotation(0);
                          setFineAngle(0);
                        }}
                        className="py-2.5 px-3 bg-black hover:bg-zinc-900 border border-zinc-800 rounded-lg font-mono text-xs font-bold text-zinc-400 hover:text-white cursor-pointer"
                      >
                        0° ZERO
                      </button>
                    </div>
                  </div>

                  {/* Fine Straighten Slider */}
                  <div>
                    <div className="flex justify-between text-xs font-mono text-zinc-300 mb-1">
                      <span className="font-bold uppercase">FINE STRAIGHTEN ANGLE</span>
                      <span className="text-white font-bold tabular-nums">
                        {fineAngle > 0 ? `+${fineAngle}°` : `${fineAngle}°`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-45}
                      max={45}
                      step={1}
                      value={fineAngle}
                      onChange={(e) => setFineAngle(Number(e.target.value))}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </div>

                  {/* Flip Horizontal / Vertical */}
                  <div className="border-t border-zinc-800 pt-4">
                    <label className="text-xs font-mono font-bold uppercase text-zinc-400 block mb-2">
                      2. FLIP / MIRROR IMAGE
                    </label>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setFlipH((v) => !v)}
                        className={`py-2.5 px-3 rounded-lg border font-mono text-xs font-bold uppercase flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                          flipH
                            ? "bg-white text-black border-white"
                            : "bg-zinc-900 text-zinc-200 border-zinc-700 hover:border-white"
                        }`}
                      >
                        <FlipHorizontal className="w-4 h-4" />
                        <span>FLIP HORIZONTAL</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlipV((v) => !v)}
                        className={`py-2.5 px-3 rounded-lg border font-mono text-xs font-bold uppercase flex items-center justify-center justify-center gap-2 cursor-pointer transition-colors ${
                          flipV
                            ? "bg-white text-black border-white"
                            : "bg-zinc-900 text-zinc-200 border-zinc-700 hover:border-white"
                        }`}
                      >
                        <FlipVertical className="w-4 h-4" />
                        <span>FLIP VERTICAL</span>
                      </button>
                    </div>
                  </div>

                  {/* Aspect Ratio Crop & Output Format */}
                  <div className="border-t border-zinc-800 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 flex items-center gap-1 mb-1.5">
                        <Crop className="w-3.5 h-3.5 text-cyan-400" />
                        <span>ASPECT RATIO CROP</span>
                      </label>
                      <select
                        value={aspectCrop}
                        onChange={(e) => setAspectCrop(e.target.value as AspectCrop)}
                        className="w-full p-2 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                      >
                        <option value="original">Original Ratio</option>
                        <option value="1:1">1:1 Square</option>
                        <option value="16:9">16:9 Widescreen</option>
                        <option value="4:3">4:3 Standard</option>
                        <option value="9:16">9:16 Vertical</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                        OUTPUT FORMAT
                      </label>
                      <select
                        value={outputFmt}
                        onChange={(e) =>
                          setOutputFmt(e.target.value as "SAME" | "JPG" | "PNG" | "WEBP")
                        }
                        className="w-full p-2 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                      >
                        <option value="SAME">Keep Original Format</option>
                        <option value="JPG">JPG (.jpg)</option>
                        <option value="PNG">PNG (.png)</option>
                        <option value="WEBP">WebP (.webp)</option>
                      </select>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleExport}
                  disabled={isProcessing}
                  className="w-full py-3.5 px-4 bg-white text-black hover:bg-zinc-200 border-2 border-white font-sans font-bold text-xs sm:text-sm uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[3px_3px_0px_0px_#ffffff] rounded-lg transition-all disabled:opacity-50"
                >
                  <Zap className="w-4 h-4" />
                  <span>
                    {isProcessing
                      ? progressText
                      : files.length > 1
                      ? `ROTATE / FLIP ALL ${files.length} IMAGES`
                      : "EXPORT ROTATED / FLIPPED IMAGE"}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
