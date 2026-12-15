import { DurableObject } from "cloudflare:workers";
import {
  galleryApi,
  galleryId,
  galleryPath,
  reviewApi,
  type Submission,
  type SubmissionStatus,
  type CommunityItem,
} from "../src/board/community.ts";
import { boardImageIds } from "../src/board/image-assets.ts";
import { encodeBoardScene } from "../src/board/scene.ts";
import type { BoardSnapshot } from "../src/board/store.ts";
import type { Scene } from "../src/scene.ts";
import {
  copyImages,
  discardImages,
  ImageStorageError,
  readPublication,
  type PreviewImage,
  serveImage,
} from "./image-storage.ts";
import { json } from "./json.ts";
import { appPath, mount } from "./paths.ts";

type GalleryEnv = { BOARD_IMAGES: R2Bucket; GALLERY_MODERATOR_TOKEN?: string };
export const communityRoute = new RegExp(
  `^${galleryPath}(${galleryId})(?:/(duplicate|preview|social[.]jpg|assets/([0-9a-f]{64})))?$`,
);
const reviewRoute = new RegExp(
  `^${reviewApi}/(${galleryId})(?:/(publish|reject|assets/([0-9a-f]{64})))?$`,
);
const missing = () => json({ error: "Artboard not found." }, 404);
const imageKey = (id: string) => "gallery/" + id;

function authenticated(request: Request, secret?: string) {
  if (!secret) return false;
  const encoder = new TextEncoder();
  const expected = encoder.encode("Bearer " + secret);
  const supplied = encoder.encode(request.headers.get("Authorization") ?? "");
  return (
    expected.length === supplied.length &&
    (
      crypto.subtle as SubtleCrypto & {
        timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
      }
    ).timingSafeEqual(expected, supplied)
  );
}

/** One index serializes moderation. Only internal RPC accepts scenes from an authenticated editor. */
export class Gallery extends DurableObject<GalleryEnv> {
  private readonly sql = this.ctx.storage.sql;
  private readonly kv = this.ctx.storage.kv;

