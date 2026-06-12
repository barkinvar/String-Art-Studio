/* ui/app.js — application state machine and wiring.
 * Owns: image → working maps pipeline, chunked solve loop with cancellation
 * (FR-5.x), staleness tracking (FR-2.8/8.5), playback, stats, export/import.
 */
(function () {
  "use strict";
  const SA = globalThis.SA;
  const C = SA.ui.controls;
  const G = SA.geometry;
  const IP = SA.imageproc;
  const SV = SA.solver;
  const SQ = SA.sequence;
  const R = SA.ui.renderer;

  const $ = (id) => document.getElementById(id);
  const els = {
    controls: $("controls-panel"),
    preset: $("preset-select"),
    presetSave: $("btn-save-preset"),
    presetDelete: $("btn-delete-preset"),
    reset: $("btn-reset"),
    compute: $("btn-compute"),
    autoCompute: $("auto-compute"),
    theme: $("btn-theme"),
    status: $("status-text"),
    stale: $("stale-badge"),
    warnings: $("warnings"),
    fileInput: $("file-input"),
    btnLoad: $("btn-load"),
    sidebar: $("sidebar"),
    target: $("target-canvas"),
    targetHint: $("target-hint"),
    viewSelect: $("view-select"),
    result: $("result-canvas"),
    overlay: $("overlay-canvas"),
    play: $("btn-play"),
    stepBack: $("btn-step-back"),
    stepFwd: $("btn-step-fwd"),
    toEnd: $("btn-to-end"),
    speed: $("speed-range"),
    speedOut: $("speed-out"),
    scrub: $("scrub"),
    playInfo: $("play-info"),
    pinDisplay: $("pin-display"),
    stats: $("stats"),
    exportPng: $("btn-export-png"),
    exportJson: $("btn-export-json"),
    exportTxt: $("btn-export-txt"),
    btnImport: $("btn-import"),
    importInput: $("import-input"),
    toast: $("toast"),
  };

  const PREVIEW_KEYS = new Set([
    "zoom", "panX", "panY", "brightness", "contrast", "gamma",
    "invert", "edgeEmphasis", "centerFocus", "workRes",
  ]);

  const STOP_LABELS = {
    maxLines: "reached max lines",
    belowThreshold: "diminishing returns — no line above threshold",
    noAdmissibleMoves: "no admissible moves left (try allowing repeated chords or more pins)",
    threadLimit: "thread limit reached",
    cancelled: "cancelled",
    inProgress: "in progress",
  };

  const app = {
    bitmap: null,
    work: null,        // {darkness (pristine), weights, size}
    solver: null,
    solveCtx: null,    // {v, frame, t0, residualRef}
    runToken: 0,
    solving: false,
    result: null,      // {seq, frame, stats, cumMm, residual, partial, stopReason, paramsSnapshot, solveMs, imported, renderCfg}
    stale: false,
  };

  const renderer = new R.ResultRenderer(els.result, els.overlay);
  let animator = null;

  // ---------- helpers ----------

  let toastTimer = 0;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove("show"), 4000);
  }

  function setStatus(msg) { els.status.textContent = msg; }

  function setStale(on) {
    app.stale = on;
    els.stale.hidden = !on;
    els.compute.classList.toggle("attention", on);
  }

  function fmtLen(mm) {
    return mm >= 1000 ? (mm / 1000).toFixed(1) + " m" : Math.round(mm) + " mm";
  }

  function effectiveMinSep(v) {
    return Math.max(1, Math.min(v.minSeparation, Math.floor(v.pinCount / 2) - 1));
  }

  function refreshWarnings() {
    const v = C.values();
    const msgs = [];
    const eff = effectiveMinSep(v);
    if (eff !== v.minSeparation) msgs.push(`Min pin gap clamped to ${eff} for ${v.pinCount} pins.`);
    if (v.startPin >= v.pinCount) msgs.push(`Start pin ${v.startPin} wraps to ${v.startPin % v.pinCount} (only ${v.pinCount} pins).`);
    els.warnings.textContent = msgs.join(" ");
    els.warnings.hidden = msgs.length === 0;
  }

  function download(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------- image → working maps ----------

  function rebuildWork() {
    if (!app.bitmap) return;
    const v = C.values();
    const size = parseInt(v.workRes, 10);
    const cv = document.createElement("canvas");
    cv.width = cv.height = size;
    const ctx = cv.getContext("2d", { willReadFrequently: true });

    // crop window: zoom ≥ 1 always fills the square; pan reaches the edges (EC-3)
    const iw = app.bitmap.width, ih = app.bitmap.height;
    const side = Math.min(iw, ih) / v.zoom;
    const sx = (iw - side) / 2 + v.panX * ((iw - side) / 2);
    const sy = (ih - side) / 2 + v.panY * ((ih - side) / 2);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(app.bitmap, sx, sy, side, side, 0, 0, size, size);

    const rgba = ctx.getImageData(0, 0, size, size).data;
    const gray = IP.grayscaleFromRGBA(rgba, size, size, v.invert ? 0 : 1); // EC-2
    const darkness = IP.toDarkness(gray, v);
    const weights = IP.computeWeights(darkness, size, v);
    app.work = { darkness, weights, size };
    drawTargetPreview();
  }

  // rAF-throttled, not debounced: the preview must track the gesture live
  // (a debounce only fires after the pointer stops — that felt laggy).
  let rebuildPending = false;
  function rebuildWorkDebounced() {
    if (rebuildPending) return;
    rebuildPending = true;
    requestAnimationFrame(() => {
      rebuildPending = false;
      rebuildWork();
    });
  }

  function drawTargetPreview() {
    const mode = els.viewSelect.value;
    const showResidual = mode === "residual" && app.result && app.result.residual;
    let map, size, weights;
    if (showResidual) {
      map = app.result.residual;
      size = Math.round(Math.sqrt(map.length));
      weights = null;
    } else if (app.work) {
      map = app.work.darkness;
      size = app.work.size;
      weights = app.work.weights;
    } else {
      return;
    }
    els.targetHint.hidden = true;
    els.target.width = els.target.height = size;
    const ctx = els.target.getContext("2d");
    const img = ctx.createImageData(size, size);
    const invert = C.get("invert");
    const c = size / 2, r = size / 2 - 0.5;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const o = i * 4;
        const inside = weights ? weights[i] > 0 : Math.hypot(x + 0.5 - c, y + 0.5 - c) <= r;
        const d = map[i];
        if (showResidual) {
          // white→red heat ramp: red = unserved darkness
          img.data[o] = 255;
          img.data[o + 1] = img.data[o + 2] = Math.round(255 * (1 - d));
        } else {
          const lum = invert ? d * 255 : (1 - d) * 255;
          img.data[o] = img.data[o + 1] = img.data[o + 2] = Math.round(lum);
        }
        img.data[o + 3] = inside ? 255 : 36; // dim everything outside the frame (FR-2.7)
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // ---------- solve ----------

  function rendererCfg(v, frame) {
    return {
      pinCount: frame ? frame.pinCount : v.pinCount,
      pin0: frame ? frame.pin0 : v.pin0,
      direction: frame ? frame.direction : v.direction,
      invert: v.invert,
      opacity: v.renderOpacity,
      widthWorkPx: v.renderWidth,
      workRes: parseInt(v.workRes, 10),
      totalLinesHint: v.maxLines,
      showPins: v.showPins,
    };
  }

  function cancelSolve(finalize) {
    app.runToken++;
    if (app.solving && app.solver && !app.solver.state.done) {
      app.solver.cancel();
      if (finalize) finishSolve();
    }
    app.solving = false;
    updateComputeButton();
  }

  function compute() {
    if (!app.bitmap) {
      toast("Load an image first (or click Sample).");
      return;
    }
    cancelSolve(false);
    rebuildWork(); // ensure maps match current params exactly
    const v = C.values();
    const size = app.work.size;
    const darkness = app.work.darkness.slice(); // solver mutates its copy; pristine stays for previews
    const pins = G.pinPositions(v.pinCount, size, v.pin0, v.direction);
    const mmPerPx = v.diameterMm / size;
    const params = {
      maxLines: v.maxLines,
      lineWeight: v.lineWeight / 255,
      minSeparation: v.minSeparation,
      maxChordUses: v.allowDuplicates ? v.maxChordUses : 1,
      stopThreshold: v.stopThreshold,
      startPin: v.startPin,
      maxThreadPx: v.threadLimitM > 0 ? (v.threadLimitM * 1000) / mmPerPx : 0,
    };
    app.solver = SV.createSolver({ darkness, weights: app.work.weights, size, pinCount: v.pinCount, pins, params });
    app.solveCtx = {
      v,
      frame: { pinCount: v.pinCount, pin0: v.pin0, pin0Angle: G.PIN0_ANGLES[v.pin0], direction: v.direction, diameterMm: v.diameterMm },
      t0: performance.now(),
      residualRef: darkness,
    };
    app.result = null;
    setStale(false);
    app.solving = true;
    updateComputeButton();
    setPlaybackEnabled(false);
    renderer.reset(app.solver.sequence, rendererCfg(v));
    renderer.drawOverlay(-1);

    const token = ++app.runToken;
    const tick = () => {
      if (token !== app.runToken) return; // superseded or cancelled (FR-5.6)
      const sv = app.solver;
      const deadline = performance.now() + 35; // FR-5.1 UI budget
      let res = { done: false };
      while (!res.done && performance.now() < deadline) res = sv.step();
      renderer.appendTo(sv.state.linesPlaced);
      setStatus(`Solving… ${sv.state.linesPlaced.toLocaleString()} / ${v.maxLines.toLocaleString()} lines`);
      if (res.done) finishSolve();
      else setTimeout(tick, 0); // timer-based so background tabs keep going (EC-30)
    };
    setTimeout(tick, 0);
  }

  function finishSolve() {
    const sv = app.solver;
    const ctx = app.solveCtx;
    if (!sv || !ctx) return;
    app.solving = false;
    const st = sv.stats();
    const seq = sv.sequence;
    const cum = SQ.cumulativeLengthsMm(seq, ctx.frame.pinCount, ctx.frame.diameterMm);
    app.result = {
      seq,
      frame: ctx.frame,
      stats: st,
      cumMm: cum,
      residual: ctx.residualRef,
      partial: st.stopReason === SV.STOP.CANCELLED || st.stopReason === SV.STOP.IN_PROGRESS,
      stopReason: st.stopReason,
      paramsSnapshot: { ...ctx.v },
      solveMs: Math.round(performance.now() - ctx.t0),
      imported: false,
      renderCfg: rendererCfg(ctx.v, ctx.frame),
    };
    updateComputeButton();
    setupPlayback();
    refreshStats();
    drawTargetPreview(); // residual view may be selected
    setStatus(`Done — ${st.lines.toLocaleString()} lines (${STOP_LABELS[st.stopReason] || st.stopReason}).`);
  }

  function updateComputeButton() {
    els.compute.textContent = app.solving ? "Cancel" : "Compute";
    els.compute.classList.toggle("danger", app.solving);
  }

  // ---------- playback & stats ----------

  function setPlaybackEnabled(on) {
    for (const el of [els.play, els.stepBack, els.stepFwd, els.toEnd, els.scrub]) el.disabled = !on;
  }

  function setupPlayback() {
    const res = app.result;
    const lines = res.seq.length - 1;
    animator.setTotal(lines);
    els.scrub.max = String(lines);
    setPlaybackEnabled(true);
    animator.seekEnd();
  }

  function onFrame(k) {
    const res = app.result;
    if (!res) return;
    renderer.drawTo(k);
    renderer.drawOverlay(res.seq[Math.min(k, res.seq.length - 1)]);
    els.scrub.value = String(k);
    els.playInfo.textContent = `Line ${k.toLocaleString()} / ${(res.seq.length - 1).toLocaleString()}`;
    els.pinDisplay.textContent = `Pin ${res.seq[Math.min(k, res.seq.length - 1)]}`;
    const mm = res.cumMm[Math.min(k, res.cumMm.length - 1)];
    els.pinDisplay.dataset.hint = `Current pin. Thread used so far: ${fmtLen(mm)}`;
  }

  function refreshStats() {
    const res = app.result;
    if (!res) { els.stats.innerHTML = ""; return; }
    const totalMm = res.cumMm[res.cumMm.length - 1];
    const rows = [
      ["Lines", (res.seq.length - 1).toLocaleString()],
      ["Thread", fmtLen(totalMm)],
      ["Distinct pins", `${res.stats.distinctPins} / ${res.frame.pinCount}`],
      ["Stopped", STOP_LABELS[res.stopReason] || res.stopReason],
      ["Solve time", res.imported ? "imported" : (res.solveMs / 1000).toFixed(1) + " s"],
      ["Residual", res.imported ? "–" : (res.stats.residualError * 100).toFixed(1) + "% darkness left"],
    ];
    els.stats.innerHTML = rows
      .map(([k2, v2]) => `<div class="stat"><span>${k2}</span><b>${v2}</b></div>`)
      .join("");
  }

  function rerenderResult() {
    const res = app.result;
    if (!res) return;
    const v = C.values();
    res.renderCfg = rendererCfg({ ...res.paramsSnapshot, renderOpacity: v.renderOpacity, renderWidth: v.renderWidth, showPins: v.showPins }, res.frame);
    const k = animator.pos;
    renderer.reset(res.seq, res.renderCfg);
    renderer.drawTo(k);
    renderer.drawOverlay(res.seq[Math.min(k, res.seq.length - 1)]);
  }

  // ---------- export / import ----------

  function currentExportName(ext) {
    return `stringart-${app.result.frame.pinCount}pins-${app.result.seq.length - 1}lines.${ext}`;
  }

  function exportPng() {
    const res = app.result;
    if (!res) return toast("Nothing to export yet — compute first.");
    const size = parseInt(C.get("exportSize"), 10);
    const c = R.renderSequenceToCanvas(res.seq, res.seq.length - 1, size, res.renderCfg);
    c.toBlob((b) => download(currentExportName("png"), b), "image/png");
  }

  function exportJson() {
    const res = app.result;
    let seq, frame, partial, stopReason, params, stats;
    if (app.solving && app.solver) {
      // EC-31: exporting mid-solve captures the partial sequence
      seq = app.solver.sequence.slice();
      frame = app.solveCtx.frame;
      partial = true;
      stopReason = SV.STOP.IN_PROGRESS;
      params = { ...app.solveCtx.v, effective: app.solver.params };
      stats = {};
    } else if (res) {
      seq = res.seq;
      frame = res.frame;
      partial = res.partial;
      stopReason = res.stopReason;
      params = { ...res.paramsSnapshot, effective: res.stats.params };
      stats = res.imported ? {} : { residualError: res.stats.residualError, solveMs: res.solveMs };
    } else {
      return toast("Nothing to export yet — compute first.");
    }
    const obj = SQ.buildExport({ frame, params, sequence: seq, stats, partial, stopReason, color: C.get("invert") ? "#f5f5f0" : "#000000" });
    download(`stringart-${frame.pinCount}pins-${seq.length - 1}lines.json`, new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }));
  }

  function exportTxt() {
    if (!app.result) return toast("Nothing to export yet — compute first.");
    download(currentExportName("txt"), new Blob([SQ.toText(app.result.seq)], { type: "text/plain" }));
  }

  async function importJson(file) {
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch (e) {
      return toast("That file isn't valid JSON.");
    }
    const res = SQ.validateImport(obj);
    if (!res.ok) return toast("Import failed: " + res.errors[0]);
    cancelSolve(false);
    const d = res.data;
    const v = C.values();
    const frame = {
      pinCount: d.frame.pinCount,
      pin0: typeof d.frame.pin0Angle === "number" ? d.frame.pin0Angle : "top",
      pin0Angle: d.frame.pin0Angle,
      direction: d.frame.direction === "cw" ? "cw" : "ccw",
      diameterMm: d.frame.diameterMm || 600,
    };
    const seq = d.threads[0].sequence;
    app.result = {
      seq,
      frame,
      stats: { distinctPins: new Set(seq).size, params: d.params || {} },
      cumMm: SQ.cumulativeLengthsMm(seq, frame.pinCount, frame.diameterMm),
      residual: null,
      partial: !!d.partial,
      stopReason: d.stopReason || "maxLines",
      paramsSnapshot: { ...v },
      solveMs: 0,
      imported: true,
      renderCfg: rendererCfg(v, frame),
    };
    renderer.reset(seq, app.result.renderCfg);
    setupPlayback();
    refreshStats();
    setStale(false);
    setStatus(`Imported ${seq.length - 1} lines for ${frame.pinCount} pins.`);
  }

  // ---------- presets UI ----------

  function refreshPresetSelect(selected) {
    els.preset.innerHTML = "";
    const ph = document.createElement("option");
    ph.value = "";
    ph.textContent = "Select Preset";
    els.preset.appendChild(ph);
    const custom = document.createElement("option");
    custom.value = "__custom__";
    custom.textContent = "Custom — unsaved";
    custom.disabled = true;
    els.preset.appendChild(custom);
    const addGroup = (label, names) => {
      if (!names.length) return;
      const og = document.createElement("optgroup");
      og.label = label;
      for (const n of names) {
        const o = document.createElement("option");
        o.value = o.textContent = n;
        og.appendChild(o);
      }
      els.preset.appendChild(og);
    };
    addGroup("Built-in", C.builtinPresetNames());
    addGroup("Saved", C.customPresetNames());
    els.preset.value = selected || "";
    if (SA.ui.dropdown) SA.ui.dropdown.refresh(els.preset);
    refreshPresetButtons();
  }

  function refreshPresetButtons() {
    const v = els.preset.value;
    els.presetDelete.hidden = !C.isCustomPreset(v);
    els.presetSave.classList.toggle("attention", v === "__custom__");
  }

  function savePresetFlow() {
    const current = els.preset.value;
    const suggestion = C.isCustomPreset(current) ? current : "";
    const name = (prompt("Preset name:", suggestion) || "").trim();
    if (!name) return;
    if (C.builtinPresetNames().includes(name)) {
      toast(`"${name}" is a built-in preset — pick another name.`);
      return;
    }
    C.saveCustomPreset(name);
    refreshPresetSelect(name);
    setStatus(`Preset "${name}" saved.`);
  }

  // ---------- theme ----------

  const THEME_KEY = "stringart.theme.v1";
  const THEME_ORDER = ["auto", "dark", "light"];
  const THEME_LABELS = { auto: "◐ Auto", dark: "● Dark", light: "○ Light" };

  function applyTheme(mode) {
    if (mode === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = mode;
    els.theme.textContent = THEME_LABELS[mode];
  }

  function initTheme() {
    let mode = "auto";
    try { mode = localStorage.getItem(THEME_KEY) || "auto"; } catch (e) { /* EC-32 */ }
    if (!THEME_ORDER.includes(mode)) mode = "auto";
    applyTheme(mode);
    els.theme.addEventListener("click", () => {
      const cur = document.documentElement.dataset.theme || "auto";
      mode = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
      applyTheme(mode);
      try { localStorage.setItem(THEME_KEY, mode); } catch (e) { /* EC-32 */ }
    });
  }

  // ---------- auto compute ----------

  const AUTO_KEY = "stringart.auto.v1";
  let autoTimer = 0;

  function autoComputeEnabled() {
    return els.autoCompute.checked;
  }

  function scheduleAutoCompute() {
    if (!autoComputeEnabled() || !app.bitmap) return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      if (autoComputeEnabled() && app.bitmap) compute();
    }, 450);
  }

  // ---------- parameter change routing ----------

  function onParamChange(key, value, affects) {
    refreshWarnings();
    if (key === "*preset*" || key === "*reset*") {
      els.preset.value = key === "*preset*" ? value : "";
      refreshPresetButtons();
      if (app.bitmap) rebuildWorkDebounced();
      if (app.result) setStale(true);
      rerenderResult();
      scheduleAutoCompute();
      return;
    }
    // any manual tweak makes the selected preset "modified"
    if (els.preset.value && els.preset.value !== "__custom__") {
      els.preset.value = "__custom__";
      refreshPresetButtons();
    }
    if (PREVIEW_KEYS.has(key) && app.bitmap) rebuildWorkDebounced();
    if (affects === "solve") {
      if (app.result || app.solving) setStale(true);
      scheduleAutoCompute();
    } else if (affects === "render") {
      rerenderResult();
    } else if (affects === "stats" && app.result) {
      app.result.frame.diameterMm = C.get("diameterMm");
      app.result.cumMm = SQ.cumulativeLengthsMm(app.result.seq, app.result.frame.pinCount, app.result.frame.diameterMm);
      refreshStats();
    }
  }
  
  // ---------- direct crop manipulation (wheel zoom + drag pan on the image) ----------

  function initCropGestures() {
    const tc = els.target;
    tc.style.touchAction = "none";
    let drag = null;

    tc.addEventListener("pointerdown", (e) => {
      if (!app.bitmap) return;
      drag = { x: e.clientX, y: e.clientY, panX: C.get("panX"), panY: C.get("panY") };
      tc.setPointerCapture(e.pointerId);
      tc.classList.add("grabbing");
    });
    tc.addEventListener("pointermove", (e) => {
      if (!drag || !app.bitmap) return;
      const rect = tc.getBoundingClientRect();
      const iw = app.bitmap.width, ih = app.bitmap.height;
      const side = Math.min(iw, ih) / C.get("zoom");
      const halfX = (iw - side) / 2, halfY = (ih - side) / 2;
      const dxImg = ((e.clientX - drag.x) * side) / rect.width;
      const dyImg = ((e.clientY - drag.y) * side) / rect.height;
      if (halfX > 0) C.set("panX", drag.panX - dxImg / halfX);
      if (halfY > 0) C.set("panY", drag.panY - dyImg / halfY);
    });
    const endDrag = () => { drag = null; tc.classList.remove("grabbing"); };
    tc.addEventListener("pointerup", endDrag);
    tc.addEventListener("pointercancel", endDrag);

    tc.addEventListener("wheel", (e) => {
      if (!app.bitmap) return;
      e.preventDefault();
      const zoom = C.get("zoom");
      // proportional to scroll delta: smooth on trackpads (many small deltas),
      // brisk on wheel notches (±120). deltaMode 1 = lines → scale up.
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(-dy * 0.0018);
      const newZoom = Math.min(4, Math.max(1, zoom * factor));
      if (newZoom === zoom) return;
      // zoom toward the cursor: keep the image point under it fixed
      const iw = app.bitmap.width, ih = app.bitmap.height;
      const rect = tc.getBoundingClientRect();
      const u = (e.clientX - rect.left) / rect.width;
      const w = (e.clientY - rect.top) / rect.height;
      const side = Math.min(iw, ih) / zoom;
      const side2 = Math.min(iw, ih) / newZoom;
      const sx = (iw - side) / 2 + C.get("panX") * ((iw - side) / 2);
      const sy = (ih - side) / 2 + C.get("panY") * ((ih - side) / 2);
      const px = sx + u * side, py = sy + w * side;
      const hx = (iw - side2) / 2, hy = (ih - side2) / 2;
      C.set("zoom", newZoom);
      C.set("panX", hx > 0 ? (px - u * side2 - hx) / hx : 0);
      C.set("panY", hy > 0 ? (py - w * side2 - hy) / hy : 0);
    }, { passive: false });
  }

  // ---------- init ----------

  function onImage(bmp, name) {
    if (app.solving) cancelSolve(true); // EC-11: finalize the partial, then move on
    if (app.bitmap && app.bitmap.close) app.bitmap.close();
    app.bitmap = bmp;
    els.target.classList.add("interactive");
    rebuildWork();
    if (app.result) setStale(true);
    if (autoComputeEnabled()) scheduleAutoCompute();
    else setStatus(`Loaded ${name} (${bmp.width}×${bmp.height}). Press Compute — scroll/drag the image to frame it.`);
  }

  function init() {
    C.init(els.controls, onParamChange);
    refreshWarnings();
    initTheme();

    refreshPresetSelect("");
    SA.ui.dropdown.enhanceAll(document);
    els.preset.addEventListener("change", () => {
      const v = els.preset.value;
      if (v && v !== "__custom__") C.applyPreset(v);
      refreshPresetButtons();
    });
    els.presetSave.addEventListener("click", savePresetFlow);
    els.presetDelete.addEventListener("click", () => {
      const v = els.preset.value;
      if (!C.isCustomPreset(v)) return;
      C.deleteCustomPreset(v);
      refreshPresetSelect("");
      setStatus(`Preset "${v}" deleted.`);
    });
    els.reset.addEventListener("click", () => C.resetDefaults());

    try { els.autoCompute.checked = localStorage.getItem(AUTO_KEY) === "1"; } catch (e) { /* EC-32 */ }
    els.autoCompute.addEventListener("change", () => {
      try { localStorage.setItem(AUTO_KEY, els.autoCompute.checked ? "1" : "0"); } catch (e) { /* EC-32 */ }
      if (els.autoCompute.checked && app.stale) scheduleAutoCompute();
    });

    SA.ui.imageload.init({
      onImage,
      onError: toast,
      dropTarget: document.body,
      fileInput: els.fileInput,
    });
    els.btnLoad.addEventListener("click", () => els.fileInput.click());
    els.targetHint.addEventListener("click", () => els.fileInput.click());
    initCropGestures();

    els.compute.addEventListener("click", () => {
      if (app.solving) cancelSolve(true);
      else compute();
    });

    animator = SA.ui.animator.createAnimator({
      onFrame,
      onPlayState: (playing) => { els.play.textContent = playing ? "⏸" : "▶"; },
    });
    els.play.addEventListener("click", () => animator.toggle());
    els.stepBack.addEventListener("click", () => animator.step(-1));
    els.stepFwd.addEventListener("click", () => animator.step(1));
    els.toEnd.addEventListener("click", () => animator.seekEnd());
    els.scrub.addEventListener("input", () => {
      animator.pause();
      animator.seek(parseInt(els.scrub.value, 10));
    });
    const applySpeed = () => {
      const t = parseInt(els.speed.value, 10) / 100;
      const lps = Math.max(1, Math.round(Math.pow(500, t)));
      animator.setSpeed(lps);
      els.speedOut.textContent = lps + " lps";
    };
    els.speed.addEventListener("input", applySpeed);
    applySpeed();

    els.viewSelect.addEventListener("change", drawTargetPreview);
    els.exportPng.addEventListener("click", exportPng);
    els.exportJson.addEventListener("click", exportJson);
    els.exportTxt.addEventListener("click", exportTxt);
    els.btnImport.addEventListener("click", () => els.importInput.click());
    els.importInput.addEventListener("change", () => {
      if (els.importInput.files && els.importInput.files[0]) importJson(els.importInput.files[0]);
      els.importInput.value = "";
    });

    window.addEventListener("resize", () => {
      renderer.handleResize();
      if (app.result) renderer.drawOverlay(app.result.seq[Math.min(animator.pos, app.result.seq.length - 1)]);
    });

    document.addEventListener("keydown", (e) => {
      if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (!app.result) return;
      if (e.code === "Space") { e.preventDefault(); animator.toggle(); }
      else if (e.code === "ArrowLeft") animator.step(e.shiftKey ? -10 : -1);
      else if (e.code === "ArrowRight") animator.step(e.shiftKey ? 10 : 1);
    });

    setPlaybackEnabled(false);
    setStatus("Drop an image anywhere, paste one, or click Load image — then Compute.");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
