import "./home.css";
import "./community.css";
import {
  galleryApi,
  galleryPath,
  galleryTags,
  publicTag,
  publicTagApi,
  type TagInfo,
  profilePath,
  isCreatorTag,
  isProfileId,
  type Profile,
  type CommunityItem,
  type CommunityPage,
  type PreviewSize,
} from "./community.ts";
import {
  createPublicLikes,
  galleryCards,
  galleryTagUrl,
  likePrefix,
  readGalleryTags,
  resolveTag,
  toggleGalleryTag,
  type GalleryCard,
} from "./gallery.ts";
import { layoutMosaic } from "./mosaic.ts";
import { measureLegacyThumbnail } from "./legacy-thumbnail.ts";
import { createGalleryCaption } from "./gallery-caption.ts";
import { createInlineReview } from "./inline-review.ts";
import type { Renderer } from "../renderer.ts";
import { appHost, basePath, legacyHost } from "../base-path.ts";
import {
  duplicateBoard,
  hasQueuedEdits,
  type Board,
  type connectBoard,
} from "./client.ts";
import { renderThumbnail } from "./preview.ts";
import { openIdentity, type Identity } from "./identity.ts";
import { profileControl } from "./profile.ts";
import { homeAgentControl } from "./agent.ts";
import { createLibrary, forgetCreation, uploadThumbnail } from "./library.ts";
import { copyName, createRecents, recentPrefix } from "./recents.ts";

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

async function makeCopy(
  recents: ReturnType<typeof createRecents>,
  signal: AbortSignal,
  source: string,
  title: string,
  kind: "Remix" | "Copy",
) {
  const { path, boardId } = await duplicateBoard(source, signal);
  signal.throwIfAborted();
  const name = copyName({ name: title }, recents.list(), kind);
  const copy = recents.open(path, "edit", { boardId });
  recents.update(copy.id, { name });
  return copy.path;
}

export function showGalleryItem(
  canvas: HTMLCanvasElement,
  item: CommunityItem,
  invalidate: () => void,
  signal: AbortSignal,
) {
  document.title = item.title + " · Gallery · GPUI";
  const caption = createGalleryCaption(canvas, invalidate, signal);

  async function remix() {
    caption.setStatus("Remixing…");
    try {
      const path = await makeCopy(
        createRecents(),
        signal,
        galleryPath + item.id,
        item.title,
        "Remix",
      );
      location.assign(path);
    } catch {
      if (!signal.aborted) caption.setStatus("Couldn’t remix. Try again.");
    }
  }
  return { layers: () => caption.layers(item), remix };
}

