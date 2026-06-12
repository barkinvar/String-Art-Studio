# String Art Studio — Requirements (Phase 1: Image → String Art Simulation)

**Project context.** A DIY string art machine is being built with two stepper motors:
one rotating a circular base (pin frame), one handling the string-passing mechanism.
This document covers **Phase 1 only**: the software that converts an input image into
an ordered pin sequence, with full simulation, visualization, and customization.
Motion planning, G-code, and machine control are **explicitly out of scope** for
Phase 1 (see `ROADMAP.md`), but Phase 1 must produce an output artifact (the pin
sequence) that Phase 2 can consume without rework.

---

## 1. Definitions

| Term | Meaning |
|---|---|
| **Pin** | A physical nail/peg on the circular frame rim. Numbered `0 … N-1`, counter-clockwise, pin 0 at a configurable start angle (default: top, 12 o'clock). |
| **Chord / Line** | A straight thread segment between two pins. |
| **Pin sequence** | Ordered list of pin indices the thread visits: `[p0, p1, p2, …]`. `k` lines require `k+1` entries. This is the machine-facing output. |
| **Working resolution** | The internal square pixel grid the algorithm runs on (decoupled from display resolution). |
| **Darkness map** | Grayscale working image expressed as "remaining darkness to be covered" (0 = nothing to draw, 1 = fully dark). |
| **Line weight** | The amount of darkness a single thread pass removes from the pixels it crosses (models thread opacity/thickness). |

## 2. Goals & Non-Goals

### Goals
- **G1** Convert any reasonable photo into a circular string art pin sequence.
- **G2** Simulate the physical result faithfully enough to decide "is this worth threading for 4 hours" before touching the machine.
- **G3** Expose every parameter that materially changes the physical result (pin count, line count, thread opacity, etc.) with live feedback.
- **G4** Animate the threading process (the exact order the machine will follow) with playback controls.
- **G5** Export the pin sequence in machine-friendly and human-friendly formats.
- **G6** Run locally with zero installation: open a single HTML file in a browser. No server, no network, images never leave the machine.

### Non-Goals (Phase 1)
- G-code / step generation, motor kinematics, homing, tensioning.
- Multi-color thread (recorded as a Phase-3 candidate; the data model must not preclude it — see FR-7.4).
- Non-circular frames (square/heart). The geometry module must isolate frame shape so this can be added later.
- Mobile/touch-first UI. Desktop browser is the target; it should merely not break on tablets.

## 3. Functional Requirements

### FR-1 Image input
- **FR-1.1** Accept image files via file picker **and** drag-and-drop onto the page. Accept paste from clipboard (Cmd+V) if the browser allows.
- **FR-1.2** Supported formats: anything the browser decodes (`PNG, JPEG, WebP, GIF [first frame], BMP, AVIF`). Reject undecodable files with a visible, non-technical error message — never a silent failure or console-only error.
- **FR-1.3** Color images are converted to grayscale using perceptual luminance (Rec. 709: `0.2126 R + 0.7152 G + 0.0722 B`).
- **FR-1.4** Images with an alpha channel are composited onto a **white** background before grayscale conversion (white = "no thread here" in default dark-thread mode).
- **FR-1.5** Non-square images are center-cropped to a square. The user can adjust the crop with **zoom** and **pan (x/y offset)** controls and sees a live circle overlay showing exactly what falls inside the frame.
- **FR-1.6** EXIF orientation must be honored (browsers handle this via `createImageBitmap`/`<img>` decode; verify rotated phone photos display upright).
- **FR-1.7** Arbitrarily large images (e.g. 50 MP phone photos) must work: downscale to working resolution immediately after decode; never hold full-resolution pixel buffers during the solve.
- **FR-1.8** *(removed 2026-06-12 by user decision — no built-in sample image.)*
- **FR-1.9** Replacing the image mid-solve cancels the running solve cleanly (see FR-5.6).
- **FR-1.10** Crop is directly manipulable on the target image itself: scroll wheel zooms toward the cursor, pointer drag pans. Slider controls stay in sync (they remain available for fine adjustment).

### FR-2 Image preprocessing (all live-previewed)
- **FR-2.1** Brightness adjustment (additive, −100…+100).
- **FR-2.2** Contrast adjustment (−100…+100).
- **FR-2.3** Gamma adjustment (0.2…5.0) — critical for getting mid-tones right, since thread density maps non-linearly to perceived tone.
- **FR-2.4** **Invert mode**: white thread on dark background (the algorithm then targets *lightness*). The simulation canvas background must switch accordingly.
- **FR-2.5** Optional edge-emphasis weighting (unsharp-mask style) to help the solver prioritize facial features / outlines, with a 0–100 strength slider.
- **FR-2.6** Optional radial **center-focus weighting**: pixels near the center count more in line scoring, so faces (usually centered) get detail priority over backgrounds. Slider 0–100.
- **FR-2.7** Pixels **outside the inscribed circle are excluded** from scoring entirely — they cannot be reached by chords meaningfully and must not bias the solver.
- **FR-2.8** Preprocessing is non-destructive: original decoded image is kept; all adjustments re-derive from it. Changing a preprocessing slider invalidates any computed result (with a clear "result is stale — recompute" indication) rather than silently mismatching.

### FR-3 Frame & pin model
- **FR-3.1** Pin count configurable, range **3…720**, default **240**.
- **FR-3.2** Pins are placed uniformly on the circle. Pin 0 angle configurable (default top), direction counter-clockwise (must match the physical machine's numbering; configurable CW/CCW toggle).
- **FR-3.3** Physical frame diameter input in **mm** (default 600 mm). Used only for physical estimates (thread length, line width in real units) — never affects the algorithm.
- **FR-3.4** Pins are rendered in the visualization (toggleable), with pin 0 and the current pin highlighted during animation.
- **FR-3.5** Pin geometry is computed in one module only (single source of truth shared by solver, renderer, and exporter) so Phase 2 reuses identical numbering. Off-by-one or direction mismatches between simulation and machine are the most dangerous defect class in this project.

### FR-4 Solver (greedy line accumulation)
- **FR-4.1** Algorithm: iterative greedy. From the current pin, score every admissible chord by the **mean remaining darkness** of pixels along it; pick the best; subtract line weight from those pixels (clamped at 0); move to that pin; repeat.
- **FR-4.2** Maximum line count configurable, range **1…20 000**, default **3 000**.
- **FR-4.3** **Line weight / thread opacity** configurable (≈ 5–100 on a 0–255 darkness scale, default ≈ 30). This is the single most important realism parameter; it must be prominent in the UI.
- **FR-4.4** **Minimum pin separation** configurable (default 20 pins): chords between near-neighbor pins are inadmissible (they hug the rim, add thread but no image). Must be validated against pin count (see EC-12).
- **FR-4.5** Immediate backtracking (`A→B→A`) is inadmissible regardless of other settings.
- **FR-4.6** Repeated use of the same chord: configurable — **disallowed** (default) or allowed up to `k` times. When disallowed, the solver must track used chords in O(1) lookup.
- **FR-4.7** Early stopping: solver stops before max lines when the best candidate score falls below a configurable improvement threshold ("diminishing returns"), reporting *why* it stopped. Threshold 0 = always run to max lines.
- **FR-4.8** Optional stop condition on **total thread length** (meters, using frame diameter) for spool-limited builds.
- **FR-4.9** Start pin configurable (default 0).
- **FR-4.10** Deadlock handling: if no admissible chord exists from the current pin (all used/too close), the solver must not crash or loop — it terminates with reason `"no admissible moves"` (see EC-15).
- **FR-4.11** The solve must be **deterministic**: same image + same parameters ⇒ identical sequence. No randomness without an exposed seed.
- **FR-4.12** Working resolution configurable (256 / 384 / 512 / 768 px, default 512) as a speed-vs-fidelity tradeoff.

### FR-5 Execution & responsiveness
- **FR-5.1** The solve runs incrementally (chunked); the UI thread is never blocked > ~50 ms. Browser must not show "page unresponsive".
- **FR-5.2** Live progress during solve: lines placed, current score, live-updating preview of threads placed so far.
- **FR-5.3** Solve is cancelable at any moment; partial results remain inspectable/exportable.
- **FR-5.4** Target performance: 240 pins / 3 000 lines / 512 px completes in **< 30 s** on a typical laptop.
- **FR-5.5** Changing solver parameters while a solve runs either queues a restart or requires explicit re-run — never corrupts an in-flight solve.
- **FR-5.6** All cancellation paths (new image, param change + rerun, explicit cancel, page hidden) leave the app in a consistent state with no orphaned work.

### FR-6 Visualization & simulation
- **FR-6.1** Result rendered as anti-aliased lines on canvas, with configurable rendered line opacity & width — *display* realism knobs, separate from the solver's line weight (defaults derived from solver weight, but adjustable, e.g. to preview thinner thread).
- **FR-6.2** Render at device-pixel-ratio resolution (crisp on Retina).
- **FR-6.3** Side-by-side (or toggle) comparison: preprocessed target image vs. simulated result.
- **FR-6.4** **Animation/playback** of the threading order: play/pause, speed control (lines per second, ~1×–500×), step ±1 line, and a **scrub slider** to jump to any line index. Scrubbing to line *k* shows exactly the first *k* lines.
- **FR-6.5** During playback show: current line index / total, current pin number, cumulative thread length (m).
- **FR-6.6** Stats panel after solve: lines used, distinct pins touched, total thread length (m) with frame diameter, stop reason, solve time, residual error metric.
- **FR-6.7** Optional difference/heatmap view of residual darkness (where the result is lighter than the target) — helps tune parameters.
- **FR-6.8** Invert mode renders light thread on dark background (FR-2.4).

### FR-7 Export & import
- **FR-7.1** Export simulated result as **PNG** at configurable resolution (up to 4096 px).
- **FR-7.2** Export pin sequence as **JSON** (canonical, schema in `ARCHITECTURE.md`): includes schema version, all parameters, pin geometry definition, sequence, and stats — sufficient for Phase 2 to generate motion without re-solving.
- **FR-7.3** Export pin sequence as **plain text / CSV** (one pin per line) for manual threading or simple firmware.
- **FR-7.4** JSON schema includes a `threads` array (even with a single entry) so multi-color is a schema-compatible extension.
- **FR-7.5** Import a previously exported JSON to re-visualize/animate a sequence without re-solving (also enables "manual threading assistant" use: scrub through and read pin numbers aloud).
- **FR-7.6** All exports are pure client-side downloads (no network).

### FR-8 Parameter UX
- **FR-8.1** Every parameter shows its current value, unit, and allowed range; out-of-range entry clamps with visible feedback.
- **FR-8.2** Sensible defaults produce a good result with zero adjustment on a typical portrait photo.
- **FR-8.3** One-click presets ("Portrait", "High detail", "Fast draft", "White on black"). The preset selector always shows the active preset; any manual tweak flips it to a visible "Custom — unsaved" state.
- **FR-8.4** Parameters persist across page reloads (`localStorage`); a "reset to defaults" control exists.
- **FR-8.5** Any parameter change that invalidates the current result marks it stale visibly (FR-2.8).
- **FR-8.6** The current parameters (excluding per-image crop) can be saved as a named custom preset, persisted in `localStorage`, listed alongside built-ins, and deleted. Built-in preset names cannot be overwritten.
- **FR-8.7** Every parameter and action explains itself on hover via instant custom tooltips (no native `title` delay, no `help` cursor). Crop gestures (FR-1.10) must update the preview live every frame — throttled, never idle-debounced.
- **FR-8.8** Optional **auto-compute** mode: when enabled, any solve-affecting change triggers a (debounced) recompute automatically. Off by default — it is intended for machines fast enough to re-solve casually; the running solve is cancelled cleanly on each retrigger (FR-5.6).
- **FR-8.9** Dark mode: the UI follows the system color scheme by default, with a manual auto/dark/light override persisted across sessions. The simulated result keeps its physical board colors regardless of UI theme (the canvas depicts the artwork, not the chrome).

## 4. Non-Functional Requirements

- **NFR-1 Zero-install**: plain HTML/CSS/JS (ES modules), no build step, no runtime dependencies, works from `file://` or any static server. Latest Chrome/Safari/Firefox.
- **NFR-2 Privacy**: no network requests at all; images stay local.
- **NFR-3 Memory**: peak working-set bounded (~hundreds of MB max); line-pixel caches sized to working resolution and freed/rebuilt on parameter change (see EC-20).
- **NFR-4 Core purity**: solver + geometry + image ops are pure JS modules with **no DOM/browser APIs**, runnable and unit-tested under Node.
- **NFR-5 Testability**: automated Node tests cover geometry (pin placement, line rasterization), solver invariants (determinism, admissibility rules, monotone error reduction, stop reasons), and exporter round-trip (export → import → identical render input).
- **NFR-6 Code layout**: `core/` (pure logic) vs `ui/` (DOM) separation enforced so Phase 2 can import `core/` directly.

## 5. Acceptance Criteria (Phase 1 done when…)

1. Drop in a portrait photo, press Compute with defaults → recognizable face in < 30 s.
2. Animation scrubbing through 3 000 lines is smooth (no full redraw jank).
3. Exported JSON re-imported renders pixel-identical result.
4. All edge cases in `EDGE_CASES.md` marked **must-handle** behave as specified.
5. Node test suite passes.
