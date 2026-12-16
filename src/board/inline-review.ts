import { createBundledGlyphFonts } from "../bundled-glyph-fonts.ts";
import { DEFAULT_FONT_FAMILY, DEFAULT_TEXT_FAMILY } from "../font.ts";
import { createRenderer, type Renderer } from "../renderer.ts";
import { setDocumentTextFaces } from "../text-layout.ts";
import type { CommunityItem, CommunityPage, PreviewSize } from "./community.ts";
import { boardImageIds } from "./image-assets.ts";
import {
  addAsset,
  layerDetails,
  reviewClient,
  ReviewError,
} from "./review-snapshot.ts";

type PendingCard = {
  item: CommunityItem;
  element: HTMLElement;
  preview: PreviewSize;
  image: HTMLImageElement;
  form?: FormData;
  status: HTMLElement;
  open: HTMLButtonElement;
  approve: HTMLButtonElement;
  busy: boolean;
};
type Callbacks = {
  render(): void;
  resize(): void;
  count(total: number): void;
  published(item: CommunityItem & { preview: PreviewSize }): void;
  lostAccess(): void;
};

function text<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  value: string,
  className = "",
) {
  const node = document.createElement(tag);
  node.textContent = value;
  node.className = className;
  return node;
}

function control(label: string, run: () => void, className = "") {
  const button = text("button", label, className);
  button.type = "button";
  button.onclick = run;
  return button;
}

// Home ordinarily needs no WebGPU device. Only the owner viewing a nonempty
// queue initializes the same fonts and offscreen preview path used by Review.
async function reviewRenderer(
  signal: AbortSignal,
  onError: (error: Error) => void,
) {
  const fonts = createBundledGlyphFonts(signal, () => {});
  await Promise.all([
    document.fonts.load('16px "' + DEFAULT_FONT_FAMILY + '"'),
    fonts.load(DEFAULT_TEXT_FAMILY),
    fonts.load("katagami-mono"),
    fonts.load("katagami-serif"),
  ]);
  signal.throwIfAborted();
  if (!fonts.faces[DEFAULT_TEXT_FAMILY])
    throw new Error("Couldn’t load fonts.");
  const renderer = await createRenderer(
    document.createElement("canvas"),
    onError,
  );
  if (signal.aborted) {
    renderer.destroy();
    signal.throwIfAborted();
  }
  setDocumentTextFaces(fonts.faces);
  signal.addEventListener(
    "abort",
    () => {
      renderer.destroy();
      setDocumentTextFaces(undefined);
    },
    { once: true },
  );
  return renderer;
}

