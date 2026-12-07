/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface TimelineClip {
  key: string;
  index: number;
  start: number;
  end: number;
  deleted: boolean;
}

const MIN_GAP = 0.08;

export function makeClipKey(start: number, end: number): string {
  return `${start.toFixed(2)}_${end.toFixed(2)}`;
}

/**
 * Adds a cut timestamp into a sorted, deduplicated cut list.
 * Returns null if the cut is too close to the boundaries or an existing cut.
 */
export function addCutPoint(
  cutPoints: number[],
  timeSec: number,
  rangeStart: number,
  rangeEnd: number
): number[] | null {
  const t = Number(timeSec.toFixed(2));
  if (t <= rangeStart + MIN_GAP || t >= rangeEnd - MIN_GAP) {
    return null;
  }
  for (const existing of cutPoints) {
    if (Math.abs(existing - t) < MIN_GAP) {
      return null;
    }
  }
  return [...cutPoints, t].sort((a, b) => a - b);
}

/**
 * Builds ordered clips from [rangeStart, rangeEnd] split by cutPoints.
 */
export function buildTimelineClips(
  rangeStart: number,
  rangeEnd: number,
  cutPoints: number[],
  deletedMap: Record<string, boolean>
): TimelineClip[] {
  const safeStart = Math.max(0, rangeStart);
  const safeEnd = Math.max(safeStart + 0.05, rangeEnd);

  const validCuts = [...cutPoints]
    .filter((c) => c > safeStart + MIN_GAP && c < safeEnd - MIN_GAP)
    .sort((a, b) => a - b);

  const boundaries = [safeStart, ...validCuts, safeEnd];
  const clips: TimelineClip[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end - start < 0.02) continue;
    const key = makeClipKey(start, end);
    clips.push({
      key,
      index: clips.length,
      start,
      end,
      deleted: Boolean(deletedMap[key]),
    });
  }

  return clips;
}

/**
 * Returns only the kept (non-deleted) segments for playback and export.
 */
export function getKeptSegments(
  rangeStart: number,
  rangeEnd: number,
  cutPoints: number[],
  deletedMap: Record<string, boolean>
): { start: number; end: number }[] {
  const clips = buildTimelineClips(rangeStart, rangeEnd, cutPoints, deletedMap);
  const kept = clips
    .filter((c) => !c.deleted)
    .map((c) => ({ start: c.start, end: c.end }));
  return kept;
}
