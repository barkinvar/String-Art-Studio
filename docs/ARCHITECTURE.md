# Architecture — String Art Studio (Phase 1)

## Module layout

> **Script format note:** browsers block ES-module imports from `file://`
> (CORS), which would break the "double-click index.html" requirement (NFR-1).
> Therefore all JS files are classic scripts sharing a `SA.*` namespace, each
> with a UMD-style guard (`module.exports` when under Node) so `core/` remains
> directly requireable by the Node test suite and by Phase 2.

```
index.html            app shell (zero build, classic scripts, file:// friendly)
css/style.css
js/
  core/               PURE — no DOM, no browser APIs; Node-testable; Phase 2 imports these
    geometry.js       pin placement, chord rasterization (single source of truth)
    imageproc.js      grayscale, brightness/contrast/gamma, edge & center weighting, circle mask
    solver.js         greedy solver: incremental stepper + stop reasons
    sequence.js       export/import schema (validate, serialize, stats)
  ui/                 DOM-only
    app.js            state machine, wiring, staleness tracking
    controls.js       parameter panel, presets, persistence
    renderer.js       canvas drawing, DPR handling, snapshot-cached scrubbing
    animator.js       playback (play/pause/speed/step/scrub)
    imageload.js      file/drop/paste decode, EXIF, downscale, crop UI
test/
  *.test.mjs          Node tests for core/ (run: node --test test/)
```

**Rule:** nothing in `core/` touches `document`, `window`, `OffscreenCanvas`, or
`ImageData`. Pixels move through plain `Float32Array`/`Uint8ClampedArray` + width/height.

## Data flow

```
decode → square crop (zoom/pan) → downscale to workRes
      → grayscale → brightness/contrast/gamma → invert?
      → darkness map D (Float32, 0..1)  +  weight map W (circle mask × center-focus × edge-emphasis)
      → SOLVER (incremental steps) → pin sequence + stats
      → renderer (live preview / animation / scrub)
      → export (PNG | JSON | TXT)
```

## Solver design

Greedy accumulation. State: darkness map `D`, weight map `W`, current pin `c`,
used-chord set, sequence array.

Per step: for each admissible target pin `t`
(`|t−c|` circular ≥ minSeparation; chord `(c,t)` unused if duplicates off; `t ≠ previous`):
score = `Σ D[i]·W[i] / pixelCount` over the chord's pixels. Take the argmax
(ties → lowest pin index, for determinism). If best score < threshold or no
candidates → stop with reason. Else subtract `lineWeight` from `D` along the
chord (clamp ≥ 0), append `t`, set `c = t`.

**Chord pixel cache.** Chord pixels are rasterized once (supercover Bresenham,
clipped to bounds) and memoized in a `Map<chordKey, Int32Array>` of flat pixel
indices. Cache is keyed by (pinCount, workRes, pin0 angle, direction) epoch and
fully discarded when any of those change (EC-20). Populated lazily — only chords
actually scored get rasterized; from any pin only ~N candidates exist, so the
warm set is the union of visited pins' fans.

**Incrementality.** `solver.step()` places exactly one line; the UI runs steps in
time-boxed chunks (`while (performance.now() < deadline) step()` with ~16–40 ms
budget) scheduled via `setTimeout(0)` (not rAF, so background tabs keep solving —
EC-30). Cancellation = dropping the stepper; no shared mutable globals.

**Complexity.** Per step: ≤ N candidate chords × avg chord length (~0.8·workRes)
pixel reads ≈ 240 × 410 ≈ 10⁵ ops → 3 000 lines ≈ 3·10⁸ float ops, chunked, well
under the 30 s budget (FR-5.4).

## Pin numbering contract (shared with Phase 2)

- Pins indexed `0 … N−1`.
- Pin *i* at angle `θᵢ = startAngle + dir · i · 2π/N`, with `startAngle` default
  `−π/2` (top of frame), `dir = +1` CCW (default) or `−1` CW.
- Canvas y-axis points down; geometry.js owns the screen↔math mapping so no other
  module does trig.

## Canonical sequence JSON (schema v1)

```jsonc
{
  "format": "stringart-sequence",
  "schemaVersion": 1,
  "createdAt": "2026-06-12T18:00:00Z",
  "partial": false,                 // true if exported mid-solve (EC-31)
  "stopReason": "maxLines",         // maxLines | belowThreshold | noAdmissibleMoves |
                                    // threadLimit | cancelled | inProgress
  "frame": {
    "shape": "circle",              // future: square, custom
    "diameterMm": 600,
    "pinCount": 240,
    "pin0Angle": -1.5707963,        // radians, math convention
    "direction": "ccw"
  },
  "params": { /* full solver+preprocess param snapshot, for reproducibility */ },
  "threads": [                      // array → multi-color stays schema-compatible (FR-7.4)
    {
      "color": "#000000",
      "sequence": [0, 57, 133, 12, ...]   // pin indices; k lines = k+1 entries
    }
  ],
  "stats": {
    "lines": 3000,
    "threadLengthMm": 412345.6,
    "distinctPins": 238,
    "residualError": 0.113,
    "solveMs": 8421
  }
}
```

Import validation (EC-33): `format`/`schemaVersion` check, every pin index in
`[0, pinCount)`, sequence length ≥ 2, no `A→A` steps. Errors name the offending
entry.

## Rendering & scrubbing

- All canvases sized `cssSize × devicePixelRatio` (FR-6.2, EC-34).
- Scrub performance (EC-29): renderer keeps offscreen **snapshots every 250
  lines**. Scrub to line k = blit nearest snapshot ≤ k, then draw the delta
  (< 250 lines). Forward play = pure incremental draw.
- Simulation realism: lines drawn with `globalAlpha = renderOpacity`, width
  `renderWidth × (canvasPx / workRes)`; invert mode flips background/stroke.

## Parameter persistence

`localStorage` key `stringart.params.v1`, JSON blob with its own version field;
unknown/missing/corrupt → defaults (EC-32). Image data is never persisted.