export function createInlineReview(signal: AbortSignal, callbacks: Callbacks) {
  const client = reviewClient(signal);
  const cards: PendingCard[] = [];
  const bar = document.createElement("div");
  bar.className = "review-bar";
  const message = text("span", "Loading submissions…");
  message.setAttribute("role", "status");
  const more = control("More pending", () => void load());
  more.hidden = true;
  bar.append(message, more);
  let cursor: number | null | undefined;
  let loading = false;
  let total = 0;
  let rendering = Promise.resolve();
  let device: Promise<Renderer> | undefined;
  let dialog: HTMLDialogElement | undefined;

  function release(card: PendingCard) {
    if (card.image.src) URL.revokeObjectURL(card.image.src);
    card.form = undefined;
  }
  signal.addEventListener(
    "abort",
    () => {
      dialog?.close();
      cards.forEach(release);
      cards.length = 0;
      bar.remove();
    },
    { once: true },
  );

  function handleError(error: unknown) {
    if (signal.aborted) return true;
    if (
      error instanceof ReviewError &&
      (error.status === 401 || error.status === 403)
    ) {
      callbacks.lostAccess();
      return true;
    }
    return false;
  }

  function remove(card: PendingCard) {
    if (!cards.includes(card)) return;
    cards.splice(cards.indexOf(card), 1);
    release(card);
    total = Math.max(0, total - 1);
    callbacks.count(total);
    callbacks.render();
    if (!cards.length && cursor) void load();
  }

  async function decide(card: PendingCard, approve: boolean) {
    if (card.busy || signal.aborted || (approve && !card.form)) return;
    if (
      !window.confirm(
        approve
          ? "Publish “" +
              card.item.title +
              "”? Everyone will be able to view and remix all layers, including hidden layers and original images."
          : "Reject “" + card.item.title + "” and discard its submitted copy?",
      )
    )
      return;
    card.busy = true;
    card.element.inert = true;
    const panel = dialog;
    if (panel) panel.inert = true;
    const status =
      panel?.querySelector<HTMLElement>('[role="status"]') ?? message;
    status.textContent = approve ? "Publishing…" : "Rejecting…";
    try {
      await client.request(
        "/" + card.item.id + (approve ? "/publish" : "/reject"),
        true,
        approve ? card.form : undefined,
      );
      if (signal.aborted) return;
      panel?.close();
      if (approve) callbacks.published({ ...card.item, preview: card.preview });
      message.textContent = "";
      remove(card);
    } catch (error) {
      if (handleError(error)) return;
      if (error instanceof ReviewError && error.status === 404) {
        panel?.close();
        status.textContent = "";
        remove(card);
      } else {
        status.textContent = "Couldn’t save the decision. Try again.";
      }
    } finally {
      card.busy = false;
      card.element.inert = false;
      if (panel) panel.inert = false;
    }
  }

  async function inspect(card: PendingCard) {
    if (dialog || card.busy) return;
    const panel = document.createElement("dialog");
    dialog = panel;
    panel.id = "gallery-review";
    panel.setAttribute("aria-label", "Review " + card.item.title);
    const article = document.createElement("article");
    const image = card.image.cloneNode() as HTMLImageElement;
    const assets = document.createElement("div");
    assets.className = "review-images";
    const status = text("p", "Loading layers and images…");
    status.setAttribute("role", "status");
    const actions = document.createElement("footer");
    const approve = control(
      "Approve",
      () => void decide(card, true),
      "gallery-primary",
    );
    approve.disabled = true;
    const retry = control("Retry preview", () => {
      panel.close();
      prepare(card);
    });
    actions.append(
      control("Close", () => panel.close()),
      control("Reject", () => void decide(card, false)),
      card.form ? approve : retry,
    );
    article.append(
      text("h2", card.item.title),
      text("p", card.item.creator.username),
      text("p", card.item.description),
      image,
      assets,
      status,
      actions,
    );
    panel.append(article);
    document.body.append(panel);
    const urls: string[] = [];
    const scope = new AbortController();
    const review = reviewClient(AbortSignal.any([signal, scope.signal]));
    panel.oncancel = (event) => {
      if (card.busy) event.preventDefault();
    };
    panel.onclose = () => {
      scope.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
      panel.remove();
      dialog = undefined;
    };
    panel.showModal();
    try {
      const { encoded, scene } = await review.snapshot(card.item.id);
      status.before(layerDetails(encoded));
      for (const id of boardImageIds(scene)) {
        const blob = await review.asset(card.item.id, id);
        if (!panel.open) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        addAsset(assets, url);
      }
      if (!panel.open) return;
      approve.disabled = !card.form;
      status.textContent = card.form
        ? "Approval publishes every layer and referenced image."
        : "Preview unavailable. Retry before approving.";
    } catch (error) {
      if (!panel.open || handleError(error)) return;
      status.textContent =
        "Couldn’t load the full submission. Close and retry.";
    }
  }

  function prepare(card: PendingCard) {
    card.open.disabled = true;
    card.status.textContent = "Rendering…";
    rendering = rendering.then(async () => {
      if (signal.aborted || !cards.includes(card)) return;
      try {
        if (!device) {
          const reset = () => {
            device = undefined;
          };
          device = reviewRenderer(signal, reset);
          device.catch(reset);
        }
        const result = await client.prepare(await device, card.item.id);
        if (signal.aborted || !cards.includes(card)) return;
        card.image.src = URL.createObjectURL(result.gallery);
        await card.image.decode();
        if (signal.aborted || !cards.includes(card)) return;
        card.preview = {
          width: card.image.naturalWidth,
          height: card.image.naturalHeight,
        };
        card.form = result.form;
        card.image.hidden = false;
        card.approve.disabled = false;
        card.status.textContent = "Pending";
        callbacks.resize();
      } catch (error) {
        if (handleError(error) || !cards.includes(card)) return;
        if (error instanceof ReviewError && error.status === 404) {
          remove(card);
          return;
        }
        release(card);
        card.status.textContent = "Preview failed";
      }
      card.open.disabled = false;
    });
  }

  function tile(item: CommunityItem) {
    const element = document.createElement("article");
    element.className = "gallery-card pending-card";
    const open = control("", () => void inspect(card), "board-link");
    open.setAttribute("aria-label", "Inspect " + item.title);
    open.setAttribute("aria-haspopup", "dialog");
    const image = document.createElement("img");
    image.alt = "Snapshot of " + item.title;
    image.hidden = true;
    const art = text("div", "", "board-preview");
    art.append(image);
    const status = text("span", "Waiting", "pending-status");
    open.append(
      art,
      status,
      text("strong", item.title, "board-name"),
      text("span", item.creator.username, "pending-creator"),
    );
    const controls = text("div", "", "pending-actions");
    const approve = control(
      "Approve",
      () => void decide(card, true),
      "approve",
    );
    const reject = control("Reject", () => void decide(card, false), "reject");
    for (const button of [reject, approve]) {
      button.setAttribute("aria-label", button.textContent + " " + item.title);
      button.title = button.textContent ?? "";
    }
    approve.disabled = true;
    controls.append(reject, approve);
    element.append(open, controls);
    const card: PendingCard = {
      item,
      element,
      preview: { width: 4, height: 3 },
      image,
      status,
      open,
      approve,
      busy: false,
    };
    prepare(card);
    return card;
  }

  async function load() {
    if (loading || signal.aborted || cursor === null) return;
    loading = true;
    more.disabled = true;
    try {
      const page: CommunityPage = await (
        await client.request(cursor ? "?before=" + cursor : "")
      ).json();
      if (signal.aborted) return;
      total = page.pending ?? page.items.length;
      cursor = page.next;
      cards.push(...page.items.map(tile));
      message.textContent = "";
      more.hidden = !cursor;
      more.textContent = "More pending";
      callbacks.count(total);
      callbacks.render();
    } catch (error) {
      if (handleError(error)) return;
      message.textContent = "Couldn’t load submissions.";
      more.textContent = "Retry";
      more.hidden = false;
    } finally {
      more.disabled = false;
      loading = false;
    }
  }
  void load();
  return { cards, bar };
}
