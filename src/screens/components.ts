import type { Rect } from '../core/geometry.ts';
import type { Scene } from '../scene.ts';
import type { UiOverlay } from '../ui.ts';
import { themeColor } from '../theme.ts';
import { BUTTON_FONT, renderButton } from '../ui/button.ts';
import { metricsRevision } from '../ui/metrics.ts';
import type { ButtonProps, ButtonState } from '../ui/button.ts';
import { BUTTON_STATES, BUTTON_VARIANTS, layoutComponents } from './components-layout.ts';
import type { ButtonExampleState, ButtonVariant } from './components-layout.ts';

const VARIANT_LABELS: Record<ButtonVariant, string> = { icon: 'Icon', text: 'Text', 'icon-text': 'Icon + text' };
const STATE_LABELS: Record<ButtonExampleState, string> = {
  default: 'Default', hover: 'Hover', pressed: 'Pressed', selected: 'Selected', focus: 'Focus', disabled: 'Disabled',
};
const PINNED: Record<ButtonExampleState, ButtonState> = {
  default: {}, hover: { hovered: true }, pressed: { hovered: true, pressed: true },
  selected: { selected: true }, focus: { focused: true }, disabled: { disabled: true },
};

/** An explorer of the same button rendering used by the app's controls. */
export function createComponentsScreen(surface: HTMLElement) {
  const events = new AbortController();
  const scene: Scene = { background: { type: 'solid', color: themeColor('canvas-background') }, children: [] };
  const context = new OffscreenCanvas(1, 1).getContext('2d');
  if (!context) throw new Error('Canvas2D is unavailable for measuring component labels.');
  context.font = BUTTON_FONT;
  const textWidths = { text: context.measureText('Button').width, 'icon-text': context.measureText('Duplicate').width };
  let active = false;
  let offset = 0;
  let hovered: ButtonVariant | undefined;
  let focused: ButtonVariant | undefined;
  let pressed: { variant: ButtonVariant; pointerId?: number; key?: string; inside: boolean } | undefined;
  const selected = new Set<ButtonVariant>();
  const buttons = new Map<ButtonVariant, HTMLButtonElement>();
  const hitAreas = document.createElement('div');
  hitAreas.setAttribute('role', 'group');
  hitAreas.setAttribute('aria-label', 'Interactive buttons');
  hitAreas.style.cssText = 'position:absolute;overflow:clip;clip-path:inset(0);pointer-events:none';
  const descriptions = document.createElement('div');
  descriptions.className = 'visually-hidden';
  descriptions.setAttribute('role', 'group');
  descriptions.setAttribute('aria-label', 'Button states');
  for (const variant of BUTTON_VARIANTS) {
    for (const state of BUTTON_STATES) {
      const description = document.createElement('p');
      description.textContent = `${VARIANT_LABELS[variant]} button: ${STATE_LABELS[state]}`;
      descriptions.append(description);
    }
  }
  surface.append(hitAreas, descriptions);

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous?.pointerId !== undefined) {
      const button = buttons.get(previous.variant)!;
      if (button.hasPointerCapture(previous.pointerId)) button.releasePointerCapture(previous.pointerId);
    }
  }
  function clearInteraction(): void { release(); hovered = undefined; focused = undefined; }
  function activate(variant: ButtonVariant): void {
    if (!active || buttons.get(variant)!.disabled) return;
    if (selected.has(variant)) selected.delete(variant); else selected.add(variant);
    buttons.get(variant)!.setAttribute('aria-pressed', String(selected.has(variant)));
  }
  function inside(event: PointerEvent, variant: ButtonVariant): boolean {
    const bounds = buttons.get(variant)!.getBoundingClientRect();
    return event.clientX >= bounds.left && event.clientX < bounds.right
      && event.clientY >= bounds.top && event.clientY < bounds.bottom;
  }
  for (const variant of BUTTON_VARIANTS) {
    const button = document.createElement('button');
    button.id = `component-button-${variant}`;
    button.type = 'button';
    button.disabled = true;
    button.setAttribute('aria-label', `${VARIANT_LABELS[variant]} button`);
    button.setAttribute('aria-pressed', 'false');
    button.style.cssText = 'position:absolute;border:0;padding:0;margin:0;background:transparent;color:transparent;outline:none;pointer-events:auto;cursor:pointer;touch-action:none';
    const label = document.createElement('span');
    label.className = 'visually-hidden';
    label.textContent = VARIANT_LABELS[variant];
    button.append(label);
    hitAreas.append(button);
    buttons.set(variant, button);
    // Pointer and keyboard sessions activate explicitly. Detail-zero clicks keep
    // assistive technology activation working without duplicating pointer clicks.
    button.addEventListener('click', (event) => { if (event.detail === 0) activate(variant); }, { signal: events.signal });
    button.addEventListener('pointerenter', () => { if (active && !button.disabled) hovered = variant; }, { signal: events.signal });
    button.addEventListener('pointerleave', () => { if (hovered === variant) hovered = undefined; }, { signal: events.signal });
    button.addEventListener('pointerdown', (event) => {
      if (!active || button.disabled || pressed || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      button.focus({ preventScroll: true });
      hovered = variant;
      pressed = { variant, pointerId: event.pointerId, inside: true };
      button.setPointerCapture(event.pointerId);
    }, { signal: events.signal });
    button.addEventListener('pointermove', (event) => {
      if (pressed?.variant !== variant || pressed.pointerId !== event.pointerId) return;
      pressed.inside = inside(event, variant);
      hovered = pressed.inside ? variant : undefined;
    }, { signal: events.signal });
    button.addEventListener('pointerup', (event) => {
      if (pressed?.variant !== variant || pressed.pointerId !== event.pointerId) return;
      const activateOnRelease = inside(event, variant);
      release();
      if (activateOnRelease) activate(variant);
    }, { signal: events.signal });
    for (const type of ['pointercancel', 'lostpointercapture'] as const) {
      button.addEventListener(type, (event) => {
        if (pressed?.variant === variant && pressed.pointerId === event.pointerId) { release(); hovered = undefined; }
      }, { signal: events.signal });
    }
    button.addEventListener('focus', () => {
      if (!active || button.disabled) return;
      focused = variant;
      const current = currentLayout();
      const bounds = current.interactive.find((example) => example.variant === variant)!.bounds;
      if (bounds.y < 0) offset += bounds.y;
      else if (bounds.y + bounds.height > current.scroll.viewport.height) offset += bounds.y + bounds.height - current.scroll.viewport.height;
      currentLayout();
    }, { signal: events.signal });
    button.addEventListener('blur', () => {
      if (focused === variant) focused = undefined;
      if (pressed?.variant === variant) release();
    }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (!active || button.disabled || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        if (!pressed && !event.repeat) pressed = { variant, key: event.key, inside: true };
      }
    }, { signal: events.signal });
    button.addEventListener('keyup', (event) => {
      // Also suppress the native Space click after Escape or blur canceled our
      // press; otherwise a canceled session could activate on the later keyup.
      if (event.key === ' ' || event.key === 'Enter') event.preventDefault();
      if (pressed?.variant !== variant || pressed.key !== event.key) return;
      release(); activate(variant);
    }, { signal: events.signal });
  }

  let layoutKey = '';
  function currentLayout() {
    const result = layoutComponents(surface.clientWidth, surface.clientHeight, offset, textWidths);
    offset = result.scroll.offset;
    surface.dataset.scrollOffset = String(offset);
    surface.dataset.columns = String(result.columns);
    const key = `${surface.clientWidth},${surface.clientHeight},${offset},${metricsRevision()}`;
    const viewport = result.scroll.viewport;
    for (const example of result.interactive) {
      const button = buttons.get(example.variant)!;
      button.disabled = !active || viewport.height === 0 || example.button.width === 0;
      if (button.disabled) {
        if (pressed?.variant === example.variant) release();
        if (hovered === example.variant) hovered = undefined;
        if (focused === example.variant) { focused = undefined; button.blur(); }
      }
    }
    if (key !== layoutKey) {
      layoutKey = key;
      hitAreas.style.left = `${viewport.x}px`;
      hitAreas.style.top = `${viewport.y}px`;
      hitAreas.style.width = `${viewport.width}px`;
      hitAreas.style.height = `${viewport.height}px`;
      for (const example of result.interactive) {
        const button = buttons.get(example.variant)!;
        button.style.left = `${example.button.x - viewport.x}px`;
        button.style.top = `${example.button.y - viewport.y}px`;
        button.style.width = `${example.button.width}px`;
        button.style.height = `${example.button.height}px`;
      }
    }
    return result;
  }
  surface.addEventListener('pointerdown', (event) => {
    if (active && event.button === 0 && !(event.target instanceof Element && event.target.closest('button'))) surface.focus({ preventScroll: true });
  }, { signal: events.signal });
  surface.addEventListener('wheel', (event) => {
    if (!active) return;
    const current = currentLayout();
    const bounds = surface.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * surface.clientWidth / bounds.width;
    const y = (event.clientY - bounds.top) * surface.clientHeight / bounds.height;
    const viewport = current.scroll.viewport;
    if (!(x >= viewport.x && x < viewport.x + viewport.width
      && y >= viewport.y && y < viewport.y + viewport.height)) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey || pressed) return;
    offset += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? current.scroll.viewport.height : 1);
    currentLayout();
  }, { signal: events.signal, passive: false });
  surface.addEventListener('keydown', (event) => {
    if (!active || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); release(); hovered = undefined; return; }
    if (pressed) return;
    const current = currentLayout();
    if (focused && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const index = BUTTON_VARIANTS.indexOf(focused);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? BUTTON_VARIANTS.length - 1
        : Math.max(0, Math.min(BUTTON_VARIANTS.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)));
      buttons.get(BUTTON_VARIANTS[next])!.focus({ preventScroll: true });
      return;
    }
    const page = Math.max(1, current.scroll.viewport.height - 40);
    if (event.key === 'Home') offset = 0;
    else if (event.key === 'End') offset = current.scroll.maximum;
    else if (event.key === 'PageDown' || event.key === ' ' && !event.shiftKey) offset += page;
    else if (event.key === 'PageUp' || event.key === ' ' && event.shiftKey) offset -= page;
    else if (event.key === 'ArrowDown') offset += 40;
    else if (event.key === 'ArrowUp') offset -= 40;
    else return;
    event.preventDefault(); currentLayout();
  }, { signal: events.signal });
  window.addEventListener('blur', clearInteraction, { signal: events.signal });

  function props(id: string, variant: ButtonVariant, bounds: Rect): ButtonProps {
    return { id, bounds,
      ...(variant === 'icon' ? { icon: 'select' } : variant === 'text' ? { text: 'Button', textWidth: textWidths.text }
        : { icon: 'duplicate', text: 'Duplicate', textWidth: textWidths['icon-text'] }) };
  }
  return {
    scene,
    get overlay(): UiOverlay {
      const current = currentLayout();
      const rectangles: UiOverlay['rectangles'][number][] = [];
      const labels: UiOverlay['labels'][number][] = [];
      const icons: UiOverlay['icons'][number][] = [];
      const text = (value: string, bounds: Rect, muted = false, center = false, size = 12) => labels.push({
        text: value, font: `${size}px system-ui, sans-serif`, x: bounds.x + (center ? bounds.width / 2 : 0),
        y: bounds.y + bounds.height / 2 + size / 3, color: themeColor(muted ? 'text-muted' : 'text'), align: center ? 'center' : 'left',
      });
      const draw = (drawing: UiOverlay) => { rectangles.push(...drawing.rectangles); labels.push(...drawing.labels); icons.push(...drawing.icons); };
      const card = (id: string, bounds: Rect) => rectangles.push({ type: 'rect', id, ...bounds, cornerRadius: 10,
        fill: { type: 'solid', color: themeColor('surface') } });
      text('Button', current.heading, false, false, 20);
      text('Interactive', current.interactiveHeading, true);
      text('States', current.statesHeading, true);
      for (const example of current.interactive) {
        const variant = example.variant;
        card(`component-live-${variant}`, example.bounds);
        text(VARIANT_LABELS[variant], example.label);
        draw(renderButton(props(`component-live-button-${variant}`, variant, example.button), {
          hovered: hovered === variant, pressed: pressed?.variant === variant && pressed.inside,
          focused: focused === variant && buttons.get(variant)!.matches(':focus-visible'), selected: selected.has(variant),
        }));
        text(selected.has(variant) ? 'Selected' : 'Default', example.status!, true, true, 11);
      }
      for (const group of current.cards) {
        card(`component-states-${group.variant}`, group.bounds);
        text(VARIANT_LABELS[group.variant], group.heading);
        for (const example of group.examples) {
          draw(renderButton(props(`component-${example.variant}-${example.state}`, example.variant, example.button), PINNED[example.state!]));
          text(STATE_LABELS[example.state!], example.label, true, true, 11);
        }
      }
      const thumb = current.scroll.thumb;
      return { rectangles, labels, icons, clip: current.scroll.viewport,
        layers: thumb ? [{ rectangles: [{ type: 'rect', id: 'components-scrollbar', ...thumb, cornerRadius: 2,
          fill: { type: 'solid', color: themeColor('border') } }], labels: [], icons: [] }] : [],
      };
    },
    setActive(next: boolean): void {
      active = next;
      if (!active) clearInteraction();
      currentLayout();
    },
    destroy(): void { release(); events.abort(); hitAreas.remove(); descriptions.remove(); },
  };
}
