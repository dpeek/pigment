import { fontMetricsRevision, measureTextRun } from '../text-metrics.ts';

export type MeasureText = (text: string, font: string) => number;

const advances = new Map<string, number>();
let measuredRevision = fontMetricsRevision;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export const measureText: MeasureText = (text, font) => {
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

export function fitLabel(text: string, width: number, font: string, measure = measureText): string {
  if (width <= 0) return '';
  if (measure(text, font) <= width) return text;
  const ellipsis = '…';
  if (measure(ellipsis, font) > width) return '';
  const segments = graphemes.segment(text);
  let low = 0, high = text.length;
  while (low < high) {
    // Both limits are grapheme boundaries. Probe a whole cluster even when the midpoint splits it.
    const cluster = segments.containing(Math.floor((low + high) / 2))!;
    const end = cluster.index + cluster.segment.length;
    if (end < text.length && measure(text.slice(0, end) + ellipsis, font) <= width) low = end;
    else high = cluster.index;
  }
  return text.slice(0, low) + ellipsis;
}
