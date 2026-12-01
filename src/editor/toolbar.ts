import type { Color } from '../core/color';
import type { Point } from '../core/geometry';
import type { RectNode } from '../scene';
import type { TextLabel, UiOverlay } from '../ui';
import { createKeyboardShortcut } from '../ui/keyboard-shortcut';
import { toolbarIcons } from '../icons';
import type { EditorActions, EditorViewState } from './view';
import { containsPoint, layoutToolbar, layoutToolbarTooltipContents, pickToolbarButton, toolbarTooltip } from './toolbar-layout';
import type { ToolbarAction } from './toolbar-layout';

const WHITE: Color = { r: 1, g: 1, b: 1, a: 1 };
const DISABLED: Color = { r: 1, g: 1, b: 1, a: 0.4 };
const BACKGROUND: Color = { r: 36 / 255, g: 36 / 255, b: 36 / 255, a: 1 };
const HOVER: Color = { r: 53 / 255, g: 53 / 255, b: 53 / 255, a: 1 };
const PRESSED: Color = { r: 64 / 255, g: 64 / 255, b: 64 / 255, a: 1 };
const SELECTED: Color = { r: 22 / 255, g: 135 / 255, b: 1, a: 1 };
const TOOLTIP_FONT = '12px system-ui, sans-serif';
const TOOLTIP_DELAY = 400;
const BUTTON_IDS: Record<ToolbarAction, string> = {
  select: 'editor-select-tool', rectangle: 'editor-rectangle-tool',
  duplicate: 'editor-duplicate', delete: 'editor-delete',
  undo: 'editor-undo', redo: 'editor-redo', reset: 'editor-reset',
};

