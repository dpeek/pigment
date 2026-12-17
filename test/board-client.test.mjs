import test from "node:test";
import assert from "node:assert/strict";
import { mock } from "bun:test";
import { writeBoardStore } from "../src/board/store.ts";
import { emptyBoardScene } from "../src/board/document.ts";

let transport, replica, latest;
class TestSocket extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    transport = this;
  }
  close() {
    this.dispatchEvent(new Event("close"));
  }
}
mock.module("partysocket/ws", () => ({ default: TestSocket }));
mock.module("tinybase/synchronizers/synchronizer-ws-client", () => ({
  async createWsSynchronizer(store) {
    replica = store;
    return {
      async startAutoLoad() {
        writeBoardStore(store, latest.scene, latest.revision);
      },
      destroy() {},
    };
  },
}));
const {
  connectBoard,
  duplicateBoard,
  hasQueuedEdits,
  openBoard,
  requestViewLink,
  rootPage,
  subscribeBoardView,
} = await import("../src/board/client.ts");

function installGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  });
}

test("a view session ignores queued edits and catches up after a reconnect", async (t) => {
  const origin = "https://gpui.test";
  const pathname = "/b/board/view-token";
  installGlobal(t, "location", new URL(pathname, origin));
  const pending = JSON.stringify([
    { requestId: "old-edit", operations: [{ op: "delete", id: "shape" }] },
  ]);
  const storageCalls = [];
  installGlobal(t, "sessionStorage", {
    getItem(key) {
      storageCalls.push(key);
      return pending;
    },
    setItem(key) {
      storageCalls.push(key);
    },
    removeItem(key) {
      storageCalls.push(key);
    },
  });
  const requests = [];
  const scene = emptyBoardScene();
  const syncUrl = pathname + "/sync";
  const assetsUrl = pathname + "/assets";
  installGlobal(t, "fetch", async (url, options) => {
    requests.push([url, options?.method ?? "GET"]);
    return Response.json({
      access: "view",
      scene,
      revision: 2,
      syncUrl,
      assetsUrl,
    });
  });
  const board = await openBoard();
  assert.deepEqual(board, {
    access: "view",
    scene,
    revision: 2,
    syncUrl,
    assetsUrl,
  });
  const published = [],
    statuses = [];
  const controller = new AbortController();
  t.after(() => controller.abort());
  assert.throws(
    () =>
      connectBoard(
        board,
        () => {},
        () => {},
        controller.signal,
      ),
    /edit link/,
  );
  const subscription = subscribeBoardView(
    board,
    (value) => published.push(value),
    (value) => statuses.push(value),
    controller.signal,
  );
  assert.equal(subscription, undefined);
  assert.equal(transport.url, "wss://gpui.test" + syncUrl);
  assert.deepEqual(statuses, ["Connecting…"]);

  latest = { scene, revision: 2 };
  transport.dispatchEvent(new Event("open"));
  await Bun.sleep(0);
  assert.deepEqual(statuses, ["Connecting…", "Live"]);
  assert.deepEqual(published, []);
  const added = {
    ...scene,
    children: [{ id: "a", type: "rect", x: 0, y: 0, width: 30, height: 30 }],
  };
  writeBoardStore(replica, added, 3);
  assert.deepEqual(published, [added]);
  transport.close();
  assert.equal(statuses.at(-1), "Reconnecting…");
  latest = { scene, revision: 4 };
  transport.dispatchEvent(new Event("open"));
  await Bun.sleep(0);
  assert.deepEqual(published, [added, scene]);
  assert.equal(statuses.at(-1), "Live");

  controller.abort();
  writeBoardStore(replica, added, 5);
  assert.deepEqual(published, [added, scene]);
  assert.deepEqual(requests, [[pathname + "?view=scene", "GET"]]);
  assert.deepEqual(storageCalls, []);
});

test("requesting a view link uses the edit capability and returns an absolute same-origin URL", async (t) => {
  const origin = "https://gpui.test";
  installGlobal(t, "location", new URL("/b/board/edit-token", origin));
  const board = {
    access: "edit",
    viewLinkUrl: "/b/board/edit-token/view-link",
  };
  const requests = [];
  let url = "/b/board/view-token";
  installGlobal(t, "fetch", async (endpoint, options) => {
    requests.push([endpoint, options.method]);
    return Response.json({ url });
  });
  assert.equal(await requestViewLink(board), origin + url);
  assert.deepEqual(requests, [[origin + board.viewLinkUrl, "POST"]]);
  url = "https://elsewhere.test/b/id/token";
  await assert.rejects(requestViewLink(board), /different site/);
});

test("duplicating from Home uses the selected link and only opens a same-origin copy", async (t) => {
  const origin = "https://gpui.test";
  installGlobal(t, "location", new URL("/?home", origin));
  const source = "/b/board/view-token";
  const copy = "/b/copy/edit-token";
  let result = Response.json({ url: copy, boardId: "copy" }, { status: 201 });
  installGlobal(t, "fetch", async (endpoint, options) => {
    assert.equal(endpoint, origin + source + "/duplicate");
    assert.equal(options.method, "POST");
    return result;
  });
  assert.deepEqual(await duplicateBoard(source), {
    path: copy,
    boardId: "copy",
  });
  result = Response.json({ url: "https://elsewhere.test" + copy });
  await assert.rejects(duplicateBoard(source), /different site/);
  result = Response.json({}, { status: 503 });
  await assert.rejects(duplicateBoard(source), /503/);
});

