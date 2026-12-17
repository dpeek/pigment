import { test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { Miniflare } from "miniflare";
import { createMergeableStore } from "tinybase/mergeable-store";
import { createWsSynchronizer } from "tinybase/synchronizers/synchronizer-ws-client";
import { profilePath, galleryPath } from "../src/board/community.ts";
import { BoardImageStorage } from "../worker/image-storage.ts";
import {
  MAX_BOARD_IMAGE_BYTES,
  SOCIAL_IMAGE_VERSION,
} from "../src/board/image-assets.ts";

async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for the synchronized board.");
}

async function workerConfig() {
  const files = await Bun.build({
    entrypoints: ["worker/index.ts"],
    target: "browser",
    external: ["cloudflare:workers"],
  });
  if (!files.success)
    throw new AggregateError(files.logs, "Could not bundle worker");
  const appHtml = await Bun.file("index.html").text();
  return {
    name: "pigment",
    compatibilityDate: "2026-12-02",
    manifest: {
      mainModule: "index.js",
      modulesRoot: process.cwd(),
      modules: {
        "index.js": { type: "esm", contents: await files.outputs[0].text() },
      },
    },
    exports: {
      Account: { type: "durable-object", storage: "sqlite" },
      Artboard: { type: "durable-object", storage: "sqlite" },
      BoardLink: { type: "durable-object", storage: "sqlite" },
      BrowserSession: { type: "durable-object", storage: "sqlite" },
      Gallery: { type: "durable-object", storage: "sqlite" },
    },
    env: {
      GALLERY_MODERATOR_TOKEN: { type: "text", value: "test-only-moderator" },
      BOARD_IMAGES: { type: "r2", name: "pigment-board-images" },
      ASSETS: {
        type: "node-handler",
        handler(request, response) {
          if (request.url !== "/") {
            response.writeHead(404).end();
            return;
          }
          response.setHeader("Content-Type", "text/html");
          response.end(appHtml);
        },
      },
    },
  };
}

test("the old site redirects legacy pages while both hosts share the same board and gallery APIs", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  const oldSite = "https://dpeek.com/pigment";
  const app = "https://gpui.app";
  const worker = await runtime.getWorker("pigment");
  const get = (url, init) => worker.fetch(url, { redirect: "manual", ...init });
  const browse = (url) => get(url, { headers: { Accept: "text/html" } });
  try {
    for (const [from, to] of [
      ["", "/"],
      ["/", "/"],
      ["?demo=glass", "/?demo=glass"],
      ["/gallery/blue-hour?paths=slug", "/gallery/blue-hour?paths=slug"],
      ["//elsewhere.test/", "//elsewhere.test/"],
    ]) {
      const response = await browse(oldSite + from);
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe(app + to);
      const local = "http://127.0.0.1:5173";
      for (const origin of [local, app]) {
        const bookmark = await browse(origin + "/pigment" + from);
        expect(bookmark.status).toBe(308);
        expect(bookmark.headers.get("location")).toBe(origin + to);
      }
    }
    expect((await get(oldSite)).headers.get("location")).toBe(app + "/");
    const recent = await browse(oldSite + "/?recent");
    expect(recent.status).toBe(200);
    const html = await recent.text();
    expect(html).toContain('href="/pigment/fonts/pigment-fonts.css"');
    expect(html).toContain('src="/pigment/src/main.ts"');
    expect((await browse(app + "/")).status).toBe(200);
    expect((await browse(app + "/gallery/blue-hour")).status).toBe(404);
    for (const origin of [app, oldSite]) {
      const page = await get(origin + "/api/gallery");
      expect(page.status).toBe(200);
      expect(await page.json()).toEqual({ items: [], next: null });
    }
    const creation = await get(oldSite + "/api/boards", { method: "POST" });
    const { url } = await creation.json();
    expect(url).toStartWith("/pigment/b/");
    const path = url.slice("/pigment".length);
    const target = app + path;
    const redirect = await browse(oldSite + path);
    expect(redirect.headers.get("location")).toBe(target);
    expect(redirect.headers.get("referrer-policy")).toBe("no-referrer");
    expect((await browse(target)).status).toBe(200);
    const bookmark = await browse(app + url + "?paths=slug");
    expect(bookmark.headers.get("location")).toBe(target + "?paths=slug");
    expect(bookmark.headers.get("referrer-policy")).toBe("no-referrer");
    for (const [origin, prefix] of [
      [oldSite, "/pigment"],
      [app, ""],
    ]) {
      const snapshot = await (await get(origin + path)).json();
      expect(snapshot.access).toBe("edit");
      expect(snapshot.syncUrl).toBe(prefix + path + "/sync");
      expect(snapshot.schemaUrl).toBe(prefix + "/api/boards/schema");
      expect(snapshot.operationsUrl).toBe(prefix + path + "/operations");
    }
    const { url: view } = await (
      await get(target + "/view-link", { method: "POST" })
    ).json();
    expect(view).toStartWith("/b/");
    expect((await (await get(oldSite + view)).json()).access).toBe("view");
  } finally {
    await runtime.dispose();
  }
});

