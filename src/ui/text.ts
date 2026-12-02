import { measureTextRun } from '../text-metrics.ts';

export type MeasureText = (text: string, font: string) => number;

export const measureText: MeasureText = (text, font) => measureTextRun(text, font).width;

export function fitLabel(text: string, width: number, font: string, measure = measureText): string {
  if (width <= 0) return '';
  if (measure(text, font) <= width) return text;
  const ellipsis = '…';
  if (measure(ellipsis, font) > width) return '';
  let end = text.length;
  while (end > 0 && measure(text.slice(0, end) + ellipsis, font) > width) end--;
  return text.slice(0, end) + ellipsis;
}
