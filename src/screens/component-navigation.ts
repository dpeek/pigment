import type { Point, Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import type { IconId } from "../icons/index.ts";
import type { UiOverlay } from "../ui.ts";
import { containsPoint } from "../ui/action-toolbar-layout.ts";
import { createSelect } from "../ui/select.ts";
import { positionPreviewElement } from "./preview-selects.ts";

export const componentPageNames = {
  typography: "Typography",
  button: "Button",
  select: "Select",
  "select-v2": "Select V2",
  accordion: "Accordion",
  "numeric-field": "Numeric Field",
} as const;
export type ComponentPage = keyof typeof componentPageNames;
const pages = Object.keys(componentPageNames) as ComponentPage[];
const pageIcons: Record<ComponentPage, IconId> = {
  typography: "case-sensitive",
  button: "square-mouse-pointer",
  select: "chevrons-up-down",
  "select-v2": "chevrons-up-down",
  accordion: "list-collapse",
  "numeric-field": "hash",
};

/** The current component name doubles as the page selector above the specimen. */
export function createComponentNavigation(
  surface: HTMLElement,
  select: (page: ComponentPage) => void,
  motion?: Motion,
) {
  const events = new AbortController();
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "Component catalog");
  nav.style.cssText =
    "position:absolute;pointer-events:auto;touch-action:none;z-index:3";
  nav.hidden = true;
  surface.append(nav);
  let placement: Rect | undefined;
  let popupViewport: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let released:
    { pointerId: number; clientX: number; clientY: number } | undefined;
  const picker = createSelect(surface, {
    id: "component-page-picker",
    label: "Component",
    semanticParent: nav,
    options: pages.map((page) => ({
      value: page,
      label: componentPageNames[page],
      icon: pageIcons[page],
    })),
    popupViewport: () => popupViewport,
    motion,
    onChange: select,
  });
  const popupHit = document.createElement("div");
  popupHit.setAttribute("aria-hidden", "true");
  popupHit.style.cssText =
    "position:absolute;pointer-events:auto;touch-action:none";
  popupHit.hidden = true;
  nav.append(popupHit);
  function syncPopupHit() {
    const bounds = picker.popupBounds;
    popupHit.hidden = !bounds;
    if (bounds && placement)
      positionPreviewElement(popupHit, bounds, placement);
  }
  function pointFromEvent(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
    };
  }
  function pointer(event: PointerEvent) {
    if (event.type === "pointerdown") released = undefined;
    if (!placement) return;
    const point = pointFromEvent(event);
    const captured = picker.pointerId !== undefined;
    if (!captured && !picker.hit(point)) {
      picker.clearHover();
      if (event.type === "pointerdown" && picker.isOpen) {
        picker.close();
        syncPopupHit();
      }
      return;
    }
    if (captured && event.type === "pointerup")
      released = {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
      };
    if (picker.handlePointer(event)) {
      event.stopImmediatePropagation();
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
      if (!placement) return;
      if (
        picker.handleWheel(event) ||
        containsPoint(placement, pointFromEvent(event))
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (picker.isOpen) picker.close();
      syncPopupHit();
    },
    { capture: true, passive: false, signal: events.signal },
  );
  surface.addEventListener("pointerleave", picker.clearHover, {
    signal: events.signal,
  });
  for (const type of ["keydown", "pointerdown", "blur"] as const)
    window.addEventListener(type, syncPopupHit, { signal: events.signal });
  picker.trigger.addEventListener("click", syncPopupHit, {
    signal: events.signal,
  });
  picker.trigger.addEventListener("blur", syncPopupHit, {
    signal: events.signal,
  });

  return {
    update(
      bounds: Rect,
      page: ComponentPage,
      active: boolean,
      viewport: Rect,
    ): void {
      popupViewport = viewport;
      const visible = active && bounds.width > 0 && bounds.height > 0;
      placement = visible ? bounds : undefined;
      nav.hidden = !visible;
      nav.inert = !visible;
      if (visible) positionPreviewElement(nav, bounds);
      else released = undefined;
      picker.update(page, placement, !visible);
      syncPopupHit();
    },
    get overlay(): UiOverlay {
      return {
        rectangles: [],
        labels: [],
        icons: [],
        layers: [...picker.layers, ...picker.popupLayers],
      };
    },
    destroy(): void {
      events.abort();
      picker.destroy();
      nav.remove();
    },
  };
}
