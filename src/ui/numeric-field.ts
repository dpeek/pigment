import type { Point, Rect } from '../core/geometry';
import type { UiIcon, TextLabel, UiOverlay } from '../ui';
import { iconCatalog } from '../icons/index.ts';
import type { IconId } from '../icons';
import { containsFieldPoint, fieldFitsClip, scrubNumericValue } from './numeric-field-layout';
import type { NumericFieldLayout } from './numeric-field-layout';
import { themeColor } from '../theme.ts';

const FONT = '13px system-ui, sans-serif';
const WHITE = themeColor('text');
const MUTED = themeColor('text-muted');
const BLUE = themeColor('accent');
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };

export type NumericFieldOptions<DraftValue extends number | string = number> = {
  id: string;
  label: string;
  /** Catalog ID for the icon drawn instead of the compact scrub-handle label. */
  icon?: IconId;
  accessibleLabel: string;
  hint?: string;
  suffix?: string;
  minimum: number;
  maximum: number;
  /** Defaults to whole numbers; specialized fields can retain useful precision. */
  format?(value: number): string;
  parse(text: string): DraftValue | null;
  begin(): boolean;
  preview(value: number | DraftValue): void;
  end(commit: boolean): void;
};

type Press = { pointerId: number; kind: 'edit' | 'scrub'; startX: number; original: number; moved: boolean };

