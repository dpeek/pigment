import { agentPrompt } from "./links.ts";
import { withSessionLock } from "./identity.ts";

// Start clipboard access in the user gesture, even when the URL is pending.
export async function copyWhenReady(text: Promise<string>) {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const blob = text.then(
      (value) => new Blob([value], { type: "text/plain" }),
    );
    // Permission may be denied before the clipboard starts reading the item.
    void blob.catch(() => {});
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": blob }),
    ]);
  } else {
    await navigator.clipboard.writeText(await text);
  }
}

async function createPrompt(account: string, signal: AbortSignal) {
  const response = await fetch("/api/agent", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { "X-GPUI-Account": account },
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok) throw new Error("Prompt unavailable");
  return agentPrompt((await response.json()).url);
}

export function homeAgentControl(home: HTMLElement, signal: AbortSignal) {
  const button = home.querySelector<HTMLButtonElement>(".new-agent")!;
  const message = home.querySelector<HTMLOutputElement>(".agent-message")!;
  const dialog = home.querySelector<HTMLDialogElement>("#agent-copy")!;
  const input = dialog.querySelector("input")!;
  let account: string | undefined;
  let timer: number | undefined;
  function feedback(text: string) {
    window.clearTimeout(timer);
    message.value = text;
    timer = window.setTimeout(() => (message.value = ""), 3500);
  }
  button.onclick = async () => {
    const owner = account;
    if (!owner || button.disabled) return;
    button.disabled = true;
    const text = withSessionLock(() => createPrompt(owner, signal));
    try {
      await copyWhenReady(text);
      if (!signal.aborted) feedback("Prompt copied · Use within 1 hour");
    } catch {
      try {
        const prompt = await text;
        if (signal.aborted) return;
        input.value = prompt;
        dialog.showModal();
        input.select();
      } catch {
        if (!signal.aborted)
          feedback("Couldn’t create a prompt. Reload and try again.");
      }
    } finally {
      button.disabled = false;
    }
  };
  dialog.onclose = () => (input.value = "");
  signal.addEventListener(
    "abort",
    () => {
      window.clearTimeout(timer);
      message.value = "";
      dialog.close();
    },
    { once: true },
  );
  return (id?: string) => {
    account = id;
    button.hidden = !id;
  };
}
