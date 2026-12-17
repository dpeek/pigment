import type { PreviewSize, Library } from "./community.ts";
import type { Identity } from "./identity.ts";
import type { createPublicLikes } from "./gallery.ts";
import {
  browserStorage,
  type RecentBoard,
  type createRecents,
} from "./recents.ts";

type Change = { source: "gallery" | "board"; id: string; liked: boolean };
const libraryPrefix = "gpui.library.v1.";

async function post(
  account: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const response = await fetch("/api/library" + path, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "origin",
    headers: { "X-GPUI-Account": account, "Content-Type": "application/json" },
    body: body instanceof Blob ? body : JSON.stringify(body),
    keepalive: body instanceof Blob && body.size < 60000,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  });
  // A stale offline reaction to a forgotten or delisted item must not block
  // the rest of the queue. Refreshing the library removes that item.
  if (path === "/like" && response.status === 404) return;
  if (!response.ok) throw new Error("Library unavailable");
  return response.json();
}

export async function uploadThumbnail(
  owner: string,
  id: string,
  revision: number,
  thumbnail: string,
  preview?: PreviewSize,
) {
  const image = await (await fetch(thumbnail)).blob();
  const { width, height } = preview ?? { width: 448, height: 280 };
  return post(
    owner,
    `/${id}/preview?revision=${revision}&width=${width}&height=${height}`,
    image,
  );
}

export async function forgetCreation(owner: string, id: string) {
  await post(owner, "/forget", { id });
  try {
    browserStorage()?.removeItem(libraryPrefix + owner);
  } catch {
    /* The server already hid the board. */
  }
}

export function libraryBoards(
  user: Identity,
  library: Library | undefined,
  recent: RecentBoard[],
) {
  const local = new Map(
    recent
      .filter((b) => !b.creatorId || b.creatorId === user.id)
      .map((b) => [b.id, b]),
  );
  if (!library) return [...local.values()];
  const result: RecentBoard[] = [];
  for (const item of library.boards) {
    const here = local.get(item.id);
    local.delete(item.id);
    const useLocal =
      here?.thumbnail &&
      (item.thumbnail === undefined ||
        (here.thumbnailRevision ?? -1) >= item.thumbnail);
    result.push({
      id: item.id,
      publishedId: item.publishedId,
      creatorId: user.id,
      access: "edit",
      path: "/api/library/" + item.id + "/open",
      creator: user.profileId
        ? { id: user.profileId, username: user.username }
        : here?.creator,
      name: item.title ?? here?.name ?? "",
      description: item.description,
      liked: item.liked,
      opened: Math.max(here?.opened ?? 0, item.modified),
      thumbnail: useLocal
        ? here.thumbnail
        : item.thumbnail === undefined
          ? undefined
          : "/api/library/" + item.id + "/preview?v=" + item.thumbnail,
      preview: useLocal ? here.preview : item.preview,
    });
  }
  // A missing owned board may have been forgotten on another device.
  return result
    .concat([...local.values()].filter((b) => !b.creatorId))
    .sort((a, b) => b.opened - a.opened);
}

// Cached metadata never contains edit URLs. Pending likes are explicit assignments
// so a retry cannot accidentally toggle an item twice.
export function createLibrary(
  user: Identity,
  recents: ReturnType<typeof createRecents>,
  legacy: ReturnType<typeof createPublicLikes>,
  signal: AbortSignal,
  changed: () => void,
) {
  const storage = browserStorage();
  const key = libraryPrefix + user.id;
  const queueKey = key + ".pending";
  const pending = new Map<string, Change>();
  let data: Library | undefined;
  let failed = false;
  let running = false;
  let rerun = false;
  try {
    const cache = JSON.parse(storage?.getItem(key) ?? "null");
    if (Array.isArray(cache?.boards) && Array.isArray(cache?.likes))
      data = cache;
    for (const item of JSON.parse(
      storage?.getItem(queueKey) ?? "[]",
    ) as Change[])
      pending.set(item.source + ":" + item.id, item);
  } catch {
    /* Storage is optional. */
  }
  function cachePending() {
    try {
      if (pending.size)
        storage?.setItem(queueKey, JSON.stringify([...pending.values()]));
      else storage?.removeItem(queueKey);
    } catch {
      /* Keep the queue in memory. */
    }
  }
  function publicLikes() {
    const likes = new Set(data?.likes ?? legacy.ids());
    for (const item of pending.values())
      if (item.source === "gallery") {
        if (item.liked) likes.add(item.id);
        else likes.delete(item.id);
      }
    return likes;
  }
  function list() {
    const boards = libraryBoards(user, data, recents.list());
    for (const board of boards) {
      const item = pending.get("board:" + board.id);
      if (item) board.liked = item.liked;
    }
    return boards;
  }
  async function sync() {
    if (signal.aborted) return;
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    try {
      const local = recents
        .list()
        .filter(
          (item) =>
            item.creatorId === user.id ||
            (!!user.profileId && item.creator?.id === user.profileId),
        );
      const known = new Set(data?.boards.map((item) => item.id));
      const refs = local
        .filter((item) => !known.has(item.id) || item.liked)
        .map(({ id, liked }) => ({ id, liked }));
      const likes = legacy.ids();
      // Import IDs only. The server verifies both creator identity and publication.
      while (refs.length || likes.length) {
        const batch = {
          boards: refs.splice(0, 24),
          likes: likes.splice(0, 100),
        };
        await post(user.id, "/import", batch, signal);
        for (const id of batch.likes) legacy.set(id, false);
        for (const board of batch.boards)
          if (board.liked) recents.update(board.id, { liked: false });
      }
      for (const [id, change] of pending) {
        await post(user.id, "/like", change, signal);
        if (pending.get(id) === change) pending.delete(id);
        cachePending();
      }
      const next: Library = await post(user.id, "", undefined, signal);
      if (signal.aborted) return;
      data = next;
      failed = false;
      try {
        storage?.setItem(key, JSON.stringify(data));
      } catch {
        /* Use live data. */
      }
      // Only backfill owner-verified boards. Never upload collaborators' links or previews.
      const owned = new Map(next.boards.map((board) => [board.id, board]));
      for (const board of local) {
        const item = owned.get(board.id);
        if (
          board.thumbnail &&
          item &&
          board.thumbnailRevision !== -1 &&
          (item.thumbnail === undefined ||
            (board.thumbnailRevision ?? -1) > item.thumbnail)
        ) {
          void uploadThumbnail(
            user.id,
            board.id,
            board.thumbnailRevision ?? item.revision,
            board.thumbnail,
            board.preview,
          ).catch(() => {});
        }
      }
    } catch {
      failed = true;
    } finally {
      running = false;
      if (!signal.aborted) changed();
      if (rerun) {
        rerun = false;
        void sync();
      }
    }
  }
  return {
    sync,
    list,
    publicLikes,
    get failed() {
      return failed;
    },
    set(change: Change) {
      pending.set(change.source + ":" + change.id, change);
      cachePending();
      void sync();
    },
  };
}
