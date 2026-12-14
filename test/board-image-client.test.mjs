import assert from "node:assert/strict";
import test from "node:test";
import { emptyBoardScene } from "../src/board/document.ts";
import {
  BoardImageImportError,
  MAX_BOARD_IMAGE_BYTES,
} from "../src/board/image-assets.ts";
import { createBoardImages } from "../src/board/image-client.ts";

const id = "a".repeat(64),
  otherId = "b".repeat(64);
const assetsUrl = "/pigment/b/board/capability/assets";
const image = (assetId) => ({ type: "image", assetId });
const rect = (layerId, paintId) => ({
  id: layerId,
  type: "rect",
  x: 0,
  y: 0,
  width: 20,
  height: 20,
  fill: image(paintId),
});
const file = () =>
  new File(["image bytes"], "cover.png", { type: "image/png" });
const scene = (...children) => ({ ...emptyBoardScene(), children });

function fixture(
  t,
  request,
  {
    access = "edit",
    initial = scene(),
    decode,
    maxTextureDimension2D = 1024,
  } = {},
) {
  const calls = [],
    registered = [],
    removed = [],
    closed = [];
  let frames = 0;
  const originalFetch = globalThis.fetch,
    originalDecode = globalThis.createImageBitmap;
  globalThis.fetch = async (path, init) => {
    calls.push([path, init.method ?? "GET"]);
    return request(path, init);
  };
  globalThis.createImageBitmap = async (blob) => ({
    width: 32,
    height: 32,
    close() {
      closed.push(blob);
    },
    ...(await decode?.(blob)),
  });
  const controller = new AbortController();
  const images = createBoardImages(
    { access, assetsUrl, scene: initial },
    {
      maxTextureDimension2D,
      registerImage(key) {
        registered.push(key);
      },
      removeImage(key) {
        removed.push(key);
      },
    },
    () => frames++,
    controller.signal,
  );
  t.after(() => {
    controller.abort();
    globalThis.fetch = originalFetch;
    if (originalDecode === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = originalDecode;
  });
  return {
    ...images,
    calls,
    registered,
    removed,
    closed,
    frames: () => frames,
    controller,
  };
}

async function until(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await Bun.sleep(10);
  }
  assert.fail("Timed out waiting for an image");
}

test("a viewer shares duplicate and alternate fills and releases the last reference", async (t) => {
  const frame = {
    ...rect("frame", id),
    type: "frame",
    fillAlternate: image(otherId),
    children: [rect("inside", id)],
  };
  const pending = Promise.withResolvers();
  const board = fixture(
    t,
    async (url) => {
      if (url.endsWith(id)) await pending.promise;
      return new Response(file());
    },
    { access: "view", initial: scene(rect("first", id)) },
  );
  board.hydrate(scene(frame));
  board.hydrate(scene(frame, rect("copy", id)));
  assert.deepEqual(board.calls, [
    [assetsUrl + "/" + id, "GET"],
    [assetsUrl + "/" + otherId, "GET"],
  ]);
  pending.resolve();
  await until(() => board.frames() === 2);
  board.hydrate(scene(rect("copy", id)));
  assert.deepEqual(board.removed, [otherId]);
  assert.equal(board.calls.length, 2);
  board.hydrate(scene(frame));
  await until(() => board.frames() === 3);
  assert.deepEqual(board.registered.toSorted(), [id, otherId, otherId]);
  assert.deepEqual(board.calls.at(-1), [assetsUrl + "/" + otherId, "GET"]);
  assert.equal(board.closed.length, 3);
  await assert.rejects(
    board.importImage(file(), new AbortController().signal),
    /edit link/,
  );
  board.controller.abort();
  assert.deepEqual(board.removed.toSorted(), [id, otherId, otherId]);
});

test("an image read retries transient failures and ignores an undecodable asset independently", async (t) => {
  let attempts = 0;
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args);
  t.after(() => {
    console.warn = warn;
  });
  const board = fixture(
    t,
    (url) => {
      if (url.endsWith(otherId))
        return new Response(new Blob(["bad"], { type: "image/png" }));
      return ++attempts === 1
        ? new Response(null, { status: 503 })
        : new Response(file());
    },
    {
      access: "view",
      initial: scene(rect("retry", id), rect("bad", otherId)),
      async decode(blob) {
        if ((await blob.text()) === "bad") throw new Error("Invalid PNG");
      },
    },
  );
  await until(() => board.frames() === 1);
  board.hydrate(scene(rect("retry", id), rect("bad", otherId)));
  assert.deepEqual(board.registered, [id]);
  assert.equal(attempts, 2);
  assert.equal(warnings.length, 1);
  assert.equal(
    board.calls.filter(([path]) => path.endsWith(otherId)).length,
    1,
  );
});

