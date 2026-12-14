import type { Point } from "../core/geometry";
import type { Motion } from "../core/motion";
import type { TextLabel, UiIcon, UiOverlay, UiRect } from "../ui";
import type { IconId } from "../icons";
import {
  containsPoint,
  pickActionToolbarButton,
} from "./action-toolbar-layout";
import type { ActionToolbarLayout } from "./action-toolbar-layout";
import { createButton } from "./button.ts";
import { createInteractionFills } from "./interaction-fill.ts";
import { renderToolbarButton, renderToolbarPanel } from "./toolbar-paint.ts";
import type { TooltipTarget } from "./tooltip";

export type ActionToolbarItem<Action extends string> = {
  action: Action;
  label: string;
  icon?: IconId;
  text?: string;
  shortcut?: string;
  selected?: boolean;
  disabled?: boolean;
  hidden?: boolean;
};
type Options<Action extends string> = {
  id: string;
  buttons: ReadonlyMap<Action, HTMLButtonElement>;
  input?: "surface" | "native";
  layout: () => ActionToolbarLayout<Action>;
  /** Semantic toolbar elements in the same order as the painted panels. */
  semanticGroups?: readonly HTMLElement[];
  activate: (action: Action) => void;
  defaultAction?: Action;
  focusTarget?: () => HTMLElement | SVGSVGElement;
  motion?: Motion;
};

/** Shared GPU toolbar, pointer ownership, keyboard navigation, and shortcut tooltips.
 * Callers route surface pointer events here first for actions without native targets.
 */
