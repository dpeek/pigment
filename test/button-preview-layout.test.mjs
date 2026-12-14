import assert from "node:assert/strict";
import test from "node:test";
import {
  BUTTON_DIMENSIONS,
  BUTTON_SIZES,
  BUTTON_STATES,
  BUTTON_VARIANTS,
  DEFAULT_COMPARISON,
  DIMENSION_VALUES,
  VALUE_LABELS,
  fixedDimension,
  layoutButtonPreview,
} from "../src/screens/button-preview-layout.ts";

const widths = { icon: 32, text: 55, "icon-text": 96 };
const measurements = {
  buttons: Object.fromEntries(
    BUTTON_SIZES.map((size, i) => [
      size,
      Object.fromEntries(
        BUTTON_VARIANTS.map((variant) => [
          variant,
          {
            width: widths[variant] + (i - 1) * 6,
            height: (variant === "text" ? 25 : 32) + (i - 1) * 6,
          },
        ]),
      ),
    ]),
  ),
  controlHeight: 32,
  liveButton: { width: 150, height: 32 },
  statusHeight: 16,
  labelWidths: Object.fromEntries(
    Object.entries(VALUE_LABELS).map(([key, label]) => [key, label.length * 6]),
  ),
};
const viewport = { x: 224, y: 48, width: 756, height: 600 };
const zero = { x: 0, y: 0 };
const end = { x: 1e6, y: 1e6 };
const within = (inner, outer) => {
  assert.ok(inner.x >= outer.x - 1e-8 && inner.y >= outer.y - 1e-8);
  assert.ok(inner.x + inner.width <= outer.x + outer.width + 1e-8);
  assert.ok(inner.y + inner.height <= outer.y + outer.height + 1e-8);
};

test("each axis pair spans its full cross product with exactly one fixed value", () => {
  assert.equal(DEFAULT_COMPARISON.columns, "variant");
  assert.equal(DEFAULT_COMPARISON.rows, "state");
  for (const columns of BUTTON_DIMENSIONS) {
    for (const rows of BUTTON_DIMENSIONS.filter((axis) => axis !== columns)) {
      const comparison = {
        columns,
        rows,
        fixed: { variant: "icon-text", state: "disabled", size: "large" },
      };
      const fixed = fixedDimension(comparison);
      const layout = layoutButtonPreview(
        viewport,
        zero,
        comparison,
        measurements,
      );
      assert.deepEqual(
        layout.columnHeaders.map((header) => header.value),
        DIMENSION_VALUES[columns],
      );
      assert.deepEqual(
        layout.rowHeaders.map((header) => header.value),
        DIMENSION_VALUES[rows],
      );
      assert.equal(
        layout.cells.length,
        DIMENSION_VALUES[columns].length * DIMENSION_VALUES[rows].length,
      );
      for (const cell of layout.cells) {
        assert.equal(cell[fixed], comparison.fixed[fixed]);
        assert.equal(cell[columns], DIMENSION_VALUES[columns][cell.column]);
        assert.equal(cell[rows], DIMENSION_VALUES[rows][cell.row]);
        assert.equal(cell.bounds.x, layout.columnHeaders[cell.column].bounds.x);
        assert.equal(cell.bounds.y, layout.rowHeaders[cell.row].bounds.y);
        const natural = measurements.buttons[cell.size][cell.variant];
        assert.equal(cell.button.width, natural.width);
        assert.equal(cell.button.height, natural.height);
        assert.equal(
          cell.button.x + cell.button.width / 2,
          cell.bounds.x + cell.bounds.width / 2,
        );
        assert.equal(
          cell.button.y + cell.button.height / 2,
          cell.bounds.y + cell.bounds.height / 2,
        );
        within(cell.button, cell.bounds);
      }
    }
  }
});

