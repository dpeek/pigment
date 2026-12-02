import type { Point, Rect } from '../core/geometry.ts';
import { colorToHex } from '../core/color.ts';
import type { Paint } from '../core/paint.ts';
import type { UiOverlay, UiLayer } from '../ui.ts';
import { uiLayers } from '../ui.ts';
import { colorTokenIds, defaultThemeColor, resetTheme, restoreTheme, snapshotTheme, themeColor, updateThemeColor } from '../theme.ts';
import type { ColorTokenId, ThemeSnapshot } from '../theme.ts';
import { defaultMetric, metricDefinitions, metricIds, resetMetrics, restoreMetrics, snapshotMetrics, uiMetrics, updateMetric } from './metrics.ts';
import type { MetricId, MetricsSnapshot } from './metrics.ts';
import { createPaintPicker } from './color-picker.ts';
import { layoutColorPicker } from './color-picker-layout.ts';
import { createNumericField } from './numeric-field.ts';
import { renderButton } from './button.ts';
import { layoutThemePanel } from './theme-panel-layout.ts';
import type { ThemeAction, ThemeTab } from './theme-panel-layout.ts';

type Snapshot = { colors: ThemeSnapshot; metrics: MetricsSnapshot };
const snapshot = (): Snapshot => ({ colors: snapshotTheme(), metrics: snapshotMetrics() });
const restore = (value: Snapshot) => { restoreTheme(value.colors); restoreMetrics(value.metrics); };
const equal = (a: Snapshot, b: Snapshot) => JSON.stringify(a) === JSON.stringify(b);
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };

