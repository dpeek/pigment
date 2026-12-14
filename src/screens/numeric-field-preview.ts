import type { Motion } from "../core/motion.ts";
import { intersectRects, type Rect } from "../core/geometry.ts";
import { fontMetricsRevision } from "../text-metrics.ts";
import { themeColor, themeRevision } from "../theme.ts";
import { uiLayers, type UiLayer } from "../ui.ts";
import { metricsRevision } from "../ui/metrics.ts";
import { renderNumericField } from "../ui/numeric-field.ts";
import { layoutNumericField } from "../ui/numeric-field-layout.ts";
import { scrollToReveal } from "../ui/scroll-container.ts";
import { resolveSelectSize } from "../ui/select-layout.ts";
import { fitLabel, measureText, uiLabelMetricsRevision } from "../ui/text.ts";
import { inspectorLabelStyle, typographyRevision } from "../ui/typography.ts";
import {
  createComparisonScroller,
  renderComparisonGrid,
  setComparisonTable,
} from "./comparison-grid.ts";
import {
  dimensions,
  labels,
  layoutNumericFieldPreview,
  values,
} from "./numeric-field-preview-layout.ts";
import type {
  Dimension,
  NumericFieldPreviewLayout,
} from "./numeric-field-preview-layout.ts";
import {
  createPreviewSelects,
  positionPreviewElement,
} from "./preview-selects.ts";

const formats = {
  number: { text: "20", unit: "" },
  px: { text: "20", unit: "px" },
  em: { text: "1.4", unit: "em" },
};
const axisLabels = { columns: "Columns", rows: "Rows" };
const dimensionOptions = (["state", "format"] as const).map((value) => ({
  value,
  label: dimensions[value],
}));
type Cell = NumericFieldPreviewLayout["cells"][number];

function valueText(cell: Cell) {
  return cell.state === "invalid" ? "-" : formats[cell.format].text;
}

function describeMatrix(
  table: HTMLTableElement,
  matrix: NumericFieldPreviewLayout,
) {
  const rowName = dimensions[matrix.rows],
    columnName = dimensions[matrix.columns];
  const cells = setComparisonTable(
    table,
    `Numeric Field comparison. Columns by ${columnName}, rows by ${rowName}.`,
    rowName,
    matrix.rowHeaders.map((header) => header.label),
    matrix.columnHeaders.map((header) => header.label),
  );
  for (const cell of matrix.cells) {
    const unit = formats[cell.format].unit;
    cells[cell.row][cell.column].textContent = unit
      ? `${valueText(cell)} ${unit}`
      : valueText(cell);
  }
}

function drawMatrix(matrix: NumericFieldPreviewLayout) {
  const grid = renderComparisonGrid(
    matrix,
    "numeric-field",
    dimensions[matrix.rows],
  );
  const fields: UiLayer[] = [];
  for (const cell of matrix.cells) {
    if (!intersectRects(cell.bounds, matrix.bodyClip)) continue;
    const drawing = renderNumericField(
      {
        id: `numeric-field-sample-${cell.format}-${cell.state}`,
        label: formats[cell.format].unit,
        layout: layoutNumericField(cell.bounds, "end"),
        valueText: valueText(cell),
      },
      {
        hover: cell.state === "hover" ? "value" : undefined,
        focused: cell.state === "focus" || cell.state === "invalid",
        invalid: cell.state === "invalid",
        disabled: cell.state === "disabled",
      },
    );
    for (const layer of uiLayers(drawing)) {
      const visible = layer.clip
        ? intersectRects(layer.clip, matrix.bodyClip)
        : matrix.bodyClip;
      if (visible) fields.push({ ...layer, clip: visible });
    }
  }
  const font = inspectorLabelStyle.font;
  const legends: UiLayer = {
    clip: matrix.viewport,
    rectangles: [],
    icons: [],
    labels: matrix.controls.map(({ axis, label }) => ({
      text: fitLabel(axisLabels[axis], label.width, font),
      font,
      color: themeColor("text-muted"),
      x: label.x,
      y: label.y + label.height / 2,
    })),
  };
  return { ...grid, layers: [...grid.layers, ...fields, legends] };
}

