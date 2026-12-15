import { basePath } from "../base-path.ts";
import { toolbarFrameScale } from "../app-layout.ts";
import type { Motion } from "../core/motion.ts";
import {
  EDITOR_PANEL_GAP,
  layoutEditorTopChrome,
} from "../editor/top-chrome-layout.ts";
import { createActionToolbar } from "../ui/action-toolbar.ts";
import { layoutActionToolbarAtCorner } from "../ui/action-toolbar-layout.ts";

const navigation = [
  { action: "home", id: "artboard-home", label: "Home", icon: "home" },
  { action: "new", id: "new-artboard", label: "New artboard", icon: "plus" },
] as const;
const copyItems = [
  {
    action: "view",
    id: "copy-view-link",
    label: "Copy share link",
    icon: "user-search",
    message: "Share link copied",
  },
  {
    action: "edit",
    id: "copy-edit-link",
    label: "Copy edit link",
    icon: "user-round-pen",
    message: "Edit link copied",
  },
  {
    action: "agent",
    id: "copy-agent-instructions",
    label: "Copy agent instructions",
    icon: "bot",
    message: "Agent instructions copied",
  },
] as const;
const items = [...navigation, ...copyItems];
type CopyAction = (typeof copyItems)[number]["action"];
const COPY_FEEDBACK_MS = 1400;

export function layoutBoardToolbar(
  width: number,
  height: number,
  editable: boolean,
) {
  const { toolbarFrame, zoomBounds } = layoutEditorTopChrome(width, height);
  // The board has one more button than the workspace navigation used to place zoom.
  const right =
    zoomBounds.y === toolbarFrame.y
      ? zoomBounds.x - EDITOR_PANEL_GAP
      : toolbarFrame.x + toolbarFrame.width;
  const actions = (editable ? items : navigation).map((item) => item.action);
  const toolbar = layoutActionToolbarAtCorner(
    { ...toolbarFrame, width: Math.max(0, right - toolbarFrame.x) },
    [{ actions, gapBefore: 0 }],
    "top-left",
    {},
    toolbarFrameScale(toolbarFrame),
  );
  return { toolbar, toolbarFrame, right };
}

