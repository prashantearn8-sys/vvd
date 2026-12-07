/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  Scissors,
  Sliders,
  Zap,
  RotateCcw,
  Volume2,
  Play,
  Square,
  RefreshCw,
  Music,
  MousePointer2,
  Trash2,
  X,
} from "lucide-react";
import { saveFile } from "../utils/db";
import { formatBytes } from "../utils/imageProcessor";
import { sanitizeFilename } from "../utils/sanitizer";
import { useFileDrop } from "../context/FileDropContext";
import { useToast } from "../context/ToastContext";
import ModuleIconBadge from "./ModuleIconBadge";
import {
  AUDIO_FORMAT_OPTIONS,
  AudioOutputFormat,
  encodeWavFromAudioBuffer,
  encodeCompressedAudioStream,
  formatAudioDuration,
} from "./AudioConverterView";
import {
  addCutPoint,
  buildTimelineClips,
  getKeptSegments,
} from "../utils/timelineClips";

interface AudioEditorViewProps {
  onSuccess: () => void;
  initialFile?: File | null;
  initialPreset?: string;
}

/**
 * Render edited AudioBuffer with Trim, Speed, Semitone Pitch Shift, Reverse,
 * 5-Band EQ (Sub-Bass, Low-Mid, Vocal Mid, Presence, Air Treble),
 * Volume Booster (up to 400% with soft-clipping limiter), Fade In/Out, and Normalization.
 */
async function renderEditedAudioBuffer(
  sourceBuffer: AudioBuffer,
  keptSegments: { start: number; end: number }[],
  playbackRate: number,
  pitchSemitones: number,
  gainPct: number,
  fadeInSec: number,
  fadeOutSec: number,
  bassDb: number,
  lowMidDb: number,
  midDb: number,
  presenceDb: number,
  trebleDb: number,
  reverseAudio: boolean,
  normalizePeak: boolean
): Promise<AudioBuffer> {
  const sampleRate = sourceBuffer.sampleRate;
  const numChannels = sourceBuffer.numberOfChannels;

  const sampleRanges = keptSegments
    .map((seg) => {
      const s = Math.max(0, Math.min(seg.start, sourceBuffer.duration - 0.02));
      const e = Math.max(s + 0.02, Math.min(seg.end, sourceBuffer.duration));
      const startSample = Math.floor(s * sampleRate);
      const endSample = Math.min(sourceBuffer.length, Math.ceil(e * sampleRate));
      return { startSample, endSample, len: Math.max(0, endSample - startSample) };
    })
    .filter((r) => r.len > 0);

  if (sampleRanges.length === 0) {
    throw new Error(
      "All audio clips are cut out. Restore at least one clip before playing or exporting."
    );
  }

  const totalSliceLen = sampleRanges.reduce((acc, r) => acc + r.len, 0);
  const rawClipDuration = totalSliceLen / sampleRate;
  const speed = Math.max(0.5, Math.min(2.5, playbackRate));
  const pitchFactor = Math.pow(2, pitchSemitones / 12);
  const effectiveRate = speed * pitchFactor;
  const outDuration = Math.max(0.05, rawClipDuration / effectiveRate);

  const slicedCtx = new OfflineAudioContext(numChannels, totalSliceLen, sampleRate);
  const workingBuf = slicedCtx.createBuffer(numChannels, totalSliceLen, sampleRate);

  for (let ch = 0; ch < numChannels; ch++) {
    const srcData = sourceBuffer.getChannelData(ch);
    const dstData = workingBuf.getChannelData(ch);
    let writeOffset = 0;
    for (const r of sampleRanges) {
      for (let i = 0; i < r.len; i++) {
        dstData[writeOffset + i] = srcData[r.startSample + i];
      }
      writeOffset += r.len;
    }
    if (reverseAudio) {
      dstData.reverse();
    }
  }

  const totalOutFrames = Math.max(1, Math.ceil(outDuration * sampleRate));
  const offlineCtx = new OfflineAudioContext(
    numChannels,
    totalOutFrames,
    sampleRate
  );

  const source = offlineCtx.createBufferSource();
  source.buffer = workingBuf;
  source.playbackRate.setValueAtTime(effectiveRate, 0);

  // 5-Band Studio Graphic Equalizer
  const subBassFilter = offlineCtx.createBiquadFilter();
  subBassFilter.type = "lowshelf";
  subBassFilter.frequency.setValueAtTime(85, 0);
  subBassFilter.gain.setValueAtTime(bassDb, 0);

  const lowMidFilter = offlineCtx.createBiquadFilter();
  lowMidFilter.type = "peaking";
  lowMidFilter.frequency.setValueAtTime(250, 0);
  lowMidFilter.Q.setValueAtTime(1.0, 0);
  lowMidFilter.gain.setValueAtTime(lowMidDb, 0);

  const midFilter = offlineCtx.createBiquadFilter();
  midFilter.type = "peaking";
  midFilter.frequency.setValueAtTime(1000, 0);
  midFilter.Q.setValueAtTime(1.0, 0);
  midFilter.gain.setValueAtTime(midDb, 0);

  const presenceFilter = offlineCtx.createBiquadFilter();
  presenceFilter.type = "peaking";
  presenceFilter.frequency.setValueAtTime(4000, 0);
  presenceFilter.Q.setValueAtTime(1.0, 0);
  presenceFilter.gain.setValueAtTime(presenceDb, 0);

  const trebleFilter = offlineCtx.createBiquadFilter();
  trebleFilter.type = "highshelf";
  trebleFilter.frequency.setValueAtTime(10000, 0);
  trebleFilter.gain.setValueAtTime(trebleDb, 0);

  const gainNode = offlineCtx.createGain();
  const linearGain = Math.max(0.05, gainPct / 100);

  if (fadeInSec > 0 && fadeInSec < outDuration) {
    gainNode.gain.setValueAtTime(0.0001, 0);
    gainNode.gain.linearRampToValueAtTime(linearGain, fadeInSec);
  } else {
    gainNode.gain.setValueAtTime(linearGain, 0);
  }

  if (fadeOutSec > 0 && fadeOutSec < outDuration) {
    const fadeOutStart = Math.max(0, outDuration - fadeOutSec);
    gainNode.gain.setValueAtTime(linearGain, fadeOutStart);
    gainNode.gain.linearRampToValueAtTime(0.0001, outDuration);
  }

  source.connect(subBassFilter);
  subBassFilter.connect(lowMidFilter);
  lowMidFilter.connect(midFilter);
  midFilter.connect(presenceFilter);
  presenceFilter.connect(trebleFilter);
  trebleFilter.connect(gainNode);
  gainNode.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();

  // Soft-clipping protection when volume booster or bass boost pushes > 1.0
  for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
    const chData = rendered.getChannelData(ch);
    for (let i = 0; i < chData.length; i++) {
      const s = chData[i];
      if (s > 0.98 || s < -0.98) {
        chData[i] = Math.tanh(s);
      }
    }
  }

  if (normalizePeak) {
    let peak = 0;
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const chData = rendered.getChannelData(ch);
      for (let i = 0; i < chData.length; i++) {
        const abs = Math.abs(chData[i]);
        if (abs > peak) peak = abs;
      }
    }
    if (peak > 0.001) {
      const scale = 0.96 / peak;
      for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
        const chData = rendered.getChannelData(ch);
        for (let i = 0; i < chData.length; i++) {
          chData[i] *= scale;
        }
      }
    }
  }

  return rendered;
}

