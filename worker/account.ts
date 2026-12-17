import { DurableObject } from "cloudflare:workers";
import { galleryId } from "../src/board/community.ts";
import type { Creation, Library } from "../src/board/community.ts";
import type { Artboard } from "./index.ts";
import type { Gallery } from "./community.ts";
import { boardLink } from "./board-link.ts";
import {
  ImageStorageError,
  readThumbnail,
  type PreviewImage,
} from "./image-storage.ts";
import { json, readJson } from "./json.ts";
import { currentIdentity } from "./session.ts";

type Metadata = Pick<Creation, "title" | "description" | "revision">;
const boardId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const publicId = new RegExp("^" + galleryId + "$");
const missing = () => json({ error: "Artboard not found." }, 404);

// The Worker selects this object from the authenticated session. No edit
// capabilities live here. Only the original Artboard can issue its edit URL.
export class Account extends DurableObject<unknown> {
  private readonly sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS creations (
      id TEXT PRIMARY KEY, title TEXT, description TEXT, revision INTEGER NOT NULL,
      modified INTEGER NOT NULL, liked INTEGER, hidden INTEGER DEFAULT 0,
      thumbnail INTEGER, width INTEGER, height INTEGER
    )`);
    // Explicit unlikes win over late imports from a different browser.
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS likes (id TEXT PRIMARY KEY, liked INTEGER NOT NULL)",
    );
  }

  record(id: string, data: Metadata, reopen = false) {
    this.sql.exec(
      `INSERT INTO creations(id,title,description,revision,modified)
      VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      title=excluded.title, description=excluded.description,
      revision=excluded.revision, modified=excluded.modified
      WHERE excluded.revision>creations.revision`,
      id,
      data.title ?? null,
      data.description ?? null,
      data.revision,
      Date.now(),
    );
    if (reopen)
      this.sql.exec(
        "UPDATE creations SET hidden=0 WHERE id=? AND hidden=1",
        id,
      );
  }

  count() {
    return this.sql
      .exec<{ total: number }>(
        "SELECT count(*) AS total FROM creations WHERE hidden=0",
      )
      .one().total;
  }

  list(): Library {
    const boards = this.sql
      .exec<{
        id: string;
        title: string | null;
        description: string | null;
        revision: number;
        modified: number;
        liked: number | null;
        thumbnail: number | null;
        width: number | null;
        height: number | null;
      }>(
        "SELECT id,title,description,revision,modified,liked,thumbnail,width,height FROM creations WHERE hidden=0 ORDER BY modified DESC,rowid DESC",
      )
      .toArray();
    return {
      boards: boards.map(
        ({
          id,
          title,
          description,
          revision,
          modified,
          liked,
          thumbnail,
          width,
          height,
        }) => ({
          id,
          title: title ?? undefined,
          description: description ?? undefined,
          revision,
          modified,
          liked: !!liked,
          thumbnail: thumbnail ?? undefined,
          preview: width && height ? { width, height } : undefined,
        }),
      ),
      likes: this.sql
        .exec<{ id: string }>("SELECT id FROM likes WHERE liked=1")
        .toArray()
        .map((row) => row.id),
    };
  }

  importLikes(items: string[], boards: string[]) {
    this.ctx.storage.transactionSync(() => {
      for (const id of items)
        this.sql.exec("INSERT OR IGNORE INTO likes VALUES(?,1)", id);
      for (const id of boards)
        this.sql.exec(
          "UPDATE creations SET liked=1 WHERE id=? AND liked IS NULL AND hidden=0",
          id,
        );
    });
  }

  like(source: "gallery" | "board", id: string, liked: boolean) {
    if (source === "board")
      return !!this.sql.exec(
        "UPDATE creations SET liked=? WHERE id=? AND hidden=0",
        +liked,
        id,
      ).rowsWritten;
    this.sql.exec(
      "INSERT INTO likes VALUES(?,?) ON CONFLICT(id) DO UPDATE SET liked=excluded.liked",
      id,
      +liked,
    );
    return true;
  }

  forget(id: string) {
    this.sql.exec(
      "UPDATE creations SET hidden=1, liked=0, thumbnail=NULL, width=NULL, height=NULL WHERE id=?",
      id,
    );
    this.ctx.storage.kv.delete("preview:" + id);
  }

  saveThumbnail(
    id: string,
    revision: number,
    width: number,
    height: number,
    image: PreviewImage,
  ) {
    const updated = this.sql.exec(
      `UPDATE creations SET thumbnail=?,width=?,height=? WHERE id=? AND hidden=0
      AND (thumbnail IS NULL OR thumbnail<=?) AND revision<=?`,
      revision,
      width,
      height,
      id,
      revision,
      revision,
    );
    if (!updated.rowsWritten) return false;
    this.ctx.storage.kv.put("preview:" + id, image);
    return true;
  }

  thumbnail(id: string) {
    return this.ctx.storage.kv.get<PreviewImage>("preview:" + id);
  }
}

type Context = Pick<ExecutionContext, "exports">;
export function account(ctx: Context, id: string) {
  return (
    ctx.exports as { Account: DurableObjectNamespace<Account> }
  ).Account.getByName(id);
}

export async function libraryRequest(
  ctx: Context,
  request: Request,
  boards: DurableObjectNamespace<Artboard>,
  gallery: DurableObjectStub<Gallery>,
) {
  const url = new URL(request.url);
  const path = url.pathname.slice("/api/library".length);
  const resource = /^\/([^/]+)\/(open|preview)$/.exec(path);
  const id = resource?.[1];
  if (id && !boardId.test(id)) return missing();
  const user = await currentIdentity(ctx, request);
  if (!user) return json({ error: "Session required." }, 401);
  const store = account(ctx, user.id);
  if (request.method === "GET" && id) {
    const site = request.headers.get("Sec-Fetch-Site");
    if (site && site !== "same-origin" && site !== "none") return missing();
    const headers = {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    };
    if (resource[2] === "open") {
      const token = await boards.getByName(id).ownerToken(user.id);
      if (!token) return missing();
      await boardLink(ctx, token).bind(id, "edit");
      return new Response(null, {
        status: 303,
        headers: { ...headers, Location: "/b/" + token },
      });
    }
    const image = await store.thumbnail(id);
    return image
      ? new Response(image.bytes, {
          headers: { ...headers, "Content-Type": image.type },
        })
      : missing();
  }
  // Bind queued writes to their author, including across sign-outs in other tabs.
  if (
    request.headers.get("X-GPUI-Account") !== user.id ||
    request.headers.get("Origin") !== url.origin
  )
    return json({ error: "Invalid session or origin." }, 403);
  if (request.method !== "POST") return json({ error: "POST required." }, 405);
  if (path === "") {
    const library = await store.list();
    if (library.boards.length) {
      // Match the same Durable Object ID used by Artboard.submission, even
      // for publications that predate the account library.
      const published = await gallery
        .publicationsFor(user.id)
        .catch(() => undefined);
      if (published && Object.keys(published).length)
        for (const board of library.boards)
          board.publishedId = published[boards.idFromName(board.id).toString()];
    }
    return json(library);
  }
  if (id && resource[2] === "preview") {
    const revision = Number(url.searchParams.get("revision"));
    const width = Number(url.searchParams.get("width")),
      height = Number(url.searchParams.get("height"));
    if (
      !url.searchParams.has("revision") ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      ![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= 448)
    )
      return missing();
    const data = await boards.getByName(id).ownedMetadata(user.id);
    if (!data) return missing();
    if (data.revision !== revision) return json({ updated: false });
    try {
      const image = await readThumbnail(request);
      return json({
        updated: await store.saveThumbnail(id, revision, width, height, image),
      });
    } catch (error) {
      if (error instanceof ImageStorageError)
        return json({ error: error.message }, error.status);
      throw error;
    }
  }
  const body = await readJson(request, 16384).catch(() => null);
  if (!body || typeof body !== "object") return missing();
  if (path === "/import" && "boards" in body && "likes" in body) {
    const { boards: refs, likes } = body;
    if (
      !Array.isArray(refs) ||
      !Array.isArray(likes) ||
      refs.length > 24 ||
      likes.length > 100 ||
      !refs.every(
        (r) =>
          typeof r?.id === "string" &&
          boardId.test(r.id) &&
          typeof r.liked === "boolean",
      ) ||
      !likes.every((k) => typeof k === "string" && publicId.test(k))
    )
      return missing();
    const published = likes.length ? await gallery.publishedIds(likes) : [];
    // A local link or claimed creator ID is never proof of authorship.
    const owned: string[] = [];
    for (const ref of refs) {
      const data = await boards.getByName(ref.id).ownedMetadata(user.id);
      if (!data) continue;
      await store.record(ref.id, data);
      if (ref.liked) owned.push(ref.id);
    }
    await store.importLikes(published, owned);
    return json({ ok: true });
  }
  if (!("id" in body) || typeof body.id !== "string") return missing();
  if (path === "/forget" && boardId.test(body.id)) {
    await store.forget(body.id);
    return json({ ok: true });
  }
  if (
    path === "/like" &&
    "source" in body &&
    "liked" in body &&
    typeof body.liked === "boolean"
  ) {
    const { source, id, liked } = body;
    if (source === "gallery") {
      if (!publicId.test(id) || !(await gallery.publishedIds([id])).length)
        return missing();
    } else if (source !== "board" || !boardId.test(id)) return missing();
    return (await store.like(source, id, liked))
      ? json({ ok: true })
      : missing();
  }
  return missing();
}
