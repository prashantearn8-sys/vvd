/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from "react";
import JSZip from "jszip";
import {
  Zap,
  Plus,
  Trash2,
  Sliders,
  Volume2,
  X,
} from "lucide-react";
import { saveFile, BulkOutputItem } from "../utils/db";
import { formatBytes, yieldFrame } from "../utils/imageProcessor";
import { sanitizeFilename } from "../utils/sanitizer";
import { useFileDrop } from "../context/FileDropContext";
import { useToast } from "../context/ToastContext";
import ModuleIconBadge from "./ModuleIconBadge";
import BulkApplyAllBar from "./BulkApplyAllBar";
import {
  encodeWavFromAudioBuffer,
  encodeCompressedAudioStream,
  formatAudioDuration,
} from "./AudioConverterView";

interface CompressAudioViewProps {
  onSuccess: () => void;
  initialFile?: File | null;
  initialFiles?: File[] | null;
  initialPreset?: string;
}

type CompressionMode =
  | "voice_ultra"
  | "compact_stream"
  | "balanced_music"
  | "compress_wav_8bit"
  | "compress_wav_16bit";

const COMPRESSION_PRESETS: {
  id: CompressionMode;
  title: string;
  desc: string;
  sampleRate: number;
  channels: 1 | 2;
  bitrateKbps: number;
  isWav: boolean;
  wavBits?: 8 | 16;
}[] = [
  {
    id: "voice_ultra",
    title: "ULTRA SMALL VOICE / PODCAST (32 KBPS • MONO • 16 KHZ)",
    desc: "Shrinks MP3, WAV, and M4A recordings by up to 85–92% using Opus/AAC compression.",
    sampleRate: 16000,
    channels: 1,
    bitrateKbps: 32,
    isWav: false,
  },
  {
    id: "compact_stream",
    title: "COMPACT MP3 / AUDIO STREAM (64 KBPS • 24 KHZ)",
    desc: "Ideal balance for lectures, interviews, and email attachments.",
    sampleRate: 24000,
    channels: 1,
    bitrateKbps: 64,
    isWav: false,
  },
  {
    id: "balanced_music",
    title: "BALANCED MUSIC COMPRESSION (96 KBPS • STEREO • 44.1 KHZ)",
    desc: "Preserves stereo separation and high frequencies while cutting file weight in half.",
    sampleRate: 44100,
    channels: 2,
    bitrateKbps: 96,
    isWav: false,
  },
  {
    id: "compress_wav_8bit",
    title: "COMPRESS WAV — 8-BIT COMPACT PCM (22.05 KHZ • MONO)",
    desc: "Reduces uncompressed WAV size by 75–88% while staying in universal .WAV format.",
    sampleRate: 22050,
    channels: 1,
    bitrateKbps: 176,
    isWav: true,
    wavBits: 8,
  },
  {
    id: "compress_wav_16bit",
    title: "COMPRESS WAV — 16-BIT DOWNSAMPLED PCM (22.05 KHZ • MONO)",
    desc: "Cuts standard 44.1 kHz Stereo WAV files by 75% with clean 16-bit PCM fidelity.",
    sampleRate: 22050,
    channels: 1,
    bitrateKbps: 352,
    isWav: true,
    wavBits: 16,
  },
];

