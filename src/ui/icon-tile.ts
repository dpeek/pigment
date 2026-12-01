import type { Rect } from '../core/geometry';
import { iconCatalog } from '../icons/index.ts';
import type { IconId } from '../icons';
import type { UiLayer } from '../ui';
import { UI_MUTED_COLOR, UI_TEXT_COLOR } from './panel';

export type IconTileLayout = { bounds: Rect; icon: Rect; label: Rect };
const BACKGROUND = { r: 32 / 255, g: 32 / 255, b: 32 / 255, a: 1 };
const HOVER = { r: 43 / 255, g: 43 / 255, b: 43 / 255, a: 1 };
const FOCUS = { r: 22 / 255, g: 135 / 255, b: 1, a: 1 };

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
    labels: [{ text: icon, x: layout.label.x + layout.label.width / 2, y: layout.label.y + 14,
      font: '12px system-ui, sans-serif', color: UI_MUTED_COLOR, align: 'center' }],
  };
}
