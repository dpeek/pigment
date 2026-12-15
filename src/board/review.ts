import type { Renderer } from "../renderer.ts";
import { basePath } from "../base-path.ts";
import {
  reviewApi,
  type CommunityItem,
  type CommunityPage,
} from "./community.ts";
import { boardImageIds } from "./image-assets.ts";
import { withImageBitmap } from "./image-client.ts";
import { decodeBoardScene } from "./scene.ts";
import { renderShareImage, renderThumbnail } from "./preview.ts";

function node<T extends keyof HTMLElementTagNameMap>(tag: T, text?: string) {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  return value;
}

function button(label: string, run: () => void, primary = false) {
  const value = node("button", label);
  value.type = "button";
  if (primary) value.className = "gallery-primary";
  value.onclick = run;
  return value;
}

export function openReview(renderer: Renderer, signal: AbortSignal) {
  document.title = "Gallery review · Pigment";
  const root = node("main");
  root.id = "gallery-review";
  const header = node("header");
  const home = node("a", "Artboards");
  home.href = basePath + "/";
  header.append(node("h1", "Gallery review"), home);
  const content = node("section");
  const status = node("p");
  status.setAttribute("role", "status");
  root.append(header, status, content);
  document.body.append(root);
  let token = "";
  let urls: string[] = [];
  function cleanup() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
  }
  signal.addEventListener(
    "abort",
    () => {
      cleanup();
      root.remove();
    },
    { once: true },
  );

  async function request(path: string, post = false, body?: Blob | FormData) {
    const response = await fetch(reviewApi + path, {
      method: post ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token },
      body,
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!response.ok)
      throw new Error(
        response.status === 401
          ? "Check your moderator key."
          : response.status === 404
            ? "This submission is no longer pending."
            : "Request failed. Try again.",
      );
    return response;
  }
  function failure(error: unknown) {
    status.textContent =
      error instanceof Error ? error.message : "Request failed. Try again.";
  }

  async function inspect(item: CommunityItem) {
    const path = "/" + item.id;
    const article = node("article");
    const description = node("p", item.description);
    const actions = node("footer");
    const assets = node("div");
    assets.className = "review-images";
    const image = node("img");
    image.alt = "Snapshot of " + item.title;
    image.hidden = true;
    let preview: Blob | FormData | undefined;
    const back = button("Back to queue", () => void queue().catch(failure));
    const publish = button("Publish", () => void decide(true), true);
    const reject = button("Reject", () => void decide(false));
    publish.disabled = reject.disabled = back.disabled = true;
    actions.append(back, reject, publish);
    article.append(
      node("h2", item.title),
      node("p", item.author ? "By " + item.author : "Anonymous"),
      description,
      image,
      assets,
      actions,
    );
    content.replaceChildren(article);
    status.textContent = "Rendering the submitted version…";
    const loaded: string[] = [];
    try {
      const { scene: encoded } = await (await request(path)).json();
      const scene = decodeBoardScene(encoded);
      const ids = boardImageIds(scene);
      if (ids.size) assets.append(node("h3", "All referenced images"));
      for (const id of ids) {
        const blob = await (await request(path + "/assets/" + id)).blob();
        const url = URL.createObjectURL(blob);
        urls.push(url);
        const asset = node("img");
        asset.src = url;
        asset.alt = "Image " + (loaded.length + 1);
        assets.append(asset);
        await withImageBitmap(blob, signal, (bitmap) =>
          renderer.registerImage(id, bitmap),
        );
        loaded.push(id);
      }
      image.src = renderThumbnail(renderer, scene);
      image.hidden = false;
      const thumbnail = await (await fetch(image.src)).blob();
      preview = thumbnail;
      // Keep the small 8:5 gallery tile even when the social image cannot be encoded.
      try {
        const social = await renderShareImage(renderer, scene);
        const form = new FormData();
        form.set("thumbnail", thumbnail, "thumbnail.webp");
        form.set("social", social, "social.jpg");
        preview = form;
      } catch {
        // The existing publication format also works as a link preview.
      }
      const details = node("details");
      details.append(
        node("summary", "Inspect all layer data"),
        node("pre", JSON.stringify(encoded, null, 2)),
      );
      actions.before(details);
      status.textContent =
        "Publishing makes all layers and referenced images public and remixable.";
      publish.disabled = false;
    } catch (error) {
      failure(error);
    } finally {
      for (const id of loaded) renderer.removeImage(id);
      back.disabled = reject.disabled = false;
    }

    async function decide(approve: boolean) {
      if (
        !window.confirm(
          approve
            ? "Publish this snapshot in the public gallery?"
            : "Reject this submission and discard its snapshot?",
        )
      )
        return;
      publish.disabled = reject.disabled = back.disabled = true;
      try {
        const response = await request(
          path + (approve ? "/publish" : "/reject"),
          true,
          approve ? preview : undefined,
        );
        const result = await response.json();
        try {
          await queue();
        } catch {
          cleanup();
          content.replaceChildren(
            button("Reload queue", () => void queue().catch(failure)),
          );
        }
        if (approve) {
          const link = node("a", "Open published artboard");
          link.href = result.url;
          status.replaceChildren("Published. ", link);
        } else status.textContent = "Submission rejected.";
      } catch (error) {
        failure(error);
        publish.disabled = !preview;
        reject.disabled = back.disabled = false;
      }
    }
  }

  async function queue(before?: number) {
    content.inert = true;
    let page: CommunityPage;
    try {
      page = await (await request(before ? "?before=" + before : "")).json();
    } finally {
      content.inert = false;
    }
    cleanup();
    status.textContent = "";
    content.replaceChildren(node("h2", "Awaiting review"));
    for (const item of page.items) {
      const row = button(item.title, () => void inspect(item));
      row.append(node("span", item.author || "Anonymous"));
      row.className = "review-item";
      content.append(row);
    }
    if (!page.items.length)
      content.append(node("p", "No submissions waiting for review."));
    const controls = node("footer");
    controls.append(
      button(
        before ? "First page" : "Refresh",
        () => void queue().catch(failure),
      ),
    );
    if (page.next)
      controls.append(
        button(
          "Older submissions",
          () => void queue(page.next!).catch(failure),
        ),
      );
    controls.append(
      button("Sign out", () => {
        token = "";
        location.reload();
      }),
    );
    content.append(controls);
  }

  const form = node("form");
  const label = node("label", "Moderator key");
  const input = node("input");
  input.type = "password";
  input.required = true;
  input.autocomplete = "off";
  label.append(input);
  const submit = node("button", "Open queue");
  submit.className = "gallery-primary";
  form.append(label, submit);
  form.onsubmit = async (e) => {
    e.preventDefault();
    token = input.value.trim();
    input.value = "";
    submit.disabled = true;
    try {
      await queue();
    } catch (error) {
      failure(error);
      token = "";
      submit.disabled = false;
      input.focus();
    }
  };
  content.append(form);
  input.focus();
}