test("New artboard creates a board and carries only the remaining options into its URL", async (t) => {
  const location = new URL("https://gpui.test/?new&paths=slug");
  const url = "/b/board/edit-token";
  const scene = emptyBoardScene();
  const snapshot = {
    access: "edit",
    scene,
    revision: 0,
    syncUrl: `${url}/sync`,
    assetsUrl: `${url}/assets`,
    operationsUrl: `${url}/operations`,
    viewLinkUrl: `${url}/view-link`,
  };
  installGlobal(t, "location", location);
  installGlobal(t, "history", {
    replaceState(_state, _title, path) {
      location.href = new URL(path, location);
    },
  });
  const requests = [];
  installGlobal(t, "fetch", async (endpoint, options) => {
    requests.push([endpoint, options.method ?? "GET"]);
    return Response.json(options.method === "POST" ? { url } : snapshot);
  });
  assert.equal(rootPage(), "new");
  assert.deepEqual(await openBoard(), snapshot);
  assert.equal(rootPage(), undefined);
  assert.equal(location.pathname + location.search, `${url}?paths=slug`);
  assert.deepEqual(requests, [
    ["/api/boards", "POST"],
    [`${url}?view=scene`, "GET"],
  ]);
});

test("Home can detect a board's unfinished saves after navigation", async (t) => {
  const storage = new Map();
  installGlobal(t, "location", new URL("https://gpui.test/b/board/edit-token"));
  installGlobal(t, "sessionStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  });
  installGlobal(t, "window", new EventTarget());
  window.clearTimeout = clearTimeout;
  const controller = new AbortController();
  const scene = emptyBoardScene();
  const response = Promise.withResolvers();
  installGlobal(t, "fetch", () => response.promise);
  const saved = Promise.withResolvers();
  const session = connectBoard(
    {
      access: "edit",
      scene,
      revision: 0,
      syncUrl: "/sync",
      operationsUrl: "/operations",
    },
    () => saved.resolve(),
    () => {},
    controller.signal,
  );
  assert.equal(hasQueuedEdits("board"), false);
  session.commit([
    {
      op: "create",
      parentId: null,
      node: { id: "shape", type: "rect", name: "Shape" },
    },
  ]);
  location.pathname = "/";
  assert.equal(hasQueuedEdits("board"), true);
  assert.equal(hasQueuedEdits("another"), false);
  const saving = session.saving;
  assert.ok(saving);
  assert.equal(session.savedSnapshot, undefined);
  response.resolve(Response.json({ scene, revision: 1 }));
  await saving;
  assert.equal(session.savedSnapshot.revision, 1);
  assert.equal(session.saving, undefined);
  await saved.promise;
  controller.abort();
  assert.equal(hasQueuedEdits("board"), false);
});

test("the landing page and existing Home bookmarks show the gallery without creating a board", async (t) => {
  const location = new URL("https://gpui.test/");
  installGlobal(t, "location", location);
  installGlobal(t, "fetch", () => assert.fail("Unexpected board request"));
  for (const query of ["", "?home", "?paths=slug", "?ref=example"]) {
    location.search = query;
    assert.equal(rootPage(), "home");
    assert.equal(await openBoard(), undefined);
  }
});

test("demo and playground links bypass the gallery without creating a board", async (t) => {
  const location = new URL("https://gpui.test/");
  installGlobal(t, "location", location);
  installGlobal(t, "fetch", () => assert.fail("Unexpected board request"));
  for (const route of [
    "?demo=glass",
    "#editor",
    "#icons",
    "#components/button",
  ]) {
    location.href = "https://gpui.test/" + route;
    assert.equal(rootPage(), undefined);
    assert.equal(await openBoard(), undefined);
  }
});

test("a gallery link must point to a matching published snapshot", async (t) => {
  const location = new URL("https://gpui.test/gallery/link/extra");
  installGlobal(t, "location", location);
  const requests = [];
  installGlobal(t, "fetch", async (url, options) => {
    requests.push([url, options.method ?? "GET"]);
    return Response.json({
      access: "view",
      revision: 0,
      community: { id: crypto.randomUUID() },
      scene: emptyBoardScene(),
    });
  });
  await assert.rejects(openBoard(), /unavailable/);
  assert.deepEqual(requests, []);
  location.pathname = "/gallery/" + crypto.randomUUID();
  await assert.rejects(openBoard(), /unavailable/);
  assert.deepEqual(requests, [[location.pathname + "?view=scene", "GET"]]);
});

test("opening the moderation queue never allocates a new artboard", async (t) => {
  installGlobal(t, "location", new URL("https://gpui.test/?review"));
  installGlobal(t, "fetch", () => assert.fail("Unexpected board creation"));
  assert.equal(rootPage(), "review");
  assert.equal(await openBoard(), undefined);
});

for (const [kind, id] of [
  ["slug", "blue-hour"],
  ["UUID", crypto.randomUUID()],
]) {
  test(`a gallery ${kind} loads the published scene, metadata and local asset endpoint`, async (t) => {
    const community = {
      id,
      title: "Daybreak",
      creator: { id: crypto.randomUUID(), username: "sky" },
      description: "A morning study",
    };
    const path = "/gallery/" + id;
    installGlobal(t, "location", new URL(path, "https://gpui.test"));
    installGlobal(t, "fetch", async (url, options) => {
      assert.equal(url, path + "?view=scene");
      assert.equal(options.method ?? "GET", "GET");
      return Response.json({
        access: "view",
        revision: 0,
        scene: emptyBoardScene(),
        community,
        assetsUrl: "https://elsewhere.test/assets",
      });
    });
    const gallery = await openBoard();
    assert.equal(gallery.access, "view");
    assert.equal(gallery.assetsUrl, path + "/assets");
    assert.deepEqual(gallery.community, community);
    assert.equal(gallery.syncUrl, undefined);
    assert.equal(gallery.operationsUrl, undefined);
  });
}
