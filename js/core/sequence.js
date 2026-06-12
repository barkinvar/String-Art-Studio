/* core/sequence.js — canonical export/import of pin sequences (schema v1).
 * This JSON is the contract consumed by Phase 2 (motion planning).
 * Pure module. UMD guard for Node tests.
 */
(function (factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (globalThis.SA = globalThis.SA || {}).sequence = api;
})(function () {
  "use strict";

  const FORMAT = "stringart-sequence";
  const SCHEMA_VERSION = 1;

  /** Exact physical chord length between two pins on a circle of diameterMm. */
  function chordMm(a, b, pinCount, diameterMm) {
    const d = Math.abs(a - b) % pinCount;
    const hops = Math.min(d, pinCount - d);
    return diameterMm * Math.sin((Math.PI * hops) / pinCount);
  }

  /** Total thread length in mm for a pin sequence. */
  function threadLengthMm(seq, pinCount, diameterMm) {
    let total = 0;
    for (let i = 1; i < seq.length; i++) total += chordMm(seq[i - 1], seq[i], pinCount, diameterMm);
    return total;
  }

  /** Per-line cumulative lengths (mm); index k = thread used after k lines. Entry 0 = 0. */
  function cumulativeLengthsMm(seq, pinCount, diameterMm) {
    const out = new Float64Array(Math.max(1, seq.length));
    for (let i = 1; i < seq.length; i++) {
      out[i] = out[i - 1] + chordMm(seq[i - 1], seq[i], pinCount, diameterMm);
    }
    return out;
  }

  /**
   * Build the canonical export object (see ARCHITECTURE.md).
   * `frame`: {shape, diameterMm, pinCount, pin0Angle, direction}
   * `threads` is an array for forward-compat with multi-color (FR-7.4).
   */
  function buildExport({ frame, params = {}, sequence, stats = {}, partial = false, stopReason = "maxLines", color = "#000000" }) {
    return {
      format: FORMAT,
      schemaVersion: SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      partial: !!partial,
      stopReason,
      frame: {
        shape: "circle",
        diameterMm: frame.diameterMm,
        pinCount: frame.pinCount,
        pin0Angle: frame.pin0Angle,
        direction: frame.direction,
      },
      params,
      threads: [{ color, sequence: Array.from(sequence) }],
      stats: {
        lines: Math.max(0, sequence.length - 1),
        threadLengthMm: threadLengthMm(sequence, frame.pinCount, frame.diameterMm),
        distinctPins: new Set(sequence).size,
        ...stats,
      },
    };
  }

  /** Plain-text export: one pin number per line (FR-7.3). */
  function toText(sequence) {
    return Array.from(sequence).join("\n") + "\n";
  }

  /**
   * Validate an imported object (EC-33). Returns {ok:true, data} or
   * {ok:false, errors:[...specific messages]}.
   */
  function validateImport(obj) {
    const errors = [];
    if (!obj || typeof obj !== "object") return { ok: false, errors: ["Not a JSON object."] };
    if (obj.format !== FORMAT) errors.push(`Unexpected format ${JSON.stringify(obj.format)} — expected "${FORMAT}".`);
    if (obj.schemaVersion !== SCHEMA_VERSION) errors.push(`Unsupported schema version ${obj.schemaVersion} (this app reads v${SCHEMA_VERSION}).`);
    const pinCount = obj.frame && obj.frame.pinCount;
    if (!Number.isInteger(pinCount) || pinCount < 3 || pinCount > 720) {
      errors.push("frame.pinCount missing or out of range 3–720.");
    }
    const threads = obj.threads;
    if (!Array.isArray(threads) || threads.length === 0) {
      errors.push("threads must be a non-empty array.");
    } else if (errors.length === 0) {
      threads.forEach((th, ti) => {
        const seq = th && th.sequence;
        if (!Array.isArray(seq) || seq.length < 2) {
          errors.push(`threads[${ti}].sequence must be an array of at least 2 pin indices.`);
          return;
        }
        for (let i = 0; i < seq.length; i++) {
          const v = seq[i];
          if (!Number.isInteger(v) || v < 0 || v >= pinCount) {
            errors.push(`threads[${ti}] entry ${i}: pin ${v} out of range for ${pinCount} pins.`);
            break;
          }
          if (i > 0 && seq[i] === seq[i - 1]) {
            errors.push(`threads[${ti}] entry ${i}: repeated pin ${v} (zero-length chord).`);
            break;
          }
        }
      });
    }
    return errors.length ? { ok: false, errors } : { ok: true, data: obj };
  }

  return { FORMAT, SCHEMA_VERSION, chordMm, threadLengthMm, cumulativeLengthsMm, buildExport, toText, validateImport };
});
