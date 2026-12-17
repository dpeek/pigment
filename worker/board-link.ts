import { DurableObject } from "cloudflare:workers";

type Context = Pick<ExecutionContext, "exports">;
type Link = { boardId: string; access: "edit" | "view" };
export type Reservation = {
  boardId: string;
  editKey: string;
  owner: string;
  expires: number;
};

export function newKey() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function boardLink(ctx: Context, key: string) {
  return (
    ctx.exports as { BoardLink: DurableObjectNamespace<BoardLink> }
  ).BoardLink.getByName(key);
}

// One lookup per random key, independent of the user's session. Artboard
// still checks the key itself before granting either class of access.
export class BoardLink extends DurableObject {
  bind(boardId: string, access: Link["access"]) {
    const current = this.resolve();
    if (current?.boardId === boardId && current.access === access) return;
    if (current || this.ctx.storage.kv.get("reservation"))
      throw new Error("Link already issued.");
    this.ctx.storage.kv.put("link", { boardId, access });
  }

  resolve() {
    return this.ctx.storage.kv.get<Link>("link");
  }

  async reserve(owner: string) {
    if (this.resolve() || this.ctx.storage.kv.get("reservation"))
      throw new Error("Link already issued.");
    const expires = Date.now() + 60 * 60 * 1000;
    // Fix the destination at issuance so retries can only create one board.
    this.ctx.storage.kv.put("reservation", {
      owner,
      expires,
      boardId: crypto.randomUUID(),
      editKey: newKey(),
    } satisfies Reservation);
    await this.ctx.storage.setAlarm(expires);
  }

  reservation() {
    const value = this.ctx.storage.kv.get<Reservation>("reservation");
    return value && value.expires > Date.now() ? value : undefined;
  }

  override async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
