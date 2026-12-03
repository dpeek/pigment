import { layoutComponentWorkspace, SIDEBAR_GAP, SIDEBAR_PADDING } from '../app-layout.ts';
import { intersectRects, type Rect } from '../core/geometry.ts';
import { layoutScrollContainer } from './scroll-container.ts';
import { accordionContentBounds, accordionHeaderHeight } from './accordion-layout.ts';
import { inspectorLabelStyle } from './typography.ts';
import { layoutNumericField } from './numeric-field-layout.ts';

export const themeSections = { colors: 'Colors', spacing: 'Spacing', typography: 'Typography' } as const;
export type ThemeSection = keyof typeof themeSections;

export function layoutFamilyField(row: Rect): Rect {
  const labelWidth = Math.min(66, row.width * 0.3);
  return { x: row.x + labelWidth, y: row.y + 2, width: row.width - labelWidth, height: row.height - 4 };
}

export function layoutIntervalOptions(row: Rect) {
  const gap = Math.min(4, row.width);
  const width = (row.width - gap) / 2;
  return {
    standard: { ...row, width },
    subtle: { ...row, x: row.x + width + gap, width },
  };
}

type ThemeRows = Record<ThemeSection, readonly number[]>;
const fullyExpanded = { colors: 1, spacing: 1, typography: 1 };

/** Section headers and expanded rows share one native scrolling viewport. */
export function layoutThemePanel(width: number, height: number, rows: ThemeRows, offset = 0, expansion = fullyExpanded) {
  const panel = layoutComponentWorkspace(width, height).theme;
  const inset = Math.min(SIDEBAR_PADDING, panel.width / 2, panel.height / 2);
  const viewport = { x: panel.x + inset, y: panel.y + inset, width: panel.width - inset * 2, height: panel.height - inset * 2 };
  const headerHeight = accordionHeaderHeight(inspectorLabelStyle);
  const rowGap = 4;
  const bodyHeight = (key: ThemeSection) => expansion[key] * rows[key].reduce((sum, height) => sum + rowGap + height, 0);
  const heights = { colors: bodyHeight('colors'), spacing: bodyHeight('spacing'), typography: bodyHeight('typography') };
  const contentHeight = 3 * headerHeight + 2 * SIDEBAR_GAP + heights.colors + heights.spacing + heights.typography;
  const scroll = layoutScrollContainer(viewport, contentHeight, Number.isFinite(offset) ? offset : 0);
  const rowWidth = Math.max(0, viewport.width - (scroll.thumb ? 10 : 0));
  let y = viewport.y - scroll.offset;

  function section(key: ThemeSection) {
    const header = { x: viewport.x, y, width: rowWidth, height: headerHeight };
    const content = accordionContentBounds(header, inspectorLabelStyle);
    const body = { ...viewport, y: y + headerHeight, height: heights[key] };
    const clip = expansion[key] === 1 ? viewport : intersectRects(body, viewport) ?? { ...body, height: 0 };
    y = body.y + body.height + SIDEBAR_GAP;
    let rowY = body.y;
    const items = rows[key].map((height) => {
      const bounds = { x: content.x, y: rowY + rowGap, width: content.width, height };
      rowY += rowGap + height;
      const fieldWidth = Math.min(90, bounds.width * 0.4);
      const swatchInset = Math.min(4, bounds.width / 2);
      const labelInset = Math.min(40, bounds.width);
      return { bounds, swatch: { x: bounds.x + swatchInset, y: bounds.y + 5, width: Math.min(26, bounds.width - 2 * swatchInset), height: 26 },
        label: { x: bounds.x + labelInset, y: bounds.y, width: Math.max(0, bounds.width - labelInset - 4), height },
        field: layoutNumericField({ x: bounds.x + bounds.width - fieldWidth, y: bounds.y + 2, width: fieldWidth, height: 32 }, 'end') };
    });
    return { header, body, clip, rows: items };
  }
  return { panel, scroll, sections: { colors: section('colors'), spacing: section('spacing'), typography: section('typography') } };
}
