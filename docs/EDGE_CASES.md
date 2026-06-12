# Edge-Case Catalog — Image → String Art (Phase 1)

Every case lists: trigger, required behavior, and priority
(**M** = must handle, **S** = should handle, **N** = nice to have).
Test IDs reference the Node test suite where automatable.

## A. Image input

| ID | Case | Required behavior | Pri |
|---|---|---|---|
| EC-1 | Corrupt / non-image file dropped (e.g. `.pdf`, truncated JPEG) | Visible error toast "Couldn't read that file as an image"; app state unchanged; previous image (if any) intact. | M |
| EC-2 | Image with alpha (logo PNG, transparent background) | Composite onto white (or black in invert mode) **before** grayscale; no garbage from undefined RGB under zero alpha. | M |
| EC-3 | Extreme aspect ratio (e.g. 4000×200 panorama) | Center-crop square still works; pan range lets user reach both ends; zoom ≥ 1 always fills the circle (no undefined pixels inside frame). | M |
| EC-4 | Tiny image (e.g. 16×16 favicon) | Upscaled to working resolution without crash; result will be blurry — acceptable, no special casing beyond nearest/bilinear sampling. | M |
| EC-5 | Huge image (50 MP+) | Downscale immediately on decode; no full-res buffers retained; no tab crash. Use `createImageBitmap` with `resizeWidth` when available. | M |
| EC-6 | EXIF-rotated phone photo | Displays upright (decode path must honor orientation). | M |
| EC-7 | Animated GIF / multi-frame | Use first frame; no error. | S |
| EC-8 | Grayscale-already / 1-bit image | Works identically (grayscale conversion is a no-op pass). | M |
| EC-9 | Pure white (or post-preprocessing fully bright) image | Solver finds no scoring line → stops at line 0 or after threshold, reports stop reason "below improvement threshold"; UI shows empty/near-empty result + explanatory message, **not** a hang or 20 000 useless lines. | M |
| EC-10 | Pure black image | Solver runs to max lines (every line helps); thread-length estimate shown so user sees the physical cost; no infinite loop since max-lines always bounds. | M |
| EC-11 | Paste/drop while a solve is running | Current solve canceled cleanly, new image loaded, result marked stale. | M |

## B. Parameters & geometry

| ID | Case | Required behavior | Pri |
|---|---|---|---|
| EC-12 | `minPinSeparation ≥ pinCount / 2` | Every chord inadmissible. Validate on input: clamp to `floor(pinCount/2) − 1` with visible warning before solving. | M |
| EC-13 | Pin count 3–5 (degenerate frames) | Solver runs; with separation auto-clamped (EC-12) admissible moves exist; result is trivially coarse — fine. | M |
| EC-14 | Pin count changed after solve | Result marked stale; old sequence not renderable against new geometry (sequence stores its own pin count; renderer uses the stored one until recompute). | M |
| EC-15 | Solver deadlock: all admissible chords from current pin already used (duplicates disallowed, high line count, low pin count) | Terminate with stop reason `no admissible moves`; partial sequence valid and exportable. Never crash/loop. | M |
| EC-16 | Max lines > distinct chord count (`N·(N−min·2)/2`-ish) with duplicates disallowed | Same as EC-15 — stops early with reason; UI suggests enabling duplicates or adding pins. | M |
| EC-17 | Line weight 255 (full black per pass) | Each pixel saturates in one pass; solver still terminates (scores hit 0 → threshold stop). | M |
| EC-18 | Line weight ~1 (near-transparent) | Needs many passes per region; duplicates-disallowed may deadlock early → stop reason surfaces it; allow-duplicates path works. | S |
| EC-19 | Start pin ≥ pin count (stale value after pin-count change) | Clamp modulo/validate with feedback. | M |
| EC-20 | Working resolution or pin count change | All cached line rasterizations invalidated and rebuilt; no mixed-resolution artifacts; old caches released (memory). | M |
| EC-21 | Frame diameter absurd (0, negative, 10 km) | Clamp to 50–5000 mm; only affects length stats, never the solve. | S |
| EC-22 | Non-integer / garbage typed into numeric fields | Parse-or-revert to last valid; never `NaN` into the solver. A `NaN` that reaches scoring poisons every comparison silently — validate at the boundary. | M |

## C. Solver correctness

| ID | Case | Required behavior | Pri |
|---|---|---|---|
| EC-23 | Determinism | Same image + params ⇒ byte-identical sequence (test: run twice, compare). Tie-breaking on equal scores must be defined (lowest pin index wins). | M |
| EC-24 | Chord pixel coverage at steep angles | Rasterization must not leave gaps (use supercover/Bresenham; test: every chord's pixel count ≥ chord length in px). | M |
| EC-25 | Chords between adjacent pins lie partly outside the inscribed circle on a square grid | Rasterizer clamps to image bounds; out-of-circle pixels carry zero weight (FR-2.7) so rim chords aren't artificially attractive. | M |
| EC-26 | Error must never increase | Subtracting clamped line weight is monotone; test asserts total remaining darkness is non-increasing per step. | M |
| EC-27 | Pixels crossed by many lines | Darkness clamps at 0 (no negative wraparound); typed-array math must clamp explicitly. | M |
| EC-28 | Score of zero-length candidate set | If candidate list is empty → EC-15 path, not `max(−∞)`/undefined. | M |

## D. UI / lifecycle

| ID | Case | Required behavior | Pri |
|---|---|---|---|
| EC-29 | Scrub slider dragged rapidly | Rendering keeps up via incremental strategy (cached snapshots every k lines + delta draw); never re-renders 20 000 lines per pointer event from scratch. | M |
| EC-30 | Tab backgrounded during solve | Solve continues (chunked via timer, not rAF-only) or pauses-and-resumes; never silently dies. | S |
| EC-31 | Export pressed mid-solve | Exports the partial sequence as-is, marked `"partial": true` with stop reason `"in progress"`. | S |
| EC-32 | `localStorage` unavailable (private mode) or contains stale/corrupt params from an older version | Fall back to defaults silently; schema-version the stored blob. | M |
| EC-33 | Import of hand-edited / invalid JSON | Validate schema version, pin indices in range, sequence length ≥ 2; reject with specific message ("entry 17: pin 412 out of range for 240 pins"). | M |
| EC-34 | Window resized / devicePixelRatio change (monitor switch) | Canvases re-scale crisply; no stretched blur. | S |
| EC-35 | Very high render line width on export at 4096 px | Width scales proportionally to export resolution (defined in px-at-working-res, scaled on export). | S |

## E. Physical-realism caveats (documented, not solved in Phase 1)

| ID | Case | Behavior | Pri |
|---|---|---|---|
| EC-36 | Thread sag / tension variation | Simulation assumes ideal straight chords; noted in UI help text. | N |
| EC-37 | Pin physical diameter (thread wraps around pin, not a point) | Point-pin assumption documented; pin-diameter offset is a Phase 2 motion concern. | N |
| EC-38 | Thread buildup at pins after many wraps | Out of scope; flagged in help text for >5 000-line designs. | N |
| EC-39 | Moiré/interference between simulation rendering and screen | Cosmetic; mitigated by DPR-aware rendering (FR-6.2). | N |
