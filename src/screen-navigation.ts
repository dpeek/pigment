import { layoutScreenNavigation, SCREENS } from './app-layout';
import type { DockItem, Screen } from './app-layout';
import type { Motion } from './core/motion';
import type { UiOverlay } from './ui';
import { PANEL_COLOR } from './ui/panel';
import { renderButton } from './ui/button';
import { createInteractionFills } from './ui/interaction-fill.ts';
import { metricsRevision } from './ui/metrics';
import { typographyRevision } from './ui/typography';

const LABELS: Record<DockItem, string> = { editor: 'Editor', icons: 'Icons', components: 'Components' };

/** Screen tabs share GPU visuals and native hit areas. */
export function createScreenNavigation(element: HTMLElement, change: (screen: Screen) => void, motion?: Motion) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  let selected: Screen = 'editor';
  let hovered: DockItem | undefined;
  let focused: DockItem | undefined;
  let pointerPress: { action: DockItem; id: number } | undefined;
  let keyPress: { action: DockItem; key: string } | undefined;
  const buttons = new Map<DockItem, HTMLButtonElement>();
  const tabs = document.createElement('div');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Screens');
  tabs.setAttribute('aria-orientation', 'vertical');
  element.append(tabs);
  for (const action of SCREENS) {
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
      if (event.isPrimary && event.button === 0) {
        keyPress = undefined;
        pointerPress = { action, id: event.pointerId };
      }
    }, { signal: events.signal });
    button.addEventListener('focus', () => { focused = action; }, { signal: events.signal });
    button.addEventListener('blur', () => {
      focused = undefined;
      keyPress = undefined;
      if (pointerPress?.action === action) pointerPress = undefined;
    }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) keyPress = { action, key: event.key };
      if (event.key === 'Escape') { pointerPress = undefined; keyPress = undefined; }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); return; }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? SCREENS.length - 1
        : (SCREENS.indexOf(action) + (event.key === 'ArrowUp' ? -1 : 1) + SCREENS.length) % SCREENS.length;
      change(SCREENS[index]);
      buttons.get(SCREENS[index])!.focus({ preventScroll: true });
    }, { signal: events.signal });
  }
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, (event) => {
      if (pointerPress?.id === event.pointerId) pointerPress = undefined;
    }, { capture: true, signal: events.signal });
  }
  window.addEventListener('keyup', (event) => {
    if (event.key === keyPress?.key) keyPress = undefined;
  }, { capture: true, signal: events.signal });
  window.addEventListener('blur', () => { hovered = focused = pointerPress = keyPress = undefined; }, { signal: events.signal });
  element.addEventListener('wheel', (event) => event.preventDefault(), { signal: events.signal, passive: false });
  let layoutKey = '';
  function currentLayout() {
    const current = layoutScreenNavigation(element.clientHeight);
    const key = `${element.clientHeight},${metricsRevision()},${typographyRevision()}`;
    if (key !== layoutKey) {
      layoutKey = key;
      element.style.width = `${current.bounds.width}px`;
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
        id: `app-tab-${bounds.action}`, bounds, icon: bounds.icon, motion: fills,
      }, {
        selected: selected === bounds.action,
        hovered: hovered === bounds.action,
        pressed: (pointerPress?.action === bounds.action && hovered === bounds.action) || keyPress?.action === bounds.action,
        focused: keyboardFocus === bounds.action,
      }));
      return {
        rectangles: [
          { type: 'rect', id: 'app-navigation', ...current.bounds, fill: { type: 'solid', color: PANEL_COLOR } },
          ...drawings.flatMap((drawing) => drawing.rectangles),
        ],
        icons: drawings.flatMap((drawing) => drawing.icons), labels: [],
        tooltipTargets: pointerPress || keyPress ? [] : current.buttons.map((button) => ({
          id: buttons.get(button.action)!.id, label: LABELS[button.action], side: 'right',
          anchor: { x: current.bounds.x, width: current.bounds.width, y: button.y, height: button.height },
          hovered: hovered === button.action, focused: keyboardFocus === button.action,
        })),
      };
    },
    destroy() { events.abort(); fills.clear(); element.replaceChildren(); },
  };
}
