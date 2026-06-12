/* core/solver.js — greedy string-art solver, incremental stepper.
 * Pure module: no DOM, no timers; the host drives step() in chunks (FR-5.1).
 * Deterministic: equal scores break ties toward the lowest pin index (EC-23).
 * UMD guard for Node tests.
 */
(function (factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (globalThis.SA = globalThis.SA || {}).solver = api;
})(function () {
  "use strict";

  const geometry =
    typeof module === "object" && module.exports
      ? require("./geometry.js")
      : globalThis.SA.geometry;

  const STOP = {
    MAX_LINES: "maxLines",
    BELOW_THRESHOLD: "belowThreshold",
    NO_MOVES: "noAdmissibleMoves",
    THREAD_LIMIT: "threadLimit",
    CANCELLED: "cancelled",
    IN_PROGRESS: "inProgress",
  };

  const DEFAULTS = {
    maxLines: 3000,
    lineWeight: 30 / 255,   // darkness removed per pass, 0..1 (FR-4.3)
    minSeparation: 20,      // pins (FR-4.4)
    maxChordUses: 1,        // 1 = duplicates disallowed; Infinity = unlimited (FR-4.6)
    stopThreshold: 0.005,   // mean weighted darkness per chord pixel (FR-4.7); 0 = run to maxLines
    startPin: 0,
    maxThreadPx: 0,         // 0 = no thread-length limit (FR-4.8)
  };

  /**
   * @param {Object} opts
   * @param {Float32Array} opts.darkness  size×size, 0..1 — MUTATED during the solve
   * @param {Float32Array} opts.weights   size×size, ≥0 (0 outside circle)
   * @param {number} opts.size            working resolution
   * @param {number} opts.pinCount
   * @param {Float64Array} opts.pins      from geometry.pinPositions (same size grid)
   * @param {Object} [opts.params]        see DEFAULTS
   */
  function createSolver(opts) {
    const { darkness, weights, size, pinCount, pins } = opts;
    const p = Object.assign({}, DEFAULTS, opts.params || {});

    // Parameter sanitation at the boundary — NaN must never reach scoring (EC-22).
    for (const k of Object.keys(DEFAULTS)) {
      if (typeof p[k] !== "number" || Number.isNaN(p[k])) p[k] = DEFAULTS[k];
    }
    // EC-12/EC-13: separation must leave admissible moves; EC-19: start pin in range.
    const maxSep = Math.max(1, Math.floor(pinCount / 2) - 1);
    const minSeparation = Math.max(1, Math.min(Math.round(p.minSeparation), maxSep));
    const startPin = ((Math.round(p.startPin) % pinCount) + pinCount) % pinCount;
    const maxChordUses = p.maxChordUses >= 1 ? p.maxChordUses : 1;

    const cache = new geometry.ChordCache(pins, pinCount, size);
    const usedChords = new Map(); // chordKey -> use count
    const sequence = [startPin];
    const initialError = sumWeighted(darkness, weights);

    const state = {
      done: false,
      stopReason: STOP.IN_PROGRESS,
      linesPlaced: 0,
      currentPin: startPin,
      prevPin: -1,
      threadPx: 0,
      lastScore: NaN,
      residualError: initialError,
    };

    function sumWeighted(D, W) {
      let s = 0;
      for (let i = 0; i < D.length; i++) s += D[i] * W[i];
      return s;
    }

    function chordScore(a, b) {
      const px = cache.get(a, b);
      if (px.length === 0) return -1;
      let s = 0;
      for (let i = 0; i < px.length; i++) {
        const j = px[i];
        s += darkness[j] * weights[j];
      }
      return s / px.length;
    }

    function finish(reason) {
      state.done = true;
      state.stopReason = reason;
      return { done: true, reason };
    }

    /** Place exactly one line. Returns {done:false, line:{from,to,score}} or {done:true, reason}. */
    function step() {
      if (state.done) return { done: true, reason: state.stopReason };
      if (state.linesPlaced >= p.maxLines) return finish(STOP.MAX_LINES);

      const c = state.currentPin;
      let best = -1;
      let bestScore = -Infinity;
      for (let t = 0; t < pinCount; t++) {
        if (t === c || t === state.prevPin) continue; // FR-4.5
        if (geometry.circularDistance(c, t, pinCount) < minSeparation) continue;
        const key = geometry.chordKey(c, t, pinCount);
        if ((usedChords.get(key) || 0) >= maxChordUses) continue;
        const score = chordScore(c, t);
        if (score > bestScore) { // strict ">" with ascending t = deterministic tie-break
          bestScore = score;
          best = t;
        }
      }

      if (best === -1) return finish(STOP.NO_MOVES); // EC-15/EC-28
      if (p.stopThreshold > 0 && bestScore < p.stopThreshold) return finish(STOP.BELOW_THRESHOLD);

      const lenPx = geometry.chordLengthPx(pins, c, best);
      if (p.maxThreadPx > 0 && state.threadPx + lenPx > p.maxThreadPx) return finish(STOP.THREAD_LIMIT);

      // Commit: subtract line weight along the chord, clamped at 0 (EC-26/27).
      const px = cache.get(c, best);
      let removed = 0;
      for (let i = 0; i < px.length; i++) {
        const j = px[i];
        const before = darkness[j];
        const after = before > p.lineWeight ? before - p.lineWeight : 0;
        removed += (before - after) * weights[j];
        darkness[j] = after;
      }

      const key = geometry.chordKey(c, best, pinCount);
      usedChords.set(key, (usedChords.get(key) || 0) + 1);
      sequence.push(best);
      state.prevPin = c;
      state.currentPin = best;
      state.linesPlaced++;
      state.threadPx += lenPx;
      state.lastScore = bestScore;
      state.residualError -= removed;

      return { done: false, line: { from: c, to: best, score: bestScore } };
    }

    function cancel() {
      if (!state.done) finish(STOP.CANCELLED);
    }

    function stats() {
      const distinct = new Set(sequence).size;
      return {
        lines: state.linesPlaced,
        distinctPins: distinct,
        threadPx: state.threadPx,
        stopReason: state.stopReason,
        residualError: initialError > 0 ? state.residualError / initialError : 0,
        params: {
          ...p,
          minSeparation, // effective (possibly clamped) values
          startPin,
          maxChordUses,
        },
      };
    }

    return { step, cancel, stats, sequence, state, params: { ...p, minSeparation, startPin, maxChordUses } };
  }

  return { createSolver, STOP, DEFAULTS };
});
