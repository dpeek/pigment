import { layoutComponentWorkspace } from "../app-layout.ts";
import { intersectRects, type Rect } from "../core/geometry.ts";
import { layoutScrollContainer, scrollTrackWidth } from "./scroll-container.ts";
import {
  ACCORDION_PANEL_INSET,
  accordionHeaderHeight,
  insetAccordionPanel,
  isCompactAccordionViewport,
  layoutAccordionPopover,
} from "./accordion-layout.ts";
import { inspectorLabelStyle } from "./typography.ts";
import { layoutNumericField } from "./numeric-field-layout.ts";

export const themeSections = {
  colors: "Colors",
  spacing: "Spacing",
  typography: "Typography",
} as const;
export type ThemeSection = keyof typeof themeSections;

export function layoutTypographySelect(row: Rect): Rect {
  const labelWidth = Math.min(66, row.width * 0.3);
  return {
    x: row.x + labelWidth,
    y: row.y,
    width: row.width - labelWidth,
    height: row.height,
  };
}

type ThemeRows = Record<ThemeSection, readonly number[]>;
const fullyExpanded = { colors: 1, spacing: 1, typography: 1 };
const formLabelPadding = 8;

/** The stack scrolls to the inspector edges; its resting margins are part of the content. */
export function layoutThemePanel(
  width: number,
  height: number,
  rows: ThemeRows,
  offset = 0,
  expansion = fullyExpanded,
  popoverOffsets: Partial<Record<ThemeSection, number>> = {},
) {
  const compact = isCompactAccordionViewport(width);
  const {
    theme: panel,
    themeViewport,
    toolbarFrame,
    navigationViewport,
  } = layoutComponentWorkspace(width, height);
  const viewport = {
    x: themeViewport.x,
    y: panel.y,
    width: Math.max(0, panel.x + panel.width - themeViewport.x),
    height: panel.height,
  };
  const contentPadding = {
    top: themeViewport.y - viewport.y,
    bottom:
      viewport.y + viewport.height - themeViewport.y - themeViewport.height,
  };
  const surfaceClip = {
    x: Math.max(0, viewport.x - 12),
    y: viewport.y,
    width:
      Math.min(width, viewport.x + viewport.width + 12) -
      Math.max(0, viewport.x - 12),
    height: viewport.height,
  };
  const headerHeight = accordionHeaderHeight(inspectorLabelStyle);
  const popoverViewport = {
    x: toolbarFrame.x,
    y: navigationViewport.y,
    width: toolbarFrame.width,
    height: Math.max(0, navigationViewport.height - 8),
  };
  const rowGap = 8;
  const bodyHeight = (key: ThemeSection) =>
    expansion[key] *
    (rows[key].length
      ? 4 +
        rows[key].reduce((sum, height) => sum + height, 0) +
        rowGap * (rows[key].length - 1)
      : 0);
  const heights = {
    colors: bodyHeight("colors"),
    spacing: bodyHeight("spacing"),
    typography: bodyHeight("typography"),
  };
  const contentHeight = compact
    ? viewport.height
    : contentPadding.top +
      contentPadding.bottom +
      3 * (headerHeight + 2 * ACCORDION_PANEL_INSET) +
      2 * 8 +
      heights.colors +
      heights.spacing +
      heights.typography;
  const scroll = layoutScrollContainer(
    viewport,
    contentHeight,
    Number.isFinite(offset) ? offset : 0,
  );
  // The scrollbar occupies the outer margin instead of shrinking the floating panels.
  const rowWidth = themeViewport.width;
  const sectionGap = compact ? (viewport.height - 3 * rowWidth) / 2 : 8;
  if (viewport.width - rowWidth < scrollTrackWidth) {
    scroll.track = undefined;
    scroll.thumb = undefined;
  }
  let y = viewport.y + contentPadding.top - scroll.offset;

  function section(key: ThemeSection) {
    const closedHeight = headerHeight + 2 * ACCORDION_PANEL_INSET;
    const fullPanel = {
      x: viewport.x,
      y,
      width: rowWidth,
      height: closedHeight + heights[key],
    };
    const size = Math.min(rowWidth, closedHeight);
    const sectionPanel = compact
      ? { x: fullPanel.x + rowWidth - size, y, width: size, height: size }
      : fullPanel;
    const inner = insetAccordionPanel(sectionPanel);
    const header = { ...inner, height: Math.min(headerHeight, inner.height) };
    const popover =
      compact && expansion[key] > 0
        ? layoutAccordionPopover(
            sectionPanel,
            popoverViewport,
            fullPanel.height,
          )
        : undefined;
    const content = insetAccordionPanel(popover ?? sectionPanel);
    const titleHeight = Math.min(headerHeight, content.height);
    const body = {
      ...content,
      y: content.y + titleHeight,
      height: Math.max(0, content.height - titleHeight),
    };
    const bodyScroll = popover
      ? layoutScrollContainer(body, heights[key], popoverOffsets[key] ?? 0)
      : undefined;
    const clip = compact
      ? body
      : expansion[key] === 1
        ? viewport
        : (intersectRects(body, viewport) ?? { ...body, height: 0 });
    y = sectionPanel.y + sectionPanel.height + sectionGap;
    // Control surfaces retain the editor's panel inset; standalone text gets its own padding.
    let rowY = body.y + 4 - (bodyScroll?.offset ?? 0);
    const items = rows[key].map((height) => {
      const bounds = { x: content.x, y: rowY, width: content.width, height };
      rowY += rowGap + height;
      const fieldWidth = Math.min(90, bounds.width * 0.4);
      const swatchInset = Math.min(4, bounds.width / 2);
      const labelInset = Math.min(
        key === "colors" ? 40 : formLabelPadding,
        bounds.width,
      );
      return {
        bounds,
        swatch: {
          x: bounds.x + swatchInset,
          y: bounds.y + 5,
          width: Math.min(26, bounds.width - 2 * swatchInset),
          height: 26,
        },
        label: {
          x: bounds.x + labelInset,
          y: bounds.y,
          width: Math.max(0, bounds.width - labelInset - 4),
          height,
        },
        field: layoutNumericField(
          {
            x: bounds.x + bounds.width - fieldWidth,
            y: bounds.y,
            width: fieldWidth,
            height: Math.min(32, height),
          },
          "end",
        ),
      };
    });
    return {
      header,
      body,
      panel: sectionPanel,
      popover,
      bodyScroll,
      clip,
      rows: items,
    };
  }
  return {
    panel,
    compact,
    scroll,
    surfaceClip,
    contentPadding,
    popoverViewport,
    sections: {
      colors: section("colors"),
      spacing: section("spacing"),
      typography: section("typography"),
    },
  };
}
