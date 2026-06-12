/* ui/animator.js — threading-order playback (FR-6.4/6.5).
 * Play/pause, speed (lines/s), single-step, seek. Drives a callback with the
 * current line index; rendering itself lives in the renderer.
 */
(function () {
  "use strict";
  const NS = (globalThis.SA = globalThis.SA || {});
  NS.ui = NS.ui || {};

  function createAnimator({ onFrame, onPlayState }) {
    let total = 0;
    let pos = 0;          // fractional line index
    let playing = false;
    let speed = 30;       // lines per second
    let lastT = 0;
    let raf = 0;

    function emit() {
      onFrame(Math.round(pos));
    }

    function tick(t) {
      if (!playing) return;
      const dt = Math.min(0.25, (t - lastT) / 1000);
      lastT = t;
      pos += speed * dt;
      if (pos >= total) {
        pos = total;
        emit();
        pause();
        return;
      }
      emit();
      raf = requestAnimationFrame(tick);
    }

    function play() {
      if (playing || total === 0) return;
      if (pos >= total) pos = 0; // replay from the start
      playing = true;
      lastT = performance.now();
      onPlayState(true);
      raf = requestAnimationFrame(tick);
    }

    function pause() {
      playing = false;
      cancelAnimationFrame(raf);
      onPlayState(false);
    }

    return {
      play,
      pause,
      toggle() { playing ? pause() : play(); },
      get playing() { return playing; },
      setTotal(n) { total = Math.max(0, n); pos = Math.min(pos, total); },
      setSpeed(s) { speed = Math.max(0.5, s); },
      seek(k) { pos = Math.max(0, Math.min(total, k)); emit(); },
      step(d) { pause(); pos = Math.max(0, Math.min(total, Math.round(pos) + d)); emit(); },
      seekEnd() { pause(); pos = total; emit(); },
      get pos() { return Math.round(pos); },
    };
  }

  NS.ui.animator = { createAnimator };
})();
