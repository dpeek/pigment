import { APP_DOCK_WIDTH, layoutScreenNavigation, SCREENS } from './app-layout';
import type { Screen } from './app-layout';
import type { UiOverlay } from './ui';
import { PANEL_COLOR, UI_TEXT_COLOR } from './ui/panel';
import { iconCatalog } from './icons';

const LABELS: Record<Screen, string> = { editor: 'Editor', icons: 'Icons' };
const SELECTED = { r: 22 / 255, g: 135 / 255, b: 1, a: 1 };
const HOVER = { r: 53 / 255, g: 53 / 255, b: 53 / 255, a: 1 };
const TOOLTIP_DELAY = 400;

/** Visible chrome uses the GPU; real buttons provide focus, semantics, and hit areas. */
export function createScreenNavigation(element: HTMLElement, change: (screen: Screen) => void) {
  const events = new AbortController();
  const geometry = layoutScreenNavigation(element.clientHeight);
  let selected: Screen = 'editor';
  let hovered: Screen | undefined;
  let hoverStartedAt = 0;
  let focused: Screen | undefined;
  const buttons = new Map<Screen, HTMLButtonElement>();
  element.style.width = `${APP_DOCK_WIDTH}px`;
  for (const bounds of geometry.buttons) {
    const { screen } = bounds;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `screen-${screen}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', `${screen === 'icons' ? 'icon-catalog' : 'editor'}-screen`);
    button.setAttribute('aria-label', LABELS[screen]);
    button.style.cssText = `left:${bounds.x}px;top:${bounds.y}px;width:${bounds.width}px;height:${bounds.height}px`;
    const label = document.createElement('span');
    label.className = 'visually-hidden';
    label.textContent = LABELS[screen];
    button.append(label);
    element.append(button);
    buttons.set(screen, button);
    button.addEventListener('click', () => change(screen), { signal: events.signal });
    button.addEventListener('pointerenter', () => { hovered = screen; hoverStartedAt = performance.now(); }, { signal: events.signal });
    button.addEventListener('pointerleave', () => { hovered = undefined; }, { signal: events.signal });
    button.addEventListener('focus', () => { focused = screen; }, { signal: events.signal });
    button.addEventListener('blur', () => { focused = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      // Horizontal arrows have no tab destination and must not nudge the document.
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        return;
      }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? SCREENS.length - 1
        : (SCREENS.indexOf(screen) + (event.key === 'ArrowUp' ? -1 : 1) + SCREENS.length) % SCREENS.length;
      change(SCREENS[index]);
      buttons.get(SCREENS[index])!.focus({ preventScroll: true });
    }, { signal: events.signal });
  }
  // The dock never pans/zooms the editor or the browser.
  element.addEventListener('wheel', (event) => event.preventDefault(), { signal: events.signal, passive: false });
  return {
    setScreen(screen: Screen) {
      selected = screen;
      for (const [id, button] of buttons) {
        button.setAttribute('aria-selected', String(id === screen));
        button.tabIndex = id === screen ? 0 : -1;
      }
    },
    get overlay(): UiOverlay {
      const current = layoutScreenNavigation(element.clientHeight);
      const keyboardFocus = focused && buttons.get(focused)?.matches(':focus-visible') ? focused : undefined;
      const tooltipScreen = keyboardFocus
        ?? (hovered && performance.now() - hoverStartedAt >= TOOLTIP_DELAY ? hovered : undefined);
      const target = current.buttons.find((button) => button.screen === tooltipScreen);
      const overlay: UiOverlay = {
        rectangles: [
          { type: 'rect', id: 'app-navigation', ...current.bounds,
            fill: { type: 'solid', color: PANEL_COLOR } },
          ...current.buttons.map((bounds) => ({
            type: 'rect' as const, id: `app-tab-${bounds.screen}`, ...bounds, cornerRadius: 3,
            fill: { type: 'solid' as const, color: selected === bounds.screen ? SELECTED
              : hovered === bounds.screen ? HOVER : PANEL_COLOR },
            stroke: keyboardFocus === bounds.screen ? { width: 1, paint: { type: 'solid' as const, color: UI_TEXT_COLOR } } : undefined,
          })),
        ],
        icons: current.buttons.map((bounds) => ({ source: iconCatalog[bounds.icon],
          x: bounds.x + (bounds.width - current.iconSize) / 2,
          y: bounds.y + (bounds.height - current.iconSize) / 2,
          width: current.iconSize, height: current.iconSize, color: UI_TEXT_COLOR })),
        labels: [],
      };
      if (target) {
        const tooltip = { x: APP_DOCK_WIDTH + 8, y: target.y + 2, width: 52, height: 28 };
        overlay.rectangles = [...overlay.rectangles, {
          type: 'rect', id: 'app-navigation-tooltip', ...tooltip, cornerRadius: 6,
          fill: { type: 'solid', color: PANEL_COLOR },
        }];
        overlay.labels = [{ text: LABELS[target.screen], font: '12px system-ui, sans-serif',
          x: tooltip.x + tooltip.width / 2, y: tooltip.y + 18, color: UI_TEXT_COLOR, align: 'center' }];
      }
      return overlay;
    },
    destroy() { events.abort(); element.replaceChildren(); },
  };
}