test("uploads return a durable ID, close bitmaps and keep one texture for duplicates and undo", async (t) => {
  const picture = file();
  const board = fixture(t, (_path, init) => {
    assert.equal(init.method, "POST");
    assert.equal(init.body, picture);
    return Response.json({ assetId: id }, { status: 201 });
  });
  const signal = new AbortController().signal;
  assert.equal(await board.importImage(picture, signal), id);
  board.hydrate(scene(rect("first", id)));
  assert.equal(await board.importImage(picture, signal), id);
  board.hydrate(scene());
  board.hydrate(scene(rect("undo", id)));
  assert.deepEqual(board.registered, [id]);
  assert.deepEqual(board.removed, []);
  assert.deepEqual(board.calls, [
    [assetsUrl, "POST"],
    [assetsUrl, "POST"],
  ]);
  assert.equal(board.closed.length, 2);
});

test("unusable images fail before upload, and server quota failures leave textures alone", async (t) => {
  const board = fixture(
    t,
    () => Response.json({ error: "This artboard is full." }, { status: 413 }),
    {
      async decode(blob) {
        return { width: (await blob.text()) === "too wide" ? 2048 : 2 };
      },
    },
  );
  const signal = new AbortController().signal;
  await assert.rejects(
    board.importImage(
      new File(["gif"], "file.gif", { type: "image/gif" }),
      signal,
    ),
    BoardImageImportError,
  );
  await assert.rejects(
    board.importImage(
      new File([new Uint8Array(MAX_BOARD_IMAGE_BYTES + 1)], "large.png", {
        type: "image/png",
      }),
      signal,
    ),
    BoardImageImportError,
  );
  await assert.rejects(
    board.importImage(
      new File(["too wide"], "big.png", { type: "image/png" }),
      signal,
    ),
    RangeError,
  );
  assert.deepEqual(board.calls, []);
  await assert.rejects(board.importImage(file(), signal), {
    message: "This artboard is full.",
  });
  assert.deepEqual(board.registered, []);
  assert.equal(board.frames(), 0);
  assert.equal(board.closed.length, 2);
});

test("a canceled import receipt never evicts or replaces another layer’s deduplicated texture", async (t) => {
  const pending = Promise.withResolvers();
  const board = fixture(
    t,
    (_url, init) =>
      init.method === "POST" ? pending.promise : new Response(file()),
    { initial: scene(rect("existing", id)) },
  );
  await until(() => board.frames() === 1);
  const edit = new AbortController();
  const upload = board.importImage(file(), edit.signal);
  await until(() => board.calls.length === 2);
  edit.abort();
  pending.resolve(Response.json({ assetId: id }));
  await assert.rejects(upload, { name: "AbortError" });
  assert.deepEqual(board.registered, [id]);
  assert.deepEqual(board.removed, []);
  assert.equal(board.closed.length, 2);
});

test("editor undo reloads evicted textures and immediately reuses recent textures within the byte budget", async (t) => {
  const third = "c".repeat(64);
  const a = rect("A", id),
    b = rect("B", otherId),
    c = rect("C", third);
  // Each decoded RGBA8 texture is 12 MiB. The editor retains up to 16 MiB outside the scene.
  const board = fixture(t, () => new Response(file()), {
    initial: scene(a, b),
    maxTextureDimension2D: 2048,
    decode: () => ({ width: 2048, height: 1536 }),
  });
  await until(() => board.frames() === 2);
  board.hydrate(scene(b));
  assert.deepEqual(board.removed, []);
  board.hydrate(scene(c));
  await until(() => board.frames() === 3);
  assert.deepEqual(board.removed, [id]);
  board.hydrate(scene(b, c));
  assert.equal(
    board.calls.length,
    3,
    "the most recently replaced image is still on the GPU",
  );
  board.hydrate(scene(a, b, c));
  await until(() => board.frames() === 4);
  assert.deepEqual(board.calls.at(-1), [assetsUrl + "/" + id, "GET"]);
  assert.deepEqual(
    board.removed,
    [id],
    "the budget never evicts referenced images",
  );
});

test("hydration bounds concurrent fetches and decodes on a board containing many images", async (t) => {
  const gate = Promise.withResolvers();
  const sources = ["a", "b", "c", "d", "e"].map((name) =>
    rect(name, name.repeat(64)),
  );
  let active = 0,
    peak = 0;
  const board = fixture(t, () => new Response(file()), {
    access: "view",
    initial: scene(...sources),
    async decode() {
      active++;
      peak = Math.max(peak, active);
      await gate.promise;
      active--;
    },
  });
  await until(() => active === 3);
  assert.equal(board.calls.length, 3);
  gate.resolve();
  await until(() => board.frames() === 5);
  assert.equal(peak, 3);
});

test("undo while an obsolete read is canceling starts one fresh load", async (t) => {
  const gate = Promise.withResolvers();
  let firstSignal;
  const withImage = scene(rect("layer", id));
  const board = fixture(
    t,
    async (_url, { signal }) => {
      if (!firstSignal) {
        firstSignal = signal;
        await gate.promise;
      }
      return new Response(file());
    },
    { initial: withImage },
  );
  board.hydrate(scene());
  assert.ok(firstSignal.aborted);
  board.hydrate(withImage);
  assert.equal(board.calls.length, 1);
  gate.resolve();
  await until(() => board.frames() === 1);
  assert.equal(board.calls.length, 2);
  assert.deepEqual(board.registered, [id]);
});
