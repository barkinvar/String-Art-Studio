/* ui/controls.js — schema-driven parameter panel.
 * Renders every parameter with value/unit/range, clamps out-of-range input
 * (FR-8.1, EC-22), persists to localStorage (FR-8.4, EC-32), applies built-in
 * and user-saved presets (FR-8.3/8.6). Every item carries a `hint` shown on
 * hover so the UI is self-explaining.
 * `affects` drives result-staleness: "solve" invalidates, "render" just redraws.
 */
(function () {
  "use strict";
  const NS = (globalThis.SA = globalThis.SA || {});
  NS.ui = NS.ui || {};

  const STORAGE_KEY = "stringart.params.v1";
  const PRESETS_KEY = "stringart.presets.v1";

  const SCHEMA = [
    {
      group: "Crop", items: [
        { key: "zoom", label: "Zoom", type: "range", min: 1, max: 4, step: 0.01, def: 1, affects: "solve",
          hint: "Crop zoom — or scroll directly on the image. 1 fills the frame with the whole short side." },
        { key: "panX", label: "Pan X", type: "range", min: -1, max: 1, step: 0.01, def: 0, affects: "solve",
          hint: "Horizontal crop offset — or drag the image directly." },
        { key: "panY", label: "Pan Y", type: "range", min: -1, max: 1, step: 0.01, def: 0, affects: "solve",
          hint: "Vertical crop offset — or drag the image directly." },
      ],
    },
    {
      group: "Tone", items: [
        { key: "brightness", label: "Brightness", type: "range", min: -100, max: 100, step: 1, def: 0, affects: "solve",
          hint: "Lighten or darken the target before solving. Darker target = more thread." },
        { key: "contrast", label: "Contrast", type: "range", min: -100, max: 100, step: 1, def: 0, affects: "solve",
          hint: "Spread or compress the tones. More contrast usually reads better in thread." },
        { key: "gamma", label: "Gamma", type: "range", min: 0.2, max: 5, step: 0.05, def: 1, affects: "solve",
          hint: "Mid-tone balance. Above 1 brightens mids (less thread there), below 1 darkens them." },
        { key: "invert", label: "White thread on black", type: "checkbox", def: false, affects: "solve",
          hint: "Simulate light thread on a dark board — the solver then chases bright areas instead of dark ones." },
        { key: "edgeEmphasis", label: "Edge emphasis", type: "range", min: 0, max: 100, step: 1, def: 0, affects: "solve",
          hint: "Boost pixels on strong outlines so facial features and contours get threaded first." },
        { key: "centerFocus", label: "Center focus", type: "range", min: 0, max: 100, step: 1, def: 0, affects: "solve",
          hint: "Weight the middle of the frame higher — keeps centered subjects detailed, backgrounds loose." },
      ],
    },
    {
      group: "Frame & pins", items: [
        { key: "pinCount", label: "Pins", type: "number", min: 3, max: 720, step: 1, def: 240, affects: "solve",
          hint: "Number of nails on the frame rim. More pins = finer angles, slower solve." },
        { key: "diameterMm", label: "Frame Ø", type: "number", min: 50, max: 5000, step: 10, def: 600, unit: "mm", affects: "stats",
          hint: "Real frame diameter. Only affects thread-length estimates, never the pattern." },
        { key: "direction", label: "Numbering", type: "select", options: [["ccw", "Counter-clockwise"], ["cw", "Clockwise"]], def: "ccw", affects: "solve",
          hint: "Pin numbering direction — must match how the physical machine counts pins." },
        { key: "pin0", label: "Pin 0 at", type: "select", options: [["top", "Top"], ["right", "Right"], ["bottom", "Bottom"], ["left", "Left"]], def: "top", affects: "solve",
          hint: "Where pin 0 sits on the frame — must match the machine's home position." },
        { key: "showPins", label: "Show pins", type: "checkbox", def: true, affects: "render",
          hint: "Draw the pin dots on the result. Pin 0 is marked, the current pin is ringed during playback." },
      ],
    },
    {
      group: "Solver", items: [
        { key: "workRes", label: "Resolution", type: "select", options: [["256", "256 px (fast)"], ["384", "384 px"], ["512", "512 px"], ["768", "768 px (fine)"]], def: "512", affects: "solve",
          hint: "Internal grid the solver works on. Higher = finer detail but a slower solve." },
        { key: "maxLines", label: "Max lines", type: "number", min: 1, max: 20000, step: 100, def: 3000, affects: "solve",
          hint: "Upper bound on thread passes. The solver may stop earlier when lines stop helping." },
        { key: "lineWeight", label: "Thread opacity", type: "range", min: 1, max: 255, step: 1, def: 30, affects: "solve",
          hint: "Darkness one thread pass removes — the single most important realism knob. Match it to your real thread on a test piece." },
        { key: "minSeparation", label: "Min pin gap", type: "number", min: 1, max: 359, step: 1, def: 20, affects: "solve",
          hint: "Chords between pins closer than this are skipped — rim-huggers add thread but no image." },
        { key: "allowDuplicates", label: "Allow repeated chords", type: "checkbox", def: false, affects: "solve",
          hint: "Let the thread reuse the same chord several times to deepen very dark areas." },
        { key: "maxChordUses", label: "Max uses per chord", type: "number", min: 2, max: 10, step: 1, def: 3, affects: "solve", showIf: { key: "allowDuplicates", value: true },
          hint: "How many times one chord may be reused when repeats are allowed." },
        { key: "stopThreshold", label: "Stop threshold", type: "range", min: 0, max: 0.05, step: 0.001, def: 0.005, affects: "solve",
          hint: "Stop when the best remaining line gains less than this. 0 = always run to max lines." },
        { key: "startPin", label: "Start pin", type: "number", min: 0, max: 719, step: 1, def: 0, affects: "solve",
          hint: "Pin where the thread is tied off first." },
        { key: "threadLimitM", label: "Thread limit", type: "number", min: 0, max: 10000, step: 10, def: 0, unit: "m", affects: "solve",
          hint: "Stop before the spool runs out, in meters of real thread. 0 = unlimited." },
      ],
    },
    {
      group: "Display", items: [
        { key: "renderOpacity", label: "Line opacity", type: "range", min: 0.05, max: 1, step: 0.01, def: 0.45, affects: "render",
          hint: "Display-only line transparency — tweak to match how your thread actually looks. Doesn't change the sequence." },
        { key: "renderWidth", label: "Line width", type: "range", min: 0.2, max: 3, step: 0.05, def: 1, unit: "px", affects: "render",
          hint: "Display-only line thickness. Doesn't change the sequence." },
        { key: "exportSize", label: "PNG export size", type: "select", options: [["1024", "1024 px"], ["2048", "2048 px"], ["4096", "4096 px"]], def: "2048", affects: "none",
          hint: "Pixel size of the exported PNG render." },
      ],
    },
  ];

  const BUILTIN_PRESETS = {
    "Portrait": { pinCount: 240, maxLines: 3500, lineWeight: 28, minSeparation: 25, edgeEmphasis: 25, centerFocus: 30, gamma: 1.1, workRes: "512", invert: false },
    "High detail": { pinCount: 300, maxLines: 6000, lineWeight: 20, minSeparation: 30, workRes: "768", stopThreshold: 0.003 },
    "Fast draft": { pinCount: 180, maxLines: 1500, lineWeight: 40, minSeparation: 15, workRes: "384" },
    "White on black": { invert: true, lineWeight: 32, centerFocus: 20 },
  };

  // Image-specific keys are excluded from saved presets — a preset describes a
  // style, not a particular photo's crop.
  const PRESET_EXCLUDE = new Set(["zoom", "panX", "panY"]);

  const items = {};
  SCHEMA.forEach((g) => g.items.forEach((it) => (items[it.key] = it)));

  const state = {};
  let customPresets = {};
  let changeCb = () => {};
  const widgets = {};

  function clampValue(it, raw) {
    if (it.type === "checkbox") return !!raw;
    if (it.type === "select") {
      const ok = it.options.some(([v]) => v === String(raw));
      return ok ? String(raw) : it.def;
    }
    let v = typeof raw === "number" ? raw : parseFloat(raw);
    if (Number.isNaN(v)) return state[it.key] ?? it.def; // EC-22: revert, never NaN
    v = Math.min(it.max, Math.max(it.min, v));
    if (it.step >= 1) v = Math.round(v);
    return v;
  }

  function load() {
    const defaults = {};
    for (const k in items) defaults[k] = items[k].def;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const blob = JSON.parse(raw);
        if (blob && blob.v === 1 && blob.values) {
          for (const k in blob.values) {
            if (items[k]) defaults[k] = clampValue(items[k], blob.values[k]);
          }
        }
      }
      const rawP = localStorage.getItem(PRESETS_KEY);
      if (rawP) {
        const blob = JSON.parse(rawP);
        if (blob && blob.v === 1 && blob.presets) customPresets = blob.presets;
      }
    } catch (e) { /* EC-32: corrupt or unavailable storage → defaults */ }
    Object.assign(state, defaults);
  }

  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, values: state })); } catch (e) { /* EC-32 */ }
    }, 250);
  }

  function persistPresets() {
    try { localStorage.setItem(PRESETS_KEY, JSON.stringify({ v: 1, presets: customPresets })); } catch (e) { /* EC-32 */ }
  }

  function setValue(key, raw, { silent = false } = {}) {
    const it = items[key];
    if (!it) return;
    const v = clampValue(it, raw);
    const changed = state[key] !== v;
    state[key] = v;
    syncWidget(key);
    updateVisibility();
    if (changed && !silent) {
      save();
      changeCb(key, v, it.affects);
    }
  }

  function syncWidget(key) {
    const w = widgets[key];
    if (!w) return;
    const it = items[key];
    if (it.type === "checkbox") w.input.checked = !!state[key];
    else w.input.value = String(state[key]);
    if (w.out) w.out.textContent = formatValue(it, state[key]);
  }

  function formatValue(it, v) {
    if (it.type === "checkbox" || it.type === "select") return "";
    const s = it.step < 1 ? v.toFixed(String(it.step).split(".")[1].length) : String(v);
    return it.unit ? `${s} ${it.unit}` : s;
  }

  function updateVisibility() {
    for (const k in items) {
      const it = items[k];
      if (it.showIf && widgets[k]) {
        widgets[k].row.style.display = state[it.showIf.key] === it.showIf.value ? "" : "none";
      }
    }
  }

  function buildRow(it) {
    const row = document.createElement("div");
    row.className = "ctl-row" + (it.type === "checkbox" ? " ctl-check" : "");
    const label = document.createElement("label");
    label.textContent = it.label;
    if (it.hint) label.dataset.hint = it.hint;

    let input;
    if (it.type === "select") {
      input = document.createElement("select");
      for (const [v, text] of it.options) {
        const o = document.createElement("option");
        o.value = v; o.textContent = text;
        input.appendChild(o);
      }
    } else {
      input = document.createElement("input");
      input.type = it.type === "checkbox" ? "checkbox" : it.type === "range" ? "range" : "number";
      if (it.type !== "checkbox") {
        input.min = it.min; input.max = it.max; input.step = it.step;
      }
    }
    // hint lives on the label only — a tooltip popping while adjusting a
    // slider or typing in a field gets in the way
    input.id = "ctl-" + it.key;
    label.htmlFor = input.id;

    const out = it.type === "range" || it.type === "number" ? document.createElement("span") : null;
    if (out) out.className = "ctl-val";

    const evt = it.type === "range" ? "input" : "change";
    input.addEventListener(evt, () => {
      setValue(it.key, it.type === "checkbox" ? input.checked : input.value);
    });
    if (it.type === "number") {
      input.addEventListener("blur", () => syncWidget(it.key)); // snap display back to clamped value
    }

    if (it.type === "checkbox") { row.append(input, label); }
    else { row.append(label, input); if (out) row.append(out); }
    widgets[it.key] = { row, input, out };
    return row;
  }

  function init(container, onChange) {
    changeCb = onChange;
    load();
    for (const g of SCHEMA) {
      const det = document.createElement("details");
      det.open = true;
      const sum = document.createElement("summary");
      sum.textContent = g.group;
      det.appendChild(sum);
      for (const it of g.items) det.appendChild(buildRow(it));
      container.appendChild(det);
    }
    for (const k in items) syncWidget(k);
    updateVisibility();
  }

  // ---------- presets ----------

  function allPresets() {
    return { ...BUILTIN_PRESETS, ...customPresets };
  }

  function applyPreset(name) {
    const patch = allPresets()[name];
    if (!patch) return;
    for (const k in patch) setValue(k, patch[k], { silent: true });
    save();
    changeCb("*preset*", name, "solve");
  }

  /** Snapshot the current style (everything except per-image crop) as a custom preset. */
  function saveCustomPreset(name) {
    const patch = {};
    for (const k in items) {
      if (!PRESET_EXCLUDE.has(k)) patch[k] = state[k];
    }
    customPresets[name] = patch;
    persistPresets();
  }

  function deleteCustomPreset(name) {
    delete customPresets[name];
    persistPresets();
  }

  function resetDefaults() {
    for (const k in items) setValue(k, items[k].def, { silent: true });
    save();
    changeCb("*reset*", null, "solve");
  }

  NS.ui.controls = {
    init,
    get: (k) => state[k],
    set: setValue,
    values: () => ({ ...state }),
    applyPreset,
    saveCustomPreset,
    deleteCustomPreset,
    resetDefaults,
    builtinPresetNames: () => Object.keys(BUILTIN_PRESETS),
    customPresetNames: () => Object.keys(customPresets),
    isCustomPreset: (name) => Object.prototype.hasOwnProperty.call(customPresets, name),
    schemaItems: items,
  };
})();
