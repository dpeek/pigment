import { colorToHex, hsvToRgb, rgbToHsv } from '../core/color';
import type { Color, Hsv } from '../core/color';
import type { Point, Rect } from '../core/geometry';
import type { Paint } from '../core/paint';
import type { RectNode } from '../scene';
import type { TextLabel, UiOverlay } from '../ui';
import { colorPickerPosition, layoutColorPicker, pickColorPickerPart } from './color-picker-layout';
import type { ColorPickerPart } from './color-picker-layout';
import { containsFieldPoint } from './numeric-field-layout';
import { renderPanel } from './panel';
import { colorTokenIds, isColorTokenId, themeColor } from '../theme';
import type { ColorTokenId } from '../theme';

type Slider = 'h' | 's' | 'v' | 'a';
type Press = { pointerId: number; part: ColorPickerPart };
type Choice = 'solid' | 'linear' | 'start' | 'end';
export type PaintPickerChange =
  | { kind: 'paintMode'; mode: Paint['type'] }
  | { kind: 'color'; stop: 0 | 1; color: Color };
export type PaintPickerOptions = {
  change(change: PaintPickerChange): Paint;
  close(commit: boolean): void;
  idPrefix?: string;
  solidOnly?: boolean;
};
const WHITE: Color = { r: 1, g: 1, b: 1, a: 1 };
const BLACK: Color = { r: 0, g: 0, b: 0, a: 1 };
const SLIDERS: Record<Slider, { label: string; maximum: number }> = {
  h: { label: 'Hue', maximum: 360 }, s: { label: 'Saturation', maximum: 100 },
  v: { label: 'Brightness', maximum: 100 }, a: { label: 'Color opacity', maximum: 100 },
};

