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
import { duplicateBoard, type Board, type GalleryView } from "./client.ts";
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

export function createBoardHome(
  signal: AbortSignal,
  current?: {
    board: Board | GalleryView;
    renderer: Renderer;
    hasPendingChanges: () => boolean;
  },
) {
  const recents = createRecents();
  const board = current?.board;
  const entry = board && "community" in board ? board.community : undefined;
  const id =
    board && !entry
      ? recents.open(location.pathname, board.access).id
      : undefined;
  const dialog = document.querySelector<HTMLDialogElement>("#artboards")!;
  const list = dialog.querySelector<HTMLElement>(".board-list")!;
  const note = dialog.querySelector<HTMLElement>(".board-note")!;
  const clear = dialog.querySelector<HTMLButtonElement>(".clear-boards")!;
  const close = dialog.querySelector<HTMLButtonElement>(".close-artboards")!;
  const recovering = location.hostname === legacyHost;
  if (!board) {
    dialog.querySelector("h1")!.textContent = recovering
      ? "Pigment"
      : "Pigment Gallery";
    if (recovering) {
      const gallery = dialog.querySelector<HTMLAnchorElement>(".new-artboard")!;
      gallery.textContent = "Open gallery";
      gallery.href = `https://${appHost}/`;
    }
  }
  let menu: HTMLElement | undefined;
  let scene = board?.scene;
  let timer: number | undefined;

  function updateTitle() {
    if (entry) {
      document.title = entry.title + " · Gallery · Pigment";
      return;
    }
    if (!board || !id) {
      document.title = recovering
        ? "Recent on dpeek.com · Pigment"
        : "Pigment Gallery";
      return;
    }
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
    if (signal.aborted || !id || !scene || !current || !recents.read(id))
      return;
    try {
      const thumbnail = renderThumbnail(current.renderer, scene);
      if (thumbnail.startsWith("data:image/")) {
        recents.update(id, { thumbnail });
        const image =
          list.querySelector<HTMLImageElement>("[aria-current] img");
        if (image) image.src = thumbnail;
      }
    } catch {
      // Thumbnail encoding is optional. A failed preview must never block editing.
    }
  }

  function schedule(next = scene) {
    scene = next;
    clearTimeout(timer);
    timer = window.setTimeout(capture, 500);
  }

  function hideMenu() {
    if (!menu) return;
    menu.hidden = true;
    menu.previousElementSibling?.setAttribute("aria-expanded", "false");
    menu = undefined;
  }

  async function makeCopy(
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

  function showRemix(item: CommunityItem) {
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
        const path = await makeCopy(galleryPath + item.id, item.title, "Remix");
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

  async function duplicate(item: RecentBoard, toggle: HTMLButtonElement) {
    if (list.inert) return;
    hideMenu();
    if (item.id === id && current?.hasPendingChanges()) {
      note.textContent = "Wait for your changes to save, then try again.";
      toggle.focus();
      return;
    }
    list.inert = true;
    list.setAttribute("aria-busy", "true");
    clear.disabled = true;
    note.textContent = "Duplicating artboard and images…";
    try {
      const path = await makeCopy(item.path, item.name, "Copy");
      if (dialog.open) location.assign(path);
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
    if (path === location.pathname) {
      link.setAttribute("aria-current", "page");
      link.onclick = (e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
          e.preventDefault();
          dialog.close();
        }
      };
    }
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
    const when =
      item.path === location.pathname ? "Current" : lastOpened(item.opened);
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
              void openSubmission(
                item,
                () => item.id === id && !!current?.hasPendingChanges(),
                signal,
              );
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
        returnFocus.focus();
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
    updateTitle();
    const items = recents.list();
    list.replaceChildren(...(recovering ? [] : [community]));
    if (items.length || recovering || id)
      list.append(
        element("h2", "", recovering ? "Recent on dpeek.com" : "Recent"),
      );
    if (items.length) {
      const grid = element("div", "board-grid");
      grid.append(...items.map(tile));
      list.append(grid);
    } else if (recovering || id) {
      const empty = element("div", "no-boards");
      if (board && !entry) {
        empty.append(
          action("Remember this artboard", () => {
            recents.open(location.pathname, board.access);
            schedule();
            capture();
            render(id);
          }),
        );
      } else {
        empty.textContent =
          "This browser has no recent artboards from dpeek.com.";
      }
      list.append(empty);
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

  close.hidden = !board;
  const returnFocus = board
    ? close
    : dialog.querySelector<HTMLAnchorElement>(".new-artboard")!;
  close.onclick = () => dialog.close();
  clear.onclick = () => {
    if (
      !window.confirm(
        "Forget all artboard links and pins in this browser? Keep a copy of any links you need. The artboards will still exist.",
      )
    )
      return;
    recents.clear();
    render();
    returnFocus.focus();
  };
  dialog.addEventListener(
    "click",
    (e) => {
      if (board && e.target === dialog) {
        const b = dialog.getBoundingClientRect();
        if (
          e.clientX < b.left ||
          e.clientX > b.right ||
          e.clientY < b.top ||
          e.clientY > b.bottom
        )
          dialog.close();
      }
      if (
        menu &&
        e.target instanceof Element &&
        !e.target.closest(".board-options,.board-actions")
      )
        hideMenu();
    },
    { signal },
  );
  dialog.addEventListener(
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
  dialog.addEventListener("keyup", (e) => e.stopPropagation(), { signal });
  dialog.addEventListener(
    "close",
    () => {
      hideMenu();
      listing?.abort();
      list.replaceChildren();
    },
    { signal },
  );
  window.addEventListener(
    "storage",
    (e) => {
      if (e.key !== null && !e.key.startsWith(recentPrefix)) return;
      updateTitle();
      if (dialog.open && !menu && !list.querySelector("input")) render();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      dialog.close();
      list.replaceChildren();
    },
    { once: true },
  );
  updateTitle();
  if (entry) showRemix(entry);
  if (id) schedule();
  return {
    schedule,
    open() {
      capture();
      render();
      if (board) dialog.showModal();
      else dialog.open = true;
      list.scrollTop = 0;
      if (!recovering) void loadCommunity();
    },
  };
}
