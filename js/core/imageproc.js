/* core/imageproc.js — grayscale conversion, tonal adjustments, weight maps.
 * Pure module: operates on plain typed arrays, no DOM. UMD guard for Node tests.
 */
(function (factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (globalThis.SA = globalThis.SA || {}).imageproc = api;
})(function () {
  "use strict";

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  /**
   * RGBA bytes → luminance Float32Array (0..1), Rec.709 weights (FR-1.3).
   * Alpha is composited onto `bg` (0..1) first so transparent regions are
   * well-defined (EC-2): bg=1 (white) normally, bg=0 in invert mode.
   */
  function grayscaleFromRGBA(rgba, width, height, bg = 1) {
    const n = width * height;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const a = rgba[o + 3] / 255;
      const lum = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
      out[i] = lum * a + bg * (1 - a);
    }
    return out;
  }

  /**
   * Luminance → "remaining darkness" map (0 = leave blank, 1 = fully thread).
   * brightness/contrast in -100..100, gamma in 0.2..5, invert flips the target
   * (white thread on dark board, FR-2.4).
   */
  function toDarkness(gray, { brightness = 0, contrast = 0, gamma = 1, invert = false } = {}) {
    const b = brightness / 200; // ±0.5
    const c = contrast >= 0 ? 1 + contrast / 34 : 1 + contrast / 105; // ~0.05..~3.9, 0 → 1
    const invGamma = 1 / Math.max(0.2, Math.min(5, gamma));
    const out = new Float32Array(gray.length);
    for (let i = 0; i < gray.length; i++) {
      let v = (gray[i] - 0.5) * c + 0.5 + b;
      v = Math.pow(clamp01(v), invGamma);
      out[i] = invert ? v : 1 - v;
    }
    return out;
  }

  /** 3×3 Sobel gradient magnitude of a size×size map, normalized to 0..1. */
  function sobelMagnitude(map, size) {
    const out = new Float32Array(map.length);
    let max = 1e-6;
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x;
        const tl = map[i - size - 1], t = map[i - size], tr = map[i - size + 1];
        const l = map[i - 1], r = map[i + 1];
        const bl = map[i + size - 1], bm = map[i + size], br = map[i + size + 1];
        const gx = tr + 2 * r + br - tl - 2 * l - bl;
        const gy = bl + 2 * bm + br - tl - 2 * t - tr;
        const m = Math.hypot(gx, gy);
        out[i] = m;
        if (m > max) max = m;
      }
    }
    for (let i = 0; i < out.length; i++) out[i] /= max;
    return out;
  }

  /**
   * Per-pixel scoring weights (FR-2.5..2.7):
   *  - hard zero outside the inscribed circle (chords can't serve those pixels),
   *  - centerFocus 0..100: down-weight the rim linearly with radius,
   *  - edgeEmphasis 0..100: boost pixels on strong gradients of the darkness map.
   * Returns Float32Array 0..max (≥0); scores use D·W so W=0 excludes a pixel.
   */
  function computeWeights(darkness, size, { centerFocus = 0, edgeEmphasis = 0 } = {}) {
    const out = new Float32Array(size * size);
    const c = size / 2;
    const r = size / 2 - 0.5;
    const cf = Math.max(0, Math.min(100, centerFocus)) / 100;
    const ee = Math.max(0, Math.min(100, edgeEmphasis)) / 100;
    const edges = ee > 0 ? sobelMagnitude(darkness, size) : null;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
        if (d > r) { out[i] = 0; continue; } // FR-2.7
        let w = 1 - cf * 0.85 * (d / r);
        if (edges) w *= 1 + ee * 3 * edges[i];
        out[i] = w;
      }
    }
    return out;
  }

  /** Σ D·W — the solver's global residual-error metric. */
  function weightedError(darkness, weights) {
    let s = 0;
    for (let i = 0; i < darkness.length; i++) s += darkness[i] * weights[i];
    return s;
  }

  return { grayscaleFromRGBA, toDarkness, sobelMagnitude, computeWeights, weightedError, clamp01 };
});
