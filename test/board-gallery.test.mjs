import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createPublicLikes,
  galleryCards,
  galleryTagUrl,
  readGalleryTags,
  toggleGalleryTag,
} from "../src/board/gallery.ts";

test("gallery filters round-trip through shared URLs and preserve unrelated options", () => {
  const home = new URL("https://gpui.app/?home&paths=slug");
  const published = toggleGalleryTag(home, "public");
  const both = toggleGalleryTag(published, "me");
  const mine = toggleGalleryTag(both, "public");
  const all = toggleGalleryTag(mine, "me");
  assert.equal(published.searchParams.get("tags"), "public");
  assert.deepEqual(readGalleryTags(both), ["me", "public"]);
  assert.deepEqual(readGalleryTags(toggleGalleryTag(both, "liked")), [
    "me",
    "liked",
    "public",
  ]);
  assert.equal(mine.searchParams.get("tags"), "me");
  assert.equal(all.searchParams.has("tags"), false);
  assert.equal(all.searchParams.get("paths"), "slug");
  assert.deepEqual(
    readGalleryTags(
      new URL("https://gpui.app/?tags=me,me,unknown&tags=others"),
    ),
    ["me", "public", "unknown"],
  );
  assert.deepEqual(readGalleryTags(new URL("https://gpui.app/?tags=unknown")), [
    "unknown",
  ]);
});

test("creator URLs use current names and resolve old me and UUID links once", () => {
  const creator = { id: crypto.randomUUID(), username: "silver-fish" };
  const profiles = new Map([
    [creator.id, creator],
    [creator.username, creator],
  ]);
  const home = new URL("https://gpui.test/");
  const mine = toggleGalleryTag(home, "me", creator.id, profiles);
  assert.equal(mine.searchParams.get("tags"), creator.username);
  mine.searchParams.append("tags", "me," + creator.id);
  const tags = readGalleryTags(mine, creator.id, profiles);
  assert.deepEqual(tags, [creator.id]);
  assert.equal(
    toggleGalleryTag(mine, "me", creator.id, profiles).href,
    home.href,
  );
  assert.equal(
    toggleGalleryTag(mine, creator.id, creator.id, profiles).href,
    home.href,
  );
  const legacy = new URL(
    "https://gpui.test/?home=1&tags=liked%2Cpublic%2C" +
      creator.id +
      ",Silver-Fish#gallery",
  );
  const canonical = galleryTagUrl(
    legacy,
    readGalleryTags(legacy, undefined, profiles),
    profiles,
  );
  assert.equal(
    canonical.href,
    "https://gpui.test/?home=1&tags=liked,public,silver-fish#gallery",
  );
  assert.equal(
    toggleGalleryTag(canonical, "silver-fish", undefined, profiles).search,
    "?home=1&tags=liked,public",
  );
  const cards = galleryCards(
    [
      { id: "saved", creatorId: "session" },
      { id: "shared", creatorId: "other" },
    ],
    [
      { id: "public", creator },
      { id: "another", creator: { id: "gpui", username: "gpui" } },
    ],
    tags,
    () => false,
    "session",
    creator.id,
  );
  assert.deepEqual(
    cards.map((item) => item.id),
    ["saved", "public"],
  );
});

test("creator tags combine with other tags and toggle by stable ID", () => {
  const id = crypto.randomUUID();
  const home = new URL("https://gpui.test/?tags=gpui");
  const users = toggleGalleryTag(home, id);
  const combined = toggleGalleryTag(users, "liked");
  assert.deepEqual(readGalleryTags(combined), ["liked", "gpui", id]);
  assert.deepEqual(readGalleryTags(toggleGalleryTag(combined, "gpui")), [
    "liked",
    id,
  ]);
  assert.deepEqual(readGalleryTags(toggleGalleryTag(users, id)), ["gpui"]);
});

