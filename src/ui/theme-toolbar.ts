import type { Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import type { UiOverlay } from "../ui.ts";
import { createActionToolbar } from "./action-toolbar.ts";
import {
  layoutThemeToolbar,
  themeActions,
  type ThemeAction,
} from "./theme-toolbar-layout.ts";

const labels = {
  undo: "Undo theme change",
  redo: "Redo theme change",
  reset: "Reset theme",
};
const empty: UiOverlay = { rectangles: [], labels: [], icons: [] };

type ThemeHistory = {
  canPerform(action: ThemeAction): boolean;
  perform(action: ThemeAction): void;
  finishEditing(): void;
};

function place(element: HTMLElement, bounds: Rect, x = 0, y = 0): void {
  Object.assign(element.style, {
    left: `${bounds.x - x}px`,
    top: `${bounds.y - y}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
  });
}

/** Available theme actions share a floating surface at the window's bottom right. */
export function createThemeToolbar(
  themeSurface: HTMLElement,
  history: ThemeHistory,
  motion?: Motion,
) {
  const events = new AbortController();
  const surface = document.createElement("div");
  surface.style.cssText =
    "position:absolute;inset:0;pointer-events:none;outline:none";
  surface.tabIndex = -1;
  surface.hidden = true;
  const group = document.createElement("div");
  group.id = "theme-toolbar";
  group.setAttribute("role", "toolbar");
  group.setAttribute("aria-label", "Theme actions");
  group.style.cssText =
    "position:absolute;pointer-events:auto;touch-action:none";
  surface.append(group);
  themeSurface.append(surface);

  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  const shortcuts = {
    undo: apple ? "⌘Z" : "Ctrl+Z",
    redo: apple ? "⇧⌘Z" : "Ctrl+Shift+Z",
    reset: undefined,
  };
  const buttons = new Map(
    themeActions.map((action) => {
      const button = document.createElement("button");
      button.id = `theme-${action}`;
      button.type = "button";
      button.textContent = labels[action];
      button.style.cssText =
        "position:absolute;opacity:0;pointer-events:none;margin:0;padding:0;border:0";
      if (action !== "reset")
        button.setAttribute(
          "aria-keyshortcuts",
          `${apple ? "Meta" : "Control"}+${action === "undo" ? "Z" : "Shift+Z"}`,
        );
      group.append(button);
      return [action, button] as const;
    }),
  );
  const available = () =>
    Object.fromEntries(
      themeActions.map((action) => [action, history.canPerform(action)]),
    );
  const layout = () =>
    layoutThemeToolbar(
      themeSurface.clientWidth,
      themeSurface.clientHeight,
      available(),
    );
  const toolbar = createActionToolbar(surface, {
    id: "theme-action",
    buttons,
    layout,
    motion,
    activate(action) {
      history.perform(action);
      sync();
    },
  });
  let lastLayout: ReturnType<typeof layout> | undefined;
  let availability: string | undefined;
  function sync() {
    const current = layout();
    if (current !== lastLayout) {
      lastLayout = current;
      place(group, current.panel);
      group.hidden = !current.buttons.length;
      for (const bounds of current.buttons)
        place(
          buttons.get(bounds.action)!,
          bounds,
          current.panel.x,
          current.panel.y,
        );
    }
    const visible = new Set(
      current.buttons
        .filter((button) => button.width > 0 && button.height > 0)
        .map((button) => button.action),
    );
    const next = [...visible].join(",");
    if (next === availability) return;
    availability = next;
    toolbar.update(
      themeActions.map((action) => ({
        action,
        label: labels[action],
        icon: action,
        shortcut: shortcuts[action],
        hidden: !visible.has(action),
      })),
    );
  }
  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const) {
    surface.addEventListener(
      type,
      (event) => {
        if (type === "pointerdown" && event.isPrimary && event.button === 0)
          history.finishEditing();
        sync();
        toolbar.handlePointer(event);
        event.stopPropagation();
      },
      { signal: events.signal },
    );
  }
  surface.addEventListener(
    "pointerleave",
    () => {
      toolbar.clearHover();
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    { passive: false, signal: events.signal },
  );
  return {
    get top(): number | undefined {
      if (surface.hidden) return undefined;
      const current = layout();
      return current.buttons.length ? current.panel.y : undefined;
    },
    setActive(active: boolean) {
      surface.hidden = !active;
      if (active) sync();
      else {
        toolbar.clearHover();
        toolbar.update([], true);
        availability = undefined;
      }
    },
    get overlay(): UiOverlay {
      if (surface.hidden) return empty;
      sync();
      return toolbar.overlay;
    },
    destroy() {
      events.abort();
      toolbar.destroy();
      surface.remove();
    },
  };
}
