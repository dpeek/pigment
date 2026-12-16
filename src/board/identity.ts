import { basePath, legacyHost } from "../base-path.ts";

export type Identity = { id: string; username: string; profileId?: string };

async function loadIdentity(): Promise<Identity | undefined> {
  const response = await fetch(basePath + "/api/session", {
    method: "POST",
    cache: "no-store",
    referrerPolicy: "origin",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;
  const { id, username, profileId } = (await response.json()) as Identity;
  if (typeof id === "string" && typeof username === "string")
    return { id, username, profileId };
}

// Don't let another tab open an anonymous session during a cookie change.
export function withSessionLock<T>(action: () => Promise<T>) {
  return navigator.locks
    ? navigator.locks.request("gpui-session", action)
    : action();
}

export async function openIdentity() {
  if (location.hostname === legacyHost || navigator.cookieEnabled === false)
    return;
  try {
    return await withSessionLock(loadIdentity);
  } catch {
    // Link-based editing and browsing also work when sessions are unavailable.
    return;
  }
}