test("panning keeps headers aligned and unclipped in a small preview with six columns", () => {
  const small = { ...viewport, width: 390, height: 220 };
  const comparison = {
    ...DEFAULT_COMPARISON,
    columns: "state",
    rows: "variant",
  };
  const first = layoutButtonPreview(small, zero, comparison, measurements);
  const last = layoutButtonPreview(small, end, comparison, measurements);
  assert.equal(last.horizontal.offset, last.horizontal.maximum);
  assert.equal(last.scroll.offset, last.scroll.maximum);
  assert.ok(last.horizontal.maximum > 0 && last.scroll.maximum > 0);
  assert.equal(last.rowHeaders[0].bounds.x, first.rowHeaders[0].bounds.x);
  assert.equal(last.columnHeaders[0].bounds.y, small.y);
  const final = last.cells.at(-1);
  assert.equal(final.state, BUTTON_STATES.at(-1));
  assert.equal(final.variant, BUTTON_VARIANTS.at(-1));
  within(final.button, last.bodyClip);
  within(last.columnHeaders.at(-1).bounds, last.columnHeaderClip);
  within(last.rowHeaders.at(-1).bounds, last.rowHeaderClip);
  assert.equal(last.controls.rows.field.x, first.controls.rows.field.x);
  assert.equal(
    last.controls.rows.field.y,
    first.controls.rows.field.y - last.scroll.offset,
  );
  assert.ok(last.bodyClip.x >= last.rowHeaderClip.x + last.rowHeaderClip.width);
  assert.ok(
    last.bodyClip.y >= last.columnHeaderClip.y + last.columnHeaderClip.height,
  );
  for (const area of [
    last.rowHeaderClip,
    last.bodyClip,
    last.columnHeaderClip,
    last.cornerClip,
  ])
    within(area, small);
  const expanded = layoutButtonPreview(
    { ...small, width: 1500, height: 900 },
    end,
    comparison,
    measurements,
  );
  assert.equal(expanded.horizontal.offset, 0);
  assert.equal(expanded.scroll.offset, 0);
});

test("header controls wrap and stay reachable at each responsive width", () => {
  for (const w of [0, 74, 156, 212, 345, 390, 700]) {
    const pane = { ...viewport, width: w, height: 180 };
    const layout = layoutButtonPreview(
      pane,
      zero,
      DEFAULT_COMPARISON,
      measurements,
    );
    const { columns, rows, fixed } = layout.controls;
    for (const control of [columns, rows, fixed]) {
      assert.ok(control.label.width >= 0 && control.field.width >= 0);
      assert.ok(
        control.field.x >= pane.x &&
          control.field.x + control.field.width <= pane.x + pane.width,
      );
      assert.ok(control.label.y + control.label.height <= control.field.y);
      assert.ok(control.field.y + control.field.height < layout.matrixBounds.y);
    }
    if (w === 700) assert.equal(columns.field.y, fixed.field.y);
    if (w === 212) {
      assert.equal(rows.field.y, columns.field.y);
      assert.ok(rows.field.x >= columns.field.x + columns.field.width);
      assert.ok(fixed.field.y > rows.field.y);
    }
    if (w <= 156) assert.ok(rows.field.y > columns.field.y);
  }
});

test("constrained viewports give up sticky headers before hiding a large specimen", () => {
  const narrow = { ...viewport, width: 156, height: 100 };
  const comparison = {
    ...DEFAULT_COMPARISON,
    fixed: { ...DEFAULT_COMPARISON.fixed, size: "large" },
  };
  const first = layoutButtonPreview(narrow, zero, comparison, measurements);
  const last = layoutButtonPreview(narrow, end, comparison, measurements);
  assert.ok(last.corner.x < first.corner.x);
  assert.ok(last.corner.y < first.corner.y);
  assert.equal(last.rowHeaderClip.width, 0);
  const final = last.cells.at(-1);
  within(final.button, last.bodyClip);
  assert.equal(
    final.button.width,
    measurements.buttons.large["icon-text"].width,
  );
});
