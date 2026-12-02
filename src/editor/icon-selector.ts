import type { Rect } from '../core/geometry';
import { iconCatalog, iconIds, isIconId } from '../icons/index.ts';
import type { IconId } from '../icons/index.ts';
import { themeColor } from '../theme';
import type { UiLayer } from '../ui';
import { fitLabel } from '../ui/text';

/** The browser owns the menu and keyboard interaction. The closed field uses the canvas theme. */
export function createIconSelector(surface: SVGSVGElement, onChange: (id: IconId) => void) {
  const host = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
  const select = document.createElement('select');
  select.id = 'editor-icon-source';
  select.className = 'gpu-select-input';
  select.setAttribute('aria-label', 'Catalogue icon');
  for (const id of [...iconIds].sort()) {
    const option = document.createElement('option');
    option.value = option.textContent = id;
    select.append(option);
  }
  select.addEventListener('change', () => {
    if (!select.disabled && isIconId(select.value)) onChange(select.value);
  });
  host.append(select);
  let bounds: Rect | undefined;
  let iconId: IconId | undefined;

  return {
    select,
    update(id: IconId | undefined, next: Rect | undefined, disabled: boolean) {
      if (id && id !== iconId) select.value = id;
      iconId = id;
      if (next && !bounds) surface.append(host);
      if (!next && bounds) host.remove();
      select.disabled = !next || disabled;
      if (next && (!bounds || next.x !== bounds.x || next.y !== bounds.y || next.width !== bounds.width || next.height !== bounds.height)) {
        for (const key of ['x', 'y', 'width', 'height'] as const) host.setAttribute(key, String(next[key]));
      }
      bounds = next;
    },
    get layers(): UiLayer[] {
      if (!bounds || !iconId) return [];
      const { x, y, width, height } = bounds;
      const color = themeColor(select.disabled ? 'text-muted' : 'text');
      const font = '13px system-ui, sans-serif';
      return [{
        rectangles: [{ type: 'rect', id: select.id, ...bounds, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor(!select.disabled && select.matches(':hover') ? 'hover' : 'field-background') },
          stroke: document.activeElement === select ? { width: 1, paint: { type: 'solid', color: themeColor('accent') } } : undefined }],
        icons: [
          { source: iconCatalog[iconId], x: x + 8, y: y + (height - 16) / 2, width: 16, height: 16, color },
          { source: iconCatalog['chevron-down'], x: x + width - 22, y: y + (height - 16) / 2, width: 16, height: 16, color },
        ],
        labels: [{ text: fitLabel(iconId, width - 60, font), font, x: x + 32, y: y + height / 2, color }],
        clip: bounds,
      }];
    },
    destroy() { host.remove(); },
  };
}
