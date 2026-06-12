/* core/geometry.js — pin placement & chord rasterization.
 * Single source of truth for pin numbering (shared by solver, renderer, exporter, Phase 2).
 * Pure module: no DOM. UMD guard for Node tests.
 */
(function (factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (globalThis.SA = globalThis.SA || {}).geometry = api;
})(function () {
  "use strict";

  const PIN0_ANGLES = { top: -Math.PI / 2, right: 0, bottom: Math.PI / 2, left: Math.PI };

  /**
   * Pin i sits at screen angle pin0Angle + screenDir * i * 2π/N.
   * Screen coordinates have y pointing DOWN, so a visually counter-clockwise
   * numbering needs a negative angle increment.
   * Returns Float64Array [x0,y0, x1,y1, ...] on a size×size grid.
   */
  function pinPositions(pinCount, size, pin0 = "top", direction = "ccw") {
    const c = size / 2;
    const r = size / 2 - 1.5; // keep pins fully inside the grid
    const a0 = typeof pin0 === "number" ? pin0 : (PIN0_ANGLES[pin0] ?? PIN0_ANGLES.top);
    const screenDir = direction === "cw" ? 1 : -1;
    const pts = new Float64Array(pinCount * 2);
    for (let i = 0; i < pinCount; i++) {
      const a = a0 + screenDir * ((i * 2 * Math.PI) / pinCount);
      pts[2 * i] = c + r * Math.cos(a);
      pts[2 * i + 1] = c + r * Math.sin(a);
    }
    return pts;
  }

  /** Circular pin distance: shortest hop count between pin indices. */
  function circularDistance(a, b, pinCount) {
    const d = Math.abs(a - b) % pinCount;
    return Math.min(d, pinCount - d);
  }

  /** Order-independent chord key, unique for pinCount ≤ 65535. */
  function chordKey(a, b, pinCount) {
    return a < b ? a * pinCount + b : b * pinCount + a;
  }

  /**
   * Rasterize the segment (x0,y0)-(x1,y1) into flat pixel indices (y*size+x),
   * clipped to the size×size grid. DDA with step = max(|dx|,|dy|) gives an
   * 8-connected (Bresenham-equivalent) line with no gaps (EC-24).
   */
  function rasterizeChord(x0, y0, x1, y1, size) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    const out = new Int32Array(n + 1);
    let count = 0;
    let last = -1;
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const x = Math.round(x0 + dx * t);
      const y = Math.round(y0 + dy * t);
      if (x < 0 || y < 0 || x >= size || y >= size) continue; // EC-25 clipping
      const idx = y * size + x;
      if (idx !== last) {
        out[count++] = idx;
        last = idx;
      }
    }
    return out.subarray(0, count);
  }

  /**
   * Lazy memoized chord-pixel cache. Build a fresh instance whenever pinCount,
   * size, pin0, or direction changes (EC-20) — never mutate in place.
   */
  class ChordCache {
    constructor(pins, pinCount, size) {
      this.pins = pins;
      this.pinCount = pinCount;
      this.size = size;
      this.map = new Map();
    }
    get(a, b) {
      const key = chordKey(a, b, this.pinCount);
      let px = this.map.get(key);
      if (!px) {
        const p = this.pins;
        px = rasterizeChord(p[2 * a], p[2 * a + 1], p[2 * b], p[2 * b + 1], this.size);
        this.map.set(key, px);
      }
      return px;
    }
  }

  /** Euclidean chord length in grid pixels. */
  function chordLengthPx(pins, a, b) {
    const dx = pins[2 * a] - pins[2 * b];
    const dy = pins[2 * a + 1] - pins[2 * b + 1];
    return Math.hypot(dx, dy);
  }

  return { PIN0_ANGLES, pinPositions, circularDistance, chordKey, rasterizeChord, ChordCache, chordLengthPx };
});
