import type { Motion } from "../core/motion.ts";
import {
  createInteractionFills,
  type InteractionFills,
} from "./interaction-fill.ts";
import { fontForRole } from "./typography.ts";
import type { Point, Rect } from "../core/geometry";
import type { UiIcon, TextLabel, UiLayer, UiOverlay } from "../ui";
import { iconCatalog } from "../icons/index.ts";
import type { IconId } from "../icons";
import {
  containsFieldPoint,
  fieldFitsClip,
  scrubNumericValue,
} from "./numeric-field-layout.ts";
import type { NumericFieldLayout } from "./numeric-field-layout";
import { themeColor } from "../theme.ts";
import {
  renderInputValue,
  trackInputDraft,
  type InputDraft,
} from "./input-value.ts";
import { layoutLabel, type ShapeLabel } from "./text.ts";
import { uiMetrics } from "./metrics.ts";

const WHITE = themeColor("text");
const MUTED = themeColor("text-muted");
const BLUE = themeColor("accent");
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };

export type NumericFieldOptions<DraftValue extends number | string = number> = {
  id: string;
  label: string;
  /** Catalog ID for the icon drawn instead of the compact scrub-handle label. */
  icon?: IconId;
  /** Override the theme radius when the field nests inside a rounded panel. */
  cornerRadius?: number;
  accessibleLabel: string;
  semanticParent?: HTMLElement;
  motion?: Motion;
  labelShaper?: () => ShapeLabel | undefined;
  /** A scrollable host can reveal an offscreen input before keyboard editing starts. */
  revealOnFocus?(row: Rect): void;
  hint?: string;
  suffix?: string;
  minimum: number;
  maximum: number;
  /** Value change per pixel of horizontal scrubbing. */
  scrubStep?: number;
  /** Defaults to whole numbers; specialized fields can retain useful precision. */
  format?(value: number): string;
  parse(text: string): DraftValue | null;
  begin(): boolean;
  preview(value: number | DraftValue): void;
  end(commit: boolean): void;
};

type Press = {
  pointerId: number;
  kind: "edit" | "scrub";
  startX: number;
  original: number;
  moved: boolean;
};

type NumericFieldDrawing = Pick<
  NumericFieldOptions,
  "id" | "label" | "icon" | "cornerRadius"
> & {
  layout: NumericFieldLayout;
  viewport?: Rect;
  fills?: InteractionFills;
  shapeLabel?: ShapeLabel;
  valueText?: string;
  draft?: InputDraft;
  placeholder?: string;
};

type NumericFieldState = {
  hover?: "label" | "value";
  pressed?: boolean;
  focused?: boolean;
  invalid?: boolean;
  disabled?: boolean;
  scrubbing?: boolean;
};

/** Draws both live fields and pinned examples without creating an input or taking focus. */
export function renderNumericField(
  {
    id,
    label,
    icon,
    cornerRadius,
    layout,
    valueText,
    draft,
    placeholder,
    fills,
    viewport,
    shapeLabel,
  }: NumericFieldDrawing,
  state: NumericFieldState = {},
): UiOverlay {
  const labels: TextLabel[] = [],
    icons: UiIcon[] = [];
  const { row } = layout;
  const focused = !!state.focused && !state.disabled;
  const shadow = state.invalid ? "invalid" : focused ? "focus" : undefined;
  const cy = row.y + row.height / 2;
  const labelColor = state.disabled
    ? { ...WHITE, a: WHITE.a * 0.3 }
    : state.hover === "label"
      ? WHITE
      : MUTED;
  if (icon) {
    const size = Math.max(
      0,
      Math.min(16, layout.label.width - 4, layout.label.height - 4),
    );
    icons.push({
      source: iconCatalog[icon],
      x: layout.label.x + (layout.label.width - size) / 2,
      y: layout.label.y + (layout.label.height - size) / 2,
      width: size,
      height: size,
      color: labelColor,
    });
  } else if (label) {
    labels.push(
      layoutLabel(
        {
          text: label,
          font: fontForRole("label", 13),
          x: layout.label.x + layout.label.width / 2,
          y: cy,
          align: "center",
          color: labelColor,
        },
        shapeLabel,
      ),
    );
  }

  const layers: UiLayer[] = [];
  if (valueText !== undefined) {
    const color = state.disabled ? { ...WHITE, a: WHITE.a * 0.4 } : WHITE;
    layers.push(
      renderInputValue({
        id,
        bounds: layout.value,
        text: valueText,
        color,
        font: fontForRole("code", 13),
        draft:
          draft ??
          (focused
            ? { start: valueText.length, end: valueText.length, scrollLeft: 0 }
            : undefined),
        placeholder,
        shapeLabel,
      }),
    );
  }

  const tone = state.disabled
    ? "disabled"
    : state.pressed
      ? "pressed"
      : state.hover
        ? "hover"
        : "surface";
  const target = themeColor(
    tone === "disabled" || tone === "surface" ? "field-background" : tone,
  );
  const content = { labels, icons, clip: row };
  // Let the glow reach the viewport while keeping the scrub handle inside the field.
  if (shadow && (labels.length || icons.length))
    layers.unshift({ rectangles: [], ...content });
  return {
    rectangles: [
      {
        type: "rect",
        id,
        ...row,
        cornerRadius: Math.max(
          0,
          Math.min(
            cornerRadius ?? uiMetrics.controlRadius,
            row.width / 2,
            row.height / 2,
          ),
        ),
        fill: { type: "solid", color: fills?.fill(id, tone, target) ?? target },
        shadow,
        stroke:
          state.scrubbing && !state.invalid
            ? {
                width: 1,
                paint: { type: "solid", color: BLUE },
              }
            : undefined,
      },
    ],
    ...(shadow ? { labels: [], icons: [], clip: viewport } : content),
    layers,
  };
}