function measure() {
  const labelWidth = (dimension: Dimension) =>
    Math.max(
      ...values[dimension].map((id) =>
        measureText(labels[id], inspectorLabelStyle.font),
      ),
    );
  return {
    selectHeight: resolveSelectSize(inspectorLabelStyle).height,
    labelWidths: { state: labelWidth("state"), format: labelWidth("format") },
  };
}

export function createNumericFieldPreview(
  surface: HTMLElement,
  viewportBounds: () => Rect,
  motion?: Motion,
) {
  const container = createComparisonScroller(
    "numeric-field-matrix-scroll",
    "Numeric Field comparison grid",
  );
  const { element: scroller, table } = container;
  const group = document.createElement("div");
  group.hidden = true;
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Numeric Field comparison");
  group.setAttribute("aria-controls", scroller.id);
  group.style.cssText =
    "position:absolute;overflow:clip;pointer-events:none;z-index:1";
  surface.append(group, scroller);

  let columns: Dimension = "state";
  let active = false;
  let described: Dimension | undefined;
  let matrix: NumericFieldPreviewLayout | undefined;
  let measurements: ReturnType<typeof measure>;
  let measuredAt = "",
    layoutKey = "";
  let drawing:
    | {
        matrix: NumericFieldPreviewLayout;
        theme: number;
        overlay: ReturnType<typeof drawMatrix>;
      }
    | undefined;

  const selects = createPreviewSelects<Dimension>(
    surface,
    group,
    (["columns", "rows"] as const).map((axis) => ({
      id: `numeric-field-axis-${axis}`,
      label: axisLabels[axis],
      options: dimensionOptions,
      labelStyle: inspectorLabelStyle,
      onChange(value: Dimension) {
        const next =
          axis === "columns" ? value : value === "state" ? "format" : "state";
        if (columns === next) return;
        columns = next;
        scroller.scrollLeft = scroller.scrollTop = 0;
        currentLayout();
      },
    })),
    (field, clip) => {
      if (!matrix) return;
      scroller.scrollTop = scrollToReveal(
        matrix.scroll.offset,
        matrix.scroll.offset + field.y - clip.y,
        field.height,
        clip.height,
      );
      currentLayout();
    },
    motion,
  );

  function currentLayout() {
    const viewport = container.viewport(viewportBounds());
    const revision = [
      typographyRevision(),
      metricsRevision(),
      fontMetricsRevision,
      uiLabelMetricsRevision,
    ].join(",");
    const x = scroller.scrollLeft,
      y = scroller.scrollTop;
    const key = [
      viewport.x,
      viewport.y,
      viewport.width,
      viewport.height,
      x,
      y,
      revision,
      columns,
      active,
    ].join(",");
    if (matrix && layoutKey === key) return matrix;
    if (revision !== measuredAt) {
      measurements = measure();
      measuredAt = revision;
    }
    matrix = layoutNumericFieldPreview(
      viewport,
      { x, y },
      columns,
      measurements,
    );
    layoutKey = key;
    container.update(matrix.scroll, matrix.horizontal);
    if (active) {
      positionPreviewElement(group, viewport);
      surface.dataset.scrollOffset = String(matrix.scroll.offset);
      if (described !== columns) {
        describeMatrix(table, matrix);
        described = columns;
      }
    }
    selects.update(
      viewport,
      viewport,
      matrix.controls.map(({ field, value }) => ({ bounds: field, value })),
      active,
    );
    return matrix;
  }

  return {
    get scroll() {
      return currentLayout().scroll;
    },
    scrollTo(offset: number) {
      scroller.scrollTop = offset;
      currentLayout();
    },
    get hasFocus() {
      return selects.hasFocus || document.activeElement === scroller;
    },
    setActive(next: boolean) {
      active = next;
      group.hidden = group.inert = scroller.hidden = !next;
      if (!active) container.cancelDrag();
      if (active || matrix) currentLayout();
    },
    get overlay() {
      const current = currentLayout(),
        theme = themeRevision();
      if (!drawing || drawing.matrix !== current || drawing.theme !== theme) {
        drawing = { matrix: current, theme, overlay: drawMatrix(current) };
      }
      const scrollbar = container.layer();
      return {
        ...drawing.overlay,
        layers: [
          ...drawing.overlay.layers,
          ...(scrollbar ? [scrollbar] : []),
          ...selects.layers,
        ],
      };
    },
    destroy() {
      selects.destroy();
      group.remove();
      container.destroy();
    },
  };
}