test("edit and view links share durable board updates and enforce role-specific HTTP access", async () => {
  const config = await workerConfig();
  const directory = await mkdtemp(join(tmpdir(), "pigment-worker-"));
  const start = () =>
    new Miniflare({
      resourcePersistencePath: directory,
      workers: [{ config, dev: {} }],
    });
  let runtime = start();
  let origin = (await runtime.ready).origin;
  const store = createMergeableStore();
  let socket, sync;
  async function connect(path) {
    socket = new WebSocket(origin.replace("http:", "ws:") + path);
    sync = await createWsSynchronizer(store, socket);
    await sync.startSync();
  }
  async function disconnect() {
    await sync?.destroy();
    socket?.close();
    sync = undefined;
  }
  const post = (path, body) =>
    fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
  const browse = (path) =>
    fetch(origin + path, { headers: { Accept: "text/html" } });
  try {
    const create = await post("/api/boards");
    expect(create.status).toBe(201);
    const { url } = await create.json();
    expect(url).toMatch(/^\/b\/[\w-]{22}$/);
    expect(create.headers.get("location")).toBe(url);
    const editJson = await fetch(origin + url);
    const snapshot = await editJson.json();
    expect(snapshot.schemaVersion).toBe(3);
    expect(snapshot.access).toBe("edit");
    expect(snapshot.layers).toEqual([]);
    expect(snapshot.schemaUrl).toBe("/api/boards/schema");
    expect(snapshot.agentGuideUrl).toBe("/agent?edit=" + url.slice(3));
    expect(editJson.headers.get("link")).toContain(
      `<${snapshot.agentGuideUrl}>; rel="help"`,
    );
    expect((await fetch(origin + snapshot.schemaUrl)).status).toBe(200);
    const otherToken =
      url.slice(0, url.lastIndexOf("/") + 1) + crypto.randomUUID();
    expect((await fetch(origin + otherToken)).status).toBe(404);
    expect((await post(otherToken + "/operations", {})).status).toBe(404);
    expect((await browse(otherToken + "?view=agent")).status).toBe(404);
    const editHtml = await browse(url);
    expect(editHtml.headers.get("link")).toContain(
      `<${snapshot.agentGuideUrl}>; rel="help"`,
    );
    const [editHead, editBody] = (await editHtml.text()).split("</head>");
    expect(editHead).toContain(
      `<link rel="help" href="${snapshot.agentGuideUrl}">`,
    );
    expect(editBody).toContain('<div id="board-header">');
    expect(editBody).not.toContain("view=agent");
    const editGuide = await browse(snapshot.agentGuideUrl);
    expect(editGuide.headers.get("content-type")).toContain("text/html");
    expect(editGuide.headers.get("referrer-policy")).toBe("no-referrer");
    const instructions = await editGuide.text();
    expect(instructions).toContain("This link grants edit access");
    expect(instructions).toContain(`href="${snapshot.schemaUrl}"`);
    expect(instructions).toContain("operationsUrl");
    expect(instructions).toContain(`href="${url}?format=json"`);
    expect(await (await browse(url + "?format=json")).json()).toEqual(snapshot);
    await connect(snapshot.syncUrl);
    await waitFor(() => store.getValue("revision") === 0);
    await disconnect();
    const [firstShare, secondShare] = await Promise.all([
      post(snapshot.viewLinkUrl),
      post(snapshot.viewLinkUrl),
    ]);
    const { url: viewerUrl } = await firstShare.json();
    expect(await secondShare.json()).toEqual({ url: viewerUrl });
    expect(viewerUrl).toMatch(/^\/b\/[\w-]{22}$/);
    expect(viewerUrl).not.toBe(url);
    const viewer = await (await fetch(origin + viewerUrl)).json();
    expect(viewer).toMatchObject({
      access: "view",
      layers: [],
      agentGuideUrl: "/agent?view=" + viewerUrl.slice(3),
    });
    expect(viewer.operationsUrl).toBeUndefined();
    expect(viewer.viewLinkUrl).toBeUndefined();
    expect(JSON.stringify(viewer)).not.toContain(url.split("/").pop());
    const html = await browse(viewerUrl);
    expect(html.status).toBe(200);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(html.headers.get("link")).not.toContain(url.split("/").pop());
    expect(html.headers.get("link")).toContain(
      `<${viewer.agentGuideUrl}>; rel="help"`,
    );
    const [viewerHead, viewerBody] = (await html.text()).split("</head>");
    expect(viewerHead).toContain(
      `<link rel="help" href="${viewer.agentGuideUrl}">`,
    );
    expect(viewerBody).not.toContain("view=agent");
    const viewerGuide = await (await browse(viewer.agentGuideUrl)).text();
    expect(viewerGuide).toContain("This link grants read-only access");
    expect(viewerGuide).toContain(
      `href="${viewerUrl}?view=scene&amp;format=json"`,
    );
    expect(viewerGuide).not.toContain("operationsUrl");
    expect(viewerGuide).not.toContain(url.split("/").pop());
    expect(
      await (await browse(viewer.sceneUrl + "&format=json")).json(),
    ).toMatchObject({ access: "view", scene: { children: [] } });
    expect((await post(viewerUrl + "/view-link")).status).toBe(403);
    await connect(viewer.syncUrl);
    const insert = {
      requestId: "insert",
      baseRevision: 0,
      operations: [
        {
          op: "create",
          parentId: null,
          node: {
            type: "frame",
            id: "card-frame",
            x: 320,
            y: 160,
            width: 180,
            height: 100,
          },
        },
        {
          op: "create",
          parentId: "card-frame",
          node: { type: "rect", id: "card", x: 16, y: 16 },
        },
      ],
    };
    const { operationsUrl } = snapshot;
    expect((await post(viewerUrl + "/operations", insert)).status).toBe(403);
    const inserted = await post(operationsUrl, insert);
    expect(inserted.status).toBe(200);
    expect((await inserted.json()).scene.children[0]).toMatchObject({
      x: 320,
      y: 160,
      children: [{ x: 16, y: 16 }],
    });
    await waitFor(() => store.getCell("layers", ":card", "width") === 100);
    expect(store.getCell("layers", ":card-frame", "transform")).toMatchObject({
      tx: 320,
      ty: 160,
    });
    expect((await post(operationsUrl, insert)).status).toBe(200);
    expect(
      (await post(operationsUrl, { ...insert, requestId: "stale" })).status,
    ).toBe(409);
    const edits = [{ x: 48 }, { name: "Label" }];
    const concurrent = await Promise.all(
      edits.map((values, i) =>
        post(operationsUrl, {
          requestId: `edit-${i}`,
          operations: [{ op: "set", id: "card", values }],
        }),
      ),
    );
    expect(concurrent.map((response) => response.status)).toEqual([200, 200]);
    const { scene } = await (await fetch(origin + snapshot.sceneUrl)).json();
    expect(scene.children[0].children[0]).toMatchObject({
      x: 48,
      name: "Label",
    });
    const remove = {
      requestId: "remove",
      operations: [{ op: "delete", id: "card-frame" }],
    };
    expect(
      (await post(operationsUrl, { ...remove, requestId: "insert" })).status,
    ).toBe(409);
    const invalid = {
      requestId: "bad",
      operations: [...remove.operations, { op: "delete", id: "missing" }],
    };
    expect((await post(operationsUrl, invalid)).status).toBe(422);
    expect(
      (await (await fetch(origin + snapshot.sceneUrl)).json()).scene.children,
    ).toHaveLength(1);
    // A direct socket edit is refused on the server and corrected on the originating peer.
    store.setCell("layers", ":card", "width", 999);
    await waitFor(() => store.getCell("layers", ":card", "width") === 100);
    await disconnect();
    expect((await post(operationsUrl, remove)).status).toBe(200);
    await runtime.dispose();
    runtime = start();
    origin = (await runtime.ready).origin;
    // The stale client retains the deleted row until it sees the persisted deletion stamp.
    expect(store.hasRow("layers", ":card")).toBe(true);
    expect((await (await post(snapshot.viewLinkUrl)).json()).url).toBe(
      viewerUrl,
    );
    expect(await (await fetch(origin + viewer.sceneUrl)).json()).toMatchObject({
      access: "view",
      scene: { children: [] },
    });
    await connect(viewer.syncUrl);
    await waitFor(
      () =>
        store.getValue("revision") === 4 && !store.hasRow("layers", ":card"),
    );
    const retried = await fetch(origin + operationsUrl, {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(insert),
    });
    expect(await retried.json()).toEqual({ revision: 4, appliedRevision: 1 });
    expect(
      (await (await fetch(origin + snapshot.sceneUrl)).json()).scene.children,
    ).toEqual([]);
  } finally {
    await disconnect();
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 15000);

test("an agent-authored Select and Checkbox form survives a board restart", async () => {
  const config = await workerConfig();
  const directory = await mkdtemp(join(tmpdir(), "pigment-select-board-"));
  const start = () =>
    new Miniflare({
      resourcePersistencePath: directory,
      workers: [{ config, dev: {} }],
    });
  let runtime = start();
  let { origin } = await runtime.ready;
  const post = (path, body) =>
    fetch(origin + path, {
      method: "POST",
      body: body && JSON.stringify(body),
    });
  const props = {
    label: "Size",
    options: [
      { value: "small", label: "Small" },
      { value: "large", label: "Large" },
    ],
    initialValue: "small",
  };
  const node = {
    id: "size",
    type: "component",
    component: "select",
    version: 1,
    x: 16,
    y: 24,
    width: 160,
    height: 32,
    props,
  };
  const checkbox = {
    id: "notifications",
    type: "component",
    component: "checkbox",
    version: 1,
    x: 16,
    y: 68,
    width: 160,
    height: 32,
    props: { label: "Send notifications", initialChecked: false },
  };
  try {
    const { url } = await (await post("/api/boards")).json();
    const { operationsUrl, sceneUrl } = await (
      await fetch(origin + url)
    ).json();
    expect(
      (
        await post(operationsUrl, {
          requestId: "insert",
          operations: [node, checkbox].map((node) => ({
            op: "create",
            parentId: null,
            node,
          })),
        })
      ).status,
    ).toBe(200);
    const invalid = { ...props, initialValue: "missing" };
    expect(
      (
        await post(operationsUrl, {
          requestId: "bad",
          operations: [{ op: "set", id: "size", values: { props: invalid } }],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await post(operationsUrl, {
          requestId: "resize-height",
          operations: [{ op: "set", id: "size", values: { height: 72 } }],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await post(operationsUrl, {
          requestId: "wrong-props",
          operations: [{ op: "set", id: checkbox.id, values: { props } }],
        })
      ).status,
    ).toBe(422);
    const updated = { ...props, initialValue: "large", showIcons: false };
    const checked = { label: "Send updates", initialChecked: true };
    expect(
      (
        await post(operationsUrl, {
          requestId: "choose",
          baseRevision: 1,
          operations: [
            { op: "set", id: "size", values: { width: 200, props: updated } },
            { op: "set", id: checkbox.id, values: { props: checked } },
          ],
        })
      ).status,
    ).toBe(200);
    await runtime.dispose();
    runtime = start();
    ({ origin } = await runtime.ready);
    expect(await (await fetch(origin + url)).json()).toMatchObject({
      revision: 2,
      layers: [
        { id: "size", type: "component", component: "select", version: 1 },
        {
          id: checkbox.id,
          type: "component",
          component: "checkbox",
          version: 1,
        },
      ],
    });
    expect(
      (await (await fetch(origin + sceneUrl)).json()).scene.children,
    ).toEqual([
      { ...node, width: 200, props: updated },
      { ...checkbox, height: 20, props: checked },
    ]);
    const schema = await (await fetch(origin + "/api/boards/schema")).json();
    const login = schema.examples.find(
      ({ requestId }) => requestId === "insert-login-dialog-1",
    );
    expect((await post(operationsUrl, login)).status).toBe(200);
    const dialog = (
      await (await fetch(origin + sceneUrl)).json()
    ).scene.children.find(({ id }) => id === "login");
    expect(dialog.layout.mainSize).toBe("hug");
    const fields = dialog.children.filter(
      ({ component }) => component === "field",
    );
    expect(fields.map(({ props }) => props.control.props.mode)).toEqual([
      "email",
      "password",
    ]);
    expect(fields.map(({ height }) => height)).toEqual([56, 56]);
    const emailProps = fields[0].props;
    expect(
      (
        await post(operationsUrl, {
          requestId: "hide-field-label",
          operations: [
            {
              op: "set",
              id: "email",
              values: { props: { ...emailProps, showLabel: false } },
            },
          ],
        })
      ).status,
    ).toBe(200);
    expect(dialog.children.at(-1)).toMatchObject({
      id: "sign-in",
      component: "button",
      version: 1,
      props: { label: "Sign in", style: "primary" },
    });
    const editButton = (requestId, props) =>
      post(operationsUrl, {
        requestId,
        operations: [{ op: "set", id: "sign-in", values: { props } }],
      });
    expect(
      (
        await editButton("invalid-button-style", {
          label: "Sign in",
          style: "loud",
        })
      ).status,
    ).toBe(422);
    expect(
      (await editButton("invalid-button-label", { label: "Sign\nin" })).status,
    ).toBe(422);
    const buttonProps = {
      label: "Continue",
      style: "secondary",
      disabled: true,
    };
    expect((await editButton("edit-button", buttonProps)).status).toBe(200);
    const savedDialog = (
      await (await fetch(origin + sceneUrl)).json()
    ).scene.children.find(({ id }) => id === "login");
    expect(savedDialog.height).toBe(dialog.height - 20);
    expect(savedDialog.children.at(-1).props).toEqual(buttonProps);
    expect(savedDialog.children.find(({ id }) => id === "email")).toMatchObject(
      { height: 36, props: { showLabel: false } },
    );
    expect(
      (
        await post(operationsUrl, {
          requestId: "store-password",
          operations: [
            {
              op: "set",
              id: "password",
              values: {
                props: {
                  control: {
                    component: "text-input",
                    version: 1,
                    props: {
                      label: "Password",
                      mode: "password",
                      value: "test-only",
                    },
                  },
                },
              },
            },
          ],
        })
      ).status,
    ).toBe(422);
  } finally {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 15000);

// Real one-pixel raster images. PNG padding uses a private ancillary chunk with a valid CRC.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC",
  "base64",
);
const webp = Buffer.from(
  "UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoBAAEAAUAmJaACdLoB+AAETAAA/u+9V/43bjDfgu/33oDeBgAAAA==",
  "base64",
);
function paddedPng(size, seed) {
  const chunk = Buffer.alloc(size - png.length);
  chunk.writeUInt32BE(chunk.length - 12);
  chunk.write("piGt", 4);
  chunk[8] = seed;
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
}

test("without a moderator key, review and submissions stay closed while browsing remains available", async () => {
  const config = await workerConfig();
  delete config.env.GALLERY_MODERATOR_TOKEN;
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const { url } = await (
      await fetch(origin + "/api/boards", { method: "POST" })
    ).json();
    expect(
      (await fetch(origin + url + "/submission", { method: "POST" })).status,
    ).toBe(503);
    expect(
      (
        await fetch(origin + "/api/review", {
          headers: { Authorization: "Bearer undefined" },
        })
      ).status,
    ).toBe(401);
    expect((await fetch(origin + "/api/gallery")).status).toBe(200);
  } finally {
    await runtime.dispose();
  }
});

async function submitStudy(origin, title, boardUrl) {
  const post = (path, body) =>
    fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const url = boardUrl ?? (await (await post("/api/boards")).json()).url;
  const edit = await post(url + "/operations", {
    requestId: crypto.randomUUID(),
    operations: [
      {
        op: "create",
        parentId: null,
        node: { type: "rect", id: "rect", name: title },
      },
    ],
  });
  expect(edit.status).toBe(200);
  const { revision } = await edit.json();
  const submit = url + "/submission";
  expect((await post(submit, { title, revision })).status).toBe(202);
  return (await (await fetch(origin + submit)).json()).submission.id;
}

async function publishStudy(origin, id) {
  const response = await fetch(origin + "/api/review/" + id + "/publish", {
    method: "POST",
    headers: { Authorization: "Bearer test-only-moderator" },
    body: png,
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    state: "published",
    url: galleryPath + id,
  });
}

test("the community gallery pages by approval order even when newer submissions are still waiting", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const list = origin + "/api/gallery";
    const ids = [];
    for (let i = 0; i < 14; i++)
      ids.push(await submitStudy(origin, "Study " + i));
    // Publish the oldest submission last and leave the newest pending.
    const order = [...ids.slice(1, -1), ids[0]];
    for (const id of order) await publishStudy(origin, id);
    const first = await (await fetch(list)).json();
    expect(first.items).toHaveLength(12);
    expect(first.next).toBeGreaterThan(0);
    const second = await (await fetch(list + "?before=" + first.next)).json();
    expect(second.items).toHaveLength(1);
    expect(second.next).toBeNull();
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(
      order.reverse(),
    );
    expect((await fetch(list + "?before=bad")).status).toBe(400);
  } finally {
    await runtime.dispose();
  }
});

test("moderation publishes a frozen scene with independent assets and never exposes pending or rejected work", async () => {
  const config = await workerConfig();
  const directory = await mkdtemp(join(tmpdir(), "pigment-gallery-"));
  const start = () =>
    new Miniflare({
      resourcePersistencePath: directory,
      workers: [{ config, dev: {} }],
    });
  let runtime = start();
  let origin = (await runtime.ready).origin;
  const list = "/api/gallery";
  const review = "/api/review";
  const auth = { Authorization: "Bearer test-only-moderator" };
  const get = (path, headers) => fetch(origin + path, { headers });
  const post = (path, body, headers = {}) =>
    fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: body instanceof Uint8Array ? body : JSON.stringify(body),
    });
  const read = async (path, headers) => (await get(path, headers)).json();
  const operation = (url, operations) =>
    post(url + "/operations", { requestId: crypto.randomUUID(), operations });
  try {
    const { url, boardId } = await (await post("/api/boards")).json();
    const { url: view } = await (await post(url + "/view-link")).json();
    const submit = url + "/submission";
    const data = {
      title: "  Blue study  ",
      author: "A",
      description: "A layered scene",
      revision: 1,
    };
    expect((await get(review)).status).toBe(401);
    expect(
      (await get(review, { Authorization: "Bearer invalid" })).status,
    ).toBe(401);
    expect((await post(view + "/submission", data)).status).toBe(403);
    expect((await get(view + "/submission")).status).toBe(403);
    expect((await post(submit, { ...data, revision: 0 })).status).toBe(422);
    expect((await post(submit, { ...data, title: "  " })).status).toBe(422);
    expect(
      (await post(submit, { ...data, description: "x".repeat(301) })).status,
    ).toBe(422);
    expect(
      (await post(submit, { ...data, title: "x".repeat(5000) })).status,
    ).toBe(413);
    const upload = async (bytes) =>
      (
        await (
          await post(url + "/assets", bytes, { "Content-Type": "image/png" })
        ).json()
      ).assetId;
    const photo = await upload(png);
    const unused = await upload(paddedPng(256, 2));
    const fill = { type: "image", assetId: photo };
    const details = {
      title: "Draft title",
      description: "Draft description",
    };
    expect(
      (
        await operation(url, [
          { op: "set", id: null, values: details },
          {
            op: "create",
            parentId: null,
            node: { id: "rect", name: "Original", type: "rect", fill },
          },
        ])
      ).status,
    ).toBe(200);
    expect((await post(submit, { ...data, revision: 0 })).status).toBe(409);
    const original = await read(url + "?view=scene");
    expect(original.scene).toMatchObject(details);
    expect((await read(view + "?view=scene")).scene).toEqual(original.scene);
    const artwork = {
      children: original.scene.children,
      background: original.scene.background,
    };
    const duplicate = await (await post(url + "/duplicate")).json();
    expect((await read(duplicate.url + "?view=scene")).scene).toEqual(artwork);
    const results = await Promise.all([post(submit, data), post(submit, data)]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 409]);
    const pending = (await read(submit)).submission;
    expect(pending).toMatchObject({
      title: "Blue study",
      state: "pending",
      revision: 1,
    });
    expect((await read(review, auth)).items).toHaveLength(1);
    expect((await read(list)).items).toEqual([]);
    const path = "/gallery/" + pending.id;
    const entry = review + "/" + pending.id;
    for (const suffix of ["", "/assets/" + photo, "/preview"])
      expect((await get(path + suffix)).status).toBe(404);
    expect((await post(path + "/duplicate")).status).toBe(404);
    expect((await post(entry + "/publish", webp)).status).toBe(401);
    expect((await get(entry + "/assets/" + photo)).status).toBe(401);
    expect(
      (await post(entry + "/publish", Buffer.from("bad"), auth)).status,
    ).toBe(415);
    expect((await operation(url, [{ op: "delete", id: "rect" }])).status).toBe(
      200,
    );
    await runtime.dispose();
    runtime = start();
    origin = (await runtime.ready).origin;
    const reviewed = await read(entry, auth);
    expect(reviewed.scene).toEqual(artwork);
    const privateImage = await get(entry + "/assets/" + photo, auth);
    expect(privateImage.headers.get("Cache-Control")).toBe("no-store");
    expect(Buffer.from(await privateImage.arrayBuffer())).toEqual(png);
    expect((await post(entry + "/publish", webp, auth)).status).toBe(200);
    expect((await post(entry + "/reject", undefined, auth)).status).toBe(404);
    expect((await read(review, auth)).items).toEqual([]);
    expect((await read(submit)).submission.state).toBe("published");
    expect((await read(list)).items).toEqual([reviewed.item]);
    const published = await read(path);
    expect(published.access).toBe("view");
    expect(published.scene).toEqual(artwork);
    expect(JSON.stringify(published)).not.toContain(boardId);
    expect(JSON.stringify(published)).not.toContain(url.split("/").at(-1));
    expect((await post(path + "/operations", {})).status).toBe(404);
    expect(
      Buffer.from(await (await get(path + "/preview")).arrayBuffer()),
    ).toEqual(webp);
    expect(
      Buffer.from(await (await get(path + "/assets/" + photo)).arrayBuffer()),
    ).toEqual(png);
    expect((await get(path + "/assets/" + unused)).status).toBe(404);
    const { url: copy } = await (await post(path + "/duplicate")).json();
    expect((await read(copy + "?view=scene")).scene).toEqual(artwork);
    expect(
      Buffer.from(await (await get(copy + "/assets/" + photo)).arrayBuffer()),
    ).toEqual(png);
    expect(
      (await post(copy + "/submission", { revision: 0, title: "Another" }))
        .status,
    ).toBe(202);
    const rejected = (await read(copy + "/submission")).submission;
    expect(
      (await post(review + "/" + rejected.id + "/reject", undefined, auth))
        .status,
    ).toBe(200);
    expect((await get("/gallery/" + rejected.id)).status).toBe(404);
    expect((await read(copy + "/submission")).submission.state).toBe(
      "rejected",
    );
    expect(
      (await post(copy + "/submission", { revision: 0, title: "Repeat" }))
        .status,
    ).toBe(409);
    expect((await read(list)).items).toHaveLength(1);
  } finally {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test("published artboards are immutable, public and remix into independent collaborative boards", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const get = (path) => fetch(origin + path);
    const post = (path, body) =>
      fetch(origin + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
      });
    expect((await get(galleryPath + "missing")).status).toBe(404);
    expect((await post(galleryPath + "missing/duplicate")).status).toBe(404);
    const title = "Study";
    const id = await submitStudy(origin, title);
    await publishStudy(origin, id);
    const path = galleryPath + id;
    const html = await fetch(origin + path, {
      headers: { Accept: "text/html" },
    });
    const content = await html.text();
    expect(content).toContain('id="canvas"');
    expect(content).toContain(
      `property="og:image" content="${origin}${path}/preview"`,
    );
    expect(content).not.toContain('property="og:image:width"');
    expect(html.headers.get("vary")).toContain("Accept");
    const original = await (await get(path + "?view=scene")).json();
    expect(original).toMatchObject({
      access: "view",
      revision: 0,
      duplicateUrl: path + "/duplicate",
      assetsUrl: path + "/assets",
      community: { id, title },
    });
    expect(original.operationsUrl).toBeUndefined();
    expect(original.syncUrl).toBeUndefined();
    expect(JSON.stringify(original)).not.toContain("/b/");
    expect(original.scene.children[0].name).toBe(title);
    expect((await post(path)).status).toBe(405);
    for (const endpoint of ["operations", "sync", "view-link", "assets"]) {
      expect((await post(path + "/" + endpoint)).status).toBe(404);
    }
    expect((await get(original.duplicateUrl)).status).toBe(405);
    expect((await post(path + "/preview")).status).toBe(405);
    expect((await get(original.assetsUrl + "/invalid")).status).toBe(404);
    const preview = await get(path + "/preview");
    expect(preview.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(png);
    const copies = new Set();
    for (const name of ["First remix", "Second remix"]) {
      const result = await post(original.duplicateUrl, {
        scene: { children: [] },
      });
      expect(result.status).toBe(201);
      const { url } = await result.json();
      expect(copies.has(url)).toBe(false);
      copies.add(url);
      const copy = await (await get(url + "?view=scene")).json();
      expect(copy.access).toBe("edit");
      expect(copy.revision).toBe(0);
      expect(copy.scene).toEqual(original.scene);
      const edit = await post(copy.operationsUrl, {
        requestId: crypto.randomUUID(),
        baseRevision: 0,
        operations: [
          {
            op: "set",
            id: copy.scene.children[0].id,
            values: { name },
          },
        ],
      });
      expect(edit.status).toBe(200);
      const { url: view } = await (await post(copy.viewLinkUrl)).json();
      const shared = await (await get(view + "?view=scene")).json();
      expect(shared.scene.children[0].name).toBe(name);
      expect(await (await get(path)).json()).toEqual(original);
    }
  } finally {
    await runtime.dispose();
  }
});

test("either link can duplicate the committed scene and only its referenced images into an independent board", async () => {
  const config = await workerConfig();
  const directory = await mkdtemp(join(tmpdir(), "pigment-copy-"));
  const start = () =>
    new Miniflare({
      resourcePersistencePath: directory,
      workers: [{ config, dev: {} }],
    });
  let runtime = start();
  let origin = (await runtime.ready).origin;
  const post = (path, body, type = "application/json") =>
    fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": type },
      body,
    });
  const get = (path) => fetch(origin + path);
  const read = async (path) => (await get(path + "?view=scene")).json();
  try {
    const { url } = await (await post("/api/boards")).json();
    const viewer = (await (await post(url + "/view-link")).json()).url;
    const upload = async (bytes, type) =>
      (await (await post(url + "/assets", bytes, type)).json()).assetId;
    const photo = await upload(png, "image/png");
    const alternate = await upload(webp, "image/webp");
    const unused = await upload(paddedPng(256, 1), "image/png");
    const requestId = crypto.randomUUID();
    const fill = { type: "image", assetId: photo, fit: "contain" };
    const operations = [
      {
        op: "create",
        parentId: null,
        node: {
          type: "frame",
          id: "frame",
          x: 0,
          y: 0,
          width: 120,
          height: 90,
          fill,
        },
      },
      {
        op: "create",
        parentId: "frame",
        node: {
          type: "rect",
          id: "photo",
          x: 20,
          fill,
          fillAlternate: { type: "image", assetId: alternate },
        },
      },
    ];
    const created = await post(
      url + "/operations",
      JSON.stringify({ requestId, operations }),
    );
    expect(created.status, await created.text()).toBe(200);
    const original = await read(viewer);
    expect(original.duplicateUrl).toBe(viewer + "/duplicate");
    const invalid =
      url.slice(0, url.lastIndexOf("/") + 1) + crypto.randomUUID();
    expect((await post(invalid + "/duplicate")).status).toBe(404);
    expect((await get(original.duplicateUrl)).status).toBe(405);

    const result = await post(original.duplicateUrl);
    expect(result.status).toBe(201);
    const { url: copy, boardId: copyId } = await result.json();
    expect(result.headers.get("Location")).toBe(copy);
    expect(copyId).not.toBe(original.boardId);
    expect(copy.split("/").at(-1)).not.toBe(url.split("/").at(-1));
    const { url: shared } = await (await post(copy + "/view-link")).json();
    expect(shared.split("/").at(-1)).not.toBe(viewer.split("/").at(-1));
    const bucket = await runtime.getR2Bucket("BOARD_IMAGES");
    const objects = (await bucket.list()).objects;
    expect(objects).toHaveLength(5);
    const sourceKey = objects
      .find(({ key }) => key.endsWith(unused))
      .key.split("/")[0];
    await bucket.delete(sourceKey + "/" + alternate);
    // Missing second image must fail the whole copy and clean up its first image.
    expect((await post(url + "/duplicate")).status).toBe(503);
    expect((await bucket.list()).objects).toHaveLength(4);
    await runtime.dispose();
    runtime = start();
    origin = (await runtime.ready).origin;
    expect(await read(copy)).toMatchObject({
      access: "edit",
      revision: 0,
      scene: original.scene,
    });
    expect(await read(shared)).toMatchObject({
      access: "view",
      revision: 0,
      scene: original.scene,
    });
    for (const [id, bytes, type] of [
      [photo, png, "image/png"],
      [alternate, webp, "image/webp"],
    ]) {
      const response = await get(shared + "/assets/" + id);
      expect(response.headers.get("Content-Type")).toBe(type);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    }
    expect((await get(copy + "/assets/" + unused)).status).toBe(404);
    // Old retry receipts are local to the original. A new edit can reuse the ID.
    const edit = JSON.stringify({
      requestId,
      baseRevision: 0,
      operations: [
        {
          op: "set",
          id: "photo",
          values: { fill: { type: "image", assetId: alternate } },
        },
      ],
    });
    expect((await post(copy + "/operations", edit)).status).toBe(200);
    expect((await read(shared)).revision).toBe(1);
    expect(await read(viewer)).toEqual(original);
    expect((await post(copy + "/duplicate")).status).toBe(201);
  } finally {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test("a duplicate registers image access and quota only when its scene commits", async () => {
  const records = new Map();
  const storage = {
    kv: {
      get: (key) => records.get(key),
      put: (key, value) => records.set(key, value),
    },
  };
  const bucket = {
    async get(key) {
      expect(key).toBe("source/photo");
      return {
        body: png,
        size: png.length,
        httpMetadata: { contentType: "image/png" },
      };
    },
    async put(key, bytes) {
      expect(key).toBe("destination/photo");
      expect(bytes).toEqual(png);
    },
  };
  const images = new BoardImageStorage(storage, bucket, "destination");
  const commit = await images.prepareCopy("source", new Set(["photo"]));
  expect(images.has("photo")).toBe(false);
  expect(records.size).toBe(0);
  commit();
  expect(images.has("photo")).toBe(true);
  expect(records.get("imageBytes")).toBe(png.length);
});

test("board-scoped image uploads persist in R2 and enforce access, references, and quotas", async () => {
  const config = await workerConfig();
  const directory = await mkdtemp(join(tmpdir(), "pigment-images-"));
  const start = () =>
    new Miniflare({
      resourcePersistencePath: directory,
      workers: [{ config, dev: {} }],
    });
  let runtime = start();
  let origin = (await runtime.ready).origin;
  const post = (path, body) =>
    fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
  const upload = (path, body, type = "image/png") =>
    fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": type },
      body,
    });
  const get = (path) => fetch(origin + path);
  try {
    const { url } = await (await post("/api/boards")).json();
    const { url: other } = await (await post("/api/boards")).json();
    const { url: viewer } = await (await post(url + "/view-link")).json();
    const { assetsUrl } = await (await get(url)).json();
    const viewerAssets = (await (await get(viewer + "?view=scene")).json())
      .assetsUrl;
    expect(assetsUrl).toBe(url + "/assets");
    expect(viewerAssets).toBe(viewer + "/assets");
    expect((await upload(viewerAssets, png)).status).toBe(403);
    const invalidLink =
      url.slice(0, url.lastIndexOf("/") + 1) + crypto.randomUUID() + "/assets";
    expect((await upload(invalidLink, png)).status).toBe(404);
    for (const [bytes, type] of [
      [png, "image/jpeg"],
      [png, "application/octet-stream"],
      [png.subarray(0, 8), "image/png"],
      [Buffer.from("<svg></svg>"), "image/png"],
      [Buffer.alloc(0), "image/webp"],
    ]) {
      expect((await upload(assetsUrl, bytes, type)).status).toBe(415);
    }
    const pngId = new Bun.CryptoHasher("sha256").update(png).digest("hex");
    const uploaded = await Promise.all([
      upload(assetsUrl, png),
      upload(assetsUrl, png),
    ]);
    for (const result of uploaded) {
      expect(result.status).toBe(201);
      expect(await result.json()).toEqual({ assetId: pngId });
    }
    const bucket = await runtime.getR2Bucket("BOARD_IMAGES");
    expect((await bucket.list()).objects).toHaveLength(1);
    const jpeg = await Bun.file("src/assets/pigment.jpeg").arrayBuffer();
    for (const [bytes, type] of [
      [jpeg, "image/jpeg"],
      [webp, "image/webp"],
    ]) {
      const response = await upload(assetsUrl, bytes, type);
      expect(response.status).toBe(201);
      const { assetId } = await response.json();
      expect(
        (await get(viewerAssets + "/" + assetId)).headers.get("Content-Type"),
      ).toBe(type);
    }
    expect((await get(invalidLink + "/" + pngId)).status).toBe(404);
    expect((await get(other + "/assets/" + pngId)).status).toBe(404);
    const paint = {
      type: "image",
      assetId: pngId,
      fit: "contain",
      opacity: 0.75,
    };
    const create = {
      op: "create",
      parentId: null,
      node: { type: "rect", id: "photo", fill: paint },
    };
    const edit = (operations) => ({
      requestId: crypto.randomUUID(),
      operations,
    });
    expect((await post(other + "/operations", edit([create]))).status).toBe(
      422,
    );
    // Equal bytes use the same digest but require a separate upload and object on each board.
    expect(await (await upload(other + "/assets", png)).json()).toEqual({
      assetId: pngId,
    });
    expect((await post(other + "/operations", edit([create]))).status).toBe(
      200,
    );
    expect(
      (await bucket.list()).objects.filter((object) =>
        object.key.endsWith("/" + pngId),
      ),
    ).toHaveLength(2);
    const missing = { type: "image", assetId: "0".repeat(64) };
    const invalid = await post(
      url + "/operations",
      edit([
        create,
        { op: "set", id: "photo", values: { fillAlternate: missing } },
      ]),
    );
    expect(invalid.status).toBe(422);
    expect(await (await get(url)).json()).toMatchObject({
      revision: 0,
      layers: [],
    });
    expect((await post(url + "/operations", edit([create]))).status).toBe(200);
    expect(
      (await post(url + "/operations", edit([{ op: "delete", id: "photo" }])))
        .status,
    ).toBe(200);
    await runtime.dispose();
    runtime = start();
    origin = (await runtime.ready).origin;
    for (const path of [assetsUrl, viewerAssets]) {
      const image = await get(path + "/" + pngId);
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/png");
      expect(image.headers.get("x-content-type-options")).toBe("nosniff");
      expect(image.headers.get("cache-control")).toContain("private");
      expect(Buffer.from(await image.arrayBuffer())).toEqual(png);
    }
    expect((await post(url + "/operations", edit([create]))).status).toBe(200);
    expect(
      (await (await get(viewer + "?view=scene")).json()).scene.children[0].fill,
    ).toEqual(paint);

    const { url: emptyBoard } = await (await post("/api/boards")).json();
    const quotaUrl = emptyBoard + "/assets";
    const maxSize = MAX_BOARD_IMAGE_BYTES;
    const tooLarge = await upload(quotaUrl, paddedPng(maxSize + 1, 0));
    expect(tooLarge.status).toBe(413);
    expect((await tooLarge.json()).error).toContain("8 MiB");
    // Also bound streams with no Content-Length header.
    const chunked = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(maxSize));
        c.enqueue(new Uint8Array(1));
        c.close();
      },
    });
    expect((await upload(quotaUrl, chunked)).status).toBe(413);
    for (let i = 0; i < 7; i++)
      expect((await upload(quotaUrl, paddedPng(maxSize, i))).status).toBe(201);
    const racing = await Promise.all(
      [7, 8].map((i) => upload(quotaUrl, paddedPng(maxSize, i))),
    );
    expect(racing.map((r) => r.status).sort()).toEqual([201, 413]);
    expect((await racing.find((r) => r.status === 413).json()).error).toContain(
      "64 MiB",
    );
    expect((await upload(quotaUrl, paddedPng(maxSize, 0))).status).toBe(201);
    expect((await upload(quotaUrl, png)).status).toBe(413);
  } finally {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

test("upload retries reconcile interrupted R2 writes after a Durable Object restart", async () => {
  for (const committed of [false, true]) {
    const records = new Map();
    const storage = {
      kv: {
        get: (key) => records.get(key),
        put: (key, value) => records.set(key, value),
        delete: (key) => records.delete(key),
      },
      transactionSync: (fn) => fn(),
    };
    let writes = 0;
    const objects = new Map();
    const bucket = {
      head: async (key) => objects.get(key),
      put: async (key, bytes) => {
        writes++;
        if (committed || writes > 1) objects.set(key, bytes);
        if (writes === 1) throw new Error("Interrupted R2 PUT");
      },
    };
    const request = () =>
      new Request("http://test/assets", {
        method: "POST",
        body: png,
        headers: { "Content-Type": "image/png" },
      });
    const id = new Bun.CryptoHasher("sha256").update(png).digest("hex");
    const initial = new BoardImageStorage(storage, bucket, "board");
    await expect(initial.upload(request())).rejects.toThrow(
      "Interrupted R2 PUT",
    );
    expect(initial.has(id)).toBe(false);
    const restored = new BoardImageStorage(storage, bucket, "board");
    expect(await restored.upload(request())).toBe(id);
    expect(await restored.upload(request())).toBe(id);
    expect(restored.has(id)).toBe(true);
    expect(writes).toBe(committed ? 1 : 2);
    expect(records.get("imageBytes")).toBe(png.length);
  }
});

test("only an editor can share a revision's image, independent of both board links", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const post = async (path, body) =>
      fetch(origin + path, { method: "POST", body: JSON.stringify(body) });
    const { url: edit } = await (await post("/api/boards")).json();
    const { url: view } = await (await post(edit + "/view-link")).json();
    const crawl = async (path) =>
      (
        await fetch(origin + path, {
          headers: { "User-Agent": "Slackbot-LinkExpanding 1.0" },
        })
      ).text();
    const imageUrl = (html) =>
      html.match(/property="og:image" content="([^"]+)"/)?.[1];
    const fallback = origin + "/gpui.jpg";
    const fallbackHtml = await crawl(view);
    expect(imageUrl(fallbackHtml)).toBe(fallback);
    expect(fallbackHtml).toContain('property="og:site_name" content="GPUI"');
    expect(fallbackHtml).toContain(
      'property="og:title" content="GPUI artboard"',
    );
    const jpeg = await Bun.file("public/gpui.jpg").bytes();
    const upload = (path, revision, body = jpeg) =>
      fetch(origin + path + "/preview?revision=" + revision, {
        method: "PUT",
        body,
      });
    expect((await upload(view, 0)).status).toBe(403);
    expect((await fetch(origin + view + "/preview")).status).toBe(403);
    expect((await upload(edit, 0, png)).status).toBe(415);
    expect(
      (await upload(edit, 0, Bun.file("src/assets/pigment.jpeg"))).status,
    ).toBe(415);
    expect((await upload(edit, 0, new Uint8Array(512 * 1024 + 1))).status).toBe(
      413,
    );
    expect((await upload(edit, 1)).status).toBe(409);
    expect((await upload(edit, 0)).status).toBe(201);
    const html = await crawl(view + "?v=0");
    const image = imageUrl(html);
    expect(image).toStartWith(origin + "/api/boards/");
    expect(html).toContain(
      `content="${origin}${view}?v=0&amp;preview=${SOCIAL_IMAGE_VERSION}"`,
    );
    for (const link of [edit, view]) {
      expect(image).not.toContain(link.split("/").pop());
      const page = await crawl(link);
      expect(page).not.toContain(edit.split("/").pop());
      expect(page).toContain(`name="twitter:image" content="${image}"`);
      expect(page).toContain('property="og:image:width" content="1200"');
      expect(page).toContain('property="og:image:height" content="630"');
    }
    expect(
      (await fetch(origin + view + "?v=0")).headers.get("Content-Type"),
    ).toContain("text/html");
    const copied = await fetch(origin + edit + "?v=0");
    const token = edit.split("/").pop();
    expect(copied.headers.get("Link")).not.toContain(token);
    expect(await copied.text()).not.toContain(token);
    expect(JSON.parse(await crawl(view + "?format=json")).access).toBe("view");
    expect(JSON.parse(await crawl(view + "?view=scene")).scene).toBeDefined();
    const pixels = await fetch(image);
    expect(pixels.headers.get("content-type")).toBe("image/jpeg");
    expect(pixels.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await pixels.bytes()).toEqual(jpeg);
    expect((await fetch(image, { method: "HEAD" })).status).toBe(200);
    expect((await fetch(image, { method: "PUT" })).status).toBe(405);
    const fake = image.replace(/[^/]+[.]jpg$/, crypto.randomUUID() + ".jpg");
    expect((await fetch(fake)).status).toBe(404);
    expect((await upload(edit, 0)).status).toBe(200);
    expect(imageUrl(await crawl(view))).toBe(image);
    expect(await (await fetch(origin + edit + "/preview")).json()).toEqual({
      revision: 0,
    });
    const change = await post(edit + "/operations", {
      requestId: crypto.randomUUID(),
      operations: [
        {
          op: "create",
          parentId: null,
          node: { type: "rect", id: "shape", name: "Shape" },
        },
      ],
    });
    expect(change.status).toBe(200);
    expect((await upload(edit, 0)).status).toBe(409);
    const empty = await crawl(view);
    expect(imageUrl(empty)).toBe(fallback);
    expect(empty).toContain('property="og:site_name" content="GPUI"');
    expect(empty).toContain('property="og:title" content="GPUI artboard"');
    expect((await upload(edit, 1)).status).toBe(201);
    expect(imageUrl(await crawl(view))).not.toBe(image);
    expect((await fetch(image)).status).toBe(404);
  } finally {
    await runtime.dispose();
  }
});