  constructor(ctx: DurableObjectState, env: GalleryEnv) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS submissions (
      id TEXT PRIMARY KEY, source TEXT NOT NULL, revision INTEGER NOT NULL,
      title TEXT NOT NULL, author TEXT NOT NULL, description TEXT NOT NULL,
      state TEXT NOT NULL, published INTEGER, UNIQUE(source, revision)
    )`);
    this.sql.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON submissions(source) WHERE state='pending'",
    );
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS by_publication ON submissions(state, published)",
    );
  }

  latest(source: string): SubmissionStatus["submission"] {
    return (
      this.sql
        .exec<NonNullable<SubmissionStatus["submission"]>>(
          "SELECT id, revision, title, author, description, state FROM submissions WHERE source=? ORDER BY revision DESC LIMIT 1",
          source,
        )
        .toArray()[0] ?? null
    );
  }

  async submit(
    source: string,
    { scene, revision }: BoardSnapshot,
    fields: Submission,
  ) {
    const conflict = () => {
      const last = this.latest(source);
      return last && (last.state === "pending" || last.revision >= revision);
    };
    if (conflict()) return false;
    const id = crypto.randomUUID();
    const ids = boardImageIds(scene);
    let committed = false;
    try {
      await copyImages(this.env.BOARD_IMAGES, source, imageKey(id), ids);
      // Another request could have completed while R2 was copying.
      if (conflict()) return false;
      this.ctx.storage.transactionSync(() => {
        this.kv.put("scene:" + id, scene);
        this.sql.exec(
          "INSERT INTO submissions(id, source, revision, title, author, description, state) VALUES(?,?,?,?,?,?,'pending')",
          id,
          source,
          revision,
          fields.title,
          fields.author,
          fields.description,
        );
      });
      committed = true;
      return true;
    } finally {
      if (!committed)
        await discardImages(this.env.BOARD_IMAGES, imageKey(id), ids);
    }
  }

  private entry(id: string, state: "pending" | "published") {
    return this.sql
      .exec<CommunityItem>(
        "SELECT id, title, author, description FROM submissions WHERE id=? AND state=?",
        id,
        state,
      )
      .toArray()[0];
  }

  published(id: string) {
    const item = this.entry(id, "published");
    if (!item) return;
    return {
      item,
      scene: this.kv.get<Scene>("scene:" + id)!,
      boardKey: imageKey(id),
      hasSocial: this.kv.get("hasSocial:" + id) === true,
    };
  }

  private page(review: boolean, url: URL) {
    const limit = review ? 20 : 12;
    const before = Number(
      url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER,
    );
    if (!Number.isSafeInteger(before) || before < 1)
      return json({ error: "Invalid page." }, 400);
    const order = review ? "rowid" : "published";
    const rows = this.sql
      .exec<CommunityItem & { cursor: number }>(
        `SELECT id, title, author, description, ${order} AS cursor FROM submissions WHERE state=? AND ${order} < ? ORDER BY ${order} DESC LIMIT ?`,
        review ? "pending" : "published",
        before,
        limit + 1,
      )
      .toArray();
    const next = rows.length > limit ? rows[limit - 1].cursor : null;
    const items = rows
      .slice(0, limit)
      .map(({ id, title, author, description }) => ({
        id,
        title,
        author,
        description,
      }));
    return json({ items, next });
  }

  private async decide(id: string, publish: boolean, request: Request) {
    const preview = publish ? await readPublication(request) : undefined;
    // Recheck after reading the body so only one moderator wins.
    if (!this.entry(id, "pending")) return missing();
    const scene = this.kv.get<Scene>("scene:" + id)!;
    if (preview) {
      this.ctx.storage.transactionSync(() => {
        this.kv.put("preview:" + id, preview.thumbnail);
        if (preview.social) {
          this.kv.put("social:" + id, preview.social);
          this.kv.put("hasSocial:" + id, true);
        }
        this.sql.exec(
          "UPDATE submissions SET state='published', published=(SELECT coalesce(max(published),0)+1 FROM submissions) WHERE id=?",
          id,
        );
      });
      return json({
        state: "published",
        url: mount(new URL(request.url)) + "/gallery/" + id,
      });
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE submissions SET state='rejected' WHERE id=?", id);
      this.kv.delete("scene:" + id);
    });
    await discardImages(
      this.env.BOARD_IMAGES,
      imageKey(id),
      boardImageIds(scene),
    );
    return json({ state: "rejected" });
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = appPath(url);
    const review = path === reviewApi || path.startsWith(reviewApi + "/");
    if (review && !authenticated(request, this.env.GALLERY_MODERATOR_TOKEN))
      return json({ error: "Moderator key required." }, 401);
    const match = (review ? reviewRoute : communityRoute).exec(path);
    const action = match?.[2];
    const decision = review && (action === "publish" || action === "reject");
    const method = decision ? "POST" : "GET";
    if (
      request.method !== method &&
      !(
        request.method === "HEAD" &&
        (action === "preview" || action === "social.jpg")
      )
    )
      return json({ error: "Method not allowed." }, 405, { Allow: method });
    if (path === galleryApi || path === reviewApi)
      return this.page(review, url);
    if (!match) return missing();
    const id = match[1];
    const item = this.entry(id, review ? "pending" : "published");
    if (!item) return missing();
    try {
      if (decision) return await this.decide(id, action === "publish", request);
      if (action === "preview" || action === "social.jpg") {
        const key = action === "preview" ? "preview:" : "social:";
        const preview = this.kv.get<PreviewImage>(key + id);
        if (!preview) return missing();
        return new Response(request.method === "HEAD" ? null : preview.bytes, {
          headers: {
            "Content-Type": preview.type,
            "Content-Length": String(preview.bytes.byteLength),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=86400",
          },
        });
      }
      const scene = this.kv.get<Scene>("scene:" + id)!;
      if (match[3] && boardImageIds(scene).has(match[3])) {
        const response = await serveImage(
          this.env.BOARD_IMAGES,
          imageKey(id),
          match[3],
        );
        if (review) response.headers.set("Cache-Control", "no-store");
        return response;
      }
      if (review && !action)
        return json({ item, scene: encodeBoardScene(scene) });
      return missing();
    } catch (error) {
      if (error instanceof ImageStorageError)
        return json({ error: error.message }, error.status);
      throw error;
    }
  }
}

export function gallery(ctx: Pick<ExecutionContext, "exports">) {
  return (
    ctx.exports as { Gallery: DurableObjectNamespace<Gallery> }
  ).Gallery.getByName("community");
}
