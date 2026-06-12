import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const G = require("../js/core/geometry.js");
const IP = require("../js/core/imageproc.js");
const S = require("../js/core/solver.js");

function makeSetup({ size = 128, pinCount = 40, fill = null, params = {} } = {}) {
  const darkness = new Float32Array(size * size);
  if (typeof fill === "number") darkness.fill(fill);
  else if (typeof fill === "function") {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) darkness[y * size + x] = fill(x, y, size);
  }
  const weights = IP.computeWeights(darkness, size, {});
  const pins = G.pinPositions(pinCount, size);
  // Small test frames need a small separation (the default 20 is tuned for ~240 pins).
  const p = { minSeparation: 3, ...params };
  return {
    darkness, weights, size, pinCount, pins,
    solver: S.createSolver({ darkness, weights, size, pinCount, pins, params: p }),
  };
}

function runToEnd(solver, cap = 100000) {
  let r;
  let guard = 0;
  do {
    r = solver.step();
    if (++guard > cap) throw new Error("solver did not terminate");
  } while (!r.done);
  return r;
}

test("determinism: identical inputs give identical sequences (EC-23)", () => {
  const fill = (x, y, s) => (Math.sin(x / 7) * Math.cos(y / 9) + 1) / 2;
  const a = makeSetup({ fill, params: { maxLines: 300 } });
  const b = makeSetup({ fill, params: { maxLines: 300 } });
  runToEnd(a.solver);
  runToEnd(b.solver);
  assert.deepEqual(a.solver.sequence, b.solver.sequence);
  assert.ok(a.solver.sequence.length > 100, "expected a non-trivial run");
});

test("black image runs to maxLines; error is monotonically non-increasing (EC-10/26)", () => {
  const { solver, darkness, weights } = makeSetup({ fill: 1.0, params: { maxLines: 200, stopThreshold: 0.0005 } });
  let prev = IP.weightedError(darkness, weights);
  let r;
  do {
    r = solver.step();
    const now = IP.weightedError(darkness, weights);
    assert.ok(now <= prev + 1e-6, "error increased");
    prev = now;
  } while (!r.done);
  assert.equal(r.reason, S.STOP.MAX_LINES);
  assert.equal(solver.sequence.length, 201);
});

test("white image stops immediately with belowThreshold (EC-9)", () => {
  const { solver } = makeSetup({ fill: 0.0, params: { maxLines: 500, stopThreshold: 0.005 } });
  const r = runToEnd(solver);
  assert.equal(r.reason, S.STOP.BELOW_THRESHOLD);
  assert.equal(solver.stats().lines, 0);
});

test("no immediate backtracking and minSeparation respected (FR-4.4/4.5)", () => {
  const { solver, pinCount } = makeSetup({
    fill: 1.0,
    params: { maxLines: 300, minSeparation: 7, maxChordUses: Infinity, stopThreshold: 0 },
  });
  runToEnd(solver);
  const seq = solver.sequence;
  for (let i = 1; i < seq.length; i++) {
    assert.ok(G.circularDistance(seq[i - 1], seq[i], pinCount) >= 7, `separation violated at ${i}`);
    if (i >= 2) assert.ok(seq[i] !== seq[i - 2], `A→B→A at ${i}`);
  }
});

test("duplicates disallowed: each chord used at most once; deadlock exits cleanly (EC-15/16)", () => {
  // Tiny frame + huge line budget forces chord exhaustion.
  const { solver, pinCount } = makeSetup({
    size: 64, pinCount: 8,
    fill: 1.0,
    params: { maxLines: 10000, minSeparation: 2, maxChordUses: 1, stopThreshold: 0, lineWeight: 0.01 },
  });
  const r = runToEnd(solver);
  assert.equal(r.reason, S.STOP.NO_MOVES);
  const seen = new Set();
  const seq = solver.sequence;
  for (let i = 1; i < seq.length; i++) {
    const k = G.chordKey(seq[i - 1], seq[i], pinCount);
    assert.ok(!seen.has(k), "chord reused despite maxChordUses=1");
    seen.add(k);
  }
});

test("darkness clamps at 0 even with full-strength line weight (EC-17/27)", () => {
  const { solver, darkness } = makeSetup({ fill: 1.0, params: { maxLines: 150, lineWeight: 1.0, stopThreshold: 0 } });
  runToEnd(solver);
  for (let i = 0; i < darkness.length; i++) assert.ok(darkness[i] >= 0, "negative darkness");
});

test("thread limit stops the solve with threadLimit reason (FR-4.8)", () => {
  const { solver } = makeSetup({ fill: 1.0, params: { maxLines: 5000, maxThreadPx: 800, stopThreshold: 0 } });
  const r = runToEnd(solver);
  assert.equal(r.reason, S.STOP.THREAD_LIMIT);
  assert.ok(solver.state.threadPx <= 800);
});

test("insane parameters are sanitized: NaN, huge separation, out-of-range start pin (EC-12/19/22)", () => {
  const { solver } = makeSetup({
    pinCount: 6,
    fill: 1.0,
    params: { maxLines: 50, minSeparation: 999, startPin: 1234, lineWeight: NaN, stopThreshold: 0 },
  });
  assert.equal(solver.params.minSeparation, 2); // floor(6/2)-1
  assert.equal(solver.params.startPin, 4); // 1234 mod 6
  assert.ok(!Number.isNaN(solver.params.lineWeight));
  const r = runToEnd(solver);
  assert.ok([S.STOP.MAX_LINES, S.STOP.NO_MOVES].includes(r.reason));
});

test("degenerate 3-pin frame still solves (EC-13)", () => {
  const { solver } = makeSetup({
    size: 64, pinCount: 3, fill: 1.0,
    params: { maxLines: 20, minSeparation: 20, maxChordUses: Infinity, stopThreshold: 0 },
  });
  const r = runToEnd(solver);
  assert.equal(r.reason, S.STOP.MAX_LINES);
  assert.equal(solver.sequence.length, 21);
});

test("cancel mid-solve yields a valid partial result (FR-5.3)", () => {
  const { solver } = makeSetup({ fill: 1.0, params: { maxLines: 1000, stopThreshold: 0 } });
  for (let i = 0; i < 50; i++) solver.step();
  solver.cancel();
  assert.equal(solver.state.stopReason, S.STOP.CANCELLED);
  assert.equal(solver.stats().lines, 50);
  assert.deepEqual(solver.step(), { done: true, reason: S.STOP.CANCELLED });
});

test("solver actually reproduces structure: dark half-disc attracts most lines", () => {
  // left half dark, right half white
  const { solver, size, pins } = makeSetup({
    fill: (x, y, s) => (x < s / 2 ? 1 : 0),
    params: { maxLines: 250, stopThreshold: 0.01 },
  });
  runToEnd(solver);
  const seq = solver.sequence;
  assert.ok(seq.length > 50, "too few lines placed");
  let leftMid = 0;
  for (let i = 1; i < seq.length; i++) {
    const mx = (pins[2 * seq[i - 1]] + pins[2 * seq[i]]) / 2;
    if (mx < size / 2) leftMid++;
  }
  assert.ok(leftMid / (seq.length - 1) > 0.8, `expected lines concentrated left, got ${leftMid}/${seq.length - 1}`);
});
