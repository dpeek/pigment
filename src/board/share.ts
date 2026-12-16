import { previewQuery } from "./image-assets.ts";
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
const duplicate = {
  action: "duplicate",
  id: "duplicate-artboard",
  label: "Duplicate artboard",
  icon: "shuffle",
} as const;
const forget = {
  action: "forget",
  id: "forget-artboard",
  label: "Forget artboard",
  icon: "bookmark-minus",
} as const;
const toolbarItems = {
  edit: [...navigation, duplicate, ...copyItems, forget],
  view: [...navigation, duplicate, forget],
  gallery: [
    ...navigation,
    { action: "remix", id: "remix-artboard", label: "Remix", icon: "shuffle" },
  ],
} as const;
type CopyAction = (typeof copyItems)[number]["action"];
const COPY_FEEDBACK_MS = 1400;

export function layoutBoardToolbar(
  width: number,
  height: number,
  mode: keyof typeof toolbarItems,
) {
  const { toolbarFrame, zoomBounds } = layoutEditorTopChrome(width, height);
  // Fit all board actions in the space before the zoom controls.
  const right =
    zoomBounds.y === toolbarFrame.y
      ? zoomBounds.x - EDITOR_PANEL_GAP
      : toolbarFrame.x + toolbarFrame.width;
  const actions = toolbarItems[mode].map((item) => item.action);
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
  actions:
    | { remix: () => Promise<void> }
    | {
        capture(): void;
        duplicate(): Promise<void>;
        forget(): void;
        links?: {
          view(): Promise<string>;
          preview(): Promise<number | undefined>;
        };
      },
  focusTarget: () => HTMLElement,
  invalidate: () => void,
  signal: AbortSignal,
  motion?: Motion,
) {
  const recent = "duplicate" in actions ? actions : undefined;
  const links = recent?.links;
  const mode = links ? "edit" : recent ? "view" : "gallery";
  const available = toolbarItems[mode];
  let duplicating = false;
  const notice = container.querySelector<HTMLOutputElement>("#board-notice")!;
  let noticeTimer: number | undefined;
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
    } = layoutBoardToolbar(canvas.clientWidth, canvas.clientHeight, mode);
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
        recent?.capture();
        location.assign(kind === "home" ? `${basePath}/` : `${basePath}/?new`);
      } else if (kind === "remix" || kind === "duplicate") void makeCopy(kind);
      else if (kind === "forget") recent?.forget();
      else void copy(kind);
    },
  });

  function announce(message: string) {
    window.clearTimeout(noticeTimer);
    notice.hidden = false;
    notice.value = message;
  }

  async function makeCopy(kind: "duplicate" | "remix") {
    if (duplicating || signal.aborted) return;
    const button = buttons.get(kind)!;
    duplicating = true;
    button.setAttribute("aria-busy", "true");
    refresh();
    try {
      if ("remix" in actions) await actions.remix();
      else {
        announce("Duplicating artboard and images…");
        await actions.duplicate();
        notice.hidden = true;
      }
    } catch (error) {
      if (signal.aborted) return;
      announce(
        error instanceof Error
          ? error.message
          : "Couldn’t duplicate this artboard. Try again.",
      );
      noticeTimer = window.setTimeout(() => {
        notice.hidden = true;
      }, 4000);
    } finally {
      duplicating = false;
      button.removeAttribute("aria-busy");
      if (!signal.aborted) refresh();
    }
  }

  function refresh() {
    toolbar.update(
      available.map((item) => ({
        action: item.action,
        label: item.label,
        icon:
          "message" in item && confirmations.has(item.action)
            ? "check"
            : item.icon,
        disabled:
          duplicating &&
          (item.action === "remix" ||
            item.action === "duplicate" ||
            item.action === "forget"),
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
        revision === undefined ? link : link + previewQuery(revision),
      );
    }
    const guide = new URL("?view=agent", editUrl);
    return Promise.resolve(
      [
        "Hi! Please help me with this GPUI artboard. Read the guide below to see how to inspect and edit it.",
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
      window.clearTimeout(noticeTimer);
      notice.hidden = true;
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
