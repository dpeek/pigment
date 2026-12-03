import type { Motion } from '../core/motion.ts';
import type { Rect } from '../core/geometry.ts';
import { measureSelectWidth } from '../ui/select.ts';
import { resolveSelectSize } from '../ui/select-layout.ts';
import { createPreviewSelects, positionPreviewElement } from './preview-selects.ts';
import { SELECT_PREVIEW_LABELS, SELECT_PREVIEW_STATES, SELECT_PREVIEW_VARIANTS } from './select-preview-layout.ts';
import type { SelectPreviewLayout, SelectPreviewState, SelectPreviewVariant } from './select-preview-layout.ts';

export const SELECT_PREVIEW_OPTIONS = [
  { value: 'rectangle', label: 'Rectangle', icon: 'rectangle' },
  { value: 'frame', label: 'Frame', icon: 'frame' },
  { value: 'text', label: 'Text', icon: 'text' },
] as const;
type Shape = typeof SELECT_PREVIEW_OPTIONS[number]['value'];
const textOptions = SELECT_PREVIEW_OPTIONS.map(({ value, label }) => ({ value, label }));
type Cells = SelectPreviewLayout['cells'];

export function createSelectPreviewFields(surface: HTMLElement, onReveal: (field: Rect, clip: Rect) => void,
  semanticParent: (state: SelectPreviewState, variant: SelectPreviewVariant) => HTMLElement, motion?: Motion) {
  const group = document.createElement('div');
  group.hidden = true;
  group.style.cssText = 'position:absolute;overflow:clip;pointer-events:none;z-index:1';
  surface.append(group);
  let shape: Shape = 'rectangle';
  let current: { cells: Cells; viewport: Rect; clip: Rect } | undefined;

  const fields = createPreviewSelects<Shape>(surface, group, SELECT_PREVIEW_STATES.flatMap((state) =>
    SELECT_PREVIEW_VARIANTS.map((variant) => ({
      id: `select-sample-${variant}-${state}`,
      label: `${SELECT_PREVIEW_LABELS[variant]}, ${SELECT_PREVIEW_LABELS[state]} select`,
      options: variant === 'text' ? textOptions : SELECT_PREVIEW_OPTIONS,
      semanticParent: semanticParent(state, variant),
      pinned: { hovered: state === 'hover', focused: state === 'focus' },
      onChange(value: Shape) {
        shape = value;
        if (current) update(current.cells, current.viewport, current.clip, true);
      },
    }))), onReveal, motion);

  function update(cells: Cells, viewport: Rect, clip: Rect, active: boolean) {
    const visible = active && viewport.width > 0 && viewport.height > 0;
    group.hidden = !visible;
    current = visible ? { cells, viewport, clip } : undefined;
    if (visible) positionPreviewElement(group, viewport);
    const option = SELECT_PREVIEW_OPTIONS.find(({ value }) => value === shape)!;
    const style = resolveSelectSize();
    const widths = { text: measureSelectWidth({ label: option.label }, style), 'icon-text': measureSelectWidth(option, style) };
    fields.update(viewport, clip, cells.map(({ slot, state, variant }) => ({
      bounds: { x: slot.x + (slot.width - widths[variant]) / 2, y: slot.y, height: slot.height },
      value: shape, disabled: state === 'disabled',
    })), visible);
  }

  return {
    update,
    get layers() { return fields.layers; },
    get hasFocus() { return fields.hasFocus; },
    destroy() { fields.destroy(); group.remove(); },
  };
}
