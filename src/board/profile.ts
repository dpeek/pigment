import {
  browserSupportsWebAuthn,
  startAuthentication,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";
import { normalizeUsername, usernameHint } from "./community.ts";
import { withSessionLock, type Identity } from "./identity.ts";
import { passkeyError, registerPasskey } from "./passkey.ts";

class ProfileError extends Error {}

export function profileControl(
  tag: HTMLButtonElement,
  signal: AbortSignal,
  onRename: () => void,
) {
  const group = document.createElement("div");
  group.className = "identity-tag";
  const trigger = document.createElement("button");
  trigger.className = "identity-trigger";
  trigger.title = "Your identity";
  trigger.setAttribute("aria-label", "Your identity");
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>';
  trigger.hidden = true;
  tag.replaceWith(group);
  group.append(tag, trigger);
  const panel = document.querySelector<HTMLDialogElement>("#identity")!;
  const name = panel.querySelector("h2")!;
  const state = panel.querySelector<HTMLElement>(".identity-state")!;
  const counts = panel.querySelector<HTMLElement>(".identity-counts")!;
  const info = panel.querySelector<HTMLElement>(".identity-info")!;
  const status = panel.querySelector<HTMLElement>('[role="status"]')!;
  const close = panel.querySelector<HTMLButtonElement>(".identity-close")!;
  const save = panel.querySelector<HTMLButtonElement>(".identity-save")!;
  const restore = panel.querySelector<HTMLButtonElement>(".identity-restore")!;
  const signOut = panel.querySelector<HTMLButtonElement>(".identity-signout")!;
  const edit = panel.querySelector<HTMLButtonElement>(".identity-edit")!;
  const form = panel.querySelector("form")!;
  const input = form.querySelector("input")!;
  const submit = panel.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const discard = panel.querySelector<HTMLButtonElement>(".identity-cancel")!;
  function setBusy(busy: boolean, lockClose = false) {
    close.disabled = lockClose;
    for (const control of [
      save,
      restore,
      edit,
      signOut,
      submit,
      discard,
      input,
    ])
      control.disabled = busy;
  }
  const channel =
    typeof BroadcastChannel === "function"
      ? new BroadcastChannel("gpui-identity")
      : undefined;
  if (channel) channel.onmessage = () => location.reload();
  let identity: Identity | undefined;
  let scope: AbortController | undefined;

  function cancel() {
    scope?.abort();
    WebAuthnAbortService.cancelCeremony();
  }
  close.onclick = () => panel.close();
  panel.oncancel = (event) => {
    if (close.disabled || !form.hidden) event.preventDefault();
    if (!close.disabled && !form.hidden) discard.click();
  };
  panel.onclose = cancel;
  signal.addEventListener(
    "abort",
    () => {
      channel?.close();
      cancel();
      panel.close();
    },
    { once: true },
  );

  async function show(user: Identity) {
    scope = new AbortController();
    const { signal } = scope;
    name.textContent = user.username;
    state.textContent = "Your identity";
    counts.textContent = info.textContent = "";
    status.textContent = "Loading…";
    save.hidden = restore.hidden = edit.hidden = signOut.hidden = true;
    form.hidden = submit.hidden = discard.hidden = true;
    counts.hidden = info.hidden = false;
    setBusy(false);
    panel.showModal();

    async function request(action: string, body?: unknown) {
      const response = await fetch("/api/identity/" + action, {
        method: "POST",
        headers: {
          "X-GPUI-Profile": user.profileId!,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      const result = await response.json();
      if (!response.ok) throw new ProfileError(result.error);
      return result;
    }

    function describe(saved: boolean) {
      const loopback = location.hostname === "127.0.0.1";
      const supported =
        !loopback && window.isSecureContext && browserSupportsWebAuthn();
      state.textContent = saved ? "Saved with a passkey" : "This browser only";
      info.textContent =
        (saved
          ? "Use your passkey to restore this identity on another device."
          : "Save your identity with a passkey to choose a username and keep credit for your work across devices.") +
        " Your creations and likes follow you. Shared private links stay in this browser.";
      save.hidden = restore.hidden = saved || !supported;
      edit.hidden = signOut.hidden = !saved;
      status.textContent = supported
        ? ""
        : "Passkeys are unavailable here. Try a supported browser on a secure connection.";
      if (loopback) {
        const local = new URL("/", location.href);
        local.hostname = "localhost";
        const link = document.createElement("a");
        link.href = local.href;
        link.textContent = "open GPUI on localhost";
        status.replaceChildren(
          "To test passkeys, ",
          link,
          ". It has a separate browser identity.",
        );
      }
    }

    function editing(active: boolean) {
      name.textContent = active ? "Change username" : user.username;
      counts.hidden = info.hidden = edit.hidden = signOut.hidden = active;
      form.hidden = submit.hidden = discard.hidden = !active;
      input.removeAttribute("aria-invalid");
      status.textContent = active ? usernameHint : "";
      if (active) {
        input.value = user.username;
        input.focus();
        input.select();
      } else edit.focus();
    }
    edit.onclick = () => editing(true);
    discard.onclick = () => editing(false);
    input.oninput = () => {
      if (status.textContent === usernameHint) return;
      input.removeAttribute("aria-invalid");
      status.textContent = usernameHint;
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const username = normalizeUsername(input.value);
      if (!username) {
        input.setAttribute("aria-invalid", "true");
        status.textContent = "Invalid username. " + usernameHint;
        input.focus();
        return;
      }
      if (username === user.username) return editing(false);
      setBusy(true, true);
      status.textContent = "Saving…";
      try {
        const profile = await withSessionLock(() =>
          request("username", { username }),
        );
        if (signal.aborted) return;
        user.username = profile.username;
        setBusy(false);
        editing(false);
        onRename();
        channel?.postMessage("changed");
      } catch (error) {
        if (signal.aborted) return;
        status.textContent =
          error instanceof ProfileError
            ? error.message
            : "Couldn’t save. Check your connection and try again.";
        if (error instanceof ProfileError)
          input.setAttribute("aria-invalid", "true");
        setBusy(false);
        input.focus();
      }
    };

    async function run(action: "save" | "restore" | "sign-out") {
      if (
        action === "restore" &&
        !window.confirm(
          "Restore a saved identity? This replaces " +
            user.username +
            " in this browser. Save your current identity first if you want to keep its username or tag ownership. Artboards won’t be transferred.",
        )
      )
        return;
      if (
        action === "sign-out" &&
        !window.confirm(
          "Sign out of " +
            user.username +
            " on this browser? Your passkey can restore it later. Anyone using this browser can still open its saved artboard links.",
        )
      )
        return;
      setBusy(true);
      try {
        if (action === "sign-out") {
          close.disabled = true;
          status.textContent = "Signing out…";
          await withSessionLock(() => request(action));
        } else {
          status.textContent = "Follow your device’s passkey prompt…";
          const optionsJSON = await request(action);
          signal.throwIfAborted();
          const response = await (
            action === "save"
              ? registerPasskey(optionsJSON, signal)
              : startAuthentication({ optionsJSON })
          ).catch((error) => {
            throw new ProfileError(passkeyError(error));
          });
          signal.throwIfAborted();
          close.disabled = true;
          status.textContent = "Verifying…";
          await withSessionLock(async () => {
            await request(action + "/verify", response).catch((error) => {
              if (error instanceof ProfileError) throw error;
              throw new ProfileError(
                "Your provider responded, but GPUI couldn’t confirm verification. Reopen this dialog to check your identity.",
              );
            });
            if (action !== "save") return;
            // This request must still authenticate as the original profile
            // using whichever HttpOnly cookie the browser actually kept.
            status.textContent = "Checking this browser…";
            const confirmed = await request("status").catch(() => undefined);
            if (confirmed?.saved !== true) {
              save.hidden = restore.hidden = true;
              state.textContent = "Session unconfirmed";
              info.textContent = "";
              throw new ProfileError(
                "Passkey created, but we couldn’t confirm this session. Reload and choose Restore identity if your username has changed.",
              );
            }
          });
        }
        channel?.postMessage("changed");
        if (action === "save") describe(true);
        else location.reload();
      } catch (error) {
        if (signal.aborted) return;
        status.textContent =
          error instanceof ProfileError
            ? error.message
            : "Couldn’t finish. Check your connection and try again.";
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    try {
      const { saved, published, creations } = await request("status");
      if (signal.aborted) return;
      counts.textContent =
        creations +
        (creations === 1 ? " creation" : " creations") +
        " · " +
        published +
        " published";
      describe(saved);
      save.onclick = () => void run("save");
      restore.onclick = () => void run("restore");
      signOut.onclick = () => void run("sign-out");
    } catch (error) {
      if (!signal.aborted)
        status.textContent =
          error instanceof ProfileError
            ? error.message
            : "Couldn’t load this identity. Reopen to try again.";
    }
  }
  trigger.onclick = () => {
    if (identity?.profileId) void show(identity);
  };
  return (next: Identity | undefined) => {
    if (panel.open) panel.close();
    identity = next;
    trigger.hidden = !identity?.profileId;
  };
}
