import {
  createMergeableStore,
  type MergeableContent,
  type MergeableStore,
} from "tinybase/mergeable-store";
import { createCustomPersister, type Persists } from "tinybase/persisters";
import { WsServerDurableObject } from "tinybase/synchronizers/synchronizer-ws-server-durable-object";
import { basePath } from "../src/base-path.ts";
import {
  appPath,
  legacyRequest,
  mount,
  wantsHtml,
  isLinkPreview,
} from "./paths.ts";
import { BUTTON_COMPONENT_VERSION } from "../src/button-component.ts";
import { CHECKBOX_HEIGHT } from "../src/checkbox-component.ts";
import {
  FIELD_COMPONENT_VERSION,
  fieldHeight,
  type FieldComponentProps,
} from "../src/field-component.ts";
import { TEXT_INPUT_COMPONENT_VERSION } from "../src/text-input-component.ts";
import {
  BOARD_SCHEMA_VERSION,
  applyBoardOperations,
  boardOperationSchema,
  emptyBoardScene,
} from "../src/board/document.ts";
import { boardImageIds, previewQuery } from "../src/board/image-assets.ts";
import {
  galleryApi,
  galleryPath,
  reviewApi,
  publicTag,
  publicTagApi,
  submissionFields,
} from "../src/board/community.ts";
import { communityRoute, gallery } from "./community.ts";
import { currentIdentity, openSession } from "./session.ts";
import { account, libraryRequest } from "./account.ts";
import type { Identity } from "../src/board/identity.ts";
import { json, readJson } from "./json.ts";
import { artworkOnly, encodeBoardScene } from "../src/board/scene.ts";
import { readBoardStore, writeBoardStore } from "../src/board/store.ts";
import type { Scene, SceneNode } from "../src/scene.ts";
import { BoardPreviews, socialTags } from "./preview.ts";
import { agentGuide } from "./agent-guide.ts";
import { boardLink, newKey, type Reservation } from "./board-link.ts";
import {
  agentPath,
  boardIdPattern as UUID,
  linkKeyPattern,
} from "../src/board/links.ts";
import { BoardImageStorage, ImageStorageError } from "./image-storage.ts";

export { Gallery } from "./community.ts";
export { BrowserSession } from "./session.ts";
export { Account } from "./account.ts";
export { BoardLink } from "./board-link.ts";

const boardRoute = new RegExp(
  `^${basePath}/b/(?:(${UUID})/)?(${linkKeyPattern})(?:/(operations|sync|view-link|preview|submission|duplicate|assets(?:/([0-9a-f]{64}))?))?$`,
);
const validKey = new RegExp(`^${linkKeyPattern}$`);
const boardsUrl = `${basePath}/api/boards`;
const previewRoute = new RegExp(
  `^${boardsUrl}/(${UUID})/previews/(${UUID})[.]jpg$`,
);
const maxOperations = 512;
const maxBodyBytes = 512 * 1024;
type Receipt = { digest: string; revision: number };
type Env = {
  ASSETS: Fetcher;
  BOARD_IMAGES: R2Bucket;
  GALLERY_MODERATOR_TOKEN?: string;
};

async function boardHtml(
  env: Env,
  url: URL,
  tags: string,
  guide?: { href: string; link: string },
) {
  const html = await env.ASSETS.fetch(
    new Request(new URL(`${basePath}/`, url), {
      headers: { Accept: "text/html" },
    }),
  );
  const response = new Response(html.body, html);
  response.headers.set("Vary", "Accept");
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  const rewriter = new HTMLRewriter().on("meta[charset]", {
    element(element) {
      element.after(tags, { html: true });
    },
  });
  if (guide) {
    response.headers.set("Link", guide.link);
    rewriter
      .on("head", {
        element(element) {
          element.append(`<link rel="help" href="${guide.href}">`, {
            html: true,
          });
        },
      })
      .on("#board-header", {
        element(element) {
          element.removeAttribute("hidden");
        },
      });
  }
  return rewriter.transform(response);
}

