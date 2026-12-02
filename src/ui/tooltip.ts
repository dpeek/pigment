import type { Rect } from '../core/geometry.ts';
import { box, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { appContentBounds } from '../app-layout.ts';
import type { UiOverlay } from '../ui.ts';
import { createKeyboardShortcut } from './keyboard-shortcut.ts';
import { fitLabel, measureText } from './text.ts';
import { measureFontBox } from '../text-metrics.ts';
import { surfaceRect, UI_MUTED_COLOR, UI_TEXT_COLOR } from './panel.ts';

type Side = 'top' | 'bottom' | 'left' | 'right';
type Size = { width: number; height: number };

export type TooltipTarget = {
  id: string;
  anchor: Rect;
  label: string;
  shortcut?: string;
  hint?: string;
  side?: Side;
  hovered: boolean;
  focused: boolean;
};

const OPEN_DELAY = 400;
const CLOSE_DELAY = 150;
const FONT = '12px system-ui, sans-serif';
const HINT_LINE_HEIGHT = 16;
const GAP = 8;
const EDGE_MARGIN = 8;
const TEXT_PADDING = 8;
const SIDES: Record<Side, Side[]> = {
  top: ['top', 'bottom', 'right', 'left'], bottom: ['bottom', 'top', 'right', 'left'],
  right: ['right', 'left', 'bottom', 'top'], left: ['left', 'right', 'bottom', 'top'],
};

/** Keep the surface inside the viewport, preferring a side that clears its anchor. */
export function placeTooltip(viewport: Rect, anchor: Rect, size: Size, preferred: Side = 'top'): Rect {
  const insetX = Math.min(EDGE_MARGIN, viewport.width / 2), insetY = Math.min(EDGE_MARGIN, viewport.height / 2);
  const left = viewport.x + insetX, top = viewport.y + insetY;
  const right = viewport.x + viewport.width - insetX, bottom = viewport.y + viewport.height - insetY;
  const width = Math.min(Math.ceil(size.width), right - left), height = Math.min(Math.ceil(size.height), bottom - top);
  const centerX = anchor.x + (anchor.width - width) / 2, centerY = anchor.y + (anchor.height - height) / 2;
  const clampX = (x: number) => Math.max(left, Math.min(x, right - width));
  const clampY = (y: number) => Math.max(top, Math.min(y, bottom - height));
  const origins = {
    top: { x: clampX(centerX), y: anchor.y - GAP - height },
    bottom: { x: clampX(centerX), y: anchor.y + anchor.height + GAP },
    right: { x: anchor.x + anchor.width + GAP, y: clampY(centerY) },
    left: { x: anchor.x - GAP - width, y: clampY(centerY) },
  };
  let best = origins[preferred], leastOverflow = Infinity;
  for (const side of SIDES[preferred]) {
    const point = origins[side];
    const overflow = Math.abs(point.x - clampX(point.x)) + Math.abs(point.y - clampY(point.y));
    if (overflow < leastOverflow) { best = point; leastOverflow = overflow; }
    if (overflow === 0) break;
  }
  return { x: clampX(best.x), y: clampY(best.y), width, height };
}

/** An open tooltip follows the next hovered control, including across short gaps. */
export function createTooltipController(events: Window, signal: AbortSignal) {
  let input: 'pointer' | 'keyboard' | undefined = 'keyboard';
  let pressed = false;
  let pending: string | undefined, visible: string | undefined, dismissed: string | undefined;
  let showAt = 0, hideAt: number | undefined;
  function reset(): void {
    pending = visible = dismissed = undefined;
    hideAt = undefined;
  }
  const capture = { capture: true, signal };
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel'] as const) {
    events.addEventListener(type, (event) => {
      if (!event.isPrimary) return;
      input = event.pointerType === 'touch' || type === 'pointercancel' ? undefined : 'pointer';
      pressed = input === 'pointer' && event.buttons !== 0;
      if (pressed || !input) reset();
    }, capture);
  }
  events.addEventListener('wheel', () => { input = 'pointer'; }, { ...capture, passive: true });
  events.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const id = visible ?? pending ?? dismissed;
      reset();
      dismissed = id;
    } else input = 'keyboard';
  }, capture);
  events.addEventListener('focusin', (event) => {
    if (event.target instanceof Element && event.target.matches(':focus-visible')) input = 'keyboard';
  }, capture);
  events.addEventListener('blur', () => { reset(); pressed = false; input = undefined; }, { signal });

  function resolve(targets: readonly TooltipTarget[], now = performance.now()): TooltipTarget | undefined {
    if (pressed || !input) return;
    if (hideAt !== undefined && now >= hideAt) reset();
    // Targets arrive in paint order. The topmost eligible control owns the tooltip.
    let target: TooltipTarget | undefined;
    for (const item of targets) if (input === 'keyboard' ? item.focused : item.hovered) target = item;
    if (dismissed && target?.id === dismissed) return;
    dismissed = undefined;
    if (!target) {
      pending = undefined;
      const current = targets.find((item) => item.id === visible);
      if (input === 'pointer' && current) {
        hideAt ??= now + CLOSE_DELAY;
        return current;
      }
      reset();
      return;
    }
    hideAt = undefined;
    if (input === 'pointer' && !visible) {
      if (pending !== target.id) { pending = target.id; showAt = now + OPEN_DELAY; }
      if (now < showAt) return;
    }
    pending = undefined;
    visible = target.id;
    return target;
  }
  return { resolve, reset };
}

