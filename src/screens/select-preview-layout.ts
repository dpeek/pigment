import type { Point, Rect } from '../core/geometry.ts';
import { comparisonPage, layoutComparisonGrid, layoutSpecimen } from './comparison-grid-layout.ts';

export const SELECT_PREVIEW_VARIANTS = ['text', 'icon-text'] as const;
export const SELECT_PREVIEW_STATES = ['default', 'hover', 'focus', 'disabled'] as const;
export const SELECT_PREVIEW_LABELS = {
  text: 'Text only', 'icon-text': 'Icon + text', default: 'Default', hover: 'Hover', focus: 'Focus', disabled: 'Disabled',
} as const;
export type SelectPreviewVariant = typeof SELECT_PREVIEW_VARIANTS[number];
export type SelectPreviewState = typeof SELECT_PREVIEW_STATES[number];

type SelectPreviewMeasurements = {
  titleHeight: number;
  rowLabelWidth: number;
  columnLabelWidth: number;
  specimen: Pick<Rect, 'width' | 'height'>;
};

export function layoutSelectPreview(viewport: Rect, offset: Point, measured: SelectPreviewMeasurements) {
  const page = comparisonPage(viewport, measured.titleHeight);
  const { specimen } = measured;
  const grid = layoutComparisonGrid(viewport, offset, page, page.margin + page.titleHeight + 20, {
    columns: SELECT_PREVIEW_VARIANTS, rows: SELECT_PREVIEW_STATES, labels: SELECT_PREVIEW_LABELS,
    rowLabelWidth: measured.rowLabelWidth, columnLabelWidth: measured.columnLabelWidth, specimen,
  });
  const cells = SELECT_PREVIEW_STATES.flatMap((state, row) => SELECT_PREVIEW_VARIANTS.map((variant, column) => {
    const { bounds, control } = layoutSpecimen(grid, row, column, specimen);
    return { variant, state, row, column, bounds, slot: control };
  }));
  return { ...grid, cells };
}

export type SelectPreviewLayout = ReturnType<typeof layoutSelectPreview>;
