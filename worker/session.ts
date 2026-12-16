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
type Challenge = {
  action: "save" | "restore";
  origin: string;
  challenge: string;
  userHandle?: string;
  expires: number;
};

// Only a server-generated secret names this object. The public-facing ID is
// independent so it can later be associated with other sign-in methods.
export class BrowserSession extends DurableObject {
  async resume(renew: boolean) {
    const kv = this.ctx.storage.kv;
    let session = kv.get<Session>("session");
    // Only a request carrying the replacement cookie can complete a rotation.
    // Serialize the first requests so they all see the same result.
    if (!session) {
      const previous = kv.get<string>("previous");
      if (!previous) return;
      await this.ctx.blockConcurrencyWhile(async () => {
        const namespace = sessions(this.ctx);
        const identity = await namespace
          .get(namespace.idFromString(previous))
          .take();
        kv.delete("previous");
        if (identity) await this.save(identity);
      });
      session = kv.get<Session>("session");
    }
    if (!session || session.expires <= Date.now()) return;
    // Refresh active browsers about once a month, avoiding a write on each visit.
    const refreshed =
      renew && session.expires < Date.now() + (lifetime - 30 * 86400) * 1000;
    if (refreshed) await this.save(session.identity);
    return { identity: session.identity, refreshed };
  }

  async prepareRotation(previous: string) {
    this.ctx.storage.kv.put("previous", previous);
    await this.ctx.storage.setAlarm(Date.now() + lifetime * 1000);
  }

  take() {
    const session = this.ctx.storage.kv.get<Session>("session");
    this.end();
    if (session && session.expires > Date.now()) return session.identity;
  }

  async start(
    identity: Identity = {
      id: crypto.randomUUID(),
      username: generateUsername(),
    },
  ): Promise<Identity> {
    await this.save(identity);
    return identity;
  }

  begin(challenge: Challenge) {
    this.ctx.storage.kv.put("challenge", challenge);
  }

  // Consume even failed attempts. Synchronous storage prevents parallel reuse.
  consume() {
    const kv = this.ctx.storage.kv;
    const challenge = kv.get<Challenge>("challenge");
    kv.delete("challenge");
    if (challenge && challenge.expires > Date.now()) return challenge;
  }

  end() {
    const kv = this.ctx.storage.kv;
    kv.delete("challenge");
    return kv.delete("session");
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

export function browserSession(ctx: Context, request: Request) {
  const token = sessionToken(request);
  if (token) return sessions(ctx).getByName(token);
}

export async function currentIdentity(ctx: Context, request: Request) {
  // Link access must continue to work during a session service outage.
  try {
    return (await browserSession(ctx, request)?.resume(false))?.identity;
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
  return json(await resolve(identity), 200, sessionHeaders(request, token));
}

// Adding a passkey keeps the same account. If the browser drops Set-Cookie,
// its existing session must still work. Switching accounts and signing out
// continue to revoke the previous session immediately.
export async function rotateSession(
  ctx: Context,
  request: Request,
  previous: DurableObjectStub<BrowserSession>,
) {
  const token = crypto.randomUUID();
  await sessions(ctx).getByName(token).prepareRotation(previous.id.toString());
  return json({ ok: true }, 200, sessionHeaders(request, token));
}

export async function replaceSession(
  ctx: Context,
  request: Request,
  previous: DurableObjectStub<BrowserSession>,
  identity?: Identity,
) {
  const token = identity ? crypto.randomUUID() : "";
  if (identity) await sessions(ctx).getByName(token).start(identity);
  if (!(await previous.end()))
    return json({ error: "Session changed. Reload and try again." }, 409);
  return json({ ok: true }, 200, sessionHeaders(request, token));
}

function sessionHeaders(request: Request, token: string) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return {
    "Set-Cookie":
      cookieName(request) +
      "=" +
      token +
      "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
      (token ? lifetime : 0) +
      secure,
  };
}