/** One measured row for the label and shortcut, with an optional second line of help. */
export function renderTooltip(target: TooltipTarget, viewportWidth: number, viewportHeight: number,
  measure = measureText, capHeight = measureFontBox(FONT).capHeight): UiOverlay {
  const content = appContentBounds(viewportWidth, viewportHeight);
  // Dock buttons can use the space above or below the dock itself on a narrow canvas.
  const viewport = target.anchor.x < content.x ? { ...content, x: 0, width: content.x + content.width } : content;
  const innerWidth = viewport.width - 2 * (EDGE_MARGIN + TEXT_PADDING);
  const textWidth = Math.max(measure(target.label, FONT), target.hint ? measure(target.hint, FONT) : 0);
  let badge = target.shortcut ? createKeyboardShortcut(target.shortcut, measure) : undefined;
  if (badge && badge.width + GAP + Math.min(textWidth, measure('…', FONT)) > innerWidth) badge = undefined;
  const lineSpacing = target.hint ? HINT_LINE_HEIGHT : 0;
  const tree = row([
    box('text', { width: 'fill', intrinsic: { width: textWidth, height: capHeight + lineSpacing } }),
    ...(badge ? [box('shortcut', { width: badge.width, height: badge.height })] : []),
  ], { gap: GAP, align: 'center', padding: { left: TEXT_PADDING, right: TEXT_PADDING, top: 6, bottom: 6 } });
  const panel = placeTooltip(viewport, target.anchor, measureLayout(tree), target.side);
  const resolved = layout(tree, panel);
  const text = findLayout(resolved, 'text').bounds;
  const centerY = text.y + text.height / 2;
  const shortcut = badge && findLayout(resolved, 'shortcut').bounds;
  const keycap = badge && shortcut && badge.render(shortcut.x, shortcut.y, 'ui-tooltip-shortcut');
  return {
    rectangles: [surfaceRect('ui-tooltip', panel, 6, 'tooltip')], labels: [], icons: [],
    layers: [{
      rectangles: keycap?.rectangles ?? [], icons: [], clip: panel, labels: [
        { text: fitLabel(target.label, text.width, FONT, measure), font: FONT, x: text.x, y: centerY - lineSpacing / 2, color: UI_TEXT_COLOR },
        ...(target.hint ? [{ text: fitLabel(target.hint, text.width, FONT, measure), font: FONT, x: text.x, y: centerY + lineSpacing / 2, color: UI_MUTED_COLOR }] : []),
        ...(keycap?.labels ?? []),
      ],
    }],
  };
}