/** The DOM buttons provide semantics only; visible pixels and pointer hits are ours. */
export function createToolbar(surface: SVGSVGElement, actions: EditorActions) {
  const events = new AbortController();
  const buttons = new Map<ToolbarAction, HTMLButtonElement>();
  let state: EditorViewState = { canUndo: false, canRedo: false, hasSelection: false, selectionCount: 0, tool: 'select', gesture: null };
  let hover: ToolbarAction | undefined;
  let hoverStartedAt = 0;
  let focused: ToolbarAction | undefined;
  let pressed: { pointerId: number; action?: ToolbarAction } | undefined;
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  const textContext = new OffscreenCanvas(1, 1).getContext('2d');
  if (!textContext) throw new Error('Canvas2D is unavailable for measuring toolbar labels.');
  function measureText(text: string, font: string): number {
    textContext!.font = font;
    return textContext!.measureText(text).width;
  }

  function setHover(action: ToolbarAction | undefined): void {
    if (hover === action) return;
    hover = action;
    hoverStartedAt = performance.now();
  }

  function visible(action: ToolbarAction): boolean {
    return (action !== 'duplicate' && action !== 'delete') || state.hasSelection;
  }

  function enabled(action: ToolbarAction): boolean {
    if (state.gesture !== null || !visible(action)) return false;
    return action === 'undo' ? state.canUndo : action === 'redo' ? state.canRedo : true;
  }

  function activate(action: ToolbarAction): void {
    if (!enabled(action)) return;
    if (action === 'select' || action === 'rectangle') actions.setTool(action);
    else if (action === 'delete') actions.deleteSelection();
    else actions[action]();
  }

  function focusDefault(): void {
    const select = buttons.get('select');
    if (select && !select.disabled) select.focus({ preventScroll: true });
    else surface.focus({ preventScroll: true });
  }

  for (const action of Object.keys(BUTTON_IDS) as ToolbarAction[]) {
    const button = document.getElementById(BUTTON_IDS[action]) as HTMLButtonElement;
    buttons.set(action, button);
    button.addEventListener('click', () => {
      const keepFocus = document.activeElement === button;
      activate(action);
      if (keepFocus) {
        if (!button.hidden && !button.disabled) button.focus({ preventScroll: true });
        else focusDefault();
      }
    }, { signal: events.signal });
    button.addEventListener('focus', () => { focused = action; }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === action) focused = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const available = [...buttons.entries()].filter(([candidate]) => enabled(candidate));
      const index = available.findIndex(([candidate]) => candidate === action);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1
        : (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + available.length) % available.length;
      available[next]?.[1].focus({ preventScroll: true });
    }, { signal: events.signal });
  }

  function pointFromEvent(event: PointerEvent): Point {
    const rect = surface.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * surface.clientWidth / rect.width,
      y: (event.clientY - rect.top) * surface.clientHeight / rect.height,
    };
  }

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }

  window.addEventListener('blur', () => {
    release();
    setHover(undefined);
    focused = undefined;
  }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pressed) {
      event.preventDefault();
      release();
      setHover(undefined);
    }
  }, { signal: events.signal });

  return {
    update(next: EditorViewState) {
      state = next;
      if (hover && !visible(hover)) {
        setHover(undefined);
        surface.style.cursor = 'default';
      }
      if (state.gesture !== null) setHover(undefined);
      if (pressed?.action && !enabled(pressed.action)) release();
      let restoreFocus = false;
      for (const [action, button] of buttons) {
        const hidden = !visible(action);
        const disabled = !enabled(action);
        if ((hidden || disabled) && document.activeElement === button) restoreFocus = true;
        button.hidden = hidden;
        button.disabled = disabled;
      }
      if (focused && !enabled(focused)) focused = undefined;
      buttons.get('select')!.setAttribute('aria-pressed', String(state.tool === 'select'));
      buttons.get('rectangle')!.setAttribute('aria-pressed', String(state.tool === 'rectangle'));
      if (restoreFocus) focusDefault();
    },
    hit(point: Point): boolean { return containsPoint(layoutToolbar(surface.clientWidth, surface.clientHeight, state.hasSelection).panel, point); },
    clearHover() { setHover(undefined); },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      const layout = layoutToolbar(surface.clientWidth, surface.clientHeight, state.hasSelection);
      const point = pointFromEvent(event);
      const hit = pickToolbarButton(layout, point);
      const inside = containsPoint(layout.panel, point);
      // Disabled actions still expose their label; they never acquire a press.
      setHover(inside ? hit?.action : undefined);
      if (inside || pressed) surface.style.cursor = hover && enabled(hover) ? 'pointer' : 'default';

      if (event.type === 'pointerdown') {
        if (!inside) return false;
        if (event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, action: hover && enabled(hover) ? hover : undefined };
          hoverStartedAt = performance.now();
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (event.type === 'pointerup' && pressed) {
        const action = pressed.action;
        release();
        hoverStartedAt = performance.now();
        if (action && action === hover) activate(action);
        return true;
      }
      if ((event.type === 'pointercancel' || event.type === 'lostpointercapture') && pressed) {
        release();
        setHover(undefined);
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      const layout = layoutToolbar(surface.clientWidth, surface.clientHeight, state.hasSelection);
      const rectangles: RectNode[] = [{
        type: 'rect', id: 'ui-toolbar', ...layout.panel,
        fill: { type: 'solid', color: BACKGROUND },
      }];
      const icons = layout.buttons.map((button) => {
        const active = button.action === state.tool;
        const isHover = button.action === hover && enabled(button.action);
        const isPressed = isHover && button.action === pressed?.action;
        const isFocused = button.action === focused && enabled(button.action);
        rectangles.push({
          type: 'rect', id: `ui-${button.action}`, ...button,
          fill: { type: 'solid', color: active ? SELECTED : isPressed ? PRESSED : isHover ? HOVER : BACKGROUND },
          stroke: isFocused ? { width: 2, paint: { type: 'solid', color: WHITE } } : undefined,
        });
        return {
          svg: toolbarIcons[button.action],
          x: button.x + (button.width - layout.iconSize) / 2,
          y: button.y + (button.height - layout.iconSize) / 2,
          width: layout.iconSize, height: layout.iconSize,
          color: enabled(button.action) ? WHITE : DISABLED,
        };
      });
      const labels: TextLabel[] = [];
      const tooltipAction = !pressed && state.gesture === null
        ? focused ?? (hover && performance.now() - hoverStartedAt >= TOOLTIP_DELAY ? hover : undefined)
        : undefined;
      const target = layout.buttons.find((button) => button.action === tooltipAction);
      if (target) {
        const { label, shortcut } = toolbarTooltip(target.action, apple);
        const badge = shortcut ? createKeyboardShortcut(shortcut, measureText) : undefined;
        const tooltip = layoutToolbarTooltipContents(surface.clientWidth, target, measureText(label, TOOLTIP_FONT), badge);
        rectangles.push({
          type: 'rect', id: 'ui-toolbar-tooltip', ...tooltip.panel, cornerRadius: 6,
          fill: { type: 'solid', color: BACKGROUND },
        });
        labels.push({
          text: label, font: TOOLTIP_FONT, x: tooltip.label.x,
          y: tooltip.label.y + tooltip.label.height / 2 + 4, color: WHITE,
        });
        if (badge && tooltip.shortcut) {
          const drawing = badge.render(
            tooltip.shortcut.x, tooltip.shortcut.y,
            'ui-toolbar-shortcut',
          );
          rectangles.push(...drawing.rectangles);
          labels.push(...drawing.labels);
        }
      }
      return { rectangles, labels, icons };
    },
    destroy() { events.abort(); release(); },
  };
}