/** A persistent sidebar inspector; its column and popup intercept pointer input. */
export function createThemePanel(surface: HTMLElement) {
  const events = new AbortController();
  let opened = false;
  let tab: ThemeTab = 'colors';
  let offset = 0;
  let hover: string | undefined;
  let focused: string | undefined;
  let editing: { kind: 'color'; id: ColorTokenId; before: Snapshot } | { kind: 'metric'; id: MetricId; before: Snapshot } | undefined;
  const undo: Snapshot[] = [], redo: Snapshot[] = [];
  const nativeButtons = new Map<string, HTMLButtonElement>();
  const fields = new Map<MetricId, ReturnType<typeof createNumericField>>();
  surface.setAttribute('role', 'region');
  surface.setAttribute('aria-label', 'Theme');
  surface.tabIndex = -1;
  const panelHit = document.createElement('div');
  const popupHit = document.createElement('div');
  const colorList = document.createElement('div');
  panelHit.style.cssText = 'position:absolute;pointer-events:auto';
  popupHit.style.cssText = 'position:absolute;pointer-events:auto;z-index:1';
  colorList.style.cssText = 'position:absolute;overflow:clip;clip-path:inset(0);pointer-events:none';
  popupHit.hidden = true;
  surface.append(panelHit, colorList, popupHit);

  function owned(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest('#theme-panel,[data-theme-panel]');
  }
  function setBounds(element: HTMLElement, bounds: Rect): void {
    element.style.left = `${bounds.x}px`; element.style.top = `${bounds.y}px`;
    element.style.width = `${bounds.width}px`; element.style.height = `${bounds.height}px`;
  }
  function currentLayout() { return layoutThemePanel(surface.clientWidth, surface.clientHeight,
    tab === 'colors' ? colorTokenIds.length : metricDefinitions.length, offset); }
  function record(before: Snapshot): void {
    if (equal(before, snapshot())) return;
    undo.push(before); redo.length = 0;
  }
  function finishColor(commit: boolean, focus = false): void {
    if (editing?.kind !== 'color') return;
    const previous = editing;
    editing = undefined; picker.close();
    if (commit) record(previous.before); else restore(previous.before);
    refresh();
    if (focus && opened) nativeButtons.get(`color-${previous.id}`)?.focus({ preventScroll: true });
  }
  const picker = createPaintPicker(surface, {
    idPrefix: 'theme-color-picker', solidOnly: true,
    change(change): Paint {
      if (editing?.kind === 'color' && change.kind === 'color') updateThemeColor(editing.id, { ...change.color });
      return { type: 'solid', color: { ...themeColor(editing?.kind === 'color' ? editing.id : 'surface') } };
    }, close: (commit) => finishColor(commit, true),
  });
  document.getElementById('theme-color-picker')!.dataset.themePanel = 'true';

  function finishEditing(): void {
    finishColor(true);
    for (const field of fields.values()) field.finish(true);
  }
  function perform(action: ThemeAction): void {
    if (!opened) return;
    finishEditing();
    if (action === 'reset') {
      const before = snapshot(); resetTheme(); resetMetrics(); record(before);
    } else {
      const source = action === 'undo' ? undo : redo;
      const destination = action === 'undo' ? redo : undo;
      const value = source.pop();
      if (value) { destination.push(snapshot()); restore(value); }
    }
    refresh();
  }
  function setActive(next: boolean): void {
    if (!next) { finishEditing(); hover = focused = undefined; }
    opened = next; surface.hidden = !next; surface.inert = !next;
    refresh();
  }
  function switchTab(next: ThemeTab): void {
    finishEditing(); tab = next; offset = 0; hover = undefined; refresh();
  }
  function openColor(id: ColorTokenId): void {
    if (!opened) return;
    finishEditing();
    editing = { kind: 'color', id, before: snapshot() };
    const bounds = currentLayout().rows[colorTokenIds.indexOf(id)].bounds;
    picker.open({ type: 'solid', color: { ...themeColor(id) } }, bounds, id);
    refresh();
  }
  function button(id: string, label: string, action: () => void, parent = surface): HTMLButtonElement {
    const result = document.createElement('button');
    result.id = `theme-${id}`; result.type = 'button';
    result.setAttribute('aria-label', label);
    result.style.cssText = 'position:absolute;border:0;padding:0;margin:0;background:transparent;color:transparent;outline:none;pointer-events:auto;cursor:pointer;touch-action:none';
    const text = document.createElement('span'); text.className = 'visually-hidden'; text.textContent = label;
    result.append(text); parent.append(result); nativeButtons.set(id, result);
    result.addEventListener('click', action, { signal: events.signal });
    result.addEventListener('pointerenter', () => { hover = id; }, { signal: events.signal });
    result.addEventListener('pointerleave', () => { if (hover === id) hover = undefined; }, { signal: events.signal });
    result.addEventListener('focus', () => { focused = id; }, { signal: events.signal });
    result.addEventListener('blur', () => { if (focused === id) focused = undefined; }, { signal: events.signal });
    return result;
  }
  button('colors', 'Colors', () => switchTab('colors'));
  button('spacing', 'Spacing', () => switchTab('spacing'));
  for (const id of colorTokenIds) {
    const element = button(`color-${id}`, `Edit ${id}`, () => openColor(id), colorList);
    element.setAttribute('aria-haspopup', 'dialog');
    element.addEventListener('focus', () => {
      const current = currentLayout(), row = current.rows[colorTokenIds.indexOf(id)].bounds;
      if (row.y < current.scroll.viewport.y) offset += row.y - current.scroll.viewport.y;
      else if (row.y + row.height > current.scroll.viewport.y + current.scroll.viewport.height) offset += row.y + row.height - current.scroll.viewport.y - current.scroll.viewport.height;
      refresh();
    }, { signal: events.signal });
  }
  for (const action of ['undo', 'redo', 'reset'] as const) button(action, action === 'reset' ? 'Reset theme' : action === 'undo' ? 'Undo theme change' : 'Redo theme change', () => perform(action));
  for (const definition of metricDefinitions) {
    const { id, label, minimum, maximum } = definition;
    const field = createNumericField(surface, {
      id: `theme-metric-${id}`, label: 'px', accessibleLabel: label, minimum, maximum,
      parse: (text) => {
        if (!text.trim()) return null;
        const value = Number(text);
        return Number.isFinite(value) && value >= minimum && value <= maximum ? Math.round(value) : null;
      },
      begin() {
        if (!opened || tab !== 'spacing') return false;
        finishColor(true);
        editing = { kind: 'metric', id, before: snapshot() };
        return true;
      },
      preview(value) { updateMetric(id, Math.round(value)); },
      end(commit) {
        if (editing?.kind !== 'metric' || editing.id !== id) return;
        const previous = editing; editing = undefined;
        if (commit) record(previous.before); else restore(previous.before);
        refresh();
      },
    });
    fields.set(id, field);
    const input = document.getElementById(`theme-metric-${id}`) as HTMLInputElement;
    input.dataset.themePanel = 'true';
  }

  function refresh(): void {
    const current = currentLayout(); offset = current.scroll.offset;
    surface.dataset.tab = tab; surface.dataset.scrollOffset = String(offset);
    setBounds(panelHit, current.panel); setBounds(colorList, current.scroll.viewport);
    for (const key of ['colors', 'spacing'] as const) {
      const element = nativeButtons.get(key)!; setBounds(element, current.tabs[key]);
      element.setAttribute('aria-pressed', String(key === tab));
    }
    for (const { action, ...bounds } of current.actions) setBounds(nativeButtons.get(action)!, bounds);
    for (const [id, element] of nativeButtons) {
      element.disabled = !opened || id === 'undo' && !undo.length || id === 'redo' && !redo.length;
      if (id.startsWith('color-')) element.hidden = tab !== 'colors';
    }
    nativeButtons.get('reset')!.disabled = !opened || colorTokenIds.every((id) =>
      JSON.stringify(themeColor(id)) === JSON.stringify(defaultThemeColor(id))) && metricIds.every((id) => uiMetrics[id] === defaultMetric(id));
    if (tab === 'colors') for (let index = 0; index < colorTokenIds.length; index++) {
      const id = colorTokenIds[index], color = themeColor(id), row = current.rows[index].bounds;
      const element = nativeButtons.get(`color-${id}`)!;
      setBounds(element, { ...row, x: row.x - current.scroll.viewport.x, y: row.y - current.scroll.viewport.y });
      element.setAttribute('aria-label', `Edit ${id}, ${colorToHex(color)}, ${Math.round(color.a * 100)} percent opacity`);
      element.setAttribute('aria-expanded', String(editing?.kind === 'color' && editing.id === id));
    }
    for (let index = 0; index < metricDefinitions.length; index++) {
      const id = metricDefinitions[index].id;
      fields.get(id)!.update(uiMetrics[id], current.rows[index]?.field ?? current.rows[0].field,
        current.scroll.viewport, !opened || tab !== 'spacing', opened && tab === 'spacing' ? id : undefined);
    }
    popupHit.hidden = !picker.isOpen;
    if (editing?.kind === 'color') {
      const anchor = current.rows[colorTokenIds.indexOf(editing.id)].bounds;
      picker.reposition(anchor);
      setBounds(popupHit, layoutColorPicker(surface.clientWidth, surface.clientHeight, anchor, 'solid', { solidOnly: true }).panel);
    }
  }
  function point(event: PointerEvent): Point {
    const rect = surface.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * surface.clientWidth / rect.width, y: (event.clientY - rect.top) * surface.clientHeight / rect.height };
  }
  function pointer(event: PointerEvent): void {
    if (!opened) return;
    event.stopPropagation();
    if (picker.handlePointer(event)) { refresh(); return; }
    for (const field of fields.values()) if (field.pointerId !== undefined) { field.handlePointer(event); refresh(); return; }
    if (tab === 'spacing') for (const field of fields.values()) if (field.handlePointer(event)) { refresh(); return; }
    surface.style.cursor = 'default';
    if (event.type === 'pointerdown' && event.isPrimary && event.button === 0) {
      if (!(event.target instanceof Element && event.target.closest('button'))) surface.focus({ preventScroll: true });
    }
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const) surface.addEventListener(type, pointer, { signal: events.signal });
  surface.addEventListener('pointerleave', () => { hover = undefined; picker.clearHover(); for (const field of fields.values()) field.clearHover(); }, { signal: events.signal });
  window.addEventListener('pointerdown', (event) => {
    if (!opened || !picker.isOpen) return;
    const at = point(event);
    if (!picker.hit(at) && !(event.target instanceof Element && event.target.closest('#theme-color-picker'))) finishColor(true);
  }, { signal: events.signal, capture: true });
  surface.addEventListener('wheel', (event) => {
    if (!opened) return;
    event.preventDefault(); event.stopPropagation();
    if (picker.isOpen || editing || event.ctrlKey || event.metaKey) return;
    const current = currentLayout();
    offset += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? current.scroll.viewport.height : 1);
    refresh();
  }, { signal: events.signal, passive: false });
  function keydown(event: KeyboardEvent): void {
    if (!opened || !owned(event.target)) return;
    event.stopPropagation();
    if (event.defaultPrevented || event.isComposing || picker.isOpen) return;
    if (event.target instanceof Element && event.target.closest('input,textarea')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (editing?.kind === 'metric') fields.get(editing.id)!.finish(false);
    } else if ((event.metaKey || event.ctrlKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault(); perform(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo');
    } else if (['PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); const current = currentLayout();
      if (event.key === 'Home') offset = 0;
      else if (event.key === 'End') offset = current.scroll.maximum;
      else offset += (event.key === 'PageUp' ? -1 : 1) * current.scroll.viewport.height;
      refresh();
    }
  }
  surface.addEventListener('keydown', keydown, { signal: events.signal });
  // Appended semantic controls still belong to this inspector, not the scene.
  document.getElementById('theme-color-picker')!.addEventListener('keydown', keydown, { signal: events.signal });
  window.addEventListener('blur', () => { finishEditing(); hover = undefined; }, { signal: events.signal });

  setActive(false);
  return {
    setActive, finishEditing,
    get occluders(): readonly Rect[] {
      if (!opened) return [];
      const current = currentLayout();
      return [current.panel, ...(editing?.kind === 'color' ? [layoutColorPicker(surface.clientWidth, surface.clientHeight,
        current.rows[colorTokenIds.indexOf(editing.id)].bounds, 'solid', { solidOnly: true }).panel] : [])];
    },
    get overlay(): UiOverlay {
      if (!opened) return EMPTY;
      refresh();
      const current = currentLayout();
      const rectangles: UiOverlay['rectangles'][number][] = [];
      const labels: UiOverlay['labels'][number][] = [{ text: 'Theme', font: '500 13px system-ui, sans-serif', x: current.header.x + 4,
        y: current.header.y + current.header.height / 2, color: themeColor('text') }];
      const icons: UiOverlay['icons'][number][] = [];
      const draw = (value: UiOverlay) => { rectangles.push(...value.rectangles); labels.push(...value.labels); icons.push(...value.icons); };
      const state = (id: string) => ({ hovered: hover === id, focused: focused === id && nativeButtons.get(id)?.matches(':focus-visible'), disabled: nativeButtons.get(id)?.disabled });
      for (const key of ['colors', 'spacing'] as const) draw(renderButton({ id: `theme-tab-${key}`, bounds: current.tabs[key], text: key === 'colors' ? 'Colors' : 'Spacing', contentScale: 1 }, { ...state(key), selected: tab === key }));
      for (const action of current.actions) draw(renderButton({ id: `theme-action-${action.action}`, bounds: action, icon: action.action, contentScale: 1 }, state(action.action)));
      const body: UiLayer = { rectangles: [], labels: [], icons: [], clip: current.scroll.viewport };
      const bodyRects: UiOverlay['rectangles'][number][] = [], bodyLabels: UiOverlay['labels'][number][] = [];
      const layers: UiLayer[] = [];
      if (tab === 'colors') for (let index = 0; index < colorTokenIds.length; index++) {
        const id = colorTokenIds[index], row = current.rows[index], color = themeColor(id);
        bodyRects.push({ type: 'rect', id: `theme-color-row-${id}`, ...row.bounds, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor(hover === `color-${id}` ? 'hover' : 'surface') },
          stroke: state(`color-${id}`).focused ? { width: 1, paint: { type: 'solid', color: themeColor('accent') } } : undefined });
        bodyRects.push({ type: 'rect', id: `theme-color-swatch-${id}`, ...row.swatch, cornerRadius: 3,
          fill: { type: 'solid', color }, stroke: { width: 1, paint: { type: 'solid', color: themeColor('border') } } });
        bodyLabels.push({ text: id, font: '12px system-ui, sans-serif', x: row.label.x, y: row.label.y + row.label.height / 4, color: themeColor('text') },
          { text: `${colorToHex(color)}${color.a < 1 ? ` · ${Math.round(color.a * 100)}%` : ''}`, font: '10px system-ui, sans-serif', x: row.label.x, y: row.label.y + row.label.height * 3 / 4, color: themeColor('text-muted') });
      } else for (let index = 0; index < metricDefinitions.length; index++) {
        const definition = metricDefinitions[index], row = current.rows[index];
        bodyLabels.push({ text: definition.label, font: '12px system-ui, sans-serif', x: row.bounds.x + 4, y: row.bounds.y + row.bounds.height / 2, color: themeColor('text') });
        layers.push(...uiLayers(fields.get(definition.id)!.overlay));
      }
      body.rectangles = bodyRects; body.labels = bodyLabels;
      const thumb = current.scroll.thumb;
      if (thumb) bodyRects.push({ type: 'rect', id: 'theme-scrollbar', ...thumb, cornerRadius: 2, fill: { type: 'solid', color: themeColor('border') } });
      return { rectangles, labels, icons, layers: [body, ...layers, ...uiLayers(picker.overlay)] };
    },
    destroy(): void { setActive(false); events.abort(); picker.destroy(); for (const field of fields.values()) field.destroy(); surface.replaceChildren(); },
  };
}