export default function CompressAudioView({
  onSuccess,
  initialFile,
  initialFiles,
  initialPreset,
}: CompressAudioViewProps) {
  const { registerDropHandler } = useFileDrop();
  const { showToast } = useToast();

  const defaultMode: CompressionMode =
    initialPreset === "compress_wav" ? "compress_wav_8bit" : "compact_stream";

  const [files, setFiles] = useState<File[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [audioUrl, setAudioUrl] = useState<string>("");
  const [duration, setDuration] = useState<number>(0);
  const [modes, setModes] = useState<CompressionMode[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [progressText, setProgressText] = useState<string>(
    "COMPRESSING AUDIO..."
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeFile = files[activeIndex] || null;
  const mode: CompressionMode = modes[activeIndex] || defaultMode;

  const setMode = (nextMode: CompressionMode) => {
    setModes((prev) =>
      prev.map((m, idx) => (idx === activeIndex ? nextMode : m))
    );
  };

  const handleApplyToAll = () => {
    setModes((prev) => prev.map(() => mode));
    const presetMeta =
      COMPRESSION_PRESETS.find((p) => p.id === mode) || COMPRESSION_PRESETS[1];
    showToast(
      `Applied "${presetMeta.title.split("(")[0].trim()}" to all ${files.length} audio files.`,
      "success"
    );
  };

  const allSynced = modes.length <= 1 || modes.every((m) => m === mode);

  useEffect(() => {
    if (initialPreset === "compress_wav") {
      setModes((prev) => prev.map(() => "compress_wav_8bit"));
    } else if (initialPreset === "mp3_compressor") {
      setModes((prev) => prev.map(() => "compact_stream"));
    }
  }, [initialPreset]);

  const setupActivePreview = useCallback((f: File) => {
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(f);
    });
  }, []);

  const handleFilesSelected = useCallback(
    (incoming: File[]) => {
      const valid = incoming.filter(
        (f) =>
          f.type.startsWith("audio/") ||
          /\.(mp3|wav|m4a|aac|ogg|flac|webm|opus|wma)$/i.test(f.name)
      );
      if (valid.length === 0) {
        showToast(
          "Please select valid audio files (MP3, WAV, M4A, OGG, FLAC, AAC).",
          "error"
        );
        return;
      }
      setFiles((prev) => {
        const next = [...prev, ...valid];
        if (prev.length === 0 && next.length > 0) {
          setActiveIndex(0);
          setupActivePreview(next[0]);
        }
        return next;
      });
      setModes((prev) => {
        const base: CompressionMode =
          prev.length > 0
            ? prev[0]
            : /\.wav$/i.test(valid[0].name) && !initialPreset
            ? "compress_wav_8bit"
            : defaultMode;
        return [...prev, ...valid.map(() => base)];
      });
    },
    [showToast, setupActivePreview, initialPreset, defaultMode]
  );

  useEffect(() => {
    if (initialFiles && initialFiles.length > 0 && files.length === 0) {
      handleFilesSelected(initialFiles);
    } else if (initialFile && files.length === 0) {
      handleFilesSelected([initialFile]);
    }
  }, [initialFile, initialFiles, files.length, handleFilesSelected]);

  useEffect(() => {
    return registerDropHandler((dropped) => {
      if (dropped.length > 0) {
        handleFilesSelected(dropped);
        return true;
      }
      return false;
    });
  }, [registerDropHandler, handleFilesSelected]);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const selectIndex = (idx: number) => {
    if (idx < 0 || idx >= files.length) return;
    setActiveIndex(idx);
    setupActivePreview(files[idx]);
  };

  const removeIndex = (idx: number) => {
    setFiles((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length === 0) {
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        setAudioUrl("");
        setActiveIndex(0);
      } else {
        const nextIdx = Math.min(activeIndex, next.length - 1);
        setActiveIndex(nextIdx);
        setupActivePreview(next[nextIdx]);
      }
      return next;
    });
    setModes((prev) => prev.filter((_, i) => i !== idx));
  };

  const compressSingleAudio = async (
    targetFile: File,
    preset: (typeof COMPRESSION_PRESETS)[number]
  ): Promise<{ blob: Blob; ext: string; mime: string }> => {
    const arr = await targetFile.arrayBuffer();
    const ctx = new AudioContext();
    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(arr.slice(0));
    } finally {
      await ctx.close().catch(() => {});
    }

    const outChannels = Math.min(preset.channels, decoded.numberOfChannels);
    const outSampleRate = preset.sampleRate;
    const totalFrames = Math.max(1, Math.ceil(decoded.duration * outSampleRate));

    const offline = new OfflineAudioContext(
      outChannels,
      totalFrames,
      outSampleRate
    );
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const resampled = await offline.startRendering();

    if (preset.isWav) {
      const wavBlob = encodeWavFromAudioBuffer(resampled, preset.wavBits || 8);
      return { blob: wavBlob, ext: "wav", mime: "audio/wav" };
    }

    const encoded = await encodeCompressedAudioStream(
      resampled,
      "audio/webm;codecs=opus",
      preset.bitrateKbps,
      () => {}
    );
    let ext = "webm";
    if (encoded.actualMime === "audio/wav") ext = "wav";
    else if (encoded.actualMime.includes("ogg")) ext = "ogg";
    else if (encoded.actualMime.includes("mp4")) ext = "m4a";
    return { blob: encoded.blob, ext, mime: encoded.actualMime };
  };

  const handleCompressAll = async () => {
    if (files.length === 0) return;
    setIsProcessing(true);
    setProgress(5);

    const preset =
      COMPRESSION_PRESETS.find((p) => p.id === mode) || COMPRESSION_PRESETS[1];

    try {
      await yieldFrame();

      if (files.length === 1) {
        const single = files[0];
        setProgressText(`COMPRESSING ${single.name.toUpperCase()}...`);
        setProgress(35);
        const { blob, ext, mime } = await compressSingleAudio(single, preset);
        setProgress(100);
        const baseName = sanitizeFilename(
          single.name.replace(/\.[^/.]+$/, "") || "audio"
        );
        await saveFile("compress_audio", {
          blob,
          filename: `${baseName}_compressed.${ext}`,
          size: blob.size,
          format: mime,
          originalName: single.name,
          originalSize: single.size,
          statusNote: `Compressed Audio (${preset.bitrateKbps} kbps • ${preset.sampleRate} Hz)`,
        });
        showToast("Audio compressed successfully!", "success");
        onSuccess();
      } else {
        const zip = new JSZip();
        const bulkItems: BulkOutputItem[] = [];
        let totalOrigBytes = 0;

        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const itemMode = modes[i] || mode;
          const itemPreset =
            COMPRESSION_PRESETS.find((p) => p.id === itemMode) || preset;
          totalOrigBytes += f.size;
          setProgressText(`COMPRESSING ${i + 1} OF ${files.length}...`);
          setProgress(Math.round(((i + 1) / files.length) * 90));
          await yieldFrame();
          const { blob, ext, mime } = await compressSingleAudio(f, itemPreset);
          const baseName = sanitizeFilename(
            f.name.replace(/\.[^/.]+$/, "") || `audio_${i + 1}`
          );
          const outName = `${baseName}_compressed.${ext}`;
          zip.file(outName, blob);
          bulkItems.push({
            blob,
            filename: outName,
            size: blob.size,
            format: mime,
            originalName: f.name,
            originalSize: f.size,
          });
        }

        const zipBlob = await zip.generateAsync({ type: "blob" });
        await saveFile("compress_audio", {
          blob: zipBlob,
          filename: `compressed_${bulkItems.length}_audio_files.zip`,
          size: zipBlob.size,
          format: "application/zip",
          originalName: `${files.length} Audio Files`,
          originalSize: totalOrigBytes,
          statusNote: `Bulk Compressed ${bulkItems.length} Audio Files • Direct No-ZIP & ZIP Ready`,
          bulkItems,
        });
        showToast(
          `Compressed ${bulkItems.length} audio files successfully!`,
          "success"
        );
        onSuccess();
      }
    } catch (err: any) {
      showToast(err?.message || "Audio compression failed.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <section
      className="space-y-6 animate-fade-in"
      id="compress-audio-view"
      aria-labelledby="compress-audio-heading"
    >
      <div className="border-b-2 border-zinc-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1
            id="compress-audio-heading"
            className="text-xl font-bold uppercase tracking-tight text-white font-sans"
          >
            COMPRESS AUDIO, MP3 &amp; WAV (SINGLE &amp; BULK) // AUDIO_SHRINK.PRG
          </h1>
          <p className="text-xs text-zinc-400 font-mono">
            Shrink MP3, WAV, M4A, OGG, and FLAC files by up to 90% using target bitrate encoding, sample rate downsampling, and 8-bit/16-bit WAV compression.
          </p>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleFilesSelected(Array.from(e.target.files));
          }
          e.target.value = "";
        }}
      />

      {files.length === 0 ? (
        <div
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className="border-2 border-dashed border-zinc-700 hover:border-white hover:bg-zinc-950 rounded-xl p-6 sm:p-12 text-center cursor-pointer transition-all"
        >
          <div className="mx-auto mb-4 flex items-center justify-center">
            <ModuleIconBadge view="compress_audio" size="lg" />
          </div>
          <h3 className="font-sans font-bold text-base uppercase mb-1 text-white">
            DRAG &amp; DROP SINGLE OR BULK MP3 / WAV / AUDIO FILES TO COMPRESS
          </h3>
          <p className="text-[11px] text-zinc-400 font-mono max-w-md mx-auto mb-4 uppercase">
            Supports MP3, WAV, M4A, AAC, OGG, and FLAC. Bulk compress multiple audio tracks and download directly without ZIP.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="px-4 py-2 bg-white text-black font-mono font-bold text-xs uppercase hover:bg-zinc-200 transition-all shadow-[2px_2px_0px_0px_#ffffff] cursor-pointer rounded"
          >
            SELECT_AUDIO_FILES
          </button>
        </div>
      ) : (
        <div
          className={
            files.length > 1
              ? "max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
              : "max-w-4xl mx-auto space-y-6"
          }
        >
          {/* Audio Batch Queue Card */}
          <div
            className={`bg-zinc-950 border-2 border-zinc-800 rounded-xl p-4 space-y-3 ${
              files.length > 1 ? "lg:col-span-7 min-w-0" : ""
            }`}
          >
            {files.length > 1 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-teal-400" />
                    <span className="text-xs font-mono font-bold uppercase text-white tabular-nums">
                      AUDIO QUEUE ({files.length}{" "}
                      {files.length === 1 ? "TRACK" : "TRACKS"})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1 bg-black hover:bg-zinc-900 border border-zinc-700 rounded text-[11px] font-mono font-bold text-teal-400 flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>ADD AUDIO</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (audioUrl) URL.revokeObjectURL(audioUrl);
                        setFiles([]);
                        setModes([]);
                        setAudioUrl("");
                      }}
                      className="px-2.5 py-1 bg-black hover:bg-zinc-900 border border-zinc-700 rounded text-[11px] font-mono font-bold text-zinc-400 hover:text-red-400 flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>CLEAR ALL</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[180px] overflow-y-auto">
                  {files.map((f, idx) => (
                    <div
                      key={`${f.name}-${idx}`}
                      onClick={() => selectIndex(idx)}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border cursor-pointer transition-all ${
                        idx === activeIndex
                          ? "border-teal-400 bg-teal-500/10 text-white"
                          : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 bg-zinc-900 border border-zinc-700 rounded text-[10px] font-mono font-bold tabular-nums">
                          #{idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-mono font-bold truncate">
                            {f.name}
                          </div>
                          <div className="text-[10px] font-mono text-zinc-400 tabular-nums">
                            {formatBytes(f.size)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeIndex(idx);
                        }}
                        className="p-1 text-zinc-400 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {activeFile && audioUrl && (
              <div
                className={`${
                  files.length > 1 ? "pt-2 border-t border-zinc-800 " : ""
                }flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
              >
                <div className="flex items-center gap-2 text-xs font-mono text-zinc-300 min-w-0">
                  <Volume2 className="w-4 h-4 text-teal-400 shrink-0" />
                  <span className="truncate max-w-[220px] font-bold text-white">
                    {activeFile.name}
                  </span>
                  <span className="text-zinc-400 tabular-nums shrink-0">
                    ({formatBytes(activeFile.size)}
                    {duration > 0 ? ` · ${formatAudioDuration(duration)}` : ""})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <audio
                    src={audioUrl}
                    controls
                    onLoadedMetadata={(e) =>
                      setDuration(e.currentTarget.duration || 0)
                    }
                    className="h-9 max-w-full sm:w-72"
                  />
                  {files.length === 1 && (
                    <button
                      type="button"
                      onClick={() => removeIndex(0)}
                      className="px-2.5 py-1.5 bg-black hover:bg-red-950/60 border border-zinc-700 hover:border-red-500/60 rounded text-[11px] font-mono font-bold text-zinc-400 hover:text-red-400 cursor-pointer transition-colors shrink-0"
                    >
                      REMOVE
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Compression Level Selector */}
          <div
            className={`bg-zinc-950 border-2 border-zinc-800 rounded-xl p-5 sm:p-6 space-y-5 ${
              files.length > 1 ? "lg:col-span-5 lg:sticky lg:top-20" : ""
            }`}
          >
            <div className="flex items-center gap-2 border-b border-zinc-800 pb-3">
              <Sliders className="w-4 h-4 text-teal-400" />
              <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                SELECT MP3 / WAV / AUDIO COMPRESSION MODE
              </h2>
            </div>

            <BulkApplyAllBar
              fileCount={files.length}
              activeIndex={activeIndex}
              unitLabel="audio files"
              onApplyToAll={handleApplyToAll}
              settingSummary={
                (
                  COMPRESSION_PRESETS.find((p) => p.id === mode) ||
                  COMPRESSION_PRESETS[1]
                ).bitrateKbps + " kbps"
              }
              allSynced={allSynced}
            />

            <div className="space-y-2.5">
              {COMPRESSION_PRESETS.map((p) => {
                const isSelected = mode === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setMode(p.id)}
                    className={`w-full text-left p-3.5 rounded-lg border-2 transition-all cursor-pointer ${
                      isSelected
                        ? "bg-white text-black border-white"
                        : "bg-black text-zinc-200 border-zinc-800 hover:border-zinc-600"
                    }`}
                  >
                    <div className="font-mono text-xs font-bold uppercase">
                      {p.title}
                    </div>
                    <div className="font-mono text-[11px] opacity-75 mt-0.5">
                      {p.desc}
                    </div>
                  </button>
                );
              })}
            </div>

            {isProcessing && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono text-zinc-300 tabular-nums">
                  <span>{progressText}</span>
                  <span>{progress}%</span>
                </div>
                <div className="w-full h-2.5 bg-black border border-zinc-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-teal-400 transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={isProcessing}
              onClick={handleCompressAll}
              className="w-full py-3.5 px-4 bg-white text-black hover:bg-zinc-200 border-2 border-white rounded-lg font-mono text-xs sm:text-sm font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[3px_3px_0_0_#ffffff] disabled:opacity-50"
            >
              <Zap className="w-4 h-4" />
              <span>
                {isProcessing
                  ? progressText
                  : files.length > 1
                  ? `BULK COMPRESS ${files.length} AUDIO FILES`
                  : "COMPRESS AUDIO FILE NOW"}
              </span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
