import type { Renderer } from "../renderer.ts";
import { basePath } from "../base-path.ts";
import {
  publicTag,
  publicTagApi,
  type TagInfo,
  galleryPath,
  profilePath,
  type CommunityItem,
  type CommunityPage,
} from "./community.ts";
import {
  reviewClient,
  withImages,
  addAsset,
  layerDetails,
} from "./review-snapshot.ts";
import { decodeBoardScene } from "./scene.ts";
import { renderShareImage, renderGalleryImage } from "./preview.ts";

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
  const ownerView =
    new URLSearchParams(location.search).get("tag") === publicTag;
  document.title = "Public tag review · GPUI";
  const root = node("main");
  root.id = "gallery-review";
  const header = node("header");
  const home = node("a", "Artboards");
  home.href = basePath + "/?tags=" + publicTag;
  header.append(node("h1", "Public tag review"), home);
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

  const { request, prepare } = reviewClient(
    signal,
    ownerView ? undefined : () => token,
  );
  function failure(error: unknown) {
    status.textContent =
      error instanceof Error ? error.message : "Request failed. Try again.";
  }

  async function manageOwner(method: "GET" | "PUT" | "DELETE" = "GET") {
    const response = await fetch(publicTagApi, {
      method,
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!response.ok)
      throw new Error(
        response.status === 409
          ? "Enable cookies and reload to assign a tag owner."
          : "Couldn’t manage the public tag. Try again.",
      );
    const tag: TagInfo = await response.json();
    const section = node("div");
    section.className = "tag-ownership";
    section.append(
      node("h2", "Public tag owner"),
      node(
        "p",
        tag.owned
          ? "This identity can review public submissions on any device where you restore it, even after you sign out of this page."
          : tag.claimed
            ? "Another identity owns this tag."
            : "This tag has no owner yet.",
      ),
    );
    const controls = node("footer");
    async function change(remove: boolean) {
      if (
        !window.confirm(
          remove
            ? "Remove the current owner’s review access? The moderator key will still work."
            : "Allow anyone signed in to this identity to review and publish public submissions without the moderator key? This replaces the previous owner.",
        )
      )
        return;
      controls.inert = true;
      try {
        await manageOwner(remove ? "DELETE" : "PUT");
      } catch (error) {
        failure(error);
      } finally {
        controls.inert = false;
      }
    }
    if (!tag.owned)
      controls.append(
        button(
          tag.claimed ? "Transfer to this identity" : "Assign to this identity",
          () => void change(false),
        ),
      );
    if (tag.claimed)
      controls.append(button("Remove owner", () => void change(true)));
    section.append(controls);
    ownership.replaceChildren(section);
  }
  const ownership = node("div");

  async function refreshPreviews(kind: "gallery" | "link") {
    const gallery = kind === "gallery";
    content.inert = true;
    status.textContent = "Checking published previews…";
    let updated = 0;
    let failed = 0;
    let before: number | null = null;
    try {
      do {
        const query = "?previews=" + kind + (before ? "&before=" + before : "");
        const page: CommunityPage = await (await request(query)).json();
        for (const item of page.items) {
          status.textContent = "Rendering " + item.title + "…";
          const path = galleryPath + item.id;
          try {
            const scene = decodeBoardScene(
              (await (await fetch(path + "?view=scene", { signal })).json())
                .scene,
            );
            const image = await withImages(
              renderer,
              signal,
              scene,
              async (id) =>
                (await fetch(path + "/assets/" + id, { signal })).blob(),
              () =>
                gallery
                  ? renderGalleryImage(renderer, scene)
                  : renderShareImage(renderer, scene),
            );
            const response = await request(
              "/" + item.id + (gallery ? "/preview" : "/social.jpg"),
              true,
              image,
            );
            if ((await response.json()).updated) updated++;
          } catch (error) {
            signal.throwIfAborted();
            console.warn("Could not update preview", item.id, error);
            failed++;
          }
        }
        before = page.next;
      } while (before);
      status.textContent = failed
        ? `Updated ${updated} previews. ${failed} failed. Retry to finish.`
        : updated
          ? `Updated ${updated} ${kind} ${updated === 1 ? "preview" : "previews"}.`
          : gallery
            ? "Gallery previews are up to date."
            : "Link previews are up to date.";
    } finally {
      content.inert = false;
    }
  }

  async function inspect(item: CommunityItem) {
    const path = "/" + item.id;
    const article = node("article");
    const description = node("p", item.description);
    const creator = node("a", item.creator.username);
    creator.href = profilePath(item.creator);
    const actions = node("footer");
    const assets = node("div");
    assets.className = "review-images";
    const image = node("img");
    image.alt = "Snapshot of " + item.title;
    image.hidden = true;
    let preview: FormData | undefined;
    const back = button("Back to queue", () => void queue().catch(failure));
    const publish = button("Publish", () => void decide(true), true);
    const reject = button("Reject", () => void decide(false));
    publish.disabled = reject.disabled = back.disabled = true;
    actions.append(back, reject, publish);
    article.append(
      node("h2", item.title),
      creator,
      description,
      image,
      assets,
      actions,
    );
    content.replaceChildren(article);
    status.textContent = "Rendering the submitted version…";
    try {
      const result = await prepare(renderer, item.id, (blob) => {
        const url = URL.createObjectURL(blob);
        urls.push(url);
        addAsset(assets, url);
      });
      preview = result.form;
      image.src = URL.createObjectURL(result.gallery);
      urls.push(image.src);
      image.hidden = false;
      actions.before(layerDetails(result.encoded));
      status.textContent =
        "Publishing makes all layers and referenced images public and remixable.";
      publish.disabled = false;
    } catch (error) {
      failure(error);
    } finally {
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
      row.append(node("span", item.creator.username));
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
    if (!ownerView)
      controls.append(
        button(
          "Update gallery previews",
          () => void refreshPreviews("gallery").catch(failure),
        ),
        button(
          "Update link previews",
          () => void refreshPreviews("link").catch(failure),
        ),
        button("Sign out", () => {
          token = "";
          location.reload();
        }),
      );
    content.append(controls);
    if (!ownerView) {
      content.append(ownership);
      await manageOwner().catch(failure);
    }
  }

  if (ownerView) {
    void queue().catch(failure);
    return;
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