function outline(nodes: SceneNode[]): object[] {
  return nodes.map((node) => ({
    id: node.id,
    type: node.type,
    name: node.name,
    ...(node.type === "component" && {
      component: node.component,
      version: node.version,
    }),
    ...(node.type === "frame" && { children: outline(node.children) }),
  }));
}

const loginSurface = {
  type: "solid",
  color: { r: 0.14, g: 0.16, b: 0.2, a: 1 },
} as const;
const loginText = {
  type: "solid",
  color: { r: 0.94, g: 0.95, b: 0.97, a: 1 },
} as const;
const loginLabel = (id: string, text: string, fontSize = 14) => ({
  op: "create",
  parentId: "login",
  node: {
    id,
    type: "text",
    x: 0,
    y: 0,
    width: 100,
    height: 24,
    text,
    fontSize,
    fill: loginText,
  },
});
const loginField = (
  id: "email" | "password",
  label: string,
  placeholder: string,
) => {
  const props: FieldComponentProps = {
    control: {
      component: "text-input",
      version: TEXT_INPUT_COMPONENT_VERSION,
      props: { label, placeholder, mode: id },
    },
  };
  return {
    op: "create",
    parentId: "login",
    node: {
      id,
      type: "component",
      component: "field",
      version: FIELD_COMPONENT_VERSION,
      x: 0,
      y: 0,
      width: 180,
      height: fieldHeight(props),
      props,
    },
  };
};

const batchSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "GPUI artboard edit batch",
  description:
    "POST a JSON batch to operationsUrl. Operations run in order and commit together. Retry the same batch with the same requestId. Specify baseRevision to reject edits to a newer board.",
  type: "object",
  required: ["requestId", "operations"],
  additionalProperties: false,
  properties: {
    requestId: { type: "string", minLength: 1, maxLength: 120 },
    baseRevision: { type: "integer", minimum: 0 },
    operations: {
      type: "array",
      minItems: 1,
      maxItems: maxOperations,
      items: boardOperationSchema,
    },
  },
  examples: [
    {
      requestId: "insert-card-1",
      operations: [
        {
          op: "create",
          parentId: null,
          node: {
            id: "card",
            type: "frame",
            x: 320,
            y: 160,
            width: 180,
            height: 100,
          },
        },
        {
          op: "create",
          parentId: "card",
          node: {
            id: "card-accent",
            type: "rect",
            x: 16,
            y: 16,
            width: 40,
            height: 8,
          },
        },
      ],
    },
    {
      requestId: "insert-form-1",
      operations: [
        {
          op: "create",
          parentId: null,
          node: {
            id: "size",
            type: "component",
            component: "select",
            version: 1,
            x: 120,
            y: 96,
            width: 160,
            height: 32,
            props: {
              label: "Size",
              initialValue: "s",
              options: [
                { value: "s", label: "Small" },
                { value: "m", label: "Medium" },
              ],
            },
          },
        },
        {
          op: "create",
          parentId: null,
          node: {
            id: "notifications",
            type: "component",
            component: "checkbox",
            version: 1,
            x: 120,
            y: 144,
            width: 160,
            height: CHECKBOX_HEIGHT,
            props: { label: "Send notifications", initialChecked: false },
          },
        },
      ],
    },
    {
      requestId: "insert-login-dialog-1",
      operations: [
        {
          op: "create",
          parentId: null,
          node: {
            id: "login",
            type: "frame",
            name: "Login dialog",
            x: 460,
            y: 140,
            width: 320,
            height: 264,
            fill: loginSurface,
            cornerRadius: 16,
            layout: {
              direction: "column",
              mainSize: "hug",
              align: "stretch",
              paddingX: 20,
              paddingY: 20,
              gap: 8,
            },
          },
        },
        loginLabel("heading", "Sign in", 23),
        loginField("email", "Email", "name@example.com"),
        loginField("password", "Password", "Enter your password"),
        {
          op: "create",
          parentId: "login",
          node: {
            id: "remember",
            type: "component",
            component: "checkbox",
            version: 1,
            x: 0,
            y: 0,
            width: 160,
            height: CHECKBOX_HEIGHT,
            props: { label: "Remember me" },
          },
        },
        {
          op: "create",
          parentId: "login",
          node: {
            id: "sign-in",
            type: "component",
            component: "button",
            version: BUTTON_COMPONENT_VERSION,
            x: 0,
            y: 0,
            width: 180,
            height: 36,
            props: { label: "Sign in", style: "primary" },
          },
        },
      ],
    },
  ],
};