/** Share controls paint on the canvas and use native buttons for activation and clipboard access. */
export function createBoardShareToolbar(
  canvas: HTMLCanvasElement,
  container: HTMLElement,
  captureThumbnail: (() => void) | undefined,
  links:
    | {
        view: () => Promise<string>;
        preview: () => Promise<number | undefined>;
      }
    | undefined,
  focusTarget: () => HTMLElement,
  invalidate: () => void,
  signal: AbortSignal,
  motion?: Motion,
) {
  const available = links ? items : navigation;
  const group = container.querySelector<HTMLElement>("#board-share")!;
  const buttons = new Map(
    available.map(({ action, id }) => [
      action,
      container.querySelector<HTMLButtonElement>(`#${id}`)!,
    ]),
  );
  const fallback = container.querySelector<HTMLElement>("#share-fallback")!;
  const manual =
    container.querySelector<HTMLTextAreaElement>("#share-copy-text")!;
  const message = container.querySelector<HTMLElement>("#share-message")!;
  const feedback =
    container.querySelector<HTMLOutputElement>("#share-feedback")!;
  const status = container.querySelector<HTMLOutputElement>("#board-status")!;
  const confirmations = new Map<CopyAction, number>();
  let viewLink: Promise<string> | undefined;
  let copying = false;
  let fallbackAction: CopyAction | undefined;

  function layout() {
    const {
      toolbar: current,
      toolbarFrame,
      right: statusEnd,
    } = layoutBoardToolbar(canvas.clientWidth, canvas.clientHeight, !!links);
    const { panel } = current;
    const statusLeft = panel.x + panel.width + EDITOR_PANEL_GAP;
    Object.assign(status.style, {
      left: `${statusLeft}px`,
      top: `${panel.y + panel.height / 2}px`,
      maxWidth: `${Math.max(0, Math.min(260, statusEnd - statusLeft))}px`,
    });
    Object.assign(fallback.style, {
      left: `${panel.x}px`,
      top: `${panel.y + panel.height + EDITOR_PANEL_GAP}px`,
      maxWidth: `${toolbarFrame.width}px`,
    });
    return current;
  }

  const toolbar = createActionToolbar(canvas, {
    id: "ui-board-share",
    input: "native",
    buttons,
    semanticGroups: [group],
    motion,
    layout,
    focusTarget,
    activate: (kind) => {
      if (kind === "home" || kind === "new") {
        captureThumbnail?.();
        location.assign(kind === "home" ? `${basePath}/` : `${basePath}/?new`);
      } else void copy(kind);
    },
  });

  function refresh() {
    toolbar.update(
      available.map((item) => ({
        action: item.action,
        label: item.label,
        icon:
          "message" in item && confirmations.has(item.action)
            ? "check"
            : item.icon,
      })),
    );
    invalidate();
  }

  function dismissFallback() {
    fallbackAction = undefined;
    fallback.hidden = true;
    manual.hidden = true;
    manual.value = "";
  }

  function confirmCopy(kind: CopyAction) {
    confirmations.set(
      kind,
      window.setTimeout(() => {
        confirmations.delete(kind);
        refresh();
      }, COPY_FEEDBACK_MS),
    );
    feedback.value = copyItems.find(({ action }) => action === kind)!.message;
    refresh();
  }

  function copyText(kind: CopyAction): Promise<string> {
    const editUrl = location.origin + location.pathname;
    if (kind !== "agent") {
      const url =
        kind === "view"
          ? (viewLink ??= links!.view().catch((error) => {
              viewLink = undefined;
              throw error;
            }))
          : editUrl;
      return Promise.all([url, links!.preview()]).then(([link, revision]) =>
        revision === undefined ? link : link + "?v=" + revision,
      );
    }
    const guide = new URL("?view=agent", editUrl);
    return Promise.resolve(
      [
        "Hi! Please help me with this Pigment artboard. Read the guide below to see how to inspect and edit it.",
        guide.href,
        "## What I’d like to build or change",
        "",
      ].join("\n\n"),
    );
  }

  async function copy(kind: CopyAction) {
    if (copying || signal.aborted) return;
    copying = true;
    const button = buttons.get(kind)!;
    button.setAttribute("aria-busy", "true");
    window.clearTimeout(confirmations.get(kind));
    if (confirmations.delete(kind)) refresh();
    dismissFallback();
    feedback.value = "";
    const text = copyText(kind);
    try {
      // Safari requires the clipboard request itself to start during the click gesture.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const blob = text.then(
          (value) => new Blob([value], { type: "text/plain" }),
        );
        // Clipboard permission can be denied before the browser starts reading the item.
        void blob.catch(() => {});
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": blob }),
        ]);
      } else {
        await navigator.clipboard.writeText(await text);
      }
      if (!signal.aborted) confirmCopy(kind);
    } catch {
      try {
        const value = await text;
        if (signal.aborted) return;
        fallbackAction = kind;
        fallback.hidden = false;
        manual.rows = kind === "agent" ? 6 : 1;
        manual.wrap = kind === "agent" ? "soft" : "off";
        manual.value = value;
        manual.hidden = false;
        message.textContent = feedback.value =
          kind === "agent"
            ? "Copy the selected prompt"
            : "Copy the selected link";
        manual.focus();
        manual.select();
      } catch {
        if (signal.aborted) return;
        fallbackAction = kind;
        fallback.hidden = false;
        message.textContent = feedback.value =
          "Couldn’t get the share link. Try again.";
      }
    } finally {
      copying = false;
      if (!signal.aborted) button.removeAttribute("aria-busy");
    }
  }
  container.addEventListener(
    "keydown",
    (event) => {
      event.stopPropagation();
      if (event.key !== "Escape" || !fallbackAction) return;
      const button = buttons.get(fallbackAction);
      dismissFallback();
      button?.focus({ preventScroll: true });
    },
    { signal },
  );
  container.addEventListener("keyup", (event) => event.stopPropagation(), {
    signal,
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!fallback.hidden && !container.contains(event.target as Node))
        dismissFallback();
    },
    { signal },
  );
  container.addEventListener(
    "focusout",
    (event) => {
      if (
        !fallback.hidden &&
        event.relatedTarget &&
        !container.contains(event.relatedTarget as Node)
      )
        dismissFallback();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      for (const timer of confirmations.values()) window.clearTimeout(timer);
      confirmations.clear();
      dismissFallback();
      for (const button of buttons.values())
        button.removeAttribute("aria-busy");
      toolbar.destroy();
    },
    { once: true },
  );
  refresh();
  return {
    get overlay() {
      return toolbar.overlay;
    },
  };
}
