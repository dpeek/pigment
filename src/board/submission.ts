import {
  galleryPath,
  publicTag,
  submissionFields,
  type SubmissionState,
  type SubmissionStatus,
} from "./community.ts";
import type { BoardSnapshot } from "./store.ts";

type SavedBoard = {
  readonly savedSnapshot: BoardSnapshot | undefined;
  readonly saving?: Promise<void>;
};

async function request(signal: AbortSignal, body?: string) {
  const response = await fetch(
    location.pathname + "/submission?tag=" + publicTag,
    {
      method: body ? "POST" : "GET",
      body,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      cache: "no-store",
      signal,
    },
  );
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "Couldn’t reach the gallery.");
  return data;
}

export function createPublicTag(
  current: () => SavedBoard | undefined,
  invalidate: () => void,
  signal: AbortSignal,
  username?: string,
) {
  let state: SubmissionState | undefined;
  let generation = 0;
  let timer: number | undefined;
  function update(next: SubmissionState | undefined) {
    generation++;
    state = next;
    clearTimeout(timer);
    if (state === "pending") timer = window.setTimeout(refresh, 30000);
    invalidate();
  }
  async function refresh() {
    if (document.hidden) return;
    const sequence = ++generation;
    try {
      const { submission }: SubmissionStatus = await request(signal);
      if (!signal.aborted && generation === sequence) update(submission?.state);
    } catch {
      // Status is optional while offline. Opening the chip retries with feedback.
    }
  }
  document.addEventListener("visibilitychange", refresh, { signal });
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  void refresh();
  return {
    get state() {
      return state;
    },
    open() {
      const board = current();
      if (board) void openSubmission(board, signal, update, username);
    },
  };
}

async function openSubmission(
  board: SavedBoard,
  signal: AbortSignal,
  update: (state?: SubmissionState) => void,
  username?: string,
) {
  const dialog = document.querySelector<HTMLDialogElement>("#submission")!;
  const form = dialog.querySelector("form")!;
  const details = form.querySelector<HTMLElement>(".submission-details")!;
  const cancel = form.querySelector<HTMLButtonElement>(
    'button[type="button"]',
  )!;
  const submit = form.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;
  const status = form.querySelector<HTMLElement>('[role="status"]')!;
  const info = form.querySelector<HTMLElement>(".submission-info")!;
  const link = form.querySelector("a")!;
  const scope = new AbortController();
  const session = AbortSignal.any([scope.signal, signal]);
  const events = { signal: session };
  dialog.addEventListener("close", () => scope.abort(), { once: true });
  signal.addEventListener("abort", () => dialog.close(), {
    signal: scope.signal,
  });
  dialog.addEventListener("keydown", (e) => e.stopPropagation(), events);
  dialog.addEventListener("keyup", (e) => e.stopPropagation(), events);
  cancel.addEventListener("click", () => dialog.close(), events);
  form.reset();
  cancel.textContent = "Close";
  details.hidden = submit.hidden = link.hidden = info.hidden = true;
  submit.disabled = false;
  status.textContent = "Checking the saved artboard…";
  dialog.showModal();
  const changed =
    "The artboard changed. Reopen this dialog to review the latest version.";
  try {
    await board.saving;
    if (session.aborted) return;
    const { revision, submission }: SubmissionStatus = await request(session);
    if (session.aborted) return;
    update(submission?.state);
    status.textContent = "";
    if (submission) {
      const { state } = submission;
      if (state === "pending") {
        status.textContent =
          "“" +
          submission.title +
          "” is awaiting review. Later edits won’t change the submitted copy.";
        return;
      }
      if (state === "published") {
        link.href = galleryPath + submission.id;
        link.hidden = false;
        status.textContent = "“" + submission.title + "” is published.";
      } else {
        status.textContent = "This version wasn’t accepted.";
      }
      if (revision === submission.revision) {
        status.textContent += " Make changes before submitting again.";
        return;
      }
      status.textContent +=
        " You can submit the updated artboard as a new entry.";
    }
    const snapshot = board.savedSnapshot;
    if (!snapshot || snapshot.revision !== revision) {
      status.textContent = snapshot
        ? changed
        : "Wait for your changes to save, then try again.";
      return;
    }
    const data = submissionFields(snapshot.scene);
    if (!data) {
      status.textContent += " Add a title in Properties before submitting.";
      return;
    }
    if (!snapshot.scene.children.length) {
      status.textContent = "Add some artwork before submitting.";
      return;
    }
    details.textContent = [data.title, username, data.description]
      .filter(Boolean)
      .join("\n");
    details.hidden = submit.hidden = info.hidden = false;
    cancel.textContent = "Cancel";
    form.addEventListener(
      "submit",
      async (e) => {
        e.preventDefault();
        if (submit.disabled || submit.hidden) return;
        if (board.savedSnapshot?.revision !== revision) {
          status.textContent = changed;
          submit.disabled = true;
          return;
        }
        submit.disabled = true;
        status.textContent = "Saving a copy for review…";
        cancel.textContent = "Close";
        try {
          await request(
            session,
            JSON.stringify({ ...data, revision, tag: publicTag }),
          );
          if (session.aborted) return;
          update("pending");
          details.hidden = submit.hidden = link.hidden = info.hidden = true;
          status.textContent =
            "Awaiting review. Open the public tag again for the link once approved.";
          cancel.focus();
        } catch (error) {
          if (session.aborted) return;
          submit.disabled = false;
          cancel.textContent = "Cancel";
          status.textContent =
            error instanceof Error
              ? error.message
              : "Couldn’t submit. Try again.";
        }
      },
      events,
    );
  } catch (error) {
    if (!session.aborted)
      status.textContent =
        error instanceof Error
          ? error.message
          : "Couldn’t load the submission status.";
  }
}
