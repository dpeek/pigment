import "./home.css";
import "./community.css";
import { galleryApi, type CommunityPage } from "./community.ts";
import { openSubmission } from "./submission.ts";
import { DEFAULT_CAMERA } from "../core/camera.ts";
import { initialSceneCamera } from "../editor/initial-camera.ts";
import type { Renderer } from "../renderer.ts";
import { basePath } from "../base-path.ts";
import {
  featuredBoards,
  galleryPath,
  type FeaturedBoard,
  type GalleryItem,
} from "./featured.ts";
import { duplicateBoard, type Board, type GalleryView } from "./client.ts";
import { boardBounds } from "./viewer.ts";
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
  const featured = board && "featured" in board ? board.featured : undefined;
  const id =
    board && !featured
      ? recents.open(location.pathname, board.access).id
      : undefined;
  const dialog = document.querySelector<HTMLDialogElement>("#artboards")!;
  const list = dialog.querySelector<HTMLElement>(".board-list")!;
  const note = dialog.querySelector<HTMLElement>(".board-note")!;
  const clear = dialog.querySelector<HTMLButtonElement>(".clear-boards")!;
  const close = dialog.querySelector<HTMLButtonElement>(".close-artboards")!;
  let menu: HTMLElement | undefined;
  let scene = board?.scene;
  let timer: number | undefined;

  function updateTitle() {
    if (featured) {
      document.title = featured.name + " · Gallery · Pigment";
      return;
    }
    if (!board || !id) {
      document.title = "Artboards · Pigment";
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
      const width = 1024,
        height = 640;
      const bounds = boardBounds(scene);
      const camera = bounds
        ? initialSceneCamera(bounds, width, height, { allowZoomOutToFit: true })
        : DEFAULT_CAMERA;
      const thumbnail = current.renderer.thumbnail(
        scene,
        camera,
        width,
        height,
      );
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

  async function makeCopy(item: RecentBoard | GalleryItem) {
    const remix = "slug" in item;
    const path = await duplicateBoard(
      remix ? galleryPath + item.slug : item.path,
      signal,
    );
    signal.throwIfAborted();
    const name = copyName(item, recents.list(), remix ? "Remix" : "Copy");
    const copy = recents.open(path, "edit");
    recents.update(copy.id, { name });
    return copy.path;
  }

  function showRemix(item: GalleryItem) {
    const bar = element("div", "remix-bar");
    const caption = element("div", "remix-caption");
    const status = element("span", "remix-status", item.medium);
    status.setAttribute("role", "status");
    status.title = item.medium;
    const name = element("strong", "", item.name);
    name.title = item.name;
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
      status.textContent = item.medium;
      try {
        const path = await makeCopy(item);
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
      const path = await makeCopy(item);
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

  function featuredTile(item: FeaturedBoard) {
    const { link } = boardLink(
      galleryPath + item.slug,
      item.name,
      `${basePath}/featured/${item.slug}.webp`,
    );
    link.append(element("span", "board-meta", item.medium));
    return link;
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
  let listing: AbortController | undefined;
  async function loadCommunity(before?: number) {
    listing?.abort();
    listing = new AbortController();
    const request = AbortSignal.any([signal, listing.signal]);
    const more = community.querySelector("button");
    if (more) more.disabled = true;
    try {
      const response = await fetch(
        galleryApi + (before ? "?before=" + before : ""),
        { cache: "no-store", signal: request },
      );
      if (!response.ok) throw new Error();
      const page: CommunityPage = await response.json();
      if (request.aborted) return;
      if (!before) community.replaceChildren();
      more?.remove();
      if (!page.items.length) return;
      let grid = community.querySelector<HTMLElement>(".board-grid");
      if (!grid) {
        grid = element("div", "board-grid");
        community.append(element("h2", "", "Community"), grid);
      }
      for (const item of page.items) {
        const path = galleryPath + item.id;
        const { link } = boardLink(path, item.title, path + "/preview");
        link.append(
          element(
            "span",
            "board-meta",
            item.author ? "By " + item.author : "Community",
          ),
        );
        link.title = item.description || item.title;
        grid.append(link);
      }
      if (page.next)
        community.append(
          action("Show more", () => void loadCommunity(page.next!)),
        );
    } catch {
      if (request.aborted) return;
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
    const gallery = element("div", "board-grid featured-boards");
    gallery.append(...featuredBoards.map(featuredTile));
    const heading = element("div", "featured-heading");
    heading.append(
      element("h2", "", "Featured"),
      element("span", "", "Open a study to remix it"),
    );
    list.replaceChildren(
      heading,
      gallery,
      community,
      element("h2", "", "Recent"),
    );
    if (items.length) {
      const grid = element("div", "board-grid");
      grid.append(...items.map(tile));
      list.append(grid);
    } else {
      const empty = element("div", "no-boards");
      if (board && !featured) {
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
          "Artboards you create or open in this browser will appear here.";
      }
      list.append(empty);
    }
    clear.hidden = !items.length;
    if (!list.inert)
      note.textContent = recents.persistent
        ? "Your recent artboards are listed only in this browser."
        : "Browser storage unavailable. Keep a copy of your links.";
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
  if (featured) showRemix(featured);
  if (id) schedule();
  return {
    schedule,
    open() {
      capture();
      render();
      if (board) dialog.showModal();
      else dialog.show();
      list.scrollTop = 0;
      void loadCommunity();
    },
  };
}
