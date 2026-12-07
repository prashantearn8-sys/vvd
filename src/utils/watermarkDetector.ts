/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface DetectedWatermarkBox {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  w: number; // normalized 0..1
  h: number; // normalized 0..1
  scope: "all" | "current";
  reason: "repeating_overlay" | "colored_stamp" | "faint_stamp" | "corner_logo";
}

export interface AutoDetectResult {
  boxes: DetectedWatermarkBox[];
  suggestedLightnessCutoff?: number;
  suggestedTintTolerance?: number;
  summary: string;
}

interface RawRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixelCount: number;
  score: number;
}

function downscaleCanvasToImageData(
  canvas: HTMLCanvasElement,
  targetW: number,
  targetH: number
): ImageData {
  const tmp = document.createElement("canvas");
  tmp.width = targetW;
  tmp.height = targetH;
  const ctx = tmp.getContext("2d")!;
  ctx.drawImage(canvas, 0, 0, targetW, targetH);
  const imgData = ctx.getImageData(0, 0, targetW, targetH);
  tmp.width = 0;
  tmp.height = 0;
  return imgData;
}

function estimateLocalBgLum(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cellSize: number = 24
): Float32Array {
  const cols = Math.max(1, Math.ceil(w / cellSize));
  const rows = Math.max(1, Math.ceil(h / cellSize));
  const grid = new Float32Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const y0 = r * cellSize;
    const y1 = Math.min(h, y0 + cellSize);
    for (let c = 0; c < cols; c++) {
      const x0 = c * cellSize;
      const x1 = Math.min(w, x0 + cellSize);
      const lums: number[] = [];
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const idx = (y * w + x) * 4;
          lums.push(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
        }
      }
      lums.sort((a, b) => a - b);
      grid[r * cols + c] = lums[Math.min(lums.length - 1, Math.floor(lums.length * 0.85))] ?? 255;
    }
  }

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(rows - 1, Math.floor(y / cellSize));
    for (let x = 0; x < w; x++) {
      const gx = Math.min(cols - 1, Math.floor(x / cellSize));
      out[y * w + x] = grid[gy * cols + gx];
    }
  }
  return out;
}

function dilateBinary(src: Uint8Array, w: number, h: number, radiusX: number, radiusY: number): Uint8Array {
  // Separable 1D horizontal + vertical dilation for fast O(w*h) closing
  const horiz = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let count = 0;
    for (let x = 0; x < Math.min(w, radiusX + 1); x++) {
      if (src[row + x]) count++;
    }
    for (let x = 0; x < w; x++) {
      if (count > 0) horiz[row + x] = 1;
      const outIdx = x - radiusX;
      if (outIdx >= 0 && src[row + outIdx]) count--;
      const inIdx = x + radiusX + 1;
      if (inIdx < w && src[row + inIdx]) count++;
    }
  }

  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(h, radiusY + 1); y++) {
      if (horiz[y * w + x]) count++;
    }
    for (let y = 0; y < h; y++) {
      if (count > 0) out[y * w + x] = 1;
      const outY = y - radiusY;
      if (outY >= 0 && horiz[outY * w + x]) count--;
      const inY = y + radiusY + 1;
      if (inY < h && horiz[inY * w + x]) count++;
    }
  }
  return out;
}

