import { APP_DOCK_WIDTH, layoutScreenNavigation, SCREENS } from './app-layout';
import type { DockItem, Screen } from './app-layout';
import type { UiOverlay } from './ui';
import { PANEL_COLOR, UI_TEXT_COLOR } from './ui/panel';
import { renderButton } from './ui/button';
import { metricsRevision } from './ui/metrics';

const LABELS: Record<DockItem, string> = { editor: 'Editor', icons: 'Icons', components: 'Components' };
const TOOLTIP_DELAY = 400;

/** Screen tabs share GPU visuals and native hit areas. */
export function createScreenNavigation(element: HTMLElement, change: (screen: Screen) => void) {
  const events = new AbortController();
  let selected: Screen = 'editor';
  let hovered: DockItem | undefined;
  let hoverStartedAt = 0;
  let focused: DockItem | undefined;
  let pressed: DockItem | undefined;
  let textContext: OffscreenCanvasRenderingContext2D | null | undefined;
  const buttons = new Map<DockItem, HTMLButtonElement>();
  const tabs = document.createElement('div');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Screens');
  tabs.setAttribute('aria-orientation', 'vertical');
  element.append(tabs);
  element.style.width = `${APP_DOCK_WIDTH}px`;
  for (const { action } of layoutScreenNavigation(element.clientHeight).buttons) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `screen-${action}`;
    button.setAttribute('aria-label', LABELS[action]);
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', `${action === 'icons' ? 'icon-catalog' : action}-screen`);
    tabs.append(button);
    const label = document.createElement('span');
    label.className = 'visually-hidden';
    label.textContent = LABELS[action];
    button.append(label);
    buttons.set(action, button);
    button.addEventListener('click', () => change(action), { signal: events.signal });
    button.addEventListener('pointerenter', () => { hovered = action; hoverStartedAt = performance.now(); }, { signal: events.signal });
    button.addEventListener('pointerleave', () => { hovered = undefined; }, { signal: events.signal });
    button.addEventListener('pointerdown', (event) => {
      if (event.isPrimary && event.button === 0) pressed = action;
    }, { signal: events.signal });
    button.addEventListener('focus', () => { focused = action; }, { signal: events.signal });
    button.addEventListener('blur', () => { focused = undefined; pressed = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === ' ' || event.key === 'Enter') pressed = action;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); return; }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? SCREENS.length - 1
        : (SCREENS.indexOf(action) + (event.key === 'ArrowUp' ? -1 : 1) + SCREENS.length) % SCREENS.length;
      change(SCREENS[index]);
      buttons.get(SCREENS[index])!.focus({ preventScroll: true });
    }, { signal: events.signal });
  }
  for (const type of ['pointerup', 'pointercancel', 'keyup'] as const) {
    window.addEventListener(type, () => { pressed = undefined; }, { signal: events.signal });
  }
  window.addEventListener('blur', () => { hovered = focused = pressed = undefined; }, { signal: events.signal });
  element.addEventListener('wheel', (event) => event.preventDefault(), { signal: events.signal, passive: false });
  let layoutKey = '';
  function currentLayout() {
    const current = layoutScreenNavigation(element.clientHeight);
    const key = `${element.clientHeight},${metricsRevision()}`;
    if (key !== layoutKey) {
      layoutKey = key;
      for (const bounds of current.buttons) {
        buttons.get(bounds.action)!.style.cssText = `left:${bounds.x}px;top:${bounds.y}px;width:${bounds.width}px;height:${bounds.height}px`;
      }
    }
    return current;
  }
  currentLayout();
  return {
    setScreen(screen: Screen) {
      selected = screen;
      for (const [id, button] of buttons) {
        button.setAttribute('aria-selected', String(id === screen));
        button.tabIndex = id === screen ? 0 : -1;
      }
    },
    get overlay(): UiOverlay {
      const current = currentLayout();
      const keyboardFocus = focused && buttons.get(focused)?.matches(':focus-visible') ? focused : undefined;
      const tooltipAction = keyboardFocus
        ?? (hovered && performance.now() - hoverStartedAt >= TOOLTIP_DELAY ? hovered : undefined);
      const target = current.buttons.find((button) => button.action === tooltipAction);
      const drawings = current.buttons.map((bounds) => renderButton({
        id: `app-tab-${bounds.action}`, bounds, icon: bounds.icon, iconSize: current.iconSize,
      }, {
        selected: selected === bounds.action,
        hovered: hovered === bounds.action,
        pressed: pressed === bounds.action && (hovered === bounds.action || keyboardFocus === bounds.action),
        focused: keyboardFocus === bounds.action,
      }));
      const overlay: UiOverlay = {
        rectangles: [
          { type: 'rect', id: 'app-navigation', ...current.bounds, fill: { type: 'solid', color: PANEL_COLOR } },
          ...drawings.flatMap((drawing) => drawing.rectangles),
        ],
        icons: drawings.flatMap((drawing) => drawing.icons), labels: [],
      };
      if (target && !pressed) {
        if (textContext === undefined) textContext = new OffscreenCanvas(1, 1).getContext('2d');
        if (!textContext) throw new Error('Canvas2D is unavailable for measuring navigation labels.');
        textContext.font = '12px system-ui, sans-serif';
        const tooltip = { x: APP_DOCK_WIDTH + 8, y: target.y + 2,
          width: Math.ceil(textContext.measureText(LABELS[target.action]).width) + 16, height: 28 };
        overlay.rectangles = [...overlay.rectangles, {
          type: 'rect', id: 'app-navigation-tooltip', ...tooltip, cornerRadius: 6,
          fill: { type: 'solid', color: PANEL_COLOR },
        }];
        overlay.labels = [{ text: LABELS[target.action], font: '12px system-ui, sans-serif',
          x: tooltip.x + tooltip.width / 2, y: tooltip.y + 18, color: UI_TEXT_COLOR, align: 'center' }];
      }
      return overlay;
    },
    destroy() { events.abort(); element.replaceChildren(); },
  };
}
