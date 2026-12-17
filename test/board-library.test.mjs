import { test, expect } from "bun:test";
import { createLibrary, libraryBoards } from "../src/board/library.ts";
import { createPublicLikes } from "../src/board/gallery.ts";
import { createRecents } from "../src/board/recents.ts";

const user = {
  id: crypto.randomUUID(),
  profileId: crypto.randomUUID(),
  username: "silver-fish",
};
const id = crypto.randomUUID();
const creation = {
  id,
  publishedId: "sunrise-study",
  title: "Sunrise",
  description: "Morning light",
  modified: 90,
  revision: 5,
  thumbnail: 5,
  preview: { width: 224, height: 448 },
  liked: true,
};
const data = { boards: [creation], likes: ["study"] };

test("restored creations use owner-only URLs and merge with local visits without duplicates", () => {
  const owned = {
    id,
    creatorId: user.id,
    opened: 100,
    path: "/b/private",
    thumbnail: "local",
    thumbnailRevision: 3,
    liked: false,
  };
  const other = {
    id: crypto.randomUUID(),
    opened: 200,
    creatorId: "someone-else",
  };
  const shared = {
    id: crypto.randomUUID(),
    opened: 20,
    path: "/b/shared",
    access: "view",
  };
  const boards = libraryBoards(user, data, [other, shared, owned]);
  expect(boards.length).toBe(2);
  expect(boards[0]).toMatchObject({
    path: "/api/library/" + id + "/open",
    publishedId: "sunrise-study",
    thumbnail: "/api/library/" + id + "/preview?v=5",
    opened: 100,
    liked: true,
    name: "Sunrise",
    creator: { id: user.profileId, username: user.username },
  });
  expect(boards[1]).toBe(shared);
  expect(
    libraryBoards(user, data, [{ ...owned, thumbnailRevision: 6 }])[0]
      .thumbnail,
  ).toBe("local");
  expect(
    libraryBoards(user, { boards: [], likes: [] }, [owned, shared]),
  ).toEqual([shared]);
});

test("library sync imports IDs only, retries offline likes and skips stale reactions", async () => {
  const original = globalThis.fetch;
  const storage = new Map();
  const local = {
    get length() {
      return storage.size;
    },
    key: (i) => [...storage.keys()][i],
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const recents = createRecents(local);
  const likes = createPublicLikes(local);
  const path = "/b/" + id + "/" + crypto.randomUUID();
  recents.open(path, "edit");
  recents.update(id, { creatorId: user.id, liked: true });
  const sharedId = crypto.randomUUID();
  recents.open("/b/" + sharedId + "/" + crypto.randomUUID(), "edit");
  recents.update(sharedId, { liked: true });
  likes.set("study", true);
  const calls = [];
  let offline = false;
  const controller = new AbortController();
  let done = () => {};
  const client = createLibrary(user, recents, likes, controller.signal, () =>
    done(),
  );
  try {
    globalThis.fetch = async (url, options) => {
      if (offline) throw new Error("offline");
      const body = options.body ? JSON.parse(options.body) : null;
      calls.push({ url, body });
      if (url.endsWith("/like") && body.id === "gone")
        return new Response(null, { status: 404 });
      return Response.json(url === "/api/library" ? data : { ok: true });
    };
    await client.sync();
    expect(calls[0].body).toEqual({
      boards: [{ id, liked: true }],
      likes: ["study"],
    });
    expect(JSON.stringify(calls)).not.toContain(sharedId);
    expect(JSON.stringify(calls)).not.toContain(path);
    expect(likes.ids()).toEqual([]);
    expect(recents.read(sharedId).liked).toBe(true);
    offline = true;
    const settled = new Promise((resolve) => {
      done = resolve;
    });
    client.set({ source: "gallery", id: "gone", liked: true });
    await settled;
    expect(client.failed).toBe(true);
    expect(client.publicLikes().has("gone")).toBe(true);
    offline = false;
    await client.sync();
    expect(client.failed).toBe(false);
    expect(client.publicLikes().has("gone")).toBe(false);
    expect(client.publicLikes().has("study")).toBe(true);
  } finally {
    globalThis.fetch = original;
    controller.abort();
  }
});
