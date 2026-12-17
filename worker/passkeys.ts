import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { appHost } from "../src/base-path.ts";
import {
  normalizeUsername,
  publicTag,
  systemProfile,
  usernameHint,
  type Profile,
} from "../src/board/community.ts";
import { json, readJson } from "./json.ts";
import { browserSession, replaceSession, rotateSession } from "./session.ts";
import { account } from "./account.ts";

// Store only public credentials. A single passkey can be synced by its provider.
export function initializePasskeys(sql: SqlStorage) {
  sql.exec(`CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY, account TEXT NOT NULL UNIQUE REFERENCES profiles(account),
    handle TEXT NOT NULL UNIQUE, public_key BLOB NOT NULL, counter INTEGER NOT NULL
  )`);
}

const algorithms = [-7, -257]; // ES256 and RS256
const timeout = 120_000;
const invalid = () =>
  json({ error: "Couldn’t verify that passkey. Please try again." }, 400);

export async function identityRequest(
  request: Request,
  ctx: DurableObjectState,
  sql: SqlStorage,
  profileFor: (id: string, username: string) => Profile,
) {
  const { origin, hostname, pathname } = new URL(request.url);
  if (request.method !== "POST") return json({ error: "POST required." }, 405);
  if (
    request.headers.get("Origin") !== origin ||
    (origin !== "https://" + appHost &&
      hostname !== "localhost" &&
      hostname !== "127.0.0.1")
  )
    return json({ error: "Invalid origin." }, 403);
  const session = browserSession(ctx, request);
  const current = (await session?.resume(false))?.identity;
  if (!session || !current)
    return json(
      { error: "Enable cookies and reload to use your identity." },
      401,
    );
  const profile = profileFor(current.id, current.username);
  if (request.headers.get("X-GPUI-Profile") !== profile.id)
    return json({ error: "Identity changed. Reload to continue." }, 409);
  const saved = !!sql
    .exec("SELECT 1 FROM passkeys WHERE account=?", current.id)
    .toArray().length;
  const action = pathname.slice("/api/identity/".length);
  if (action === "status") {
    const { published } = sql
      .exec<{ published: number }>(
        "SELECT count(*) AS published FROM submissions WHERE profile_id=? AND state='published'",
        profile.id,
      )
      .one();
    return json({
      saved,
      published,
      creations: await account(ctx, current.id).count(),
    });
  }
  if (action === "sign-out" && saved)
    return replaceSession(ctx, request, session);
  if (action === "username") {
    if (!saved)
      return json({ error: "Save your identity to choose a username." }, 403);
    const body = await readJson(request, 1024).catch(() => null);
    const username = normalizeUsername(
      body && typeof body === "object" && "username" in body && body.username,
    );
    if (!username) return json({ error: usernameHint }, 400);
    const reserved = [
      systemProfile.username,
      publicTag,
      "liked",
      "me",
      "others",
    ];
    // The unique index arbitrates simultaneous claims, including generated names.
    if (
      reserved.includes(username) ||
      !sql.exec(
        "UPDATE OR IGNORE profiles SET username=? WHERE account=?",
        username,
        current.id,
      ).rowsWritten
    )
      return json({ error: "That username is unavailable. Try another." }, 409);
    return json({ id: profile.id, username });
  }
  if (action === "save" || action === "restore") {
    if (action === "save" && saved)
      return json({ error: "This identity already has a passkey." }, 409);
    const options =
      action === "save"
        ? await generateRegistrationOptions({
            rpName: "GPUI",
            rpID: hostname,
            userName: profile.username,
            userDisplayName: profile.username,
            authenticatorSelection: {
              residentKey: "required",
              userVerification: "required",
            },
            supportedAlgorithmIDs: algorithms,
            timeout,
          })
        : await generateAuthenticationOptions({
            rpID: hostname,
            userVerification: "required",
            timeout,
          });
    await session.begin({
      action,
      origin,
      challenge: options.challenge,
      expires: Date.now() + timeout,
      userHandle: "user" in options ? options.user.id : undefined,
    });
    return json(options);
  }
  if (action !== "save/verify" && action !== "restore/verify")
    return json({ error: "Unknown identity action." }, 404);
  const pending = await session.consume();
  if (
    !pending ||
    pending.origin !== origin ||
    action !== pending.action + "/verify"
  )
    return json({ error: "This passkey request expired. Try again." }, 409);
  const expected = {
    expectedChallenge: pending.challenge,
    expectedOrigin: origin,
    expectedRPID: hostname,
    requireUserVerification: true,
  };
  const body = await readJson(request, 65536).catch(() => null);
  if (!body || typeof body !== "object") return invalid();
  if (pending.action === "save") {
    if (saved || !pending.userHandle) return invalid();
    const result = await verifyRegistrationResponse({
      ...expected,
      response: body as RegistrationResponseJSON,
      supportedAlgorithmIDs: algorithms,
    }).catch(() => null);
    if (!result?.verified) return invalid();
    const { id, publicKey, counter } = result.registrationInfo.credential;
    const inserted = sql.exec(
      "INSERT OR IGNORE INTO passkeys(id, account, handle, public_key, counter) VALUES(?,?,?,?,?)",
      id,
      current.id,
      pending.userHandle,
      publicKey,
      counter,
    );
    if (!inserted.rowsWritten) return invalid();
    return rotateSession(ctx, request, session);
  }

  const response = body as AuthenticationResponseJSON;
  const handle = response.response?.userHandle;
  if (typeof response.id !== "string" || typeof handle !== "string")
    return invalid();
  const [stored] = sql
    .exec<{
      account: string;
      username: string;
      public_key: ArrayBuffer;
      counter: number;
    }>(
      `SELECT k.account,p.username,k.public_key,k.counter FROM passkeys k
    JOIN profiles p ON p.account=k.account WHERE k.id=? AND k.handle=?`,
      response.id,
      handle,
    )
    .toArray();
  if (!stored) return invalid();
  const result = await verifyAuthenticationResponse({
    ...expected,
    response,
    credential: {
      id: response.id,
      publicKey: new Uint8Array(stored.public_key),
      counter: stored.counter,
    },
  }).catch(() => null);
  if (!result?.verified) return invalid();
  // A concurrent restore may already have advanced a hardware key's counter.
  const { newCounter } = result.authenticationInfo;
  if (
    newCounter &&
    !sql.exec(
      "UPDATE passkeys SET counter=? WHERE id=? AND counter<?",
      newCounter,
      response.id,
      newCounter,
    ).rowsWritten
  )
    return invalid();
  return replaceSession(ctx, request, session, {
    id: stored.account,
    username: stored.username,
  });
}
