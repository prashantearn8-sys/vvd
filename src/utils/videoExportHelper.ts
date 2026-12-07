/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type DesiredVideoContainer = "mp4" | "webm";

export interface SafeRecorderResult {
  recorder: MediaRecorder;
  mimeType: string;
  baseMime: "video/mp4" | "video/webm";
  ext: "mp4" | "webm";
  fellBackFromMp4: boolean;
}

/**
 * Waits until an HTMLVideoElement has decoded at least the current frame (readyState >= 2).
 * Never hangs indefinitely thanks to an explicit timeout and error listeners.
 */
export function waitForVideoReady(
  video: HTMLVideoElement,
  timeoutMs = 15000
): Promise<void> {
  if (video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("canplay", onReady);
      video.removeEventListener("error", onError);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          "Could not decode this video in the browser. Try converting it to MP4 (H.264) or WebM."
        )
      );
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      if (video.readyState >= 1) {
        resolve();
      } else {
        reject(new Error("Timed out waiting for video to load."));
      }
    }, timeoutMs);

    video.addEventListener("loadeddata", onReady);
    video.addEventListener("canplay", onReady);
    video.addEventListener("error", onError);
    try {
      video.load();
    } catch {
      // Ignore load() errors on already-loading elements
    }
  });
}

/**
 * Safely seeks a video element to targetSec.
 * Prevents the classic browser deadlock where setting currentTime === video.currentTime
 * (especially at 0.0s) never fires a "seeked" event.
 */
export function seekVideoSafely(
  video: HTMLVideoElement,
  targetSec: number,
  timeoutMs = 1800
): Promise<void> {
  const dur =
    Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : Math.max(0, targetSec);
  const clamped = Math.max(0, Math.min(dur, targetSec));

  if (Math.abs(video.currentTime - clamped) < 0.015 && video.readyState >= 2) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener("seeked", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    video.addEventListener("seeked", finish);
    try {
      video.currentTime = clamped;
    } catch {
      finish();
    }
  });
}

/**
 * Safely creates a MediaRecorder for a canvas+optional-audio MediaStream.
 * Negotiates codecs that actually support the stream's audio/video tracks and
 * ensures the returned ext & baseMime always match the real container format
 * (never saving WebM bytes inside a corrupt .mp4 file).
 */
export function createSafeMediaRecorder(
  stream: MediaStream,
  desiredFormat: DesiredVideoContainer,
  videoBitsPerSecond = 3_500_000
): SafeRecorderResult {
  if (typeof MediaRecorder === "undefined") {
    throw new Error(
      "Your browser does not support MediaRecorder video encoding. Please use Chrome, Edge, Firefox, or Safari 14.5+, or export as GIF."
    );
  }

  const hasAudio = stream.getAudioTracks().length > 0;

  const mp4Candidates = hasAudio
    ? [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4;codecs=avc1,mp4a",
        "video/mp4",
      ]
    : ["video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/mp4"];

  const webmCandidates = hasAudio
    ? [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
      ]
    : [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
      ];

  const orderedCandidates =
    desiredFormat === "mp4"
      ? [...mp4Candidates, ...webmCandidates]
      : [...webmCandidates, ...mp4Candidates];

  let recorder: MediaRecorder | null = null;
  let chosenMime = "";

  for (const candidate of orderedCandidates) {
    let supported = false;
    try {
      supported = MediaRecorder.isTypeSupported(candidate);
    } catch {
      supported = false;
    }
    if (!supported) continue;

    try {
      recorder = new MediaRecorder(stream, {
        mimeType: candidate,
        videoBitsPerSecond,
      });
      chosenMime = recorder.mimeType || candidate;
      break;
    } catch {
      // Try next codec candidate
    }
  }

  if (!recorder) {
    try {
      recorder = new MediaRecorder(stream, { videoBitsPerSecond });
      chosenMime = recorder.mimeType || "video/webm";
    } catch {
      recorder = new MediaRecorder(stream);
      chosenMime = recorder.mimeType || "video/webm";
    }
  }

  const lower = chosenMime.toLowerCase();
  const isMp4 = lower.includes("mp4");
  const baseMime: "video/mp4" | "video/webm" = isMp4
    ? "video/mp4"
    : "video/webm";
  const ext: "mp4" | "webm" = isMp4 ? "mp4" : "webm";

  return {
    recorder,
    mimeType: chosenMime || baseMime,
    baseMime,
    ext,
    fellBackFromMp4: desiredFormat === "mp4" && !isMp4,
  };
}

/**
 * Extracts evenly spaced thumbnail data URLs from a video URL for timeline filmstrip rendering.
 */
export async function extractFilmstripThumbnails(
  videoUrl: string,
  count = 12,
  thumbWidth = 140,
  signal?: { cancelled: boolean }
): Promise<string[]> {
  const video = document.createElement("video");
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";

  try {
    await waitForVideoReady(video, 10000);
    if (signal?.cancelled) return [];

    const dur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : 0;
    if (dur <= 0) return [];

    const aspect =
      (video.videoHeight || 720) / Math.max(1, video.videoWidth || 1280);
    const thumbHeight = Math.max(40, Math.round(thumbWidth * aspect));

    const canvas = document.createElement("canvas");
    canvas.width = thumbWidth;
    canvas.height = thumbHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];

    const thumbs: string[] = [];
    const safeCount = Math.max(4, Math.min(20, count));

    for (let i = 0; i < safeCount; i++) {
      if (signal?.cancelled) return thumbs;
      const ratio = (i + 0.5) / safeCount;
      const t = Math.min(Math.max(0, dur * ratio), Math.max(0, dur - 0.05));
      await seekVideoSafely(video, t, 1200);
      if (signal?.cancelled) return thumbs;
      ctx.drawImage(video, 0, 0, thumbWidth, thumbHeight);
      thumbs.push(canvas.toDataURL("image/jpeg", 0.65));
    }

    return thumbs;
  } catch {
    return [];
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
}
