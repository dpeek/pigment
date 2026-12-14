import type { Scene } from "../scene";
import { appNavigationContentBounds } from "../app-layout.ts";
import type { Motion } from "../core/motion.ts";
import type { UiIcon, TextLabel, UiOverlay } from "../ui";
import { iconIds, type IconId } from "../icons/index.ts";
import { renderIconTile } from "../ui/icon-tile";
import { createInteractionFills } from "../ui/interaction-fill.ts";
import { layoutIconCatalog } from "./icon-catalog-layout";
import type { CatalogCell, IconCatalogLayout } from "./icon-catalog-layout";
import { themeColor } from "../theme.ts";
import { createPreviewScroller } from "./preview-scroller.ts";

const BACKGROUND = themeColor("canvas-background");

/** Native card hit areas share the layout used to render each editable catalog icon. */
export function createIconCatalog(
  surface: HTMLElement,
  openIcon: (id: IconId) => void,
  icons: readonly IconId[] = iconIds,
  motion?: Motion,
) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  const scene: Scene = {
    background: { type: "solid", color: BACKGROUND },
    children: [],
  };
  let active = false;
  let hovered: IconId | undefined;
  let focused: IconId | undefined;
  const buttons = new Map<IconId, HTMLButtonElement>();
  const scroller = createPreviewScroller(
    "icon-catalog-scroll",
    "Icon catalog",
    { scrollbarId: "catalog-scrollbar" },
  );
  const { element } = scroller;
  const list = document.createElement("ul");
  list.id = "icon-catalog-list";
  list.setAttribute("aria-label", "Icons");
  list.style.cssText =
    "position:absolute;top:0;left:0;margin:0;padding:0;list-style:none;pointer-events:none";
  for (const icon of icons) {
    const item = document.createElement("li");
    item.dataset.iconId = icon;
    const button = document.createElement("button");
    button.id = `catalog-icon-${icon}`;
    button.type = "button";
    button.disabled = true;
    button.setAttribute("aria-label", `Edit ${icon}`);
    button.style.cssText =
      "position:absolute;border:0;padding:0;margin:0;background:transparent;color:transparent;outline:none;border-radius:12px;cursor:pointer;pointer-events:auto";
    const label = document.createElement("span");
    label.className = "visually-hidden";
    label.textContent = icon;
    button.append(label);
    item.append(button);
    list.append(item);
    buttons.set(icon, button);
    button.addEventListener(
      "click",
      () => {
        if (active) openIcon(icon);
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "pointerenter",
      () => {
        if (active) hovered = icon;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "pointerleave",
      () => {
        if (hovered === icon) hovered = undefined;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "focus",
      () => {
        if (!active) return;
        focused = icon;
        const current = currentLayout();
        const cell = current.cells[icons.indexOf(icon)];
        const viewport = current.scroll.viewport;
        if (cell.bounds.y < viewport.y)
          element.scrollTop =
            current.scroll.offset + cell.bounds.y - viewport.y;
        else if (
          cell.bounds.y + cell.bounds.height >
          viewport.y + viewport.height
        ) {
          element.scrollTop =
            current.scroll.offset +
            cell.bounds.y +
            cell.bounds.height -
            viewport.y -
            viewport.height;
        }
        currentLayout();
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "blur",
      () => {
        if (focused === icon) focused = undefined;
      },
      { signal: events.signal },
    );
  }
  element.append(list);
  surface.append(element);

  let cachedLayout: IconCatalogLayout | undefined;
  let visibleCells: CatalogCell[] = [];
  function currentLayout() {
    const width = surface.clientWidth,
      height = surface.clientHeight;
    const viewport = scroller.viewport(
      appNavigationContentBounds(width, height),
    );
    const offset = element.scrollTop || 0;
    const previous = cachedLayout?.scroll;
    const sameViewport =
      previous &&
      previous.viewport.x === viewport.x &&
      previous.viewport.y === viewport.y &&
      previous.viewport.width === viewport.width &&
      previous.viewport.height === viewport.height;
    if (cachedLayout && sameViewport && previous.offset === offset)
      return cachedLayout;
    const result = layoutIconCatalog(width, height, icons.length, offset);
    cachedLayout = result;
    scroller.update(result.scroll);
    surface.dataset.scrollOffset = String(result.scroll.offset);
    surface.dataset.columns = String(result.columns);
    visibleCells = result.cells.filter(
      ({ bounds }) =>
        bounds.width > 0 &&
        viewport.height > 0 &&
        bounds.y + bounds.height > viewport.y &&
        bounds.y < viewport.y + viewport.height,
    );
    fills.retain(
      new Set(visibleCells.map(({ index }) => `catalog-${icons[index]}`)),
    );
    if (!sameViewport) {
      list.style.width = `${viewport.width}px`;
      list.style.height = `${result.scroll.contentHeight}px`;
      for (const cell of result.cells) {
        const button = buttons.get(icons[cell.index])!;
        button.style.left = `${cell.bounds.x - viewport.x}px`;
        button.style.top = `${cell.bounds.y - viewport.y + result.scroll.offset}px`;
        button.style.width = `${cell.bounds.width}px`;
        button.style.height = `${cell.bounds.height}px`;
      }
    }
    return result;
  }

  surface.addEventListener(
    "pointerdown",
    (event) => {
      if (
        active &&
        event.button === 0 &&
        !(event.target instanceof Element && event.target.closest("button"))
      ) {
        surface.focus({ preventScroll: true });
      }
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "wheel",
    (event) => {
      if (!active) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) return;
      const current = currentLayout();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? current.scroll.viewport.height
            : 1;
      element.scrollTop = current.scroll.offset + event.deltaY * unit;
      currentLayout();
    },
    { signal: events.signal, passive: false },
  );
  element.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    },
    { signal: events.signal, passive: false },
  );
  function keydown(event: KeyboardEvent) {
    if (
      !active ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const current = currentLayout();
    const button =
      event.target instanceof Element ? event.target.closest("button") : null;
    if (button && event.key === " ") return; // Keep native Space activation.
    if (
      button &&
      focused &&
      [
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
      ].includes(event.key)
    ) {
      const index = icons.indexOf(focused);
      const step =
        event.key === "ArrowLeft"
          ? -1
          : event.key === "ArrowRight"
            ? 1
            : event.key === "ArrowUp"
              ? -current.columns
              : current.columns;
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? icons.length - 1
            : Math.max(0, Math.min(icons.length - 1, index + step));
      event.preventDefault();
      buttons.get(icons[next])?.focus({ preventScroll: true });
      return;
    }
    const page = Math.max(1, current.scroll.viewport.height - 40);
    let offset = current.scroll.offset;
    if (event.key === "Home") offset = 0;
    else if (event.key === "End") offset = current.scroll.maximum;
    else if (event.key === "PageDown" || (event.key === " " && !event.shiftKey))
      offset += page;
    else if (event.key === "PageUp" || (event.key === " " && event.shiftKey))
      offset -= page;
    else if (event.key === "ArrowDown") offset += 40;
    else if (event.key === "ArrowUp") offset -= 40;
    else return;
    event.preventDefault();
    element.scrollTop = offset;
    currentLayout();
  }
  surface.addEventListener("keydown", keydown, { signal: events.signal });
  element.addEventListener("keydown", keydown, { signal: events.signal });

  return {
    scene,
    get overlay(): UiOverlay {
      const current = currentLayout();
      const rectangles: UiOverlay["rectangles"][number][] = [];
      const renderedIcons: UiIcon[] = [];
      const labels: TextLabel[] = [];
      for (const cell of visibleCells) {
        const icon = icons[cell.index];
        const button = buttons.get(icon)!;
        const tile = renderIconTile(icon, cell, {
          id: `catalog-${icon}`,
          hovered: hovered === icon,
          pressed: active && button.matches(":active"),
          focused: focused === icon && button.matches(":focus-visible"),
          fills: active ? fills : undefined,
        });
        rectangles.push(...tile.rectangles);
        renderedIcons.push(...tile.icons);
        labels.push(...tile.labels);
      }
      const scrollbar = scroller.layer();
      return {
        rectangles,
        icons: renderedIcons,
        labels,
        clip: current.scroll.viewport,
        layers: scrollbar ? [scrollbar] : [],
      };
    },
    setActive(next: boolean) {
      active = next;
      element.hidden = !active;
      for (const button of buttons.values()) button.disabled = !active;
      if (!active) {
        scroller.cancelDrag();
        fills.clear();
        hovered = undefined;
        focused = undefined;
      } else currentLayout();
    },
    destroy() {
      fills.clear();
      events.abort();
      scroller.destroy();
    },
  };
}
