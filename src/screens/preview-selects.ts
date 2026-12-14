import type { Motion } from "../core/motion.ts";
import { intersectRects, type Rect } from "../core/geometry.ts";
import type { UiLayer } from "../ui.ts";
import {
  containsFieldPoint,
  fieldFitsClip,
} from "../ui/numeric-field-layout.ts";
import {
  createSelect,
  type SelectBounds,
  type SelectFieldState,
  type SelectOption,
} from "../ui/select.ts";
import type { SelectInteraction } from "../ui/select-interaction.ts";
import type { ShapeLabel } from "../ui/text.ts";
import type { ControlLabelStyle } from "../ui/typography.ts";

type PreviewSelect<Value extends string> = {
  id: string;
  label: string;
  options: readonly SelectOption<Value>[];
  semanticParent?: HTMLElement;
  labelStyle?: ControlLabelStyle;
  cornerRadius?: number;
  showIcons?(): boolean;
  labelShaper?: () => ShapeLabel | undefined;
  pinned?: SelectFieldState;
  onChange?(value: Value): void;
  interaction?: SelectInteraction<Value>;
};

type FieldLayout<Value extends string> = {
  bounds: SelectBounds;
  value: Value;
  disabled?: boolean;
};

export function positionPreviewElement(
  element: HTMLElement,
  bounds: Rect,
  origin?: Rect,
): void {
  Object.assign(element.style, {
    left: `${bounds.x - (origin?.x ?? 0)}px`,
    top: `${bounds.y - (origin?.y ?? 0)}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
  });
}

/** Selects in a native-scrolling preview share one popup hit area above the scroll surface. */
export function createPreviewSelects<Value extends string>(
  surface: HTMLElement,
  group: HTMLElement,
  definitions: readonly PreviewSelect<Value>[],
  onReveal?: (bounds: Rect, clip: Rect) => void,
  motion?: Motion,
) {
  const events = new AbortController();
  let pane: Rect | undefined;
  let fieldClip: Rect;
  let released:
    { pointerId: number; clientX: number; clientY: number } | undefined;

  function reveal(index: number) {
    const bounds = fields[index].select.fieldBounds;
    if (pane && bounds && !fieldFitsClip(bounds, fieldClip))
      onReveal?.(bounds, fieldClip);
  }

  const fields = definitions.map(
    ({ pinned, semanticParent, interaction, ...config }, index) => {
      const select = createSelect(
        surface,
        {
          ...config,
          motion,
          semanticParent: semanticParent ?? group,
          popupViewport: () => pane!,
          onOpen() {
            for (const other of fields)
              if (other.select !== select && other.select.isOpen)
                other.select.close();
            reveal(index);
          },
        },
        interaction,
      );
      select.trigger.addEventListener("focus", () => reveal(index), {
        signal: events.signal,
      });
      return { select, pinned };
    },
  );

  // Closed fields use the pane's native scroll target. Only an open menu owns its touch gestures.
  const popupHit = document.createElement("div");
  popupHit.setAttribute("aria-hidden", "true");
  popupHit.style.cssText =
    "position:absolute;pointer-events:auto;touch-action:none;z-index:1";
  popupHit.hidden = true;
  group.append(popupHit);
  function syncPopupHit() {
    const bounds = fields.find(({ select }) => select.isOpen)?.select
      .popupBounds;
    if (popupHit.hidden === !!bounds) popupHit.hidden = !bounds;
    if (bounds && pane) positionPreviewElement(popupHit, bounds, pane);
  }

  function pointer(event: PointerEvent) {
    if (event.type === "pointerdown") released = undefined;
    if (!pane) return;
    const surfaceBounds = surface.getBoundingClientRect();
    const point = {
      x:
        ((event.clientX - surfaceBounds.left) * surface.clientWidth) /
        surfaceBounds.width,
      y:
        ((event.clientY - surfaceBounds.top) * surface.clientHeight) /
        surfaceBounds.height,
    };
    const inPane = containsFieldPoint(pane, point),
      inFields = containsFieldPoint(fieldClip, point);
    const captured = fields.find(
      ({ select }) => select.pointerId !== undefined,
    );
    const field =
      captured ??
      (inPane
        ? fields.find(({ select }) => select.hitPopup(point))
        : undefined) ??
      (inFields
        ? fields.find(
            ({ select }) => !select.trigger.disabled && select.hit(point),
          )
        : undefined);
    for (const other of fields) if (other !== field) other.select.clearHover();
    if (!field) {
      surface.style.cursor = "";
      return;
    }
    if (
      captured?.select.pointerId === event.pointerId &&
      event.type === "pointerup"
    ) {
      released = {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
      };
      if (!inPane || (!inFields && !captured.select.hitPopup(point))) {
        captured.select.close();
        event.stopPropagation();
        syncPopupHit();
        return;
      }
    }
    const handled = field.select.handlePointer(event);
    if (handled) {
      event.stopPropagation();
      syncPopupHit();
    }
  }
  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const) {
    surface.addEventListener(type, pointer, {
      capture: true,
      signal: events.signal,
    });
  }
  surface.addEventListener(
    "pointerleave",
    () => {
      if (!pane) return;
      for (const { select } of fields) select.clearHover();
      surface.style.cursor = "";
    },
    { signal: events.signal },
  );
  // A trailing touch click can hit the control exposed when its covering popup closes.
  surface.addEventListener(
    "click",
    (event) => {
      if (!released || !event.detail) return;
      const sameGesture =
        event.pointerId === released.pointerId ||
        (Math.abs(event.clientX - released.clientX) <= 1 &&
          Math.abs(event.clientY - released.clientY) <= 1);
      released = undefined;
      if (sameGesture) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    { capture: true, signal: events.signal },
  );
  surface.addEventListener(
    "wheel",
    (event) => {
      const open = fields.find(({ select }) => select.isOpen)?.select;
      if (!open) return;
      if (open.handleWheel(event)) event.stopPropagation();
      else open.close();
      syncPopupHit();
    },
    { capture: true, passive: false, signal: events.signal },
  );

  return {
    update(
      viewport: Rect,
      clip: Rect,
      layouts: readonly FieldLayout<Value>[],
      active: boolean,
    ) {
      const visible = active && viewport.width > 0 && viewport.height > 0;
      if (pane && !visible) {
        surface.style.cursor = "";
        released = undefined;
      }
      pane = visible ? viewport : undefined;
      fieldClip = clip;
      for (const [index, field] of fields.entries()) {
        const { bounds, value, disabled } = layouts[index];
        const collapsed = bounds.width !== undefined && bounds.width <= 0;
        field.select.update(
          value,
          visible ? bounds : undefined,
          !visible || collapsed || disabled,
        );
        const fieldBounds = field.select.fieldBounds;
        if (!fieldBounds || !intersectRects(fieldBounds, clip)) {
          if (field.select.isOpen) field.select.close();
          field.select.clearHover();
        }
      }
      syncPopupHit();
    },
    get hasFocus() {
      return fields.some(
        ({ select }) => select.trigger === document.activeElement,
      );
    },
    get popupBounds() {
      return fields.find(({ select }) => select.isOpen)?.select.popupBounds;
    },
    close() {
      for (const { select } of fields) select.close();
      syncPopupHit();
    },
    get layers(): UiLayer[] {
      if (!pane) return [];
      syncPopupHit();
      const layers: UiLayer[] = [];
      for (const { select, pinned } of fields) {
        layers.push(...select.fieldLayers(pinned, fieldClip));
      }
      const popup = fields.find(({ select }) => select.isOpen)?.select;
      for (const layer of popup?.popupLayers ?? [])
        layers.push({ ...layer, clip: layer.clip ?? pane });
      return layers;
    },
    destroy() {
      events.abort();
      for (const { select } of fields) select.destroy();
      popupHit.remove();
    },
  };
}
