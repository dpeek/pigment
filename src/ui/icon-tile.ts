import type { Rect } from '../core/geometry';
import { iconCatalog } from '../icons/index.ts';
import type { IconId } from '../icons';
import type { UiLayer } from '../ui';
import { UI_MUTED_COLOR, UI_TEXT_COLOR } from './panel';
import { themeColor } from '../theme.ts';

export type IconTileLayout = { bounds: Rect; icon: Rect; label: Rect };
const BACKGROUND = themeColor('surface');
const HOVER = themeColor('hover');
const FOCUS = themeColor('accent');

/** The catalog and editor preview share the same live icon and semantic name tile. */
export function renderIconTile(
  icon: IconId, layout: IconTileLayout,
  options: { id?: string; hovered?: boolean; focused?: boolean } = {},
): UiLayer {
  return {
    rectangles: [{ type: 'rect', id: options.id ?? `icon-tile-${icon}`, ...layout.bounds,
      cornerRadius: 12, fill: { type: 'solid', color: options.hovered ? HOVER : BACKGROUND },
      stroke: options.focused ? { width: 2, paint: { type: 'solid', color: FOCUS } } : undefined }],
    icons: [{ source: iconCatalog[icon], ...layout.icon, color: UI_TEXT_COLOR }],
    labels: [{ text: icon, x: layout.label.x + layout.label.width / 2, y: layout.label.y + layout.label.height / 2,
      font: '12px system-ui, sans-serif', color: UI_MUTED_COLOR, align: 'center' }],
  };
}
