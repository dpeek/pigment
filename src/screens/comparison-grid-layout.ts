import type { componentPreviewContent } from "../app-layout.ts";
import { intersectRects } from "../core/geometry.ts";
import type { Point, Rect } from "../core/geometry.ts";
import {
  clampScrollOffset,
  layoutScrollContainer,
} from "../ui/scroll-container.ts";

type Size = Pick<Rect, "width" | "height">;

/** Lay out the axis selectors and, when present, the fixed-value control beneath the title. */
export function layoutComparisonControls(
  page: ReturnType<typeof componentPreviewContent>,
  fieldHeight: number,
  count: 2 | 3,
) {
  const gap = 12,
    labelHeight = 14,
    labelGap = 8;
  const columns = page.width >= 364 ? count : page.width >= 164 ? 2 : 1;
  const fieldWidth = Math.min(
    152,
    (page.width - (columns - 1) * gap) / columns,
  );
  return Array.from({ length: count }, (_, index) => {
    const x = page.left + (index % columns) * (fieldWidth + gap);
    const y =
      page.margin +
      Math.floor(index / columns) *
        (labelHeight + labelGap + fieldHeight + gap);
    const singleInLastRow = index === count - 1 && index % columns === 0;
    const width = singleInLastRow ? Math.min(152, page.width) : fieldWidth;
    return {
      label: { x, y, width, height: labelHeight },
      field: { x, y: y + labelHeight + labelGap, width, height: fieldHeight },
    };
  });
}

type GridSpec<Value extends string> = {
  columns: readonly Value[];
  rows: readonly Value[];
  labels: Record<Value, string>;
  columnLabelWidth: number;
  rowLabelWidth: number;
  specimen: Size;
};

/** Scroll measured specimens under pinned axis labels while sufficient space is available. */
export function layoutComparisonGrid<Value extends string>(
  viewport: Rect,
  offset: Point,
  page: ReturnType<typeof componentPreviewContent>,
  tableTop: number,
  spec: GridSpec<Value>,
) {
  const { width, left, margin } = page;
  const headerWidth = Math.ceil(Math.max(64, spec.rowLabelWidth + 24));
  const cellWidth = Math.max(
    76,
    Math.ceil(spec.columnLabelWidth + 24),
    spec.specimen.width + 32,
    (width - headerWidth) / spec.columns.length,
  );
  const cellHeight = Math.max(56, spec.specimen.height + 24);
  const headerHeight = 36;
  const tableWidth = headerWidth + cellWidth * spec.columns.length;
  const tableHeight = headerHeight + spec.rows.length * cellHeight;
  const scroll = layoutScrollContainer(
    viewport,
    tableTop + tableHeight + margin,
    Number.isFinite(offset.y) ? offset.y : 0,
  );
  const pageTop = viewport.y - scroll.offset;

  const horizontal = {
    maximum: Math.max(0, tableWidth - width),
    offset: clampScrollOffset(
      Number.isFinite(offset.x) ? offset.x : 0,
      tableWidth,
      width,
    ),
  };
  const matrixBounds = {
    x: left - horizontal.offset,
    y: pageTop + tableTop,
    width: tableWidth,
    height: tableHeight,
  };
  const pinRows =
    width >=
    headerWidth + Math.max(spec.specimen.width, spec.columnLabelWidth) + 24;
  const pinColumns = viewport.height >= headerHeight + cellHeight + margin;
  const headerX = pinRows ? left : matrixBounds.x;
  const headerY = pinColumns
    ? Math.max(viewport.y, matrixBounds.y)
    : matrixBounds.y;
  const corner = {
    x: headerX,
    y: headerY,
    width: headerWidth,
    height: headerHeight,
  };
  const dataX = matrixBounds.x + headerWidth;
  const dataY = matrixBounds.y + headerHeight;
  const columnHeaders = spec.columns.map((value, index) => ({
    value,
    label: spec.labels[value],
    bounds: {
      x: dataX + index * cellWidth,
      y: headerY,
      width: cellWidth,
      height: headerHeight,
    },
  }));
  const rowHeaders = spec.rows.map((value, index) => ({
    value,
    label: spec.labels[value],
    bounds: {
      x: headerX,
      y: dataY + index * cellHeight,
      width: headerWidth,
      height: cellHeight,
    },
  }));

  const tableClip = { ...viewport, x: left, width };
  const empty = { x: left, y: viewport.y, width: 0, height: 0 };
  const clip = (bounds: Rect) => intersectRects(tableClip, bounds) ?? empty;
  const bodyLeft = headerX + headerWidth,
    bodyTop = headerY + headerHeight;
  const bodyWidth = Math.max(0, matrixBounds.x + tableWidth - bodyLeft);
  const bodyHeight = Math.max(0, matrixBounds.y + tableHeight - bodyTop);
  return {
    viewport,
    columnHeaders,
    rowHeaders,
    matrixBounds,
    matrixClip: clip(matrixBounds),
    corner,
    cornerClip: clip(corner),
    bodyClip: clip({
      x: bodyLeft,
      y: bodyTop,
      width: bodyWidth,
      height: bodyHeight,
    }),
    columnHeaderClip: clip({
      x: bodyLeft,
      y: headerY,
      width: bodyWidth,
      height: headerHeight,
    }),
    rowHeaderClip: clip({
      x: headerX,
      y: bodyTop,
      width: headerWidth,
      height: bodyHeight,
    }),
    scroll,
    horizontal,
  };
}

export type ComparisonGridLayout = ReturnType<typeof layoutComparisonGrid>;

export function layoutSpecimen(
  grid: ComparisonGridLayout,
  row: number,
  column: number,
  size: Size,
) {
  const { x, width } = grid.columnHeaders[column].bounds;
  const { y, height } = grid.rowHeaders[row].bounds;
  return {
    bounds: { x, y, width, height },
    control: {
      x: x + (width - size.width) / 2,
      y: y + (height - size.height) / 2,
      width: size.width,
      height: size.height,
    },
  };
}
