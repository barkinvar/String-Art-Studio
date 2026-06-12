import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const SEQ = require("../js/core/sequence.js");

const frame = { diameterMm: 600, pinCount: 240, pin0Angle: -Math.PI / 2, direction: "ccw" };

test("chordMm: opposite pins span the diameter, adjacent pins are short", () => {
  assert.ok(Math.abs(SEQ.chordMm(0, 120, 240, 600) - 600) < 1e-9);
  const adj = SEQ.chordMm(0, 1, 240, 600);
  assert.ok(adj > 0 && adj < 600 * 0.02);
  // wrap-around distance equals direct distance
  assert.ok(Math.abs(SEQ.chordMm(0, 239, 240, 600) - adj) < 1e-9);
});

test("cumulativeLengthsMm matches threadLengthMm", () => {
  const seq = [0, 120, 60, 200, 13];
  const cum = SEQ.cumulativeLengthsMm(seq, 240, 600);
  assert.equal(cum.length, 5);
  assert.equal(cum[0], 0);
  assert.ok(Math.abs(cum[4] - SEQ.threadLengthMm(seq, 240, 600)) < 1e-9);
});

test("export → import round-trip validates and preserves the sequence", () => {
  const sequence = [0, 57, 133, 12, 200];
  const exp = SEQ.buildExport({ frame, sequence, stopReason: "maxLines", params: { lineWeight: 0.12 } });
  const json = JSON.parse(JSON.stringify(exp)); // simulate file round-trip
  const res = SEQ.validateImport(json);
  assert.ok(res.ok, JSON.stringify(res.errors));
  assert.deepEqual(res.data.threads[0].sequence, sequence);
  assert.equal(res.data.stats.lines, 4);
  assert.equal(res.data.frame.pinCount, 240);
});

test("validateImport rejects out-of-range pins with a specific message (EC-33)", () => {
  const exp = SEQ.buildExport({ frame, sequence: [0, 57, 412] });
  const res = SEQ.validateImport(JSON.parse(JSON.stringify(exp)));
  assert.equal(res.ok, false);
  assert.match(res.errors.join(" "), /entry 2: pin 412 out of range for 240 pins/);
});

test("validateImport rejects zero-length chords, wrong format, short sequences", () => {
  assert.equal(SEQ.validateImport(null).ok, false);
  assert.equal(SEQ.validateImport({ format: "nope" }).ok, false);

  const dup = SEQ.buildExport({ frame, sequence: [0, 5, 5, 9] });
  const r1 = SEQ.validateImport(JSON.parse(JSON.stringify(dup)));
  assert.equal(r1.ok, false);
  assert.match(r1.errors.join(" "), /repeated pin/);

  const short = SEQ.buildExport({ frame, sequence: [0] });
  assert.equal(SEQ.validateImport(JSON.parse(JSON.stringify(short))).ok, false);
});

test("toText emits one pin per line", () => {
  assert.equal(SEQ.toText([0, 12, 7]), "0\n12\n7\n");
});

test("export stats include thread length and distinct pins", () => {
  const exp = SEQ.buildExport({ frame, sequence: [0, 120, 0] });
  assert.ok(Math.abs(exp.stats.threadLengthMm - 1200) < 1e-9);
  assert.equal(exp.stats.distinctPins, 2);
});
