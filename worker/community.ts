import { DurableObject } from "cloudflare:workers";
import {
  galleryApi,
  galleryId,
  galleryPath,
  reviewApi,
  publicTag,
  publicTagApi,
  isCreatorTag,
  systemProfile,
  type Profile,
  type TagInfo,
  type Submission,
  type SubmissionStatus,
  type CommunityItem,
  type PreviewSize,
} from "../src/board/community.ts";
import {
  boardImageIds,
  SOCIAL_IMAGE_VERSION,
} from "../src/board/image-assets.ts";
import { artworkOnly, encodeBoardScene } from "../src/board/scene.ts";
import type { BoardSnapshot } from "../src/board/store.ts";
import type { Scene } from "../src/scene.ts";
import {
  copyImages,
  discardImages,
  ImageStorageError,
  readPublication,
  readGalleryImage,
  readSocialImage,
  type PreviewImage,
  serveImage,
} from "./image-storage.ts";
import { json } from "./json.ts";
import { appPath, mount } from "./paths.ts";
import { currentIdentity, generateUsername } from "./session.ts";
import { identityRequest, initializePasskeys } from "./passkeys.ts";

type GalleryEnv = { BOARD_IMAGES: R2Bucket; GALLERY_MODERATOR_TOKEN?: string };
export const communityRoute = new RegExp(
  `^${galleryPath}(${galleryId})(?:/(duplicate|metadata|preview|social[.]jpg|assets/([0-9a-f]{64})))?$`,
);
const reviewRoute = new RegExp(
  `^${reviewApi}/(${galleryId})(?:/(publish|reject|preview|social[.]jpg|assets/([0-9a-f]{64})))?$`,
);
const missing = () => json({ error: "Artboard not found." }, 404);
const imageKey = (id: string) => "gallery/" + id;
const ownerKey = "owner:" + publicTag;
type ItemRow = Omit<CommunityItem, "creator"> & {
  profile_id: string;
  username: string;
};
const itemColumns = "s.id, s.title, s.description, s.profile_id, p.username";
const itemTables = "submissions s JOIN profiles p ON p.id=s.profile_id";
function attributed<T extends ItemRow>({ profile_id, username, ...item }: T) {
  return { ...item, creator: { id: profile_id, username } };
}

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
    this.sql.exec(`CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY, account TEXT UNIQUE, username TEXT UNIQUE NOT NULL
    )`);
    this.sql.exec(
      "INSERT OR IGNORE INTO profiles(id,username) VALUES(?,?)",
      systemProfile.id,
      systemProfile.username,
    );
    this.sql.exec(`CREATE TABLE IF NOT EXISTS submissions (
      id TEXT PRIMARY KEY, source TEXT NOT NULL, revision INTEGER NOT NULL,
      title TEXT NOT NULL, author TEXT NOT NULL, description TEXT NOT NULL,
      profile_id TEXT NOT NULL DEFAULT 'gpui',
      tag TEXT NOT NULL DEFAULT 'public',
      state TEXT NOT NULL, published INTEGER, UNIQUE(source, revision)
    )`);
    initializePasskeys(this.sql);
    // Preserve identifiers, R2 references, queue order and existing gallery URLs.
    const columns = this.sql
      .exec("PRAGMA table_info(submissions)")
      .toArray()
      .map((column) => column.name);
    if (!columns.includes("profile_id"))
      this.sql.exec(
        "ALTER TABLE submissions ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'gpui'",
      );
    if (!columns.includes("tag"))
      this.sql.exec(
        "ALTER TABLE submissions ADD COLUMN tag TEXT NOT NULL DEFAULT 'public'",
      );
    this.sql.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON submissions(source) WHERE state='pending'",
    );
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS by_publication ON submissions(state, published)",
    );
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS by_creator ON submissions(profile_id, state, published)",
    );
  }

  // The session's account ID stays private. Only the independent profile ID
  // is used for attribution, and names always come from this table.
  profileFor(account: string, suggested?: string): Profile {
    const existing = this.sql
      .exec<Profile>(
        "SELECT id,username FROM profiles WHERE account=?",
        account,
      )
      .toArray()[0];
    if (existing) return existing;
    const id = crypto.randomUUID();
    const base = suggested ?? generateUsername();
    let username = base;
    while (
      this.sql
        .exec("SELECT 1 FROM profiles WHERE username=?", username)
        .toArray().length
    )
      username = base + "-" + crypto.randomUUID().slice(0, 6);
    this.sql.exec(
      "INSERT INTO profiles(id,account,username) VALUES(?,?,?)",
      id,
      account,
      username,
    );
    return { id, username };
  }

  latest(source: string): SubmissionStatus["submission"] {
    const row = this.sql
      .exec<
        ItemRow & {
          state: "published" | "pending" | "rejected";
          revision: number;
        }
      >(
        `SELECT ${itemColumns}, s.revision, s.state FROM ${itemTables} WHERE s.source=? AND s.tag=? ORDER BY s.revision DESC LIMIT 1`,
        source,
        publicTag,
      )
      .toArray()[0];
    return row ? attributed(row) : null;
  }

  async submit(
    source: string,
    { scene, revision }: BoardSnapshot,
    fields: Submission,
    account: string,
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
        this.kv.put("scene:" + id, artworkOnly(scene));
        this.sql.exec(
          "INSERT INTO submissions(id, source, revision, title, author, profile_id, description, tag, state) VALUES(?,?,?,?,'',?,?,?,'pending')",
          id,
          source,
          revision,
          fields.title,
          this.profileFor(account).id,
          fields.description,
          publicTag,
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
    const row = this.sql
      .exec<ItemRow>(
        `SELECT ${itemColumns} FROM ${itemTables} WHERE s.id=? AND s.state=? AND s.tag=?`,
        id,
        state,
        publicTag,
      )
      .toArray()[0];
    return row && attributed(row);
  }

  private previewSize(id: string) {
    return this.kv.get<PreviewSize>("previewSize:" + id);
  }

  private storePreview(id: string, image: PreviewImage, size?: PreviewSize) {
    this.kv.put("preview:" + id, image);
    if (size) this.kv.put("previewSize:" + id, size);
  }

  private socialVersion(id: string) {
    return (
      this.kv.get<number>("socialVersion:" + id) ??
      (this.kv.get("hasSocial:" + id) ? 1 : 0)
    );
  }

  private storeSocial(id: string, image: PreviewImage) {
    this.kv.put("social:" + id, image);
    this.kv.put("socialVersion:" + id, SOCIAL_IMAGE_VERSION);
  }

  publishedIds(ids: string[]) {
    return this.sql
      .exec<{ id: string }>(
        `SELECT id FROM submissions WHERE state='published' AND id IN (${ids.map(() => "?").join(",")})`,
        ...ids,
      )
      .toArray()
      .map((row) => row.id);
  }

  // Used only to enrich the creator's private library. Source keys never
  // appear in public gallery metadata. Later publications replace earlier ones.
  publicationsFor(account: string) {
    const rows = this.sql.exec<{ source: string; id: string }>(
      `SELECT s.source, s.id FROM ${itemTables}
       WHERE p.account=? AND s.state='published' AND s.tag=? ORDER BY s.published`,
      account,
      publicTag,
    );
    const latest: Record<string, string> = {};
    for (const { source, id } of rows) latest[source] = id;
    return latest;
  }

  published(id: string) {
    const item = this.entry(id, "published");
    if (!item) return;
    return {
      item,
      scene: this.kv.get<Scene>("scene:" + id)!,
      boardKey: imageKey(id),
      socialVersion: this.socialVersion(id),
    };
  }

  private pendingCount() {
    return this.sql
      .exec<{ total: number }>(
        "SELECT count(*) AS total FROM submissions WHERE tag=? AND state='pending'",
        publicTag,
      )
      .one().total;
  }

  private page(review: boolean, url: URL) {
    const refresh = review && url.searchParams.has("previews");
    const galleryRefresh =
      refresh && url.searchParams.get("previews") === "gallery";
    const pending = review && !refresh;
    const limit = review ? 20 : 12;
    const before = Number(
      url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER,
    );
    if (!Number.isSafeInteger(before) || before < 1)
      return json({ error: "Invalid page." }, 400);
    const order = pending ? "s.rowid" : "s.published";
    const namesOnly = !review && url.searchParams.has("profiles");
    const tags = url.searchParams
      .getAll(namesOnly ? "profiles" : "tags")
      .flatMap((value) => value.split(","))
      .map((tag) => tag.toLowerCase());
    const keys = [...new Set(tags.filter((tag) => tag !== publicTag))];
    if (keys.length > 32 || !keys.every(isCreatorTag))
      return json({ error: "Invalid creator tag." }, 400);
    const params = keys.map(() => "?").join(",");
    const creators = keys.length
      ? this.sql
          .exec<Profile>(
            `SELECT id,username FROM profiles WHERE id IN (${params}) OR username IN (${params})`,
            ...keys,
            ...keys,
          )
          .toArray()
      : undefined;
    if (namesOnly) return json(creators ?? []);
    const ids = tags.includes(publicTag)
      ? undefined
      : creators?.map((p) => p.id);
    if (ids && !ids.length) return json({ items: [], next: null, creators });
    const filter = ids
      ? `AND s.profile_id IN (${ids.map(() => "?").join(",")})`
      : "";
    const rows = this.sql
      .exec<ItemRow & { cursor: number }>(
        `SELECT ${itemColumns}, ${order} AS cursor FROM ${itemTables} WHERE s.state=? AND s.tag=? ${filter} AND ${order} < ? ORDER BY ${order} DESC LIMIT ?`,
        pending ? "pending" : "published",
        publicTag,
        ...(ids ?? []),
        before,
        limit + 1,
      )
      .toArray();
    const next = rows.length > limit ? rows[limit - 1].cursor : null;
    const items = rows
      .slice(0, limit)
      .filter(
        ({ id }) =>
          !refresh ||
          (galleryRefresh
            ? !this.previewSize(id)
            : this.socialVersion(id) < SOCIAL_IMAGE_VERSION),
      )
      .map(({ id, title, profile_id, username, description }) => ({
        ...attributed({ id, title, profile_id, username, description }),
        preview: review ? undefined : this.previewSize(id),
      }));
    return json({
      items,
      next,
      creators,
      pending: pending ? this.pendingCount() : undefined,
    });
  }

  private async decide(
    id: string,
    publish: boolean,
    request: Request,
    reviewerId?: string,
  ) {
    const preview = publish ? await readPublication(request) : undefined;
    // Ownership and queue state can change while the preview uploads.
    if (reviewerId && reviewerId !== this.kv.get(ownerKey))
      return json({ error: "Tag owner required." }, 403);
    if (!this.entry(id, "pending")) return missing();
    const scene = this.kv.get<Scene>("scene:" + id)!;
    if (preview) {
      this.ctx.storage.transactionSync(() => {
        this.storePreview(id, preview.thumbnail, preview.size);
        if (preview.social) this.storeSocial(id, preview.social);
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

  private async tagInfo(request: Request, admin: boolean) {
    const method = request.method;
    if (!["GET", "PUT", "DELETE"].includes(method))
      return json({ error: "Method not allowed." }, 405, {
        Allow: "GET, PUT, DELETE",
      });
    if (method !== "GET" && !admin)
      return json({ error: "Moderator key required." }, 401);
    const identity =
      method === "PUT" || (method === "GET" && this.kv.get(ownerKey))
        ? await currentIdentity(this.ctx, request)
        : undefined;
    if (method === "PUT") {
      if (!identity)
        return json({ error: "A browser session is required." }, 409);
      this.kv.put(ownerKey, identity.id);
    } else if (method === "DELETE") this.kv.delete(ownerKey);
    const owner = this.kv.get<string>(ownerKey);
    const owned =
      !!owner && owner === identity?.id && !!this.env.GALLERY_MODERATOR_TOKEN;
    return json({
      name: publicTag,
      claimed: !!owner,
      owned,
      pending: owned ? this.pendingCount() : undefined,
    } satisfies TagInfo);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = appPath(url);
    if (path.startsWith("/api/identity/"))
      return identityRequest(request, this.ctx, this.sql, (id, username) =>
        this.profileFor(id, username),
      );
    const review = path === reviewApi || path.startsWith(reviewApi + "/");
    const admin =
      (review || path === publicTagApi) &&
      authenticated(request, this.env.GALLERY_MODERATOR_TOKEN);
    if (path === publicTagApi) return this.tagInfo(request, admin);
    if (
      (review || path === galleryApi) &&
      (url.searchParams.get("tag") ?? publicTag) !== publicTag
    )
      return json({ error: "Unknown tag." }, 404);
    const match = (review ? reviewRoute : communityRoute).exec(path);
    const action = match?.[2];
    const decision = review && (action === "publish" || action === "reject");
    const refresh = review && (action === "social.jpg" || action === "preview");
    let reviewerId: string | undefined;
    if (review && !admin) {
      // Cookie authority is scoped to reviewing this tag. An explicit header
      // keeps ordinary cross-site form posts from performing a decision.
      const origin = request.headers.get("Origin");
      if (
        !this.env.GALLERY_MODERATOR_TOKEN ||
        refresh ||
        url.searchParams.has("previews") ||
        request.headers.get("X-GPUI-Tag") !== publicTag ||
        (origin && origin !== url.origin)
      )
        return json({ error: "Moderator key required." }, 401);
      reviewerId = (await currentIdentity(this.ctx, request))?.id;
      if (!reviewerId || reviewerId !== this.kv.get(ownerKey))
        return json({ error: "Tag owner required." }, 403);
    }
    const method = decision || refresh ? "POST" : "GET";
    if (
      request.method !== method &&
      !(
        !review &&
        request.method === "HEAD" &&
        (action === "preview" || action === "social.jpg")
      )
    )
      return json({ error: "Method not allowed." }, 405, { Allow: method });
    if (path === galleryApi || path === reviewApi)
      return this.page(review, url);
    if (!match) return missing();
    const id = match[1];
    const item = this.entry(id, review && !refresh ? "pending" : "published");
    if (!item) return missing();
    if (action === "metadata")
      return json({ ...item, preview: this.previewSize(id) });
    try {
      if (refresh && action === "preview") {
        const { thumbnail, size } = await readGalleryImage(request);
        if (this.previewSize(id)) return json({ updated: false });
        this.ctx.storage.transactionSync(() =>
          this.storePreview(id, thumbnail, size),
        );
        return json({ updated: true });
      }
      if (refresh) {
        const image = await readSocialImage(request);
        if (this.socialVersion(id) >= SOCIAL_IMAGE_VERSION)
          return json({ updated: false });
        this.ctx.storage.transactionSync(() => this.storeSocial(id, image));
        return json({ updated: true });
      }
      if (decision)
        return await this.decide(id, action === "publish", request, reviewerId);
      if (action === "preview" || action === "social.jpg") {
        const key = action === "preview" ? "preview:" : "social:";
        const preview = this.kv.get<PreviewImage>(key + id);
        if (!preview) return missing();
        return new Response(request.method === "HEAD" ? null : preview.bytes, {
          headers: {
            "Content-Type": preview.type,
            "Content-Length": String(preview.bytes.byteLength),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control":
              action === "preview" && !this.previewSize(id)
                ? "public, max-age=60"
                : "public, max-age=86400",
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
