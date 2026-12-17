import { basePath, legacyPath } from "../base-path.ts";
import { isProfileId, type PreviewSize, type Profile } from "./community.ts";
import type { Board } from "./client.ts";
import { boardIdPattern, linkKeyPattern } from "./links.ts";

export type RecentBoard = {
  id: string;
  path: string;
  access: Board["access"];
  creatorId?: string;
  publishedId?: string;
  name: string;
  liked: boolean;
  creator?: Profile;
  description?: string;
  preview?: PreviewSize;
  opened: number;
  thumbnail?: string;
  thumbnailRevision?: number;
};

export const recentPrefix = "pigment.recent.v1.";
const maxUnliked = 24;
const boardPath = new RegExp(
  `^${basePath}/b/(?:(${boardIdPattern})/)?${linkKeyPattern}$`,
);
const validId = new RegExp(`^${boardIdPattern}$`);
function pathId(path: string, boardId?: string) {
  const match = boardPath.exec(path);
  if (!match || (boardId && match[1] && match[1] !== boardId)) return;
  const id = match[1] ?? boardId;
  return id && validId.test(id) ? id : undefined;
}
const validPreview = /^data:image\/(webp|png|jpeg);base64,[a-z0-9+/]+=*$/i;

export function boardName(entry: Pick<RecentBoard, "name">) {
  return entry.name || "Untitled artboard";
}

export function copyName(
  source: Pick<RecentBoard, "name">,
  items: RecentBoard[],
  kind: "Copy" | "Remix" = "Copy",
) {
  const title = boardName(source).replace(/^Copy(?: \d+)? of /, "");
  const names = new Set(items.map(boardName));
  for (let n = 1; ; n++) {
    const prefix = n === 1 ? `${kind} of ` : `${kind} ${n} of `;
    const name = (prefix + title).slice(0, 100).trimEnd();
    if (!names.has(name)) return name;
  }
}

function decode(id: string, raw: string | null): RecentBoard | undefined {
  if (!raw) return;
  try {
    const item = JSON.parse(raw);
    if (typeof item?.path !== "string") return;
    // Normalize old local bookmarks on read, preserving their access and metadata.
    const path =
      !basePath && item.path.startsWith(legacyPath + "/b/")
        ? item.path.slice(legacyPath.length)
        : item.path;
    if (
      pathId(path, id) !== id ||
      (item.access !== "view" && item.access !== "edit") ||
      !Number.isSafeInteger(item.opened) ||
      item.opened < 0 ||
      item.opened > 8.64e15
    )
      return;
    return {
      id,
      path,
      access: item.access,
      creatorId:
        typeof item.creatorId === "string" ? item.creatorId : undefined,
      opened: item.opened,
      name: typeof item.name === "string" ? item.name.trim().slice(0, 100) : "",
      // Preserve existing bookmarks when upgrading from pins to likes.
      liked: item.liked === true || item.pinned === true,
      creator:
        typeof item.creator?.id === "string" &&
        isProfileId(item.creator.id) &&
        typeof item.creator.username === "string"
          ? item.creator
          : undefined,
      description:
        typeof item.description === "string" ? item.description : undefined,
      preview:
        Number.isSafeInteger(item.preview?.width) &&
        item.preview.width > 0 &&
        Number.isSafeInteger(item.preview?.height) &&
        item.preview.height > 0
          ? { width: item.preview.width, height: item.preview.height }
          : undefined,
      thumbnail:
        typeof item.thumbnail === "string" && validPreview.test(item.thumbnail)
          ? item.thumbnail
          : undefined,
      ...(Number.isSafeInteger(item.thumbnailRevision) && {
        thumbnailRevision: item.thumbnailRevision,
      }),
    };
  } catch {
    return;
  }
}

export function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Keep capabilities on this device. One key per board avoids stale writes
 * clobbering other boards when several editor tabs are open. */
export function createRecents(storage = browserStorage()) {
  const memory = new Map<string, RecentBoard>();
  function read(id: string) {
    if (storage) {
      try {
        return decode(id, storage.getItem(recentPrefix + id));
      } catch {
        storage = undefined;
      }
    }
    return memory.get(id);
  }
  function write(item: RecentBoard) {
    memory.set(item.id, item);
    if (!storage) return;
    try {
      storage.setItem(recentPrefix + item.id, JSON.stringify(item));
    } catch {
      // Prioritize the link over a thumbnail when space runs out.
      try {
        storage.setItem(
          recentPrefix + item.id,
          JSON.stringify({ ...item, thumbnail: undefined }),
        );
      } catch {
        storage = undefined;
      }
    }
  }
  function list() {
    if (storage) {
      try {
        const loaded = new Map<string, RecentBoard>();
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (!key?.startsWith(recentPrefix)) continue;
          const id = key.slice(recentPrefix.length);
          const item = decode(id, storage.getItem(key));
          if (item) loaded.set(id, item);
        }
        memory.clear();
        for (const [id, item] of loaded) memory.set(id, item);
      } catch {
        storage = undefined;
      }
    }
    return [...memory.values()].sort((a, b) => b.opened - a.opened);
  }
  function forget(id: string) {
    memory.delete(id);
    try {
      storage?.removeItem(recentPrefix + id);
    } catch {
      storage = undefined;
    }
  }
  function trim() {
    for (const item of list()
      .filter((item) => !item.liked)
      .slice(maxUnliked))
      forget(item.id);
  }
  return {
    get persistent() {
      return !!storage;
    },
    list,
    read,
    forget,
    open(
      path: string,
      access: Board["access"],
      attribution?: Pick<Board, "creatorId" | "boardId">,
    ) {
      const id = pathId(path, attribution?.boardId);
      if (!id) throw new Error("Invalid artboard path");
      const cached = read(id);
      const creatorId = attribution ? attribution.creatorId : cached?.creatorId;
      // A view visit after switching identities must never inherit the
      // previous owner's cached edit capability.
      const existing =
        cached?.creatorId && cached.creatorId !== creatorId
          ? undefined
          : cached;
      const keepEdit = existing?.access === "edit" && access === "view";
      const item: RecentBoard = {
        id,
        path: keepEdit ? existing.path : path,
        access: keepEdit ? "edit" : access,
        creatorId,
        opened: Date.now(),
        liked: existing?.liked ?? false,
        creator: existing?.creator,
        description: existing?.description,
        preview: existing?.preview,
        name: existing?.name ?? "",
        thumbnail: existing?.thumbnail,
        ...(existing?.thumbnailRevision !== undefined && {
          thumbnailRevision: existing.thumbnailRevision,
        }),
      };
      write(item);
      trim();
      return item;
    },
    update(
      id: string,
      change: Partial<
        Pick<
          RecentBoard,
          | "name"
          | "liked"
          | "thumbnail"
          | "thumbnailRevision"
          | "preview"
          | "creator"
          | "description"
          | "creatorId"
        >
      >,
    ) {
      const item = read(id);
      // A pending image or another tab must never undo Forget.
      if (!item) return;
      const next = { ...item, ...change };
      next.name = next.name.trim().slice(0, 100);
      write(next);
      if (change.liked === false) trim();
    },
    clear() {
      for (const item of list()) forget(item.id);
    },
  };
}
