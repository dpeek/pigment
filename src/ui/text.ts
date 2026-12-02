export type MeasureText = (text: string, font: string) => number;

let context: OffscreenCanvasRenderingContext2D | null | undefined;
export const measureText: MeasureText = (text, font) => {
  if (context === undefined) context = new OffscreenCanvas(1, 1).getContext('2d');
  if (!context) throw new Error('Canvas2D is unavailable for measuring UI text.');
  context.font = font;
  return context.measureText(text).width;
};

export function fitLabel(text: string, width: number, font: string, measure = measureText): string {
  if (width <= 0) return '';
  if (measure(text, font) <= width) return text;
  const ellipsis = '…';
  if (measure(ellipsis, font) > width) return '';
  let end = text.length;
  while (end > 0 && measure(text.slice(0, end) + ellipsis, font) > width) end--;
  return text.slice(0, end) + ellipsis;
}
