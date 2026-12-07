/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type ScanFilterMode = "original" | "magic" | "bw" | "grayscale";

export const SCAN_FILTER_LABELS: Record<ScanFilterMode, string> = {
  original: "Original",
  magic: "Magic Scan",
  bw: "B&W Doc",
  grayscale: "Grayscale",
};

/**
 * Applies fast, client-side document enhancement directly to Canvas pixel data.
 * - "magic": normalizes paper white point, lifts shadows, boosts ink contrast
 * - "bw": crisp photocopy-style black-and-white document contrast
 * - "grayscale": clean high-contrast grayscale with white-level stretch
 */
export function applyDocumentFilterToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: ScanFilterMode
): void {
  if (mode === "original" || width === 0 || height === 0) return;

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const totalPixels = width * height;

  // Build quick luminance histogram (sampled every 4th pixel for speed on 12MP mobile photos)
  const hist = new Uint32Array(256);
  let sampleCount = 0;
  for (let i = 0; i < data.length; i += 16) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    hist[lum]++;
    sampleCount++;
  }

  // Find 2nd percentile (ink black point) and 88th percentile (paper white point)
  let acc = 0;
  let low = 10;
  let high = 235;
  const lowTarget = Math.max(1, Math.floor(sampleCount * 0.02));
  const highTarget = Math.max(1, Math.floor(sampleCount * 0.88));
  let foundLow = false;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!foundLow && acc >= lowTarget) {
      low = v;
      foundLow = true;
    }
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }
  const range = Math.max(32, high - low);
  const scale = 255 / range;

  if (mode === "magic") {
    // Stretch paper highlights to pure white while preserving color ink vibrancy
    const contrast = 1.24;
    for (let i = 0; i < data.length; i += 4) {
      let r = (data[i] - low) * scale;
      let g = (data[i + 1] - low) * scale;
      let b = (data[i + 2] - low) * scale;

      // S-curve contrast lift around midtones
      r = (r - 128) * contrast + 136;
      g = (g - 128) * contrast + 136;
      b = (b - 128) * contrast + 136;

      // Push bright paper tones cleanly to crisp white
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (lum > 218) {
        const boost = (lum - 218) * 1.15;
        r += boost;
        g += boost;
        b += boost;
      }

      data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
      data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  } else if (mode === "grayscale") {
    const contrast = 1.2;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      let v = (lum - low) * scale;
      v = (v - 128) * contrast + 134;
      const clamped = v < 0 ? 0 : v > 255 ? 255 : v;
      data[i] = clamped;
      data[i + 1] = clamped;
      data[i + 2] = clamped;
    }
  } else if (mode === "bw") {
    // High-contrast crisp document scan (steep sigmoid threshold so text stays anti-aliased)
    const mid = low + range * 0.56;
    const slope = 0.14;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      const sig = 1 / (1 + Math.exp(-(lum - mid) * slope));
      const v = Math.round(sig * 255);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
  }

  // Silence unused variable check while keeping signature informative
  if (totalPixels > 0) {
    ctx.putImageData(imgData, 0, 0);
  }
}

/**
 * Renders a File through the selected document scan filter and returns a JPEG Blob.
 */
export async function renderFilteredImageBlob(
  file: File,
  mode: ScanFilterMode,
  maxDimension = 2200
): Promise<Blob> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode image for scanning"));
      el.src = bitmapUrl;
    });

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxDimension || height > maxDimension) {
      const ratio = Math.min(maxDimension / width, maxDimension / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    applyDocumentFilterToCanvas(ctx, width, height, mode);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Failed to encode scanned image"))),
        "image/jpeg",
        0.92
      );
    });

    canvas.width = 0;
    canvas.height = 0;
    return blob;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
