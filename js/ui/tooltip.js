/* ui/tooltip.js — instant custom tooltips for any element with [data-hint].
 * Replaces native title popups (slow, plus the cursor:help question mark the
 * native approach pushed us toward). Plain cursor, ink-on-paper bubble,
 * positioned below the element and clamped to the viewport.
 */
(function () {
  "use strict";

  const tip = document.createElement("div");
  tip.id = "hint-tip";
  document.body.appendChild(tip);

  let timer = 0;
  let current = null;

  function hide() {
    clearTimeout(timer);
    tip.classList.remove("show");
    current = null;
  }

  function show(el) {
    tip.textContent = el.dataset.hint;
    tip.classList.add("show");
    // measure after content is set
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = Math.min(Math.max(8, r.left), window.innerWidth - tw - 8);
    let y = r.bottom + 8;
    if (y + th > window.innerHeight - 8) y = r.top - th - 8;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  }

  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest ? e.target.closest("[data-hint]") : null;
    if (t === current) return;
    hide();
    if (!t || !t.dataset.hint) return;
    current = t;
    timer = setTimeout(() => show(t), 120);
  });

  document.addEventListener("mouseout", (e) => {
    if (current && !current.contains(e.relatedTarget)) hide();
  });
  document.addEventListener("pointerdown", hide);
  document.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
})();