function extractConnectedBoxes(
  binary: Uint8Array,
  rawMask: Uint8Array,
  w: number,
  h: number,
  minRawPixels: number
): RawRect[] {
  const visited = new Uint8Array(w * h);
  const rects: RawRect[] = [];
  const queue = new Int32Array(w * h);

  for (let i = 0; i < w * h; i++) {
    if (!binary[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;

    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let rawCount = 0;

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (rawMask[idx]) {
        rawCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      if (x > 0 && binary[idx - 1] && !visited[idx - 1]) {
        visited[idx - 1] = 1;
        queue[tail++] = idx - 1;
      }
      if (x < w - 1 && binary[idx + 1] && !visited[idx + 1]) {
        visited[idx + 1] = 1;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && binary[idx - w] && !visited[idx - w]) {
        visited[idx - w] = 1;
        queue[tail++] = idx - w;
      }
      if (y < h - 1 && binary[idx + w] && !visited[idx + w]) {
        visited[idx + w] = 1;
        queue[tail++] = idx + w;
      }
    }

    if (rawCount >= minRawPixels && maxX > minX && maxY > minY) {
      const boxArea = Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
      const density = rawCount / boxArea;
      rects.push({
        minX,
        minY,
        maxX,
        maxY,
        pixelCount: rawCount,
        score: rawCount * (0.4 + Math.min(1, density * 2.5)),
      });
    }
  }

  return rects;
}

function mergeNearbyBoxes(boxes: DetectedWatermarkBox[], gap: number = 0.018): DetectedWatermarkBox[] {
  const list = boxes.map((b) => ({ ...b }));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const overlapX = a.x - gap <= b.x + b.w && b.x - gap <= a.x + a.w;
        const overlapY = a.y - gap <= b.y + b.h && b.y - gap <= a.y + a.h;
        if (overlapX && overlapY) {
          const x1 = Math.min(a.x, b.x);
          const y1 = Math.min(a.y, b.y);
          const x2 = Math.max(a.x + a.w, b.x + b.w);
          const y2 = Math.max(a.y + a.h, b.y + b.h);
          list[i] = {
            ...a,
            x: x1,
            y: y1,
            w: x2 - x1,
            h: y2 - y1,
          };
          list.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }
  return list;
}

function padNormalizedBox(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  w: number,
  h: number,
  padFrac: number,
  scope: "all" | "current",
  reason: DetectedWatermarkBox["reason"]
): DetectedWatermarkBox {
  const x1 = Math.max(0, minX / w - padFrac);
  const y1 = Math.max(0, minY / h - padFrac);
  const x2 = Math.min(1, (maxX + 1) / w + padFrac);
  const y2 = Math.min(1, (maxY + 1) / h + padFrac);
  return {
    x: x1,
    y: y1,
    w: Math.max(0.015, x2 - x1),
    h: Math.max(0.015, y2 - y1),
    scope,
    reason,
  };
}

/**
 * Multi-strategy local watermark detector:
 * 1) Multi-page / bulk repeating overlay detector (catches identical stamps/logos across pages/images)
 * 2) Document semi-transparent & colored stamp detector (catches diagonal CONFIDENTIAL / DRAFT stamps)
 * 3) Photo corner/edge crisp logo & translucent watermark detector (catches camera/stock badges)
 */
export function autoDetectWatermarks(
  canvases: HTMLCanvasElement[],
  currentPageIdx: number,
  fileType: "pdf" | "image"
): AutoDetectResult {
  const activeCanvas = canvases[currentPageIdx] || canvases[0];
  if (!activeCanvas || activeCanvas.width === 0 || activeCanvas.height === 0) {
    return { boxes: [], summary: "No active page or image available to scan." };
  }

  const aspect = activeCanvas.height / Math.max(1, activeCanvas.width);
  const analysisW = 340;
  const analysisH = Math.max(80, Math.min(640, Math.round(analysisW * aspect)));
  const totalPixels = analysisW * analysisH;

  // ---------------------------------------------------------------------------
  // STRATEGY 1: Cross-Page / Cross-Image Repeating Static Overlay Detection
  // ---------------------------------------------------------------------------
  if (canvases.length >= 2) {
    const sampleIndices: number[] = [];
    const maxSamples = Math.min(canvases.length, 6);
    for (let i = 0; i < maxSamples; i++) {
      const idx = Math.floor((i * (canvases.length - 1)) / Math.max(1, maxSamples - 1));
      if (!sampleIndices.includes(idx)) sampleIndices.push(idx);
    }

    const sampledData = sampleIndices.map((idx) =>
      downscaleCanvasToImageData(canvases[idx], analysisW, analysisH).data
    );
    const sampledBgs = sampledData.map((d) => estimateLocalBgLum(d, analysisW, analysisH, 24));
    const n = sampledData.length;

    const repeatMask = new Uint8Array(totalPixels);
    let repeatPixelCount = 0;
    let sumLum = 0;
    let sumSat = 0;

    for (let p = 0; p < totalPixels; p++) {
      const idx4 = p * 4;
      let nonBgCount = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let rMin = 255;
      let rMax = 0;
      let gMin = 255;
      let gMax = 0;
      let bMin = 255;
      let bMax = 0;
      let satAvg = 0;
      let lumAvg = 0;

      for (let s = 0; s < n; s++) {
        const d = sampledData[s];
        const r = d[idx4];
        const g = d[idx4 + 1];
        const b = d[idx4 + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const bgLum = sampledBgs[s][p];

        const differsFromBg = Math.abs(bgLum - lum) >= 12 || sat >= 18;
        if (differsFromBg) nonBgCount++;

        rSum += r;
        gSum += g;
        bSum += b;
        lumAvg += lum;
        satAvg += sat;
        if (r < rMin) rMin = r;
        if (r > rMax) rMax = r;
        if (g < gMin) gMin = g;
        if (g > gMax) gMax = g;
        if (b < bMin) bMin = b;
        if (b > bMax) bMax = b;
      }

      const spread = Math.max(rMax - rMin, gMax - gMin, bMax - bMin);
      const meanLum = lumAvg / n;
      const meanSat = satAvg / n;

      // Pixel repeats across >= 65% of pages with tight color consistency
      const requiredMatches = n === 2 ? 2 : Math.ceil(n * 0.65);
      if (nonBgCount >= requiredMatches && spread <= 26) {
        // Ignore pure white paper margin or uniform solid background
        if (meanLum < 244 || meanSat > 15) {
          repeatMask[p] = 1;
          repeatPixelCount++;
          sumLum += meanLum;
          sumSat += meanSat;
        }
      }
    }

    if (repeatPixelCount >= 35 && repeatPixelCount < totalPixels * 0.65) {
      const closed = dilateBinary(repeatMask, analysisW, analysisH, 7, 7);
      const rects = extractConnectedBoxes(closed, repeatMask, analysisW, analysisH, 24)
        .filter((r) => {
          const areaFrac = ((r.maxX - r.minX + 1) * (r.maxY - r.minY + 1)) / totalPixels;
          return areaFrac >= 0.002 && areaFrac <= 0.72;
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);

      if (rects.length > 0) {
        const boxes = mergeNearbyBoxes(
          rects.map((r) =>
            padNormalizedBox(r.minX, r.minY, r.maxX, r.maxY, analysisW, analysisH, 0.012, "all", "repeating_overlay")
          ),
          0.02
        );
        const avgLum = sumLum / Math.max(1, repeatPixelCount);
        const avgSat = sumSat / Math.max(1, repeatPixelCount);
        return {
          boxes,
          suggestedLightnessCutoff: Math.max(120, Math.min(215, Math.round(avgLum - 22))),
          suggestedTintTolerance: Math.max(55, Math.min(165, Math.round(avgSat + 45))),
          summary: `Auto-detected ${boxes.length} repeating watermark region${boxes.length > 1 ? "s" : ""} across ${canvases.length} ${fileType === "pdf" ? "pages" : "images"}.`,
        };
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Analyze single active page / image
  // ---------------------------------------------------------------------------
  const imgData = downscaleCanvasToImageData(activeCanvas, analysisW, analysisH);
  const { data } = imgData;
  const bgLumArr = estimateLocalBgLum(data, analysisW, analysisH, 24);

  // Measure whether this looks like a light-paper document (mostly bright low-sat pixels)
  let brightPaperPixels = 0;
  for (let p = 0; p < totalPixels; p++) {
    const idx = p * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum > 210 && sat < 28) brightPaperPixels++;
  }
  const isDocumentLike = fileType === "pdf" || brightPaperPixels / totalPixels >= 0.52;

  // ---------------------------------------------------------------------------
  // STRATEGY 2: Document / PDF Faint Gray & Colored Stamp Detector
  // ---------------------------------------------------------------------------
  if (isDocumentLike) {
    const colorMask = new Uint8Array(totalPixels);
    const faintMask = new Uint8Array(totalPixels);
    let colorCount = 0;
    let faintCount = 0;
    let sumLum = 0;
    let sumSat = 0;

    for (let p = 0; p < totalPixels; p++) {
      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const bgLum = bgLumArr[p];

      // Colored semi-transparent / ink stamp (e.g., red/blue/green CONFIDENTIAL)
      if (sat >= 24 && lum >= 78 && lum <= bgLum - 10) {
        colorMask[p] = 1;
        colorCount++;
        sumLum += lum;
        sumSat += sat;
      } else if (sat < 24 && lum >= 132 && lum <= Math.min(238, bgLum - 12)) {
        // Faint translucent gray stamp (distinct from crisp dark body text < 110)
        faintMask[p] = 1;
        faintCount++;
      }
    }

    const candidates: DetectedWatermarkBox[] = [];

    if (colorCount >= 28) {
      const closedColor = dilateBinary(colorMask, analysisW, analysisH, 8, 8);
      const colorRects = extractConnectedBoxes(closedColor, colorMask, analysisW, analysisH, 24)
        .filter((r) => {
          const areaFrac = ((r.maxX - r.minX + 1) * (r.maxY - r.minY + 1)) / totalPixels;
          return areaFrac >= 0.0025 && areaFrac <= 0.78;
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      for (const r of colorRects) {
        candidates.push(
          padNormalizedBox(r.minX, r.minY, r.maxX, r.maxY, analysisW, analysisH, 0.012, "current", "colored_stamp")
        );
      }
    }

    if (candidates.length === 0 && faintCount >= 45) {
      const closedFaint = dilateBinary(faintMask, analysisW, analysisH, 8, 8);
      const faintRects = extractConnectedBoxes(closedFaint, faintMask, analysisW, analysisH, 36)
        .filter((r) => {
          const rw = r.maxX - r.minX + 1;
          const rh = r.maxY - r.minY + 1;
          const areaFrac = (rw * rh) / totalPixels;
          return areaFrac >= 0.006 && areaFrac <= 0.78;
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      for (const r of faintRects) {
        candidates.push(
          padNormalizedBox(r.minX, r.minY, r.maxX, r.maxY, analysisW, analysisH, 0.012, "current", "faint_stamp")
        );
      }
    }

    if (candidates.length > 0) {
      const merged = mergeNearbyBoxes(candidates, 0.02);
      const avgLum = colorCount > 0 ? sumLum / colorCount : 175;
      const avgSat = colorCount > 0 ? sumSat / colorCount : 45;
      return {
        boxes: merged,
        suggestedLightnessCutoff: Math.max(120, Math.min(215, Math.round(avgLum - 18))),
        suggestedTintTolerance: Math.max(60, Math.min(175, Math.round(avgSat + 45))),
        summary: `Auto-detected ${merged.length} watermark stamp region${merged.length > 1 ? "s" : ""} on document.`,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // STRATEGY 3: Photo Corner Logo & Crisp Translucent Overlay Detector
  // ---------------------------------------------------------------------------
  const lumBuf = new Float32Array(totalPixels);
  const satBuf = new Float32Array(totalPixels);
  for (let p = 0; p < totalPixels; p++) {
    const idx = p * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    lumBuf[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    satBuf[p] = Math.max(r, g, b) - Math.min(r, g, b);
  }

  // Compute fast local box mean (radius 6) to detect overlaid bright/high-contrast glyphs
  const smoothLum = new Float32Array(totalPixels);
  const rad = 6;
  for (let y = 0; y < analysisH; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(analysisH - 1, y + rad);
    for (let x = 0; x < analysisW; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(analysisW - 1, x + rad);
      let acc = 0;
      let cnt = 0;
      for (let yy = y0; yy <= y1; yy += 2) {
        const row = yy * analysisW;
        for (let xx = x0; xx <= x1; xx += 2) {
          acc += lumBuf[row + xx];
          cnt++;
        }
      }
      smoothLum[y * analysisW + x] = acc / Math.max(1, cnt);
    }
  }

  // Scan corner & edge watermark zones (classic locations for photo/stock/camera watermarks)
  const cornerMask = new Uint8Array(totalPixels);
  for (let y = 1; y < analysisH - 1; y++) {
    const ny = y / analysisH;
    const inEdgeY = ny <= 0.22 || ny >= 0.78;
    for (let x = 1; x < analysisW - 1; x++) {
      const nx = x / analysisW;
      const inCorner = inEdgeY && (nx <= 0.36 || nx >= 0.64 || (ny >= 0.84 && nx >= 0.25 && nx <= 0.75));
      if (!inCorner) continue;

      const p = y * analysisW + x;
      const gx = Math.abs(lumBuf[p + 1] - lumBuf[p - 1]);
      const gy = Math.abs(lumBuf[p + analysisW] - lumBuf[p - analysisW]);
      const edge = gx + gy;
      const delta = lumBuf[p] - smoothLum[p];

      // Crisp white/semi-transparent text or dark badge with sharp edges against local photo patch
      const isBrightOverlay = delta >= 22 && edge >= 28 && satBuf[p] <= 55;
      const isSharpBadge = Math.abs(delta) >= 36 && edge >= 44;

      if (isBrightOverlay || isSharpBadge) {
        cornerMask[p] = 1;
      }
    }
  }

  const closedCorner = dilateBinary(cornerMask, analysisW, analysisH, 6, 4);
  const cornerRects = extractConnectedBoxes(closedCorner, cornerMask, analysisW, analysisH, 26)
    .filter((r) => {
      const rw = r.maxX - r.minX + 1;
      const rh = r.maxY - r.minY + 1;
      const areaFrac = (rw * rh) / totalPixels;
      const aspectRatio = rw / Math.max(1, rh);
      return areaFrac >= 0.002 && areaFrac <= 0.14 && aspectRatio >= 0.35 && aspectRatio <= 14;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (cornerRects.length > 0) {
    const boxes = mergeNearbyBoxes(
      cornerRects.map((r) =>
        padNormalizedBox(r.minX, r.minY, r.maxX, r.maxY, analysisW, analysisH, 0.012, "current", "corner_logo")
      ),
      0.015
    );
    return {
      boxes,
      summary: `Auto-detected ${boxes.length} corner logo / watermark region${boxes.length > 1 ? "s" : ""}.`,
    };
  }

  return {
    boxes: [],
    summary: "No obvious watermark detected automatically. Draw a box or brush stroke over the watermark manually.",
  };
}
