import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const G = require("../js/core/geometry.js");

test("pins lie on the circle, pin 0 at top, correct count", () => {
  const size = 512;
  const pts = G.pinPositions(240, size, "top", "ccw");
  assert.equal(pts.length, 480);
  const c = size / 2, r = size / 2 - 1.5;
  for (let i = 0; i < 240; i++) {
    const d = Math.hypot(pts[2 * i] - c, pts[2 * i + 1] - c);
    assert.ok(Math.abs(d - r) < 1e-6, `pin ${i} off circle`);
  }
  // pin 0 at top of the canvas (y-down): x = center, y = minimal
  assert.ok(Math.abs(pts[0] - c) < 1e-6);
  assert.ok(Math.abs(pts[1] - (c - r)) < 1e-6);
});

test("ccw vs cw numbering mirror each other", () => {
  const ccw = G.pinPositions(8, 100, "top", "ccw");
  const cw = G.pinPositions(8, 100, "top", "cw");
  // pin 1 ccw should equal pin 7 cw
  assert.ok(Math.abs(ccw[2] - cw[14]) < 1e-9);
  assert.ok(Math.abs(ccw[3] - cw[15]) < 1e-9);
});

test("circularDistance", () => {
  assert.equal(G.circularDistance(0, 1, 240), 1);
  assert.equal(G.circularDistance(0, 239, 240), 1);
  assert.equal(G.circularDistance(10, 130, 240), 120);
});

test("chordKey is order-independent and collision-free for a frame", () => {
  const N = 240;
  const seen = new Set();
  for (let a = 0; a < N; a++) {
    for (let b = a + 1; b < N; b++) {
      const k = G.chordKey(a, b, N);
      assert.equal(k, G.chordKey(b, a, N));
      assert.ok(!seen.has(k), `collision at ${a},${b}`);
      seen.add(k);
    }
  }
});

test("rasterizeChord: gap-free coverage and in-bounds indices (EC-24/25)", () => {
  const size = 256;
  const pts = G.pinPositions(60, size);
  for (let a = 0; a < 60; a += 7) {
    for (let b = a + 1; b < 60; b += 5) {
      const px = G.rasterizeChord(pts[2 * a], pts[2 * a + 1], pts[2 * b], pts[2 * b + 1], size);
      const dx = Math.abs(pts[2 * a] - pts[2 * b]);
      const dy = Math.abs(pts[2 * a + 1] - pts[2 * b + 1]);
      assert.ok(px.length >= Math.floor(Math.max(dx, dy)), `gappy chord ${a}-${b}`);
      for (const i of px) assert.ok(i >= 0 && i < size * size, "index out of bounds");
      // 8-connectivity: consecutive pixels at chebyshev distance 1
      for (let k = 1; k < px.length; k++) {
        const x0 = px[k - 1] % size, y0 = (px[k - 1] / size) | 0;
        const x1 = px[k] % size, y1 = (px[k] / size) | 0;
        assert.ok(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) === 1, `gap in chord ${a}-${b}`);
      }
    }
  }
});

test("rasterizeChord clips out-of-bounds endpoints without crashing", () => {
  const px = G.rasterizeChord(-10, -10, 20, 20, 16);
  for (const i of px) assert.ok(i >= 0 && i < 256);
  assert.ok(px.length > 0);
});

test("ChordCache returns identical arrays for (a,b) and (b,a)", () => {
  const size = 128;
  const pts = G.pinPositions(40, size);
  const cache = new G.ChordCache(pts, 40, size);
  assert.equal(cache.get(3, 25), cache.get(25, 3));
});
