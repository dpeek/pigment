import {
  submissionFields,
  submissionLimits,
  type SubmissionStatus,
} from "./community.ts";
import { galleryPath } from "./featured.ts";
import type { RecentBoard } from "./recents.ts";

export async function openSubmission(
  item: RecentBoard,
  saving: () => boolean,
  signal: AbortSignal,
) {
  const dialog = document.querySelector<HTMLDialogElement>("#submission")!;
  const form = dialog.querySelector("form")!;
  const fields = form.querySelector("fieldset")!;
  const cancel = form.querySelector<HTMLButtonElement>(
    'button[type="button"]',
  )!;
  const submit = form.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;
  const status = form.querySelector<HTMLElement>('[role="status"]')!;
  const info = form.querySelector<HTMLElement>(".submission-info")!;
  const link = form.querySelector("a")!;
  const title = form.querySelector<HTMLInputElement>('[name="title"]')!;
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
  fields.hidden = submit.hidden = link.hidden = info.hidden = true;
  fields.disabled = submit.disabled = false;
  status.textContent = "Checking the saved artboard…";
  dialog.showModal();
  async function request(body?: string) {
    const response = await fetch(item.path + "/submission", {
      method: body ? "POST" : "GET",
      body,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      cache: "no-store",
      signal: session,
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(data.error || "Couldn’t reach the gallery.");
    return data;
  }
  const wait = "Wait for your changes to save, then reopen this form.";
  if (saving()) {
    status.textContent = wait;
    return;
  }
  try {
    const { revision, submission }: SubmissionStatus = await request();
    if (session.aborted) return;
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
    for (const [name, max] of Object.entries(submissionLimits)) {
      const input = form.elements.namedItem(name) as
        HTMLInputElement | HTMLTextAreaElement;
      input.maxLength = max;
      input.value =
        submission?.[name as keyof typeof submissionLimits] ??
        (name === "title" ? item.name : "");
    }
    fields.hidden = submit.hidden = info.hidden = false;
    cancel.textContent = "Cancel";
    title.focus();
    title.select();
    form.addEventListener(
      "submit",
      async (e) => {
        e.preventDefault();
        if (submit.disabled || submit.hidden) return;
        if (saving()) {
          status.textContent = wait;
          return;
        }
        const data = submissionFields(Object.fromEntries(new FormData(form)));
        if (!data) {
          status.textContent = "Enter a title and check your details.";
          title.focus();
          return;
        }
        fields.disabled = submit.disabled = true;
        status.textContent = "Saving a copy for review…";
        cancel.textContent = "Close";
        try {
          await request(JSON.stringify({ ...data, revision }));
          if (session.aborted) return;
          fields.hidden = submit.hidden = link.hidden = info.hidden = true;
          status.textContent =
            "Submitted for review. Reopen this menu to check the status and get the public link after approval.";
          cancel.focus();
        } catch (error) {
          if (session.aborted) return;
          fields.disabled = submit.disabled = false;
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
