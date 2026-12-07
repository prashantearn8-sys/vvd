/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from "react";
import JSZip from "jszip";
import {
  Scissors,
  Sliders,
  Zap,
  RotateCcw,
  RefreshCw,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat,
  Volume2,
  VolumeX,
  Type,
  Stamp,
  Wrench,
  SplitSquareHorizontal,
  Rewind,
  X,
  Monitor,
} from "lucide-react";
import { saveFile, BulkOutputItem } from "../utils/db";
import { formatBytes } from "../utils/imageProcessor";
import { sanitizeFilename } from "../utils/sanitizer";
import { useFileDrop } from "../context/FileDropContext";
import { useToast } from "../context/ToastContext";
import ModuleIconBadge from "./ModuleIconBadge";
import { encodeAnimatedGif } from "./VideoConverterView";
import {
  waitForVideoReady,
  seekVideoSafely,
  createSafeMediaRecorder,
  extractFilmstripThumbnails,
} from "../utils/videoExportHelper";
import {
  addCutPoint,
  getKeptSegments,
} from "../utils/timelineClips";
import VideoStudioTimeline, { TimelineTool } from "./VideoStudioTimeline";

interface VideoEditorViewProps {
  onSuccess: () => void;
  initialFile?: File | null;
  initialPreset?: string;
}

type ExportFormat = "mp4" | "webm" | "gif";
type AspectPreset = "original" | "16:9" | "9:16" | "1:1" | "4:5" | "4:3";
type ResizePreset = "original" | "1080" | "720" | "480" | "360";
type TextPosition = "top" | "center" | "bottom";
type WatermarkCorner =
  | "bottom-right"
  | "bottom-left"
  | "top-right"
  | "top-left"
  | "center";
type TimelineMode = "trim_keep" | "cut_out_middle" | "split_clips";

function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.0";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${ms}`;
}

