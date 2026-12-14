import type { Motion } from "../core/motion.ts";
import type { ToolbarLayout } from "./toolbar-layout";
import { intersectRects, type Point } from "../core/geometry.ts";
import { editorPanelHit } from "./panel-layout";
import { createInteractionFills } from "../ui/interaction-fill.ts";
import { createAccordion } from "../ui/accordion.ts";
import { fontForRole, inspectorLabelStyle } from "../ui/typography.ts";
import type { RectNode } from "../scene";
import type { TextLabel, UiLayer, UiOverlay } from "../ui";
import { iconCatalog } from "../icons/index.ts";
import { inspectorIconSize } from "../ui/button-size.ts";
import { UI_TEXT_COLOR, UI_MUTED_COLOR } from "../ui/panel";
import type { TooltipTarget } from "../ui/tooltip";
import { fieldFitsClip } from "../ui/numeric-field-layout";
import {
  clampScrollOffset,
  scrollbarGrab,
  scrollOffsetFromThumb,
  scrollToReveal,
} from "../ui/scroll-container";
import { renderScrollbar } from "../ui/scroll-view";
import { containsPoint } from "./toolbar-layout";
import {
  ARRANGEMENT_ACTIONS,
  ARRANGEMENT_LABELS,
  layoutArrangementPanel,
  pickArrangementButton,
} from "./arrangement-layout";
import type { ArrangementAction } from "./arrangement";
import type { EditorActions, EditorViewState } from "./view";
import { themeColor } from "../theme.ts";

const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };

