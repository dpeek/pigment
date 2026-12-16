import { basePath, legacyHost } from "../base-path.ts";

export type Identity = { id: string; username: string; profileId?: string };

async function loadIdentity(): Promise<Identity | undefined> {
  const response = await fetch(basePath + "/api/session", {
    method: "POST",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;
  const { id, username, profileId } = (await response.json()) as Identity;
  if (typeof id === "string" && typeof username === "string")
    return { id, username, profileId };
}

// Serialize first visits across tabs so they all pick up the same HttpOnly cookie.
export async function openIdentity() {
  if (location.hostname === legacyHost || navigator.cookieEnabled === false)
    return;
  try {
    return await (navigator.locks
      ? navigator.locks.request("gpui-session", loadIdentity)
      : loadIdentity());
  } catch {
    // Link-based editing and browsing also work when sessions are unavailable.
    return;
  }
}
