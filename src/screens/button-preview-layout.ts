import type { Point, Rect } from "../core/geometry.ts";
import { BUTTON_SIZES } from "../ui/button-size.ts";
import type { ButtonSize } from "../ui/button-size.ts";
import { componentPreviewContent } from "../app-layout.ts";
import {
  layoutComparisonControls,
  layoutComparisonGrid,
  layoutSpecimen,
} from "./comparison-grid-layout.ts";

export { BUTTON_SIZES };
export type { ButtonSize };
export const BUTTON_VARIANTS = ["icon", "text", "icon-text"] as const;
export const BUTTON_STATES = [
  "default",
  "hover",
  "pressed",
  "selected",
  "focus",
  "disabled",
] as const;
export const BUTTON_DIMENSIONS = ["variant", "state", "size"] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];
export type ButtonExampleState = (typeof BUTTON_STATES)[number];
export type ButtonDimension = (typeof BUTTON_DIMENSIONS)[number];
export type ButtonValue = ButtonVariant | ButtonExampleState | ButtonSize;

export const DIMENSION_VALUES = {
  variant: BUTTON_VARIANTS,
  state: BUTTON_STATES,
  size: BUTTON_SIZES,
};
export const DIMENSION_LABELS = {
  variant: "Variant",
  state: "State",
  size: "Size",
};
export const VALUE_LABELS: Record<ButtonValue, string> = {
  icon: "Icon",
  text: "Text",
  "icon-text": "Icon + text",
  default: "Default",
  hover: "Hover",
  pressed: "Pressed",
  selected: "Selected",
  focus: "Focus",
  disabled: "Disabled",
  small: "Small",
  medium: "Medium",
  large: "Large",
};

type ButtonSpecimen = {
  variant: ButtonVariant;
  state: ButtonExampleState;
  size: ButtonSize;
};
export type ButtonComparison = {
  columns: ButtonDimension;
  rows: ButtonDimension;
  fixed: ButtonSpecimen;
};
export const DEFAULT_COMPARISON: ButtonComparison = {
  columns: "variant",
  rows: "state",
  fixed: { variant: "icon-text", state: "default", size: "medium" },
};
export function fixedDimension({
  columns,
  rows,
}: ButtonComparison): ButtonDimension {
  return BUTTON_DIMENSIONS.find(
    (dimension) => dimension !== columns && dimension !== rows,
  )!;
}

export type ButtonPreviewMeasurements = {
  buttons: Record<
    ButtonSize,
    Record<ButtonVariant, Pick<Rect, "width" | "height">>
  >;
  controlHeight: number;
  liveButton: Pick<Rect, "width" | "height">;
  statusHeight: number;
  labelWidths: Record<ButtonValue, number>;
};

/** Native scrolling moves the natural-size specimens within the preview. */
export function layoutButtonPreview(
  viewport: Rect,
  offset: Point,
  comparison: ButtonComparison,
  measured: ButtonPreviewMeasurements,
) {
  const { columns, rows, fixed } = comparison;
  const columnValues: readonly ButtonValue[] = DIMENSION_VALUES[columns];
  const rowValues: readonly ButtonValue[] = DIMENSION_VALUES[rows];
  const specimens = rowValues.flatMap((rowValue, row) =>
    columnValues.map((columnValue, column) => {
      const specimen = { ...fixed, [columns]: columnValue, [rows]: rowValue };
      return {
        ...specimen,
        row,
        column,
        natural: measured.buttons[specimen.size][specimen.variant],
      };
    }),
  );

  const page = componentPreviewContent(viewport);
  const statusTop = page.margin + measured.liveButton.height + 8;
  const liveHeight = statusTop + measured.statusHeight + 20 - page.margin;
  const [columnControl, rowControl, fixedControl] = layoutComparisonControls(
    page,
    measured.controlHeight,
    3,
  );
  const controls = {
    columns: columnControl,
    rows: rowControl,
    fixed: fixedControl,
  };
  const tableTop =
    liveHeight + controls.fixed.field.y + controls.fixed.field.height + 20;
  const grid = layoutComparisonGrid(viewport, offset, page, tableTop, {
    columns: columnValues,
    rows: rowValues,
    labels: VALUE_LABELS,
    rowLabelWidth: Math.max(
      ...rowValues.map((value) => measured.labelWidths[value]),
    ),
    columnLabelWidth: Math.max(
      ...columnValues.map((value) => measured.labelWidths[value]),
    ),
    specimen: {
      width: Math.max(...specimens.map(({ natural }) => natural.width)),
      height: Math.max(...specimens.map(({ natural }) => natural.height)),
    },
  });
  const pageTop = viewport.y - grid.scroll.offset;
  for (const control of Object.values(controls)) {
    control.field.y += pageTop + liveHeight;
    control.label.y += pageTop + liveHeight;
  }
  const x = page.left - grid.horizontal.offset;
  const live = {
    x,
    y: pageTop + page.margin,
    width: Math.min(page.width, measured.liveButton.width),
    height: measured.liveButton.height,
  };
  const status = {
    x,
    y: pageTop + statusTop,
    width: page.width,
    height: measured.statusHeight,
  };
  const cells = specimens.map(({ natural, ...specimen }) => {
    const { bounds, control } = layoutSpecimen(
      grid,
      specimen.row,
      specimen.column,
      natural,
    );
    return { ...specimen, bounds, button: control };
  });
  return { ...grid, cells, controls, live, status };
}
