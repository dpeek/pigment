import "./home.css";
import "./community.css";
import {
  galleryApi,
  galleryPath,
  type CommunityItem,
  type CommunityPage,
} from "./community.ts";
import { openSubmission } from "./submission.ts";
import type { Renderer } from "../renderer.ts";
import { appHost, legacyHost } from "../base-path.ts";
import {
  duplicateBoard,
  hasQueuedEdits,
  type Board,
  type GalleryView,
} from "./client.ts";
import { renderThumbnail } from "./preview.ts";
import {
  boardName,
  copyName,
  createRecents,
  recentPrefix,
  type RecentBoard,
} from "./recents.ts";

function element<T extends keyof HTMLElementTagNameMap>(
  tag: T,
  className: string,
  text?: string,
) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function action(label: string, run: () => void) {
  const node = element("button", "", label);
  node.type = "button";
  node.onclick = run;
  return node;
}

function byline(item: CommunityItem) {
  return item.author ? "By " + item.author : "Community";
}

function lastOpened(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " hr ago";
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

async function makeCopy(
  recents: ReturnType<typeof createRecents>,
  signal: AbortSignal,
  source: string,
  title: string,
  kind: "Remix" | "Copy",
) {
  const path = await duplicateBoard(source, signal);
  signal.throwIfAborted();
  const name = copyName({ name: title }, recents.list(), kind);
  const copy = recents.open(path, "edit");
  recents.update(copy.id, { name });
  return copy.path;
}

function showRemix(
  item: CommunityItem,
  recents: ReturnType<typeof createRecents>,
  signal: AbortSignal,
) {
  const bar = element("div", "remix-bar");
  const caption = element("div", "remix-caption");
  const author = byline(item);
  const status = element("span", "remix-status", author);
  status.setAttribute("role", "status");
  status.title = author;
  const name = element("strong", "", item.title);
  name.title = item.title;
  caption.append(name, status);
  bar.append(caption);
  if (item.description) {
    const details = element("details", "gallery-details");
    details.append(
      element("summary", "", "About"),
      element("p", "", item.description),
    );
    bar.append(details);
  }
  const button = action("Remix", async () => {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Remixing…";
    status.textContent = author;
    try {
      const path = await makeCopy(
        recents,
        signal,
        galleryPath + item.id,
        item.title,
        "Remix",
      );
      location.assign(path);
    } catch {
      status.textContent = "Couldn’t remix. Try again.";
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.textContent = "Remix";
    }
  });
  button.title = "Create your own editable copy";
  bar.append(button);
  document.querySelector("#board-header")!.append(bar);
  signal.addEventListener("abort", () => bar.remove(), { once: true });
}

export function trackBoard(
  board: Board | GalleryView,
  renderer: Renderer,
  signal: AbortSignal,
) {
  const recents = createRecents();
  if ("community" in board) {
    document.title = board.community.title + " · Gallery · Pigment";
    showRemix(board.community, recents, signal);
    return;
  }
  const { id } = recents.open(location.pathname, board.access);
  let scene = board.scene;
  let timer: number | undefined;

  function updateTitle() {
    const name = recents.read(id)?.name;
    document.title = [
      name,
      board.access === "view" ? "Live view" : name ? undefined : "Artboard",
      "Pigment",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function capture() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    if (signal.aborted || !recents.read(id)) return;
    try {
      const thumbnail = renderThumbnail(renderer, scene);
      if (thumbnail.startsWith("data:image/"))
        recents.update(id, { thumbnail });
    } catch {
      // Thumbnail encoding is optional. A failed preview must never block editing.
    }
  }

  function schedule(next = scene) {
    scene = next;
    clearTimeout(timer);
    timer = window.setTimeout(capture, 500);
  }

  window.addEventListener(
    "storage",
    (event) => {
      if (event.key === null || event.key === recentPrefix + id) updateTitle();
    },
    { signal },
  );
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  updateTitle();
  schedule();
  return { schedule, capture };
}

export function showBoardHome(signal: AbortSignal) {
  const recents = createRecents();
  const home = document.querySelector<HTMLElement>("#artboards")!;
  home.hidden = false;
  const list = home.querySelector<HTMLElement>(".board-list")!;
  const note = home.querySelector<HTMLElement>(".board-note")!;
  const clear = home.querySelector<HTMLButtonElement>(".clear-boards")!;
  const newBoard = home.querySelector<HTMLAnchorElement>(".new-artboard")!;
  const recovering = location.hostname === legacyHost;
  document.title = recovering
    ? "Recent on dpeek.com · Pigment"
    : "Pigment Gallery";
  if (recovering) {
    home.querySelector("h1")!.textContent = "Pigment";
    newBoard.textContent = "Open gallery";
    newBoard.href = `https://${appHost}/`;
  }
  let menu: HTMLElement | undefined;

  function hideMenu() {
    if (!menu) return;
    menu.hidden = true;
    menu.previousElementSibling?.setAttribute("aria-expanded", "false");
    menu = undefined;
  }

  async function duplicate(item: RecentBoard, toggle: HTMLButtonElement) {
    if (list.inert) return;
    hideMenu();
    if (hasQueuedEdits(item.id)) {
      note.textContent =
        "Reopen this artboard to finish saving before duplicating it.";
      toggle.focus();
      return;
    }
    list.inert = true;
    list.setAttribute("aria-busy", "true");
    clear.disabled = true;
    note.textContent = "Duplicating artboard and images…";
    try {
      const path = await makeCopy(
        recents,
        signal,
        item.path,
        item.name,
        "Copy",
      );
      location.assign(path);
    } catch {
      note.textContent = "Couldn’t duplicate this artboard. Try again.";
      toggle.focus();
    } finally {
      list.inert = false;
      list.removeAttribute("aria-busy");
      clear.disabled = false;
    }
  }

  function rename(item: RecentBoard, card: HTMLElement) {
    const form = element("form", "board-rename");
    const input = element("input", "");
    input.setAttribute("aria-label", "Artboard name");
    input.maxLength = 100;
    input.value = item.name;
    input.placeholder = "Untitled artboard";
    const save = element("button", "", "Save");
    form.append(input, save);
    form.onsubmit = (e) => {
      e.preventDefault();
      recents.update(item.id, { name: input.value });
      render(item.id);
    };
    form.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        render(item.id);
      }
    };
    const preview = card.querySelector(".board-preview")!;
    card.replaceChildren(preview, form);
    input.focus();
    input.select();
  }

  function boardLink(path: string, title: string, thumbnail?: string) {
    const link = element("a", "board-link");
    link.href = path;
    const art = element("div", "board-preview");
    const image = element("img", "");
    image.alt = "";
    if (thumbnail) image.src = thumbnail;
    art.append(image);
    const name = element("strong", "board-name", title);
    name.title = title;
    link.append(art, name);
    return { link, art };
  }

  function tile(item: RecentBoard) {
    const card = element("article", "recent-board");
    const title = boardName(item);
    const { link, art } = boardLink(item.path, title, item.thumbnail);
    link.dataset.id = item.id;
    if (item.pinned) art.append(element("span", "pinned-board", "Pinned"));
    const access = item.access === "edit" ? "Can edit" : "View only";
    const when = lastOpened(item.opened);
    link.append(element("span", "board-meta", access + " · " + when));
    const toggle = action("•••", () => {
      if (!options.hidden) {
        hideMenu();
        return;
      }
      hideMenu();
      menu = options;
      options.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      options.querySelector("button")?.focus();
    });
    toggle.className = "board-options";
    toggle.setAttribute("aria-label", "Options for " + title);
    toggle.setAttribute("aria-expanded", "false");
    const options = element("div", "board-actions");
    options.hidden = true;
    options.append(
      action("Rename", () => {
        hideMenu();
        rename(item, card);
      }),
      action("Duplicate", () => void duplicate(item, toggle)),
      ...(item.access === "edit"
        ? [
            action("Submit to gallery", () => {
              hideMenu();
              toggle.focus();
              void openSubmission(item, () => hasQueuedEdits(item.id), signal);
            }),
          ]
        : []),
      action(item.pinned ? "Unpin" : "Pin", () => {
        recents.update(item.id, { pinned: !item.pinned });
        render(item.id);
      }),
      action("Forget", () => {
        if (
          !window.confirm(
            "Forget this link in this browser? You’ll need the link to reopen the artboard.",
          )
        )
          return;
        recents.forget(item.id);
        render();
        newBoard.focus();
      }),
    );
    card.append(link, toggle, options);
    return card;
  }

  // Keep the public page independent of local history edits and storage events.
  const community = element("section", "community");
  const gallery = element("div", "board-grid");
  const message = element("div", "no-boards");
  message.setAttribute("role", "status");
  community.append(element("h2", "", "Community"), gallery, message);
  let listing: AbortController | undefined;
  async function loadCommunity(before?: number) {
    listing?.abort();
    listing = new AbortController();
    const request = AbortSignal.any([signal, listing.signal]);
    const more = community.querySelector("button");
    if (more) more.disabled = true;
    if (!gallery.childElementCount) message.textContent = "Loading gallery…";
    try {
      const response = await fetch(
        galleryApi + (before ? "?before=" + before : ""),
        { cache: "no-store", signal: request },
      );
      if (!response.ok) throw new Error();
      const page: CommunityPage = await response.json();
      if (request.aborted) return;
      if (!before) gallery.replaceChildren();
      more?.remove();
      for (const item of page.items) {
        const path = galleryPath + item.id;
        const { link } = boardLink(path, item.title, path + "/preview");
        link.append(element("span", "board-meta", byline(item)));
        link.title = item.description || item.title;
        gallery.append(link);
      }
      message.textContent = gallery.childElementCount
        ? ""
        : "No artboards have been published yet.";
      if (page.next)
        community.append(
          action("Show more", () => void loadCommunity(page.next!)),
        );
    } catch {
      if (request.aborted) return;
      message.textContent = "";
      more?.remove();
      community.append(
        action("Gallery unavailable · Retry", () => void loadCommunity(before)),
      );
    }
  }

  function render(focus?: string) {
    hideMenu();
    const items = recents.list();
    list.replaceChildren(...(recovering ? [] : [community]));
    if (items.length || recovering)
      list.append(
        element("h2", "", recovering ? "Recent on dpeek.com" : "Recent"),
      );
    if (items.length) {
      const grid = element("div", "board-grid");
      grid.append(...items.map(tile));
      list.append(grid);
    } else if (recovering) {
      list.append(
        element(
          "div",
          "no-boards",
          "This browser has no recent artboards from dpeek.com.",
        ),
      );
    }
    clear.hidden = !items.length;
    if (!list.inert)
      note.textContent = !recents.persistent
        ? "Browser storage unavailable. Keep a copy of your links."
        : recovering
          ? "Open an artboard to add it to Recent on gpui.app."
          : "";
    if (focus) list.querySelector<HTMLElement>(`[data-id="${focus}"]`)?.focus();
  }

  clear.onclick = () => {
    if (
      !window.confirm(
        "Forget all artboard links and pins in this browser? Keep a copy of any links you need. The artboards will still exist.",
      )
    )
      return;
    recents.clear();
    render();
    newBoard.focus();
  };
  home.addEventListener(
    "click",
    (e) => {
      if (
        menu &&
        e.target instanceof Element &&
        !e.target.closest(".board-options,.board-actions")
      )
        hideMenu();
    },
    { signal },
  );
  home.addEventListener(
    "keydown",
    (e) => {
      e.stopPropagation();
      if (menu && e.key === "Escape") {
        e.preventDefault();
        const toggle = menu.previousElementSibling as HTMLElement;
        hideMenu();
        toggle.focus();
      }
    },
    { signal },
  );
  home.addEventListener("keyup", (e) => e.stopPropagation(), { signal });
  window.addEventListener(
    "storage",
    (e) => {
      if (e.key !== null && !e.key.startsWith(recentPrefix)) return;
      if (!menu && !list.querySelector("input")) render();
    },
    { signal },
  );
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) render();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      home.hidden = true;
      list.replaceChildren();
    },
    { once: true },
  );
  render();
  if (!recovering) void loadCommunity();
}
