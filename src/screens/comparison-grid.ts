import type { Rect } from "../core/geometry.ts";
import { themeColor } from "../theme.ts";
import type { TextLabel, UiLayer, UiRect } from "../ui.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import type { ComparisonGridLayout } from "./comparison-grid-layout.ts";
import { createPreviewScroller } from "./preview-scroller.ts";

export function createComparisonScroller(id: string, name: string) {
  const scroller = createPreviewScroller(id, name, { horizontal: true });
  const table = document.createElement("table");
  table.className = "visually-hidden";
  scroller.element.append(table);
  return { ...scroller, table };
}

/** Populate the native table and return its cells for specimen descriptions or comboboxes. */
export function setComparisonTable(
  table: HTMLTableElement,
  description: string,
  rowAxis: string,
  rowLabels: readonly string[],
  columnLabels: readonly string[],
): HTMLTableCellElement[][] {
  const caption = document.createElement("caption");
  caption.textContent = description;
  const heading = (text: string, scope: "row" | "col") => {
    const cell = document.createElement("th");
    cell.scope = scope;
    cell.textContent = text;
    return cell;
  };
  const head = document.createElement("thead"),
    header = document.createElement("tr");
  header.append(
    heading(rowAxis, "col"),
    ...columnLabels.map((label) => heading(label, "col")),
  );
  head.append(header);
  const body = document.createElement("tbody");
  const cells = rowLabels.map((label) => {
    const row = document.createElement("tr");
    const fields = columnLabels.map(() => document.createElement("td"));
    row.append(heading(label, "row"), ...fields);
    body.append(row);
    return fields;
  });
  table.replaceChildren(caption, head, body);
  return cells;
}

export function renderComparisonGrid(
  matrix: ComparisonGridLayout,
  prefix: string,
  rowAxis: string,
  body: UiLayer = { rectangles: [], labels: [], icons: [] },
) {
  const muted = themeColor("text-muted");
  const border = themeColor("border");
  const line = { ...border, a: border.a * 0.55 };
  const rule = (id: string, bounds: Rect): UiRect => ({
    id,
    type: "rect",
    ...bounds,
    fill: { type: "solid", color: line },
  });
  const label = (text: string, bounds: Rect, centered = false): TextLabel => ({
    text,
    font: inspectorLabelStyle.font,
    x: bounds.x + (centered ? bounds.width / 2 : 10),
    y: bounds.y + bounds.height / 2,
    align: centered ? "center" : "left",
    color: muted,
  });
  const header = (
    entries: ComparisonGridLayout["rowHeaders"],
    clip: Rect,
    centered: boolean,
  ): UiLayer => ({
    rectangles: entries.map(({ value, bounds }) => ({
      type: "rect",
      id: `${prefix}-header-${value}`,
      ...bounds,
      fill: { type: "solid", color: themeColor("field-background") },
    })),
    labels: entries.map((entry) => label(entry.label, entry.bounds, centered)),
    icons: [],
    clip,
  });
  const rectangles = [...body.rectangles];
  for (const { bounds, value } of matrix.rowHeaders)
    rectangles.push(
      rule(`${prefix}-row-rule-${value}`, {
        x: matrix.bodyClip.x,
        y: bounds.y + bounds.height - 1,
        width: matrix.bodyClip.width,
        height: 1,
      }),
    );
  for (const { bounds, value } of matrix.columnHeaders)
    rectangles.push(
      rule(`${prefix}-column-rule-${value}`, {
        x: bounds.x + bounds.width - 1,
        y: matrix.bodyClip.y,
        width: 1,
        height: matrix.bodyClip.height,
      }),
    );
  const corner: UiLayer = {
    rectangles: [
      {
        type: "rect",
        id: `${prefix}-matrix-corner`,
        ...matrix.corner,
        fill: { type: "solid", color: themeColor("field-background") },
      },
    ],
    labels: [label(rowAxis, matrix.corner)],
    icons: [],
    clip: matrix.cornerClip,
  };
  return {
    rectangles: [],
    icons: [],
    clip: matrix.viewport,
    labels: [],
    layers: [
      { ...body, rectangles, clip: matrix.bodyClip },
      header(matrix.columnHeaders, matrix.columnHeaderClip, true),
      header(matrix.rowHeaders, matrix.rowHeaderClip, false),
      corner,
    ],
  };
}