test("gallery approvals preserve the tile and publish an independent social image with escaped metadata", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const id = await submitStudy(
      origin,
      'Sun & moon"><script>alert(1)</script>',
    );
    const path = origin + galleryPath + id;
    const publish = (body) =>
      fetch(origin + "/api/review/" + id + "/publish", {
        method: "POST",
        headers: { Authorization: "Bearer test-only-moderator" },
        body,
      });
    const form = new FormData();
    form.set(
      "thumbnail",
      new Blob([webp], { type: "image/webp" }),
      "thumbnail.webp",
    );
    form.set("social", new Blob([png], { type: "image/png" }), "bad.jpg");
    expect((await publish(form)).status).toBe(415);
    expect((await fetch(path + "/social.jpg")).status).toBe(404);
    const jpeg = await Bun.file("public/gpui.jpg").bytes();
    form.set("social", new Blob([jpeg], { type: "image/jpeg" }), "social.jpg");
    const result = await publish(form);
    expect(result.status, await result.text()).toBe(200);
    const page = await (
      await fetch(path, { headers: { "User-Agent": "Twitterbot" } })
    ).text();
    expect(page).toContain("Sun &amp; moon&quot;&gt;&lt;script&gt;");
    expect(page).not.toContain("<script>alert");
    expect(page).toContain(
      `property="og:image" content="${path}/social.jpg?v=${SOCIAL_IMAGE_VERSION}"`,
    );
    expect(page).toContain(`property="og:url" content="${path}"`);
    expect(await (await fetch(path + "/social.jpg")).bytes()).toEqual(jpeg);
    expect(
      Buffer.from(await (await fetch(path + "/preview")).arrayBuffer()),
    ).toEqual(webp);
  } finally {
    await runtime.dispose();
  }
});

