/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect, useCallback } from "react";
import {
  Film,
  Zap,
  Music,
  Type,
  X,
} from "lucide-react";
import { formatBytes, yieldFrame } from "../utils/imageProcessor";
import { saveFile } from "../utils/db";
import {
  createTrackedObjectURL,
  revokeTrackedObjectURL,
} from "../utils/urlTracker";
import { sanitizeFilename } from "../utils/sanitizer";
import { useToast } from "../context/ToastContext";
import { useFileDrop } from "../context/FileDropContext";
import ModuleIconBadge from "./ModuleIconBadge";
import BulkImageQueueDock from "./BulkImageQueueDock";
import { encodeAnimatedGif } from "./VideoConverterView";

interface ImageToVideoViewProps {
  onSuccess: () => void;
  initialFiles?: File[] | null;
}

type TransitionStyle = "cut" | "crossfade" | "zoom" | "slide";
type VideoAspect = "16:9" | "9:16" | "1:1" | "4:3";
type ExportFormat = "mp4" | "webm" | "gif";

const ASPECT_DIMS: Record<VideoAspect, { w: number; h: number; label: string }> = {
  "16:9": { w: 1280, h: 720, label: "16:9 Widescreen (1280×720)" },
  "9:16": { w: 720, h: 1280, label: "9:16 Vertical Reels (720×1280)" },
  "1:1": { w: 960, h: 960, label: "1:1 Square (960×960)" },
  "4:3": { w: 960, h: 720, label: "4:3 Standard (960×720)" },
};

