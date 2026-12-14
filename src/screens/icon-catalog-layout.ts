import type { Rect } from "../core/geometry.ts";
import {
  box,
  column,
  findLayout,
  layout,
  measureLayout,
  row,
} from "../core/layout.ts";
import { layoutScrollContainer } from "../ui/scroll-container.ts";
import type { ScrollContainer } from "../ui/scroll-container.ts";
import { appNavigationContentBounds } from "../app-layout.ts";

export type CatalogCell = {
  index: number;
  bounds: Rect;
  icon: Rect;
  label: Rect;
};
export type IconCatalogLayout = {
  columns: number;
  cells: CatalogCell[];
  scroll: ScrollContainer;
};

const GAP = 12;
const CARD_HEIGHT = 112;

/** Rows reflow without changing catalog order; the whole page scrolls on short windows. */
export function layoutIconCatalog(
  width: number,
  height: number,
  count: number,
  offset = 0,
): IconCatalogLayout {
  width = Number.isFinite(width) ? Math.max(0, width) : 0;
  height = Number.isFinite(height) ? Math.max(0, height) : 0;
  count = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  const viewport = appNavigationContentBounds(width, height);
  const margin = Math.min(viewport.width / 2, viewport.width < 480 ? 16 : 28);
  const gridWidth = Math.min(1032, Math.max(0, viewport.width - margin * 2));
  const columns = Math.max(
    1,
    Math.min(6, Math.floor((gridWidth + GAP) / (148 + GAP))),
  );
  const cellWidth = Math.max(0, (gridWidth - GAP * (columns - 1)) / columns);
  const rows = [];
  for (let first = 0; first < count; first += columns) {
    rows.push(
      row(
        Array.from({ length: Math.min(columns, count - first) }, (_, index) =>
          column(
            [
              box(`icon-${first + index}`, { width: 32, height: 32 }),
              box(`label-${first + index}`, { width: "fill", height: 20 }),
            ],
            {
              id: `cell-${first + index}`,
              width: cellWidth,
              height: CARD_HEIGHT,
              padding: {
                left: Math.min(8, cellWidth / 2),
                right: Math.min(8, cellWidth / 2),
                top: 22,
              },
              gap: 16,
              align: "center",
            },
          ),
        ),
        { width: "fill", gap: GAP },
      ),
    );
  }
  const tree = column(rows, { width: gridWidth, gap: GAP });
  const measured = measureLayout(tree);
  const scroll = layoutScrollContainer(
    viewport,
    measured.height + margin * 2,
    Number.isFinite(offset) ? offset : 0,
  );
  const result = layout(tree, {
    x: viewport.x + (viewport.width - gridWidth) / 2,
    y: viewport.y + margin - scroll.offset,
    width: gridWidth,
    height: measured.height,
  });
  const cells = Array.from({ length: count }, (_, index) => ({
    index,
    bounds: findLayout(result, `cell-${index}`).bounds,
    icon: findLayout(result, `icon-${index}`).bounds,
    label: findLayout(result, `label-${index}`).bounds,
  }));
  return { columns, cells, scroll };
}