test("refreshing a social card preserves the gallery image and scene", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const id = await submitStudy(origin, "Old card");
    const path = origin + galleryPath + id;
    const api = origin + "/api/review";
    const headers = { Authorization: "Bearer test-only-moderator" };
    const list = async () =>
      (await (await fetch(api + "?previews", { headers })).json()).items.map(
        (item) => item.id,
      );
    const refresh = (body, auth = headers) =>
      fetch(api + "/" + id + "/social.jpg", {
        method: "POST",
        headers: auth,
        body,
      });
    const jpeg = await Bun.file("public/gpui.jpg").bytes();
    const mosaic = () => fetch(path + "/preview");
    expect((await refresh(jpeg)).status).toBe(404);
    expect((await mosaic()).status).toBe(404);
    expect(await list()).toEqual([]);
    await publishStudy(origin, id);
    expect(await list()).toEqual([id]);
    expect(Buffer.from(await (await mosaic()).arrayBuffer())).toEqual(png);
    const before = await (await fetch(path + "?view=scene")).json();
    expect((await refresh(jpeg, {})).status).toBe(401);
    expect((await refresh(png)).status).toBe(415);
    expect(
      (await fetch(path + "/social.jpg", { method: "POST", body: jpeg }))
        .status,
    ).toBe(405);
    expect(await (await refresh(jpeg)).json()).toEqual({ updated: true });
    expect(Buffer.from(await (await mosaic()).arrayBuffer())).toEqual(png);
    expect(await (await refresh(jpeg)).json()).toEqual({ updated: false });
    expect(await list()).toEqual([]);
    expect(await (await fetch(path + "?view=scene")).json()).toEqual(before);
    expect(
      Buffer.from(await (await fetch(path + "/preview")).arrayBuffer()),
    ).toEqual(png);
    const html = await (
      await fetch(path, { headers: { "User-Agent": "Twitterbot" } })
    ).text();
    const image = path + "/social.jpg?v=" + SOCIAL_IMAGE_VERSION;
    expect(html).toContain(`property="og:image" content="${image}"`);
    expect(await (await fetch(image)).bytes()).toEqual(jpeg);
  } finally {
    await runtime.dispose();
  }
});

