import { inspectorLabelStyle } from "../ui/typography.ts";
import { createAccordion } from "../ui/accordion.ts";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout.ts";
import { createInteractionFills } from "../ui/interaction-fill.ts";
import type { Motion } from "../core/motion.ts";
import type { Point, Rect } from "../core/geometry.ts";
import { box, column, findLayout, layout } from "../core/layout.ts";
import type { PathShape, VectorGraphic } from "../core/path.ts";
import type { PathAppearanceChange } from "../core/path-appearance.ts";
import { clipUiLayers, uiLayers } from "../ui";
import type { UiOverlay } from "../ui";
import { createNumericField } from "../ui/numeric-field";
import { createCheckboxInput, renderCheckbox } from "../ui/checkbox.ts";
import {
  containsFieldPoint,
  fieldFitsClip,
  layoutNumericField,
} from "../ui/numeric-field-layout";
import {
  layoutScrollContainer,
  scrollbarGrab,
  scrollOffsetFromThumb,
  scrollToReveal,
  type ScrollContainer,
} from "../ui/scroll-container.ts";
import { renderScrollbar } from "../ui/scroll-view.ts";
import { themeColor } from "../theme.ts";

type Target = "fill" | "stroke";
type State = {
  graphic: VectorGraphic;
  shapeIndices: readonly number[];
  bounds: Rect;
  panel: Rect;
  header: Rect;
  clip: Rect;
  popover?: Rect;
  active: boolean;
  busy: boolean;
  identity: string;
};
type Options = {
  motion?: Motion;
  semanticParent?: HTMLElement;
  onExpansionChange?(): void;
  begin(): boolean;
  preview(change: PathAppearanceChange): void;
  end(commit: boolean): void;
};
type ToggleState = boolean | "mixed";
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };
const EMPTY_BOUNDS: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** GPU appearance controls for the paths owning the selected anchors. */
export function createIconPathAppearance(
  surface: HTMLElement,
  options: Options,
) {
  const events = new AbortController();
  const fills = createInteractionFills(options.motion);
  const accordion = createAccordion(options.semanticParent ?? surface, {
    id: "icon-path-properties-trigger",
    label: "Properties",
    icon: "sliders-horizontal",
    labelStyle: inspectorLabelStyle,
    viewportWidth: () => surface.clientWidth,
    initiallyExpanded: true,
    surfaceId: "icon-path-appearance",
    shadow: "panel",
    motion: options.motion,
    ownsPopoverEvent: () => !!pressed || field.pointerId !== undefined,
    onChange(expanded) {
      if (!expanded) {
        finish(true);
        fills.clear();
      }
      if (current) update(current);
      options.onExpansionChange?.();
    },
  });
  const semantics = document.createElement("div");
  semantics.className = "visually-hidden";
  semantics.setAttribute("role", "group");
  semantics.setAttribute("aria-label", "Properties");
  semantics.hidden = true;
  accordion.content.append(semantics);
  const checkboxes = new Map<Target, HTMLInputElement>();
  let selected: PathShape[] = [];
  let bounds = EMPTY_BOUNDS;
  let panel = EMPTY_BOUNDS;
  let clip = EMPTY_BOUNDS;
  let current: State | undefined;
  let rows: Record<Target, Rect> = { fill: EMPTY_BOUNDS, stroke: EMPTY_BOUNDS };
  let visible = false;
  let disabled = true;
  let identity: string | undefined;
  let hovered: Target | undefined;
  let pressed:
    { pointerId: number; target?: Target; thumbGrab?: number } | undefined;
  let scroll: ScrollContainer | undefined;
  let offset = 0;

  function state(target: Target): ToggleState {
    const values = selected.map((shape) =>
      target === "fill" ? !!shape.fill : !!shape.stroke,
    );
    return values.every(Boolean)
      ? true
      : values.every((value) => !value)
        ? false
        : "mixed";
  }

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
  }

  function setEnabled(target: Target, enabled: boolean): void {
    if (
      !visible ||
      disabled ||
      !accordion.expanded ||
      !fieldFitsClip(rows[target], clip)
    )
      return;
    field.finish(true);
    if (!options.begin()) return;
    options.preview({ type: target, enabled });
    options.end(true);
  }

  for (const target of ["fill", "stroke"] as const) {
    const input = createCheckboxInput(
      `icon-path-${target}`,
      target === "fill" ? "Path fill" : "Path stroke",
      (checked) => setEnabled(target, checked),
      events.signal,
    );
    input.addEventListener("focus", () => reveal(rows[target]), {
      signal: events.signal,
    });
    semantics.append(input);
    checkboxes.set(target, input);
  }

  const field = createNumericField(surface, {
    id: "icon-path-stroke-width",
    label: "",
    icon: "stroke-width",
    accessibleLabel: "Path stroke width",
    cornerRadius: ACCORDION_CONTENT_RADIUS,
    semanticParent: accordion.content,
    minimum: 0.1,
    maximum: 1000,
    motion: options.motion,
    revealOnFocus: reveal,
    format: (value) => String(Number(value.toFixed(3))),
    parse(text) {
      if (!text.trim()) return null;
      const value = Number(text);
      return Number.isFinite(value) && value >= 0.1 && value <= 1000
        ? value
        : null;
    },
    begin: () =>
      visible &&
      !disabled &&
      accordion.expanded &&
      state("stroke") === true &&
      options.begin(),
    preview: (value) => options.preview({ type: "stroke-width", value }),
    end: (commit) => options.end(commit),
  });

  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * surface.clientWidth) / rect.width,
      y: ((event.clientY - rect.top) * surface.clientHeight) / rect.height,
    };
  }

  function finish(commit: boolean): void {
    field.finish(commit);
    release();
    hovered = undefined;
  }

  function hit(point: Point): boolean {
    return (
      visible &&
      (containsFieldPoint(panel, point) ||
        (!!current?.popover && containsFieldPoint(current.popover, point)))
    );
  }

  function reveal(row: Rect): void {
    if (!current || !scroll?.maximum) return;
    offset = scrollToReveal(
      scroll.offset,
      row.y - clip.y + scroll.offset,
      row.height,
      clip.height,
    );
    update(current);
  }

  window.addEventListener("blur", () => finish(true), {
    signal: events.signal,
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && pressed) {
        event.preventDefault();
        release();
        hovered = undefined;
      }
    },
    { signal: events.signal },
  );

  function update(next: State): void {
    current = next;
    const indices = [...new Set(next.shapeIndices)].filter(
      (index) => Number.isInteger(index) && !!next.graphic.shapes[index],
    );
    const nextVisible =
      next.active &&
      indices.length > 0 &&
      next.panel.width > 0 &&
      next.header.height > 0;
    if (identity !== next.identity || !nextVisible) fills.clear();
    if (identity !== next.identity || !nextVisible || next.busy) finish(false);
    if (
      !nextVisible &&
      (accordion.content.contains(document.activeElement) ||
        document.activeElement === accordion.trigger)
    ) {
      if (next.active) surface.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    if (identity !== next.identity || !next.popover) offset = 0;
    identity = next.identity;
    selected = indices.map((index) => next.graphic.shapes[index]!);
    bounds = next.bounds;
    panel = next.panel;
    clip = next.clip;
    visible = nextVisible;
    disabled = next.busy || !visible || !accordion.expanded;
    semantics.hidden = !visible || !accordion.expanded;
    accordion.content.inert = !visible || !accordion.expanded;
    accordion.update(
      visible ? next.header : undefined,
      undefined,
      undefined,
      panel,
      next.popover,
    );
    scroll = next.popover
      ? layoutScrollContainer(clip, 112, offset)
      : undefined;
    let contentBounds = bounds;
    if (scroll) {
      offset = scroll.offset;
      contentBounds = {
        ...bounds,
        y: bounds.y - offset,
        height: scroll.contentHeight,
        width: Math.max(0, bounds.width - (scroll.track ? 12 : 0)),
      };
    }
    const resolved = layout(
      column(
        [
          box("fill", { width: "fill", height: 32 }),
          box("stroke", { width: "fill", height: 32 }),
          box("width", { width: "fill", height: 32 }),
        ],
        { width: "fill", height: "fill", gap: 8 },
      ),
      contentBounds,
    );
    rows = {
      fill: findLayout(resolved, "fill").bounds,
      stroke: findLayout(resolved, "stroke").bounds,
    };
    const scrollable = !!scroll?.maximum && clip.height >= 32 && clip.width > 0;
    for (const [target, input] of checkboxes) {
      const available = scrollable || fieldFitsClip(rows[target], clip);
      const checked = state(target);
      input.disabled = disabled || !available;
      input.hidden = !visible || !accordion.expanded || !available;
      input.checked = checked === true;
      input.indeterminate = checked === "mixed";
    }
    const widths = selected.map(
      (shape) => (shape.stroke ?? shape.disabledStroke)?.width ?? 2,
    );
    const value = widths[0] ?? 2;
    const mixed = widths.some((width) => width !== value);
    const widthRow = findLayout(resolved, "width").bounds;
    field.update(
      value,
      layoutNumericField(widthRow),
      next.popover ? clip : bounds,
      disabled ||
        (!scrollable && !fieldFitsClip(widthRow, clip)) ||
        state("stroke") !== true,
      visible && accordion.expanded ? identity : undefined,
      mixed ? "Mixed" : undefined,
    );
  }

  return {
    trigger: accordion.trigger,
    get expanded(): boolean {
      return accordion.expanded;
    },
    get expansion(): number {
      return accordion.expansion;
    },
    get pointerId(): number | undefined {
      return field.pointerId ?? pressed?.pointerId;
    },
    update,
    hit,
    clearHover(): void {
      hovered = undefined;
      field.clearHover();
    },
    finish,
    handlePointer(event: PointerEvent): boolean {
      if (field.pointerId !== undefined) {
        if (
          event.type === "pointercancel" &&
          field.pointerId === event.pointerId
        ) {
          field.finish(false);
          return true;
        }
        return field.handlePointer(event);
      }
      if (pressed && pressed.pointerId !== event.pointerId) return true;
      if (
        event.type === "pointercancel" ||
        event.type === "lostpointercapture"
      ) {
        if (!pressed) return false;
        release();
        hovered = undefined;
        return true;
      }
      const point = pointFromEvent(event);
      const inside = hit(point);
      if (current && scroll?.track && scroll.thumb) {
        const thumbGrab = scrollbarGrab(scroll, point);
        if (
          event.type === "pointerdown" &&
          event.isPrimary &&
          event.button === 0 &&
          thumbGrab !== undefined
        ) {
          event.preventDefault();
          pressed = { pointerId: event.pointerId, thumbGrab };
          surface.setPointerCapture(event.pointerId);
        }
        if (pressed?.thumbGrab !== undefined) {
          offset = scrollOffsetFromThumb(scroll, point.y - pressed.thumbGrab);
          if (event.type === "pointerup") release();
          update(current);
          return true;
        }
      }
      const insideBody =
        inside && accordion.expanded && containsFieldPoint(clip, point);
      const target = insideBody
        ? (["fill", "stroke"] as const).find(
            (candidate) =>
              fieldFitsClip(rows[candidate], clip) &&
              containsFieldPoint(rows[candidate], point),
          )
        : undefined;
      hovered = target;
      if (pressed && event.type === "pointerup") {
        const chosen = pressed.target === target ? target : undefined;
        release();
        if (chosen) setEnabled(chosen, state(chosen) !== true);
        return true;
      }
      if (pressed && event.type === "pointermove" && !(event.buttons & 1)) {
        release();
        return true;
      }
      if (pressed) return true;
      if (insideBody && field.handlePointer(event)) return true;
      field.clearHover();
      if (inside)
        surface.style.cursor = target && !disabled ? "pointer" : "default";
      if (event.type === "pointerdown" && inside) {
        if (
          event.target instanceof Element &&
          accordion.trigger.contains(event.target)
        )
          return true;
        event.preventDefault();
        if (event.isPrimary && event.button === 0 && !disabled && target) {
          checkboxes.get(target)!.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, target };
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      return inside;
    },
    handleWheel(event: WheelEvent): boolean {
      if (
        !current?.popover ||
        !scroll ||
        !containsFieldPoint(current.popover, pointFromEvent(event))
      )
        return false;
      offset +=
        event.deltaY *
        (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? clip.height : 1);
      update(current);
      return true;
    },
    get overlay(): UiOverlay {
      if (!visible) return EMPTY;
      const background = accordion.layer;
      if (accordion.expansion === 0) return background;
      const rectangles: UiOverlay["rectangles"][number][] = [];
      const labels: UiOverlay["labels"][number][] = [];
      const icons: UiOverlay["icons"][number][] = [];
      for (const target of ["fill", "stroke"] as const) {
        const input = checkboxes.get(target)!;
        const checkbox = renderCheckbox(
          {
            id: `icon-path-${target}-box`,
            bounds: rows[target],
            label: target === "fill" ? "Fill" : "Stroke",
            motion: fills,
          },
          {
            checked: state(target),
            disabled,
            hovered: hovered === target,
            focused: input.matches(":focus-visible"),
            pressed:
              (hovered === target && pressed?.target === target) ||
              input.matches(":active"),
          },
        );
        rectangles.push(...checkbox.rectangles);
        labels.push(...checkbox.labels);
        icons.push(...checkbox.icons);
      }
      rectangles.push(
        ...renderScrollbar(
          "icon-path-scrollbar",
          scroll,
          themeColor("text-muted"),
        ),
      );
      return {
        ...background,
        layers: clipUiLayers(
          [{ rectangles, labels, icons }, ...uiLayers(field.overlay)],
          clip,
          accordion.expanded,
        ),
      };
    },
    destroy(): void {
      events.abort();
      finish(false);
      fills.clear();
      field.destroy();
      accordion.destroy();
    },
  };
}