/** A single board serializes all accepted writes. WebSocket peers subscribe to its committed state. */
export class Artboard extends WsServerDurableObject<Env> {
  // The superclass calls createPersister during construction, before subclass field initializers.
  declare private live: MergeableStore;
  private readonly previews = new BoardPreviews(
    this.ctx,
    this.env.BOARD_IMAGES,
    () => this.live.getValue("revision") as number,
  );
  private readonly images = new BoardImageStorage(
    this.ctx.storage,
    this.env.BOARD_IMAGES,
    this.ctx.id.toString(),
  );

  override createPersister() {
    this.live = createMergeableStore();
    const content = this.ctx.storage.kv.get<MergeableContent>("content");
    if (content) this.live.setMergeableContent(content);
    const mergeableOnly: Persists.MergeableStoreOnly = 2;
    // HTTP commits persist the complete stamp history and the retry receipt together. Never
    // save the live projection separately: waking clients need exactly the last committed state.
    return createCustomPersister(
      this.live,
      async () => undefined,
      async () => {},
      () => undefined,
      () => {},
      undefined,
      mergeableOnly,
    );
  }

  override authorize() {
    // fetch checks the capability before passing the socket to TinyBase.
    return { readOnly: true };
  }

  private boardAccess(token: string) {
    if (token === this.ctx.storage.kv.get("editToken")) return "edit";
    if (token === this.ctx.storage.kv.get("viewToken")) return "view";
  }

  ownerToken(owner: string) {
    if (this.ctx.storage.kv.get("creatorId") === owner)
      return this.ctx.storage.kv.get<string>("editToken");
  }

  ownedMetadata(owner: string) {
    if (!this.ownerToken(owner)) return;
    const { scene, revision } = readBoardStore(this.live)!;
    return { title: scene.title, description: scene.description, revision };
  }

  private async viewLink(boardId: string, url: URL) {
    let token = this.ctx.storage.kv.get<string>("viewToken");
    if (!token) {
      token = newKey();
      this.ctx.storage.kv.put("viewToken", token);
    }
    await boardLink(this.ctx, token).bind(boardId, "view");
    return json({ url: `${mount(url)}/b/${token}` });
  }

