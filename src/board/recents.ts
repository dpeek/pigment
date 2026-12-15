import { basePath } from "../base-path.ts";
import type { Board } from "./client.ts";

export type RecentBoard = {
  id: string;
  path: string;
  access: Board["access"];
  name: string;
  pinned: boolean;
  opened: number;
  thumbnail?: string;
};

export const recentPrefix = "pigment.recent.v1.";
const maxUnpinned = 24;
const uuid =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const boardPath = new RegExp(`^${basePath}/b/(${uuid})/${uuid}$`);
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
    if (
      typeof item?.path !== "string" ||
      boardPath.exec(item.path)?.[1] !== id ||
      (item.access !== "view" && item.access !== "edit") ||
      !Number.isSafeInteger(item.opened) ||
      item.opened < 0 ||
      item.opened > 8.64e15
    )
      return;
    return {
      id,
      path: item.path,
      access: item.access,
      opened: item.opened,
      name: typeof item.name === "string" ? item.name.trim().slice(0, 100) : "",
      pinned: item.pinned === true,
      thumbnail:
        typeof item.thumbnail === "string" && validPreview.test(item.thumbnail)
          ? item.thumbnail
          : undefined,
    };
  } catch {
    return;
  }
}

function browserStorage() {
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
    return [...memory.values()].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.opened - a.opened,
    );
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
      .filter((item) => !item.pinned)
      .slice(maxUnpinned))
      forget(item.id);
  }
  return {
    get persistent() {
      return !!storage;
    },
    list,
    read,
    forget,
    open(path: string, access: Board["access"]) {
      const id = boardPath.exec(path)?.[1];
      if (!id) throw new Error("Invalid artboard path");
      const existing = read(id);
      const keepEdit = existing?.access === "edit" && access === "view";
      const item: RecentBoard = {
        id,
        path: keepEdit ? existing.path : path,
        access: keepEdit ? "edit" : access,
        opened: Date.now(),
        pinned: existing?.pinned ?? false,
        name: existing?.name ?? "",
        thumbnail: existing?.thumbnail,
      };
      write(item);
      trim();
      return item;
    },
    update(
      id: string,
      change: Partial<Pick<RecentBoard, "name" | "pinned" | "thumbnail">>,
    ) {
      const item = read(id);
      // A pending image or another tab must never undo Forget.
      if (!item) return;
      const next = { ...item, ...change };
      next.name = next.name.trim().slice(0, 100);
      write(next);
      if (change.pinned === false) trim();
    },
    clear() {
      for (const item of list()) forget(item.id);
    },
  };
}
