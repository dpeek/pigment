// Theme and artwork can change programmatically as well as through a DOM control.
const appearance = new EventTarget();
export function invalidateAppearance(): void {
  appearance.dispatchEvent(new Event("change"));
}

/** Wake the canvas for inputs its screen and overlay painters read on demand. */
export function observeFrameInputs(
  canvas: HTMLCanvasElement,
  invalidate: () => void,
  signal: AbortSignal,
): void {
  appearance.addEventListener("change", invalidate, { signal });
  // Capture before individual controls consume an event. The queued frame sees
  // the final state of all handlers, including native focus and nested scrollers.
  const capture = { capture: true, passive: true, signal };
  for (const type of [
    "pointerover",
    "pointerout",
    "pointermove",
    "pointerdown",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
    "click",
    "dblclick",
    "keydown",
    "keyup",
    "input",
    "change",
    "select",
    "selectionchange",
    "compositionstart",
    "compositionupdate",
    "compositionend",
    "focusin",
    "focusout",
    "wheel",
    "scroll",
    "blur",
    "resize",
    "pageshow",
  ])
    window.addEventListener(type, invalidate, capture);
  document.addEventListener("visibilitychange", invalidate, { signal });
  document.fonts.addEventListener("loadingdone", invalidate, { signal });
  document.fonts.addEventListener("loadingerror", invalidate, { signal });

  const resize = new ResizeObserver(invalidate);
  resize.observe(canvas);
  signal.addEventListener("abort", () => resize.disconnect(), { once: true });
  // Moving between displays can change backing density at the same CSS size.
  function watchDensity(): void {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        watchDensity();
        invalidate();
      },
      { once: true, signal },
    );
  }
  watchDensity();
}