  async initialize(
    editToken: string,
    creator?: Pick<Identity, "id">,
    source?: CopySource,
  ): Promise<void> {
    if (this.ctx.storage.kv.get("editToken")) {
      // A retry of a reserved creation returns the same board without resetting it.
      if (creator && !source && this.ownerToken(creator.id) === editToken)
        return;
      throw new Error("Artboard already exists.");
    }
    const initial = createMergeableStore();
    const scene = source ? artworkOnly(source.scene) : emptyBoardScene();
    writeBoardStore(initial, scene, 0);
    const content = initial.getMergeableContent();
    const ids = boardImageIds(scene);
    if (ids.size && !source?.boardKey)
      throw new Error("Cannot initialize image fills without a source board.");
    try {
      const registerImages =
        source?.boardKey && ids.size
          ? await this.images.prepareCopy(source.boardKey, ids)
          : undefined;
      this.ctx.storage.transactionSync(() => {
        registerImages?.();
        this.ctx.storage.kv.put("editToken", editToken);
        if (creator) this.ctx.storage.kv.put("creatorId", creator.id);
        this.ctx.storage.kv.put("content", content);
      });
    } catch (error) {
      if (ids.size) await this.images.discardCopy(ids);
      throw error;
    }
    this.live.applyMergeableChanges(content);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = appPath(url);
    const preview = previewRoute.exec(path);
    if (preview) return this.previews.image(request, preview[2]);
    const match = boardRoute.exec(path);
    const access = match && this.boardAccess(match[2]);
    if (!access) return json({ error: "Artboard not found." }, 404);
    const route = match[3];
    const schemaUrl = `${mount(url)}/api/boards/schema`;
    if (route === "sync") {
      // Both capabilities join the same room. Its WebSocket tags contain only the board ID.
      return super.fetch!(new Request(new URL("/" + match[1], url), request));
    }
    const assetId = match[4];
    if (route === "assets" || assetId) {
      if (!assetId && access !== "edit")
        return json({ error: "This action requires an edit link." }, 403);
      const method = assetId ? "GET" : "POST";
      if (request.method !== method)
        return json({ error: "Method not allowed." }, 405, { Allow: method });
      try {
        return assetId
          ? await this.images.get(assetId)
          : json({ assetId: await this.images.upload(request) }, 201);
      } catch (error) {
        if (error instanceof ImageStorageError)
          return json({ error: error.message }, error.status);
        throw error;
      }
    }
    if (route === "duplicate") {
      if (request.method !== "POST")
        return json({ error: "Method not allowed." }, 405, { Allow: "POST" });
      // Freeze one committed revision before any asynchronous image transfers.
      const { scene } = readBoardStore(this.live)!;
      try {
        return await createBoard(this.ctx, request, {
          scene,
          boardKey: this.ctx.id.toString(),
        });
      } catch {
        return json(
          { error: "Could not duplicate the artboard. Try again." },
          503,
        );
      }
    }
    if (route === "preview" && access === "edit")
      return this.previews.update(request, url);
    if (route === "submission" && access === "edit")
      return this.submission(request);
    if (route) {
      if (access !== "edit")
        return json({ error: "This action requires an edit link." }, 403);
      if (request.method !== "POST")
        return json({ error: "Method not allowed." }, 405, { Allow: "POST" });
      return route === "view-link"
        ? this.viewLink(match[1], url)
        : this.applyBatch(request, schemaUrl, match[1]);
    }
    if (request.method !== "GET")
      return json({ error: "Method not allowed." }, 405, { Allow: "GET" });
    const view = url.searchParams.get("view");
    // Index pre-existing two-UUID links only after verifying their capability.
    if (
      match[2].length === 36 &&
      !this.ctx.storage.kv.get("indexed:" + access)
    ) {
      await boardLink(this.ctx, match[2]).bind(match[1], access);
      this.ctx.storage.kv.put("indexed:" + access, true);
    }
    const boardUrl = `${mount(url)}/b/${match[2]}`;
    if (view === "agent") return agentGuide(url, access, match[2]);
    const sceneUrl = `${boardUrl}?view=scene`;
    const agentGuideUrl = mount(url) + agentPath(access, match[2]);
    const resourceLink =
      access === "edit"
        ? `<${schemaUrl}>; rel="describedby"`
        : `<${sceneUrl}>; rel="alternate"; type="application/json"`;
    const linkHeader = (guide: string) =>
      `${resourceLink}, <${guide}>; rel="help"; type="text/html"`;
    if (wantsHtml(request, url)) {
      // A relative help link keeps edit tokens out of preview HTML and headers.
      const guide =
        isLinkPreview(request) || url.searchParams.has("v")
          ? "?view=agent"
          : agentGuideUrl;
      const current = this.previews.current();
      const image = current
        ? `${mount(url)}/api/boards/${match[1]}/previews/${current.id}.jpg`
        : mount(url) + "/gpui.jpg";
      const canonical =
        access === "view"
          ? url.origin +
            boardUrl +
            (current
              ? previewQuery(current.revision, current.version ?? 1)
              : "")
          : undefined;
      return boardHtml(
        this.env,
        url,
        socialTags({ image: url.origin + image, canonical }),
        { href: guide, link: linkHeader(guide) },
      );
    }
    // Share the public profile, keeping session identity out of shared links.
    const creatorId = this.ctx.storage.kv.get<string>("creatorId");
    const creator =
      view === "scene"
        ? await gallery(this.ctx)
            .profileFor(this.creatorAccount())
            .catch(() => undefined)
        : undefined;
    const mine =
      creatorId &&
      view === "scene" &&
      (await currentIdentity(this.ctx, request))?.id === creatorId;
    const snapshot = readBoardStore(this.live)!;
    if (mine) {
      await account(this.ctx, creatorId)
        .record(
          match[1],
          {
            revision: snapshot.revision,
            title: snapshot.scene.title,
            description: snapshot.scene.description,
          },
          true,
        )
        .catch(() => undefined);
    }
    return json(
      {
        schemaVersion: BOARD_SCHEMA_VERSION,
        access,
        boardId: match[1],
        boardUrl,
        ...(mine && { creatorId }),
        creator,
        revision: snapshot.revision,
        sceneUrl,
        agentGuideUrl,
        syncUrl: `${boardUrl}/sync`,
        duplicateUrl: `${boardUrl}/duplicate`,
        assetsUrl: `${boardUrl}/assets`,
        ...(access === "edit" && {
          operationsUrl: `${boardUrl}/operations`,
          submissionUrl: `${boardUrl}/submission`,
          viewLinkUrl: `${boardUrl}/view-link`,
          schemaUrl,
        }),
        ...(view === "scene"
          ? { scene: encodeBoardScene(snapshot.scene) }
          : { layers: outline(snapshot.scene.children) }),
      },
      200,
      {
        ETag: `"${snapshot.revision}"`,
        Vary: "Accept, Cookie",
        Link: linkHeader(agentGuideUrl),
      },
    );
  }