test("gallery dimensions come from the JPEG and old previews can be upgraded independently", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const headers = { Authorization: "Bearer test-only-moderator" };
    const api = origin + "/api/review";
    const list = async (url, options) =>
      (await (await fetch(url, options)).json()).items;
    const missing = () => list(api + "?previews=gallery", { headers });
    const gallery = () => list(origin + "/api/gallery");
    const old = await submitStudy(origin, "Legacy");
    const path = origin + galleryPath + old;
    const image = Bun.file("src/assets/pigment.jpeg");
    const social = Bun.file("public/gpui.jpg");
    const refresh = (body, auth = headers) =>
      fetch(api + "/" + old + "/preview", {
        method: "POST",
        headers: auth,
        body,
      });
    expect((await refresh(image)).status).toBe(404);
    await publishStudy(origin, old);
    const before = await (await fetch(path + "?view=scene")).json();
    const id = await submitStudy(origin, "Square");
    const form = new FormData();
    form.set("gallery", image, "art.jpg");
    form.set("social", social, "social.jpg");
    form.set("width", "99");
    const publish = await fetch(api + "/" + id + "/publish", {
      method: "POST",
      headers,
      body: form,
    });
    expect(publish.status).toBe(200);
    const entries = await gallery();
    expect(entries.map((item) => item.id)).toEqual([id, old]);
    expect(entries[0].preview).toEqual({ width: 1024, height: 1024 });
    expect(entries[1].preview).toBeUndefined();
    const fresh = origin + galleryPath + id;
    expect(await (await fetch(fresh + "/preview")).bytes()).toEqual(
      await image.bytes(),
    );
    expect(await (await fetch(fresh + "/social.jpg")).bytes()).toEqual(
      await social.bytes(),
    );
    expect((await missing()).map((item) => item.id)).toEqual([old]);
    expect((await refresh(image, {})).status).toBe(401);
    expect((await refresh(png)).status).toBe(415);
    expect((await refresh(new Uint8Array(512 * 1024 + 1))).status).toBe(413);
    expect(await (await refresh(image)).json()).toEqual({ updated: true });
    expect(await (await refresh(social)).json()).toEqual({ updated: false });
    expect(await gallery()).toEqual([
      entries[0],
      { ...entries[1], preview: entries[0].preview },
    ]);
    expect(await missing()).toEqual([]);
    expect(await (await fetch(path + "/preview?gallery=1")).bytes()).toEqual(
      await image.bytes(),
    );
    expect((await fetch(path + "/social.jpg")).status).toBe(404);
    expect(await (await fetch(path + "?view=scene")).json()).toEqual(before);
  } finally {
    await runtime.dispose();
  }
});