export default function ImageToVideoView({
  onSuccess,
  initialFiles,
}: ImageToVideoViewProps) {
  const { showToast } = useToast();
  const { registerDropHandler } = useFileDrop();

  const [files, setFiles] = useState<File[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [previewUrl, setPreviewUrl] = useState<string>("");

  // Slideshow & Video settings
  const [secondsPerSlide, setSecondsPerSlide] = useState<number>(2.5);
  const [transitionStyle, setTransitionStyle] =
    useState<TransitionStyle>("crossfade");
  const [aspect, setAspect] = useState<VideoAspect>("16:9");
  const [fps, setFps] = useState<number>(30);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("mp4");
  const [captionText, setCaptionText] = useState<string>("");
  const [audioFile, setAudioFile] = useState<File | null>(null);

  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [progressText, setProgressText] = useState<string>(
    "ENCODING VIDEO SLIDESHOW..."
  );
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string>("");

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
    },
    [showToast, setPreviewForFile]
  );

  useEffect(() => {
    if (initialFiles && initialFiles.length > 0 && files.length === 0) {
      validateAndSetupFiles(initialFiles);
    }
  }, [initialFiles, files.length, validateAndSetupFiles]);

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
  };

  const handleReset = () => {
    if (previewUrlRef.current) {
      revokeTrackedObjectURL(previewUrlRef.current);
      previewUrlRef.current = "";
    }
    setFiles([]);
    setActiveIndex(0);
    setPreviewUrl("");
    setAudioFile(null);
    setIsProcessing(false);
  };

  const drawImageFit = (
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    outW: number,
    outH: number,
    scaleMultiplier = 1,
    offsetX = 0,
    alpha = 1
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.min(outW / iw, outH / ih) * scaleMultiplier;
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (outW - dw) / 2 + offsetX;
    const dy = (outH - dh) / 2;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  };

  const drawCaptionOverlay = (
    ctx: CanvasRenderingContext2D,
    outW: number,
    outH: number
  ) => {
    if (!captionText.trim()) return;
    ctx.save();
    const fontSize = Math.max(18, Math.round(outH * 0.048));
    ctx.font = `bold ${fontSize}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const yPos = outH - fontSize * 1.5;
    const metrics = ctx.measureText(captionText.trim());
    ctx.fillStyle = "rgba(0,0,0,0.75)";
    ctx.fillRect(
      outW / 2 - metrics.width / 2 - 16,
      yPos - fontSize / 2 - 8,
      metrics.width + 32,
      fontSize + 16
    );
    ctx.fillStyle = "#ffffff";
    ctx.fillText(captionText.trim(), outW / 2, yPos);
    ctx.restore();
  };

  const handleCreateVideo = async () => {
    if (files.length === 0) return;
    setIsProcessing(true);
    setProgress(5);
    setProgressText("DECODING IMAGES INTO VIDEO BUFFER...");

    const tempUrls: string[] = [];
    try {
      await yieldFrame();
      const loadedImages: HTMLImageElement[] = [];
      for (const f of files) {
        const u = URL.createObjectURL(f);
        tempUrls.push(u);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error(`Could not load ${f.name}`));
          el.src = u;
        });
        loadedImages.push(img);
      }

      const dims = ASPECT_DIMS[aspect];
      const outW = exportFormat === "gif" ? Math.round(dims.w * 0.45) : dims.w;
      const outH = exportFormat === "gif" ? Math.round(dims.h * 0.45) : dims.h;

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Canvas context unavailable.");

      const totalOrigBytes = files.reduce((s, f) => s + f.size, 0);
      const baseName = sanitizeFilename(
        files[0].name.replace(/\.[^/.]+$/, "") || "slideshow"
      );

      if (exportFormat === "gif") {
        const gifFps = 8;
        const framesPerSlide = Math.max(4, Math.round(secondsPerSlide * gifFps));
        const frames: ImageData[] = [];
        let firstPreview = "";

        for (let idx = 0; idx < loadedImages.length; idx++) {
          const img = loadedImages[idx];
          for (let f = 0; f < framesPerSlide; f++) {
            const ratio = f / framesPerSlide;
            ctx.fillStyle = "#000000";
            ctx.fillRect(0, 0, outW, outH);
            const zoom = transitionStyle === "zoom" ? 1 + ratio * 0.12 : 1;
            drawImageFit(ctx, img, outW, outH, zoom, 0, 1);
            drawCaptionOverlay(ctx, outW, outH);
            if (!firstPreview) {
              firstPreview = canvas.toDataURL("image/jpeg", 0.85);
            }
            frames.push(ctx.getImageData(0, 0, outW, outH));
          }
          setProgress(Math.round(((idx + 1) / loadedImages.length) * 85));
          await yieldFrame();
        }

        const gifBlob = encodeAnimatedGif(
          frames,
          outW,
          outH,
          Math.round(1000 / gifFps)
        );
        await saveFile("image_to_video", {
          blob: gifBlob,
          filename: `${baseName}_slideshow.gif`,
          size: gifBlob.size,
          format: "image/gif",
          originalName: `${files.length} Images`,
          originalSize: totalOrigBytes,
          previewPages: firstPreview ? [firstPreview] : undefined,
          statusNote: `Animated GIF Slideshow (${files.length} Images • ${outW}×${outH})`,
        });
      } else {
        const candidates =
          exportFormat === "mp4"
            ? [
                "video/mp4;codecs=avc1",
                "video/mp4",
                "video/webm;codecs=vp9",
                "video/webm",
              ]
            : [
                "video/webm;codecs=vp9,opus",
                "video/webm;codecs=vp8,opus",
                "video/webm",
              ];
        let selectedMime = "video/webm";
        for (const c of candidates) {
          if (
            typeof MediaRecorder !== "undefined" &&
            MediaRecorder.isTypeSupported(c)
          ) {
            selectedMime = c;
            break;
          }
        }

        const stream = canvas.captureStream(fps);
        let audioCtx: AudioContext | null = null;
        let audioSource: AudioBufferSourceNode | null = null;

        if (audioFile) {
          try {
            audioCtx = new AudioContext();
            const arr = await audioFile.arrayBuffer();
            const decodedAudio = await audioCtx.decodeAudioData(arr.slice(0));
            const dest = audioCtx.createMediaStreamDestination();
            audioSource = audioCtx.createBufferSource();
            audioSource.buffer = decodedAudio;
            audioSource.loop = true;
            audioSource.connect(dest);
            dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
          } catch {
            // Ignore audio mux error if unsupported
          }
        }

        const chunks: BlobPart[] = [];
        const recorder = new MediaRecorder(stream, {
          mimeType: selectedMime,
          videoBitsPerSecond: 4_000_000,
        });
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };
        const finished = new Promise<Blob>((resolve) => {
          recorder.onstop = () => {
            resolve(
              new Blob(chunks, {
                type: exportFormat === "mp4" ? "video/mp4" : "video/webm",
              })
            );
          };
        });

        // Draw first frame before starting
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, outW, outH);
        drawImageFit(ctx, loadedImages[0], outW, outH, 1, 0, 1);
        drawCaptionOverlay(ctx, outW, outH);
        const firstPreview = canvas.toDataURL("image/jpeg", 0.85);

        recorder.start(100);
        if (audioSource) audioSource.start(0);

        const totalDurationMs = loadedImages.length * secondsPerSlide * 1000;
        const slideMs = secondsPerSlide * 1000;
        const startTime = performance.now();

        await new Promise<void>((resolve) => {
          const tick = () => {
            const elapsed = performance.now() - startTime;
            if (elapsed >= totalDurationMs) {
              resolve();
              return;
            }
            const slideIdx = Math.min(
              loadedImages.length - 1,
              Math.floor(elapsed / slideMs)
            );
            const slideProgress = (elapsed % slideMs) / slideMs;
            const currentImg = loadedImages[slideIdx];
            const nextImg =
              loadedImages[Math.min(loadedImages.length - 1, slideIdx + 1)];

            ctx.fillStyle = "#000000";
            ctx.fillRect(0, 0, outW, outH);

            if (transitionStyle === "zoom") {
              const zoom = 1 + slideProgress * 0.14;
              drawImageFit(ctx, currentImg, outW, outH, zoom, 0, 1);
            } else if (
              transitionStyle === "crossfade" &&
              slideProgress > 0.78 &&
              slideIdx < loadedImages.length - 1
            ) {
              const fadeRatio = (slideProgress - 0.78) / 0.22;
              drawImageFit(ctx, currentImg, outW, outH, 1, 0, 1 - fadeRatio);
              drawImageFit(ctx, nextImg, outW, outH, 1, 0, fadeRatio);
            } else if (
              transitionStyle === "slide" &&
              slideProgress > 0.8 &&
              slideIdx < loadedImages.length - 1
            ) {
              const slideRatio = (slideProgress - 0.8) / 0.2;
              drawImageFit(
                ctx,
                currentImg,
                outW,
                outH,
                1,
                -slideRatio * outW,
                1
              );
              drawImageFit(
                ctx,
                nextImg,
                outW,
                outH,
                1,
                (1 - slideRatio) * outW,
                1
              );
            } else {
              drawImageFit(ctx, currentImg, outW, outH, 1, 0, 1);
            }

            drawCaptionOverlay(ctx, outW, outH);

            const pct = Math.min(
              96,
              Math.max(8, Math.round((elapsed / totalDurationMs) * 94))
            );
            setProgress(pct);
            setProgressText(
              `RENDERING SLIDE ${slideIdx + 1} OF ${loadedImages.length} (${pct}%)...`
            );
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });

        if (audioSource) {
          try {
            audioSource.stop();
          } catch {}
        }
        if (recorder.state !== "inactive") recorder.stop();
        const outBlob = await finished;
        if (audioCtx) await audioCtx.close().catch(() => {});

        const ext = exportFormat === "mp4" ? "mp4" : "webm";
        await saveFile("image_to_video", {
          blob: outBlob,
          filename: `${baseName}_video.${ext}`,
          size: outBlob.size,
          format: outBlob.type,
          originalName: `${files.length} Images`,
          originalSize: totalOrigBytes,
          previewPages: [firstPreview],
          statusNote: `Image to ${ext.toUpperCase()} Video (${files.length} Images • ${outW}×${outH} • ${
            loadedImages.length * secondsPerSlide
          }s)`,
        });
      }

      setProgress(100);
      showToast("Image to Video rendered successfully!", "success");
      onSuccess();
    } catch (err: any) {
      showToast(err?.message || "Failed to generate video from images.", "error");
    } finally {
      setIsProcessing(false);
      tempUrls.forEach((u) => URL.revokeObjectURL(u));
    }
  };

  return (
    <section
      className="space-y-6 animate-fade-in"
      id="image-to-video-view"
      aria-labelledby="image-to-video-heading"
    >
      <div className="border-b-2 border-zinc-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1
            id="image-to-video-heading"
            className="text-xl font-bold uppercase tracking-tight text-white font-sans"
          >
            IMAGE TO VIDEO MAKER // IMG_TO_VID.PRG
          </h1>
          <p className="text-xs text-zinc-400 font-mono">
            Turn single or multiple photos into an MP4, WebM, or GIF video with transitions, Ken Burns zoom, custom aspect ratios, and background audio in your browser.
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

      <input
        type="file"
        ref={audioInputRef}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) setAudioFile(f);
          e.target.value = "";
        }}
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac"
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
            <ModuleIconBadge view="image_to_video" size="lg" />
          </div>
          <h3 className="font-sans font-bold text-base uppercase mb-1 text-white">
            DRAG &amp; DROP PHOTOS TO CREATE A VIDEO SLIDESHOW
          </h3>
          <p className="text-[11px] text-zinc-400 font-mono max-w-md mx-auto mb-4 uppercase">
            Combine JPG, PNG, WebP, and AVIF images into MP4, WebM, or GIF video clips with transitions and optional music.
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
            accentColor="emerald"
            previewUrl={previewUrl}
          />

          <div className="bg-zinc-950 border-2 border-zinc-800 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-rose-400" />
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                  IMAGE TO VIDEO PARAMETERS
                </h2>
              </div>
              <span className="text-xs font-mono text-zinc-400 tabular-nums">
                TOTAL VIDEO LENGTH:{" "}
                <strong className="text-emerald-400">
                  {(files.length * secondsPerSlide).toFixed(1)}s
                </strong>{" "}
                ({files.length} SLIDES)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-4">
                <div>
                  <div className="flex justify-between text-xs font-mono text-zinc-300 mb-1">
                    <span className="font-bold uppercase">DURATION PER IMAGE</span>
                    <span className="text-white font-bold tabular-nums">
                      {secondsPerSlide}s / slide
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={0.5}
                    value={secondsPerSlide}
                    onChange={(e) => setSecondsPerSlide(Number(e.target.value))}
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="text-xs font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                    MOTION &amp; TRANSITION EFFECT
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: "crossfade", label: "CROSSFADE" },
                        { id: "zoom", label: "KEN BURNS ZOOM" },
                        { id: "slide", label: "SLIDE MOTION" },
                        { id: "cut", label: "DIRECT CUT" },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTransitionStyle(t.id)}
                        className={`py-2 px-3 rounded border font-mono text-xs font-bold uppercase cursor-pointer ${
                          transitionStyle === t.id
                            ? "bg-white text-black border-white"
                            : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                    VIDEO ASPECT RATIO &amp; RESOLUTION
                  </label>
                  <select
                    value={aspect}
                    onChange={(e) => setAspect(e.target.value as VideoAspect)}
                    className="w-full p-2.5 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                  >
                    {(Object.keys(ASPECT_DIMS) as VideoAspect[]).map((k) => (
                      <option key={k} value={k}>
                        {ASPECT_DIMS[k].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                      OUTPUT FORMAT
                    </label>
                    <select
                      value={exportFormat}
                      onChange={(e) =>
                        setExportFormat(e.target.value as ExportFormat)
                      }
                      className="w-full p-2.5 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                    >
                      <option value="mp4">MP4 Video (.mp4)</option>
                      <option value="webm">WebM Video (.webm)</option>
                      <option value="gif">Animated GIF (.gif)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                      FRAME RATE
                    </label>
                    <select
                      value={fps}
                      onChange={(e) => setFps(Number(e.target.value))}
                      className="w-full p-2.5 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                    >
                      <option value={24}>24 FPS (Cinema)</option>
                      <option value={30}>30 FPS (Standard)</option>
                      <option value={60}>60 FPS (Smooth)</option>
                    </select>
                  </div>
                </div>

                {/* Optional Background Audio */}
                <div>
                  <label className="text-xs font-mono font-bold uppercase text-zinc-400 flex items-center gap-1.5 mb-1.5">
                    <Music className="w-3.5 h-3.5 text-emerald-400" />
                    <span>OPTIONAL BACKGROUND MUSIC / AUDIO</span>
                  </label>
                  {audioFile ? (
                    <div className="flex items-center justify-between p-2.5 bg-black border border-emerald-500/50 rounded-lg text-xs font-mono">
                      <span className="truncate text-emerald-300 font-bold">
                        {audioFile.name} ({formatBytes(audioFile.size)})
                      </span>
                      <button
                        type="button"
                        onClick={() => setAudioFile(null)}
                        className="text-zinc-400 hover:text-red-400 ml-2 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => audioInputRef.current?.click()}
                      className="w-full py-2 px-3 bg-black hover:bg-zinc-900 border-2 border-dashed border-zinc-700 hover:border-white rounded-lg font-mono text-xs text-zinc-300 cursor-pointer"
                    >
                      + ATTACH MP3 / WAV BACKGROUND AUDIO
                    </button>
                  )}
                </div>

                {/* Optional Caption */}
                <div>
                  <label className="text-xs font-mono font-bold uppercase text-zinc-400 flex items-center gap-1.5 mb-1.5">
                    <Type className="w-3.5 h-3.5 text-emerald-400" />
                    <span>OPTIONAL VIDEO CAPTION / WATERMARK</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Optional lower-third title text..."
                    value={captionText}
                    onChange={(e) => setCaptionText(e.target.value)}
                    className="w-full p-2.5 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {isProcessing && (
              <div className="space-y-1.5 pt-2">
                <div className="flex justify-between text-xs font-mono text-zinc-300 tabular-nums">
                  <span>{progressText}</span>
                  <span>{progress}%</span>
                </div>
                <div className="w-full h-2.5 bg-black border border-zinc-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleCreateVideo}
              disabled={isProcessing}
              className="w-full py-3.5 px-4 bg-white text-black hover:bg-zinc-200 border-2 border-white font-sans font-bold text-xs sm:text-sm uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[3px_3px_0px_0px_#ffffff] rounded-lg transition-all disabled:opacity-50"
            >
              <Zap className="w-4 h-4" />
              <span>
                {isProcessing
                  ? progressText
                  : `CREATE ${exportFormat.toUpperCase()} VIDEO FROM ${files.length} ${
                      files.length === 1 ? "IMAGE" : "IMAGES"
                    }`}
              </span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
