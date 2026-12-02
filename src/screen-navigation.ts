import { APP_DOCK_WIDTH, layoutScreenNavigation, SCREENS } from './app-layout';
import type { DockItem, Screen } from './app-layout';
import type { UiOverlay } from './ui';
import { PANEL_COLOR } from './ui/panel';
import { renderButton } from './ui/button';
import { metricsRevision } from './ui/metrics';

const LABELS: Record<DockItem, string> = { editor: 'Editor', icons: 'Icons', components: 'Components' };

/** Screen tabs share GPU visuals and native hit areas. */
export function createScreenNavigation(element: HTMLElement, change: (screen: Screen) => void) {
  const events = new AbortController();
  let selected: Screen = 'editor';
  let hovered: DockItem | undefined;
  let focused: DockItem | undefined;
  let pressed: DockItem | undefined;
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
    button.addEventListener('pointerenter', () => { hovered = action; }, { signal: events.signal });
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
      const drawings = current.buttons.map((bounds) => renderButton({
        id: `app-tab-${bounds.action}`, bounds, icon: bounds.icon, iconSize: current.iconSize,
      }, {
        selected: selected === bounds.action,
        hovered: hovered === bounds.action,
        pressed: pressed === bounds.action && (hovered === bounds.action || keyboardFocus === bounds.action),
        focused: keyboardFocus === bounds.action,
      }));
      return {
        rectangles: [
          { type: 'rect', id: 'app-navigation', ...current.bounds, fill: { type: 'solid', color: PANEL_COLOR } },
          ...drawings.flatMap((drawing) => drawing.rectangles),
        ],
        icons: drawings.flatMap((drawing) => drawing.icons), labels: [],
        tooltipTargets: pressed ? [] : current.buttons.map((button) => ({
          id: buttons.get(button.action)!.id, label: LABELS[button.action], side: 'right',
          anchor: { x: current.bounds.x, width: current.bounds.width, y: button.y, height: button.height },
          hovered: hovered === button.action, focused: keyboardFocus === button.action,
        })),
      };
    },
    destroy() { events.abort(); element.replaceChildren(); },
  };
}