test("anonymous sessions survive restart and cannot be resumed with a public ID or a client-selected cookie", async () => {
  const config = await workerConfig();
  const directory = await mkdtemp(join(tmpdir(), "gpui-session-"));
  const start = () =>
    new Miniflare({
      resourcePersistencePath: directory,
      workers: [{ config, dev: {} }],
    });
  let runtime = start();
  const endpoint = "https://gpui.app/api/session";
  const post = async (cookie = "", origin) => {
    const worker = await runtime.getWorker("pigment");
    return worker.fetch(endpoint, {
      method: "POST",
      headers: origin ? { cookie, origin } : { cookie },
    });
  };
  try {
    expect((await post("", "https://example.org")).status).toBe(403);
    const chosen = "__Host-gpui-session=" + crypto.randomUUID();
    const created = await post(chosen);
    expect(created.headers.get("cache-control")).toBe("no-store");
    const header = created.headers.get("set-cookie");
    for (const attr of [
      "HttpOnly",
      "Secure",
      "Path=/",
      "SameSite=Lax",
      "Max-Age=",
    ])
      expect(header).toContain(attr);
    const cookie = header.split(";")[0];
    expect(cookie).not.toBe(chosen);
    const identity = await created.json();
    expect(Object.keys(identity).sort()).toEqual([
      "id",
      "profileId",
      "username",
    ]);
    expect(identity.profileId).not.toBe(identity.id);
    expect(identity.username).toMatch(/^[a-z]+-[a-z]+$/);
    expect(cookie).not.toContain(identity.id);
    expect((await (await post(chosen)).json()).id).not.toBe(identity.id);
    expect(
      (await (await post("__Host-gpui-session=" + identity.id)).json()).id,
    ).not.toBe(identity.id);
    await runtime.dispose();
    runtime = start();
    const resumed = await post("other=1; " + cookie);
    expect(await resumed.json()).toEqual(identity);
    expect(resumed.headers.has("set-cookie")).toBe(false);
  } finally {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test("a stable creator tag follows the original user even when a collaborator edits and submits", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const post = (path, cookie = "", body) =>
      fetch(origin + path, {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    async function browser() {
      const response = await post("/api/session");
      return {
        ...(await response.json()),
        cookie: response.headers.get("set-cookie").split(";")[0],
      };
    }
    const read = async (url, cookie) =>
      (
        await fetch(origin + url + "?view=scene", { headers: { cookie } })
      ).json();
    const a = await browser();
    const b = await browser();
    expect(a.id).not.toBe(b.id);
    const { url: legacy } = await (await post("/api/boards")).json();
    expect((await read(legacy, a.cookie)).creatorId).toBeUndefined();
    const { url } = await (
      await post("/api/boards", a.cookie, { creatorId: b.id })
    ).json();
    const { url: view } = await (
      await post(url + "/view-link", b.cookie)
    ).json();
    for (const link of [url, view]) {
      const mine = await read(link, a.cookie);
      expect(mine.creatorId).toBe(a.id);
      expect(mine.scene.author).toBeUndefined();
      expect(mine.creator.username).toBe(a.username);
      expect(mine.creator.id).toBe(a.profileId);
      expect(mine.creator.id).not.toBe(a.id);
      expect(JSON.stringify(mine.scene)).not.toContain(a.id);
      const shared = await read(link, b.cookie);
      expect(JSON.stringify(shared)).not.toContain(a.id);
      expect(shared.scene).toEqual(mine.scene);
      expect(shared.creator).toEqual(mine.creator);
    }
    const edit = await post(url + "/operations", b.cookie, {
      requestId: crypto.randomUUID(),
      operations: [{ op: "set", id: null, values: { author: "Studio" } }],
    });
    expect(edit.status).toBe(422);
    const { creator } = await read(url, a.cookie);
    const { revision } = await (
      await post(url + "/operations", b.cookie, {
        requestId: crypto.randomUUID(),
        operations: [
          {
            op: "create",
            parentId: null,
            node: { type: "rect", id: "shape", name: "Study" },
          },
        ],
      })
    ).json();
    const submit = url + "/submission";
    expect(
      (
        await post(submit, b.cookie, {
          title: "A",
          revision,
          author: "gpui",
          creator: { id: "gpui" },
        })
      ).status,
    ).toBe(202);
    const { submission } = await (await fetch(origin + submit)).json();
    expect(submission.creator).toEqual(creator);
    await publishStudy(origin, submission.id);
    for (const [user, published] of [
      [a, 1],
      [b, 0],
    ]) {
      const status = await fetch(origin + "/api/identity/status", {
        method: "POST",
        headers: {
          origin,
          cookie: user.cookie,
          "X-GPUI-Profile": user.profileId,
        },
      });
      expect(await status.json()).toEqual({
        saved: false,
        published,
        creations: published,
      });
    }
    const other = await submitStudy(origin, "B");
    await publishStudy(origin, other);
    const { items, creators } = await (
      await fetch(origin + "/api/gallery?tags=" + creator.id)
    ).json();
    expect(items.map((i) => i.title)).toEqual(["A"]);
    expect(creators).toEqual([creator]);
    expect(profilePath(items[0].creator)).toBe("/?tags=" + creator.username);
    const byTag = async (tags) =>
      (await fetch(origin + "/api/gallery?tags=" + tags)).json();
    expect(await byTag(creator.username.toUpperCase())).toMatchObject({
      items,
      creators,
    });
    expect(await byTag(creator.username + "," + creator.id)).toMatchObject({
      items,
      creators,
    });
    expect(await byTag("unused-name")).toEqual({
      items: [],
      creators: [],
      next: null,
    });
    expect((await byTag("public," + creator.username)).items).toHaveLength(2);
    expect(JSON.stringify(items)).not.toContain(a.id);
    expect(
      (await (await fetch(origin + "/api/gallery?tags=gpui")).json()).items,
    ).toEqual([]);
    expect(
      (
        await (
          await fetch(origin + "/api/gallery?tags=public," + creator.id)
        ).json()
      ).items,
    ).toHaveLength(2);
    expect(
      (
        await (
          await fetch(origin + galleryPath + submission.id + "/metadata")
        ).json()
      ).creator,
    ).toEqual(creator);
    expect((await read(url, b.cookie)).creatorId).toBeUndefined();
    const id = await submitStudy(origin, "Public");
    await publishStudy(origin, id);
    for (const path of [url, view, galleryPath + id]) {
      const { url: copy } = await (
        await post(path + "/duplicate", b.cookie)
      ).json();
      expect(await read(copy, b.cookie)).toMatchObject({
        creatorId: b.id,
        creator: { username: b.username },
      });
      expect((await read(copy, a.cookie)).creatorId).toBeUndefined();
    }
  } finally {
    await runtime.dispose();
  }
});

test("public tag ownership requires the key, grants only review access and follows transfer and revocation", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const tag = "/api/tags/public";
    const review = "/api/review";
    const admin = { Authorization: "Bearer test-only-moderator" };
    const send = (path, headers = {}, method, body) =>
      fetch(origin + path, { headers, method, ...(body && { body }) });
    const browser = async () => {
      const response = await send("/api/session", {}, "POST");
      return {
        Cookie: response.headers.get("set-cookie").split(";")[0],
        "X-GPUI-Tag": "public",
      };
    };
    const a = await browser(),
      b = await browser();
    expect(await (await send(tag, a)).json()).toEqual({
      name: "public",
      claimed: false,
      owned: false,
    });
    expect((await send(tag, a, "PUT")).status).toBe(401);
    expect((await send(tag, admin, "PUT")).status).toBe(409);
    expect(await (await send(tag, { ...admin, ...a }, "PUT")).json()).toEqual({
      name: "public",
      claimed: true,
      owned: true,
      pending: 0,
    });
    expect(await (await send(tag, b)).json()).toEqual({
      name: "public",
      claimed: true,
      owned: false,
    });
    expect((await send(review, { Cookie: a.Cookie })).status).toBe(401);
    expect((await send(review, b)).status).toBe(403);
    expect((await send(review + "?previews=gallery", a)).status).toBe(401);
    expect((await send(review + "?tag=other", a)).status).toBe(404);
    expect((await send("/api/gallery?tag=other")).status).toBe(404);
    const id = await submitStudy(origin, "Test entry");
    expect((await (await send(tag, a)).json()).pending).toBe(1);
    expect((await (await send(tag, b)).json()).pending).toBeUndefined();
    expect((await (await send(tag)).json()).pending).toBeUndefined();
    expect((await (await send(review, a)).json()).pending).toBe(1);
    expect(
      (await (await send("/api/gallery?tag=public", a)).json()).pending,
    ).toBeUndefined();
    const path = galleryPath + id;
    expect((await send(path + "/metadata")).status).toBe(404);
    expect(
      (await (await send("/api/gallery?tag=public", a)).json()).items,
    ).toHaveLength(0);
    expect((await (await send(review, a)).json()).items[0].id).toBe(id);
    expect((await send(review + "/" + id, b)).status).toBe(403);
    expect((await send(review + "/" + id, a)).status).toBe(200);
    expect((await send(review + "/" + id + "/reject", b, "POST")).status).toBe(
      403,
    );
    expect((await send(tag, b, "PUT")).status).toBe(401);
    expect((await send(tag, { ...admin, ...b }, "PUT")).status).toBe(200);
    expect((await (await send(tag, a)).json()).pending).toBeUndefined();
    expect((await (await send(tag, b)).json()).pending).toBe(1);
    expect(
      (await send(review + "/" + id + "/publish", a, "POST", png)).status,
    ).toBe(403);
    expect(
      (await send(review + "/" + id + "/publish", b, "POST", png)).status,
    ).toBe(200);
    const info = await (await send(path + "/metadata")).json();
    expect((await (await send(tag, b)).json()).pending).toBe(0);
    const rejected = await submitStudy(origin, "Declined entry");
    expect(
      (await send(review + "/" + rejected + "/reject", b, "POST")).status,
    ).toBe(200);
    expect((await (await send(tag, b)).json()).pending).toBe(0);
    expect((await send(galleryPath + rejected + "/metadata")).status).toBe(404);
    expect(info).toEqual({
      id,
      title: "Test entry",
      creator: { id: expect.any(String), username: expect.any(String) },
      description: "",
    });
    expect(
      (await (await send("/api/gallery?tag=public")).json()).items,
    ).toEqual([info]);
    expect((await send(tag, b, "DELETE")).status).toBe(401);
    expect((await send(tag, admin, "DELETE")).status).toBe(200);
    expect((await send(review, b)).status).toBe(403);
    expect((await send(review, admin)).status).toBe(200);
  } finally {
    await runtime.dispose();
  }
});

test("only public submissions are accepted and a tag request never publishes the working board", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const post = (path, data) =>
      fetch(origin + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
    const { url } = await (await post("/api/boards")).json();
    const { revision } = await (
      await post(url + "/operations", {
        requestId: crypto.randomUUID(),
        operations: [
          {
            op: "create",
            parentId: null,
            node: { type: "rect", id: "art", name: "Art" },
          },
        ],
      })
    ).json();
    const details = { revision, title: "Tag test", tag: "public" };
    const path = url + "/submission?tag=public";
    expect((await post(url + "/submission?tag=secret", details)).status).toBe(
      404,
    );
    expect((await post(path, { ...details, tag: "other" })).status).toBe(404);
    expect((await post(path, details)).status).toBe(202);
    expect(await (await fetch(origin + path)).json()).toMatchObject({
      tag: "public",
      submission: { state: "pending", revision },
    });
    expect((await post(url + "/submission", details)).status).toBe(409);
    expect(
      await (await fetch(origin + "/api/gallery?tag=public")).json(),
    ).toEqual({ items: [], next: null });
  } finally {
    await runtime.dispose();
  }
});