export function createActionToolbar<Action extends string>(
  surface: HTMLElement | SVGSVGElement,
  options: Options<Action>,
) {
  const events = new AbortController();
  const fills = createInteractionFills(options.motion);
  const nativeButtons = new Map<Action, ReturnType<typeof createButton>>();
  let nativeLayout: ActionToolbarLayout<Action> | undefined;
  const paintId = (action: Action) => `${options.id}-${action}`;
  const appliedOrientations: string[] = [];
  let items = new Map<Action, ActionToolbarItem<Action>>();
  let busy = false;
  let pointer: Point | undefined;
  let focused: Action | undefined;
  let pressed: { pointerId: number; action?: Action } | undefined;
  let keyPress: { action: Action; key: string } | undefined;
  let nativePress:
    | { pointerId: number; target: EventTarget | null; held: boolean }
    | undefined;

  const visible = (action: Action) =>
    items.has(action) && !items.get(action)!.hidden;
  const enabled = (action: Action) =>
    !busy && visible(action) && !items.get(action)!.disabled;
  function activate(action: Action): void {
    if (enabled(action)) options.activate(action);
  }
  function focusDefault(): void {
    const fallback =
      options.defaultAction && options.buttons.get(options.defaultAction);
    const button =
      fallback && !fallback.disabled
        ? fallback
        : [...options.buttons.values()].find((item) => !item.disabled);
    (button ?? options.focusTarget?.() ?? surface).focus({
      preventScroll: true,
    });
  }
  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
  }

  function syncButtons(layout?: ActionToolbarLayout<Action>): void {
    nativeLayout = layout;
    let restoreFocus = false;
    for (const [action, element] of options.buttons) {
      const item = items.get(action);
      const wasFocused = document.activeElement === element;
      const button = layout?.buttons.find((slot) => slot.action === action);
      if (!item || item.hidden || (layout && !button)) {
        element.hidden = true;
        element.disabled = true;
      } else if (layout && button) {
        const content =
          item.icon && item.text === undefined
            ? { icon: item.icon, accessibleLabel: item.label }
            : {
                icon: item.icon,
                label: item.text ?? item.label,
                accessibleLabel: item.label,
              };
        nativeButtons.get(action)!.update({
          ...content,
          id: paintId(action),
          bounds: button,
          hitBounds: button.hitBounds,
          iconSize: layout.iconSize,
          cornerRadius: button.cornerRadius,
          motion: busy ? undefined : fills,
          selected: item.selected,
          disabled: busy || item.disabled,
        });
      } else {
        element.hidden = false;
        element.disabled = busy || !!item.disabled;
        element.setAttribute("aria-label", item.label);
        if (item.selected !== undefined)
          element.setAttribute("aria-pressed", String(item.selected));
        else element.removeAttribute("aria-pressed");
      }
      if (element.hidden) fills.clear(paintId(action));
      if (wasFocused && element.disabled) restoreFocus = true;
    }
    if (restoreFocus) focusDefault();
  }

  if (options.input === "native") {
    for (const group of options.semanticGroups ?? []) {
      group.addEventListener("wheel", (event) => event.preventDefault(), {
        signal: events.signal,
        passive: false,
      });
      group.addEventListener(
        "pointerdown",
        (event) => {
          if (event.isPrimary && event.button === 0)
            nativePress = {
              pointerId: event.pointerId,
              target: event.target,
              held: true,
            };
        },
        { signal: events.signal },
      );
    }
    window.addEventListener(
      "pointerup",
      (event) => {
        if (!nativePress || nativePress.pointerId !== event.pointerId) return;
        nativePress.held = false;
        // Touch capture delivers the release to the original button even when
        // the finger has crossed into a neighbor's hit area.
        if (
          event.pointerType === "touch" &&
          document.elementFromPoint(event.clientX, event.clientY) !==
            nativePress.target
        ) {
          nativePress.target = null;
        }
      },
      { signal: events.signal, capture: true },
    );
    window.addEventListener(
      "pointercancel",
      (event) => {
        if (nativePress?.pointerId === event.pointerId) nativePress = undefined;
      },
      { signal: events.signal, capture: true },
    );
  }

  for (const [action, button] of options.buttons) {
    const onClick = (event: MouseEvent) => {
      if (nativePress && event.detail > 0) {
        const completed = !nativePress.held && nativePress.target === button;
        nativePress = undefined;
        if (!completed) return;
      }
      // Resume canvas shortcuts after a pointer click. Keyboard and assistive
      // activation keep focus in the toolbar so navigation can continue.
      if (options.input === "native" && event.detail > 0)
        (options.focusTarget?.() ?? surface).focus({ preventScroll: true });
      const keepFocus = document.activeElement === button;
      activate(action);
      if (keepFocus) {
        if (!button.hidden && !button.disabled)
          button.focus({ preventScroll: true });
        else focusDefault();
      }
    };
    if (options.input === "native")
      nativeButtons.set(action, createButton(onClick, button));
    else button.addEventListener("click", onClick, { signal: events.signal });
    button.addEventListener(
      "focus",
      () => {
        focused = action;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "blur",
      () => {
        if (focused === action) focused = undefined;
        if (keyPress?.action === action) keyPress = undefined;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "keydown",
      (event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "Enter" || event.key === " ") {
          if (enabled(action) && !event.repeat)
            keyPress = { action, key: event.key };
          return;
        }
        if (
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
        const available = options
          .layout()
          .buttons.filter((candidate) => enabled(candidate.action));
        const index = available.findIndex(
          (candidate) => candidate.action === action,
        );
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
        if (available[next])
          options.buttons
            .get(available[next].action)
            ?.focus({ preventScroll: true });
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "keyup",
      (event) => {
        if (keyPress?.action === action && keyPress.key === event.key)
          keyPress = undefined;
      },
      { signal: events.signal },
    );
  }
  window.addEventListener(
    "blur",
    () => {
      release();
      pointer = undefined;
      focused = undefined;
      keyPress = undefined;
      nativePress = undefined;
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key === "Escape" &&
        (pressed || keyPress || nativePress?.held)
      ) {
        if (nativePress?.held) nativePress.target = null;
        event.preventDefault();
        release();
        pointer = undefined;
        keyPress = undefined;
      }
    },
    { signal: events.signal },
  );

  return {
    get pointerId() {
      return nativePress?.held ? nativePress.pointerId : pressed?.pointerId;
    },
    update(next: readonly ActionToolbarItem<Action>[], blocked = false) {
      items = new Map(next.map((item) => [item.action, item]));
      busy = blocked;
      if (busy) fills.clear();
      if (keyPress && !enabled(keyPress.action)) keyPress = undefined;
      if (pointer && busy) {
        pointer = undefined;
        surface.style.cursor = "default";
      }
      if (
        pressed &&
        (busy || (pressed.action !== undefined && !enabled(pressed.action)))
      )
        release();
      syncButtons(options.input === "native" ? options.layout() : undefined);
      if (focused && !enabled(focused)) focused = undefined;
    },
    hit(point: Point): boolean {
      const layout = options.layout();
      return (layout.panels ?? [layout.panel]).some((panel) =>
        containsPoint(panel, point),
      );
    },
    clearHover() {
      pointer = undefined;
    },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      const layout = options.layout();
      const bounds = surface.getBoundingClientRect();
      const point = {
        x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
        y:
          ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
      };
      const inside = (layout.panels ?? [layout.panel]).some((panel) =>
        containsPoint(panel, point),
      );
      // Native buttons receive their own input. A surface event over the panel
      // can still arrive during capture and must not start a canvas gesture.
      if (options.input === "native")
        return inside || nativePress?.held === true;
      pointer = !busy && inside ? point : undefined;
      const hover = pointer && pickActionToolbarButton(layout, pointer)?.action;
      if (inside || pressed)
        surface.style.cursor = hover && enabled(hover) ? "pointer" : "default";
      if (event.type === "pointerdown") {
        keyPress = undefined;
        if (!inside) return false;
        if (!busy && event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = {
            pointerId: event.pointerId,
            action: hover && enabled(hover) ? hover : undefined,
          };
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (event.type === "pointerup" && pressed) {
        const action = pressed.action;
        // Releasing capture can synchronously deliver a lost-capture event and
        // clear hover. Decide from the actual pointer-up position first.
        const shouldActivate = action !== undefined && action === hover;
        release();
        if (shouldActivate) activate(action);
        return true;
      }
      if (
        (event.type === "pointercancel" ||
          event.type === "lostpointercapture") &&
        pressed
      ) {
        release();
        pointer = undefined;
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      const layout = options.layout();
      if (options.input === "native" && layout !== nativeLayout)
        syncButtons(layout);
      options.semanticGroups?.forEach((group, index) => {
        const orientation =
          layout.panelOrientations?.[index] ??
          layout.orientation ??
          "horizontal";
        if (orientation !== appliedOrientations[index]) {
          group.setAttribute("aria-orientation", orientation);
          appliedOrientations[index] = orientation;
        }
      });
      const hover = pointer && pickActionToolbarButton(layout, pointer)?.action;
      const rectangles: UiRect[] = (layout.panels ?? [layout.panel]).map(
        (panel, index) =>
          renderToolbarPanel(
            index === 0 ? options.id : `${options.id}-secondary`,
            panel,
          ),
      );
      const icons: UiIcon[] = [];
      const labels: TextLabel[] = [];
      const tooltipTargets: TooltipTarget[] = [];
      for (const button of layout.buttons) {
        const item = items.get(button.action);
        if (!item || item.hidden) continue;
        const element = options.buttons.get(button.action)!;
        const native = nativeButtons.get(button.action);
        const focusVisible =
          button.action === focused && element.matches(":focus-visible");
        const paintable = button.width > 0 && button.height > 0;
        const isEnabled = enabled(button.action);
        const vertical = button.orientation === "vertical";
        if (isEnabled && !pressed && !keyPress && paintable)
          tooltipTargets.push({
            id: element.id,
            label: item.label,
            shortcut: item.shortcut,
            anchor: vertical
              ? {
                  x: button.hitBounds.x,
                  width: button.hitBounds.width,
                  y: button.y,
                  height: button.height,
                }
              : {
                  x: button.x,
                  width: button.width,
                  y: button.hitBounds.y,
                  height: button.hitBounds.height,
                },
            side: vertical
              ? button.hitBounds.x + button.hitBounds.width / 2 <
                surface.clientWidth / 2
                ? "right"
                : "left"
              : undefined,
            hovered: native
              ? element.matches(":hover")
              : button.action === hover,
            focused: focusVisible,
          });
        const isHover = button.action === hover && isEnabled;
        const id = paintId(button.action);
        if (!paintable) fills.clear(id);
        const drawing = native
          ? native.render(renderToolbarButton)
          : renderToolbarButton(
              {
                id,
                bounds: button,
                icon: item.icon,
                text: item.text,
                motion: paintable && !busy ? fills : undefined,
                iconSize: layout.iconSize,
                cornerRadius: button.cornerRadius,
              },
              {
                selected: item.selected,
                hovered: isHover,
                pressed:
                  keyPress?.action === button.action ||
                  (isHover && pressed?.action === button.action),
                focused: focusVisible,
                disabled: !isEnabled,
              },
            );
        rectangles.push(...drawing.rectangles);
        icons.push(...drawing.icons);
        labels.push(...drawing.labels);
      }
      return { rectangles, labels, icons, tooltipTargets };
    },
    destroy() {
      events.abort();
      release();
      fills.clear();
      for (const button of nativeButtons.values()) button.destroy();
    },
  };
}
