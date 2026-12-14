import { layoutScreenNavigation, SCREENS } from "./app-layout";
import type { DockItem, Screen } from "./app-layout";
import type { Motion } from "./core/motion";
import type { Rect } from "./core/geometry";
import type { UiOverlay } from "./ui";
import { renderToolbarButton, renderToolbarPanel } from "./ui/toolbar-paint.ts";
import { createInteractionFills } from "./ui/interaction-fill.ts";
import { metricsRevision } from "./ui/metrics";
import { typographyRevision } from "./ui/typography";

const LABELS: Record<DockItem, string> = {
  back: "Back to icons",
  editor: "Editor",
  icons: "Icons",
  components: "Components",
  text: "Text",
};

/** Screen tabs, or a contextual Back action, share GPU visuals and native hit areas. */
export function createScreenNavigation(
  element: HTMLElement,
  change: (screen: Screen) => void,
  motion?: Motion,
  frame?: () => Rect,
  back?: () => void,
) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  let selected: Screen = "editor";
  let showBack = false;
  let hovered: DockItem | undefined;
  let focused: DockItem | undefined;
  let pointerPress: { action: DockItem; id: number } | undefined;
  let keyPress: { action: DockItem; key: string } | undefined;
  const buttons = new Map<DockItem, HTMLButtonElement>();
  const toolbar = document.createElement("div");
  toolbar.className = "screen-navigation-toolbar";
  element.append(toolbar);
  const tabs = document.createElement("div");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Screens");
  tabs.setAttribute("aria-orientation", "horizontal");
  for (const action of ["back", ...SCREENS] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.id = `screen-${action}`;
    button.setAttribute("aria-label", LABELS[action]);
    if (action === "back") {
      button.hidden = true;
      button.disabled = true;
      button.tabIndex = -1;
      toolbar.append(button);
    } else {
      button.setAttribute("role", "tab");
      button.setAttribute(
        "aria-controls",
        `${action === "icons" ? "icon-catalog" : action}-screen`,
      );
      tabs.append(button);
    }
    const label = document.createElement("span");
    label.className = "visually-hidden";
    label.textContent = LABELS[action];
    button.append(label);
    buttons.set(action, button);
    button.addEventListener(
      "click",
      () => {
        if (action === "back") {
          if (showBack) back?.();
        } else if (!showBack) change(action);
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "pointerenter",
      () => {
        hovered = action;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "pointerleave",
      () => {
        hovered = undefined;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "pointerdown",
      (event) => {
        if (event.isPrimary && event.button === 0) {
          keyPress = undefined;
          pointerPress = { action, id: event.pointerId };
        }
      },
      { signal: events.signal },
    );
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
        focused = undefined;
        keyPress = undefined;
        if (pointerPress?.action === action) pointerPress = undefined;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "keydown",
      (event) => {
        if (button.hidden) return;
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        if ((event.key === " " || event.key === "Enter") && !event.repeat)
          keyPress = { action, key: event.key };
        if (event.key === "Escape") {
          pointerPress = undefined;
          keyPress = undefined;
        }
        // Orthogonal arrows stay with the tablist instead of nudging the editor selection.
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          return;
        }
        // Back stays a regular Tab stop; screen arrows navigate only within the tablist.
        if (action === "back") return;
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
          return;
        event.preventDefault();
        const index =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? SCREENS.length - 1
              : (SCREENS.indexOf(action) +
                  (event.key === "ArrowLeft" ? -1 : 1) +
                  SCREENS.length) %
                SCREENS.length;
        change(SCREENS[index]);
        buttons.get(SCREENS[index])!.focus({ preventScroll: true });
      },
      { signal: events.signal },
    );
  }
  toolbar.append(tabs);
  for (const type of ["pointerup", "pointercancel"] as const) {
    window.addEventListener(
      type,
      (event) => {
        if (pointerPress?.id === event.pointerId) pointerPress = undefined;
      },
      { capture: true, signal: events.signal },
    );
  }
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === keyPress?.key) keyPress = undefined;
    },
    { capture: true, signal: events.signal },
  );
  window.addEventListener(
    "blur",
    () => {
      hovered = focused = pointerPress = keyPress = undefined;
    },
    { signal: events.signal },
  );
  toolbar.addEventListener("wheel", (event) => event.preventDefault(), {
    signal: events.signal,
    passive: false,
  });
  let layoutKey = "";
  function currentLayout() {
    const bounds = frame?.();
    const current = layoutScreenNavigation(
      element.clientWidth,
      element.clientHeight,
      bounds,
      showBack,
    );
    const key = `${element.clientWidth},${element.clientHeight},${metricsRevision()},${typographyRevision()},${bounds?.x},${bounds?.y},${bounds?.width},${bounds?.height},${showBack}`;
    if (key !== layoutKey) {
      layoutKey = key;
      const panel = current.bounds;
      toolbar.style.cssText = `left:${panel.x}px;top:${panel.y}px;width:${panel.width}px;height:${panel.height}px`;
      const tabsX =
        current.buttons.find((button) => button.action !== "back")?.hitBounds
          .x ?? panel.x + panel.width;
      tabs.style.cssText = `left:${tabsX - panel.x}px;top:0px;width:${panel.x + panel.width - tabsX}px;height:${panel.height}px`;
      for (const bounds of current.buttons) {
        const hit = bounds.hitBounds;
        buttons.get(bounds.action)!.style.cssText =
          `left:${hit.x - (bounds.action === "back" ? panel.x : tabsX)}px;top:${hit.y - panel.y}px;width:${hit.width}px;height:${hit.height}px`;
      }
    }
    return current;
  }
  currentLayout();
  return {
    setScreen(screen: Screen) {
      selected = screen;
      for (const [id, button] of buttons) {
        if (id === "back") continue;
        button.setAttribute("aria-selected", String(id === screen));
        button.tabIndex = !showBack && id === screen ? 0 : -1;
      }
    },
    setBackVisible(visible: boolean) {
      const previousFocus = [...buttons].find(
        ([, button]) => document.activeElement === button,
      )?.[0];
      showBack = visible;
      tabs.hidden = visible;
      for (const [action, button] of buttons) {
        const hidden = action === "back" ? !visible : visible;
        button.hidden = hidden;
        button.disabled = hidden;
        button.tabIndex =
          !hidden && (action === "back" || action === selected) ? 0 : -1;
        if (hidden) {
          if (hovered === action) hovered = undefined;
          if (focused === action) focused = undefined;
          if (pointerPress?.action === action) pointerPress = undefined;
          if (keyPress?.action === action) keyPress = undefined;
          fills.clear(`app-tab-${action}`);
        }
      }
      buttons
        .get("icons")!
        .setAttribute(
          "aria-controls",
          visible ? "icon-editor-screen" : "icon-catalog-screen",
        );
      currentLayout();
      if (previousFocus && buttons.get(previousFocus)!.hidden) {
        buttons
          .get(visible ? "back" : selected)!
          .focus({ preventScroll: true });
      }
    },
    get overlay(): UiOverlay {
      const current = currentLayout();
      const keyboardFocus =
        focused && buttons.get(focused)?.matches(":focus-visible")
          ? focused
          : undefined;
      const drawings = current.buttons.map((bounds) =>
        renderToolbarButton(
          {
            id: `app-tab-${bounds.action}`,
            bounds,
            icon: bounds.icon,
            motion: fills,
            iconSize: current.iconSize,
            cornerRadius: bounds.cornerRadius,
          },
          {
            selected: selected === bounds.action,
            hovered: hovered === bounds.action,
            pressed:
              (pointerPress?.action === bounds.action &&
                hovered === bounds.action) ||
              keyPress?.action === bounds.action,
            focused: keyboardFocus === bounds.action,
          },
        ),
      );
      return {
        rectangles: [
          renderToolbarPanel("app-navigation", current.bounds),
          ...drawings.flatMap((drawing) => drawing.rectangles),
        ],
        icons: drawings.flatMap((drawing) => drawing.icons),
        labels: [],
        tooltipTargets:
          pointerPress || keyPress
            ? []
            : current.buttons
                .filter((button) => button.width > 0 && button.height > 0)
                .map((button) => ({
                  id: buttons.get(button.action)!.id,
                  label: LABELS[button.action],
                  side: "bottom",
                  anchor: {
                    x: button.x,
                    width: button.width,
                    y: current.bounds.y,
                    height: current.bounds.height,
                  },
                  hovered: hovered === button.action,
                  focused: keyboardFocus === button.action,
                })),
      };
    },
    destroy() {
      events.abort();
      fills.clear();
      element.replaceChildren();
    },
  };
}
