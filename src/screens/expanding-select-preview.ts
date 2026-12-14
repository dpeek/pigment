import { componentPreviewContent } from "../app-layout.ts";
import { intersectRects, type Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import { themeColor } from "../theme.ts";
import {
  UI_SHADOWS,
  type UiLayer,
  type UiOverlay,
  type UiRect,
} from "../ui.ts";
import { focusOutline } from "../ui/focus-ring.ts";
import {
  layoutListRowContent,
  resolveListRowSize,
} from "../ui/list-row-layout.ts";
import {
  clampScrollOffset,
  layoutScrollContainer,
  scrollOffsetFromThumb,
  scrollTrackWidth,
  type ScrollContainer,
} from "../ui/scroll-container.ts";
import { fitLabel, measureText } from "../ui/text.ts";
import { createPreviewScroller } from "./preview-scroller.ts";
import { positionPreviewElement } from "./preview-selects.ts";

const id = "select-v2-sample";
const values = [
  "Thin",
  "Extra Light",
  "Light",
  "Regular",
  "Medium",
  "Semibold",
  "Bold",
  "Extra Bold",
  "Black",
] as const;
const initialSelection = values.indexOf("Regular");
const expansionDuration = 160;
const highlightTravelDuration = 150;
const menuPadding = 4;

/** The trigger becomes the glass highlight as the panel opens behind it. */
export function createExpandingSelectPreview(
  surface: HTMLElement,
  viewportBounds: () => Rect,
  motion?: Motion,
) {
  const events = new AbortController();
  const { signal } = events;
  const progress = motion?.scalar(0);
  const alignment = motion?.scalar(initialSelection);
  const highlightPosition = motion?.scalar(initialSelection);
  const scroller = createPreviewScroller(
    "select-v2-preview-scroll",
    "Select V2 preview",
  );
  const { element } = scroller;
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.id = id;
  trigger.style.cssText = "position:absolute;opacity:0;cursor:pointer";
  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-label", "Font weight");
  trigger.setAttribute("aria-expanded", "false");

  const list = document.createElement("div");
  list.id = `${id}-listbox`;
  list.style.cssText =
    "position:absolute;overflow:hidden;overscroll-behavior:contain;overflow-anchor:none;cursor:pointer;user-select:none";
  list.style.scrollbarWidth = "none";
  list.tabIndex = -1;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Font weight");
  list.hidden = true;
  trigger.setAttribute("aria-controls", list.id);
  const backgroundHit = document.createElement("div");
  backgroundHit.id = `${id}-background-hit`;
  backgroundHit.setAttribute("aria-hidden", "true");
  backgroundHit.style.position = "absolute";
  backgroundHit.hidden = true;
  const scrollTrack = document.createElement("div");
  scrollTrack.id = `${id}-scroll-track`;
  scrollTrack.setAttribute("aria-hidden", "true");
  scrollTrack.style.cssText =
    "position:absolute;touch-action:none;cursor:default";
  scrollTrack.hidden = true;

  let selected = initialSelection;
  let highlighted = selected;
  let openingSelection = selected;
  let paintedAlignment = selected;
  let open = false;
  let keyboardPadding = false;
  let nativeScroll = false;
  let keyboardNavigation = false;
  let rowScroll: ScrollContainer | undefined;
  let drag:
    | {
        pointerId: number;
        scroll: ScrollContainer;
        grab: number;
        top: number;
        scale: number;
        offset: number;
      }
    | undefined;
  const options = values.map((label, index) => {
    const option = document.createElement("div");
    option.id = `${id}-option-${index}`;
    option.setAttribute("role", "option");
    option.textContent = label;
    option.style.cssText = "position:absolute;left:0;right:0;opacity:0";
    option.addEventListener(
      "pointermove",
      (event) => {
        if (open && event.pointerType !== "touch") moveHighlight(index, false);
      },
      { signal },
    );
    option.addEventListener(
      "click",
      () => {
        if (open) commit(index);
      },
      { signal },
    );
    list.append(option);
    return option;
  });
  const listExtent = document.createElement("div");
  listExtent.setAttribute("aria-hidden", "true");
  listExtent.style.cssText =
    "position:absolute;top:0;left:0;width:1px;pointer-events:none";
  list.append(listExtent);
  element.append(trigger, backgroundHit, list, scrollTrack);
  surface.append(element);

  function syncSelection() {
    trigger.textContent = values[selected];
    options.forEach((option, index) =>
      option.setAttribute("aria-selected", String(index === selected)),
    );
  }
  function highlight(index: number) {
    highlighted = Math.max(0, Math.min(options.length - 1, index));
    trigger.setAttribute("aria-activedescendant", options[highlighted].id);
  }
  function moveHighlight(index: number, keyboard: boolean) {
    if (highlighted === index && keyboardNavigation === keyboard) return;
    highlight(index);
    if (keyboard) {
      if (!keyboardNavigation) alignment?.to(paintedAlignment, 0);
      alignment?.to(highlighted, highlightTravelDuration);
      keyboardPadding = true;
    } else {
      releaseKeyboard();
      highlightPosition?.to(highlighted, highlightTravelDuration);
    }
    keyboardNavigation = keyboard;
  }
  function releaseKeyboard() {
    if (!keyboardNavigation) return;
    alignment?.to(paintedAlignment, 0);
    highlightPosition?.to(paintedAlignment, 0);
    keyboardNavigation = false;
  }
  function setOpen(next: boolean, duration = expansionDuration) {
    if (next && !progress?.value) {
      openingSelection = selected;
      keyboardPadding = false;
    }
    // Collapse from the displayed scroll position, bringing the chosen row back to the trigger.
    releaseKeyboard();
    if (!next) alignment?.to(paintedAlignment, 0);
    alignment?.to(selected, duration);
    open = next;
    nativeScroll = false;
    progress?.to(Number(next), duration);
    trigger.setAttribute("aria-expanded", String(next));
    list.hidden = backgroundHit.hidden = !next;
    if (!next) {
      endDrag();
      scrollTrack.hidden = true;
      rowScroll = undefined;
    }
    if (next) {
      highlight(selected);
      highlightPosition?.to(selected, 0);
    } else {
      highlightPosition?.to(selected, duration);
      trigger.removeAttribute("aria-activedescendant");
    }
  }
  function commit(index: number) {
    selected = index;
    syncSelection();
    setOpen(false);
    trigger.focus({ preventScroll: true });
  }

  syncSelection();
  trigger.addEventListener(
    "click",
    () => {
      trigger.focus({ preventScroll: true });
      setOpen(!open);
    },
    { signal },
  );
  trigger.addEventListener(
    "blur",
    () => {
      if (open) setOpen(false);
    },
    { signal },
  );
  // Pointer interaction with the list keeps keyboard focus on the combobox.
  list.addEventListener("mousedown", (event) => event.preventDefault(), {
    signal,
  });
  backgroundHit.addEventListener(
    "mousedown",
    (event) => event.preventDefault(),
    { signal },
  );
  function resumeNativeScroll() {
    if (!keyboardNavigation) return;
    releaseKeyboard();
    highlight(Math.round(paintedAlignment));
    highlightPosition?.to(highlighted, highlightTravelDuration);
  }
  list.addEventListener("wheel", resumeNativeScroll, { passive: true, signal });
  list.addEventListener("pointerdown", resumeNativeScroll, { signal });
  function endDrag() {
    const previous = drag;
    drag = undefined;
    if (previous && scrollTrack.hasPointerCapture(previous.pointerId))
      scrollTrack.releasePointerCapture(previous.pointerId);
  }
  function dragThumb(clientY: number) {
    if (!drag) return;
    const position =
      (clientY - drag.top) * drag.scale + drag.scroll.viewport.y - drag.grab;
    list.scrollTop = drag.offset + scrollOffsetFromThumb(drag.scroll, position);
  }
  scrollTrack.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || drag || !rowScroll?.track || !rowScroll.thumb)
        return;
      const bounds = scrollTrack.getBoundingClientRect();
      if (bounds.height <= 0) return;
      resumeNativeScroll();
      const scale = rowScroll.track.height / bounds.height;
      const y = (event.clientY - bounds.top) * scale + rowScroll.track.y;
      const { thumb } = rowScroll;
      const grab =
        y >= thumb.y && y < thumb.y + thumb.height
          ? y - thumb.y
          : thumb.height / 2;
      // Keep the drag mapping at its starting geometry while the trimmed panel follows the rows.
      drag = {
        pointerId: event.pointerId,
        scroll: rowScroll,
        grab,
        top: bounds.top,
        scale,
        offset: list.scrollTop - rowScroll.offset,
      };
      scrollTrack.setPointerCapture(event.pointerId);
      event.preventDefault();
      dragThumb(event.clientY);
    },
    { signal },
  );
  scrollTrack.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerId === drag?.pointerId) dragThumb(event.clientY);
    },
    { signal },
  );
  for (const type of [
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const) {
    scrollTrack.addEventListener(
      type,
      (event) => {
        if (event.pointerId === drag?.pointerId) endDrag();
      },
      { signal },
    );
  }
  scrollTrack.addEventListener(
    "wheel",
    (event) => {
      if (!event.deltaY || event.ctrlKey || event.metaKey) return;
      resumeNativeScroll();
      list.scrollTop +=
        event.deltaY *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? list.clientHeight
            : 1);
      event.preventDefault();
    },
    { signal },
  );
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!open) return;
      const path = event.composedPath();
      if (
        !path.includes(trigger) &&
        !path.includes(list) &&
        !path.includes(backgroundHit) &&
        !path.includes(scrollTrack)
      )
        setOpen(false);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "blur",
    () => {
      if (open) setOpen(false);
    },
    { signal },
  );
  trigger.addEventListener(
    "keydown",
    (event) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const { key } = event;
      if (key === "Escape" && open) setOpen(false);
      else if ((key === "Enter" || key === " ") && open) commit(highlighted);
      else if (
        key === "Home" ||
        key === "End" ||
        key === "ArrowDown" ||
        key === "ArrowUp"
      ) {
        const wasOpen = open;
        if (!open) setOpen(true);
        let index = highlighted;
        if (key === "Home") index = 0;
        else if (key === "End") index = options.length - 1;
        else if (wasOpen) index += key === "ArrowDown" ? 1 : -1;
        moveHighlight(index, true);
      } else return;
      event.preventDefault();
    },
    { signal },
  );

  function current() {
    const pane = scroller.viewport(viewportBounds());
    const { left, margin, width } = componentPreviewContent(pane);
    const style = resolveListRowSize();
    const rowHeight = style.height;
    trigger.disabled = width <= 0 || pane.height <= 0;
    if (trigger.disabled && open) setOpen(false, 0);
    const expansion = progress?.value ?? Number(open);
    const gutter = Math.min(menuPadding, margin);
    const padding = gutter * expansion;
    const paddedWidth = (label: string) =>
      Math.ceil(measureText(label, style.font) + 2 * style.paddingX);
    const closedWidth = Math.min(width, paddedWidth(values[selected]));
    const widest = Math.max(...values.map(paddedWidth));
    const openWidth = Math.min(width, widest + scrollTrackWidth);
    const fieldWidth = closedWidth + (openWidth - closedWidth) * expansion;
    const rowsHeight = options.length * rowHeight;
    const otherRowsHeight = rowsHeight - rowHeight;
    const usableHeight = Math.max(0, pane.height - 2 * gutter);
    const rowSlots = Math.max(
      1,
      Math.min(2 * options.length - 1, Math.floor(usableHeight / rowHeight)),
    );
    const rowsAbove = Math.floor((rowSlots - 1) / 2);
    // Center the trigger on a row boundary so splitting the space cannot lose a whole option.
    const spareSpace = Math.max(
      0,
      Math.floor((usableHeight - rowSlots * rowHeight) / 2),
    );
    const fieldTop =
      gutter + rowsAbove * rowHeight + Math.min(margin - gutter, spareSpace);
    const scroll = layoutScrollContainer(
      pane,
      fieldTop + rowHeight + margin,
      element.scrollTop,
    );
    scroller.update(scroll);
    surface.dataset.scrollOffset = String(scroll.offset);

    const field = {
      x: left,
      y: pane.y + fieldTop - scroll.offset,
      width: fieldWidth,
      height: rowHeight,
    };
    const fitRows = (space: number) =>
      Math.max(0, Math.floor((space - gutter) / rowHeight) * rowHeight);
    const roomAbove = fitRows(field.y - pane.y);
    const roomBelow = fitRows(pane.y + pane.height - field.y - rowHeight);
    // Keyboard navigation can bring any option to the trigger, so both sides use the full available space.
    const above =
      Math.min(
        roomAbove,
        keyboardPadding ? otherRowsHeight : openingSelection * rowHeight,
      ) * expansion;
    const below =
      Math.min(
        roomBelow,
        keyboardPadding
          ? otherRowsHeight
          : otherRowsHeight - openingSelection * rowHeight,
      ) * expansion;
    const listViewport = {
      ...field,
      y: field.y - above,
      height: rowHeight + above + below,
    };
    const origin = { ...pane, y: pane.y - scroll.offset };
    positionPreviewElement(trigger, field, origin);
    positionPreviewElement(list, listViewport, origin);
    const overlay: UiOverlay & { layers: UiLayer[] } = {
      rectangles: [],
      icons: [],
      labels: [],
      layers: [],
      clip: pane,
    };
    const pageScrollbar = scroller.layer();
    if (pageScrollbar) overlay.layers.push(pageScrollbar);
    if (trigger.disabled) return { scroll, overlay };

    const pillRadius = Math.min(rowHeight, closedWidth) / 2;
    const panelRadius = pillRadius + padding;
    const surfaceColor = themeColor("surface");
    const accent = themeColor("accent");
    function panelRectangles(bounds: Rect): UiRect[] {
      const background = {
        x: bounds.x - padding,
        y: bounds.y - padding,
        width: bounds.width + 2 * padding,
        height: bounds.height + 2 * padding,
      };
      if (open) positionPreviewElement(backgroundHit, background, origin);
      const rectangles: UiRect[] = [];
      if (expansion > 0)
        rectangles.push({
          type: "rect",
          id: `${id}-panel`,
          ...background,
          cornerRadius: panelRadius,
          fill: {
            type: "solid",
            color: { ...surfaceColor, a: surfaceColor.a * expansion },
          },
          dropShadow: UI_SHADOWS.glass,
        });
      if (trigger.matches(":focus-visible"))
        rectangles.push(focusOutline(`${id}-focus`, background, panelRadius));
      return rectangles;
    }
    function glassPill(y: number): UiRect {
      const color = {
        r: surfaceColor.r + (accent.r - surfaceColor.r) * expansion,
        g: surfaceColor.g + (accent.g - surfaceColor.g) * expansion,
        b: surfaceColor.b + (accent.b - surfaceColor.b) * expansion,
        a: surfaceColor.a,
      };
      const shadow = UI_SHADOWS.glass;
      return {
        type: "rect",
        id: `${id}-highlight`,
        ...field,
        y,
        cornerRadius: pillRadius,
        fill: { type: "liquid-glass", color, lens: { rim: 0.4 } },
        dropShadow:
          expansion < 1
            ? {
                ...shadow,
                color: { ...shadow.color, a: shadow.color.a * (1 - expansion) },
              }
            : undefined,
      };
    }
    const color = themeColor("text");
    const settled = open && expansion === 1;
    list.style.overflowY = settled ? "auto" : "hidden";
    const label = (
      index: number,
      y: number,
      { labelX, labelWidth }: ReturnType<typeof layoutListRowContent>,
    ) => ({
      text: fitLabel(values[index], labelWidth, style.font),
      x: labelX,
      y: y + rowHeight / 2,
      font: style.font,
      color,
    });
    if (!open && expansion === 0) {
      overlay.layers.push({
        rectangles: [...panelRectangles(field), glassPill(field.y)],
        icons: [],
        labels: [
          label(selected, field.y, layoutListRowContent(field, {}, style)),
        ],
        clip: pane,
      });
      paintedAlignment = selected;
      return { scroll, overlay };
    }

    // Space at both ends lets the first and last rows reach the trigger's height.
    const leadingSpace = keyboardPadding ? above : 0;
    const trailingSpace = keyboardPadding ? below : 0;
    const contentHeight = leadingSpace + rowsHeight + trailingSpace;
    listExtent.style.height = `${contentHeight}px`;
    options.forEach((option, index) => {
      option.style.top = `${leadingSpace + rowHeight * index}px`;
      option.style.height = `${rowHeight}px`;
    });
    const alignedRow =
      alignment?.value ?? (keyboardNavigation ? highlighted : selected);
    const requestedOffset =
      nativeScroll && settled && !keyboardNavigation
        ? list.scrollTop
        : alignedRow * rowHeight - above + leadingSpace;
    const scrollTop = clampScrollOffset(
      requestedOffset,
      contentHeight,
      listViewport.height,
    );
    if (open && list.scrollTop !== scrollTop) list.scrollTop = scrollTop;
    // Use the actual native offset while the list can be scrolled by the browser.
    const offset =
      (settled && !keyboardNavigation ? list.scrollTop : scrollTop) -
      leadingSpace;
    nativeScroll = settled;
    paintedAlignment = (offset + above) / rowHeight;

    // The scroll range includes room to center the end options. Paint and hit-test only the rows.
    const emptyAbove = Math.max(0, -offset);
    const emptyBelow = Math.max(0, offset + listViewport.height - rowsHeight);
    const panel = {
      ...listViewport,
      y: listViewport.y + emptyAbove,
      height: listViewport.height - emptyAbove - emptyBelow,
    };
    list.style.clipPath =
      emptyAbove || emptyBelow
        ? `inset(${emptyAbove}px 0 ${emptyBelow}px)`
        : "";
    overlay.layers.push({
      rectangles: panelRectangles(panel),
      icons: [],
      labels: [],
      clip: pane,
    });
    const clip = intersectRects(panel, pane);
    const rowTop = (index: number) =>
      listViewport.y + index * rowHeight - offset;
    // The thumb reflects real rows outside the clip. Keyboard alignment padding is invisible to it.
    rowScroll =
      settled && clip && rowsHeight - clip.height > 0.5
        ? layoutScrollContainer(clip, rowsHeight, clip.y - rowTop(0))
        : undefined;
    scrollTrack.hidden = !rowScroll?.track;
    if (rowScroll?.track)
      positionPreviewElement(scrollTrack, rowScroll.track, origin);
    else endDrag();
    if (!clip) return { scroll, overlay };
    const labelLayout = layoutListRowContent(
      { ...field, width: fieldWidth - (rowScroll?.track?.width ?? 0) },
      {},
      style,
    );
    const labels: UiLayer["labels"][number][] = [];
    values.forEach((_, index) => {
      const y = rowTop(index);
      if (y < clip.y + clip.height && y + rowHeight > clip.y)
        labels.push(label(index, y, labelLayout));
    });
    const rectangles: UiRect[] = [];
    let highlightRow = highlightPosition?.value ?? highlighted;
    if (settled && !keyboardNavigation) {
      // A wheel or scrollbar gesture can carry the active row out of the pane.
      const firstRowTop = rowTop(0);
      const first = Math.max(0, Math.floor((clip.y - firstRowTop) / rowHeight));
      const last = Math.min(
        options.length - 1,
        Math.ceil((clip.y + clip.height - firstRowTop) / rowHeight) - 1,
      );
      if (first <= last) {
        const target = Math.max(first, Math.min(last, highlighted));
        if (target !== highlighted) {
          highlight(target);
          highlightPosition?.to(target, 0);
          highlightRow = target;
        }
        highlightRow = Math.max(first, Math.min(last, highlightRow));
      }
    }
    const pill = glassPill(keyboardNavigation ? field.y : rowTop(highlightRow));
    if (intersectRects(pill, clip)) {
      // The lens samples the blue wash and the panel. Labels paint over the result.
      if (expansion > 0)
        rectangles.push({
          type: "rect",
          id: `${id}-highlight-tint`,
          x: pill.x,
          y: pill.y,
          width: pill.width,
          height: pill.height,
          cornerRadius: pill.cornerRadius,
          fill: {
            type: "solid",
            color: { ...accent, a: accent.a * expansion * 0.44 },
          },
        });
      rectangles.push(pill);
    }
    if (rowScroll?.thumb)
      rectangles.push({
        type: "rect",
        id: `${id}-scroll-thumb`,
        ...rowScroll.thumb,
        cornerRadius: 2,
        fill: { type: "solid", color: themeColor("border") },
      });
    overlay.layers.push({ rectangles, icons: [], labels, clip });
    return { scroll, overlay };
  }

  return {
    get overlay() {
      return current().overlay;
    },
    get scroll() {
      return current().scroll;
    },
    get hasFocus() {
      return element.contains(document.activeElement);
    },
    scrollTo(offset: number) {
      element.scrollTop = offset;
    },
    setActive(active: boolean) {
      element.hidden = !active;
      if (active) current();
      else {
        scroller.cancelDrag();
        setOpen(false, 0);
      }
    },
    destroy() {
      events.abort();
      endDrag();
      progress?.destroy();
      alignment?.destroy();
      highlightPosition?.destroy();
      scroller.destroy();
    },
  };
}
