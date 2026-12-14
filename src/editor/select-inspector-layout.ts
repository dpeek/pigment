import { box, column, findLayout, row } from "../core/layout.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import { resolveSelectSize } from "../ui/select-layout.ts";
import { layoutComponentInspector } from "./panel-layout.ts";
import type { EditorSidebarBounds } from "./toolbar-layout.ts";

const gap = 6;

export function layoutSelectInspector(
  bounds: EditorSidebarBounds,
  offset: number,
  expansion: number,
  count: number,
) {
  const height = resolveSelectSize(inspectorLabelStyle).height;
  const field = (id: string) =>
    row(
      [
        box(id + "-label", { width: 100, height }),
        box(id, { width: "fill", height }),
      ],
      { width: "fill", gap },
    );
  const items = Array.from({ length: count }, () =>
    row(
      [
        box("icon", { width: height, height }),
        box("label", { width: "fill", height }),
        box("remove", { width: height, height }),
      ],
      { width: "fill", gap },
    ),
  );
  const tree = column(
    [
      field("name"),
      field("placeholder"),
      field("initial"),
      row(
        [
          box("icons", { width: "fill", height }),
          box("disabled", { width: "fill", height }),
        ],
        { width: "fill", gap },
      ),
      row(
        [
          box("items-label", { width: "fill", height }),
          box("add-item", { width: height, height }),
        ],
        { width: "fill", gap },
      ),
      column(items, { id: "items", width: "fill", gap: 2 }),
    ],
    { width: "fill", gap, padding: { left: 4, right: 4, bottom: 4 } },
  );
  const panel = layoutComponentInspector(
    bounds,
    offset,
    expansion,
    tree,
    height,
  );
  const itemBounds = findLayout(panel.content, "items").children.map(
    ({ children: [icon, label, remove] }) => ({
      icon: icon.bounds,
      label: label.bounds,
      remove: remove.bounds,
    }),
  );
  return { ...panel, items: itemBounds };
}