  private creatorAccount() {
    // Sessionless and legacy boards get a stable guest profile, never system
    // privileges or the identity of whichever collaborator opens them first.
    return (
      this.ctx.storage.kv.get<string>("creatorId") ??
      "guest:" + this.ctx.id.toString()
    );
  }

  private async submission(request: Request) {
    const tag = new URL(request.url).searchParams.get("tag") ?? publicTag;
    if (tag !== publicTag) return json({ error: "Unknown tag." }, 404);
    if (!this.env.GALLERY_MODERATOR_TOKEN)
      return json({ error: "Gallery submissions are currently closed." }, 503);
    const source = this.ctx.id.toString();
    const queue = gallery(this.ctx);
    if (request.method === "GET") {
      return json({
        tag,
        revision: this.live.getValue("revision"),
        submission: await queue.latest(source),
      });
    }
    if (request.method !== "POST")
      return json({ error: "Method not allowed." }, 405, {
        Allow: "GET, POST",
      });
    if (
      request.headers.get("Content-Type")?.split(";")[0].trim() !==
      "application/json"
    )
      return json({ error: "Expected JSON." }, 415);
    let input: unknown;
    try {
      input = await readJson(request, 4096);
    } catch (error) {
      return json(
        { error: "Invalid submission." },
        error instanceof RangeError ? 413 : 400,
      );
    }
    const fields = submissionFields(input);
    if (!fields)
      return json({ error: "Check the title and description." }, 422);
    const requestedTag = (input as { tag?: unknown }).tag;
    if (requestedTag !== undefined && requestedTag !== tag)
      return json({ error: "Unknown tag." }, 404);
    const snapshot = readBoardStore(this.live)!;
    if ((input as { revision?: number }).revision !== snapshot.revision)
      return json(
        {
          error:
            "The artboard changed. Reopen the form to submit the latest version.",
        },
        409,
      );
    if (!snapshot.scene.children.length)
      return json({ error: "Add some artwork before submitting." }, 422);
    try {
      const queued = await queue.submit(
        source,
        snapshot,
        fields,
        this.creatorAccount(),
      );
      if (!queued)
        return json(
          {
            error:
              "This board is already in review or this version was submitted before.",
          },
          409,
        );
      return json({ state: "pending" }, 202);
    } catch {
      return json({ error: "Couldn’t save the snapshot. Try again." }, 503);
    }
  }