/** GPU field chrome with a real browser input for the duration of text editing. */
export function createNumericField<DraftValue extends number | string = number>(
  surface: HTMLElement | SVGSVGElement, options: NumericFieldOptions<DraftValue>,
) {
  const events = new AbortController();
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.id = options.id;
  input.className = 'gpu-number-input';
  input.setAttribute('aria-label', options.accessibleLabel);
  if (options.hint) input.setAttribute('aria-description', options.hint);
  input.hidden = true;
  document.body.append(input);

  let value = 0;
  let visible = false;
  let disabled = true;
  let identity: string | undefined;
  let layout: NumericFieldLayout = {
    row: { x: 0, y: 0, width: 0, height: 0 },
    label: { x: 0, y: 0, width: 0, height: 0 },
    value: { x: 0, y: 0, width: 0, height: 0 },
  };
  let clip = layout.row;
  let hover: 'label' | 'value' | undefined;
  let editing = false;
  let composing = false;
  let dirty = false;
  let invalid = false;
  let pressed: Press | undefined;
  let nativePosition = '';
  let displayValue: string | undefined;

  function format(number: number): string {
    return options.format?.(number) ?? String(Math.round(number));
  }

  function positionInput(): void {
    const surfaceBounds = surface.getBoundingClientRect();
    const scaleX = surface.clientWidth ? surfaceBounds.width / surface.clientWidth : 1;
    const scaleY = surface.clientHeight ? surfaceBounds.height / surface.clientHeight : 1;
    const left = surfaceBounds.left + layout.value.x * scaleX;
    const top = surfaceBounds.top + layout.value.y * scaleY;
    const width = layout.value.width * scaleX;
    const height = layout.value.height * scaleY;
    const position = `${left},${top},${width},${height}`;
    if (position === nativePosition) return;
    nativePosition = position;
    input.style.setProperty('--numeric-left', `${left}px`);
    input.style.setProperty('--numeric-top', `${top}px`);
    input.style.setProperty('--numeric-width', `${width}px`);
    input.style.setProperty('--numeric-height', `${height}px`);
  }

  function setInvalid(next: boolean): void {
    invalid = next;
    input.setAttribute('aria-invalid', String(next));
  }

  function previewDraft(): void {
    if (!editing || composing) return;
    const next = options.parse(input.value);
    setInvalid(next === null);
    if (next !== null) options.preview(next);
  }

  function finishEditing(commit: boolean, keepInvalid = false, focusSurface = false): boolean {
    if (!editing) return true;
    const next = options.parse(input.value);
    if (commit && dirty && next === null && keepInvalid) {
      setInvalid(true);
      return false;
    }
    const apply = commit && (!dirty || next !== null);
    // Clear before callbacks or blur; both can synchronously publish new field data.
    editing = false;
    composing = false;
    delete input.dataset.editing;
    setInvalid(false);
    input.blur();
    if (apply && dirty && next !== null) options.preview(next);
    options.end(apply);
    if (focusSurface) surface.focus({ preventScroll: true });
    return true;
  }

  function startEditing(): void {
    if (editing || disabled || !visible) return;
    editing = true;
    dirty = false;
    composing = false;
    setInvalid(false);
    input.value = displayValue === undefined ? format(value) : '';
    input.dataset.editing = 'true';
    positionInput();
    if (!options.begin()) {
      editing = false;
      delete input.dataset.editing;
      input.blur();
      return;
    }
    input.focus({ preventScroll: true });
    input.select();
  }

  function pointFromEvent(event: PointerEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height,
    };
  }

  function releasePress(commit: boolean): Press | undefined {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
    if (previous?.kind === 'scrub') options.end(commit);
    return previous;
  }

  function applyScrub(point: Point, event: PointerEvent): void {
    if (!pressed || pressed.kind !== 'scrub') return;
    const delta = point.x - pressed.startX;
    if (!pressed.moved && Math.abs(delta) < 2) return;
    pressed.moved = true;
    options.preview(scrubNumericValue(pressed.original, delta, options.minimum, options.maximum, event.altKey, event.shiftKey));
  }

  input.addEventListener('focus', startEditing, { signal: events.signal });
  input.addEventListener('input', () => { dirty = true; previewDraft(); }, { signal: events.signal });
  input.addEventListener('compositionstart', () => { composing = true; }, { signal: events.signal });
  input.addEventListener('compositionend', () => { composing = false; dirty = true; previewDraft(); }, { signal: events.signal });
  input.addEventListener('blur', () => { finishEditing(true); }, { signal: events.signal });
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      finishEditing(true, true, true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishEditing(false, false, true);
    }
  }, { signal: events.signal });
  input.addEventListener('wheel', (event) => { event.preventDefault(); }, { signal: events.signal, passive: false });
  window.addEventListener('pointerdown', (event) => {
    if (editing && event.target !== input) finishEditing(true);
  }, { signal: events.signal, capture: true });
  window.addEventListener('blur', () => {
    finishEditing(true);
    releasePress(true);
    hover = undefined;
  }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    const undo = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z';
    if ((event.key === 'Escape' || undo) && pressed) {
      event.preventDefault();
      releasePress(false);
      hover = undefined;
    }
  }, { signal: events.signal });

  return {
    get pointerId() { return pressed?.pointerId; },
    update(nextValue: number, nextLayout: NumericFieldLayout | undefined, nextClip: Rect, nextDisabled: boolean, nextIdentity?: string, nextDisplayValue?: string): void {
      const nextVisible = nextIdentity !== undefined && nextLayout !== undefined && fieldFitsClip(nextLayout.row, nextClip) && nextLayout.value.width > 8;
      if (identity !== nextIdentity || !nextVisible || nextDisabled) {
        finishEditing(false);
        releasePress(true);
      }
      value = nextValue;
      displayValue = nextDisplayValue;
      if (nextLayout) layout = nextLayout;
      clip = nextClip;
      identity = nextIdentity;
      disabled = nextDisabled;
      visible = nextVisible;
      input.hidden = !visible;
      input.disabled = disabled;
      input.placeholder = displayValue ?? '';
      if (!editing) input.value = displayValue === undefined ? format(value) : '';
      positionInput();
    },
    hit(point: Point): boolean { return visible && containsFieldPoint(layout.row, point); },
    clearHover(): void { hover = undefined; },
    finish(commit: boolean): void {
      finishEditing(commit);
      releasePress(commit);
      hover = undefined;
    },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && pressed.pointerId !== event.pointerId) return true;
      const point = pointFromEvent(event);
      const inside = visible && containsFieldPoint(layout.row, point) && containsFieldPoint(clip, point);
      hover = inside ? containsFieldPoint(layout.value, point) ? 'value' : 'label' : undefined;
      if (inside || pressed) surface.style.cursor = disabled ? 'default' : pressed?.kind === 'scrub' || hover === 'label' ? 'ew-resize' : 'text';
      if (event.type === 'pointerdown') {
        if (pressed) releasePress(true);
        if (!inside) return false;
        if (disabled || !event.isPrimary || event.button !== 0) return true;
        event.preventDefault();
        surface.focus({ preventScroll: true });
        const kind = hover === 'value' ? 'edit' : 'scrub';
        pressed = { pointerId: event.pointerId, kind, startX: point.x, original: value, moved: false };
        if (kind === 'scrub' && !options.begin()) { pressed = undefined; return true; }
        surface.setPointerCapture(event.pointerId);
        return true;
      }
      if (pressed && event.type === 'pointermove') {
        if ((event.buttons & 1) === 0) releasePress(true);
        else applyScrub(point, event);
        return true;
      }
      if (pressed && event.type === 'pointerup') {
        applyScrub(point, event);
        const previous = releasePress(true);
        if (inside && previous && (!previous.moved || previous.kind === 'edit')) startEditing();
        return true;
      }
      if (pressed && (event.type === 'pointercancel' || event.type === 'lostpointercapture')) {
        releasePress(true);
        hover = undefined;
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      if (!visible) return EMPTY;
      positionInput();
      const labels: TextLabel[] = [];
      const valueLabels: TextLabel[] = [];
      const icons: UiIcon[] = [];
      const labelColor = disabled ? { ...WHITE, a: WHITE.a * 0.3 } : hover === 'label' ? WHITE : MUTED;
      if (options.icon) {
        const size = Math.max(0, Math.min(16, layout.label.width - 4, layout.label.height - 4));
        icons.push({ source: iconCatalog[options.icon], x: layout.label.x + (layout.label.width - size) / 2,
          y: layout.label.y + (layout.label.height - size) / 2, width: size, height: size, color: labelColor });
      } else labels.push({
        text: options.label, font: FONT, x: layout.label.x + layout.label.width / 2,
        y: layout.row.y + layout.row.height / 2, align: 'center', color: labelColor,
      });
      if (!editing) valueLabels.push({
        text: displayValue ?? format(value) + (options.suffix ?? ''), font: FONT, x: layout.value.x + 4,
        y: layout.row.y + layout.row.height / 2, color: { ...WHITE, a: WHITE.a * (disabled ? 0.4 : 1) },
      });
      return {
        rectangles: [{
          type: 'rect', id: options.id, ...layout.row, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor(hover && !disabled ? 'hover' : 'field-background') },
          stroke: editing || pressed?.kind === 'scrub' ? {
            width: 1, paint: { type: 'solid', color: invalid ? { r: 1, g: 0.35, b: 0.35, a: 1 } : BLUE },
          } : undefined,
        }],
        // The adornment remains visible while native or GPU value text stays
        // inside its own region, including when the scrub handle trails it.
        labels, icons, clip: layout.row,
        tooltipTargets: options.hint && !disabled && !pressed ? [{
          id: options.id, anchor: layout.row, label: options.accessibleLabel, hint: options.hint,
          hovered: hover !== undefined && !editing, focused: document.activeElement === input, side: 'left',
        }] : undefined,
        layers: valueLabels.length ? [{ rectangles: [], labels: valueLabels, icons: [], clip: layout.value }] : [],
      };
    },
    destroy(): void {
      events.abort();
      finishEditing(false);
      releasePress(false);
      input.remove();
    },
  };
}
