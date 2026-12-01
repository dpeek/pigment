import type { Point, Rect } from '../core/geometry.ts';

/** The label/icon is a scrub handle inside the field's shared background. */
export type NumericFieldLayout = { row: Rect; label: Rect; value: Rect };

export function layoutNumericField(row: Rect, placement: 'start' | 'end' = 'start'): NumericFieldLayout {
  const labelWidth = Math.min(28, Math.max(0, row.width * 0.3));
  const valueWidth = Math.max(0, row.width - labelWidth);
  return {
    row,
    label: { ...row, x: row.x + (placement === 'end' ? valueWidth : 0), width: labelWidth },
    value: { ...row, x: row.x + (placement === 'start' ? labelWidth : 0), width: valueWidth },
  };
}

export function containsFieldPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

export function fieldFitsClip(row: Rect, clip: Rect): boolean {
  return row.width > 0 && row.height > 0 && row.x >= clip.x && row.y >= clip.y
    && row.x + row.width <= clip.x + clip.width && row.y + row.height <= clip.y + clip.height;
}

export function scrubNumericValue(original: number, delta: number, minimum: number, maximum: number, fine: boolean, coarse: boolean): number {
  const scale = fine ? 0.1 : coarse ? 10 : 1;
  return Math.min(maximum, Math.max(minimum, Math.round((original + delta * scale) * 1000) / 1000));
}