test("one mosaic filters by creator, keeps preview sizes and separates public likes from board IDs", () => {
  const preview = { width: 300, height: 448 };
  const boards = [
    {
      id: "one",
      path: "/b/one/edit",
      access: "edit",
      creatorId: "creator",
      name: "Study",
      creator: { id: "gpui", username: "gpui" },
      preview,
      liked: false,
    },
    { id: "two", path: "/b/two/view", access: "view", name: "", liked: true },
  ];
  const published = [
    {
      id: "one",
      title: "Study",
      creator: { id: "gpui", username: "gpui" },
      preview,
    },
  ];
  const cards = (...tags) =>
    galleryCards(boards, published, tags, (id) => id === "one", "creator");
  const all = cards();
  assert.deepEqual(cards("me", "public"), [all[0], all[2]]);
  assert.deepEqual(cards("me"), [all[0]]);
  assert.deepEqual(cards("public"), [all[2]]);
  assert.deepEqual(cards("liked"), all.slice(1));
  assert.deepEqual(cards("me", "liked"), all);
  assert.deepEqual(
    all.map(({ liked }) => liked),
    [false, true, true],
  );
  assert.equal(all[0].path, boards[0].path);
  assert.equal(all[0].title, all[2].title);
  assert.deepEqual(all[0].creator, all[2].creator);
  assert.deepEqual(cards("gpui"), [all[0], all[2]]);
  assert.deepEqual(all[0].preview, all[2].preview);
  assert.equal(all[1].title, "Untitled artboard");
  assert.equal(all[2].image, "/gallery/one/preview?gallery=1");
});

test("only an included owner edit tile replaces its latest published snapshot", () => {
  const creator = { id: crypto.randomUUID(), username: "silver-fish" };
  const board = {
    creator,
    creatorId: "owner",
    id: "draft",
    access: "edit",
    path: "/api/library/draft/open",
    name: "Revised",
    liked: false,
    publishedId: "study",
  };
  const snapshot = { creator, id: "study", title: "Study" };
  const other = { ...snapshot, id: "other" };
  const cards = (tags, user = "owner", entry = board) =>
    galleryCards(
      [entry],
      [snapshot, other],
      tags,
      (id) => id === "study",
      user,
      creator.id,
    );
  for (const tags of [[], [creator.id], [creator.id, "public"]]) {
    const feed = cards(tags);
    assert.deepEqual(
      feed.map((item) => item.id),
      ["draft", "other"],
    );
    assert.equal(feed[0].path, board.path);
    assert.equal(feed[0].publishedPath, "/gallery/study");
    assert.equal(feed[0].image, "/gallery/study/preview");
    assert.equal(feed[0].liked, false);
  }
  assert.deepEqual(
    cards(["public"]).map((item) => item.id),
    ["study", "other"],
  );
  assert.deepEqual(
    cards(["liked"]).map((item) => item.id),
    ["study"],
  );
  assert.equal(cards([], "collaborator").length, 3);
  assert.equal(
    cards([], "owner", { ...board, thumbnail: "draft-preview" })[0].image,
    "draft-preview",
  );
  assert.equal(cards([], "owner", { ...board, access: "view" }).length, 3);
});

test("a shared edit link, a matching byline and an unclaimed board never establish authorship", () => {
  const boards = [
    { id: "old", access: "edit" },
    { id: "shared", access: "edit", author: "same", creatorId: "former" },
    { id: "mine", access: "view", author: "Studio", creatorId: "current" },
  ];
  const ids = (tags, user) =>
    galleryCards(boards, [], tags, () => false, user).map((item) => item.id);
  assert.deepEqual(ids(["me"], "current"), ["mine"]);
  assert.deepEqual(ids(["public"], "current"), []);
  assert.deepEqual(ids(["me"]), []);
  assert.deepEqual(ids([]), ["old", "shared", "mine"]);
});

test("public likes toggle across visits, independent of board storage and other items", () => {
  const map = new Map();
  const storage = {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index],
    getItem: (id) => map.get(id),
    setItem: (id, v) => map.set(id, v),
    removeItem: (id) => map.delete(id),
  };
  const likes = createPublicLikes(storage);
  likes.set("one", true);
  const other = createPublicLikes(storage);
  assert.equal(other.has("one"), true);
  other.set("two", true);
  other.set("one", false);
  assert.equal(likes.has("one"), false);
  assert.equal(likes.has("two"), true);
  assert.equal(map.size, 1);
  map.set("gpui.like.v1.../private", "1");
  assert.deepEqual(likes.ids(), ["two"]);
  const blocked = createPublicLikes({
    setItem() {
      throw new Error("denied");
    },
  });
  blocked.set("one", true);
  assert.equal(blocked.persistent, false);
  assert.equal(blocked.has("one"), true);
});
