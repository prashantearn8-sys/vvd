/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect, useMemo } from "react";
import {
  Scissors,
  Volume2,
  VolumeX,
  Type,
  Stamp,
  ZoomIn,
  ZoomOut,
  CornerDownRight,
  CornerDownLeft,
  Film,
  MousePointer2,
  Trash2,
  RotateCcw,
  X,
} from "lucide-react";
import { buildTimelineClips, TimelineClip } from "../utils/timelineClips";

export type StudioTimelineMode = "trim_keep" | "cut_out_middle" | "split_clips";
export type TimelineTool = "select" | "razor";

interface VideoStudioTimelineProps {
  duration: number;
  currentTime: number;
  trimStart: number;
  trimEnd: number;
  timelineMode: StudioTimelineMode;
  splitPartsCount: number;
  cutPoints: number[];
  deletedClips: Record<string, boolean>;
  activeTool: TimelineTool;
  thumbnails: string[];
  isLoadingThumbs: boolean;
  muteAudio: boolean;
  volumePct: number;
  overlayText: string;
  watermarkLabel: string;
  playbackSpeed: number;
  reverseVideo: boolean;
  onSelectTool: (tool: TimelineTool) => void;
  onAddCut: (timeSec: number) => void;
  onRemoveCut: (cutTime: number) => void;
  onClearCuts: () => void;
  onToggleDeleteClip: (clipKey: string) => void;
  onSeek: (timeSec: number) => void;
  onChangeTrimStart: (timeSec: number) => void;
  onChangeTrimEnd: (timeSec: number) => void;
  onToggleMute: () => void;
}

type DragTarget = "playhead" | "trimStart" | "trimEnd" | "splitPoint" | null;

function formatRulerTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatPreciseTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.0";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ds = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${ds}`;
}

