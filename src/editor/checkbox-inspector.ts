import { CHECKBOX_LABEL_LIMIT, type CheckboxComponentProps } from '../checkbox-component.ts';
import type { Point } from '../core/geometry.ts';
import { box, column, row } from '../core/layout.ts';
import type { Motion } from '../core/motion.ts';
import type { CheckboxComponentNode } from '../scene.ts';
import { themeColor } from '../theme.ts';
import { clipUiLayers, type UiOverlay } from '../ui.ts';
import { createAccordion } from '../ui/accordion.ts';
import { createCheckboxInput, renderCheckbox } from '../ui/checkbox.ts';
import { containsFieldPoint, fieldFitsClip } from '../ui/numeric-field-layout.ts';
import { clampScrollOffset, scrollbarGrab, scrollOffsetFromThumb, scrollToReveal } from '../ui/scroll-container.ts';
import { renderScrollbar } from '../ui/scroll-view.ts';
import { resolveSelectSize } from '../ui/select-layout.ts';
import { layoutLabel } from '../ui/text.ts';
import { createTextField } from '../ui/text-field.ts';
import { inspectorLabelStyle } from '../ui/typography.ts';
import { editorPanelHit, EDITOR_PANEL_GAP, layoutComponentInspector } from './panel-layout.ts';
import type { EditorSidebarBounds } from './toolbar-layout.ts';

const empty: UiOverlay = { rectangles: [], labels: [], icons: [] };