  private async applyBatch(
    request: Request,
    schemaUrl: string,
    id: string,
  ): Promise<Response> {
    let batch: unknown;
    try {
      batch = await readJson(request, maxBodyBytes);
    } catch (error) {
      return json(
        {
          error:
            error instanceof RangeError
              ? "Operation batch exceeds the 512 KiB limit."
              : "Expected a JSON operation batch.",
        },
        error instanceof RangeError ? 413 : 400,
      );
    }
    if (!batch || typeof batch !== "object" || Array.isArray(batch))
      return json({ error: "Expected a JSON object." }, 422);
    const { operations, requestId, baseRevision } = batch as Record<
      string,
      unknown
    >;
    if (
      typeof requestId !== "string" ||
      !requestId.trim() ||
      requestId.length > 120 ||
      !Array.isArray(operations) ||
      !operations.length ||
      operations.length > maxOperations ||
      Object.keys(batch).some(
        (key) => !["operations", "requestId", "baseRevision"].includes(key),
      ) ||
      (baseRevision !== undefined &&
        (typeof baseRevision !== "number" ||
          !Number.isSafeInteger(baseRevision) ||
          baseRevision < 0))
    ) {
      return json(
        { error: "Invalid operation batch. See the batch schema.", schemaUrl },
        422,
      );
    }
    const bytes = new TextEncoder().encode(
      JSON.stringify([operations, baseRevision]),
    );
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    // Everything after the digest through publication is synchronous, so another request
    // cannot interleave with the revision check or receive a partially updated document.
    const snapshot = readBoardStore(this.live)!;
    const key = `receipt:${requestId}`;
    const minimal = request.headers
      .get("Prefer")
      ?.split(",")
      .some((preference) => preference.trim() === "return=minimal");
    const existing = this.ctx.storage.kv.get<Receipt>(key);
    if (existing)
      return existing.digest === digest
        ? json({
            revision: snapshot.revision,
            ...(!minimal && { scene: encodeBoardScene(snapshot.scene) }),
            appliedRevision: existing.revision,
          })
        : json(
            {
              error: "requestId already used with different operations.",
              revision: snapshot.revision,
            },
            409,
          );
    if (baseRevision !== undefined && baseRevision !== snapshot.revision)
      return json(
        { error: "Revision changed.", revision: snapshot.revision },
        409,
      );
    let scene;
    try {
      scene = applyBoardOperations(snapshot.scene, operations);
    } catch (error) {
      return json(
        {
          error: error instanceof Error ? error.message : "Invalid operation.",
        },
        422,
      );
    }
    for (const id of boardImageIds(scene)) {
      if (!this.images.has(id))
        return json(
          {
            error: `Image ${id} has not been uploaded to this artboard.`,
            revision: snapshot.revision,
          },
          422,
        );
    }
    const revision = snapshot.revision + 1;
    const staged = createMergeableStore().setMergeableContent(
      this.live.getMergeableContent(),
    );
    writeBoardStore(staged, scene, revision);
    const content = staged.getMergeableContent();
    try {
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.kv.put("content", content);
        this.ctx.storage.kv.put(key, { digest, revision } satisfies Receipt);
      });
    } catch (error) {
      // SQLite enforces its byte limit on the structured-cloned value, including stamps.
      if (
        error instanceof Error &&
        /SQLITE_TOOBIG|SQLITE_FULL/.test(error.message)
      ) {
        return json(
          {
            error:
              "Artboard storage limit reached. Reduce the edit size or create another artboard.",
            revision: snapshot.revision,
          },
          413,
        );
      }
      throw error;
    }
    this.live.applyMergeableChanges(content);
    const creator = this.ctx.storage.kv.get<string>("creatorId");
    if (
      creator &&
      (scene.title !== snapshot.scene.title ||
        scene.description !== snapshot.scene.description)
    ) {
      this.ctx.waitUntil(
        account(this.ctx, creator).record(id, {
          revision,
          title: scene.title,
          description: scene.description,
        }),
      );
    }
    return json({
      revision,
      ...(!minimal && { scene: encodeBoardScene(scene) }),
      appliedRevision: revision,
    });
  }
}

