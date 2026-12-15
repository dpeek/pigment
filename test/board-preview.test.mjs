import { test, expect, afterEach } from "bun:test";
import { createSharePreview } from "../src/board/preview.ts";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const scene = { children: [{ type: "rect" }] };
const jpeg = new Blob(["pixels"], { type: "image/jpeg" });
const signal = new AbortController().signal;

test("sharing waits for confirmed edits and images, then reuses the upload for either link", async () => {
  let revision;
  let ready = false;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([url, init.method ?? "GET"]);
    if (init.method === "PUT") return Response.json({ revision });
    return Response.json({ revision: null });
  };
  let renders = 0;
  const prepare = createSharePreview(
    "/preview",
    () => (revision === undefined ? undefined : { scene, revision }),
    () => ready,
    async () => {
      renders++;
      return jpeg;
    },
    signal,
  );
  expect(calls).toEqual([]);
  const first = prepare();
  expect(calls).toEqual([]);
  revision = 0;
  await Bun.sleep(75);
  expect(renders).toBe(0);
  ready = true;
  expect(await first).toBe(0);
  expect(await prepare()).toBe(0);
  revision = 1;
  expect(await prepare()).toBe(1);
  expect(renders).toBe(2);
  expect(calls).toEqual([
    ["/preview", "GET"],
    ["/preview?revision=0", "PUT"],
    ["/preview", "GET"],
    ["/preview?revision=1", "PUT"],
  ]);
});

test("an existing server preview skips rendering and an edit during encoding discards the old pixels", async () => {
  let revision = 1;
  const uploads = [];
  globalThis.fetch = async (url, init) => {
    if (init.method === "PUT") uploads.push(url);
    return Response.json({ revision: 1 });
  };
  const prepare = createSharePreview(
    "/preview",
    () => ({ scene, revision }),
    () => true,
    async () => {
      if (revision === 2) revision++;
      return jpeg;
    },
    signal,
  );
  expect(await prepare()).toBe(1);
  revision++;
  expect(await prepare()).toBe(3);
  expect(uploads).toEqual(["/preview?revision=3"]);
});

test("blank boards, offline uploads, encoding errors and timeouts all allow an ordinary link", async () => {
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    if (init.method === "PUT") throw Error("offline");
    return Response.json({ revision: null });
  };
  const saved = () => ({ scene, revision: 1 });
  const prepare = (get, render, ready = true) =>
    createSharePreview("/preview", get, () => ready, render, signal, 60)();
  expect(
    await prepare(
      () => ({ scene: { children: [] }, revision: 0 }),
      async () => jpeg,
    ),
  ).toBeUndefined();
  expect(calls).toBe(0);
  expect(await prepare(saved, async () => jpeg)).toBeUndefined();
  expect(calls).toBe(2);
  expect(
    await prepare(saved, async () => {
      throw Error("encoding");
    }),
  ).toBeUndefined();
  expect(await prepare(saved, () => new Promise(() => {}))).toBeUndefined();
  expect(await prepare(saved, async () => jpeg, false)).toBeUndefined();
  expect(
    await prepare(
      () => undefined,
      async () => jpeg,
    ),
  ).toBeUndefined();
  expect(calls).toBe(5);
});
