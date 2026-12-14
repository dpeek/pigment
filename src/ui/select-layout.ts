import type { Point, Rect } from "../core/geometry.ts";
import { layoutListRowContent, resolveListRowSize } from "./list-row-layout.ts";
import type { ControlLabelStyle } from "./typography.ts";
import { containsFieldPoint } from "./numeric-field-layout.ts";
import { layoutScrollContainer, scrollTrackWidth } from "./scroll-container.ts";
import type { ScrollContainer } from "./scroll-container.ts";

const popupInset = 4;

export function resolveSelectSize(labelStyle?: ControlLabelStyle) {
  return resolveListRowSize(labelStyle);
}

export function selectFieldWidth(
  labelWidth: number,
  withIcon: boolean,
  style = resolveSelectSize(),
): number {
  const iconCount = withIcon ? 2 : 1; // The trailing chevron always takes up a slot.
  return Math.ceil(
    labelWidth + 2 * style.paddingX + iconCount * (style.iconSize + style.gap),
  );
}

/** Options reserve the same trailing space for a check as the trigger reserves for its chevron. */
export function layoutSelectContent(
  bounds: Rect,
  withIcon: boolean,
  style: ReturnType<typeof resolveSelectSize>,
) {
  return layoutListRowContent(
    bounds,
    { leading: withIcon, trailing: true },
    style,
  );
}

export type SelectPopupLayout = {
  panel: Rect;
  scroll: ScrollContainer;
  rowHeight: number;
  rows: { index: number; bounds: Rect }[];
};

/** Fit the trigger and widest option, then render only the rows intersecting the menu viewport. */
export function layoutSelectPopup(
  anchor: Rect,
  viewport: Rect,
  count: number,
  offset = 0,
  rowHeight = resolveSelectSize().height,
  optionWidth?: number,
): SelectPopupLayout {
  const viewportWidth = Math.max(0, viewport.width),
    viewportHeight = Math.max(0, viewport.height);
  const marginX = Math.min(8, viewportWidth / 2),
    marginY = Math.min(8, viewportHeight / 2);
  const left = viewport.x + marginX,
    right = viewport.x + viewportWidth - marginX;
  const top = viewport.y + marginY,
    bottom = viewport.y + viewportHeight - marginY;
  const clamp = (value: number, minimum: number, maximum: number) =>
    Math.max(minimum, Math.min(value, maximum));
  const itemCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  const desiredHeight = Math.min(itemCount, 8) * rowHeight + popupInset * 2;
  const belowTop = clamp(anchor.y + anchor.height + 4, top, bottom);
  const aboveBottom = clamp(anchor.y - 4, top, bottom);
  const below = bottom - belowTop,
    above = aboveBottom - top;
  const placeAbove = below < desiredHeight && above > below;
  const height = Math.min(desiredHeight, placeAbove ? above : below);
  const contentHeight = itemCount * rowHeight;
  const rowAreaHeight = Math.max(0, height - 2 * popupInset);
  const trackWidth =
    rowAreaHeight > 0 && contentHeight > rowAreaHeight ? scrollTrackWidth : 0;
  const preferredWidth =
    optionWidth === undefined
      ? anchor.width
      : Math.max(anchor.width, optionWidth + 2 * popupInset + trackWidth);
  const width = Math.max(0, Math.min(preferredWidth, right - left));
  const panel = {
    x: clamp(anchor.x + anchor.width - width, left, right - width),
    y: placeAbove ? aboveBottom - height : belowTop,
    width,
    height,
  };
  const paddingX = Math.min(popupInset, width / 2),
    paddingY = Math.min(popupInset, height / 2);
  const content = {
    x: panel.x + paddingX,
    y: panel.y + paddingY,
    width: width - paddingX * 2,
    height: height - paddingY * 2,
  };
  const scroll = layoutScrollContainer(
    content,
    contentHeight,
    Number.isFinite(offset) ? offset : 0,
  );
  const rows: SelectPopupLayout["rows"] = [];
  if (content.width > 0 && content.height > 0) {
    const start = Math.floor(scroll.offset / rowHeight);
    const end = Math.min(
      itemCount,
      Math.ceil((scroll.offset + content.height) / rowHeight),
    );
    for (let index = start; index < end; index++) {
      rows.push({
        index,
        bounds: {
          x: content.x,
          y: content.y + index * rowHeight - scroll.offset,
          width: content.width - (scroll.track?.width ?? 0),
          height: rowHeight,
        },
      });
    }
  }
  return { panel, scroll, rows, rowHeight };
}

/** Padding, scrollbar tracks and clipped portions of rows never select an option. */
export function selectOptionAt(
  layout: SelectPopupLayout,
  point: Point,
): number | undefined {
  if (!containsFieldPoint(layout.scroll.viewport, point)) return undefined;
  return layout.rows.find(({ bounds }) => containsFieldPoint(bounds, point))
    ?.index;
}
