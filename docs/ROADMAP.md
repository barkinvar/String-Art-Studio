# Roadmap — DIY String Art Machine Software

## Phase 1 — Image → String Art simulation & visualization  ← **current**
Scope: `REQUIREMENTS.md`. Deliverable: browser app producing a validated,
versioned pin-sequence JSON + faithful simulation.

## Phase 2 — Motion planning & machine control (out of scope now, interfaces fixed)
Consumes Phase 1 JSON. Will need (captured here so Phase 1 choices don't block them):
- Kinematic model of the two-motor setup: rotary base (frame angle) + string
  feeder/arm; mapping pin index → base rotation with shortest-path moves and
  backlash compensation.
- Pin physical diameter & wrap direction (over/under, CW/CCW around each pin) —
  determines actual thread path; may require augmenting the schema with a
  per-step wrap flag → schema v2, additive.
- G-code or direct step-stream generation; homing; feed rates; acceleration.
- Tension management hooks (dwell times, slack moves).
- Resume-after-power-loss: machine progress is just an index into the sequence —
  Phase 1's scrub-to-line-k view doubles as the resume UI.
- Manual-threading assistant mode (already partially served by Phase 1 playback:
  large pin-number display while stepping).

## Phase 3 — Candidates / later
- Multi-color threads (schema already an array of threads).
- Non-circular frames (geometry module isolation makes this additive).
- Weight-mask painting (brush over face to prioritize).
- Solver upgrades: lookahead beam search, simulated annealing post-pass.
- Physical calibration: photograph the real result, diff against simulation,
  auto-tune line weight.