/** Shared GPU paint editor; the owner stores inactive modes and the edit transaction. */
export function createPaintPicker(surface: HTMLElement | SVGSVGElement, options: PaintPickerOptions) {
  const events = new AbortController();
  const prefix = options.idPrefix ?? 'editor-color-picker';
  const choicePrefix = options.idPrefix ?? 'editor-paint-picker';
  const semantic = document.createElement('div');
  semantic.id = prefix;
  semantic.dataset.colorPicker = 'true';
  semantic.className = 'visually-hidden';
  semantic.setAttribute('role', 'dialog');
  semantic.setAttribute('aria-label', 'Paint editor');
  semantic.hidden = true;
  document.body.append(semantic);
  const sliders = new Map<Slider, HTMLInputElement>();
  const choices = new Map<Choice, HTMLButtonElement>();
  const swatches = new Map<ColorTokenId, HTMLButtonElement>();
  const doneButton = document.createElement('button');
  doneButton.type = 'button';
  doneButton.textContent = 'Done';
  doneButton.id = `${prefix}-done`;
  let opened = false;
  let anchor: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let title = 'Paint';
  let paint: Paint = { type: 'solid', color: WHITE };
  let activeStop: 0 | 1 = 0;
  let hsv: Hsv = { h: 0, s: 1, v: 1 };
  let alpha = 1;
  let pressed: Press | undefined;
  let hovered: ColorPickerPart | undefined;
  let focused: Slider | ColorPickerPart | undefined;

  function layout() { return layoutColorPicker(surface.clientWidth, surface.clientHeight, anchor, paint.type, { solidOnly: options.solidOnly }); }
  function currentColor(): Color { return hsvToRgb(hsv, alpha); }
  function swatchToken(part: string | undefined): ColorTokenId | undefined {
    const token = part?.startsWith('swatch:') ? part.slice(7) : undefined;
    return token && isColorTokenId(token) ? token : undefined;
  }

  function selectedColor(): Color { return paint.type === 'solid' ? paint.color : paint.colors[activeStop]; }

  function loadColor(): void {
    const color = selectedColor();
    hsv = rgbToHsv(color);
    alpha = color.a;
    updateSliders();
  }

  function updateChoices(): void {
    for (const [key, button] of choices) {
      const isStop = key === 'start' || key === 'end';
      const visible = !isStop || paint.type === 'linear-gradient';
      button.hidden = !visible;
      button.disabled = !opened || !visible;
      const active = key === 'solid' ? paint.type === 'solid' : key === 'linear' ? paint.type === 'linear-gradient'
        : paint.type === 'linear-gradient' && activeStop === (key === 'start' ? 0 : 1);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  function updateSliders(): void {
    for (const [key, input] of sliders) {
      const value = key === 'a' ? alpha * 100 : key === 'h' ? hsv.h : hsv[key] * 100;
      input.value = String(value);
      input.setAttribute('aria-valuetext', `${Math.round(value)}${key === 'h' ? ' degrees' : ' percent'}`);
    }
  }

  function preview(): void {
    updateSliders();
    const next = options.change({ kind: 'color', stop: paint.type === 'solid' ? 0 : activeStop, color: currentColor() });
    if (!opened) return;
    // Keep the HSV draft while dragging, including hue at zero saturation/brightness.
    paint = next;
    updateChoices();
  }

  function activateChoice(choice: Choice): void {
    if (!opened || options.solidOnly) return;
    if (choice === 'start' || choice === 'end') {
      if (paint.type !== 'linear-gradient') return;
      activeStop = choice === 'start' ? 0 : 1;
    } else {
      const mode = choice === 'solid' ? 'solid' : 'linear-gradient';
      if (paint.type === mode) return;
      const next = options.change({ kind: 'paintMode', mode });
      if (!opened) return;
      paint = next;
      activeStop = 0;
    }
    loadColor();
    updateChoices();
  }

  function activateSwatch(token: ColorTokenId): void {
    if (!opened) return;
    const next = options.change({ kind: 'color', stop: paint.type === 'solid' ? 0 : activeStop, color: { ...themeColor(token) } });
    if (!opened) return;
    paint = next;
    loadColor();
    updateChoices();
  }

  function release(): Press | undefined {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
    return previous;
  }

  function close(): void {
    opened = false;
    hovered = focused = undefined;
    release();
    if (semantic.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    semantic.hidden = true;
    for (const input of sliders.values()) input.disabled = true;
    for (const button of choices.values()) button.disabled = true;
    for (const button of swatches.values()) button.disabled = true;
    doneButton.disabled = true;
  }

  function requestClose(commit: boolean): void {
    if (!opened) return;
    close();
    // The owner restores focus to the invoking swatch after committing/cancelling.
    options.close(commit);
  }

  for (const [key, label] of [['solid', 'Solid paint'], ['linear', 'Linear gradient paint'], ['start', 'Start stop (0%)'], ['end', 'End stop (100%)']] as const) {
    if (options.solidOnly) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `${choicePrefix}-${key}`;
    button.dataset.paintChoice = 'true';
    button.textContent = label;
    button.disabled = true;
    button.addEventListener('click', () => activateChoice(key), { signal: events.signal });
    button.addEventListener('focus', () => { focused = key; }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === key) focused = undefined; }, { signal: events.signal });
    choices.set(key, button);
    semantic.append(button);
  }

  for (const [key, config] of Object.entries(SLIDERS) as [Slider, typeof SLIDERS[Slider]][]) {
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = String(config.maximum);
    input.step = '1';
    input.id = `${prefix}-${key}`;
    input.setAttribute('aria-label', config.label);
    input.disabled = true;
    input.addEventListener('input', () => {
      if (!opened) return;
      if (key === 'a') alpha = Number(input.value) / 100;
      else if (key === 'h') hsv = { ...hsv, h: Number(input.value) };
      else hsv = { ...hsv, [key]: Number(input.value) / 100 };
      preview();
    }, { signal: events.signal });
    input.addEventListener('focus', () => { focused = key; }, { signal: events.signal });
    input.addEventListener('blur', () => { if (focused === key) focused = undefined; }, { signal: events.signal });
    semantic.append(input);
    sliders.set(key, input);
  }
  for (const token of colorTokenIds) {
    const button = document.createElement('button');
    const part = `swatch:${token}` as const;
    button.type = 'button';
    button.id = `${prefix}-swatch-${token}`;
    button.dataset.paintChoice = 'true';
    button.setAttribute('aria-label', `Use ${token} color`);
    button.textContent = token;
    button.disabled = true;
    button.addEventListener('click', () => activateSwatch(token), { signal: events.signal });
    button.addEventListener('focus', () => { focused = part; }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === part) focused = undefined; }, { signal: events.signal });
    semantic.append(button);
    swatches.set(token, button);
  }
  semantic.append(doneButton);
  doneButton.disabled = true;
  doneButton.addEventListener('click', () => requestClose(true), { signal: events.signal });
  doneButton.addEventListener('focus', () => { focused = 'done'; }, { signal: events.signal });
  doneButton.addEventListener('blur', () => { if (focused === 'done') focused = undefined; }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (!opened || event.isComposing) return;
    const undo = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z';
    const choiceEnter = event.key === 'Enter' && event.target instanceof Element && event.target.closest('[data-paint-choice]');
    if (event.key === 'Escape' || undo || event.key === 'Enter' && !choiceEnter) {
      event.preventDefault();
      event.stopPropagation();
      requestClose(event.key === 'Enter');
    }
  }, { signal: events.signal, capture: true });
  window.addEventListener('blur', () => requestClose(true), { signal: events.signal });

  function pointFromEvent(event: PointerEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height,
    };
  }

  function apply(part: ColorPickerPart, point: Point): void {
    if (part !== 'sv' && part !== 'hue' && part !== 'alpha') return;
    const position = colorPickerPosition(layout()[part], point);
    if (part === 'sv') hsv = { ...hsv, s: position.x, v: 1 - position.y };
    else if (part === 'hue') hsv = { ...hsv, h: position.x * 360 };
    else alpha = position.x;
    preview();
  }

  return {
    get isOpen() { return opened; },
    get pointerId() { return pressed?.pointerId; },
    open(nextPaint: Paint, nextAnchor: Rect, nextTitle: string): void {
      close();
      anchor = nextAnchor;
      title = nextTitle;
      paint = options.solidOnly && nextPaint.type === 'linear-gradient' ? { type: 'solid', color: { ...nextPaint.colors[0] } } : nextPaint;
      activeStop = 0;
      opened = true;
      semantic.hidden = false;
      semantic.setAttribute('aria-label', `${title} paint editor`);
      for (const input of sliders.values()) input.disabled = false;
      for (const button of swatches.values()) button.disabled = false;
      doneButton.disabled = false;
      loadColor();
      updateChoices();
      (options.solidOnly ? sliders.get('h') : choices.get(paint.type === 'solid' ? 'solid' : 'linear'))!.focus({ preventScroll: true });
    },
    reposition(nextAnchor: Rect): void { anchor = nextAnchor; },
    close,
    hit(point: Point): boolean { return opened && containsFieldPoint(layout().panel, point); },
    clearHover(): void { hovered = undefined; },
    handlePointer(event: PointerEvent): boolean {
      if (!opened) return false;
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      const point = pointFromEvent(event);
      hovered = pickColorPickerPart(layout(), point);
      const inside = hovered !== undefined;
      if (inside || pressed) surface.style.cursor = (pressed?.part ?? hovered) === 'sv' ? 'crosshair'
        : ['hue', 'alpha'].includes(pressed?.part ?? hovered ?? '') ? 'ew-resize'
          : swatchToken(hovered) || ['solid', 'linear', 'start', 'end', 'done'].includes(hovered ?? '') ? 'pointer' : 'default';
      if (event.type === 'pointerdown') {
        if (!inside) return false;
        if (event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, part: hovered! };
          surface.setPointerCapture(event.pointerId);
          apply(pressed.part, point);
        }
        return true;
      }
      if (pressed && event.type === 'pointermove') {
        if ((event.buttons & 1) === 0) release();
        else apply(pressed.part, point);
        return true;
      }
      if (pressed && event.type === 'pointerup') {
        const part = pressed.part;
        // Releasing capture can synchronously deliver lostpointercapture with other coordinates.
        const shouldActivate = part === hovered;
        apply(part, point);
        release();
        if (shouldActivate && part === 'done') requestClose(true);
        else if (shouldActivate && (part === 'solid' || part === 'linear' || part === 'start' || part === 'end')) activateChoice(part);
        else if (shouldActivate && swatchToken(part)) activateSwatch(swatchToken(part)!);
        return true;
      }
      if (pressed && (event.type === 'pointercancel' || event.type === 'lostpointercapture')) {
        release();
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      if (!opened) return { rectangles: [], labels: [], icons: [] };
      const current = layout();
      const panel = renderPanel('ui-color-picker', current.panel, title);
      panel.rectangles[0]!.fill = { type: 'solid', color: themeColor('surface') };
      const fontSize = Math.max(10, 12 * current.scale);
      const font = `${fontSize}px system-ui, sans-serif`;
      panel.labels = [{ text: title, font: `500 ${font}`, x: current.header.x,
        y: current.header.y + current.header.height / 2 + fontSize / 3, color: themeColor('text-muted') }];
      const rectangles: RectNode[] = [];
      const labels: TextLabel[] = [];
      const pureHue = hsvToRgb({ h: hsv.h, s: 1, v: 1 });
      const color = currentColor();

      function checker(id: string, bounds: Rect): void {
        const size = Math.max(3, Math.min(6, bounds.height / 2));
        for (let y = 0, row = 0; y < bounds.height; y += size, row++) {
          for (let x = 0, column = 0; x < bounds.width; x += size, column++) {
            const shade = (row + column) % 2 ? 0.35 : 0.65;
            rectangles.push({ type: 'rect', id: `${id}-${row}-${column}`,
              x: bounds.x + x, y: bounds.y + y, width: Math.min(size, bounds.width - x), height: Math.min(size, bounds.height - y),
              fill: { type: 'solid', color: { r: shade, g: shade, b: shade, a: 1 } } });
          }
        }
      }

      for (const part of ['solid', 'linear'] as const) {
        const bounds = current[part];
        if (!bounds) continue;
        const selected = paint.type === (part === 'solid' ? 'solid' : 'linear-gradient');
        rectangles.push({ type: 'rect', id: `ui-paint-picker-${part}`, ...bounds, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor(selected ? 'accent' : hovered === part ? 'hover' : 'field-background') } });
        if (bounds.width >= 36) labels.push({ text: part === 'solid' ? 'Solid' : 'Linear', font,
          x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 + fontSize / 3, align: 'center', color: themeColor('text') });
      }
      if (paint.type === 'linear-gradient' && current.gradient && current.start && current.end) {
        checker('ui-paint-picker-gradient-check', current.gradient);
        rectangles.push({ type: 'rect', id: 'ui-paint-picker-gradient', ...current.gradient, cornerRadius: 3,
          fill: { type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: current.gradient.width, y: 0 }, colors: paint.colors } });
        for (const [part, stop] of [['start', 0], ['end', 1]] as const) {
          const bounds = current[part]!;
          const selected = activeStop === stop;
          rectangles.push({ type: 'rect', id: `ui-paint-picker-${part}`, ...bounds, cornerRadius: 4,
            fill: { type: 'solid', color: themeColor(selected ? 'accent' : hovered === part ? 'hover' : 'field-background') } });
          const inset = Math.min(5, bounds.height / 4);
          const size = Math.max(0, Math.min(18, bounds.height - inset * 2, bounds.width - inset * 2));
          const showLabel = bounds.width >= 68;
          const swatch = { x: bounds.x + (showLabel ? inset : (bounds.width - size) / 2), y: bounds.y + (bounds.height - size) / 2, width: size, height: size };
          checker(`ui-paint-picker-${part}-check`, swatch);
          rectangles.push({ type: 'rect', id: `ui-paint-picker-${part}-color`, ...swatch, cornerRadius: 2, fill: { type: 'solid', color: paint.colors[stop] } });
          if (showLabel) labels.push({ text: stop === 0 ? 'Start' : 'End', font,
            x: swatch.x + swatch.width + 8, y: bounds.y + bounds.height / 2 + fontSize / 3, color: themeColor('text') });
        }
      }
      rectangles.push({
        type: 'rect', id: 'ui-color-picker-sv', ...current.sv, cornerRadius: 4,
        fill: { type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: current.sv.width, y: 0 }, colors: [WHITE, pureHue] },
      }, {
        type: 'rect', id: 'ui-color-picker-value', ...current.sv, cornerRadius: 4,
        fill: { type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: 0, y: current.sv.height }, colors: [{ ...BLACK, a: 0 }, BLACK] },
      });
      for (let segment = 0; segment < 6; segment++) {
        const left = current.hue.width * segment / 6;
        const right = current.hue.width * (segment + 1) / 6;
        rectangles.push({
          type: 'rect', id: `ui-color-picker-hue-${segment}`, x: current.hue.x + left, y: current.hue.y,
          width: right - left, height: current.hue.height,
          fill: { type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: right - left, y: 0 },
            colors: [hsvToRgb({ h: segment * 60, s: 1, v: 1 }), hsvToRgb({ h: (segment + 1) * 60, s: 1, v: 1 })] },
        });
      }
      for (let row = 0; row < 2; row++) {
        const cell = current.alpha.height / 2;
        if (cell <= 0) continue;
        for (let x = 0, column = 0; x < current.alpha.width; x += cell, column++) {
          const shade = (column + row) % 2 ? 0.45 : 0.7;
          rectangles.push({
            type: 'rect', id: `ui-color-picker-checker-${row}-${column}`,
            x: current.alpha.x + x, y: current.alpha.y + row * cell,
            width: Math.min(cell, current.alpha.width - x), height: cell,
            fill: { type: 'solid', color: { r: shade, g: shade, b: shade, a: 1 } },
          });
        }
      }
      rectangles.push({
        type: 'rect', id: 'ui-color-picker-alpha', ...current.alpha,
        fill: { type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: current.alpha.width, y: 0 }, colors: [{ ...color, a: 0 }, { ...color, a: 1 }] },
      });
      const marker = { x: current.sv.x + hsv.s * current.sv.width, y: current.sv.y + (1 - hsv.v) * current.sv.height };
      rectangles.push({ type: 'rect', id: 'ui-color-picker-marker-outer', x: marker.x - 6, y: marker.y - 6, width: 12, height: 12, cornerRadius: 6, fill: { type: 'solid', color: BLACK } },
        { type: 'rect', id: 'ui-color-picker-marker-inner', x: marker.x - 4.5, y: marker.y - 4.5, width: 9, height: 9, cornerRadius: 4.5,
          fill: { type: 'solid', color: { ...color, a: 1 } }, stroke: { width: 1.5, paint: { type: 'solid', color: WHITE } } });
      for (const [part, amount] of [['hue', hsv.h / 360], ['alpha', alpha]] as const) {
        const bounds = current[part];
        rectangles.push({ type: 'rect', id: `ui-color-picker-${part}-marker`, x: bounds.x + amount * bounds.width - 2, y: bounds.y - 3,
          width: 4, height: bounds.height + 6, cornerRadius: 2, fill: { type: 'solid', color: WHITE }, stroke: { width: 1, paint: { type: 'solid', color: BLACK } } });
      }
      const activeSwatch = swatchToken(hovered) ?? swatchToken(focused);
      if (current.swatchLabel.width >= 100) labels.push({
        text: activeSwatch ?? 'Theme colors', font,
        x: current.swatchLabel.x, y: current.swatchLabel.y + current.swatchLabel.height / 2 + fontSize / 3,
        color: themeColor('text-muted'),
      });
      for (const { token, bounds } of current.swatches) {
        if (bounds.width <= 0 || bounds.height <= 0) continue;
        const part = `swatch:${token}`;
        const inset = Math.min(2, bounds.width / 4, bounds.height / 4);
        const swatch = { x: bounds.x + inset, y: bounds.y + inset, width: bounds.width - inset * 2, height: bounds.height - inset * 2 };
        rectangles.push({ type: 'rect', id: `ui-color-picker-swatch-${token}-background`, ...bounds, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor(hovered === part ? 'hover' : 'field-background') },
          stroke: { width: 1, paint: { type: 'solid', color: themeColor(focused === part ? 'accent' : 'border') } } });
        if (themeColor(token).a < 1) checker(`ui-color-picker-swatch-${token}-check`, swatch);
        rectangles.push({ type: 'rect', id: `ui-color-picker-swatch-${token}`, ...swatch, cornerRadius: 2,
          fill: { type: 'solid', color: themeColor(token) } });
      }
      const focusBounds = focused === 'h' ? current.hue : focused === 'a' ? current.alpha
        : focused === 's' || focused === 'v' ? current.sv
          : focused === 'solid' || focused === 'linear' || focused === 'start' || focused === 'end' ? current[focused]
            : current.swatches.find(({ token }) => token === swatchToken(focused))?.bounds;
      if (focusBounds) rectangles.push({ type: 'rect', id: 'ui-color-picker-focus', x: focusBounds.x - 2, y: focusBounds.y - 2,
        width: focusBounds.width + 4, height: focusBounds.height + 4, cornerRadius: 4,
        stroke: { width: 1, paint: { type: 'solid', color: themeColor('accent') } } });
      rectangles.push({ type: 'rect', id: 'ui-color-picker-done', ...current.done, cornerRadius: 4,
        fill: { type: 'solid', color: themeColor(hovered === 'done' ? 'hover' : 'field-background') },
        stroke: focused === 'done' ? { width: 1, paint: { type: 'solid', color: themeColor('accent') } } : undefined });
      labels.push(
        { text: current.footer.width >= 180 ? `${colorToHex(color)} · ${Math.round(alpha * 100)}%` : colorToHex(color), font, x: current.footer.x, y: current.footer.y + current.footer.height / 2 + fontSize / 3, color: themeColor('text') },
        { text: 'Done', font, x: current.done.x + current.done.width / 2, y: current.done.y + current.done.height / 2 + fontSize / 3, align: 'center', color: themeColor('text') },
      );
      return { ...panel, layers: [{ rectangles, icons: [], clip: current.panel, labels }] };
    },
    destroy(): void { events.abort(); close(); semantic.remove(); },
  };
}