/** The hidden input delivers native text events while Pigment paints the field. */
export function createNumericField<DraftValue extends number | string = number>(
  surface: HTMLElement | SVGSVGElement,
  options: NumericFieldOptions<DraftValue>,
) {
  const fills = createInteractionFills(options.motion);
  const events = new AbortController();
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "decimal";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.id = options.id;
  input.className = "gpu-number-input";
  input.setAttribute("aria-label", options.accessibleLabel);
  if (options.hint) input.setAttribute("aria-description", options.hint);
  input.hidden = true;
  (options.semanticParent ?? document.body).append(input);
  const inputDraft = trackInputDraft(input, events.signal);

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
  let hover: "label" | "value" | undefined;
  let editing = false;
  let dirty = false;
  let invalid = false;
  let pressed: Press | undefined;
  let nativePosition = "";
  let nativeScaleX = 1;
  let displayValue: string | undefined;

  function format(number: number): string {
    return options.format?.(number) ?? String(Math.round(number));
  }

  function positionInput(): void {
    const surfaceBounds = surface.getBoundingClientRect();
    const scaleX = (nativeScaleX =
      surface.clientWidth && surfaceBounds.width
        ? surfaceBounds.width / surface.clientWidth
        : 1);
    const scaleY = surface.clientHeight
      ? surfaceBounds.height / surface.clientHeight
      : 1;
    const left = surfaceBounds.left + layout.value.x * scaleX;
    const top = surfaceBounds.top + layout.value.y * scaleY;
    const width = layout.value.width * scaleX;
    const height = layout.value.height * scaleY;
    const position = `${left},${top},${width},${height}`;
    if (position === nativePosition) return;
    nativePosition = position;
    input.style.setProperty("--numeric-left", `${left}px`);
    input.style.setProperty("--numeric-top", `${top}px`);
    input.style.setProperty("--numeric-width", `${width}px`);
    input.style.setProperty("--numeric-height", `${height}px`);
  }

  function setInvalid(next: boolean): void {
    invalid = next;
    input.setAttribute("aria-invalid", String(next));
  }

  function previewDraft(): void {
    if (!editing || inputDraft.composing) return;
    const next = options.parse(input.value);
    setInvalid(next === null);
    if (next !== null) options.preview(next);
  }

  function finishEditing(
    commit: boolean,
    keepInvalid = false,
    focusSurface = false,
  ): boolean {
    if (!editing) return true;
    const next = options.parse(input.value);
    if (commit && dirty && next === null && keepInvalid) {
      setInvalid(true);
      return false;
    }
    const apply = commit && (!dirty || next !== null);
    // Clear before callbacks or blur; both can synchronously publish new field data.
    editing = false;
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
    setInvalid(false);
    input.value = displayValue === undefined ? format(value) : "";
    input.dataset.editing = "true";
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
      x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
    };
  }

  function releasePress(commit: boolean): Press | undefined {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
    if (previous?.kind === "scrub") options.end(commit);
    return previous;
  }

  function applyScrub(point: Point, event: PointerEvent): void {
    if (!pressed || pressed.kind !== "scrub") return;
    const delta = point.x - pressed.startX;
    if (!pressed.moved && Math.abs(delta) < 2) return;
    pressed.moved = true;
    options.preview(
      scrubNumericValue(
        pressed.original,
        delta * (options.scrubStep ?? 1),
        options.minimum,
        options.maximum,
        event.altKey,
        event.shiftKey,
      ),
    );
  }

  input.addEventListener(
    "focus",
    () => {
      options.revealOnFocus?.(layout.row);
      startEditing();
    },
    { signal: events.signal },
  );
  input.addEventListener(
    "input",
    () => {
      dirty = true;
      previewDraft();
    },
    { signal: events.signal },
  );
  input.addEventListener(
    "compositionend",
    () => {
      dirty = true;
      previewDraft();
    },
    { signal: events.signal },
  );
  input.addEventListener(
    "blur",
    () => {
      finishEditing(true);
    },
    { signal: events.signal },
  );
  input.addEventListener(
    "keydown",
    (event) => {
      event.stopPropagation();
      if (event.isComposing || inputDraft.composing || event.keyCode === 229)
        return;
      if (event.key === "Enter") {
        event.preventDefault();
        finishEditing(true, true, true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finishEditing(false, false, true);
      }
    },
    { signal: events.signal },
  );
  input.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
    },
    { signal: events.signal, passive: false },
  );
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (editing && event.target !== input) finishEditing(true);
    },
    { signal: events.signal, capture: true },
  );
  window.addEventListener(
    "blur",
    () => {
      finishEditing(true);
      releasePress(true);
      hover = undefined;
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      const undo =
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z";
      if ((event.key === "Escape" || undo) && pressed) {
        event.preventDefault();
        releasePress(false);
        hover = undefined;
      }
    },
    { signal: events.signal },
  );

  return {
    get pointerId() {
      return pressed?.pointerId;
    },
    update(
      nextValue: number,
      nextLayout: NumericFieldLayout | undefined,
      nextClip: Rect,
      nextDisabled: boolean,
      nextIdentity?: string,
      nextDisplayValue?: string,
    ): void {
      const available =
        nextIdentity !== undefined &&
        nextLayout !== undefined &&
        nextLayout.value.width > 8 &&
        nextLayout.row.height <= nextClip.height &&
        nextLayout.row.width <= nextClip.width;
      const nextVisible = available && fieldFitsClip(nextLayout.row, nextClip);
      if (visible && (identity !== nextIdentity || !nextVisible)) {
        hover = undefined;
        fills.clear();
      }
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
      input.hidden = !available || (!visible && !options.revealOnFocus);
      input.disabled = disabled;
      input.placeholder = displayValue ?? "";
      if (!editing)
        input.value = displayValue === undefined ? format(value) : "";
      positionInput();
    },
    hit(point: Point): boolean {
      return visible && containsFieldPoint(layout.row, point);
    },
    clearHover(): void {
      hover = undefined;
    },
    finish(commit: boolean): void {
      finishEditing(commit);
      releasePress(commit);
      hover = undefined;
    },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && pressed.pointerId !== event.pointerId) return true;
      if (
        event.type === "pointercancel" ||
        event.type === "lostpointercapture"
      ) {
        if (!pressed) return false;
        releasePress(true);
        hover = undefined;
        return true;
      }
      const point = pointFromEvent(event);
      const inside =
        visible &&
        containsFieldPoint(layout.row, point) &&
        containsFieldPoint(clip, point);
      hover = inside
        ? containsFieldPoint(layout.value, point)
          ? "value"
          : "label"
        : undefined;
      if (inside || pressed)
        surface.style.cursor = disabled
          ? "default"
          : pressed?.kind === "scrub" || hover === "label"
            ? "ew-resize"
            : "text";
      if (event.type === "pointerdown") {
        if (pressed) releasePress(true);
        if (!inside) return false;
        if (disabled || !event.isPrimary || event.button !== 0) return true;
        event.preventDefault();
        surface.focus({ preventScroll: true });
        const kind = hover === "value" ? "edit" : "scrub";
        pressed = {
          pointerId: event.pointerId,
          kind,
          startX: point.x,
          original: value,
          moved: false,
        };
        if (kind === "scrub" && !options.begin()) {
          pressed = undefined;
          return true;
        }
        surface.setPointerCapture(event.pointerId);
        return true;
      }
      if (pressed && event.type === "pointermove") {
        if ((event.buttons & 1) === 0) releasePress(true);
        else applyScrub(point, event);
        return true;
      }
      if (pressed && event.type === "pointerup") {
        applyScrub(point, event);
        const previous = releasePress(true);
        if (inside && previous && (!previous.moved || previous.kind === "edit"))
          startEditing();
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      if (!visible) return EMPTY;
      positionInput();
      const draft = editing ? inputDraft.read(nativeScaleX) : undefined;
      const valueText = editing
        ? input.value
        : (displayValue ?? format(value) + (options.suffix ?? ""));
      return {
        ...renderNumericField(
          {
            id: options.id,
            label: options.label,
            icon: options.icon,
            cornerRadius: options.cornerRadius,
            layout,
            valueText,
            draft,
            placeholder: editing ? displayValue : undefined,
            fills,
            viewport: clip,
            shapeLabel: options.labelShaper?.(),
          },
          {
            hover,
            pressed: !!pressed && (pressed.kind === "scrub" || !!hover),
            disabled,
            focused: input.matches(":focus-visible"),
            invalid,
            scrubbing: pressed?.kind === "scrub",
          },
        ),
        tooltipTargets:
          options.hint && !disabled && !pressed
            ? [
                {
                  id: options.id,
                  anchor: layout.row,
                  label: options.accessibleLabel,
                  hint: options.hint,
                  hovered: hover !== undefined && !editing,
                  focused: document.activeElement === input,
                  side: "left",
                },
              ]
            : undefined,
      };
    },
    destroy(): void {
      fills.clear();
      events.abort();
      finishEditing(false);
      releasePress(false);
      input.remove();
    },
  };
}
