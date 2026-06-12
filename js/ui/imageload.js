/* ui/imageload.js — file picker, drag-drop, clipboard paste, sample image.
 * Decodes to ImageBitmap (EXIF-upright, EC-6), downscales huge images at
 * decode time (EC-5), surfaces decode failures as user-visible errors (EC-1).
 */
(function () {
  "use strict";
  const NS = (globalThis.SA = globalThis.SA || {});
  NS.ui = NS.ui || {};

  const MAX_DECODE_SIDE = 2048; // plenty above any working resolution

  async function decodeBlob(blob) {
    // Probe dimensions cheaply first so we can downscale 50 MP photos at decode.
    let bmp;
    try {
      bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch (e) {
      // Older Safari rejects the options bag; retry bare before giving up.
      bmp = await createImageBitmap(blob);
    }
    if (Math.max(bmp.width, bmp.height) > MAX_DECODE_SIDE) {
      const scale = MAX_DECODE_SIDE / Math.max(bmp.width, bmp.height);
      const w = Math.round(bmp.width * scale);
      const h = Math.round(bmp.height * scale);
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(bmp, 0, 0, w, h);
      bmp.close();
      const small = await createImageBitmap(c);
      return small;
    }
    return bmp;
  }

  function init({ onImage, onError, dropTarget = document.body, fileInput }) {
    async function handleBlob(blob, sourceName) {
      if (!blob) return;
      try {
        const bmp = await decodeBlob(blob);
        onImage(bmp, sourceName || blob.name || "pasted image");
      } catch (e) {
        onError(`Couldn't read ${sourceName || "that file"} as an image.`);
      }
    }

    if (fileInput) {
      fileInput.addEventListener("change", () => {
        if (fileInput.files && fileInput.files[0]) handleBlob(fileInput.files[0], fileInput.files[0].name);
        fileInput.value = ""; // allow re-selecting the same file
      });
    }

    dropTarget.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropTarget.classList.add("dragging");
    });
    dropTarget.addEventListener("dragleave", () => dropTarget.classList.remove("dragging"));
    dropTarget.addEventListener("drop", (e) => {
      e.preventDefault();
      dropTarget.classList.remove("dragging");
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleBlob(f, f.name);
      else onError("Nothing droppable found — drop an image file.");
    });

    document.addEventListener("paste", (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const it of items) {
        if (it.type && it.type.startsWith("image/")) {
          handleBlob(it.getAsFile(), "pasted image");
          e.preventDefault();
          return;
        }
      }
    });
  }

  NS.ui.imageload = { init };
})();
