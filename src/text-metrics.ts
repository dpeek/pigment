let context: OffscreenCanvasRenderingContext2D | null | undefined;

export function measureTextRun(text: string, font: string): TextMetrics {
  if (context === undefined)
    context = new OffscreenCanvas(1, 1).getContext("2d");
  if (!context) throw new Error("Canvas2D is unavailable for measuring text.");
  context.font = font;
  return context.measureText(text);
}

export const supportsTextBoxTrim =
  typeof CSS !== "undefined" &&
  CSS.supports("text-box-trim", "trim-both") &&
  CSS.supports("text-box-edge", "cap alphabetic");

type FontBox = {
  capHeight: number;
  lineHeight?: number;
  untrimmedBaseline?: number;
  trimmedBaseline?: number;
};
export const AUTO_LINE_HEIGHT_RATIO = 1.2;
const fontBoxes = new Map<string, FontBox>();
export let fontMetricsRevision = 0;
const fontChanges = new EventTarget();

export function onFontMetricsChange(
  listener: () => void,
  signal: AbortSignal,
): void {
  fontChanges.addEventListener("change", listener, { signal });
}

export function clearFontMetrics(): void {
  fontBoxes.clear();
  fontMetricsRevision++;
  fontChanges.dispatchEvent(new Event("change"));
}

/** Layout uses the font's cap and alphabetic edges. Raster coverage uses the actual string's ink. */
export function measureFontBox(
  font: string,
  requestedLineHeight?: number,
): FontBox {
  const key =
    requestedLineHeight === undefined
      ? font
      : `${font}\n${requestedLineHeight}`;
  const cached = fontBoxes.get(key);
  if (cached) return cached;
  let box: FontBox;
  if (
    typeof CSS !== "undefined" &&
    typeof document !== "undefined" &&
    document.body
  ) {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;white-space:pre;width:1cap;text-box-trim:none;text-box-edge:cap alphabetic";
    probe.style.font = font;
    probe.style.lineHeight =
      requestedLineHeight === undefined
        ? String(AUTO_LINE_HEIGHT_RATIO)
        : `${requestedLineHeight}px`;
    const first = document.createElement("span"),
      last = document.createElement("span");
    first.textContent = last.textContent = "H";
    probe.append(first, "\n", last);
    document.body.append(probe);
    try {
      const untrimmed = probe.getBoundingClientRect();
      const capHeight = CSS.supports("width", "1cap")
        ? untrimmed.width
        : measureTextRun("H", font).actualBoundingBoxAscent;
      const firstTop = first.getBoundingClientRect().top;
      const lineHeight = last.getBoundingClientRect().top - firstTop;
      probe.style.textBoxTrim = "trim-both";
      const trimOffset = firstTop - first.getBoundingClientRect().top;
      // A baseline marker can enlarge a tightly spaced line. Measure the two plain lines first.
      const marker = document.createElement("span");
      marker.style.cssText =
        "display:inline-block;width:0;height:0;vertical-align:baseline";
      probe.style.textBoxTrim = "none";
      probe.replaceChildren("H", marker);
      const untrimmedBaseline =
        marker.getBoundingClientRect().top - untrimmed.top;
      box = {
        capHeight,
        lineHeight,
        untrimmedBaseline,
        trimmedBaseline: untrimmedBaseline - trimOffset,
      };
    } finally {
      probe.remove();
    }
  } else {
    box = { capHeight: measureTextRun("H", font).actualBoundingBoxAscent };
  }
  // Scrubbing font size or resizing the viewport can visit many fractional sizes.
  if (fontBoxes.size >= 128) fontBoxes.delete(fontBoxes.keys().next().value!);
  fontBoxes.set(key, box);
  return box;
}
