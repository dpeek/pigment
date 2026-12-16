import { DurableObject } from "cloudflare:workers";
import type { Identity } from "../src/board/identity.ts";
import { json } from "./json.ts";

const lifetime = 365 * 24 * 60 * 60;
const adjectives = [
  "amber",
  "blue",
  "bright",
  "calm",
  "cool",
  "deep",
  "golden",
  "lilac",
  "lunar",
  "misty",
  "pale",
  "quiet",
  "silver",
  "soft",
  "solar",
  "wild",
];
const nouns = [
  "birch",
  "bloom",
  "cedar",
  "cloud",
  "comet",
  "dawn",
  "fern",
  "finch",
  "iris",
  "lake",
  "maple",
  "moon",
  "orchid",
  "river",
  "sky",
  "wave",
];

export function generateUsername() {
  const [a, b] = crypto.getRandomValues(new Uint8Array(2));
  return adjectives[a % adjectives.length] + "-" + nouns[b % nouns.length];
}

type Session = { identity: Identity; expires: number };

// Only a server-generated secret names this object. The public-facing ID is
// independent so it can later be associated with other sign-in methods.
export class BrowserSession extends DurableObject {
  async resume(renew: boolean) {
    const session = this.ctx.storage.kv.get<Session>("session");
    if (!session || session.expires <= Date.now()) return;
    // Refresh active browsers about once a month, avoiding a write on each visit.
    const refreshed =
      renew && session.expires < Date.now() + (lifetime - 30 * 86400) * 1000;
    if (refreshed) await this.save(session.identity);
    return { identity: session.identity, refreshed };
  }

  async start(): Promise<Identity> {
    const identity = { id: crypto.randomUUID(), username: generateUsername() };
    await this.save(identity);
    return identity;
  }

  private async save(identity: Identity) {
    const expires = Date.now() + lifetime * 1000;
    this.ctx.storage.kv.put("session", { identity, expires });
    await this.ctx.storage.setAlarm(expires);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

type Context = Pick<ExecutionContext, "exports">;
function sessions(ctx: Context) {
  return (
    ctx.exports as { BrowserSession: DurableObjectNamespace<BrowserSession> }
  ).BrowserSession;
}

function cookieName(request: Request) {
  return new URL(request.url).protocol === "https:"
    ? "__Host-gpui-session"
    : "gpui-session";
}

function sessionToken(request: Request) {
  const prefix = cookieName(request) + "=";
  const token = request.headers
    .get("Cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
  if (
    !token ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      token,
    )
  )
    return;
  return token;
}

export async function currentIdentity(ctx: Context, request: Request) {
  const token = sessionToken(request);
  if (!token) return;
  // Link access must continue to work during a session service outage.
  try {
    return (await sessions(ctx).getByName(token).resume(false))?.identity;
  } catch {
    return;
  }
}

export async function openSession(
  ctx: Context,
  request: Request,
  resolve: (identity: Identity) => Promise<Identity>,
) {
  if (request.method !== "POST")
    return json({ error: "Method not allowed." }, 405, { Allow: "POST" });
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin)
    return json({ error: "Invalid origin." }, 403);
  const presented = sessionToken(request);
  const existing = presented
    ? await sessions(ctx).getByName(presented).resume(true)
    : undefined;
  if (existing && !existing.refreshed)
    return json(await resolve(existing.identity));
  // Never initialize an unknown token supplied by a client.
  const token = existing ? presented! : crypto.randomUUID();
  const identity =
    existing?.identity ?? (await sessions(ctx).getByName(token).start());
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return json(await resolve(identity), 200, {
    "Set-Cookie":
      cookieName(request) +
      "=" +
      token +
      "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
      lifetime +
      secure,
  });
}
