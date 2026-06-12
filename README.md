# String Art Studio

Software for a DIY two-stepper string art machine (rotating circular base +
string feeder). **Phase 1** (this repo state): convert an image into an ordered
pin sequence with full simulation, visualization, and customization — no
machine motion yet.

## Run

Zero install: open [index.html](index.html) in any modern browser
(double-click works — no server, no build, no network; images never leave your
machine). Or serve statically:

```sh
python3 -m http.server   # then http://localhost:8000
```

## Use

1. Drop / paste an image (or click **Load image**).
2. Frame it directly on the image — scroll to zoom, drag to pan — then adjust
   tone, frame, and solver parameters (hover any label for an explanation; try
   the **Portrait** preset for photos, or save your own once tuned).
3. **Compute** — watch the greedy solver thread live; cancel anytime, partial
   results stay usable. Enable **Auto** in the header to recompute on every
   change (fast machines).
4. Play back the threading order (space / arrows / scrub), check the residual
   heat-map, then export:
   - **PNG** — simulated render,
   - **JSON** — canonical pin sequence + parameters (the Phase 2 machine input,
     re-importable here),
   - **TXT** — one pin number per line, for threading by hand.

## Tests

```sh
npm test          # = node --test test/
```

Core logic (`js/core/`) is pure JS with no DOM dependencies — the same modules
the browser runs are unit-tested under Node and will be consumed by the Phase 2
motion planner.

## Docs

- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) — functional & non-functional requirements
- [docs/EDGE_CASES.md](docs/EDGE_CASES.md) — edge-case catalog (EC-1…EC-39)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — module design, solver, sequence JSON schema
- [docs/ROADMAP.md](docs/ROADMAP.md) — Phase 2 (motion/G-code) and beyond
