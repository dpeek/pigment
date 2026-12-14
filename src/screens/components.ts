import { layoutComponentWorkspace } from "../app-layout.ts";
import type { Motion } from "../core/motion.ts";
import type { Scene } from "../scene.ts";
import { themeColor } from "../theme.ts";
import { uiLayers, type UiOverlay } from "../ui.ts";
import { containsPoint } from "../ui/action-toolbar-layout.ts";
import type { ScrollContainer } from "../ui/scroll-container.ts";
import { createAccordionPreview } from "./accordion-preview.ts";
import { createButtonPreview } from "./button-preview.ts";
import { createComponentNavigation } from "./component-navigation.ts";
import type { ComponentPage } from "./component-navigation.ts";
import { createExpandingSelectPreview } from "./expanding-select-preview.ts";
import { createNumericFieldPreview } from "./numeric-field-preview.ts";
import { createSelectPreview } from "./select-preview.ts";
import { createTypographyPreview } from "./typography-preview.ts";

type ComponentPreview = {
  readonly overlay: UiOverlay;
  readonly scroll: ScrollContainer;
  readonly hasFocus?: boolean;
  scrollTo(offset: number): void;
  setActive(active: boolean): void;
  destroy(): void;
};

/** The page selector stays in place while the selected preview scrolls. */
export function createComponentsScreen(
  surface: HTMLElement,
  onPageChange?: (page: ComponentPage) => void,
  motion?: Motion,
  historyToolbarTop?: () => number | undefined,
) {
  const events = new AbortController();
  const scene: Scene = {
    background: { type: "solid", color: themeColor("canvas-background") },
    children: [],
  };
  const workspace = () =>
    layoutComponentWorkspace(surface.clientWidth, surface.clientHeight);
  let page: ComponentPage = "button";
  let active = false;
  let pan: { pointerId: number; lastY: number } | undefined;

  const navigation = createComponentNavigation(
    surface,
    (next) => {
      if (page === next) return;
      setPage(next);
      onPageChange?.(next);
    },
    motion,
  );
  const viewport = () => {
    const preview = workspace().preview;
    const bottom = historyToolbarTop?.();
    return bottom === undefined
      ? preview
      : {
          ...preview,
          height: Math.max(0, Math.min(preview.height, bottom - preview.y)),
        };
  };
  const previews: Record<ComponentPage, ComponentPreview> = {
    button: createButtonPreview(surface, viewport, motion),
    typography: createTypographyPreview(surface, viewport),
    select: createSelectPreview(surface, viewport, motion),
    "select-v2": createExpandingSelectPreview(surface, viewport, motion),
    "numeric-field": createNumericFieldPreview(surface, viewport, motion),
    accordion: createAccordionPreview(surface, viewport, motion),
  };
  function syncNavigation() {
    const { navigation: bounds, navigationViewport } = workspace();
    navigation.update(bounds, page, active, navigationViewport);
  }
  function syncPage() {
    syncNavigation();
    previews[page].setActive(active);
    surface.dataset.componentPage = page;
  }
  function setPage(next: ComponentPage) {
    if (page === next) return;
    finishPan();
    const restoreFocus = previews[page].hasFocus;
    previews[page].setActive(false);
    page = next;
    syncPage();
    if (active && restoreFocus) surface.focus({ preventScroll: true });
  }
  function surfacePoint(event: MouseEvent) {
    const bounds = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
    };
  }
  function finishPan() {
    const previous = pan;
    pan = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
  }
  surface.addEventListener(
    "pointerdown",
    (event) => {
      if (
        !active ||
        event.defaultPrevented ||
        event.button !== 0 ||
        (event.target instanceof Element &&
          event.target.closest("button,select,nav"))
      )
        return;
      surface.focus({ preventScroll: true });
      if (event.pointerType !== "touch" || !event.isPrimary || pan) return;
      const point = surfacePoint(event);
      if (
        !containsPoint(viewport(), point) ||
        previews[page].scroll.maximum <= 0
      )
        return;
      pan = { pointerId: event.pointerId, lastY: point.y };
      surface.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "pointermove",
    (event) => {
      if (pan?.pointerId !== event.pointerId) return;
      const y = surfacePoint(event).y;
      const delta = pan.lastY - y;
      pan.lastY = y;
      if (delta) previews[page].scrollTo(previews[page].scroll.offset + delta);
    },
    { signal: events.signal },
  );
  for (const type of [
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const) {
    surface.addEventListener(
      type,
      (event) => {
        if (pan?.pointerId === event.pointerId) finishPan();
      },
      { signal: events.signal },
    );
  }
  window.addEventListener("blur", finishPan, { signal: events.signal });
  surface.addEventListener(
    "wheel",
    (event) => {
      if (!active || event.defaultPrevented) return;
      if (!containsPoint(viewport(), surfacePoint(event))) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) return;
      const current = previews[page].scroll;
      previews[page].scrollTo(
        current.offset +
          event.deltaY *
            (event.deltaMode === 1
              ? 16
              : event.deltaMode === 2
                ? current.viewport.height
                : 1),
      );
    },
    { signal: events.signal, passive: false },
  );
  surface.addEventListener(
    "keydown",
    (event) => {
      if (
        !active ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        (event.target instanceof Element &&
          event.target.closest("button,select"))
      )
        return;
      const current = previews[page].scroll;
      const distance = Math.max(1, current.viewport.height - 40);
      let offset = current.offset;
      if (event.key === "Home") offset = 0;
      else if (event.key === "End") offset = current.maximum;
      else if (
        event.key === "PageDown" ||
        (event.key === " " && !event.shiftKey)
      )
        offset += distance;
      else if (event.key === "PageUp" || (event.key === " " && event.shiftKey))
        offset -= distance;
      else if (event.key === "ArrowDown") offset += 40;
      else if (event.key === "ArrowUp") offset -= 40;
      else return;
      event.preventDefault();
      previews[page].scrollTo(offset);
    },
    { signal: events.signal },
  );

  syncPage();
  return {
    scene,
    setPage,
    setActive(value: boolean) {
      if (!value) finishPan();
      active = value;
      syncPage();
    },
    get overlay(): UiOverlay {
      syncNavigation();
      const preview = previews[page].overlay;
      return {
        ...preview,
        layers: [...(preview.layers ?? []), ...uiLayers(navigation.overlay)],
      };
    },
    destroy() {
      finishPan();
      events.abort();
      navigation.destroy();
      for (const preview of Object.values(previews)) preview.destroy();
    },
  };
}
