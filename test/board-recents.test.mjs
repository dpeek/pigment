import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boardName,
  copyName,
  createRecents,
  recentPrefix,
} from "../src/board/recents.ts";

function localStore() {
  const data = new Map();
  return {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}
const path = (id = crypto.randomUUID()) =>
  "/b/" + id + "/" + crypto.randomUUID();
const thumb = "data:image/webp;base64,YWJj";

test("recent artboards remember local names and likes without losing edit access on a view visit", () => {
  const storage = localStore();
  const first = createRecents(storage);
  const item = first.open(path(), "view");
  assert.equal(boardName(item), "Untitled artboard");
  assert.equal(item.access, "view");
  first.update(item.id, { name: "  Blue hour  ", liked: true });
  const edit = path(item.id);
  first.open(edit, "edit");
  const other = createRecents(storage);
  other.open(item.path, "view");
  first.update(item.id, { thumbnail: thumb });
  other.open(path(), "edit");
  const items = other.list();
  assert.equal(items.length, 2);
  const found = items.find((entry) => entry.id === item.id);
  assert.deepEqual(found, {
    ...item,
    name: "Blue hour",
    path: edit,
    access: "edit",
    liked: true,
    thumbnail: thumb,
    opened: found.opened,
  });
});

test("a shared view cannot inherit a previous identity's personal edit link", () => {
  const recent = createRecents(localStore());
  const item = recent.open(path(), "edit", { creatorId: "owner" });
  assert.equal(
    recent.open(path(item.id), "view", { creatorId: "owner" }).path,
    item.path,
  );
  const view = recent.open(path(item.id), "view", {});
  assert.equal(view.access, "view");
  assert.notEqual(view.path, item.path);
  assert.equal(view.creatorId, undefined);
});

test("old local recents migrate pins to likes and keep edit access, names and thumbnails at the root", () => {
  const storage = localStore();
  const recent = createRecents(storage);
  const item = recent.open(path(), "edit");
  const saved = { ...item, name: "Orbit", liked: true, thumbnail: thumb };
  storage.setItem(
    recentPrefix + item.id,
    JSON.stringify({
      ...saved,
      liked: undefined,
      pinned: true,
      path: "/pigment" + saved.path,
    }),
  );
  assert.deepEqual(recent.list(), [saved]);
  assert.equal(recent.open(path(item.id), "view").path, saved.path);
  assert.equal(recent.read(item.id).access, "edit");
});

test("duplicate names stay distinct even for long names and copies of copies", () => {
  const source = { name: "Blue hour" };
  const copy = { name: copyName(source, [source]) };
  assert.equal(copy.name, "Copy of Blue hour");
  const second = { name: copyName(copy, [source, copy]) };
  assert.equal(second.name, "Copy 2 of Blue hour");
  assert.equal(copyName(second, [source, copy, second]), "Copy 3 of Blue hour");
  assert.equal(copyName({ name: "" }, []), "Copy of Untitled artboard");
  const long = { name: "A".repeat(100) };
  const first = { name: copyName(long, []) };
  assert.equal(first.name.length, 100);
  assert.match(copyName(long, [first]), /^Copy 2 of /);
});

test("recents limit ordinary entries while retaining likes, and clearing stays scoped to board links", (t) => {
  const storage = localStore();
  const recent = createRecents(storage);
  storage.setItem("pigment.theme", "dark");
  let time = 1234;
  const clock = Date.now;
  t.after(() => {
    Date.now = clock;
  });
  Date.now = () => time++;
  const liked = recent.open(path(), "edit");
  recent.update(liked.id, { liked: true });
  const entries = Array.from({ length: 25 }, () => recent.open(path(), "view"));
  assert.deepEqual(
    recent.list().map((e) => e.id),
    [
      ...entries
        .slice(1)
        .reverse()
        .map((e) => e.id),
      liked.id,
    ],
  );
  recent.forget(entries[24].id);
  recent.update(entries[24].id, { thumbnail: thumb });
  assert.equal(recent.read(entries[24].id), undefined);
  recent.update(liked.id, { liked: false });
  assert.equal(recent.list().at(-1).id, liked.id);
  recent.clear();
  assert.equal(storage.length, 1);
  assert.equal(storage.getItem("pigment.theme"), "dark");
});

test("a second tab's preview update cannot undo a rename or restore forgotten links", () => {
  const storage = localStore(),
    first = createRecents(storage),
    second = createRecents(storage);
  const item = first.open(path(), "edit");
  second.open(item.path, "edit");
  first.update(item.id, { name: "Orbit" });
  second.update(item.id, { thumbnail: thumb });
  assert.equal(first.read(item.id).name, "Orbit");
  first.clear();
  second.update(item.id, { thumbnail: thumb });
  assert.deepEqual(second.list(), []);
});

test("skip damaged records, external destinations and remote preview sources", () => {
  const storage = localStore(),
    recent = createRecents(storage);
  const good = recent.open(path(), "edit");
  const key = recentPrefix + good.id;
  storage.setItem(key, "{");
  assert.deepEqual(recent.list(), []);
  for (const dest of [
    "https://example.org" + good.path,
    "//example.org",
    "javascript:alert(1)",
    path(),
    good.path + "/operations",
  ]) {
    storage.setItem(key, JSON.stringify({ ...good, path: dest }));
    assert.deepEqual(recent.list(), []);
  }
  storage.setItem(
    key,
    JSON.stringify({ ...good, thumbnail: "https://example.org/image" }),
  );
  assert.equal(recent.list()[0].thumbnail, undefined);
});

test("storage denial degrades to memory and a quota error drops the preview before the link", () => {
  const broken = localStore();
  broken.getItem = () => {
    throw new Error("blocked");
  };
  const recent = createRecents(broken);
  const item = recent.open(path(), "view");
  assert.deepEqual(recent.list(), [item]);
  assert.equal(recent.persistent, false);
  const small = localStore(),
    save = small.setItem;
  small.setItem = (key, value) => {
    if (value.includes("thumbnail")) throw new Error("quota");
    save(key, value);
  };
  const list = createRecents(small);
  list.open(item.path, "edit");
  list.update(item.id, { name: "Untouched", thumbnail: thumb });
  const restored = createRecents(small).list()[0];
  assert.equal(restored.path, item.path);
  assert.equal(restored.name, "Untouched");
  assert.equal(restored.thumbnail, undefined);
});

test("remixes get independent local names without replacing the original", () => {
  const source = { name: "Blue hour" };
  const first = { name: copyName(source, [], "Remix") };
  assert.equal(first.name, "Remix of Blue hour");
  assert.equal(copyName(source, [first], "Remix"), "Remix 2 of Blue hour");
  assert.equal(source.name, "Blue hour");
});

test("new previews and artboard metadata survive a fresh visit with a view link", () => {
  const storage = localStore();
  const recent = createRecents(storage);
  const board = recent.open(path(), "edit");
  const details = {
    creatorId: crypto.randomUUID(),
    creator: { id: crypto.randomUUID(), username: "river" },
    description: "Night study",
    thumbnail: thumb,
    preview: { width: 224, height: 448 },
    liked: true,
  };
  recent.update(board.id, details);
  const opened = createRecents(storage).open(path(board.id), "view");
  assert.deepEqual(opened, { ...board, ...details, opened: opened.opened });
});

test("short links and old bookmarks share one recent entry under the stable board ID", () => {
  const storage = localStore();
  const recents = createRecents(storage);
  const previous = recents.open(path(), "edit");
  const edit = "/b/" + "e".repeat(22);
  const view = "/b/" + "v".repeat(22);
  recents.update(previous.id, { liked: true });
  recents.open(edit, "edit", { boardId: previous.id });
  recents.open(view, "view", { boardId: previous.id });
  const [item] = createRecents(storage).list();
  assert.equal(item.path, edit);
  assert.equal(item.liked, true);
  assert.equal(storage.length, 1);
  assert.throws(() => recents.open(edit, "edit"));
});
