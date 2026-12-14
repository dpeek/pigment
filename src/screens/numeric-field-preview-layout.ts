import type { Point, Rect } from "../core/geometry.ts";
import { componentPreviewContent } from "../app-layout.ts";
import {
  layoutComparisonControls,
  layoutComparisonGrid,
  layoutSpecimen,
} from "./comparison-grid-layout.ts";

export const dimensions = { state: "State", format: "Format" } as const;
export type Dimension = keyof typeof dimensions;
const states = ["default", "hover", "focus", "invalid", "disabled"] as const;
const formats = ["number", "px", "em"] as const;
type State = (typeof states)[number];
type Format = (typeof formats)[number];
export const labels = {
  default: "Default",
  hover: "Hover",
  focus: "Focus",
  invalid: "Invalid",
  disabled: "Disabled",
  number: "Number",
  px: "Pixels",
  em: "Em",
};
export const values = { state: states, format: formats };
const specimen = { width: 90, height: 32 }; // Match a numeric field in the theme panel.

type Measurements = {
  selectHeight: number;
  labelWidths: Record<Dimension, number>;
};

export function layoutNumericFieldPreview(
  viewport: Rect,
  offset: Point,
  columns: Dimension,
  measured: Measurements,
) {
  const rows = columns === "state" ? "format" : "state";
  const page = componentPreviewContent(viewport);
  const fields = layoutComparisonControls(page, measured.selectHeight, 2);
  const controls = (["columns", "rows"] as const).map((axis, index) => ({
    axis,
    value: axis === "columns" ? columns : rows,
    ...fields[index],
  }));
  const tableTop = controls[1].field.y + measured.selectHeight + 20;
  const grid = layoutComparisonGrid<State | Format>(
    viewport,
    offset,
    page,
    tableTop,
    {
      columns: values[columns],
      rows: values[rows],
      labels,
      specimen,
      rowLabelWidth: measured.labelWidths[rows],
      columnLabelWidth: measured.labelWidths[columns],
    },
  );
  for (const { label, field } of controls) {
    label.y += viewport.y - grid.scroll.offset;
    field.y += viewport.y - grid.scroll.offset;
  }
  const cells = grid.rowHeaders.flatMap((_, row) =>
    grid.columnHeaders.map((_, column) => {
      const state = states[columns === "state" ? column : row];
      const format = formats[columns === "format" ? column : row];
      return {
        row,
        column,
        state,
        format,
        bounds: layoutSpecimen(grid, row, column, specimen).control,
      };
    }),
  );
  return { ...grid, cells, controls, rows, columns } as const;
}

export type NumericFieldPreviewLayout = ReturnType<
  typeof layoutNumericFieldPreview
>;