test("an existing gallery migrates to gpui once and a renamed profile keeps its tag and credits", async () => {
  const config = await workerConfig();
  const directory = await mkdtemp(join(tmpdir(), "gpui-profiles-"));
  // Seed the previous schema and simulate a name change between worker restarts.
  const fixture = {
    ...config,
    manifest: {
      ...config.manifest,
      modules: {
        "index.js": {
          type: "esm",
          contents: `
      import { DurableObject } from "cloudflare:workers";
      export class BrowserSession extends DurableObject {}
      export class Account extends DurableObject {}
      export class Artboard extends DurableObject {}
      export class BoardLink extends DurableObject {}
      export class Gallery extends DurableObject {
        fetch(request) {
          const sql = this.ctx.storage.sql;
          if (new URL(request.url).pathname === "/seed") {
            sql.exec("CREATE TABLE submissions(id TEXT PRIMARY KEY, source TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, description TEXT NOT NULL, state TEXT NOT NULL, published INTEGER, UNIQUE(source,revision))");
            sql.exec("INSERT INTO submissions VALUES('legacy','old',1,'Legacy','Old credit','Description','published',1)");
          } else {
            sql.exec("UPDATE profiles SET username='new-name' WHERE id != 'gpui'");
          }
          return new Response("ok");
        }
      }
      export default { fetch(request,env,ctx) { return ctx.exports.Gallery.getByName("community").fetch(request); } };
    `,
        },
      },
    },
  };
  let runtime;
  async function use(worker) {
    await runtime?.dispose();
    runtime = new Miniflare({
      resourcePersistencePath: directory,
      workers: [{ config: worker, dev: {} }],
    });
    return (await runtime.ready).origin;
  }
  try {
    const seed = await use(fixture);
    expect((await fetch(seed + "/seed")).status).toBe(200);
    const app = await use(config);
    const legacy = await (await fetch(app + "/api/gallery?tags=gpui")).json();
    expect(legacy.items).toEqual([
      {
        id: "legacy",
        title: "Legacy",
        description: "Description",
        creator: { id: "gpui", username: "gpui" },
      },
    ]);
    const id = await submitStudy(app, "Original");
    await publishStudy(app, id);
    const path = "/gallery/" + id + "/metadata";
    const { creator } = await (await fetch(app + path)).json();
    const admin = await use(fixture);
    expect((await fetch(admin + "/rename")).status).toBe(200);
    const after = await use(config);
    const page = await (
      await fetch(after + "/api/gallery?tags=" + creator.id)
    ).json();
    expect(page.items).toHaveLength(1);
    expect(page.items[0].creator).toEqual({
      id: creator.id,
      username: "new-name",
    });
    expect(
      await (await fetch(after + "/api/gallery?profiles=" + creator.id)).json(),
    ).toEqual([page.items[0].creator]);
    expect((await (await fetch(after + path)).json()).creator).toEqual(
      page.items[0].creator,
    );
    expect(
      await (await fetch(after + "/api/gallery?tags=gpui")).json(),
    ).toEqual(legacy);
  } finally {
    await runtime?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test("a passkey restores the same creator and curator on another browser, rotating only that session", async () => {
  const { generateKeyPairSync, sign, createHash, randomBytes } =
    await import("node:crypto");
  const { isoCBOR } = await import("@simplewebauthn/server/helpers");
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin, hostname } = await runtime.ready;

    const send = (path, browser = {}, body, method = "POST", headers = {}) =>
      fetch(origin + path, {
        method,
        headers: {
          origin,
          cookie: browser.cookie ?? "",
          "X-GPUI-Profile": browser.profileId ?? "",
          "Content-Type": "application/json",
          ...headers,
        },
        ...(body && { body: JSON.stringify(body) }),
      });
    const open = async (previous) => {
      const response = await send("/api/session", previous);
      if (!response.ok) throw new Error(await response.text());
      return {
        ...(await response.json()),
        cookie:
          response.headers.get("set-cookie")?.split(";")[0] ?? previous.cookie,
      };
    };
    const account = (browser, action, body) =>
      send("/api/identity/" + action, browser, body);
    const a = await open(),
      b = await open();
    const rename = (browser, username) =>
      account(browser, "username", { username });
    expect((await rename({}, "new-name")).status).toBe(401);
    expect((await rename(a, "new-name")).status).toBe(403);
    expect((await account({}, "save")).status).toBe(401);
    expect(
      (
        await send("/api/identity/save", a, undefined, "POST", {
          origin: "https://example.com",
        })
      ).status,
    ).toBe(403);
    expect(
      (await account({ ...a, profileId: b.profileId }, "save")).status,
    ).toBe(409);
    expect(await (await account(a, "status")).json()).toEqual({
      saved: false,
      creations: 0,
      published: 0,
    });
    const { url, boardId: created } = await (
      await send("/api/boards", a)
    ).json();
    const library = (browser, action = "", body) =>
      send("/api/library" + action, browser, body, "POST", {
        "X-GPUI-Account": browser.id,
      });
    expect(
      (await library(a, "/like", { source: "board", id: created, liked: true }))
        .ok,
    ).toBe(true);
    const owner = await send("/api/tags/public", a, undefined, "PUT", {
      Authorization: "Bearer test-only-moderator",
    });
    expect((await owner.json()).owned).toBe(true);
    const artwork = await submitStudy(origin, "Before rename", url);
    expect(
      (await (await library(a)).json()).boards[0].publishedId,
    ).toBeUndefined();
    await publishStudy(origin, artwork);
    expect((await (await library(a)).json()).boards[0].publishedId).toBe(
      artwork,
    );
    const options = await (await account(a, "save")).json();
    expect(options.user.name).toBe(a.username);
    expect(options.rp.id).toBe(hostname);
    expect(options.authenticatorSelection).toMatchObject({
      residentKey: "required",
      userVerification: "required",
    });

    // A test-only discoverable ES256 credential and its WebAuthn responses.
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = pair.publicKey.export({ format: "jwk" });
    const hash = (data) => createHash("sha256").update(data).digest();
    const encode = (bytes) => Buffer.from(bytes).toString("base64url");
    const client = (type, challenge) =>
      Buffer.from(JSON.stringify({ type, challenge, origin }));
    const cose = isoCBOR.encode(
      new Map([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(Buffer.from(jwk.x, "base64url"))],
        [-3, new Uint8Array(Buffer.from(jwk.y, "base64url"))],
      ]),
    );
    function registrationFor(options) {
      const keyId = randomBytes(32);
      const credential = {
        id: encode(keyId),
        rawId: encode(keyId),
        type: "public-key",
        clientExtensionResults: {},
      };
      const authData = Buffer.concat([
        hash(options.rp.id),
        Buffer.from([0x45, 0, 0, 0, 0]),
        Buffer.alloc(16),
        Buffer.from([0, keyId.length]),
        keyId,
        cose,
      ]);
      const registration = {
        ...credential,
        response: {
          clientDataJSON: encode(client("webauthn.create", options.challenge)),
          attestationObject: encode(
            isoCBOR.encode(
              new Map([
                ["fmt", "none"],
                ["attStmt", new Map()],
                ["authData", new Uint8Array(authData)],
              ]),
            ),
          ),
        },
      };
      return { registration, credential };
    }
    const { registration, credential } = registrationFor(options);
    expect((await account(b, "save/verify", registration)).status).toBe(409);
    const saved = await account(a, "save/verify", registration);
    expect(saved.status).toBe(200);
    // A browser can miss Set-Cookie even though verification succeeded.
    // Reload with the cookie it still has before accepting the replacement.
    const retained = await open(a);
    expect(retained.id).toBe(a.id);
    expect((await (await account(retained, "status")).json()).saved).toBe(true);
    const replacement = {
      ...a,
      cookie: saved.headers.get("set-cookie").split(";")[0],
    };
    const [original, confirmation] = await Promise.all([
      open(replacement),
      account(replacement, "status"),
    ]);
    expect((await confirmation.json()).saved).toBe(true);
    expect(original.id).toBe(a.id);
    expect(original.cookie).not.toBe(a.cookie);
    expect((await account(a, "status")).status).toBe(401);
    expect((await account(original, "save")).status).toBe(409);
    expect((await (await account(original, "status")).json()).saved).toBe(true);

    expect(
      (await rename({ ...original, profileId: b.profileId }, "new-name"))
        .status,
    ).toBe(409);
    for (const invalid of [
      null,
      42,
      "",
      "ab",
      "a".repeat(25),
      "-lead",
      "end-",
      "a--b",
      "has space",
      "@name",
    ]) {
      expect((await rename(original, invalid)).status).toBe(400);
    }
    for (const taken of [
      "GPUI",
      "public",
      "LIKED",
      "others",
      b.username.toUpperCase(),
    ]) {
      expect((await rename(original, taken)).status).toBe(409);
    }
    expect((await open(original)).username).toBe(a.username);
    const other = await open();
    const otherOptions = await (await account(other, "save")).json();
    const second = await account(
      other,
      "save/verify",
      registrationFor(otherOptions).registration,
    );
    expect(second.status).toBe(200);
    const claimant = await open({
      cookie: second.headers.get("set-cookie").split(";")[0],
    });
    const released = "first-studio";
    expect((await rename(original, released)).status).toBe(200);
    expect((await rename(claimant, released)).status).toBe(409);
    const creator = { id: a.profileId, username: "studio-42" };
    expect(await (await rename(original, " Studio-42 ")).json()).toEqual(
      creator,
    );
    expect((await rename(original, creator.username)).status).toBe(200);
    expect((await open(original)).username).toBe(creator.username);
    expect((await rename(claimant, released)).status).toBe(200);
    expect(
      await (await fetch(origin + "/api/gallery?tags=" + released)).json(),
    ).toEqual({
      items: [],
      next: null,
      creators: [{ id: other.profileId, username: released }],
    });
    const page = await (
      await fetch(origin + "/api/gallery?tags=" + a.profileId)
    ).json();
    expect(page.items).toMatchObject([{ id: artwork, creator }]);
    expect(
      await (
        await fetch(origin + "/api/gallery?tags=" + creator.username)
      ).json(),
    ).toEqual(page);
    expect(
      (await (await fetch(origin + "/gallery/" + artwork + "/metadata")).json())
        .creator,
    ).toEqual(creator);

    const assertion = async (counter, flags = 5, browser = b) => {
      const { challenge, rpId, userVerification } = await (
        await account(browser, "restore")
      ).json();
      expect(userVerification).toBe("required");
      const data = client("webauthn.get", challenge);
      const auth = Buffer.concat([
        hash(rpId),
        Buffer.from([flags, 0, 0, 0, counter]),
      ]);
      return {
        ...credential,
        response: {
          userHandle: options.user.id,
          clientDataJSON: encode(data),
          authenticatorData: encode(auth),
          signature: encode(
            sign("sha256", Buffer.concat([auth, hash(data)]), pair.privateKey),
          ),
        },
      };
    };
    const verify = (body) => account(b, "restore/verify", body);
    const noUV = await assertion(1, 1);
    expect((await verify(noUV)).status).toBe(400);
    expect((await verify(noUV)).status).toBe(409);
    const bad = await assertion(1);
    bad.response.signature = encode(randomBytes(64));
    expect((await verify(bad)).status).toBe(400);
    const wrongHandle = await assertion(1);
    wrongHandle.response.userHandle = "unknown";
    expect((await verify(wrongHandle)).status).toBe(400);
    const auth = await verify(await assertion(1));
    expect(auth.status).toBe(200);
    const restored = await open({
      cookie: auth.headers.get("set-cookie").split(";")[0],
    });
    expect(restored).toMatchObject({
      id: a.id,
      username: creator.username,
      profileId: a.profileId,
    });
    expect(restored.cookie).not.toBe(original.cookie);
    expect((await (await library(restored)).json()).boards).toMatchObject([
      { id: created, liked: true, publishedId: artwork },
    ]);
    expect((await account(b, "status")).status).toBe(401);
    expect(
      (
        await (
          await send("/api/tags/public", restored, undefined, "GET")
        ).json()
      ).owned,
    ).toBe(true);
    expect(
      await (
        await send(url + "?view=scene", restored, undefined, "GET")
      ).json(),
    ).toMatchObject({ creatorId: a.id, creator });
    const logout = await account(restored, "sign-out");
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await account(restored, "status")).status).toBe(401);
    expect((await account(original, "status")).status).toBe(200);
    const another = await open();
    const stale = await assertion(1, 5, another);
    expect((await account(another, "restore/verify", stale)).status).toBe(400);
  } finally {
    await runtime.dispose();
  }
});

