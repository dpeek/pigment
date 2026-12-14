import type { GlyphRun } from "../core/glyph-run.ts";
import { graphemes } from "../core/text-segments.ts";
import { fontMetricsRevision, measureTextRun } from "../text-metrics.ts";
import type { TextLabel } from "../ui.ts";

export type MeasureText = (text: string, font: string) => number;
export type ShapeLabel = (text: string, font: string) => GlyphRun | undefined;

const advances = new Map<string, number>();
let measuredRevision = fontMetricsRevision;
let outlineShaper: ShapeLabel | undefined;
export let uiLabelMetricsRevision = 0;

export function setUiLabelShaper(shaper: ShapeLabel | undefined): void {
  if (outlineShaper === shaper) return;
  outlineShaper = shaper;
  uiLabelMetricsRevision++;
}

export const shapeUiLabel: ShapeLabel = (text, font) =>
  outlineShaper?.(text, font);

export const measureText: MeasureText = (text, font) => {
  const run = shapeUiLabel(text, font);
  if (run) return run.advance;
  if (measuredRevision !== fontMetricsRevision) {
    advances.clear();
    measuredRevision = fontMetricsRevision;
  }
  // Keep short, frequently drawn control labels. Layer names can contain arbitrary pasted text.
  if (text.length > 512) return measureTextRun(text, font).width;
  const key = JSON.stringify([font, text]);
  const cached = advances.get(key);
  if (cached !== undefined) return cached;
  const width = measureTextRun(text, font).width;
  if (advances.size >= 256) advances.delete(advances.keys().next().value!);
  advances.set(key, width);
  return width;
};

export function fitLabel(
  text: string,
  width: number,
  font: string,
  measure = measureText,
): string {
  if (width <= 0) return "";
  if (measure(text, font) <= width) return text;
  const ellipsis = "…";
  if (measure(ellipsis, font) > width) return "";
  const segments = graphemes.segment(text);
  let low = 0,
    high = text.length;
  while (low < high) {
    // Both limits are grapheme boundaries. Probe a whole cluster even when the midpoint splits it.
    const cluster = segments.containing(Math.floor((low + high) / 2))!;
    const end = cluster.index + cluster.segment.length;
    if (
      end < text.length &&
      measure(text.slice(0, end) + ellipsis, font) <= width
    )
      low = end;
    else high = cluster.index;
  }
  return text.slice(0, low) + ellipsis;
}

export function layoutLabel(
  label: TextLabel,
  shapeLabel = shapeUiLabel,
  width = Infinity,
): TextLabel {
  if (!label.text || width <= 0) return { ...label, text: "" };
  const { text, font } = label;
  const run = shapeLabel?.(text, font);
  if (run && run.advance <= width) return { ...label, glyphRun: run };
  if (run && shapeLabel?.("…", font)) {
    const fitted = fitLabel(
      text,
      width,
      font,
      (candidate) => shapeLabel(candidate, font)?.advance ?? Infinity,
    );
    return {
      ...label,
      text: fitted,
      glyphRun: fitted ? shapeLabel(fitted, font) : undefined,
    };
  }
  return width === Infinity
    ? label
    : { ...label, text: fitLabel(text, width, font) };
}