/** Contextual arrangement controls share the editor's GPU visuals and native semantics. */
export function createArrangementPanel(
  surface: HTMLElement,
  actions: Pick<EditorActions, "arrange">,
  motion?: Motion,
  toolbarLayout?: () => ToolbarLayout,
) {
  const fills = createInteractionFills(motion);
  const events = new AbortController();
  const host = document.querySelector<HTMLElement>("#editor-inspector")!;
  const accordion = createAccordion(host, {
    id: "editor-arrangement-trigger",
    label: "Arrange",
    icon: "align-left",
    labelStyle: inspectorLabelStyle,
    initiallyExpanded: true,
    viewportWidth: () => surface.clientWidth,
    surfaceId: "ui-arrangement-panel",
    shadow: "panel",
    motion,
    onChange(expanded) {
      if (!expanded) {
        fills.clear();
        release();
        pointer = undefined;
        focused = undefined;
      }
      syncButtons();
      layout();
    },
  });
  const group = document.createElement("div");
  group.id = "editor-arrangement";
  group.className = "visually-hidden";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Arrange selection");
  group.hidden = true;
  accordion.content.append(group);
  const buttons = new Map<ArrangementAction, HTMLButtonElement>();
  let state: EditorViewState | undefined;
  let offset = 0;
  let pointer: Point | undefined;
  let focused: ArrangementAction | undefined;
  let pressed:
    | { pointerId: number; action?: ArrangementAction; thumbGrab?: number }
    | undefined;

  function visible(): boolean {
    return state?.active !== false && (state?.selectionCount ?? 0) >= 2;
  }
  function enabled(action: ArrangementAction): boolean {
    return (
      visible() &&
      accordion.expanded &&
      state?.gesture === null &&
      state.tool === "select" &&
      !state.arrangementLocked &&
      (!action.startsWith("distribute-") || state.selectionCount >= 3)
    );
  }
  function layout() {
    const current = layoutArrangementPanel(
      surface.clientWidth,
      surface.clientHeight,
      offset,
      accordion.expansion,
      toolbarLayout?.(),
    );
    offset = current.scroll.offset;
    accordion.update(
      visible() ? current.header : undefined,
      undefined,
      undefined,
      current.panel,
      current.popover,
    );
    return current;
  }
  function syncButtons(): void {
    let restoreFocus = false;
    for (const [action, button] of buttons) {
      const disabled = !enabled(action);
      if (disabled && document.activeElement === button) restoreFocus = true;
      button.disabled = disabled;
    }
    if (restoreFocus) surface.focus({ preventScroll: true });
    if (focused && !enabled(focused)) focused = undefined;
  }
  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
  }
  function reveal(action: ArrangementAction): void {
    const current = layout();
    const button = current.buttons.find(
      (candidate) => candidate.action === action,
    )!;
    offset = clampScrollOffset(
      scrollToReveal(
        offset,
        button.y - current.clip.y + offset,
        button.height,
        current.clip.height,
      ),
      current.scroll.contentHeight,
      current.clip.height,
    );
  }
  function activate(action: ArrangementAction): void {
    if (enabled(action)) actions.arrange(action);
  }
  for (const action of ARRANGEMENT_ACTIONS) {
    const button = document.createElement("button");
    button.id = `editor-${action}`;
    button.type = "button";
    button.textContent = ARRANGEMENT_LABELS[action];
    button.setAttribute("aria-label", ARRANGEMENT_LABELS[action]);
    button.addEventListener(
      "click",
      () => {
        const keepFocus = document.activeElement === button;
        activate(action);
        if (keepFocus && enabled(action)) button.focus({ preventScroll: true });
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "focus",
      () => {
        focused = action;
        reveal(action);
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "blur",
      () => {
        if (focused === action) focused = undefined;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "keydown",
      (event) => {
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          ![
            "ArrowLeft",
            "ArrowRight",
            "ArrowUp",
            "ArrowDown",
            "Home",
            "End",
          ].includes(event.key)
        )
          return;
        event.preventDefault();
        const available = ARRANGEMENT_ACTIONS.filter(enabled);
        const index = available.indexOf(action);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? available.length - 1
              : (index +
                  (event.key === "ArrowLeft" || event.key === "ArrowUp"
                    ? -1
                    : 1) +
                  available.length) %
                available.length;
        buttons.get(available[next])?.focus({ preventScroll: true });
      },
      { signal: events.signal },
    );
    group.append(button);
    buttons.set(action, button);
  }
  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * surface.clientWidth) / rect.width,
      y: ((event.clientY - rect.top) * surface.clientHeight) / rect.height,
    };
  }
  window.addEventListener(
    "blur",
    () => {
      release();
      pointer = undefined;
      focused = undefined;
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && pressed) {
        event.preventDefault();
        release();
        pointer = undefined;
      }
    },
    { signal: events.signal },
  );

  return {
    trigger: accordion.trigger,
    get expanded(): boolean {
      return accordion.expanded;
    },
    get expansion(): number {
      return accordion.expansion;
    },
    update(next: EditorViewState): void {
      const wasVisible = visible();
      state = next;
      group.hidden = !visible();
      if (group.hidden) fills.clear();
      if (wasVisible !== visible()) offset = 0;
      if (!visible() || state.gesture !== null) pointer = undefined;
      if (
        pressed &&
        (!visible() ||
          state.gesture !== null ||
          (pressed.action && !enabled(pressed.action)))
      )
        release();
      syncButtons();
      layout();
    },
    hit(point: Point): boolean {
      return visible() && editorPanelHit(layout(), point);
    },
    clearHover(): void {
      pointer = undefined;
    },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      if (!visible()) return false;
      const current = layout();
      const point = pointFromEvent(event);
      const inside = editorPanelHit(current, point);
      if (!accordion.expanded) return inside;
      pointer = inside ? point : undefined;
      const hover = pointer && pickArrangementButton(current, pointer)?.action;
      if (inside || pressed)
        surface.style.cursor = hover && enabled(hover) ? "pointer" : "default";
      if (event.type === "pointerdown") {
        if (!inside) return false;
        if (event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = {
            pointerId: event.pointerId,
            action: hover && enabled(hover) ? hover : undefined,
          };
          const grab = containsPoint(current.body, point)
            ? scrollbarGrab(current.scroll, point)
            : undefined;
          if (grab !== undefined) {
            pressed.thumbGrab = grab;
            offset = scrollOffsetFromThumb(current.scroll, point.y - grab);
          }
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (
        pressed &&
        pressed.thumbGrab !== undefined &&
        (event.type === "pointermove" || event.type === "pointerup")
      ) {
        offset = scrollOffsetFromThumb(
          current.scroll,
          point.y - pressed.thumbGrab,
        );
        pointer = undefined;
      }
      if (event.type === "pointerup" && pressed) {
        const action = pressed.action;
        release();
        if (action && action === hover) activate(action);
        return true;
      }
      if (
        ["pointercancel", "lostpointercapture"].includes(event.type) &&
        pressed
      ) {
        release();
        pointer = undefined;
        return true;
      }
      return inside || pressed !== undefined;
    },
    handleWheel(event: WheelEvent): boolean {
      const point = pointFromEvent(event);
      if (!visible() || !editorPanelHit(layout(), point)) return false;
      event.preventDefault();
      if (
        !accordion.expanded ||
        state?.gesture !== null ||
        pressed ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return true;
      const current = layout();
      const delta =
        event.deltaY *
        (event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 36
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? current.clip.height
            : 1);
      offset = clampScrollOffset(
        offset + delta,
        current.scroll.contentHeight,
        current.clip.height,
      );
      pointer = point;
      return true;
    },
    get overlay(): UiOverlay {
      if (!visible()) return EMPTY;
      const current = layout();
      const hover = pointer && pickArrangementButton(current, pointer)?.action;
      const panel = accordion.layer;
      if (accordion.expansion === 0) return panel;
      const rectangles: RectNode[] = [];
      const tooltipTargets: TooltipTarget[] = [];
      const icons = current.buttons.flatMap((button) => {
        const active = enabled(button.action);
        if (active && !pressed && fieldFitsClip(button, current.clip))
          tooltipTargets.push({
            id: buttons.get(button.action)!.id,
            anchor: button,
            label: ARRANGEMENT_LABELS[button.action],
            hovered: hover === button.action,
            focused: focused === button.action,
          });
        const hovered = active && hover === button.action;
        const held =
          (hovered && pressed?.action === button.action) ||
          (focused === button.action &&
            buttons.get(button.action)!.matches(":active"));
        const tone = !active
          ? "disabled"
          : held
            ? "pressed"
            : hovered
              ? "hover"
              : "surface";
        const target = themeColor(tone === "disabled" ? "surface" : tone);
        const onScreen = !!intersectRects(button, current.clip);
        if (!onScreen) fills.clear(button.action);
        rectangles.push({
          type: "rect",
          id: `ui-${button.action}`,
          ...button,
          cornerRadius: 4,
          fill: {
            type: "solid",
            color: onScreen ? fills.fill(button.action, tone, target) : target,
          },
          stroke:
            focused === button.action && active
              ? { width: 2, paint: { type: "solid", color: UI_TEXT_COLOR } }
              : undefined,
        });
        const size = Math.max(
          0,
          Math.min(inspectorIconSize, button.width - 4, button.height - 4),
        );
        if (size === 0) return [];
        return {
          source: iconCatalog[button.icon],
          x: button.x + (button.width - size) / 2,
          y: button.y + (button.height - size) / 2,
          width: size,
          height: size,
          color: active
            ? UI_TEXT_COLOR
            : { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * 0.4 },
        };
      });
      const labels: TextLabel[] = [
        {
          text: "Distribute",
          font: fontForRole("title", 12),
          x: current.heading.x + 4,
          y: current.heading.y + current.heading.height / 2,
          color: UI_MUTED_COLOR,
        },
      ];
      const layers: UiLayer[] = [
        { rectangles, icons, labels, clip: current.clip },
      ];
      if (current.scroll.thumb)
        layers.push({
          rectangles: renderScrollbar(
            "ui-arrangement-scrollbar",
            current.scroll,
            {
              ...UI_TEXT_COLOR,
              a:
                UI_TEXT_COLOR.a *
                (pressed?.thumbGrab !== undefined ? 0.65 : 0.3),
            },
          ),
          icons: [],
          labels: [],
          clip: current.body,
        });
      return { ...panel, layers, tooltipTargets };
    },
    destroy(): void {
      fills.clear();
      events.abort();
      release();
      accordion.destroy();
    },
  };
}