export function createCheckboxInspector(surface: HTMLElement, parent: HTMLElement, save: (id: string, props: CheckboxComponentProps) => void,
  sidebar: () => EditorSidebarBounds, motion?: Motion) {
  const events = new AbortController();
  const { signal } = events;
  let node: CheckboxComponentNode | undefined;
  let disabled = true;
  let offset = 0;
  let current: ReturnType<typeof layoutComponentInspector> | undefined;
  let drag: { id: number; grab: number } | undefined;
  const accordion = createAccordion(parent, {
    id: 'editor-checkbox-panel-trigger', label: 'Checkbox', icon: 'check', labelStyle: inspectorLabelStyle,
    initiallyExpanded: true, viewportWidth: () => surface.clientWidth, surfaceId: 'ui-checkbox-inspector', shadow: 'panel', motion,
    ownsPopoverEvent: (event) => event.type === 'keydown' && name.editing,
    onChange(expanded) {
      if (!expanded) { name.finish(true); release(); }
      refresh();
    },
  });
  const { content, trigger } = accordion;
  content.classList.add('component-inspector-content');
  const error = document.createElement('output');
  error.className = 'visually-hidden';
  error.setAttribute('aria-live', 'polite');
  content.append(error);
  const name = createTextField(content, { id: 'editor-checkbox-label', label: 'Label', maxLength: CHECKBOX_LABEL_LIMIT,
    required: true, onCommit: (label) => apply({ label }) });
  const checks = ([
    { key: 'initialChecked', id: 'initial-checked', label: 'Initially checked' },
    { key: 'disabled', id: 'disabled', label: 'Disabled' },
  ] as const).map(({ key, id, label }) => {
    const hit = document.createElement('label');
    hit.className = 'component-inspector-check';
    const input = createCheckboxInput(`editor-checkbox-${id}`, hit, (checked) => apply({ [key]: checked }), signal);
    input.setAttribute('aria-label', label);
    content.append(hit);
    return { key, label, hit, input };
  });

  function apply(change: Partial<CheckboxComponentProps>): void {
    if (!node || disabled) return;
    try {
      save(node.id, { ...node.props, ...change });
      error.value = '';
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
      refresh();
    }
  }
  function release(): void {
    const previous = drag;
    drag = undefined;
    if (previous && surface.hasPointerCapture(previous.id)) surface.releasePointerCapture(previous.id);
  }
  function at(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * surface.clientWidth / (bounds.width || 1),
      y: (event.clientY - bounds.top) * surface.clientHeight / (bounds.height || 1) };
  }
  function refresh(): void {
    if (!node) {
      current = undefined;
      accordion.update(undefined);
      name.update('', undefined, { x: 0, y: 0, width: 0, height: 0 }, true);
      for (const { hit, input } of checks) { hit.hidden = true; input.disabled = true; }
      return;
    }
    const height = resolveSelectSize(inspectorLabelStyle).height;
    const tree = column([
      row([box('label-caption', { width: 100, height }), box('label', { width: 'fill', height })], { width: 'fill', gap: 6 }),
      ...checks.map(({ key }) => box(key, { width: 'fill', height })),
    ], { width: 'fill', gap: 6, padding: { left: 4, right: 4, bottom: 4 } });
    const layout = current = layoutComponentInspector(sidebar(), offset, accordion.expansion, tree, height);
    offset = layout.scroll.offset;
    accordion.update(layout.header, layout.header, undefined, layout.panel, layout.popover);
    const clip = layout.clip ?? layout.body;
    const show = !!layout.clip && accordion.expanded;
    name.update(node.props.label, show ? layout.bounds('label') : undefined, clip, disabled, node.id);
    for (const { key, hit, input } of checks) {
      const area = layout.bounds(key);
      hit.hidden = !show;
      input.disabled = !show || disabled;
      input.checked = node.props[key] ?? false;
      Object.assign(hit.style, { left: area.x + 'px', top: area.y + 'px', width: area.width + 'px', height: area.height + 'px',
        pointerEvents: !input.disabled && fieldFitsClip(area, clip) ? 'auto' : 'none' });
    }
  }
  for (const { input, key } of [{ input: name.input, key: 'label' }, ...checks]) {
    input.addEventListener('focus', () => {
      if (!current) return;
      const { scroll } = current;
      const bounds = current.bounds(key);
      offset = scrollToReveal(scroll.offset, offset + bounds.y - scroll.viewport.y, bounds.height, scroll.viewport.height);
      refresh();
    }, { signal });
  }
  function handleWheel(event: WheelEvent): boolean {
    if (!current || !editorPanelHit(current, at(event))) return false;
    event.preventDefault();
    if (!disabled && accordion.expanded && !event.ctrlKey && !event.metaKey) {
      const { scroll } = current;
      offset = clampScrollOffset(offset + event.deltaY * (event.deltaMode === 1 ? 36 : event.deltaMode === 2 ? scroll.viewport.height : 1),
        scroll.contentHeight, scroll.viewport.height);
      refresh();
    }
    return true;
  }
  trigger.addEventListener('wheel', handleWheel, { signal, passive: false });
  content.addEventListener('wheel', handleWheel, { signal, passive: false });
  window.addEventListener('blur', release, { signal });
  return {
    trigger, content,
    get bottom() { return current && current.panel.y + current.panel.height + EDITOR_PANEL_GAP; },
    update(next: CheckboxComponentNode | undefined, blocked: boolean) {
      if (!node && !next) return;
      if (node?.id !== next?.id) { offset = 0; error.value = ''; release(); }
      node = next;
      disabled = blocked;
      refresh();
    },
    hit(point: Point) { return !!current && editorPanelHit(current, point); },
    handleWheel,
    clearHover() {},
    handlePointer(event: PointerEvent): boolean {
      if (!current) return false;
      const point = at(event);
      if (drag) {
        if (drag.id !== event.pointerId) return true;
        if (event.type === 'pointermove' || event.type === 'pointerup') {
          offset = scrollOffsetFromThumb(current.scroll, point.y - drag.grab);
          refresh();
        }
        if (event.type !== 'pointermove' || !event.buttons) release();
        return true;
      }
      if (!editorPanelHit(current, point)) return false;
      surface.style.cursor = 'default';
      if (event.type === 'pointerdown' && event.isPrimary && event.button === 0) {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        const grab = scrollbarGrab(current.scroll, point);
        if (!disabled && accordion.expanded && grab !== undefined && containsFieldPoint(current.body, point)) {
          drag = { id: event.pointerId, grab };
          surface.setPointerCapture(event.pointerId);
          offset = scrollOffsetFromThumb(current.scroll, point.y - grab);
          refresh();
        }
      }
      return true;
    },
    get overlay(): UiOverlay {
      if (!current) return empty;
      const panel = accordion.layer;
      const { bounds, clip, scroll, body } = current;
      if (!clip || !accordion.expanded) return panel;
      const caption = bounds('label-caption');
      const label = layoutLabel({ text: 'Label', font: inspectorLabelStyle.font, color: themeColor('text-muted'),
        x: caption.x + 3, y: caption.y + caption.height / 2 }, undefined, caption.width - 6);
      const layers = clipUiLayers([
        { rectangles: [], icons: [], labels: [label] },
        ...name.layers,
        ...checks.map(({ key, label, hit, input }) => renderCheckbox({ id: input.id, bounds: bounds(key), label }, {
          checked: input.checked, disabled, focused: input.matches(':focus-visible'), hovered: hit.matches(':hover'), pressed: hit.matches(':active'),
        })),
      ], clip);
      return { ...panel, layers: [...layers, { rectangles: renderScrollbar('ui-checkbox-inspector-scrollbar', scroll),
        icons: [], labels: [], clip: body }] };
    },
    destroy() { events.abort(); release(); name.destroy(); accordion.destroy(); },
  };
}
