/* ui/dropdown.js — custom dropdown replacing native <select> rendering.
 * Native OS dropdown panels ignore the app theme, look dated, and can render
 * option text unreadably (see docs/DESIGN.md). The native <select> stays in
 * the DOM as the source of truth: value, options, and 'change' events keep
 * working for all existing code. Programmatic `sel.value = x` assignments are
 * intercepted via an instance property so the trigger label stays in sync.
 */
(function () {
  "use strict";
  const NS = (globalThis.SA = globalThis.SA || {});
  NS.ui = NS.ui || {};

  const instances = new WeakMap();
  const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  let openInstance = null;

  document.addEventListener("pointerdown", (e) => {
    if (openInstance && !openInstance.wrap.contains(e.target)) openInstance.close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openInstance) openInstance.close();
  });

  function enhance(sel) {
    if (instances.has(sel)) return instances.get(sel);

    const wrap = document.createElement("div");
    wrap.className = "dd";
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add("dd-native");
    sel.tabIndex = -1;

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "dd-trigger";
    const label = document.createElement("span");
    label.className = "dd-label";
    const chevron = document.createElement("span");
    chevron.className = "dd-chevron";
    trigger.append(label, chevron);

    const menu = document.createElement("div");
    menu.className = "dd-menu";
    menu.hidden = true;
    wrap.append(trigger, menu);

    function updateLabel() {
      const o = sel.options[sel.selectedIndex];
      label.textContent = o ? o.textContent : "";
    }

    function markSelected() {
      for (const it of menu.querySelectorAll(".dd-item")) {
        it.classList.toggle("dd-selected", it.dataset.value === valueDesc.get.call(sel));
      }
    }

    function pick(v) {
      valueDesc.set.call(sel, v);
      updateLabel();
      markSelected();
      close();
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function rebuild() {
      menu.innerHTML = "";
      const addOption = (o) => {
        const it = document.createElement("div");
        it.className = "dd-item" + (o.disabled ? " dd-disabled" : "");
        it.textContent = o.textContent;
        it.dataset.value = o.value;
        if (!o.disabled) it.addEventListener("click", () => pick(o.value));
        menu.appendChild(it);
      };
      for (const child of sel.children) {
        if (child.tagName === "OPTGROUP") {
          const g = document.createElement("div");
          g.className = "dd-group";
          g.textContent = child.label;
          menu.appendChild(g);
          for (const o of child.children) addOption(o);
        } else if (child.tagName === "OPTION") {
          addOption(child);
        }
      }
      updateLabel();
      markSelected();
    }

    function open() {
      if (openInstance && openInstance !== inst) openInstance.close();
      rebuild(); // options may have changed since last open
      menu.hidden = false;
      wrap.classList.add("dd-open");
      openInstance = inst;
    }
    function close() {
      menu.hidden = true;
      wrap.classList.remove("dd-open");
      if (openInstance === inst) openInstance = null;
    }

    trigger.addEventListener("click", () => (menu.hidden ? open() : close()));
    trigger.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const opts = [...sel.options].filter((o) => !o.disabled);
        if (!opts.length) return;
        const cur = valueDesc.get.call(sel);
        const i = opts.findIndex((o) => o.value === cur);
        const next = opts[(i + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length];
        pick(next.value);
      }
    });

    // keep the trigger label honest under programmatic `sel.value = x`
    Object.defineProperty(sel, "value", {
      get() { return valueDesc.get.call(sel); },
      set(v) { valueDesc.set.call(sel, v); updateLabel(); markSelected(); },
      configurable: true,
    });

    const inst = { sel, wrap, refresh: rebuild, close };
    instances.set(sel, inst);
    rebuild();
    return inst;
  }

  function refresh(sel) {
    const i = instances.get(sel);
    if (i) i.refresh();
  }

  function enhanceAll(root) {
    for (const s of (root || document).querySelectorAll("select")) enhance(s);
  }

  NS.ui.dropdown = { enhance, refresh, enhanceAll };
})();
