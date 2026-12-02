import { appSidebarBounds, SIDEBAR_GAP, SIDEBAR_PADDING } from '../app-layout.ts';
import { layoutScrollContainer } from './scroll-container.ts';
import { layoutNumericField } from './numeric-field-layout.ts';

export type ThemeTab = 'colors' | 'spacing';
export type ThemeAction = 'undo' | 'redo' | 'reset';

/** Inspector geometry stays stable while the values it edits reshape the app. */
export function layoutThemePanel(width: number, height: number, count: number, offset = 0) {
  const panel = appSidebarBounds(width, height);
  const inset = Math.min(SIDEBAR_PADDING, panel.width / 2, panel.height / 2);
  const inner = Math.max(0, panel.width - inset * 2);
  const innerHeight = Math.max(0, panel.height - inset * 2);
  const chromeScale = Math.min(1, innerHeight / (28 + 28 + 32 + SIDEBAR_GAP * 3));
  const gap = SIDEBAR_GAP * chromeScale;
  const header = { x: panel.x + inset, y: panel.y + inset, width: inner, height: 28 * chromeScale };
  const tabGap = Math.min(4, inner);
  const tabWidth = Math.max(0, (inner - tabGap) / 2);
  const tabY = header.y + header.height + gap;
  const tabs = {
    colors: { x: header.x, y: tabY, width: tabWidth, height: 28 * chromeScale },
    spacing: { x: header.x + tabWidth + tabGap, y: tabY, width: tabWidth, height: 28 * chromeScale },
  };
  const footer = { x: header.x, y: panel.y + panel.height - inset - 32 * chromeScale, width: inner, height: 32 * chromeScale };
  const viewportY = tabs.colors.y + tabs.colors.height + gap;
  const viewport = { x: header.x, y: viewportY, width: inner, height: Math.max(0, footer.y - gap - viewportY) };
  const scroll = layoutScrollContainer(viewport, Math.max(0, count) * 40, Number.isFinite(offset) ? offset : 0);
  const rows = Array.from({ length: Math.max(0, count) }, (_, index) => {
    const bounds = { x: viewport.x, y: viewport.y + index * 40 - scroll.offset, width: Math.max(0, viewport.width - (scroll.thumb ? 10 : 0)), height: 36 };
    const fieldWidth = Math.min(90, bounds.width * 0.4);
    return { bounds, swatch: { x: bounds.x + 4, y: bounds.y + 5, width: Math.min(26, bounds.width), height: 26 },
      label: { x: bounds.x + 40, y: bounds.y, width: Math.max(0, bounds.width - 44), height: bounds.height },
      field: layoutNumericField({ x: bounds.x + bounds.width - fieldWidth, y: bounds.y + 2, width: fieldWidth, height: 32 }, 'end') };
  });
  const actionWidth = Math.min(32, inner / 3);
  const actionGap = Math.min(4, Math.max(0, (inner - actionWidth * 3) / 2));
  const actions = (['undo', 'redo', 'reset'] as const).map((action, index) => ({ action,
    x: footer.x + index * (actionWidth + actionGap), y: footer.y, width: actionWidth, height: footer.height }));
  return { panel, header, tabs, footer, scroll, rows, actions };
}