export default function VideoStudioTimeline({
  duration,
  currentTime,
  trimStart,
  trimEnd,
  timelineMode,
  splitPartsCount,
  cutPoints,
  deletedClips,
  activeTool,
  thumbnails,
  isLoadingThumbs,
  muteAudio,
  volumePct,
  overlayText,
  watermarkLabel,
  playbackSpeed,
  reverseVideo,
  onSelectTool,
  onAddCut,
  onRemoveCut,
  onClearCuts,
  onToggleDeleteClip,
  onSeek,
  onChangeTrimStart,
  onChangeTrimEnd,
  onToggleMute,
}: VideoStudioTimelineProps) {
  const trackContainerRef = useRef<HTMLDivElement>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget>(null);
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [selectedClipKey, setSelectedClipKey] = useState<string | null>(null);

  const safeDur = Math.max(0.1, duration || 0.1);
  const minGap = Math.min(0.2, safeDur * 0.05);

  const pct = (t: number) => Math.max(0, Math.min(100, (t / safeDur) * 100));

  const clientXToTime = (clientX: number): number => {
    const el = trackContainerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Number((ratio * safeDur).toFixed(2));
  };

  useEffect(() => {
    if (!dragTarget) return;

    const handleMove = (e: PointerEvent) => {
      const t = clientXToTime(e.clientX);
      if (dragTarget === "playhead") {
        onSeek(t);
      } else if (dragTarget === "trimStart") {
        const clamped = Math.max(0, Math.min(trimEnd - minGap, t));
        onChangeTrimStart(clamped);
        onSeek(clamped);
      } else if (dragTarget === "trimEnd") {
        const clamped = Math.min(safeDur, Math.max(trimStart + minGap, t));
        onChangeTrimEnd(clamped);
        onSeek(clamped);
      } else if (dragTarget === "splitPoint") {
        const clamped = Math.max(minGap, Math.min(safeDur - minGap, t));
        onChangeTrimEnd(clamped);
        onSeek(clamped);
      }
    };

    const handleUp = () => {
      setDragTarget(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [
    dragTarget,
    safeDur,
    trimStart,
    trimEnd,
    minGap,
    onSeek,
    onChangeTrimStart,
    onChangeTrimEnd,
  ]);

  // Compute readable timecode ruler ticks
  const ticks = useMemo(() => {
    const targetTickCount = 8 * zoom;
    const rawStep = safeDur / targetTickCount;
    const niceSteps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step =
      niceSteps.find((s) => s >= rawStep) || Math.ceil(rawStep / 60) * 60;
    const list: { time: number }[] = [];
    for (let t = 0; t <= safeDur + 0.001; t += step) {
      const clamped = Math.min(safeDur, Number(t.toFixed(2)));
      list.push({ time: clamped });
      if (list.length > 80) break;
    }
    return list;
  }, [safeDur, zoom]);

  // Build razor clips whenever cuts exist
  const razorClips: TimelineClip[] = useMemo(() => {
    if (cutPoints.length === 0) return [];
    const rangeStart = timelineMode === "trim_keep" ? trimStart : 0;
    const rangeEnd = timelineMode === "trim_keep" ? trimEnd : safeDur;
    return buildTimelineClips(rangeStart, rangeEnd, cutPoints, deletedClips);
  }, [cutPoints, deletedClips, timelineMode, trimStart, trimEnd, safeDur]);

  const hasRazorCuts = razorClips.length > 1;
  const keptRazorCount = razorClips.filter((c) => !c.deleted).length;

  // Compute effective output duration
  const effectiveOutputDuration = useMemo(() => {
    let raw = safeDur;
    if (hasRazorCuts) {
      raw = razorClips
        .filter((c) => !c.deleted)
        .reduce((acc, c) => acc + (c.end - c.start), 0);
    } else if (timelineMode === "trim_keep") {
      raw = Math.max(0.1, trimEnd - trimStart);
    } else if (timelineMode === "cut_out_middle") {
      raw = Math.max(0.1, safeDur - Math.max(0, trimEnd - trimStart));
    }
    return Math.max(0.1, raw) / Math.max(0.1, playbackSpeed);
  }, [
    safeDur,
    hasRazorCuts,
    razorClips,
    timelineMode,
    trimStart,
    trimEnd,
    playbackSpeed,
  ]);

  // Split clip segments when in split_clips mode without custom razor cuts
  const splitSegments = useMemo(() => {
    if (timelineMode !== "split_clips" || hasRazorCuts) return [];
    if (
      splitPartsCount === 2 &&
      trimEnd > minGap &&
      trimEnd < safeDur - minGap
    ) {
      return [
        { start: 0, end: trimEnd, label: "PART 1" },
        { start: trimEnd, end: safeDur, label: "PART 2" },
      ];
    }
    const partDur = safeDur / splitPartsCount;
    return Array.from({ length: splitPartsCount }, (_, idx) => ({
      start: idx * partDur,
      end: Math.min(safeDur, (idx + 1) * partDur),
      label: `PART ${idx + 1}`,
    }));
  }, [timelineMode, hasRazorCuts, splitPartsCount, trimEnd, safeDur, minGap]);

  // Delete selected clip via Delete/Backspace key
  useEffect(() => {
    if (!selectedClipKey || !hasRazorCuts) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        onToggleDeleteClip(selectedClipKey);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedClipKey, hasRazorCuts, onToggleDeleteClip]);

  const hasOverlay = Boolean(overlayText.trim() || watermarkLabel.trim());
  const startPct = pct(trimStart);
  const endPct = pct(trimEnd);
  const playheadPct = pct(currentTime);

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const t = clientXToTime(e.clientX);
    if (activeTool === "razor") {
      e.preventDefault();
      onAddCut(t);
      onSeek(t);
      return;
    }
    onSeek(t);
    setDragTarget("playhead");
  };

  const handleSetInAtPlayhead = () => {
    if (timelineMode === "split_clips") {
      const clamped = Math.max(minGap, Math.min(safeDur - minGap, currentTime));
      onChangeTrimEnd(clamped);
      return;
    }
    const clamped = Math.max(0, Math.min(trimEnd - minGap, currentTime));
    onChangeTrimStart(Number(clamped.toFixed(2)));
  };

  const handleSetOutAtPlayhead = () => {
    const clamped = Math.min(safeDur, Math.max(trimStart + minGap, currentTime));
    onChangeTrimEnd(Number(clamped.toFixed(2)));
  };

  return (
    <div
      className="bg-zinc-950 border-2 border-zinc-800 rounded-xl overflow-hidden select-none"
      aria-label="Video Studio Multi-Track Timeline"
    >
      {/* Timeline Top Toolbar — Premiere Pro Tool Switcher + Razor Controls */}
      <div className="px-4 py-2.5 bg-zinc-900/95 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-mono font-bold uppercase text-white mr-1">
            <Film className="w-4 h-4 text-rose-400" />
            <span>TIMELINE</span>
          </div>

          {/* Premiere Pro Style Tool Switcher: Select (V) vs Razor/Scissors (C) */}
          <div
            className="flex items-center bg-black border border-zinc-700 rounded-lg p-0.5"
            role="group"
            aria-label="Timeline Editing Tools"
          >
            <button
              type="button"
              onClick={() => onSelectTool("select")}
              title="Selection / Scrub Tool (V) — Scrub playhead, drag handles, or select clips"
              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold uppercase flex items-center gap-1.5 cursor-pointer transition-colors ${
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
              onClick={() => onSelectTool("razor")}
              title="Razor / Scissors Tool (C) — Click anywhere on the timeline to add a cut"
              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold uppercase flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTool === "razor"
                  ? "bg-amber-400 text-black shadow-[0_0_10px_rgba(251,191,36,0.45)]"
                  : "text-zinc-300 hover:text-amber-300"
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>RAZOR CUT [C]</span>
            </button>
          </div>

          {/* Quick Cut at Playhead */}
          <button
            type="button"
            onClick={() => onAddCut(currentTime)}
            title="Add a razor cut right at the current playhead position"
            className="px-2.5 py-1 bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 hover:border-amber-400/60 rounded-lg text-[11px] font-mono font-bold text-amber-300 flex items-center gap-1 cursor-pointer"
          >
            <Scissors className="w-3 h-3" />
            <span>CUT AT PLAYHEAD</span>
          </button>

          {cutPoints.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedClipKey(null);
                onClearCuts();
              }}
              title="Remove all razor cuts"
              className="px-2 py-1 bg-zinc-950 hover:bg-red-950/60 border border-zinc-700 hover:border-red-500/60 rounded-lg text-[11px] font-mono font-bold text-zinc-300 hover:text-red-300 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>CLEAR CUTS ({cutPoints.length})</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-black border border-zinc-700 text-rose-400 font-bold tabular-nums">
            {formatPreciseTime(currentTime)} / {formatPreciseTime(safeDur)}
          </span>
          <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded tabular-nums">
            OUT: {formatPreciseTime(effectiveOutputDuration)}
            {playbackSpeed !== 1 ? ` (${playbackSpeed}x)` : ""}
            {reverseVideo ? " REV" : ""}
          </span>

          {timelineMode !== "split_clips" && (
            <>
              <button
                type="button"
                onClick={handleSetInAtPlayhead}
                title="Set In / Start point at playhead (Shortcut: I)"
                className="px-2 py-1 bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 rounded text-[10px] font-mono font-bold text-zinc-200 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <CornerDownRight className="w-3 h-3 text-emerald-400" />
                <span>IN [I]</span>
              </button>
              <button
                type="button"
                onClick={handleSetOutAtPlayhead}
                title="Set Out / End point at playhead (Shortcut: O)"
                className="px-2 py-1 bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 rounded text-[10px] font-mono font-bold text-zinc-200 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <CornerDownLeft className="w-3 h-3 text-rose-400" />
                <span>OUT [O]</span>
              </button>
            </>
          )}

          {/* Timeline Zoom Controls */}
          <div className="flex items-center bg-black border border-zinc-800 rounded p-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => (z === 4 ? 2 : 1))}
              disabled={zoom === 1}
              title="Zoom Out Timeline"
              className="p-1 text-zinc-400 hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[10px] font-mono font-bold text-zinc-300 tabular-nums">
              {zoom}x
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => (z === 1 ? 2 : 4))}
              disabled={zoom === 4}
              title="Zoom In Timeline"
              className="p-1 text-zinc-400 hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Razor Mode Instruction Banner */}
      {activeTool === "razor" && (
        <div className="px-4 py-1.5 bg-amber-400/15 border-b border-amber-400/40 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-amber-200">
          <span className="flex items-center gap-1.5 font-bold">
            <Scissors className="w-3.5 h-3.5 text-amber-400" />
            RAZOR TOOL ACTIVE — Click anywhere on the timeline below to slice the video into clips.
          </span>
          <button
            type="button"
            onClick={() => onSelectTool("select")}
            className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-black/60 border border-amber-400/50 text-amber-300 hover:bg-amber-400 hover:text-black cursor-pointer"
          >
            DONE (SWITCH TO SELECT)
          </button>
        </div>
      )}

      {/* Main Timeline Grid: Track Headers + Scrollable Tracks */}
      <div className="flex bg-black">
        {/* Left Fixed Track Labels Column */}
        <div className="w-20 sm:w-24 shrink-0 border-r border-zinc-800 bg-zinc-950 flex flex-col">
          <div className="h-7 border-b border-zinc-800 px-2 flex items-center text-[9px] font-mono font-bold text-zinc-500 uppercase">
            TIME
          </div>
          <div className="h-20 border-b border-zinc-800/80 px-2 flex flex-col justify-center">
            <span className="text-[10px] font-mono font-bold text-white flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
              V1 VIDEO
            </span>
            <span className="text-[9px] font-mono text-zinc-500 uppercase">
              {hasRazorCuts
                ? `${keptRazorCount}/${razorClips.length} CLIPS`
                : timelineMode === "trim_keep"
                ? "TRIM"
                : timelineMode === "cut_out_middle"
                ? "CUT"
                : `${splitPartsCount} CLIPS`}
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleMute}
            title="Click to mute/unmute audio track"
            className="h-10 border-b border-zinc-800/80 px-2 flex items-center justify-between text-left hover:bg-zinc-900 transition-colors cursor-pointer"
          >
            <span className="text-[10px] font-mono font-bold text-zinc-200 flex items-center gap-1">
              {muteAudio ? (
                <VolumeX className="w-3 h-3 text-red-400" />
              ) : (
                <Volume2 className="w-3 h-3 text-emerald-400" />
              )}
              <span>A1</span>
            </span>
            <span
              className={`text-[9px] font-mono font-bold tabular-nums ${
                muteAudio ? "text-red-400" : "text-emerald-400"
              }`}
            >
              {muteAudio ? "OFF" : `${volumePct}%`}
            </span>
          </button>
          <div className="h-9 px-2 flex items-center justify-between">
            <span className="text-[10px] font-mono font-bold text-zinc-400 flex items-center gap-1">
              {overlayText.trim() ? (
                <Type className="w-3 h-3 text-sky-400" />
              ) : (
                <Stamp className="w-3 h-3 text-zinc-500" />
              )}
              <span>T1 FX</span>
            </span>
            <span className="text-[9px] font-mono text-zinc-500">
              {hasOverlay ? "ON" : "—"}
            </span>
          </div>
        </div>

        {/* Right Scrollable Multi-Track Canvas */}
        <div className="flex-1 overflow-x-auto relative">
          <div
            ref={trackContainerRef}
            style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
            className={`relative ${
              activeTool === "razor" ? "cursor-crosshair" : ""
            }`}
            onPointerMove={(e) => {
              if (!dragTarget) {
                setHoverTime(clientXToTime(e.clientX));
              }
            }}
            onPointerLeave={() => setHoverTime(null)}
          >
            {/* Timecode Ruler */}
            <div
              onPointerDown={(e) => {
                e.preventDefault();
                const t = clientXToTime(e.clientX);
                onSeek(t);
                setDragTarget("playhead");
              }}
              className="h-7 border-b border-zinc-800 bg-zinc-950/80 relative cursor-ew-resize"
            >
              {ticks.map((tk, idx) => (
                <div
                  key={`${tk.time}-${idx}`}
                  style={{ left: `${pct(tk.time)}%` }}
                  className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                >
                  <span className="text-[9px] font-mono text-zinc-400 pl-1 pt-0.5 tabular-nums whitespace-nowrap">
                    {formatRulerTime(tk.time)}
                  </span>
                  <div className="w-px h-2 bg-zinc-700" />
                </div>
              ))}
            </div>

            {/* V1: Video Filmstrip Track + Clips + Handles */}
            <div
              onPointerDown={handleTrackPointerDown}
              className={`h-20 border-b border-zinc-800/80 relative bg-zinc-950 overflow-hidden ${
                activeTool === "razor" ? "cursor-crosshair" : "cursor-pointer"
              }`}
            >
              {/* Filmstrip Frames */}
              <div className="absolute inset-y-1 inset-x-0 flex overflow-hidden rounded-sm bg-zinc-900">
                {thumbnails.length > 0 ? (
                  thumbnails.map((src, idx) => (
                    <img
                      key={idx}
                      src={src}
                      alt=""
                      draggable={false}
                      className="h-full flex-1 object-cover border-r border-black/40 last:border-r-0 opacity-90 pointer-events-none"
                    />
                  ))
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-zinc-500 uppercase tracking-wider">
                    {isLoadingThumbs
                      ? "GENERATING FILMSTRIP PREVIEW..."
                      : "VIDEO TRACK V1 READY"}
                  </div>
                )}
              </div>

              {/* Trim Keep outer dimming (still active with razor cuts!) */}
              {timelineMode === "trim_keep" && (
                <>
                  <div
                    style={{ left: 0, width: `${startPct}%` }}
                    className="absolute inset-y-0 bg-black/75 pointer-events-none z-10"
                  />
                  <div
                    style={{ left: `${endPct}%`, right: 0 }}
                    className="absolute inset-y-0 bg-black/75 pointer-events-none z-10"
                  />
                </>
              )}

              {/* RAZOR CLIPS OVERLAY (when user added >= 1 cut with Scissors) */}
              {hasRazorCuts ? (
                <>
                  {razorClips.map((clip) => {
                    const left = pct(clip.start);
                    const width = Math.max(0.8, pct(clip.end) - left);
                    const isSelected = selectedClipKey === clip.key;
                    return (
                      <div
                        key={clip.key}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        onPointerDown={(e) => {
                          if (activeTool === "razor") {
                            // Let razor click slice this clip at exact pointer X
                            return;
                          }
                          e.stopPropagation();
                          setSelectedClipKey(clip.key);
                          onSeek(clientXToTime(e.clientX));
                        }}
                        className={`absolute inset-y-0.5 z-10 border-2 transition-colors flex flex-col justify-between p-1 overflow-hidden ${
                          clip.deleted
                            ? "bg-red-950/75 border-red-500/80"
                            : isSelected
                            ? "bg-emerald-400/15 border-white"
                            : "bg-emerald-400/5 border-emerald-400/80 hover:bg-emerald-400/15"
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
                                onToggleDeleteClip(clip.key);
                              }}
                              title={
                                clip.deleted
                                  ? "Restore this clip"
                                  : "Cut out / delete this clip from export"
                              }
                              className={`p-0.5 rounded border cursor-pointer shrink-0 ${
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
                        <span className="text-[9px] font-mono font-bold text-white/90 bg-black/70 px-1 rounded self-start tabular-nums">
                          {clip.deleted
                            ? "CUT OUT"
                            : `${(clip.end - clip.start).toFixed(1)}s`}
                        </span>
                      </div>
                    );
                  })}

                  {/* Vertical Razor Cut Dividers (click X to rejoin) */}
                  {cutPoints.map((cutSec) => (
                    <div
                      key={cutSec}
                      style={{ left: `${pct(cutSec)}%` }}
                      className="absolute top-0 bottom-0 z-20 pointer-events-none"
                    >
                      <div className="w-0.5 h-full bg-amber-400 -translate-x-1/2 shadow-[0_0_6px_rgba(251,191,36,0.9)]" />
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveCut(cutSec);
                        }}
                        title={`Remove cut at ${formatPreciseTime(cutSec)} (rejoin clips)`}
                        className="pointer-events-auto absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-amber-400 hover:bg-red-500 text-black hover:text-white border border-black flex items-center justify-center cursor-pointer shadow"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </>
              ) : timelineMode === "trim_keep" ? (
                <>
                  <div
                    style={{
                      left: `${startPct}%`,
                      width: `${Math.max(0.5, endPct - startPct)}%`,
                    }}
                    className="absolute inset-y-0.5 border-y-2 border-emerald-400 bg-emerald-400/5 pointer-events-none z-10"
                  />
                </>
              ) : timelineMode === "cut_out_middle" ? (
                <>
                  <div
                    style={{
                      left: `${startPct}%`,
                      width: `${Math.max(0.5, endPct - startPct)}%`,
                    }}
                    className="absolute inset-y-0.5 bg-red-600/45 border-y-2 border-red-500 flex items-center justify-center pointer-events-none overflow-hidden z-10"
                  >
                    <span className="px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-mono font-bold text-red-300 uppercase flex items-center gap-1 whitespace-nowrap">
                      <Scissors className="w-2.5 h-2.5" />
                      CUT OUT
                    </span>
                  </div>
                </>
              ) : (
                <>
                  {splitSegments.map((seg, i) => {
                    const left = pct(seg.start);
                    const width = Math.max(1, pct(seg.end) - left);
                    return (
                      <div
                        key={seg.label}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        className={`absolute inset-y-0.5 border-2 pointer-events-none flex items-end p-1 z-10 ${
                          i % 2 === 0
                            ? "border-amber-400/90 bg-amber-400/10"
                            : "border-sky-400/90 bg-sky-400/10"
                        }`}
                      >
                        <span className="px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-mono font-bold text-white uppercase">
                          {seg.label} ({formatPreciseTime(seg.end - seg.start)})
                        </span>
                      </div>
                    );
                  })}
                  {splitPartsCount === 2 && (
                    <div
                      role="slider"
                      aria-label="Split Point Handle"
                      aria-valuemin={0}
                      aria-valuemax={safeDur}
                      aria-valuenow={trimEnd}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        setDragTarget("splitPoint");
                      }}
                      style={{ left: `calc(${endPct}% - 7px)` }}
                      title={`Split Point: ${formatPreciseTime(trimEnd)} (drag to move)`}
                      className="absolute inset-y-0 w-3.5 bg-amber-400 hover:bg-amber-300 border border-black cursor-ew-resize flex items-center justify-center z-20 shadow"
                    >
                      <div className="w-0.5 h-6 bg-black rounded-full" />
                    </div>
                  )}
                </>
              )}

              {/* Draggable IN / OUT Handles for trim_keep & cut_out_middle */}
              {(timelineMode === "trim_keep" ||
                (timelineMode === "cut_out_middle" && !hasRazorCuts)) && (
                <>
                  <div
                    role="slider"
                    aria-label="Start Handle"
                    aria-valuemin={0}
                    aria-valuemax={safeDur}
                    aria-valuenow={trimStart}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      setDragTarget("trimStart");
                    }}
                    style={{ left: `calc(${startPct}% - 7px)` }}
                    title={`Start: ${formatPreciseTime(trimStart)} (drag to trim)`}
                    className={`absolute inset-y-0 w-3.5 border border-black rounded-l cursor-ew-resize flex items-center justify-center z-20 shadow ${
                      timelineMode === "cut_out_middle"
                        ? "bg-red-500 hover:bg-red-400"
                        : "bg-emerald-400 hover:bg-emerald-300"
                    }`}
                  >
                    <div
                      className={`w-0.5 h-6 rounded-full ${
                        timelineMode === "cut_out_middle"
                          ? "bg-white"
                          : "bg-black"
                      }`}
                    />
                  </div>
                  <div
                    role="slider"
                    aria-label="End Handle"
                    aria-valuemin={0}
                    aria-valuemax={safeDur}
                    aria-valuenow={trimEnd}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      setDragTarget("trimEnd");
                    }}
                    style={{ left: `calc(${endPct}% - 7px)` }}
                    title={`End: ${formatPreciseTime(trimEnd)} (drag to trim)`}
                    className={`absolute inset-y-0 w-3.5 border border-black rounded-r cursor-ew-resize flex items-center justify-center z-20 shadow ${
                      timelineMode === "cut_out_middle"
                        ? "bg-red-500 hover:bg-red-400"
                        : "bg-emerald-400 hover:bg-emerald-300"
                    }`}
                  >
                    <div
                      className={`w-0.5 h-6 rounded-full ${
                        timelineMode === "cut_out_middle"
                          ? "bg-white"
                          : "bg-black"
                      }`}
                    />
                  </div>
                </>
              )}
            </div>

            {/* A1: Audio Track Bar (mirrors razor cuts & deletions visually) */}
            <div
              onPointerDown={handleTrackPointerDown}
              className={`h-10 border-b border-zinc-800/80 relative bg-zinc-950/70 px-0.5 py-1.5 ${
                activeTool === "razor" ? "cursor-crosshair" : "cursor-pointer"
              }`}
            >
              <div
                className={`h-full w-full rounded border flex items-center px-2.5 overflow-hidden ${
                  muteAudio
                    ? "bg-red-950/35 border-red-500/40 text-red-300"
                    : "bg-emerald-950/40 border-emerald-500/40 text-emerald-300"
                }`}
              >
                {muteAudio ? (
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider">
                    AUDIO TRACK MUTED / STRIPPED ON EXPORT
                  </span>
                ) : (
                  <div className="w-full flex items-center justify-between gap-2">
                    <div className="flex-1 flex items-center gap-[3px] h-4 overflow-hidden opacity-75">
                      {Array.from({ length: 48 }).map((_, i) => {
                        const wave =
                          28 +
                          Math.round(
                            Math.abs(Math.sin(i * 0.72) * Math.cos(i * 0.31)) *
                              Math.min(72, (volumePct / 100) * 52)
                          );
                        return (
                          <span
                            key={i}
                            style={{ height: `${Math.min(100, wave)}%` }}
                            className="flex-1 bg-emerald-400/80 rounded-full min-w-[2px]"
                          />
                        );
                      })}
                    </div>
                    <span className="text-[10px] font-mono font-bold shrink-0 tabular-nums">
                      GAIN {volumePct}%
                    </span>
                  </div>
                )}
              </div>

              {/* Mirror deleted clips & cut lines on Audio Track */}
              {hasRazorCuts &&
                razorClips
                  .filter((c) => c.deleted)
                  .map((c) => (
                    <div
                      key={`aud-del-${c.key}`}
                      style={{
                        left: `${pct(c.start)}%`,
                        width: `${Math.max(0.8, pct(c.end) - pct(c.start))}%`,
                      }}
                      className="absolute inset-y-1 bg-red-950/80 border border-red-500/60 pointer-events-none"
                    />
                  ))}
              {cutPoints.map((cutSec) => (
                <div
                  key={`aud-cut-${cutSec}`}
                  style={{ left: `${pct(cutSec)}%` }}
                  className="absolute top-0 bottom-0 w-0.5 bg-amber-400/80 -translate-x-1/2 pointer-events-none"
                />
              ))}
            </div>

            {/* T1: Text Caption & Watermark Overlay Track */}
            <div
              onPointerDown={handleTrackPointerDown}
              className={`h-9 relative bg-zinc-950/50 px-0.5 py-1.5 ${
                activeTool === "razor" ? "cursor-crosshair" : "cursor-pointer"
              }`}
            >
              {hasOverlay ? (
                <div className="h-full w-full rounded bg-sky-500/15 border border-sky-400/50 px-2.5 flex items-center gap-2 text-[10px] font-mono font-bold text-sky-300 truncate">
                  {overlayText.trim() && (
                    <span className="truncate">
                      CAPTION: &ldquo;{overlayText.trim()}&rdquo;
                    </span>
                  )}
                  {overlayText.trim() && watermarkLabel.trim() && (
                    <span className="text-zinc-500">•</span>
                  )}
                  {watermarkLabel.trim() && (
                    <span className="truncate text-rose-300">
                      WM: {watermarkLabel.trim()}
                    </span>
                  )}
                </div>
              ) : (
                <div className="h-full w-full rounded border border-dashed border-zinc-800/80 px-2.5 flex items-center text-[10px] font-mono text-zinc-600">
                  No text caption or watermark overlay active
                </div>
              )}
            </div>

            {/* Hover Razor Blade Guide Line (Premiere Pro style) */}
            {hoverTime !== null && !dragTarget && activeTool === "razor" && (
              <div
                style={{ left: `${pct(hoverTime)}%` }}
                className="absolute top-0 bottom-0 z-30 pointer-events-none"
              >
                <div className="w-0.5 h-full bg-amber-400 border-l border-dashed border-amber-200 -translate-x-1/2" />
                <div className="absolute top-1 left-1.5 px-1.5 py-0.5 rounded bg-amber-400 text-black text-[9px] font-mono font-bold whitespace-nowrap shadow flex items-center gap-1">
                  <Scissors className="w-2.5 h-2.5" />
                  <span>{formatPreciseTime(hoverTime)}</span>
                </div>
              </div>
            )}

            {/* Master Playhead Needle spanning Ruler + All Tracks */}
            <div
              style={{ left: `${playheadPct}%` }}
              className="absolute top-0 bottom-0 z-30 pointer-events-none"
            >
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  setDragTarget("playhead");
                }}
                title="Drag playhead to scrub timeline"
                className="pointer-events-auto -translate-x-1/2 w-3.5 h-3.5 bg-white border-2 border-rose-500 rotate-45 -mt-0.5 cursor-ew-resize shadow"
              />
              <div className="w-0.5 bg-rose-400 h-full -translate-x-1/2 shadow-[0_0_8px_rgba(251,113,133,0.85)]" />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Status & Clip Strip Legend */}
      <div className="px-4 py-2 bg-zinc-950 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-zinc-400 tabular-nums">
        <div className="flex flex-wrap items-center gap-3">
          {hasRazorCuts ? (
            <span>
              RAZOR CLIPS:{" "}
              <strong className="text-emerald-400">
                {keptRazorCount} KEPT
              </strong>
              {razorClips.length - keptRazorCount > 0 && (
                <>
                  {" "}
                  •{" "}
                  <strong className="text-red-400">
                    {razorClips.length - keptRazorCount} CUT OUT
                  </strong>
                </>
              )}{" "}
              <span className="text-zinc-500">
                (Switch to SELECT [V] &amp; click trash icon on any clip to cut it out)
              </span>
            </span>
          ) : timelineMode === "split_clips" ? (
            <span>
              SPLIT MODE:{" "}
              <strong className="text-amber-300">
                {splitPartsCount} CLIPS
              </strong>
              {splitPartsCount === 2
                ? ` • CUT AT ${formatPreciseTime(trimEnd)}`
                : " (EQUAL PARTS)"}
            </span>
          ) : (
            <>
              <span>
                {timelineMode === "cut_out_middle" ? "CUT START:" : "IN:"}{" "}
                <strong className="text-white">
                  {formatPreciseTime(trimStart)}
                </strong>
              </span>
              <span>
                {timelineMode === "cut_out_middle" ? "CUT END:" : "OUT:"}{" "}
                <strong className="text-white">
                  {formatPreciseTime(trimEnd)}
                </strong>
              </span>
            </>
          )}
        </div>
        <span className="text-zinc-500 hidden lg:inline">
          [V] SELECT • [C] RAZOR SCISSORS • [SPACE] PLAY/PAUSE • [I/O] IN/OUT
        </span>
      </div>
    </div>
  );
}
