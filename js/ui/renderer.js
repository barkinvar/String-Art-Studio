/* ui/renderer.js — canvas rendering of string-art sequences.
 * DPR-aware (FR-6.2, EC-34). Scrubbing stays fast via periodic offscreen
 * snapshots + delta drawing (EC-29). Pins live on a separate overlay canvas so
 * playback markers never force a line redraw.
 */
(function () {
  "use strict";
  const NS = (globalThis.SA = globalThis.SA || {});
  NS.ui = NS.ui || {};
  const G = NS.geometry;

  function sizeCanvasForDPR(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const css = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(css.width * dpr));
    const h = Math.max(1, Math.round(css.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return Math.min(w, h);
  }

  /** Stateless: draw lines [fromLine, toLine) of seq onto ctx.
   * Each chord is stroked individually: segments inside a single stroke() do
   * NOT alpha-accumulate against each other, so batching them into one path
   * flattens every crossing to one uniform translucent wash (the "invisible
   * gray PNG export" bug). Per-line strokes let overlaps build up darkness
   * exactly like real thread. */
  function drawLines(ctx, pins, seq, fromLine, toLine, { stroke, opacity, width }) {
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.globalAlpha = opacity;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    for (let i = fromLine; i < toLine; i++) {
      const a = seq[i], b = seq[i + 1];
      ctx.beginPath();
      ctx.moveTo(pins[2 * a], pins[2 * a + 1]);
      ctx.lineTo(pins[2 * b], pins[2 * b + 1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  class ResultRenderer {
    constructor(canvas, overlay) {
      this.canvas = canvas;
      this.overlay = overlay;
      this.cfg = null;
      this.drawn = 0;
      this.snapshots = [];
      this.snapInterval = 250;
    }

    /** Start fresh for a (new) sequence. cfg: {pinCount, pin0, direction, invert,
     *  opacity, widthWorkPx, workRes, totalLinesHint, showPins} */
    reset(seq, cfg) {
      this.seq = seq;
      this.cfg = cfg;
      this.size = sizeCanvasForDPR(this.canvas);
      sizeCanvasForDPR(this.overlay);
      this.pins = G.pinPositions(cfg.pinCount, this.size, cfg.pin0, cfg.direction);
      this.snapInterval = Math.max(250, Math.ceil((cfg.totalLinesHint || 3000) / 24));
      this.snapshots = [];
      this.drawn = 0;
      this.style = {
        stroke: cfg.invert ? "#f5f5f0" : "#101014",
        opacity: cfg.opacity,
        width: Math.max(0.5, cfg.widthWorkPx * (this.size / cfg.workRes)),
      };
      this._clear();
      this.drawOverlay(-1);
    }

    _clear() {
      const ctx = this.canvas.getContext("2d");
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.cfg.invert ? "#16161a" : "#fbfaf7";
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }

    /** Incremental forward draw (used live during the solve and during playback).
     *  Snapshots are stored sparsely by boundary slot (slot i = i+1 intervals of
     *  lines) so scrubbing back and forth never duplicates them. */
    appendTo(k) {
      k = Math.min(k, this.seq.length - 1);
      if (k <= this.drawn) return;
      const ctx = this.canvas.getContext("2d");
      // draw in snapInterval-sized slices so snapshots land exactly on boundaries
      while (this.drawn < k) {
        const next = Math.min(k, (Math.floor(this.drawn / this.snapInterval) + 1) * this.snapInterval);
        drawLines(ctx, this.pins, this.seq, this.drawn, next, this.style);
        this.drawn = next;
        if (this.drawn % this.snapInterval === 0) {
          const slot = this.drawn / this.snapInterval - 1;
          if (!this.snapshots[slot]) {
            const c = document.createElement("canvas");
            c.width = this.canvas.width;
            c.height = this.canvas.height;
            c.getContext("2d").drawImage(this.canvas, 0, 0);
            this.snapshots[slot] = c;
          }
        }
      }
    }

    /** Random access: show exactly the first k lines (scrubbing, EC-29). */
    drawTo(k) {
      k = Math.max(0, Math.min(k, this.seq.length - 1));
      if (k === this.drawn) return;
      if (k > this.drawn) { this.appendTo(k); return; }
      // going backwards: restore nearest snapshot ≤ k, then delta-draw
      const ctx = this.canvas.getContext("2d");
      let baseSlot = Math.floor(k / this.snapInterval) - 1;
      while (baseSlot >= 0 && !this.snapshots[baseSlot]) baseSlot--;
      if (baseSlot >= 0) {
        ctx.globalAlpha = 1;
        ctx.drawImage(this.snapshots[baseSlot], 0, 0);
        this.drawn = (baseSlot + 1) * this.snapInterval;
      } else {
        this._clear();
        this.drawn = 0;
      }
      drawLines(ctx, this.pins, this.seq, this.drawn, k, this.style);
      this.drawn = k;
    }

    /** Pins + playback markers on the overlay canvas. */
    drawOverlay(currentPin) {
      const ctx = this.overlay.getContext("2d");
      ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
      if (!this.cfg || !this.cfg.showPins) return;
      const dot = Math.max(1.5, this.size / 360);
      ctx.fillStyle = this.cfg.invert ? "rgba(240,240,235,0.7)" : "rgba(30,30,35,0.65)";
      for (let i = 0; i < this.cfg.pinCount; i++) {
        ctx.beginPath();
        ctx.arc(this.pins[2 * i], this.pins[2 * i + 1], dot, 0, Math.PI * 2);
        ctx.fill();
      }
      // pin 0 marker (accent — board color is physical, markers are UI accent;
      // lifted shade on the dark invert board for contrast)
      const accent = this.cfg.invert ? "#6b9bd2" : "#3a6ea5";
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(this.pins[0], this.pins[1], dot * 2, 0, Math.PI * 2);
      ctx.fill();
      if (currentPin >= 0 && currentPin < this.cfg.pinCount) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = dot;
        ctx.beginPath();
        ctx.arc(this.pins[2 * currentPin], this.pins[2 * currentPin + 1], dot * 3.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    /** Window resize / DPR change: rebuild everything at the new size (EC-34). */
    handleResize() {
      if (!this.cfg) return;
      const k = this.drawn;
      this.reset(this.seq, this.cfg);
      this.appendTo(k);
    }
  }

  /** Offscreen render for PNG export (EC-35: width scales with export size). */
  function renderSequenceToCanvas(seq, upToLine, sizePx, cfg) {
    const c = document.createElement("canvas");
    c.width = c.height = sizePx;
    const ctx = c.getContext("2d");
    ctx.fillStyle = cfg.invert ? "#16161a" : "#fbfaf7";
    ctx.fillRect(0, 0, sizePx, sizePx);
    const pins = G.pinPositions(cfg.pinCount, sizePx, cfg.pin0, cfg.direction);
    drawLines(ctx, pins, seq, 0, Math.min(upToLine, seq.length - 1), {
      stroke: cfg.invert ? "#f5f5f0" : "#101014",
      opacity: cfg.opacity,
      width: Math.max(0.5, cfg.widthWorkPx * (sizePx / cfg.workRes)),
    });
    return c;
  }

  NS.ui.renderer = { ResultRenderer, renderSequenceToCanvas, sizeCanvasForDPR, drawLines };
})();
