/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  Camera,
  X,
  RefreshCw,
  Zap,
  ZapOff,
  Grid,
  Check,
  Sparkles,
  Smartphone,
} from "lucide-react";
import {
  ScanFilterMode,
  SCAN_FILTER_LABELS,
  applyDocumentFilterToCanvas,
} from "../utils/documentScanner";

interface MobileScannerModalProps {
  isOpen: boolean;
  scannedCount: number;
  lastThumbUrl?: string;
  onClose: () => void;
  onCapturePage: (file: File, filterMode: ScanFilterMode) => void;
  onOpenNativeCamera: () => void;
}

const FILTER_OPTIONS: ScanFilterMode[] = ["magic", "bw", "grayscale", "original"];

export default function MobileScannerModal({
  isOpen,
  scannedCount,
  lastThumbUrl,
  onClose,
  onCapturePage,
  onOpenNativeCamera,
}: MobileScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [filterMode, setFilterMode] = useState<ScanFilterMode>("magic");
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchEnabled, setTorchEnabled] = useState<boolean>(false);
  const [isReady, setIsReady] = useState<boolean>(false);
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [flashActive, setFlashActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsReady(false);
    setTorchSupported(false);
    setTorchEnabled(false);
  }, []);

  const startCamera = useCallback(
    async (mode: "environment" | "user") => {
      stopCamera();
      setCameraError(null);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraError("Live camera preview isn't available in this browser. Use the System Camera button below to scan.");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === "function") {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          setIsReady(true);
        }
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.name === "NotAllowedError"
            ? "Camera permission was denied. Allow camera access or tap System Camera below."
            : "Could not start live camera preview. Tap System Camera below to snap a document photo directly.";
        setCameraError(message);
      }
    },
    [stopCamera]
  );

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }
    startCamera(facingMode);
    return () => {
      stopCamera();
    };
  }, [isOpen, facingMode, startCamera, stopCamera]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
    } catch {
      // Torch toggle not supported on this track
    }
  };

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !isReady || isCapturing) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    setIsCapturing(true);
    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 180);

    try {
      const canvas = document.createElement("canvas");
      canvas.width = vw;
      canvas.height = vh;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, vw, vh);
      applyDocumentFilterToCanvas(ctx, vw, vh, filterMode);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.92)
      );

      canvas.width = 0;
      canvas.height = 0;

      if (blob) {
        const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(11, 19);
        const file = new File([blob], `scan_page_${scannedCount + 1}_${timestamp}.jpg`, {
          type: "image/jpeg",
        });
        onCapturePage(file, filterMode);
      }
    } finally {
      setIsCapturing(false);
    }
  };

  if (!isOpen) return null;

  // Live CSS preview approximation of selected filter (exact enhancement runs on Canvas at capture)
  const previewFilterClass =
    filterMode === "bw"
      ? "grayscale contrast-150 brightness-110"
      : filterMode === "grayscale"
        ? "grayscale contrast-125 brightness-105"
        : filterMode === "magic"
          ? "contrast-125 brightness-105 saturate-110"
          : "";

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Mobile Document Scanner"
    >
      {/* Top Scanner Controls Bar */}
      <div className="pt-safe px-3 py-2.5 bg-black/90 border-b border-zinc-800/80 flex items-center justify-between gap-2 z-20">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close scanner"
          className="w-10 h-10 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-500 text-white flex items-center justify-center cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase text-white">
          <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
          <span>Document Scanner</span>
        </div>

        <div className="flex items-center gap-1.5">
          {torchSupported && (
            <button
              type="button"
              onClick={toggleTorch}
              aria-label={torchEnabled ? "Turn flash off" : "Turn flash on"}
              className={`w-10 h-10 rounded-lg border flex items-center justify-center cursor-pointer ${
                torchEnabled
                  ? "bg-amber-500/20 border-amber-400 text-amber-300"
                  : "bg-zinc-900 border-zinc-800 text-zinc-300"
              }`}
            >
              {torchEnabled ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            aria-label="Toggle alignment grid"
            className={`w-10 h-10 rounded-lg border flex items-center justify-center cursor-pointer ${
              showGrid
                ? "bg-emerald-500/15 border-emerald-500/60 text-emerald-300"
                : "bg-zinc-900 border-zinc-800 text-zinc-400"
            }`}
          >
            <Grid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setFacingMode((m) => (m === "environment" ? "user" : "environment"))}
            aria-label="Switch camera"
            className="w-10 h-10 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-500 text-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Camera Viewfinder Stage */}
      <div className="relative flex-1 bg-black overflow-hidden flex items-center justify-center">
        {cameraError ? (
          <div className="max-w-sm mx-auto p-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto text-emerald-400">
              <Smartphone className="w-7 h-7" />
            </div>
            <p className="text-sm text-zinc-300 font-mono leading-relaxed">{cameraError}</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenNativeCamera();
              }}
              className="w-full min-h-[46px] px-4 py-3 bg-emerald-500 hover:bg-emerald-400 text-black font-mono text-xs font-bold uppercase rounded-xl flex items-center justify-center gap-2 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Open System Camera</span>
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover transition-all duration-150 ${previewFilterClass}`}
            />

            {/* Shutter Flash Feedback */}
            {flashActive && (
              <div className="absolute inset-0 bg-white/80 pointer-events-none z-20" />
            )}

            {/* Document Framing Guide Overlay */}
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6 sm:p-10 z-10">
              <div className="relative w-full h-full max-w-[460px] max-h-[640px] aspect-[1/1.414]">
                {/* 4 Crisp Emerald Corner Brackets */}
                <span className="absolute top-0 left-0 w-7 h-7 border-t-[3px] border-l-[3px] border-emerald-400 rounded-tl-md" />
                <span className="absolute top-0 right-0 w-7 h-7 border-t-[3px] border-r-[3px] border-emerald-400 rounded-tr-md" />
                <span className="absolute bottom-0 left-0 w-7 h-7 border-b-[3px] border-l-[3px] border-emerald-400 rounded-bl-md" />
                <span className="absolute bottom-0 right-0 w-7 h-7 border-b-[3px] border-r-[3px] border-emerald-400 rounded-br-md" />

                {/* Optional Rule-of-Thirds Alignment Grid */}
                {showGrid && (
                  <>
                    <span className="absolute inset-y-0 left-1/3 w-px bg-white/15" />
                    <span className="absolute inset-y-0 left-2/3 w-px bg-white/15" />
                    <span className="absolute inset-x-0 top-1/3 h-px bg-white/15" />
                    <span className="absolute inset-x-0 top-2/3 h-px bg-white/15" />
                  </>
                )}

                <div className="absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap px-2.5 py-0.5 rounded bg-black/75 border border-zinc-700/80 text-[10px] font-mono text-zinc-200">
                  Align document inside frame
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Bottom Filter Strip + Shutter Bar */}
      <div className="bg-black/95 border-t border-zinc-800/90 px-4 pt-3 pb-safe space-y-3 z-20">
        {/* Scan Enhancement Mode Selector */}
        <div className="flex items-center justify-center gap-1.5 overflow-x-auto scrollbar-none">
          {FILTER_OPTIONS.map((mode) => {
            const active = filterMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-mono font-bold uppercase whitespace-nowrap border cursor-pointer transition-colors ${
                  active
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-400"
                    : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white"
                }`}
              >
                {SCAN_FILTER_LABELS[mode]}
              </button>
            );
          })}
        </div>

        {/* Shutter Row */}
        <div className="flex items-center justify-between max-w-md mx-auto pb-1">
          {/* Left: Last Scanned Thumbnail or Native Camera Shortcut */}
          <div className="w-24 flex items-center justify-start">
            {scannedCount > 0 && lastThumbUrl ? (
              <button
                type="button"
                onClick={onClose}
                className="relative w-12 h-12 rounded-lg overflow-hidden border-2 border-emerald-400 bg-zinc-900 cursor-pointer"
                title="View scanned pages"
              >
                <img
                  src={lastThumbUrl}
                  alt="Last scanned page"
                  className="w-full h-full object-cover"
                />
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-emerald-500 text-black text-[10px] font-mono font-bold flex items-center justify-center rounded-bl-md">
                  {scannedCount}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenNativeCamera();
                }}
                className="px-2.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-[10px] font-mono text-zinc-300 hover:text-white uppercase cursor-pointer"
                title="Use device native camera app"
              >
                Native Cam
              </button>
            )}
          </div>

          {/* Center: Tactile Shutter Button */}
          <button
            type="button"
            onClick={handleCapture}
            disabled={!isReady || isCapturing || !!cameraError}
            aria-label="Scan page"
            className="w-[70px] h-[70px] rounded-full border-[4px] border-white p-1 flex items-center justify-center cursor-pointer active:scale-95 transition-transform disabled:opacity-40"
          >
            <span className="w-full h-full rounded-full bg-white hover:bg-emerald-300 transition-colors block" />
          </button>

          {/* Right: Done CTA */}
          <div className="w-24 flex items-center justify-end">
            {scannedCount > 0 ? (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-mono text-xs font-bold uppercase flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>Done ({scannedCount})</span>
              </button>
            ) : (
              <span className="text-[10px] font-mono text-zinc-500 uppercase text-right">
                Multi-Page
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