export default function VideoEditorView({
  onSuccess,
  initialFile,
  initialPreset,
}: VideoEditorViewProps) {
  const { registerDropHandler } = useFileDrop();
  const { showToast } = useToast();

  const [file, setFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string>("");
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loopPreview, setLoopPreview] = useState<boolean>(true);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({
    w: 1280,
    h: 720,
  });

  // Timeline Mode: Keep Trim Range | Cut Out Middle Segment | Split Video Into Clips
  const [timelineMode, setTimelineMode] = useState<TimelineMode>("trim_keep");
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(10);
  const [splitPartsCount, setSplitPartsCount] = useState<number>(2);

  // Premiere Pro Razor Scissors & Filmstrip Timeline State
  const [cutPoints, setCutPoints] = useState<number[]>([]);
  const [deletedClips, setDeletedClips] = useState<Record<string, boolean>>({});
  const [activeTimelineTool, setActiveTimelineTool] =
    useState<TimelineTool>("select");
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [isLoadingThumbs, setIsLoadingThumbs] = useState<boolean>(false);

  // Transform, Resize, Frame Rate, Speed & Reverse
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [reverseVideo, setReverseVideo] = useState<boolean>(false);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [flipH, setFlipH] = useState<boolean>(false);
  const [flipV, setFlipV] = useState<boolean>(false);
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>("original");
  const [cropZoomPct, setCropZoomPct] = useState<number>(100);
  const [resizePreset, setResizePreset] = useState<ResizePreset>("original");
  const [fps, setFps] = useState<number>(30);
  const [repairMode, setRepairMode] = useState<boolean>(false);

  // Audio Volume & Remove Audio
  const [muteAudio, setMuteAudio] = useState<boolean>(false);
  const [volumePct, setVolumePct] = useState<number>(100);

  // Color Grading
  const [brightness, setBrightness] = useState<number>(100);
  const [contrast, setContrast] = useState<number>(100);
  const [saturation, setSaturation] = useState<number>(100);
  const [sepia, setSepia] = useState<number>(0);
  const [blurPx, setBlurPx] = useState<number>(0);

  // Text Caption Overlay
  const [overlayText, setOverlayText] = useState<string>("");
  const [textPosition, setTextPosition] = useState<TextPosition>("bottom");
  const [textColor, setTextColor] = useState<string>("#ffffff");

  // Watermark Stamp (Text or Logo Image)
  const [watermarkText, setWatermarkText] = useState<string>("");
  const [watermarkLogoFile, setWatermarkLogoFile] = useState<File | null>(null);
  const [watermarkLogoImg, setWatermarkLogoImg] =
    useState<HTMLImageElement | null>(null);
  const [watermarkLogoPreviewUrl, setWatermarkLogoPreviewUrl] =
    useState<string>("");
  const [watermarkCorner, setWatermarkCorner] =
    useState<WatermarkCorner>("bottom-right");
  const [watermarkOpacity, setWatermarkOpacity] = useState<number>(80);

  // Export Format
  const [exportFormat, setExportFormat] = useState<ExportFormat>("mp4");

  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressText, setProgressText] = useState<string>(
    "RENDERING EDITED VIDEO..."
  );
  const [progress, setProgress] = useState<number>(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Apply preset defaults when navigated from a specific tool card on HomeView
  useEffect(() => {
    if (!initialPreset) return;
    if (initialPreset === "cut_video" || initialPreset === "cut_middle") {
      setTimelineMode("cut_out_middle");
      setActiveTimelineTool("razor");
    } else if (initialPreset === "split_video" || initialPreset === "split") {
      setTimelineMode("split_clips");
      setActiveTimelineTool("razor");
    } else if (initialPreset === "rotate_video" || initialPreset === "rotate") {
      setRotation(90);
    } else if (initialPreset === "flip_video" || initialPreset === "flip") {
      setFlipH(true);
    } else if (
      initialPreset === "crop_video" ||
      initialPreset === "crop" ||
      initialPreset === "aspect_ratio" ||
      initialPreset === "aspect"
    ) {
      setAspectPreset("9:16");
    } else if (initialPreset === "resize_video" || initialPreset === "resize") {
      setResizePreset("720");
    } else if (initialPreset === "frame_rate" || initialPreset === "fps") {
      setFps(60);
    } else if (initialPreset === "change_speed" || initialPreset === "speed") {
      setPlaybackSpeed(1.5);
    } else if (
      initialPreset === "reverse_video" ||
      initialPreset === "reverse"
    ) {
      setReverseVideo(true);
    } else if (
      initialPreset === "change_volume" ||
      initialPreset === "volume"
    ) {
      setVolumePct(200);
      setMuteAudio(false);
    } else if (initialPreset === "remove_audio" || initialPreset === "mute") {
      setMuteAudio(true);
    } else if (initialPreset === "add_text" || initialPreset === "text") {
      setOverlayText("SAMPLE CAPTION");
    } else if (
      initialPreset === "add_watermark" ||
      initialPreset === "watermark"
    ) {
      setWatermarkText("CONFIDENTIAL");
    } else if (initialPreset === "fix_video" || initialPreset === "fix") {
      setRepairMode(true);
    }
  }, [initialPreset]);

  // Decode watermark logo image when selected
  useEffect(() => {
    if (!watermarkLogoFile) {
      setWatermarkLogoImg(null);
      setWatermarkLogoPreviewUrl("");
      return;
    }
    const u = URL.createObjectURL(watermarkLogoFile);
    setWatermarkLogoPreviewUrl(u);
    const img = new Image();
    img.onload = () => setWatermarkLogoImg(img);
    img.src = u;
    return () => URL.revokeObjectURL(u);
  }, [watermarkLogoFile]);

  // Sync live audio & playback speed changes directly to the preview <video>
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = playbackSpeed;
    v.muted = muteAudio;
    v.volume = Math.max(0, Math.min(1, volumePct / 100));
  }, [playbackSpeed, muteAudio, volumePct]);

  // Extract timeline filmstrip thumbnails whenever a new video loads
  useEffect(() => {
    if (!videoUrl) {
      setThumbnails([]);
      setIsLoadingThumbs(false);
      return;
    }
    const signal = { cancelled: false };
    setIsLoadingThumbs(true);
    setThumbnails([]);
    extractFilmstripThumbnails(videoUrl, 12, 140, signal)
      .then((thumbs) => {
        if (!signal.cancelled) {
          setThumbnails(thumbs);
        }
      })
      .finally(() => {
        if (!signal.cancelled) {
          setIsLoadingThumbs(false);
        }
      });
    return () => {
      signal.cancelled = true;
    };
  }, [videoUrl]);

  const handleFileSelected = useCallback(
    (f: File) => {
      if (
        !f.type.startsWith("video/") &&
        !/\.(mp4|webm|mov|mkv|avi|m4v|ogv|3gp|flv|wmv)$/i.test(f.name)
      ) {
        showToast(
          "Please select a valid video file (MP4, WebM, MOV, MKV, AVI, OGV).",
          "error"
        );
        return;
      }
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      const url = URL.createObjectURL(f);
      setFile(f);
      setVideoUrl(url);
      setIsPlaying(false);
      setCurrentTime(0);
      setCutPoints([]);
      setDeletedClips({});
    },
    [videoUrl, showToast]
  );

  useEffect(() => {
    if (initialFile && !file) {
      handleFileSelected(initialFile);
    }
  }, [initialFile, file, handleFileSelected]);

  useEffect(() => {
    return registerDropHandler((droppedFiles) => {
      if (droppedFiles.length > 0) {
        handleFileSelected(droppedFiles[0]);
        return true;
      }
      return false;
    });
  }, [registerDropHandler, handleFileSelected]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
    setDuration(dur);
    if (
      (initialPreset === "cut_video" || initialPreset === "cut_middle") &&
      dur > 3
    ) {
      setTrimStart(Number((dur * 0.25).toFixed(1)));
      setTrimEnd(Number((dur * 0.75).toFixed(1)));
    } else if (
      (initialPreset === "split_video" || initialPreset === "split") &&
      dur > 1
    ) {
      setTrimStart(0);
      setTrimEnd(Number((dur * 0.5).toFixed(1)));
    } else {
      setTrimStart(0);
      setTrimEnd(Number(dur.toFixed(1)));
    }
    setVideoDims({ w: v.videoWidth || 1280, h: v.videoHeight || 720 });
  };

  // Premiere Pro Razor Cut Helpers
  const handleAddRazorCut = useCallback(
    (timeSec: number) => {
      const rangeStart = timelineMode === "trim_keep" ? trimStart : 0;
      const rangeEnd = timelineMode === "trim_keep" ? trimEnd : duration;
      const updated = addCutPoint(cutPoints, timeSec, rangeStart, rangeEnd);
      if (!updated) {
        showToast(
          "Place razor cuts inside the active timeline range (not right on an edge or existing cut).",
          "info"
        );
        return;
      }
      setCutPoints(updated);
      setDeletedClips({});
      showToast(
        `Added razor cut at ${formatTimecode(timeSec)} (${updated.length + 1} clips)`,
        "success"
      );
    },
    [cutPoints, timelineMode, trimStart, trimEnd, duration, showToast]
  );

  const handleRemoveRazorCut = useCallback((cutTime: number) => {
    setCutPoints((prev) => prev.filter((c) => Math.abs(c - cutTime) > 0.01));
    setDeletedClips({});
  }, []);

  const handleClearRazorCuts = useCallback(() => {
    setCutPoints([]);
    setDeletedClips({});
  }, []);

  const handleToggleDeleteClip = useCallback((clipKey: string) => {
    setDeletedClips((prev) => ({
      ...prev,
      [clipKey]: !prev[clipKey],
    }));
  }, []);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(duration || 0, timeSec));
      setCurrentTime(clamped);
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
    },
    [duration]
  );

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const t = v.currentTime;
    setCurrentTime(t);

    if (cutPoints.length > 0 && !v.paused) {
      const rangeStart = timelineMode === "trim_keep" ? trimStart : 0;
      const rangeEnd = timelineMode === "trim_keep" ? trimEnd : duration;
      const kept = getKeptSegments(rangeStart, rangeEnd, cutPoints, deletedClips);
      if (kept.length > 0) {
        const insideKept = kept.some(
          (seg) => t >= seg.start - 0.04 && t <= seg.end - 0.03
        );
        if (!insideKept) {
          const nextSeg = kept.find((seg) => seg.start > t - 0.02);
          if (nextSeg) {
            v.currentTime = nextSeg.start;
            return;
          }
          if (loopPreview) {
            v.currentTime = kept[0].start;
            v.play().catch(() => {});
          } else {
            v.pause();
            setIsPlaying(false);
          }
          return;
        }
      }
    } else if (timelineMode === "cut_out_middle" && !v.paused) {
      if (t >= trimStart && t < trimEnd - 0.05) {
        v.currentTime = trimEnd;
        return;
      }
    } else if (timelineMode === "trim_keep" && t >= trimEnd) {
      if (loopPreview) {
        v.currentTime = trimStart;
        v.play().catch(() => {});
      } else {
        v.pause();
        setIsPlaying(false);
      }
    }
  };

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (cutPoints.length > 0) {
        const rangeStart = timelineMode === "trim_keep" ? trimStart : 0;
        const rangeEnd = timelineMode === "trim_keep" ? trimEnd : duration;
        const kept = getKeptSegments(rangeStart, rangeEnd, cutPoints, deletedClips);
        if (kept.length > 0) {
          const insideKept = kept.some(
            (seg) => v.currentTime >= seg.start && v.currentTime < seg.end - 0.05
          );
          if (!insideKept) {
            v.currentTime = kept[0].start;
          }
        }
      } else if (
        timelineMode === "trim_keep" &&
        (v.currentTime < trimStart || v.currentTime >= trimEnd)
      ) {
        v.currentTime = trimStart;
      }
      v.playbackRate = playbackSpeed;
      v.muted = muteAudio;
      v.volume = Math.max(0, Math.min(1, volumePct / 100));
      v.play()
        .then(() => setIsPlaying(true))
        .catch(() => {
          v.muted = true;
          v.play()
            .then(() => setIsPlaying(true))
            .catch(() => setIsPlaying(false));
        });
    } else {
      v.pause();
      setIsPlaying(false);
    }
  }, [
    cutPoints,
    deletedClips,
    duration,
    muteAudio,
    playbackSpeed,
    timelineMode,
    trimEnd,
    trimStart,
    volumePct,
  ]);

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      const v = videoRef.current;
      if (!v) return;
      v.pause();
      setIsPlaying(false);
      const next = Math.max(
        0,
        Math.min(duration, v.currentTime + deltaFrames * (1 / fps))
      );
      v.currentTime = next;
      setCurrentTime(next);
    },
    [duration, fps]
  );

  // Premiere Pro keyboard shortcuts: [V] Select, [C] Razor Scissors, [Space] Play/Pause, [I/O] In/Out, Arrows ±1F
  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "v" || e.key === "V") {
        setActiveTimelineTool("select");
      } else if (e.key === "c" || e.key === "C") {
        setActiveTimelineTool("razor");
      } else if (e.key === "i" || e.key === "I") {
        if (timelineMode !== "split_clips") {
          const clamped = Math.max(0, Math.min(trimEnd - 0.1, currentTime));
          setTrimStart(Number(clamped.toFixed(2)));
        }
      } else if (e.key === "o" || e.key === "O") {
        const clamped = Math.min(duration, Math.max(trimStart + 0.1, currentTime));
        setTrimEnd(Number(clamped.toFixed(2)));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepFrame(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    file,
    togglePlay,
    stepFrame,
    timelineMode,
    trimStart,
    trimEnd,
    currentTime,
    duration,
  ]);

  const resetAllAdjustments = () => {
    setTimelineMode("trim_keep");
    setCutPoints([]);
    setDeletedClips({});
    setActiveTimelineTool("select");
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setAspectPreset("original");
    setCropZoomPct(100);
    setResizePreset("original");
    setFps(30);
    setBrightness(100);
    setContrast(100);
    setSaturation(100);
    setSepia(0);
    setBlurPx(0);
    setPlaybackSpeed(1);
    setReverseVideo(false);
    setMuteAudio(false);
    setVolumePct(100);
    setOverlayText("");
    setWatermarkText("");
    setWatermarkLogoFile(null);
    setTrimStart(0);
    setTrimEnd(Number(duration.toFixed(1)));
  };

  const cssFilterString = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%) sepia(${sepia}%) blur(${blurPx}px)`;

  const computeCropBox = (srcW: number, srcH: number, preset: AspectPreset) => {
    let sw = srcW;
    let sh = srcH;
    if (preset !== "original") {
      const ratioMap: Record<Exclude<AspectPreset, "original">, number> = {
        "16:9": 16 / 9,
        "9:16": 9 / 16,
        "1:1": 1,
        "4:5": 4 / 5,
        "4:3": 4 / 3,
      };
      const targetRatio = ratioMap[preset];
      const currentRatio = srcW / srcH;
      if (currentRatio > targetRatio) {
        sw = Math.round(srcH * targetRatio);
      } else {
        sh = Math.round(srcW / targetRatio);
      }
    }
    const zoomFactor = Math.max(1, cropZoomPct / 100);
    sw = Math.max(16, Math.round(sw / zoomFactor));
    sh = Math.max(16, Math.round(sh / zoomFactor));
    const sx = Math.round((srcW - sw) / 2);
    const sy = Math.round((srcH - sh) / 2);
    return { sx, sy, sw, sh };
  };

  const drawEditedFrame = (
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    outW: number,
    outH: number
  ) => {
    ctx.save();
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, outW, outH);
    ctx.filter = cssFilterString;

    const { sx, sy, sw, sh } = computeCropBox(
      video.videoWidth || 1280,
      video.videoHeight || 720,
      aspectPreset
    );

    ctx.translate(outW / 2, outH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);

    const drawW = rotation === 90 || rotation === 270 ? outH : outW;
    const drawH = rotation === 90 || rotation === 270 ? outW : outH;

    ctx.drawImage(video, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    // Draw Watermark (Text or Logo Image)
    if (watermarkLogoImg || watermarkText.trim()) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, Math.max(0.1, watermarkOpacity / 100));
      const pad = Math.round(Math.min(outW, outH) * 0.04);

      if (watermarkLogoImg) {
        const targetLogoW = Math.round(outW * 0.16);
        const ratio =
          (watermarkLogoImg.naturalHeight || 100) /
          Math.max(1, watermarkLogoImg.naturalWidth || 100);
        const targetLogoH = Math.round(targetLogoW * ratio);
        let lx = outW - targetLogoW - pad;
        let ly = outH - targetLogoH - pad;
        if (watermarkCorner === "bottom-left") {
          lx = pad;
          ly = outH - targetLogoH - pad;
        } else if (watermarkCorner === "top-right") {
          lx = outW - targetLogoW - pad;
          ly = pad;
        } else if (watermarkCorner === "top-left") {
          lx = pad;
          ly = pad;
        } else if (watermarkCorner === "center") {
          lx = (outW - targetLogoW) / 2;
          ly = (outH - targetLogoH) / 2;
        }
        ctx.drawImage(watermarkLogoImg, lx, ly, targetLogoW, targetLogoH);
      }

      if (watermarkText.trim()) {
        const wmFontSize = Math.max(14, Math.round(outH * 0.038));
        ctx.font = `bold ${wmFontSize}px monospace`;
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "rgba(0,0,0,0.75)";
        ctx.lineWidth = 3;
        let tx = outW - pad;
        let ty = outH - pad;
        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";

        if (watermarkCorner === "bottom-left") {
          tx = pad;
          ty = outH - pad;
          ctx.textAlign = "left";
        } else if (watermarkCorner === "top-right") {
          tx = outW - pad;
          ty = pad + wmFontSize;
          ctx.textAlign = "right";
        } else if (watermarkCorner === "top-left") {
          tx = pad;
          ty = pad + wmFontSize;
          ctx.textAlign = "left";
        } else if (watermarkCorner === "center") {
          tx = outW / 2;
          ty = outH / 2;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
        }
        ctx.strokeText(watermarkText.trim(), tx, ty);
        ctx.fillText(watermarkText.trim(), tx, ty);
      }
      ctx.restore();
    }

    // Draw Burn-In Caption Overlay
    if (overlayText.trim()) {
      ctx.save();
      const fontSize = Math.max(18, Math.round(outH * 0.055));
      ctx.font = `bold ${fontSize}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const yPos =
        textPosition === "top"
          ? fontSize * 1.4
          : textPosition === "center"
          ? outH / 2
          : outH - fontSize * 1.4;

      const metrics = ctx.measureText(overlayText.trim());
      const padX = 16;
      const padY = 10;
      ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
      ctx.fillRect(
        outW / 2 - metrics.width / 2 - padX,
        yPos - fontSize / 2 - padY,
        metrics.width + padX * 2,
        fontSize + padY * 2
      );
      ctx.fillStyle = textColor;
      ctx.fillText(overlayText.trim(), outW / 2, yPos);
      ctx.restore();
    }
  };

  const renderVideoSegmentList = async (
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    segments: { start: number; end: number }[],
    desiredContainer: "mp4" | "webm"
  ): Promise<{
    blob: Blob;
    firstPreview: string;
    ext: "mp4" | "webm";
    baseMime: "video/mp4" | "video/webm";
    fellBackFromMp4: boolean;
  }> => {
    const stream = canvas.captureStream(fps);
    let audioCtx: AudioContext | null = null;
    if (!muteAudio && !reverseVideo) {
      try {
        audioCtx = new AudioContext();
        await audioCtx.resume().catch(() => {});
        const source = audioCtx.createMediaElementSource(video);
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(Math.max(0, volumePct / 100), 0);
        const dest = audioCtx.createMediaStreamDestination();
        source.connect(gainNode);
        gainNode.connect(dest);
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      } catch {
        // Video might not have an audio track or MediaElementSource already attached
      }
    }

    const { recorder, baseMime, ext, fellBackFromMp4 } =
      createSafeMediaRecorder(stream, desiredContainer, 3_800_000);

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    const finished = new Promise<Blob>((resolve, reject) => {
      recorder.onerror = () =>
        reject(new Error("Video encoding error during MediaRecorder export."));
      recorder.onstop = () => {
        const out = new Blob(chunks, { type: baseMime });
        if (out.size === 0) {
          reject(
            new Error(
              "Encoded video was empty. Try switching Export Container Format to WebM or GIF."
            )
          );
          return;
        }
        resolve(out);
      };
    });

    let firstPreview = "";
    recorder.start(200);

    try {
      if (reverseVideo) {
        // Frame-by-frame reverse encoding across all kept segments in reverse order
        video.muted = true;
        const validSegs = segments.filter((s) => s.end - s.start > 0.05);
        const totalRawDur = validSegs.reduce(
          (acc, s) => acc + (s.end - s.start),
          0
        );
        const totalPlayDur = Math.max(0.2, totalRawDur / playbackSpeed);
        const stepFps = Math.min(24, fps);
        const totalFrames = Math.min(
          240,
          Math.max(6, Math.floor(totalPlayDur * stepFps))
        );

        const mapPosToTime = (pos: number): number => {
          let rem = pos;
          for (const s of validSegs) {
            const len = s.end - s.start;
            if (rem <= len) return s.start + rem;
            rem -= len;
          }
          const last = validSegs[validSegs.length - 1];
          return last ? last.end : 0;
        };

        for (let i = 0; i < totalFrames; i++) {
          const revPos =
            totalRawDur * (1 - i / Math.max(1, totalFrames - 1));
          const targetTime = Math.max(0, mapPosToTime(revPos));
          setProgressText(
            `REVERSING VIDEO FRAME ${i + 1} / ${totalFrames}...`
          );
          setProgress(Math.round(((i + 1) / totalFrames) * 92));

          await seekVideoSafely(video, targetTime, 1500);
          drawEditedFrame(ctx, video, outW, outH);
          if (!firstPreview) {
            firstPreview = canvas.toDataURL("image/jpeg", 0.85);
          }
          await new Promise((r) => setTimeout(r, Math.round(1000 / stepFps)));
        }
      } else {
        // Forward playback across 1 or more stitched segments
        for (let sIdx = 0; sIdx < segments.length; sIdx++) {
          const seg = segments[sIdx];
          if (seg.end - seg.start < 0.06) continue;

          video.muted = muteAudio;
          video.playbackRate = playbackSpeed;
          await seekVideoSafely(video, seg.start, 1800);

          drawEditedFrame(ctx, video, outW, outH);
          if (!firstPreview) {
            firstPreview = canvas.toDataURL("image/jpeg", 0.85);
          }

          await video.play().catch(() => {
            video.muted = true;
            return video.play();
          });

          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              video.removeEventListener("ended", finish);
              video.pause();
              resolve();
            };
            video.addEventListener("ended", finish);

            const renderLoop = () => {
              if (done) return;
              if (
                video.paused ||
                video.ended ||
                video.currentTime >= seg.end - 0.015
              ) {
                finish();
                return;
              }
              drawEditedFrame(ctx, video, outW, outH);
              const segPct =
                (video.currentTime - seg.start) /
                Math.max(0.1, seg.end - seg.start);
              const overallPct = Math.min(
                95,
                Math.round(((sIdx + segPct) / segments.length) * 90 + 5)
              );
              setProgress(overallPct);
              requestAnimationFrame(renderLoop);
            };
            requestAnimationFrame(renderLoop);
          });
        }
      }
    } finally {
      if (recorder.state === "recording") {
        try {
          recorder.requestData();
        } catch {
          // Ignore requestData errors
        }
      }
      if (recorder.state !== "inactive") {
        recorder.stop();
      }
      stream.getTracks().forEach((t) => t.stop());
    }

    const outBlob = await finished;
    if (audioCtx) await audioCtx.close().catch(() => {});
    return { blob: outBlob, firstPreview, ext, baseMime, fellBackFromMp4 };
  };

  const handleRenderVideo = async () => {
    if (!file) return;
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
      setIsPlaying(false);
    }

    setIsProcessing(true);
    setProgress(5);

    const tempUrl = URL.createObjectURL(file);

    try {
      const probeVideo = document.createElement("video");
      probeVideo.src = tempUrl;
      probeVideo.playsInline = true;
      probeVideo.preload = "auto";
      probeVideo.crossOrigin = "anonymous";

      await waitForVideoReady(probeVideo, 15000);

      const vidDur =
        Number.isFinite(probeVideo.duration) && probeVideo.duration > 0
          ? probeVideo.duration
          : duration || 10;
      const start = Math.max(0, trimStart);
      const end = Math.min(vidDur, Math.max(start + 0.2, trimEnd));

      const { sw, sh } = computeCropBox(
        probeVideo.videoWidth || 1280,
        probeVideo.videoHeight || 720,
        aspectPreset
      );
      const rotated = rotation === 90 || rotation === 270;
      const rawW = rotated ? sh : sw;
      const rawH = rotated ? sw : sh;

      const maxDim =
        exportFormat === "gif"
          ? 480
          : resizePreset === "360"
          ? 640
          : resizePreset === "480"
          ? 854
          : resizePreset === "720"
          ? 1280
          : resizePreset === "1080"
          ? 1920
          : 1280;
      const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
      const outW = Math.max(2, Math.round((rawW * scale) / 2) * 2);
      const outH = Math.max(2, Math.round((rawH * scale) / 2) * 2);

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Canvas context unavailable.");

      const baseName = sanitizeFilename(
        file.name.replace(/\.[^/.]+$/, "") || "video"
      );

      // Compute active kept segments (honoring Premiere Pro razor cuts + deletions)
      const rangeStart = timelineMode === "trim_keep" ? start : 0;
      const rangeEnd = timelineMode === "trim_keep" ? end : vidDur;
      const hasRazorCuts = cutPoints.length > 0;
      const razorKeptSegments = hasRazorCuts
        ? getKeptSegments(rangeStart, rangeEnd, cutPoints, deletedClips)
        : [];

      if (hasRazorCuts && razorKeptSegments.length === 0) {
        throw new Error(
          "All timeline clips are marked as cut out. Restore at least one clip before exporting."
        );
      }

      const desiredContainer: "mp4" | "webm" =
        exportFormat === "mp4" ? "mp4" : "webm";

      if (timelineMode === "split_clips") {
        // Split video into multiple independent clips -> export with Direct No-ZIP + ZIP
        const zip = new JSZip();
        const bulkItems: BulkOutputItem[] = [];
        const previews: string[] = [];

        const clipRanges: { start: number; end: number }[] = [];
        if (hasRazorCuts) {
          clipRanges.push(...razorKeptSegments);
        } else if (splitPartsCount === 2 && end > 0.2 && end < vidDur - 0.2) {
          clipRanges.push({ start: 0, end });
          clipRanges.push({ start: end, end: vidDur });
        } else {
          const partDur = vidDur / splitPartsCount;
          for (let p = 0; p < splitPartsCount; p++) {
            clipRanges.push({
              start: p * partDur,
              end: Math.min(vidDur, (p + 1) * partDur),
            });
          }
        }

        let fellBackNotice = false;
        for (let i = 0; i < clipRanges.length; i++) {
          setProgressText(
            `SPLITTING VIDEO PART ${i + 1} OF ${clipRanges.length}...`
          );
          const partVideo = document.createElement("video");
          partVideo.src = tempUrl;
          partVideo.playsInline = true;
          partVideo.preload = "auto";
          partVideo.crossOrigin = "anonymous";
          await waitForVideoReady(partVideo, 15000);

          const { blob, firstPreview, ext, baseMime, fellBackFromMp4 } =
            await renderVideoSegmentList(
              partVideo,
              canvas,
              ctx,
              outW,
              outH,
              [clipRanges[i]],
              desiredContainer
            );
          if (fellBackFromMp4) fellBackNotice = true;
          if (firstPreview) previews.push(firstPreview);
          const partName = `${baseName}_part_${i + 1}.${ext}`;
          zip.file(partName, blob);
          bulkItems.push({
            blob,
            filename: partName,
            size: blob.size,
            format: baseMime,
            originalName: `${file.name} (Part ${i + 1})`,
            originalSize: Math.round(file.size / clipRanges.length),
          });
        }

        const zipBlob = await zip.generateAsync({ type: "blob" });
        await saveFile("video_editor", {
          blob: zipBlob,
          filename: `${baseName}_split_${bulkItems.length}_parts.zip`,
          size: zipBlob.size,
          format: "application/zip",
          originalName: file.name,
          originalSize: file.size,
          previewPages: previews,
          statusNote: `Split into ${bulkItems.length} Video Clips • Direct No-ZIP & ZIP Ready${
            fellBackNotice ? " (WebM container)" : ""
          }`,
          bulkItems,
        });
      } else if (exportFormat === "gif") {
        const gifSegments = hasRazorCuts
          ? razorKeptSegments
          : timelineMode === "cut_out_middle"
          ? [
              { start: 0, end: start },
              { start: end, end: vidDur },
            ].filter((s) => s.end - s.start > 0.1)
          : [{ start, end }];
        const activeSegs =
          gifSegments.length > 0 ? gifSegments : [{ start: 0, end: vidDur }];
        const totalRawDur = activeSegs.reduce(
          (acc, s) => acc + (s.end - s.start),
          0
        );
        const gifFps = 12;
        const clipDuration = totalRawDur / playbackSpeed;
        const totalFrames = Math.min(
          90,
          Math.max(4, Math.floor(clipDuration * gifFps))
        );
        const frames: ImageData[] = [];
        let firstPreview = "";

        const mapPosToTime = (pos: number): number => {
          let rem = pos;
          for (const s of activeSegs) {
            const len = s.end - s.start;
            if (rem <= len) return s.start + rem;
            rem -= len;
          }
          return activeSegs[activeSegs.length - 1].end;
        };

        for (let i = 0; i < totalFrames; i++) {
          const ratio = i / Math.max(1, totalFrames - 1);
          const pos = reverseVideo
            ? totalRawDur * (1 - ratio)
            : totalRawDur * ratio;
          const targetTime = Math.max(0, mapPosToTime(pos));
          setProgressText(`ENCODING GIF FRAME ${i + 1}/${totalFrames}...`);
          setProgress(Math.round(((i + 1) / totalFrames) * 85));

          await seekVideoSafely(probeVideo, targetTime, 1500);
          drawEditedFrame(ctx, probeVideo, outW, outH);
          if (i === 0) {
            firstPreview = canvas.toDataURL("image/jpeg", 0.85);
          }
          frames.push(ctx.getImageData(0, 0, outW, outH));
        }

        const gifBlob = encodeAnimatedGif(
          frames,
          outW,
          outH,
          Math.round(1000 / gifFps)
        );
        await saveFile("video_editor", {
          blob: gifBlob,
          filename: `${baseName}_edited.gif`,
          size: gifBlob.size,
          format: "image/gif",
          originalName: file.name,
          originalSize: file.size,
          previewPages: firstPreview ? [firstPreview] : undefined,
          statusNote: `Edited Animated GIF (${outW}×${outH} • ${playbackSpeed}x)`,
        });
      } else {
        setProgressText(
          repairMode
            ? "REPAIRING & REMUXING VIDEO STREAM..."
            : hasRazorCuts
            ? `STITCHING ${razorKeptSegments.length} KEPT TIMELINE CLIPS...`
            : timelineMode === "cut_out_middle"
            ? "CUTTING OUT SEGMENT & STITCHING VIDEO..."
            : "RENDERING EDITED VIDEO STREAM..."
        );

        const segments = hasRazorCuts
          ? razorKeptSegments
          : timelineMode === "cut_out_middle"
          ? [
              { start: 0, end: start },
              { start: end, end: vidDur },
            ].filter((s) => s.end - s.start > 0.1)
          : [{ start, end }];

        const {
          blob: outBlob,
          firstPreview,
          ext,
          baseMime,
          fellBackFromMp4,
        } = await renderVideoSegmentList(
          probeVideo,
          canvas,
          ctx,
          outW,
          outH,
          segments.length > 0 ? segments : [{ start: 0, end: vidDur }],
          desiredContainer
        );

        await saveFile("video_editor", {
          blob: outBlob,
          filename: `${baseName}_${repairMode ? "repaired" : "edited"}.${ext}`,
          size: outBlob.size,
          format: baseMime,
          originalName: file.name,
          originalSize: file.size,
          previewPages: firstPreview ? [firstPreview] : undefined,
          statusNote: `${
            repairMode ? "Repaired" : "Edited"
          } ${ext.toUpperCase()} (${outW}×${outH} • ${fps} FPS • ${playbackSpeed}x${
            reverseVideo ? " • Reversed" : ""
          }${hasRazorCuts ? ` • ${segments.length} Stitched Clips` : ""})${
            fellBackFromMp4
              ? " • Saved as WebM (browser MP4 encoder unavailable)"
              : ""
          }`,
        });
      }

      showToast("Video exported successfully!", "success");
      onSuccess();
    } catch (err: any) {
      showToast(err?.message || "Failed to render edited video.", "error");
    } finally {
      setIsProcessing(false);
      URL.revokeObjectURL(tempUrl);
    }
  };

  return (
    <>
      {!initialPreset && (
        <section
          className="md:hidden py-10 px-4 animate-fade-in"
          aria-label="Desktop and Tablet Only Notice"
        >
          <div className="max-w-md mx-auto bg-zinc-950 border border-zinc-800 rounded-2xl p-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto text-emerald-400">
              <Monitor className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold uppercase tracking-tight text-white font-sans">
                Desktop &amp; Tablet Only
              </h1>
              <p className="text-xs font-mono text-zinc-400 leading-relaxed">
                Video Editor Studio requires a tablet or desktop screen (768px+) for timeline and preview controls. Please open this tool on a tablet or computer.
              </p>
            </div>
          </div>
        </section>
      )}
      <section
        className={`${!initialPreset ? "hidden md:block " : ""}space-y-6 animate-fade-in`}
        id="video-editor-view"
        aria-labelledby="video-editor-heading"
      >
      {/* Header */}
      <div className="border-b-2 border-zinc-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1
            id="video-editor-heading"
            className="text-xl font-bold uppercase tracking-tight text-white font-sans"
          >
            EDIT VIDEO IN YOUR BROWSER // VIDEO_STUDIO.PRG
          </h1>
          <p className="text-xs text-zinc-400 font-mono">
            Cut out part of a video, split clips, crop &amp; change aspect ratio, rotate/flip, resize, change FPS &amp; speed, reverse video, boost volume or remove audio, add text/watermark, and fix unplayable videos on your own computer.
          </p>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.webm,.mov,.mkv,.avi,.m4v,.ogv,.3gp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileSelected(f);
          e.target.value = "";
        }}
      />

      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) setWatermarkLogoFile(f);
          e.target.value = "";
        }}
      />

      {!file ? (
        <div
          id="video-editor-drag-drop"
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const f = e.dataTransfer.files?.[0];
            if (f) handleFileSelected(f);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className="border-2 border-dashed border-zinc-700 hover:border-white hover:bg-zinc-950 rounded-xl p-6 sm:p-12 text-center cursor-pointer transition-all"
        >
          <div className="mx-auto mb-4 flex items-center justify-center">
            <ModuleIconBadge view="video_editor" size="lg" />
          </div>
          <h3 className="font-sans font-bold text-base uppercase mb-1 text-white">
            DRAG AND DROP OR BROWSE VIDEO FILE TO EDIT IN YOUR BROWSER
          </h3>
          <p className="text-[11px] text-zinc-400 font-mono max-w-lg mx-auto mb-4 uppercase">
            Cut, Split, Crop, Rotate, Flip, Resize, Change Frame Rate &amp; Speed, Reverse, Boost Volume, Remove Audio, Add Text &amp; Watermark, or Fix Corrupted Videos locally.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="px-4 py-2 bg-white text-black font-mono font-bold text-xs uppercase hover:bg-zinc-200 transition-all shadow-[2px_2px_0px_0px_#ffffff] cursor-pointer rounded"
          >
            SELECT_VIDEO_FILE
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Full-Width Premiere Pro Multi-Track Video Timeline */}
          <VideoStudioTimeline
            duration={duration}
            currentTime={currentTime}
            trimStart={trimStart}
            trimEnd={trimEnd}
            timelineMode={timelineMode}
            splitPartsCount={splitPartsCount}
            cutPoints={cutPoints}
            deletedClips={deletedClips}
            activeTool={activeTimelineTool}
            thumbnails={thumbnails}
            isLoadingThumbs={isLoadingThumbs}
            muteAudio={muteAudio}
            volumePct={volumePct}
            overlayText={overlayText}
            watermarkLabel={
              watermarkText.trim() ||
              (watermarkLogoFile ? watermarkLogoFile.name : "")
            }
            playbackSpeed={playbackSpeed}
            reverseVideo={reverseVideo}
            onSelectTool={setActiveTimelineTool}
            onAddCut={handleAddRazorCut}
            onRemoveCut={handleRemoveRazorCut}
            onClearCuts={handleClearRazorCuts}
            onToggleDeleteClip={handleToggleDeleteClip}
            onSeek={handleSeek}
            onChangeTrimStart={(t) => setTrimStart(t)}
            onChangeTrimEnd={(t) => setTrimEnd(t)}
            onToggleMute={() => setMuteAudio((m) => !m)}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Live Studio Video Monitor & Timeline Operations */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                <div className="min-w-0">
                  <p className="text-xs font-mono font-bold text-white truncate">
                    {file.name}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-400 tabular-nums">
                    {formatBytes(file.size)} • {videoDims.w}×{videoDims.h}px •{" "}
                    <span className="text-rose-400 font-bold">
                      {formatTimecode(currentTime)} / {formatTimecode(duration)}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetAllAdjustments}
                    className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 rounded-lg font-mono text-xs font-bold uppercase flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>RESET</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (videoUrl) URL.revokeObjectURL(videoUrl);
                      setFile(null);
                      setVideoUrl("");
                      setCutPoints([]);
                      setDeletedClips({});
                    }}
                    className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 rounded-lg font-mono text-xs font-bold uppercase flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>CHANGE</span>
                  </button>
                </div>
              </div>

              {/* Real-time CSS Filter & Transform Video Monitor */}
              <div className="relative bg-black rounded-lg border border-zinc-800 overflow-hidden flex items-center justify-center min-h-[260px] max-h-[360px]">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  playsInline
                  preload="auto"
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleTimeUpdate}
                  onEnded={() => setIsPlaying(false)}
                  onError={() =>
                    showToast(
                      "This video codec cannot be played directly in your browser. Try converting it to MP4 (H.264) or WebM.",
                      "error"
                    )
                  }
                  style={{
                    filter: cssFilterString,
                    transform: `rotate(${rotation}deg) scale(${
                      cropZoomPct / 100
                    }) scaleX(${flipH ? -1 : 1}) scaleY(${flipV ? -1 : 1})`,
                  }}
                  className="max-w-full max-h-[340px] w-auto h-auto transition-transform duration-150"
                />
                {overlayText.trim() && (
                  <div
                    className={`pointer-events-none absolute left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded bg-black/75 font-mono font-bold text-xs sm:text-sm tracking-wide shadow ${
                      textPosition === "top"
                        ? "top-4"
                        : textPosition === "center"
                        ? "top-1/2 -translate-y-1/2"
                        : "bottom-4"
                    }`}
                    style={{ color: textColor }}
                  >
                    {overlayText}
                  </div>
                )}
                {watermarkLogoPreviewUrl && (
                  <img
                    src={watermarkLogoPreviewUrl}
                    alt="Watermark Logo Preview"
                    style={{ opacity: watermarkOpacity / 100 }}
                    className={`pointer-events-none absolute max-w-[84px] max-h-[56px] object-contain ${
                      watermarkCorner === "bottom-right"
                        ? "bottom-2 right-2"
                        : watermarkCorner === "bottom-left"
                        ? "bottom-2 left-2"
                        : watermarkCorner === "top-right"
                        ? "top-2 right-2"
                        : watermarkCorner === "top-left"
                        ? "top-2 left-2"
                        : "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                    }`}
                  />
                )}
                {watermarkText.trim() && (
                  <div
                    style={{ opacity: watermarkOpacity / 100 }}
                    className={`pointer-events-none absolute px-2 py-0.5 font-mono font-bold text-xs text-white drop-shadow ${
                      watermarkCorner === "bottom-right"
                        ? "bottom-2 right-2"
                        : watermarkCorner === "bottom-left"
                        ? "bottom-2 left-2"
                        : watermarkCorner === "top-right"
                        ? "top-2 right-2"
                        : watermarkCorner === "top-left"
                        ? "top-2 left-2"
                        : "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                    }`}
                  >
                    {watermarkText}
                  </div>
                )}
              </div>

              {/* Scrubber & Transport Controls */}
              <div className="space-y-3">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, duration)}
                  step={0.03}
                  value={currentTime}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    handleSeek(t);
                  }}
                  className="w-full accent-rose-400 cursor-pointer"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="px-3 py-1.5 bg-white text-black hover:bg-zinc-200 rounded-lg font-mono text-xs font-bold uppercase flex items-center gap-1.5 cursor-pointer"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5 fill-current" />
                          <span>PAUSE</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>PLAY PREVIEW</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => stepFrame(-1)}
                      className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 rounded-lg font-mono text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                      <span>-1F</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => stepFrame(1)}
                      className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 rounded-lg font-mono text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
                    >
                      <span>+1F</span>
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLoopPreview((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-lg border font-mono text-xs flex items-center gap-1 cursor-pointer ${
                        loopPreview
                          ? "border-rose-500/50 bg-rose-500/10 text-rose-300"
                          : "border-zinc-800 bg-zinc-900 text-zinc-500"
                      }`}
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      <span>LOOP</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setMuteAudio((m) => !m)}
                    className={`px-2.5 py-1.5 border rounded-lg font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      muteAudio
                        ? "bg-red-950/50 border-red-500/60 text-red-300"
                        : "bg-zinc-900 border-zinc-700 text-zinc-200"
                    }`}
                  >
                    {muteAudio ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5 text-red-400" />
                        <span>AUDIO REMOVED (MUTED)</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>AUDIO TRACK ACTIVE</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Timeline Mode: Trim Keep vs Cut Out Middle vs Split Video */}
              <div className="pt-3 border-t border-zinc-800 space-y-3">
                <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block">
                  TIMELINE CUT &amp; SPLIT MODE
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setTimelineMode("trim_keep")}
                    className={`p-2.5 rounded-lg border font-mono text-xs font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer ${
                      timelineMode === "trim_keep"
                        ? "bg-white text-black border-white"
                        : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                    }`}
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>TRIM (KEEP RANGE)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimelineMode("cut_out_middle")}
                    className={`p-2.5 rounded-lg border font-mono text-xs font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer ${
                      timelineMode === "cut_out_middle"
                        ? "bg-white text-black border-white"
                        : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                    }`}
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>CUT OUT PART</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimelineMode("split_clips")}
                    className={`p-2.5 rounded-lg border font-mono text-xs font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer ${
                      timelineMode === "split_clips"
                        ? "bg-white text-black border-white"
                        : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                    }`}
                  >
                    <SplitSquareHorizontal className="w-3.5 h-3.5" />
                    <span>SPLIT VIDEO</span>
                  </button>
                </div>

                {timelineMode === "split_clips" ? (
                  <div className="bg-black border border-zinc-800 rounded-lg p-3 space-y-3">
                    <div className="flex items-center justify-between text-xs font-mono text-zinc-300">
                      <span className="font-bold uppercase">
                        NUMBER OF SPLIT PARTS:
                      </span>
                      <div className="flex gap-1.5">
                        {[2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => setSplitPartsCount(n)}
                            className={`px-3 py-1 rounded border text-xs font-mono font-bold cursor-pointer ${
                              splitPartsCount === n
                                ? "bg-white text-black border-white"
                                : "bg-zinc-900 text-zinc-300 border-zinc-700"
                            }`}
                          >
                            {n} PARTS
                          </button>
                        ))}
                      </div>
                    </div>
                    {splitPartsCount === 2 && (
                      <div>
                        <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                          <span>SPLIT TIMESTAMP (PART 1 / PART 2)</span>
                          <span className="text-rose-400 font-bold">
                            {formatTimecode(trimEnd)}
                          </span>
                        </label>
                        <input
                          type="range"
                          min={0.2}
                          max={Math.max(0.4, Number(duration.toFixed(1)) - 0.2)}
                          step={0.1}
                          value={trimEnd}
                          onChange={(e) => setTrimEnd(Number(e.target.value))}
                          className="w-full accent-rose-400 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                        <span className="flex items-center gap-1 font-bold uppercase">
                          <Scissors className="w-3.5 h-3.5 text-rose-400" />
                          {timelineMode === "cut_out_middle"
                            ? "CUT OUT START"
                            : "START TIME"}
                        </span>
                        <span>{formatTimecode(trimStart)}</span>
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, trimEnd - 0.2)}
                        step={0.1}
                        value={trimStart}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setTrimStart(val);
                          if (videoRef.current) videoRef.current.currentTime = val;
                        }}
                        className="w-full accent-rose-400 cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                        <span className="flex items-center gap-1 font-bold uppercase">
                          <Scissors className="w-3.5 h-3.5 text-rose-400" />
                          {timelineMode === "cut_out_middle"
                            ? "CUT OUT END"
                            : "END TIME"}
                        </span>
                        <span>{formatTimecode(trimEnd)}</span>
                      </label>
                      <input
                        type="range"
                        min={Math.min(duration, trimStart + 0.2)}
                        max={Number(duration.toFixed(1))}
                        step={0.1}
                        value={trimEnd}
                        onChange={(e) => setTrimEnd(Number(e.target.value))}
                        className="w-full accent-rose-400 cursor-pointer"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Rotate, Flip, Aspect Ratio & Crop Zoom */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-zinc-800">
                <div>
                  <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                    ROTATE &amp; FLIP VIDEO
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {([0, 90, 180, 270] as const).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => setRotation(deg)}
                        className={`px-2.5 py-1.5 rounded border text-xs font-mono font-bold cursor-pointer ${
                          rotation === deg
                            ? "bg-white text-black border-white"
                            : "bg-black text-zinc-300 border-zinc-800"
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setFlipH((v) => !v)}
                      className={`px-2.5 py-1.5 rounded border text-xs font-mono font-bold cursor-pointer ${
                        flipH
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800"
                      }`}
                    >
                      FLIP H
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlipV((v) => !v)}
                      className={`px-2.5 py-1.5 rounded border text-xs font-mono font-bold cursor-pointer ${
                        flipV
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800"
                      }`}
                    >
                      FLIP V
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                    CHANGE ASPECT RATIO &amp; CROP
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {(
                      [
                        "original",
                        "16:9",
                        "9:16",
                        "1:1",
                        "4:5",
                        "4:3",
                      ] as AspectPreset[]
                    ).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setAspectPreset(p)}
                        className={`px-2 py-1 rounded border text-[11px] font-mono font-bold uppercase cursor-pointer ${
                          aspectPreset === p
                            ? "bg-white text-black border-white"
                            : "bg-black text-zinc-300 border-zinc-800"
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                    <span>CROP ZOOM:</span>
                    <input
                      type="range"
                      min={100}
                      max={200}
                      step={5}
                      value={cropZoomPct}
                      onChange={(e) => setCropZoomPct(Number(e.target.value))}
                      className="flex-1 accent-rose-400 cursor-pointer"
                    />
                    <span className="text-white font-bold tabular-nums">
                      {cropZoomPct}%
                    </span>
                  </div>
                </div>
              </div>

              {/* Resize Video & Change Frame Rate */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-zinc-800">
                <div>
                  <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                    RESIZE VIDEO RESOLUTION
                  </label>
                  <select
                    value={resizePreset}
                    onChange={(e) =>
                      setResizePreset(e.target.value as ResizePreset)
                    }
                    className="w-full p-2 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                  >
                    <option value="original">Original Resolution</option>
                    <option value="1080">1080p Full HD (Max 1920px)</option>
                    <option value="720">720p HD (Max 1280px)</option>
                    <option value="480">480p SD (Max 854px)</option>
                    <option value="360">360p Compact (Max 640px)</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                    CHANGE FRAME RATE (FPS)
                  </label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[12, 15, 24, 30, 60].map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFps(f)}
                        className={`py-1.5 rounded border text-xs font-mono font-bold cursor-pointer tabular-nums ${
                          fps === f
                            ? "bg-white text-black border-white"
                            : "bg-black text-zinc-300 border-zinc-800"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Speed, Reverse, Volume, Text, Watermark, Repair & Export */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-zinc-800 pb-3">
                <Sliders className="w-4 h-4 text-rose-400" />
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                  SPEED, REVERSE, AUDIO, WATERMARK &amp; COLOR
                </h2>
              </div>

              {/* Speed & Reverse Video */}
              <div className="space-y-2.5">
                <div className="flex justify-between text-xs font-mono text-zinc-300">
                  <span className="font-bold uppercase">CHANGE VIDEO SPEED</span>
                  <span className="text-white font-bold tabular-nums">
                    {playbackSpeed}x
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {[0.25, 0.5, 0.75, 1, 1.5, 2, 4].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => {
                        setPlaybackSpeed(spd);
                        if (videoRef.current)
                          videoRef.current.playbackRate = spd;
                      }}
                      className={`py-1.5 rounded border text-[11px] font-mono font-bold cursor-pointer tabular-nums ${
                        playbackSpeed === spd
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800"
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setReverseVideo((r) => !r)}
                    className={`p-2.5 rounded-lg border font-mono text-xs font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer ${
                      reverseVideo
                        ? "bg-white text-black border-white"
                        : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                    }`}
                  >
                    <Rewind className="w-3.5 h-3.5" />
                    <span>{reverseVideo ? "REVERSE VIDEO: ON" : "REVERSE VIDEO"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRepairMode((r) => !r)}
                    className={`p-2.5 rounded-lg border font-mono text-xs font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer ${
                      repairMode
                        ? "bg-emerald-400 text-black border-emerald-400"
                        : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>{repairMode ? "FIX / REMUX: ON" : "FIX BROKEN VIDEO"}</span>
                  </button>
                </div>
              </div>

              {/* Change Volume & Remove Audio */}
              <div className="pt-2 border-t border-zinc-800 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono text-zinc-300 tabular-nums">
                  <span className="font-bold uppercase flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-rose-400" />
                    CHANGE VOLUME / REMOVE AUDIO
                  </span>
                  <span className="text-white font-bold">
                    {muteAudio ? "MUTED (0%)" : `${volumePct}%`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0}
                    max={400}
                    step={10}
                    disabled={muteAudio}
                    value={muteAudio ? 0 : volumePct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setVolumePct(v);
                      if (v === 0) setMuteAudio(true);
                    }}
                    className="flex-1 accent-rose-400 cursor-pointer disabled:opacity-40"
                  />
                  <button
                    type="button"
                    onClick={() => setMuteAudio((m) => !m)}
                    className={`px-2.5 py-1 rounded border text-[11px] font-mono font-bold uppercase cursor-pointer ${
                      muteAudio
                        ? "bg-red-500 text-white border-red-400"
                        : "bg-black text-zinc-300 border-zinc-800 hover:border-white"
                    }`}
                  >
                    {muteAudio ? "UNMUTE" : "REMOVE AUDIO"}
                  </button>
                </div>
              </div>

              {/* Add Text Caption Overlay */}
              <div className="pt-2 border-t border-zinc-800 space-y-2">
                <label className="flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase text-zinc-400">
                  <Type className="w-3.5 h-3.5 text-rose-400" />
                  <span>ADD TEXT CAPTION OVERLAY</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Enter text to burn onto video..."
                    value={overlayText}
                    onChange={(e) => setOverlayText(e.target.value)}
                    className="flex-1 p-2 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                  />
                  <select
                    value={textPosition}
                    onChange={(e) =>
                      setTextPosition(e.target.value as TextPosition)
                    }
                    className="p-2 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                  >
                    <option value="bottom">Bottom</option>
                    <option value="center">Center</option>
                    <option value="top">Top</option>
                  </select>
                  <input
                    type="color"
                    value={textColor}
                    onChange={(e) => setTextColor(e.target.value)}
                    className="w-8 h-8 rounded border border-zinc-700 bg-black cursor-pointer"
                  />
                </div>
              </div>

              {/* Add Watermark (Text or Logo Image) */}
              <div className="pt-2 border-t border-zinc-800 space-y-2">
                <label className="flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase text-zinc-400">
                  <Stamp className="w-3.5 h-3.5 text-rose-400" />
                  <span>ADD WATERMARK (TEXT OR LOGO IMAGE)</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Watermark text..."
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    className="p-2 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                  />
                  <select
                    value={watermarkCorner}
                    onChange={(e) =>
                      setWatermarkCorner(e.target.value as WatermarkCorner)
                    }
                    className="p-2 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                  >
                    <option value="bottom-right">Bottom-Right Corner</option>
                    <option value="bottom-left">Bottom-Left Corner</option>
                    <option value="top-right">Top-Right Corner</option>
                    <option value="top-left">Top-Left Corner</option>
                    <option value="center">Center Stamp</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2">
                  {watermarkLogoFile ? (
                    <div className="flex items-center justify-between flex-1 px-2.5 py-1.5 bg-black border border-rose-500/50 rounded text-xs font-mono text-rose-300">
                      <span className="truncate max-w-[160px]">
                        Logo: {watermarkLogoFile.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => setWatermarkLogoFile(null)}
                        className="text-zinc-400 hover:text-red-400 ml-2 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="flex-1 py-1.5 px-2.5 bg-black hover:bg-zinc-900 border border-dashed border-zinc-700 rounded text-[11px] font-mono text-zinc-300 cursor-pointer"
                    >
                      + UPLOAD LOGO PNG/JPG
                    </button>
                  )}
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
                    <span>OPACITY:</span>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={watermarkOpacity}
                      onChange={(e) =>
                        setWatermarkOpacity(Number(e.target.value))
                      }
                      className="w-20 accent-rose-400 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Color Grading */}
              <div className="pt-2 border-t border-zinc-800 grid grid-cols-3 gap-2">
                <div>
                  <div className="flex justify-between text-[10px] font-mono text-zinc-400 mb-0.5 tabular-nums">
                    <span>BRIGHT</span>
                    <span className="text-white">{brightness}%</span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={180}
                    value={brightness}
                    onChange={(e) => setBrightness(Number(e.target.value))}
                    className="w-full accent-rose-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px] font-mono text-zinc-400 mb-0.5 tabular-nums">
                    <span>CONTRAST</span>
                    <span className="text-white">{contrast}%</span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={180}
                    value={contrast}
                    onChange={(e) => setContrast(Number(e.target.value))}
                    className="w-full accent-rose-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px] font-mono text-zinc-400 mb-0.5 tabular-nums">
                    <span>SATURATE</span>
                    <span className="text-white">{saturation}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={220}
                    value={saturation}
                    onChange={(e) => setSaturation(Number(e.target.value))}
                    className="w-full accent-rose-400 cursor-pointer"
                  />
                </div>
              </div>

              {/* Export Format */}
              <div className="pt-2 border-t border-zinc-800">
                <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                  EXPORT CONTAINER FORMAT
                </label>
                <select
                  value={exportFormat}
                  onChange={(e) =>
                    setExportFormat(e.target.value as ExportFormat)
                  }
                  className="w-full p-2.5 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                >
                  <option value="mp4">MP4 Video (.MP4)</option>
                  <option value="webm">WebM Video (.WEBM)</option>
                  <option value="gif">Animated GIF (.GIF)</option>
                </select>
              </div>

              {isProcessing && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between text-[11px] font-mono text-zinc-300 tabular-nums">
                    <span>{progressText}</span>
                    <span>{progress}%</span>
                  </div>
                  <div className="w-full h-2.5 bg-black border border-zinc-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-rose-400 transition-all duration-150"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={isProcessing}
                onClick={handleRenderVideo}
                className="w-full py-3.5 px-4 bg-white text-black hover:bg-zinc-200 border-2 border-white rounded-lg font-mono text-xs sm:text-sm font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[3px_3px_0_0_#ffffff] disabled:opacity-50"
              >
                <Zap className="w-4 h-4" />
                <span>
                  {isProcessing
                    ? `RENDERING (${progress}%)...`
                    : timelineMode === "split_clips"
                    ? `SPLIT VIDEO INTO ${
                        cutPoints.length > 0
                          ? getKeptSegments(0, duration, cutPoints, deletedClips)
                              .length
                          : splitPartsCount
                      } CLIPS`
                    : cutPoints.length > 0
                    ? `EXPORT ${
                        getKeptSegments(
                          timelineMode === "trim_keep" ? trimStart : 0,
                          timelineMode === "trim_keep" ? trimEnd : duration,
                          cutPoints,
                          deletedClips
                        ).length
                      } STITCHED CLIPS`
                    : timelineMode === "cut_out_middle"
                    ? "CUT OUT PART & EXPORT VIDEO"
                    : repairMode
                    ? "FIX & REMUX VIDEO NOW"
                    : "EXPORT EDITED VIDEO"}
                </span>
              </button>
            </div>
          </div>
          </div>
        </div>
      )}
      </section>
    </>
  );
}