export function trackBoard(
  board: Board,
  renderer: Renderer,
  signal: AbortSignal,
  confirmedRevision: () => number | undefined,
) {
  const recents = createRecents();
  const { id } = recents.open(location.pathname, board.access, board);
  recents.update(id, {
    ...(board.scene.title && { name: board.scene.title }),
    ...(board.creator && { creator: board.creator }),
    description: board.scene.description,
  });
  let scene = board.scene;
  let timer: number | undefined;

  function updateTitle() {
    const name = recents.read(id)?.name;
    document.title = [
      name,
      board.access === "view" ? "Live view" : name ? undefined : "Artboard",
      "GPUI",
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
      const snapshot = renderThumbnail(renderer, scene);
      if (snapshot.thumbnail.startsWith("data:image/")) {
        const revision = confirmedRevision();
        // Unconfirmed previews are local only. Older recents have no revision.
        recents.update(id, { ...snapshot, thumbnailRevision: revision ?? -1 });
        if (board.creatorId && revision !== undefined)
          void uploadThumbnail(
            board.creatorId,
            id,
            revision,
            snapshot.thumbnail,
            snapshot.preview,
          ).catch(() => {});
      }
    } catch {
      // Thumbnail encoding is optional. A failed preview must never block editing.
    }
  }

  function schedule(next = scene) {
    if (scene.title !== next.title || scene.description !== next.description) {
      recents.update(id, {
        ...(scene.title !== next.title && { name: next.title ?? "" }),
        description: next.description,
      });
      updateTitle();
    }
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
  async function duplicate(session?: ReturnType<typeof connectBoard>) {
    await session?.saving;
    signal.throwIfAborted();
    if ((session && !session.savedSnapshot) || hasQueuedEdits(id))
      throw new Error(
        "Finish saving your changes before duplicating this artboard.",
      );
    try {
      capture();
      const path = await makeCopy(
        recents,
        signal,
        location.pathname,
        recents.read(id)?.name ?? scene.title ?? "",
        "Copy",
      );
      location.assign(path);
    } catch {
      throw new Error("Couldn’t duplicate this artboard. Try again.");
    }
  }

  async function forget() {
    if (
      !window.confirm(
        board.creatorId
          ? "Forget this artboard on all your devices? Keep its link to reopen it. The shared artboard won’t be deleted."
          : "Forget this artboard in this browser? You’ll need its link to reopen it. The shared artboard won’t be deleted.",
      )
    )
      return;
    if (board.creatorId) {
      try {
        await forgetCreation(board.creatorId, id);
      } catch {
        window.alert(
          "Couldn’t forget this artboard. Check your connection and try again.",
        );
        return;
      }
    }
    recents.forget(id);
    location.replace(basePath + "/");
  }
  return { schedule, capture, duplicate, forget };
}

export function showBoardHome(
  signal: AbortSignal,
  session: Promise<Identity | undefined>,
) {
  let identity: Identity | undefined;
  let identifying = true;
  const recents = createRecents();
  const home = document.querySelector<HTMLElement>("#artboards")!;
  home.hidden = false;
  const list = home.querySelector<HTMLElement>(".board-list")!;
  const note = home.querySelector<HTMLElement>(".board-note")!;
  const newBoard = home.querySelector<HTMLAnchorElement>(".new-artboard")!;
  const recovering = location.hostname === legacyHost;
  document.title = recovering ? "Recent on dpeek.com · GPUI" : "GPUI";
  if (recovering) {
    newBoard.textContent = "Open gallery";
    newBoard.href = `https://${appHost}/`;
  }
  const likes = createPublicLikes();
  let library: ReturnType<typeof createLibrary> | undefined;
  let libraryScope: AbortController | undefined;
  const filters = home.querySelector<HTMLElement>(".gallery-tags")!;
  const gallery = element("div", "gallery-mosaic");
  const message = element("div", "no-boards");
  message.setAttribute("role", "status");
  const more = action("Show more", () => {
    failed = false;
    render(true);
  });
  more.className = "gallery-more";
  list.append(gallery, message, more);
  let pendingCount = 0;
  let ownsPublic = false;
  let review: ReturnType<typeof createInlineReview> | undefined;
  let reviewScope: AbortController | undefined;
  const published: CommunityPage["items"] = [];
  const profiles = new Map<string, Profile>();
  function rememberProfile(profile: Profile) {
    if (
      identity?.profileId === profile.id &&
      identity.username !== profile.username
    )
      return;
    const previous = profiles.get(profile.id);
    if (previous && profiles.get(previous.username)?.id === profile.id)
      profiles.delete(previous.username);
    profiles.set(profile.id, profile);
    profiles.set(profile.username, profile);
  }
  function rememberIdentity() {
    if (identity?.profileId)
      rememberProfile({ id: identity.profileId, username: identity.username });
  }
  function activeTags() {
    return recovering
      ? []
      : readGalleryTags(new URL(location.href), identity?.profileId, profiles);
  }
  function communityScope(active: string[]) {
    const creators = active.filter(isCreatorTag);
    if (creators.length && active.includes(publicTag)) creators.push(publicTag);
    return creators.join(",");
  }
  let scope = "";
  const likedItems = new Map<string, CommunityPage["items"][number] | null>();
  let previews: PreviewSize[] = [];
  const legacySizes = new Map<string, PreviewSize>();
  let cursor: number | null | undefined;
  let loading = false;
  let failed = false;

  function tagButton(tag: string) {
    const button = action(tag === "me" ? "…" : tag, () => {
      history.pushState(
        null,
        "",
        toggleGalleryTag(
          new URL(location.href),
          tag,
          identity?.profileId,
          profiles,
        ),
      );
      list.scrollTop = 0;
      render();
      if (tag === publicTag && button.getAttribute("aria-pressed") === "true")
        void checkTag();
    });
    filters.append(button);
    return button;
  }
  const tags = new Map<string, HTMLButtonElement>(
    galleryTags.map((tag) => [tag, tagButton(tag)]),
  );
  filters.hidden = recovering;
  const setAgentAccount = homeAgentControl(home, signal);
  const setProfile = profileControl(tags.get("me")!, signal, () => {
    // Keep an active creator filter on this profile while releasing its old name.
    const active = activeTags();
    rememberIdentity();
    replaceTags(active);
    render();
  });
  const badge = element("span", "pending-count");
  badge.hidden = true;
  tags.get(publicTag)!.append(badge);
  function setPending(count: number) {
    pendingCount = count;
    badge.textContent = count ? String(count) : "";
    badge.hidden = !count;
    badge.setAttribute("aria-label", count + " pending");
  }

  function stopReview() {
    reviewScope?.abort();
    reviewScope = undefined;
    review = undefined;
  }
  function syncReview(selected: boolean) {
    if (!selected || !pendingCount) {
      stopReview();
      return;
    }
    if (review) return;
    reviewScope = new AbortController();
    review = createInlineReview(reviewScope.signal, {
      count: setPending,
      render,
      resize: arrangeGallery,
      published(item) {
        published.unshift(item);
        likedItems.delete(item.id);
        if (item.creator.id === identity?.profileId) void library?.sync();
      },
      lostAccess() {
        setPending(0);
        render();
      },
    });
    gallery.before(review.bar);
  }

  function storageNote() {
    note.textContent = library?.failed
      ? "Library sync unavailable. Changes will retry when you reconnect."
      : !recents.persistent || !likes.persistent
        ? "Browser storage unavailable. Keep a copy of shared links."
        : recovering
          ? "Open an artboard to add it to the gallery on gpui.app."
          : !identifying && !identity
            ? "Browser identity unavailable. You can still use artboard links."
            : "";
  }

  function tile(item: GalleryCard, index: number) {
    const card = element("article", "gallery-card");
    const link = element("a", "board-link");
    link.href = item.path;
    link.title = item.description || item.title;
    const art = element("div", "board-preview");
    const src = item.image;
    if (src) {
      const image = element("img", "");
      image.alt = "";
      image.loading = "lazy";
      image.width = previews[index].width;
      image.height = previews[index].height;
      if (!item.preview) {
        image.onload = () => {
          if (!image.isConnected) return;
          const size = legacySizes.get(src) ?? measureLegacyThumbnail(image);
          legacySizes.set(src, size);
          image.style.width = (100 * image.naturalWidth) / size.width + "%";
          image.style.height = (100 * image.naturalHeight) / size.height + "%";
          if (previews[index] !== size) {
            previews[index] = size;
            arrangeGallery();
          }
        };
      }
      image.src = src;
      art.append(image);
    }
    link.append(art, element("strong", "board-name", item.title));
    card.append(link);
    if (item.publishedPath) {
      const view = element("a", "board-published");
      view.href = item.publishedPath;
      view.title = "View published version";
      view.setAttribute(
        "aria-label",
        "View published version of " + item.title,
      );
      view.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12C6 3 18 3 22 12C18 21 6 21 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
      card.append(view);
    }
    if (item.creator) {
      const profile = profiles.get(item.creator.id) ?? item.creator;
      const creator = element("a", "board-meta", profile.username);
      creator.href = profilePath(profile);
      card.append(creator);
    }

    function mark(liked: boolean) {
      like.setAttribute("aria-pressed", String(liked));
      like.title = liked ? "Unlike" : "Like";
    }
    const like = action("", () => {
      const liked = like.getAttribute("aria-pressed") !== "true";
      if (library && (item.source === "gallery" || item.owned))
        library.set({ source: item.source, id: item.id, liked });
      else if (item.source === "board") recents.update(item.id, { liked });
      else likes.set(item.id, liked);
      mark(liked);
      storageNote();
      if (!liked && activeTags().includes("liked")) render();
    });
    like.className = "board-like";
    like.setAttribute("aria-label", "Like " + item.title);
    like.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 21 4 13C-2 7 6 0 11 5l1 1 1-1C18 0 26 7 20 13Z"/></svg>';
    mark(item.liked);
    card.append(like);
    return card;
  }

  function arrangeGallery() {
    const width = Math.floor(gallery.getBoundingClientRect().width);
    if (!width) return;
    const { gap, tiles } = layoutMosaic(
      [...(review?.cards ?? []).map((card) => card.preview), ...previews],
      width,
    );
    gallery.style.gap = gap + "px";
    tiles.forEach(({ width, height }, index) => {
      const card = gallery.children[index] as HTMLElement;
      card.style.width = width + "px";
      card.style.height = height + "px";
    });
  }
  const resize = new ResizeObserver(arrangeGallery);
  resize.observe(gallery);

  async function loadCommunity(likedIds?: string[]) {
    if (loading) return;
    const requestedScope = scope;
    loading = true;
    failed = false;
    more.disabled = true;
    more.textContent = "Loading…";
    try {
      if (likedIds) {
        // Look up only published metadata for liked IDs beyond the loaded pages.
        const items = await Promise.all(
          likedIds.slice(0, 12).map(async (id) => {
            const response = await fetch(galleryPath + id + "/metadata", {
              signal,
              cache: "no-store",
            });
            if (response.status === 404) return null;
            if (!response.ok) throw new Error();
            return response.json();
          }),
        );
        items.forEach((item, index) => likedItems.set(likedIds[index], item));
        return;
      }
      const response = await fetch(
        galleryApi +
          "?tag=" +
          publicTag +
          (scope ? "&tags=" + encodeURIComponent(scope) : "") +
          (cursor == null ? "" : "&before=" + cursor),
        { cache: "no-store", signal },
      );
      if (!response.ok) throw new Error();
      const page: CommunityPage = await response.json();
      if (requestedScope !== scope) return;
      for (const profile of page.creators ?? []) rememberProfile(profile);
      for (const item of page.items) rememberProfile(item.creator);
      // Resolving a name to its ID doesn't invalidate the page we just loaded.
      scope = communityScope(activeTags());
      const existing = new Set(published.map((item) => item.id));
      published.push(...page.items.filter((item) => !existing.has(item.id)));
      cursor = page.next;
    } catch {
      failed = requestedScope === scope;
    } finally {
      loading = false;
      if (!signal.aborted) render();
    }
  }

  function replaceTags(active: string[]) {
    if (!active.length) return;
    const canonical = galleryTagUrl(new URL(location.href), active, profiles);
    if (canonical.href !== location.href)
      history.replaceState(history.state, "", canonical);
  }
  function render(nextPage = false) {
    const mine = tags.get("me")!;
    mine.textContent = identity?.username ?? "me";
    mine.title = identity ? "Created by " + identity.username : "Created by me";
    const active = activeTags();
    replaceTags(active);
    const creatorTags = active.filter(isCreatorTag);
    const nextScope = communityScope(active);
    if (scope !== nextScope) {
      scope = nextScope;
      published.length = 0;
      cursor = undefined;
      failed = false;
    }
    for (const id of creatorTags)
      if (id !== identity?.profileId && !tags.has(id))
        tags.set(id, tagButton(id));
    for (const [tag, button] of tags) {
      if (isCreatorTag(tag)) {
        const profile = profiles.get(tag);
        if (profile && profile.id !== tag) {
          button.remove();
          tags.delete(tag);
          continue;
        }
        button.hidden = !active.includes(tag) && !profile;
        button.textContent =
          profile?.username ??
          (!isProfileId(tag)
            ? tag
            : cursor === undefined
              ? "…"
              : "Unknown user");
      }
      button.setAttribute(
        "aria-pressed",
        String(active.includes(resolveTag(tag, identity?.profileId))),
      );
    }
    syncReview(active.includes(publicTag));
    const showPublished =
      !recovering && (!active.length || active.includes(publicTag) || !!scope);
    const likedOnly =
      !recovering && !active.includes(publicTag) && active.includes("liked");
    const items = [...published];
    const hearts = library?.publicLikes() ?? new Set(likes.ids());
    const missing: string[] = [];
    if (likedOnly) {
      const loaded = new Set(published.map((item) => item.id));
      for (const id of hearts) {
        if (loaded.has(id)) continue;
        const item = likedItems.get(id);
        if (item) items.push(item);
        else if (item === undefined) missing.push(id);
      }
    }
    const morePublished = showPublished && cursor !== null;
    const hasMore = morePublished || missing.length > 0;
    if (
      hasMore &&
      !failed &&
      !loading &&
      (nextPage ||
        (morePublished && cursor === undefined) ||
        (missing.length > 0 &&
          items.filter((item) => hearts.has(item.id)).length < 12))
    )
      void loadCommunity(
        morePublished && (cursor === undefined || nextPage)
          ? undefined
          : missing,
      );
    const waiting = identifying && active.includes("me");
    const cards = galleryCards(
      waiting
        ? []
        : (library?.list() ??
            recents.list().filter((item) => recovering || !item.creatorId)),
      items,
      active,
      (id) => hearts.has(id),
      identity?.id,
      identity?.profileId,
    );
    previews = cards.map(
      (card) =>
        card.preview ??
        legacySizes.get(card.image ?? "") ?? { width: 448, height: 280 },
    );
    gallery.replaceChildren(
      ...(review?.cards ?? []).map((card) => card.element),
      ...cards.map(tile),
    );
    arrangeGallery();
    more.hidden = !hasMore || (loading && !cards.length);
    more.disabled = loading;
    more.textContent = failed
      ? "Gallery unavailable · Retry"
      : loading
        ? "Loading…"
        : "Show more";
    message.textContent =
      cards.length || review
        ? ""
        : recovering
          ? "This browser has no recent artboards from dpeek.com."
          : waiting || (hasMore && loading)
            ? "Loading gallery…"
            : hasMore && failed
              ? ""
              : "No matching artboards.";
    storageNote();
  }

  async function identify(pending: Promise<Identity | undefined>) {
    identity = await pending;
    if (signal.aborted) return;
    identifying = false;
    libraryScope?.abort();
    library = undefined;
    if (identity && !recovering) {
      libraryScope = new AbortController();
      library = createLibrary(
        identity,
        recents,
        likes,
        libraryScope.signal,
        render,
      );
      void library.sync();
    }
    rememberIdentity();
    setProfile(identity);
    setAgentAccount(recovering ? undefined : identity?.id);
    if (identity?.profileId) {
      tags.get(identity.profileId)?.remove();
      tags.delete(identity.profileId);
    }
    render();
    if (!recovering) void refreshCreators();
    await checkTag();
  }

  let tagRequest = 0;
  async function checkTag() {
    if (!identity || recovering || document.hidden || signal.aborted) return;
    const request = ++tagRequest;
    try {
      const response = await fetch(publicTagApi, { signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      const tag: TagInfo = await response.json();
      if (request !== tagRequest || signal.aborted) return;
      ownsPublic = tag.owned;
      const count = ownsPublic ? (tag.pending ?? 0) : 0;
      if (count !== pendingCount) {
        stopReview();
        setPending(count);
        render();
      }
    } catch {
      if (request === tagRequest && !signal.aborted && pendingCount) {
        setPending(0);
        render();
      }
    }
  }
  // Only public profile IDs leave the browser. Keep the last known names if
  // offline, and never send saved board links to discover their creators.
  async function refreshCreators() {
    const saved = recents
      .list()
      .filter((board) => !board.creatorId || board.creatorId === identity?.id)
      .flatMap((board) => (board.creator ? [board.creator.id] : []));
    const ids = [...new Set(saved)];
    try {
      for (let i = 0; i < ids.length; i += 32) {
        const response = await fetch(
          galleryApi + "?profiles=" + ids.slice(i, i + 32).join(","),
          { signal, cache: "no-store" },
        );
        if (!response.ok) return;
        const updated: Profile[] = await response.json();
        for (const profile of updated) rememberProfile(profile);
      }
      if (!signal.aborted && ids.length) render();
    } catch {
      // A cached name can still link to the correct tag.
    }
  }
  void identify(session);
  const timer = window.setInterval(() => {
    if (ownsPublic) void checkTag();
    if (!document.hidden && library?.failed) void library.sync();
  }, 30000);
  window.addEventListener("online", () => void library?.sync(), { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) void library?.sync();
      void checkTag();
    },
    {
      signal,
    },
  );
  window.addEventListener(
    "pagehide",
    () => {
      tagRequest++;
      libraryScope?.abort();
      setPending(0);
      stopReview();
      gallery
        .querySelectorAll(".pending-card")
        .forEach((card) => card.remove());
    },
    { signal },
  );
  window.addEventListener("popstate", () => render(), { signal });
  window.addEventListener(
    "storage",
    (event) => {
      if (
        event.key === null ||
        event.key.startsWith(recentPrefix) ||
        event.key.startsWith(likePrefix)
      )
        render();
    },
    { signal },
  );
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) void identify(openIdentity());
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      clearInterval(timer);
      libraryScope?.abort();
      stopReview();
      resize.disconnect();
      home.hidden = true;
      filters.replaceChildren();
      list.replaceChildren();
    },
    { once: true },
  );
  render();
}