test("anonymous libraries index each creation, sync likes and guard links, thumbnails and migration by creator", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const open = async () => {
      const res = await fetch(origin + "/api/session", { method: "POST" });
      return {
        ...(await res.json()),
        cookie: res.headers.get("set-cookie").split(";")[0],
      };
    };
    const a = await open(),
      b = await open();
    const post = (who, path, body, headers = {}) =>
      fetch(origin + path, {
        method: "POST",
        headers: {
          origin,
          cookie: who.cookie,
          "X-GPUI-Account": who.id,
          "Content-Type": "application/json",
          ...headers,
        },
        body: body instanceof Uint8Array ? body : JSON.stringify(body),
      });
    const list = async (who) => (await post(who, "/api/library")).json();
    const create = async (who, path = "/api/boards") =>
      (await post(who, path)).json();
    const { url, boardId: id } = await create(a);
    const path = "/api/library/" + id;
    const get = (who, action) =>
      fetch(origin + path + "/" + action, {
        headers: { cookie: who.cookie },
        redirect: "manual",
      });
    expect((await fetch(origin + path + "/open")).status).toBe(401);
    expect(
      (await post(a, "/api/library", undefined, { "X-GPUI-Account": b.id }))
        .status,
    ).toBe(403);
    expect(
      (
        await post(a, "/api/library", undefined, {
          origin: "https://example.com",
        })
      ).status,
    ).toBe(403);
    const published = await submitStudy(origin, "Study");
    await publishStudy(origin, published);
    const pending = await submitStudy(origin, "Unpublished");
    const copy = await create(a, url + "/duplicate");
    const remix = await create(a, "/gallery/" + published + "/duplicate");
    const outsider = await create(b);
    const first = await list(a);
    expect(first.boards.map((r) => r.id).sort()).toEqual(
      [id, copy.boardId, remix.boardId].sort(),
    );
    expect(JSON.stringify(first)).not.toContain(url.split("/")[2]);
    const redirect = await get(a, "open");
    expect(redirect.status).toBe(303);
    expect(redirect.headers.get("location")).toBe(url);
    expect(redirect.headers.get("cache-control")).toContain("no-store");
    expect((await get(b, "open")).status).toBe(404);
    const edit = await post(b, url + "/operations", {
      requestId: crypto.randomUUID(),
      operations: [
        {
          op: "set",
          id: null,
          values: { title: "Night", description: "A study" },
        },
      ],
    });
    expect(edit.status).toBe(200);
    const image = path + "/preview?width=448&height=280&revision=";
    expect((await post(b, image + "1", webp)).status).toBe(404);
    expect(await (await post(a, image + "1", webp)).json()).toEqual({
      updated: true,
    });
    expect(await (await post(a, image + "0", png)).json()).toEqual({
      updated: false,
    });
    expect((await get(b, "preview")).status).toBe(404);
    const preview = await get(a, "preview");
    expect(preview.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(webp);
    const migration = {
      boards: [
        { id, liked: true },
        { id: outsider.boardId, liked: true },
      ],
      likes: [published, pending],
    };
    expect((await post(a, "/api/library/import", migration)).ok).toBe(true);
    const data = await list(a);
    expect(data.likes).toEqual([published]);
    expect(data.boards).toHaveLength(3);
    expect(data.boards.find((item) => item.id === id)).toMatchObject({
      liked: true,
      title: "Night",
      description: "A study",
      thumbnail: 1,
      preview: { width: 448, height: 280 },
    });
    expect((await list(b)).boards).toHaveLength(1);
    expect((await list(b)).likes).toEqual([]);
    const like = (who, source, id, liked) =>
      post(who, "/api/library/like", { source, id, liked });
    expect((await like(b, "board", id, true)).status).toBe(404);
    expect((await like(a, "gallery", pending, true)).status).toBe(404);
    await like(a, "gallery", published, false);
    await like(a, "board", id, false);
    await post(a, "/api/library/import", migration);
    expect((await list(a)).likes).toEqual([]);
    expect((await list(a)).boards.find((item) => item.id === id).liked).toBe(
      false,
    );
    await post(a, "/api/library/forget", { id });
    await post(a, "/api/library/import", migration);
    expect((await list(a)).boards).toHaveLength(2);
    expect((await get(a, "preview")).status).toBe(404);
    expect(
      (
        await fetch(origin + url + "?view=scene", {
          headers: { cookie: b.cookie },
        })
      ).ok,
    ).toBe(true);
    expect((await list(a)).boards).toHaveLength(2);
    expect(
      (
        await fetch(origin + url + "?view=scene", {
          headers: { cookie: a.cookie },
        })
      ).ok,
    ).toBe(true);
    expect((await list(a)).boards).toHaveLength(3);
    // Publishing a new revision replaces the link only after approval.
    const submit = async (revision) => {
      const path = url + "/submission";
      expect((await post(a, path, { title: "Night", revision })).status).toBe(
        202,
      );
      return (await (await fetch(origin + path)).json()).submission.id;
    };
    const original = await submitStudy(origin, "Night", url);
    await publishStudy(origin, original);
    const revision = await post(a, url + "/operations", {
      requestId: crypto.randomUUID(),
      operations: [{ op: "set", id: null, values: { title: "Night II" } }],
    });
    const next = await submit((await revision.json()).revision);
    const linked = async (who) =>
      (await list(who)).boards
        .filter((board) => board.publishedId)
        .map((board) => [board.id, board.publishedId]);
    expect(await linked(a)).toEqual([[id, original]]);
    await publishStudy(origin, next);
    expect(await linked(a)).toEqual([[id, next]]);
    expect(await linked(b)).toEqual([]);
  } finally {
    await runtime.dispose();
  }
});

test("a private home prompt delegates one creation to an agent without sharing the account", async () => {
  const config = await workerConfig();
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const get = (path) => fetch(origin + path);
    const post = (path, headers = {}, body) =>
      fetch(origin + path, { method: "POST", headers, body });
    const session = async () => {
      const response = await post("/api/session");
      const { id, profileId } = await response.json();
      const cookie = response.headers.get("set-cookie").split(";")[0];
      return {
        headers: { origin, cookie, "X-GPUI-Account": id },
        id,
        profileId,
      };
    };
    const owner = await session(),
      other = await session();
    const library = async (user) =>
      (await (await post("/api/library", user.headers)).json()).boards;
    expect((await get("/agent")).status).toBe(200);
    expect(
      (await post("/api/agent", { origin, "X-GPUI-Account": owner.id })).status,
    ).toBe(401);
    expect(
      (
        await post("/api/agent", {
          ...owner.headers,
          origin: "https://elsewhere.test",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post("/api/agent", {
          ...owner.headers,
          "X-GPUI-Account": other.id,
        })
      ).status,
    ).toBe(403);
    const issued = await post("/api/agent", owner.headers);
    expect(issued.status).toBe(201);
    const { url: invite } = await issued.json();
    expect(invite).toMatch(/^\/agent\?new=[\w-]{22}$/);
    const guide = await get(invite);
    expect(guide.headers.get("cache-control")).toBe("no-store");
    expect(guide.headers.get("x-robots-tag")).toContain("noindex");
    const html = await guide.text();
    expect(html).toContain("POST " + origin + invite);
    expect(html).not.toContain(owner.id);
    expect(html).not.toContain(owner.headers.cookie.split("=")[1]);
    expect((await get(invite.replace("new=", "edit="))).status).toBe(404);
    expect((await get(invite + "&edit=" + crypto.randomUUID())).status).toBe(
      400,
    );
    expect(
      (await post(invite, { origin: "https://elsewhere.test" })).status,
    ).toBe(403);
    expect((await post("/agent?new=" + crypto.randomUUID())).status).toBe(410);
    expect(await library(owner)).toEqual([]);

    const [first, retry] = await Promise.all([
      post(invite),
      post(invite, other.headers),
    ]);
    expect(first.status).toBe(201);
    const board = await first.json();
    expect(await retry.json()).toEqual(board);
    expect(board.url).toMatch(/^\/b\/[\w-]{22}$/);
    expect(board.url).not.toContain(invite.split("=")[1]);
    const outline = await (await get(board.url)).json();
    expect(outline.access).toBe("edit");
    expect(JSON.stringify(outline)).not.toContain(owner.id);
    expect((await (await get(outline.sceneUrl)).json()).creator.id).toBe(
      owner.profileId,
    );
    const example = html.match(/<pre>([\s\S]*?)<\/pre>/)[1];
    const edited = await post(
      outline.operationsUrl,
      { "Content-Type": "application/json" },
      example,
    );
    expect(edited.status).toBe(200);
    expect((await edited.json()).scene.children[0].children[0].text).toBe(
      "Evening study",
    );
    expect(await (await post(invite)).json()).toEqual(board);
    expect((await (await get(board.url)).json()).revision).toBe(1);
    expect(await library(owner)).toMatchObject([
      { id: board.boardId, title: "Evening study" },
    ]);
    expect(await library(other)).toEqual([]);
    const { url: view } = await (await post(outline.viewLinkUrl)).json();
    expect((await get("/agent?edit=" + view.slice(3))).status).toBe(404);
    expect((await post("/agent?new=" + view.slice(3))).status).toBe(410);
    expect((await get("/b/" + board.boardId)).status).toBe(404);
    expect((await post(view + "/operations")).status).toBe(403);
  } finally {
    await runtime.dispose();
  }
});

test("old two-UUID links acquire a short path only after the board verifies access", async () => {
  const config = await workerConfig();
  const boardId = crypto.randomUUID(),
    token = crypto.randomUUID();
  const modules = config.manifest.modules;
  modules["app.js"] = modules["index.js"];
  modules["index.js"] = {
    type: "esm",
    contents: `
    import app from "./app.js";
    export * from "./app.js";
    export default {async fetch(request,env,ctx){
      if(new URL(request.url).pathname==="/seed"){
        await ctx.exports.Artboard.getByName("${boardId}").initialize("${token}");
        return new Response("ok");
      }
      return app.fetch(request,env,ctx);
    }};
  `,
  };
  const runtime = new Miniflare({ workers: [{ config, dev: {} }] });
  try {
    const { origin } = await runtime.ready;
    const get = (path) => fetch(origin + path);
    expect((await get("/seed")).status).toBe(200);
    const path = "/b/" + boardId + "/" + token;
    const short = "/b/" + token;
    expect((await get(short)).status).toBe(404);
    expect((await get("/b/" + crypto.randomUUID() + "/" + token)).status).toBe(
      404,
    );
    expect((await get(short)).status).toBe(404);
    const outline = await (await get(path)).json();
    expect(outline.boardUrl).toBe(short);
    expect(outline.boardId).toBe(boardId);
    expect(await (await get(short)).json()).toEqual(outline);
    expect(await (await get(path + "?view=agent")).text()).toBe(
      await (await get(outline.agentGuideUrl)).text(),
    );
  } finally {
    await runtime.dispose();
  }
});