type CopySource = { scene: Scene; boardKey?: string };

function boardNamespace(ctx: Pick<ExecutionContext, "exports">) {
  return (ctx.exports as { Artboard: DurableObjectNamespace<Artboard> })
    .Artboard;
}

async function createBoard(
  ctx: Pick<ExecutionContext, "exports">,
  request: Request,
  source?: CopySource,
  reservation?: Reservation,
) {
  const creator = reservation
    ? { id: reservation.owner }
    : await currentIdentity(ctx, request);
  const id = reservation?.boardId ?? crypto.randomUUID(),
    token = reservation?.editKey ?? newKey();
  await boardNamespace(ctx).getByName(id).initialize(token, creator, source);
  await boardLink(ctx, token).bind(id, "edit");
  // An index outage must not orphan an initialized board. Owner visits and
  // verified local imports repair a missed registration.
  if (creator) {
    const recorded = account(ctx, creator.id).record(id, { revision: 0 });
    if (reservation) await recorded;
    else await recorded.catch(() => undefined);
  }
  const url = `${mount(new URL(request.url))}/b/${token}`;
  return json({ url, boardId: id }, 201, { Location: url });
}

async function agentRequest(ctx: ExecutionContext, request: Request, url: URL) {
  if (appPath(url) === "/api/agent") {
    if (request.method !== "POST")
      return json({ error: "POST required." }, 405);
    const owner = await currentIdentity(ctx, request);
    if (!owner) return json({ error: "Session required." }, 401);
    if (
      request.headers.get("Origin") !== url.origin ||
      request.headers.get("X-GPUI-Account") !== owner.id
    )
      return json({ error: "Invalid session or origin." }, 403);
    const key = newKey();
    await boardLink(ctx, key).reserve(owner.id);
    return json({ url: agentPath("new", key) }, 201);
  }
  const params = url.searchParams;
  if (!params.size && request.method === "GET") return agentGuide(url);
  const [mode, key] = [...params][0] ?? [];
  if (
    params.size !== 1 ||
    !validKey.test(key) ||
    !["new", "edit", "view"].includes(mode)
  )
    return json({ error: "Invalid agent link." }, 400);
  const link = boardLink(ctx, key);
  if (mode === "new") {
    const grant = await link.reservation();
    if (!grant)
      return json(
        { error: "Invalid or expired prompt. Copy a new one from GPUI." },
        410,
      );
    if (request.method === "POST") {
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin)
        return json({ error: "Invalid origin." }, 403);
      return createBoard(ctx, request, undefined, grant);
    }
    if (request.method === "GET") return agentGuide(url, mode, key);
  } else if (request.method === "GET") {
    const target = await link.resolve();
    if (!target || target.access !== mode)
      return json({ error: "Invalid agent link." }, 404);
    return agentGuide(url, target.access, key);
  }
  return json({ error: "Method not allowed." }, 405);
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const legacy = legacyRequest(request, url, env.ASSETS);
    if (legacy) return legacy;
    if (url.pathname === mount(url)) {
      url.pathname += "/";
      return Response.redirect(url, 308);
    }
    if (!url.pathname.startsWith(mount(url) + "/"))
      return new Response("Not found.", { status: 404 });
    const pathname = appPath(url);
    if (pathname === "/agent" || pathname === "/api/agent")
      return agentRequest(ctx, request, url);
    if (pathname === basePath + "/api/session")
      return openSession(ctx, request, async ({ id, username }) => {
        const profile = await gallery(ctx)
          .profileFor(id, username)
          .catch(() => undefined);
        return {
          id,
          username: profile?.username ?? username,
          profileId: profile?.id,
        };
      });
    const boards = boardNamespace(ctx);
    if (pathname === "/api/library" || pathname.startsWith("/api/library/"))
      return libraryRequest(ctx, request, boards, gallery(ctx));
    if (pathname === boardsUrl && request.method === "POST")
      return createBoard(ctx, request);
    if (pathname === boardsUrl + "/schema" && request.method === "GET")
      return json(batchSchema);
    if (
      pathname.startsWith("/api/identity/") ||
      pathname === galleryApi ||
      pathname === publicTagApi ||
      pathname === reviewApi ||
      pathname.startsWith(reviewApi + "/")
    )
      return gallery(ctx).fetch(request);
    if (pathname.startsWith(galleryPath)) {
      const community = communityRoute.exec(pathname);
      if (!community) return json({ error: "Artboard not found." }, 404);
      const [, id, action] = community;
      if (action && action !== "duplicate") return gallery(ctx).fetch(request);
      const snapshot = await gallery(ctx).published(id);
      if (!snapshot) return json({ error: "Artboard not found." }, 404);
      const method = action === "duplicate" ? "POST" : "GET";
      if (request.method !== method)
        return json({ error: "Method not allowed." }, 405, { Allow: method });
      const scene = snapshot.scene as Scene;
      if (action === "duplicate")
        return createBoard(ctx, request, {
          scene,
          boardKey: snapshot.boardKey,
        });
      if (wantsHtml(request, url)) {
        const canonical = url.origin + url.pathname;
        const { title, description } = snapshot.item;
        return boardHtml(
          env,
          url,
          socialTags({
            canonical,
            title: title + " by " + snapshot.item.creator.username,
            description:
              description || "Explore this artwork and remix it in GPUI.",
            image:
              canonical +
              (snapshot.socialVersion
                ? "/social.jpg?v=" + snapshot.socialVersion
                : "/preview"),
            fullSize: !!snapshot.socialVersion,
          }),
        );
      }
      return json(
        {
          schemaVersion: BOARD_SCHEMA_VERSION,
          access: "view",
          revision: 0,
          duplicateUrl: url.pathname + "/duplicate",
          community: snapshot.item,
          assetsUrl: url.pathname + "/assets",
          scene: encodeBoardScene(scene),
        },
        200,
        { Vary: "Accept" },
      );
    }
    const board = boardRoute.exec(pathname);
    if (board && !board[1]) {
      const link = await boardLink(ctx, board[2]).resolve();
      if (!link) return json({ error: "Artboard not found." }, 404);
      // Keep the original room identity for sync, previews and owner records.
      url.pathname = url.pathname.replace("/b/", "/b/" + link.boardId + "/");
      return boards.getByName(link.boardId).fetch(new Request(url, request));
    }
    const match = board ?? previewRoute.exec(pathname);
    if (match) return boards.getByName(match[1]).fetch(request);
    if (
      pathname.startsWith(`${basePath}/api/`) ||
      pathname.startsWith(`${basePath}/b/`)
    )
      return json({ error: "Not found." }, 404);
    return env.ASSETS.fetch(request);
  },
};