export default function AudioEditorView({
  onSuccess,
  initialFile,
  initialPreset,
}: AudioEditorViewProps) {
  const { registerDropHandler } = useFileDrop();
  const { showToast } = useToast();

  const [file, setFile] = useState<File | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);

  // Studio Editor Parameters
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [pitchSemitones, setPitchSemitones] = useState<number>(0);
  const [gainPct, setGainPct] = useState<number>(100);
  const [fadeInSec, setFadeInSec] = useState<number>(0);
  const [fadeOutSec, setFadeOutSec] = useState<number>(0);
  const [bassDb, setBassDb] = useState<number>(0);
  const [lowMidDb, setLowMidDb] = useState<number>(0);
  const [midDb, setMidDb] = useState<number>(0);
  const [presenceDb, setPresenceDb] = useState<number>(0);
  const [trebleDb, setTrebleDb] = useState<number>(0);
  const [reverseAudio, setReverseAudio] = useState<boolean>(false);
  const [normalizePeak, setNormalizePeak] = useState<boolean>(false);
  const [outputFormat, setOutputFormat] = useState<AudioOutputFormat>("wav_16");

  // Premiere Pro Razor / Scissors Timeline State
  const [cutPoints, setCutPoints] = useState<number[]>([]);
  const [deletedClips, setDeletedClips] = useState<Record<string, boolean>>({});
  const [activeTool, setActiveTool] = useState<"select" | "razor">("select");
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [hoverTimeSec, setHoverTimeSec] = useState<number | null>(null);
  const waveformWrapRef = useRef<HTMLDivElement>(null);

  // Apply preset defaults when navigated from a specific tool card
  useEffect(() => {
    if (!initialPreset) return;
    if (initialPreset === "volume_booster" || initialPreset === "volume") {
      setGainPct(200);
    } else if (initialPreset === "bass_booster" || initialPreset === "bass") {
      setBassDb(9);
      setLowMidDb(3);
    } else if (initialPreset === "equalizer" || initialPreset === "eq") {
      setBassDb(4);
      setMidDb(2);
      setTrebleDb(4);
    } else if (
      initialPreset === "reverse_audio" ||
      initialPreset === "reverse"
    ) {
      setReverseAudio(true);
    } else if (
      initialPreset === "speed_changer" ||
      initialPreset === "speed"
    ) {
      setPlaybackRate(1.25);
    } else if (initialPreset === "change_pitch" || initialPreset === "pitch") {
      setPitchSemitones(2);
    } else if (initialPreset === "trim" || initialPreset === "cut") {
      setActiveTool("razor");
    }
  }, [initialPreset]);

  // Live Web Audio Preview state
  const [isPreviewPlaying, setIsPreviewPlaying] = useState<boolean>(false);
  const [previewProgressRatio, setPreviewProgressRatio] = useState<number>(0);
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const previewRafRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);

  const stopLivePreview = useCallback(() => {
    if (previewRafRef.current) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = 0;
    }
    if (previewSrcRef.current) {
      try {
        previewSrcRef.current.stop();
      } catch {}
      previewSrcRef.current = null;
    }
    if (previewCtxRef.current) {
      previewCtxRef.current.close().catch(() => {});
      previewCtxRef.current = null;
    }
    setIsPreviewPlaying(false);
    setPreviewProgressRatio(0);
  }, []);

  useEffect(() => {
    return () => stopLivePreview();
  }, [stopLivePreview]);

  const loadAudioFile = useCallback(
    async (selected: File) => {
      stopLivePreview();
      setIsLoading(true);
      try {
        setFile(selected);
        const arrayBuf = await selected.arrayBuffer();
        const ctx = new AudioContext();
        try {
          const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
          setAudioBuffer(decoded);
          setTrimStart(0);
          setTrimEnd(Number(decoded.duration.toFixed(2)));
          setCutPoints([]);
          setDeletedClips({});
          setPlayheadSec(0);
        } finally {
          await ctx.close().catch(() => {});
        }
      } catch {
        showToast(
          "Could not decode audio file. Please select a valid MP3, WAV, M4A, AAC, OGG, or FLAC file.",
          "error"
        );
      } finally {
        setIsLoading(false);
      }
    },
    [stopLivePreview, showToast]
  );

  useEffect(() => {
    if (initialFile && !file) {
      loadAudioFile(initialFile);
    }
  }, [initialFile, file, loadAudioFile]);

  useEffect(() => {
    return registerDropHandler((droppedFiles) => {
      if (droppedFiles.length > 0) {
        loadAudioFile(droppedFiles[0]);
        return true;
      }
      return false;
    });
  }, [registerDropHandler, loadAudioFile]);

  const totalDuration = audioBuffer?.duration || 0.1;

  const audioClips = useMemo(() => {
    if (!audioBuffer || cutPoints.length === 0) return [];
    return buildTimelineClips(trimStart, trimEnd, cutPoints, deletedClips);
  }, [audioBuffer, trimStart, trimEnd, cutPoints, deletedClips]);

  const activeKeptSegments = useMemo(() => {
    if (!audioBuffer) return [];
    if (cutPoints.length === 0) {
      return [{ start: trimStart, end: trimEnd }];
    }
    return getKeptSegments(trimStart, trimEnd, cutPoints, deletedClips);
  }, [audioBuffer, trimStart, trimEnd, cutPoints, deletedClips]);

  const handleAddAudioCut = useCallback(
    (timeSec: number) => {
      if (!audioBuffer) return;
      const updated = addCutPoint(cutPoints, timeSec, trimStart, trimEnd);
      if (!updated) {
        showToast(
          "Click inside the active trim range (away from edges or existing cuts) to add a razor cut.",
          "info"
        );
        return;
      }
      setCutPoints(updated);
      setDeletedClips({});
      setPlayheadSec(timeSec);
      showToast(
        `Added audio cut at ${formatAudioDuration(timeSec)} (${updated.length + 1} clips)`,
        "success"
      );
    },
    [audioBuffer, cutPoints, trimStart, trimEnd, showToast]
  );

  const handleRemoveAudioCut = useCallback((cutTime: number) => {
    setCutPoints((prev) => prev.filter((c) => Math.abs(c - cutTime) > 0.01));
    setDeletedClips({});
  }, []);

  const handleToggleDeleteAudioClip = useCallback((clipKey: string) => {
    setDeletedClips((prev) => ({ ...prev, [clipKey]: !prev[clipKey] }));
  }, []);

  const pointerXToAudioTime = (clientX: number): number => {
    const el = waveformWrapRef.current;
    if (!el || !audioBuffer) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Number((ratio * audioBuffer.duration).toFixed(2));
  };

  // Draw interactive waveform with deleted razor clips visually dimmed
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas || !audioBuffer) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(0, 0, w, h);

    const data = audioBuffer.getChannelData(0);
    const totalSamples = data.length;
    const step = Math.max(1, Math.floor(totalSamples / w));
    const amp = h / 2;

    const dur = Math.max(0.01, audioBuffer.duration);
    const startRatio = trimStart / dur;
    const endRatio = trimEnd / dur;

    for (let x = 0; x < w; x++) {
      const sampleX = reverseAudio ? w - 1 - x : x;
      let min = 1.0;
      let max = -1.0;
      const startIdx = sampleX * step;
      for (let j = 0; j < step && startIdx + j < totalSamples; j++) {
        const datum = data[startIdx + j];
        if (datum < min) min = datum;
        if (datum > max) max = datum;
      }
      const posRatio = x / w;
      const posSec = posRatio * dur;
      const inTrim = posRatio >= startRatio && posRatio <= endRatio;
      const inDeletedClip =
        audioClips.length > 1 &&
        audioClips.some(
          (c) => c.deleted && posSec >= c.start && posSec <= c.end
        );
      ctx.fillStyle = inDeletedClip
        ? "#7f1d1d"
        : inTrim
        ? "#a855f7"
        : "#3f3f46";
      const visualScale = Math.min(2.2, gainPct / 100);
      const yTop = (1 + min * visualScale) * amp;
      const yBottom = (1 + max * visualScale) * amp;
      ctx.fillRect(x, Math.max(0, yTop), 1, Math.max(2, yBottom - yTop));
    }

    const startX = Math.round(startRatio * w);
    const endX = Math.round(endRatio * w);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(startX, 0, 2, h);
    ctx.fillRect(Math.max(0, endX - 2), 0, 2, h);

    if (isPreviewPlaying) {
      const activeSpan = Math.max(1, endX - startX);
      const cursorX = Math.round(startX + previewProgressRatio * activeSpan);
      ctx.fillStyle = "#34d399";
      ctx.fillRect(Math.min(w - 2, Math.max(0, cursorX)), 0, 2, h);
    }
  }, [
    audioBuffer,
    trimStart,
    trimEnd,
    audioClips,
    gainPct,
    reverseAudio,
    isPreviewPlaying,
    previewProgressRatio,
  ]);

  const handleToggleLivePreview = useCallback(async () => {
    if (isPreviewPlaying) {
      stopLivePreview();
      return;
    }
    if (!audioBuffer) return;

    try {
      const edited = await renderEditedAudioBuffer(
        audioBuffer,
        activeKeptSegments,
        playbackRate,
        pitchSemitones,
        gainPct,
        fadeInSec,
        fadeOutSec,
        bassDb,
        lowMidDb,
        midDb,
        presenceDb,
        trebleDb,
        reverseAudio,
        normalizePeak
      );
      const ctx = new AudioContext();
      await ctx.resume().catch(() => {});
      const src = ctx.createBufferSource();
      src.buffer = edited;
      src.connect(ctx.destination);
      const startedAt = ctx.currentTime;
      const totalDur = Math.max(0.05, edited.duration);

      const updatePlayhead = () => {
        if (!previewCtxRef.current) return;
        const elapsed = previewCtxRef.current.currentTime - startedAt;
        const ratio = Math.min(1, Math.max(0, elapsed / totalDur));
        setPreviewProgressRatio(ratio);
        if (ratio < 1) {
          previewRafRef.current = requestAnimationFrame(updatePlayhead);
        }
      };

      src.onended = () => {
        if (previewRafRef.current) {
          cancelAnimationFrame(previewRafRef.current);
          previewRafRef.current = 0;
        }
        setIsPreviewPlaying(false);
        setPreviewProgressRatio(0);
      };
      previewCtxRef.current = ctx;
      previewSrcRef.current = src;
      setIsPreviewPlaying(true);
      src.start(0);
      previewRafRef.current = requestAnimationFrame(updatePlayhead);
    } catch (err: any) {
      showToast(err?.message || "Failed to play preview.", "error");
    }
  }, [
    isPreviewPlaying,
    stopLivePreview,
    audioBuffer,
    activeKeptSegments,
    playbackRate,
    pitchSemitones,
    gainPct,
    fadeInSec,
    fadeOutSec,
    bassDb,
    lowMidDb,
    midDb,
    presenceDb,
    trebleDb,
    reverseAudio,
    normalizePeak,
    showToast,
  ]);

  // Premiere Pro keyboard shortcuts for audio timeline: [V] Select, [C] Razor, [Space] Preview
  useEffect(() => {
    if (!audioBuffer) return;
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
      if (e.key === "v" || e.key === "V") {
        setActiveTool("select");
      } else if (e.key === "c" || e.key === "C") {
        setActiveTool("razor");
      } else if (e.code === "Space") {
        e.preventDefault();
        void handleToggleLivePreview();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [audioBuffer, handleToggleLivePreview]);

  const handleResetEdits = () => {
    if (!audioBuffer) return;
    stopLivePreview();
    setTrimStart(0);
    setTrimEnd(Number(audioBuffer.duration.toFixed(2)));
    setCutPoints([]);
    setDeletedClips({});
    setActiveTool("select");
    setPlayheadSec(0);
    setPlaybackRate(1.0);
    setPitchSemitones(0);
    setGainPct(100);
    setFadeInSec(0);
    setFadeOutSec(0);
    setBassDb(0);
    setLowMidDb(0);
    setMidDb(0);
    setPresenceDb(0);
    setTrebleDb(0);
    setReverseAudio(false);
    setNormalizePeak(false);
  };

  const handleExportEditedAudio = async () => {
    if (!file || !audioBuffer) return;
    stopLivePreview();
    setIsProcessing(true);
    setProgress(15);

    try {
      const rendered = await renderEditedAudioBuffer(
        audioBuffer,
        activeKeptSegments,
        playbackRate,
        pitchSemitones,
        gainPct,
        fadeInSec,
        fadeOutSec,
        bassDb,
        lowMidDb,
        midDb,
        presenceDb,
        trebleDb,
        reverseAudio,
        normalizePeak
      );
      setProgress(65);

      const fmtMeta =
        AUDIO_FORMAT_OPTIONS.find((f) => f.id === outputFormat) ||
        AUDIO_FORMAT_OPTIONS[0];
      let outBlob: Blob;
      let outExt = fmtMeta.ext;
      let outMime = fmtMeta.mime;

      if (outputFormat === "wav_16") {
        outBlob = encodeWavFromAudioBuffer(rendered, 16);
      } else if (outputFormat === "wav_24") {
        outBlob = encodeWavFromAudioBuffer(rendered, 24);
      } else if (outputFormat === "wav_8") {
        outBlob = encodeWavFromAudioBuffer(rendered, 8);
      } else {
        const encoded = await encodeCompressedAudioStream(
          rendered,
          fmtMeta.mime,
          192,
          setProgress
        );
        outBlob = encoded.blob;
        outMime = encoded.actualMime;
        if (outMime === "audio/wav") outExt = "wav";
        else if (outMime.includes("webm")) outExt = "webm";
        else if (outMime.includes("ogg")) outExt = "ogg";
        else if (outMime.includes("mp4")) outExt = "m4a";
      }

      setProgress(100);
      const baseName = sanitizeFilename(
        file.name.replace(/\.[^/.]+$/, "") || "audio"
      );

      await saveFile("audio_editor", {
        blob: outBlob,
        filename: `${baseName}_edited.${outExt}`,
        size: outBlob.size,
        format: outMime,
        originalName: file.name,
        originalSize: file.size,
        statusNote: `Edited ${fmtMeta.label} • Gain ${gainPct}% • Speed ${playbackRate}x • Pitch ${
          pitchSemitones >= 0 ? `+${pitchSemitones}` : pitchSemitones
        } st`,
      });

      showToast("Edited audio exported successfully.", "success");
      onSuccess();
    } catch (err: any) {
      showToast(err?.message || "Failed to export edited audio.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <section
      className="space-y-6 animate-fade-in"
      id="audio-editor-view"
      aria-labelledby="audio-editor-heading"
    >
      {/* Header */}
      <div className="border-b-2 border-zinc-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1
            id="audio-editor-heading"
            className="text-xl font-bold uppercase tracking-tight text-white font-sans"
          >
            AUDIO EDITOR, VOLUME &amp; BASS BOOSTER, PITCH &amp; 5-BAND EQ // AUDIO_EDIT.PRG
          </h1>
          <p className="text-xs text-zinc-400 font-mono">
            Boost audio volume up to 400%, boost sub-bass, shape 5-band studio EQ, shift pitch in semitones, change speed, trim, and reverse audio locally.
          </p>
        </div>
      </div>

      {!file || !audioBuffer ? (
        <div
          id="audio-editor-drag-drop"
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
            if (f) loadAudioFile(f);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className="border-2 border-dashed border-zinc-700 hover:border-white hover:bg-zinc-950 rounded-xl p-6 sm:p-12 text-center cursor-pointer transition-all"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadAudioFile(f);
            }}
          />
          <div className="mx-auto mb-4 flex items-center justify-center">
            <ModuleIconBadge view="audio_editor" size="lg" />
          </div>
          <h3 className="font-sans font-bold text-base uppercase mb-1 text-white">
            {isLoading
              ? "LOADING WAVEFORM INTO AUDIO STUDIO..."
              : "DRAG AND DROP OR BROWSE AUDIO FILE TO EDIT"}
          </h3>
          <p className="text-[11px] text-zinc-400 font-mono max-w-md mx-auto mb-4 uppercase">
            Volume Booster (400%), Bass Booster, 5-Band Equalizer, Pitch Shifter (-12 to +12 Semitones), Speed Changer, Reverse Audio, and Waveform Trimmer.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="px-4 py-2 bg-white text-black font-mono font-bold text-xs uppercase hover:bg-zinc-200 transition-all shadow-[2px_2px_0px_0px_#ffffff] cursor-pointer rounded"
          >
            SELECT_AUDIO_FILE
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Waveform Trimmer, Volume Booster, Speed & Pitch */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                <div className="min-w-0">
                  <p className="text-xs font-mono font-bold text-white truncate">
                    {file.name}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-400 tabular-nums">
                    {formatBytes(file.size)} • {audioBuffer.sampleRate} Hz •{" "}
                    {formatAudioDuration(audioBuffer.duration)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleToggleLivePreview}
                    className={`px-3 py-1.5 rounded-lg font-mono text-xs font-bold uppercase flex items-center gap-1.5 cursor-pointer border ${
                      isPreviewPlaying
                        ? "bg-amber-400 text-black border-amber-300"
                        : "bg-white text-black border-white"
                    }`}
                  >
                    {isPreviewPlaying ? (
                      <>
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>STOP PREVIEW</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>PREVIEW EDITS</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleResetEdits}
                    className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 rounded-lg font-mono text-xs font-bold uppercase flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>RESET</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopLivePreview();
                      setFile(null);
                      setAudioBuffer(null);
                    }}
                    className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 rounded-lg font-mono text-xs font-bold uppercase flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>CHANGE</span>
                  </button>
                </div>
              </div>

              {/* Premiere Pro Style Razor / Scissors Audio Timeline Toolbar */}
              <div className="bg-black border border-zinc-800 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    className="flex items-center bg-zinc-950 border border-zinc-700 rounded-lg p-0.5"
                    role="group"
                    aria-label="Audio Timeline Tools"
                  >
                    <button
                      type="button"
                      onClick={() => setActiveTool("select")}
                      title="Selection Tool (V) — Click waveform to position playhead or delete clips"
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                        activeTool === "select"
                          ? "bg-white text-black"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      <MousePointer2 className="w-3.5 h-3.5" />
                      <span>SELECT [V]</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTool("razor")}
                      title="Razor Scissors Tool (C) — Click anywhere on the waveform to add a cut"
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                        activeTool === "razor"
                          ? "bg-amber-400 text-black shadow-[0_0_10px_rgba(251,191,36,0.45)]"
                          : "text-zinc-300 hover:text-amber-300"
                      }`}
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>RAZOR CUT [C]</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleAddAudioCut(playheadSec)}
                    title="Slice audio at current playhead position"
                    className="px-2.5 py-1 bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 hover:border-amber-400/60 rounded-lg text-[11px] font-mono font-bold text-amber-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Scissors className="w-3 h-3" />
                    <span>CUT AT {formatAudioDuration(playheadSec)}</span>
                  </button>

                  {cutPoints.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCutPoints([]);
                        setDeletedClips({});
                      }}
                      className="px-2 py-1 bg-zinc-950 hover:bg-red-950/60 border border-zinc-700 hover:border-red-500/60 rounded-lg text-[11px] font-mono font-bold text-zinc-300 hover:text-red-300 flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>CLEAR CUTS ({cutPoints.length})</span>
                    </button>
                  )}
                </div>

                <span className="text-[10px] font-mono text-zinc-400 tabular-nums">
                  {audioClips.length > 1 ? (
                    <>
                      <strong className="text-emerald-400">
                        {activeKeptSegments.length}/{audioClips.length} CLIPS KEPT
                      </strong>
                    </>
                  ) : (
                    <span>[C] CLICK WAVEFORM TO SLICE</span>
                  )}
                </span>
              </div>

              {activeTool === "razor" && (
                <div className="px-3 py-1.5 bg-amber-400/15 border border-amber-400/40 rounded-lg flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-amber-200">
                  <span className="flex items-center gap-1.5 font-bold">
                    <Scissors className="w-3.5 h-3.5 text-amber-400" />
                    RAZOR ACTIVE — Click anywhere on the waveform below to add a cut.
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTool("select")}
                    className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-black/70 border border-amber-400/50 text-amber-300 hover:bg-amber-400 hover:text-black cursor-pointer"
                  >
                    DONE
                  </button>
                </div>
              )}

              {/* Interactive Premiere Pro Waveform Timeline */}
              <div
                ref={waveformWrapRef}
                onPointerMove={(e) => {
                  setHoverTimeSec(pointerXToAudioTime(e.clientX));
                }}
                onPointerLeave={() => setHoverTimeSec(null)}
                onPointerDown={(e) => {
                  const t = pointerXToAudioTime(e.clientX);
                  if (activeTool === "razor") {
                    e.preventDefault();
                    handleAddAudioCut(t);
                  } else {
                    setPlayheadSec(t);
                  }
                }}
                className={`relative rounded-lg border border-zinc-800 bg-black overflow-hidden select-none ${
                  activeTool === "razor" ? "cursor-crosshair" : "cursor-pointer"
                }`}
              >
                <canvas
                  ref={waveformCanvasRef}
                  width={640}
                  height={130}
                  className="w-full h-36 block"
                />

                {/* Razor Clip Regions with Delete / Restore Controls */}
                {audioClips.length > 1 &&
                  audioClips.map((clip) => {
                    const leftPct = (clip.start / totalDuration) * 100;
                    const widthPct = Math.max(
                      1.2,
                      ((clip.end - clip.start) / totalDuration) * 100
                    );
                    return (
                      <div
                        key={clip.key}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className={`absolute inset-y-0 border-y-2 transition-colors flex flex-col justify-between p-1 pointer-events-none ${
                          clip.deleted
                            ? "bg-red-950/65 border-red-500/80"
                            : "bg-purple-500/5 border-purple-400/70"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold uppercase truncate ${
                              clip.deleted
                                ? "bg-red-500 text-white line-through"
                                : "bg-black/80 text-white"
                            }`}
                          >
                            CLIP {clip.index + 1}
                          </span>
                          {activeTool === "select" && (
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleDeleteAudioClip(clip.key);
                              }}
                              title={
                                clip.deleted
                                  ? "Restore clip"
                                  : "Cut out / delete clip from audio"
                              }
                              className={`pointer-events-auto p-0.5 rounded border cursor-pointer shrink-0 ${
                                clip.deleted
                                  ? "bg-emerald-400 text-black border-emerald-300"
                                  : "bg-black/85 text-zinc-200 border-zinc-600 hover:bg-red-500 hover:text-white hover:border-red-400"
                              }`}
                            >
                              {clip.deleted ? (
                                <RotateCcw className="w-2.5 h-2.5" />
                              ) : (
                                <Trash2 className="w-2.5 h-2.5" />
                              )}
                            </button>
                          )}
                        </div>
                        <span className="text-[9px] font-mono font-bold text-white/90 bg-black/75 px-1 rounded self-start tabular-nums">
                          {clip.deleted
                            ? "CUT OUT"
                            : `${(clip.end - clip.start).toFixed(1)}s`}
                        </span>
                      </div>
                    );
                  })}

                {/* Vertical Amber Cut Dividers (click X to rejoin clips) */}
                {cutPoints.map((cutSec) => (
                  <div
                    key={cutSec}
                    style={{ left: `${(cutSec / totalDuration) * 100}%` }}
                    className="absolute top-0 bottom-0 z-20 pointer-events-none"
                  >
                    <div className="w-0.5 h-full bg-amber-400 -translate-x-1/2 shadow-[0_0_6px_rgba(251,191,36,0.9)]" />
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveAudioCut(cutSec);
                      }}
                      title={`Remove cut at ${formatAudioDuration(cutSec)} (rejoin)`}
                      className="pointer-events-auto absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-amber-400 hover:bg-red-500 text-black hover:text-white border border-black flex items-center justify-center cursor-pointer shadow"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}

                {/* Hover Razor Blade Guide Line */}
                {hoverTimeSec !== null && activeTool === "razor" && (
                  <div
                    style={{ left: `${(hoverTimeSec / totalDuration) * 100}%` }}
                    className="absolute top-0 bottom-0 z-30 pointer-events-none"
                  >
                    <div className="w-0.5 h-full bg-amber-400 border-l border-dashed border-amber-200 -translate-x-1/2" />
                    <div className="absolute top-1 left-1.5 px-1.5 py-0.5 rounded bg-amber-400 text-black text-[9px] font-mono font-bold whitespace-nowrap shadow flex items-center gap-1">
                      <Scissors className="w-2.5 h-2.5" />
                      <span>{formatAudioDuration(hoverTimeSec)}</span>
                    </div>
                  </div>
                )}

                {/* Playhead Position Line */}
                <div
                  style={{ left: `${(playheadSec / totalDuration) * 100}%` }}
                  className="absolute top-0 bottom-0 w-0.5 bg-purple-300/90 -translate-x-1/2 z-10 pointer-events-none"
                />
              </div>

              {/* Trim Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-zinc-800">
                <div>
                  <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                    <span className="flex items-center gap-1 font-bold uppercase">
                      <Scissors className="w-3.5 h-3.5 text-purple-400" />
                      TRIM START
                    </span>
                    <span>{formatAudioDuration(trimStart)}</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, trimEnd - 0.1)}
                    step={0.1}
                    value={trimStart}
                    onChange={(e) => setTrimStart(Number(e.target.value))}
                    className="w-full accent-purple-400 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                    <span className="flex items-center gap-1 font-bold uppercase">
                      <Scissors className="w-3.5 h-3.5 text-purple-400" />
                      TRIM END
                    </span>
                    <span>{formatAudioDuration(trimEnd)}</span>
                  </label>
                  <input
                    type="range"
                    min={Math.min(audioBuffer.duration, trimStart + 0.1)}
                    max={Number(audioBuffer.duration.toFixed(2))}
                    step={0.1}
                    value={trimEnd}
                    onChange={(e) => setTrimEnd(Number(e.target.value))}
                    className="w-full accent-purple-400 cursor-pointer"
                  />
                </div>
              </div>

              {/* Audio Volume Booster & Fades */}
              <div className="pt-2 border-t border-zinc-800 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                    <span className="flex items-center gap-1.5 font-bold uppercase">
                      <Volume2 className="w-3.5 h-3.5 text-purple-400" />
                      AUDIO VOLUME BOOSTER (GAIN)
                    </span>
                    <span className="text-white font-bold">{gainPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={400}
                    step={5}
                    value={gainPct}
                    onChange={(e) => setGainPct(Number(e.target.value))}
                    className="w-full accent-purple-400 cursor-pointer"
                  />
                  <div className="grid grid-cols-5 gap-1.5 mt-1.5">
                    {[100, 150, 200, 300, 400].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setGainPct(pct)}
                        className={`py-1 rounded border text-[11px] font-mono font-bold cursor-pointer tabular-nums ${
                          gainPct === pct
                            ? "bg-white text-black border-white"
                            : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                      <span className="font-bold uppercase">FADE IN</span>
                      <span>{fadeInSec}s</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={15}
                      step={0.5}
                      value={fadeInSec}
                      onChange={(e) => setFadeInSec(Number(e.target.value))}
                      className="w-full accent-purple-400 cursor-pointer"
                    />
                  </div>

                  <div>
                    <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                      <span className="font-bold uppercase">FADE OUT</span>
                      <span>{fadeOutSec}s</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={15}
                      step={0.5}
                      value={fadeOutSec}
                      onChange={(e) => setFadeOutSec(Number(e.target.value))}
                      className="w-full accent-purple-400 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Speed & Semitone Pitch Shifter */}
              <div className="pt-2 border-t border-zinc-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="flex justify-between text-xs font-mono text-zinc-300 mb-2 tabular-nums">
                    <span className="font-bold uppercase">AUDIO SPEED CHANGER</span>
                    <span className="text-white font-bold">{playbackRate}x</span>
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setPlaybackRate(spd)}
                        className={`py-1.5 rounded border text-xs font-mono font-bold cursor-pointer tabular-nums ${
                          playbackRate === spd
                            ? "bg-white text-black border-white"
                            : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="flex justify-between text-xs font-mono text-zinc-300 mb-1 tabular-nums">
                    <span className="flex items-center gap-1 font-bold uppercase">
                      <Music className="w-3.5 h-3.5 text-purple-400" />
                      CHANGE PITCH (SEMITONES)
                    </span>
                    <span className="text-white font-bold">
                      {pitchSemitones > 0
                        ? `+${pitchSemitones} ST`
                        : `${pitchSemitones} ST`}
                    </span>
                  </label>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={pitchSemitones}
                    onChange={(e) => setPitchSemitones(Number(e.target.value))}
                    className="w-full accent-purple-400 cursor-pointer"
                  />
                  <div className="flex justify-between gap-1 mt-1">
                    {[-6, -3, 0, 3, 6].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setPitchSemitones(st)}
                        className={`flex-1 py-1 rounded border text-[10px] font-mono font-bold cursor-pointer tabular-nums ${
                          pitchSemitones === st
                            ? "bg-white text-black border-white"
                            : "bg-black text-zinc-400 border-zinc-800"
                        }`}
                      >
                        {st > 0 ? `+${st}` : st}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Bass Booster, 5-Band EQ, Reverse, Normalize & Export */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-purple-400" />
                  <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                    BASS BOOSTER &amp; 5-BAND EQUALIZER
                  </h2>
                </div>
              </div>

              {/* Quick Bass Booster Presets */}
              <div>
                <span className="text-[10px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                  QUICK BASS BOOSTER PRESETS:
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { label: "FLAT", bass: 0, lowMid: 0 },
                    { label: "+6dB WARM", bass: 6, lowMid: 2 },
                    { label: "+12dB DEEP", bass: 12, lowMid: 4 },
                    { label: "+18dB SUB", bass: 18, lowMid: 6 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setBassDb(p.bass);
                        setLowMidDb(p.lowMid);
                      }}
                      className={`py-1.5 px-1 rounded border text-[10px] font-mono font-bold cursor-pointer ${
                        bassDb === p.bass
                          ? "bg-white text-black border-white"
                          : "bg-black text-zinc-300 border-zinc-800 hover:border-zinc-600"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5-Band Studio EQ Sliders */}
              <div className="space-y-2.5 pt-2 border-t border-zinc-800">
                {[
                  {
                    label: "SUB-BASS (85 HZ)",
                    val: bassDb,
                    set: setBassDb,
                    max: 18,
                  },
                  {
                    label: "LOW-MID WARMTH (250 HZ)",
                    val: lowMidDb,
                    set: setLowMidDb,
                    max: 12,
                  },
                  {
                    label: "VOCAL CLARITY (1 KHZ)",
                    val: midDb,
                    set: setMidDb,
                    max: 12,
                  },
                  {
                    label: "PRESENCE (4 KHZ)",
                    val: presenceDb,
                    set: setPresenceDb,
                    max: 12,
                  },
                  {
                    label: "TREBLE / AIR (10 KHZ)",
                    val: trebleDb,
                    set: setTrebleDb,
                    max: 12,
                  },
                ].map((band) => (
                  <div key={band.label}>
                    <div className="flex justify-between text-xs font-mono text-zinc-300 mb-0.5 tabular-nums">
                      <span className="font-bold uppercase text-[11px]">
                        {band.label}
                      </span>
                      <span className="text-white font-bold">
                        {band.val > 0 ? `+${band.val}` : band.val} dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={band.max}
                      step={1}
                      value={band.val}
                      onChange={(e) => band.set(Number(e.target.value))}
                      className="w-full accent-purple-400 cursor-pointer"
                    />
                  </div>
                ))}
              </div>

              {/* Mastering Effects Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-zinc-800">
                <label className="flex items-center gap-2.5 cursor-pointer font-mono text-xs text-zinc-200 bg-black border border-zinc-800 p-3 rounded-lg">
                  <input
                    type="checkbox"
                    checked={reverseAudio}
                    onChange={(e) => setReverseAudio(e.target.checked)}
                    className="accent-purple-400 w-4 h-4"
                  />
                  <div>
                    <strong className="uppercase block text-white">
                      REVERSE AUDIO
                    </strong>
                    <span className="text-[10px] text-zinc-400">
                      Play backwards
                    </span>
                  </div>
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer font-mono text-xs text-zinc-200 bg-black border border-zinc-800 p-3 rounded-lg">
                  <input
                    type="checkbox"
                    checked={normalizePeak}
                    onChange={(e) => setNormalizePeak(e.target.checked)}
                    className="accent-purple-400 w-4 h-4"
                  />
                  <div>
                    <strong className="uppercase block text-white">
                      PEAK NORMALIZE
                    </strong>
                    <span className="text-[10px] text-zinc-400">
                      Maximize loudness
                    </span>
                  </div>
                </label>
              </div>

              {/* Export Format Selector */}
              <div className="pt-2 border-t border-zinc-800">
                <label className="text-[11px] font-mono font-bold uppercase text-zinc-400 block mb-1.5">
                  EXPORT AUDIO FORMAT
                </label>
                <select
                  value={outputFormat}
                  onChange={(e) =>
                    setOutputFormat(e.target.value as AudioOutputFormat)
                  }
                  className="w-full p-2.5 bg-black border-2 border-zinc-800 text-white rounded-lg text-xs font-mono"
                >
                  {AUDIO_FORMAT_OPTIONS.map((fmt) => (
                    <option key={fmt.id} value={fmt.id}>
                      {fmt.label} (.{fmt.ext.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={isProcessing}
                onClick={handleExportEditedAudio}
                className="w-full py-3.5 px-4 bg-white text-black hover:bg-zinc-200 border-2 border-white rounded-lg font-mono text-xs sm:text-sm font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[3px_3px_0_0_#ffffff] disabled:opacity-50"
              >
                <Zap className="w-4 h-4" />
                <span>
                  {isProcessing
                    ? `RENDERING EDITED AUDIO (${progress}%)...`
                    : "EXPORT EDITED AUDIO"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
