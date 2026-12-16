import type { Rect } from "../core/geometry.ts";
import { DEFAULT_CAMERA } from "../core/camera.ts";
import type { Renderer } from "../renderer.ts";
import type { Scene } from "../scene.ts";
import type { BoardSnapshot } from "./store.ts";
import {
  GALLERY_MAX_EDGE,
  MAX_PREVIEW_BYTES,
  SOCIAL_IMAGE_SIZE,
} from "./image-assets.ts";
import { boardBounds, layoutBoardScene } from "./viewer.ts";

export function renderThumbnail(renderer: Renderer, scene: Scene) {
  const bounds = boardBounds(scene);
  const { width, height, camera } = bounds
    ? galleryLayout(bounds, 448)
    : previewLayout(undefined, 448, 280);
  return {
    thumbnail: renderer.thumbnail(scene, camera, width, height),
    preview: { width, height },
  };
}

/** Fit the art itself edge to edge, without the editor camera's padding or zoom limits. */
function previewLayout(
  bounds: Rect | undefined,
  width: number,
  height: number,
) {
  if (
    !bounds ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  )
    return { width, height, camera: DEFAULT_CAMERA };
  const zoom = Math.min(width / bounds.width, height / bounds.height);
  const w = Math.max(1, Math.round(bounds.width * zoom));
  const h = Math.max(1, Math.round(bounds.height * zoom));
  return {
    width: w,
    height: h,
    camera: {
      zoom,
      x: w / 2 - (bounds.x + bounds.width / 2) * zoom,
      y: h / 2 - (bounds.y + bounds.height / 2) * zoom,
    },
  };
}

export function shareLayout(bounds: Rect | undefined) {
  return previewLayout(
    bounds,
    SOCIAL_IMAGE_SIZE.width,
    SOCIAL_IMAGE_SIZE.height,
  );
}

export function galleryLayout(
  bounds: Rect | undefined,
  edge = GALLERY_MAX_EDGE,
) {
  return previewLayout(bounds, edge, edge);
}

function shareCard(art: HTMLCanvasElement) {
  const { width, height } = SOCIAL_IMAGE_SIZE;
  if (art.width === width && art.height === height) return art;
  const card = document.createElement("canvas");
  card.width = width;
  card.height = height;
  const ctx = card.getContext("2d")!;
  // Use the artwork's broad color regions as the backdrop. Downsampling also
  // softens the image on browsers without Canvas2D filter support.
  const palette = document.createElement("canvas");
  const filters = typeof ctx.filter === "string";
  palette.width = filters ? 32 : 6;
  palette.height = filters ? 20 : 5;
  const sample = palette.getContext("2d")!;
  sample.imageSmoothingQuality = "high";
  sample.drawImage(art, 0, 0, palette.width, palette.height);
  ctx.fillStyle = "#080e1c";
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  if (filters) ctx.filter = "blur(54px) saturate(185%) brightness(75%)";
  else ctx.globalAlpha = 0.65;
  ctx.drawImage(palette, 0, 0, width, height);
  ctx.restore();
  ctx.drawImage(
    art,
    Math.floor((width - art.width) / 2),
    Math.floor((height - art.height) / 2),
  );
  return card;
}

async function encodeJpeg(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob?.type === "image/jpeg"
          ? resolve(blob)
          : reject(new Error("Could not encode preview.")),
      "image/jpeg",
      quality,
    );
  });
}

export async function renderGalleryImage(renderer: Renderer, source: Scene) {
  const scene = layoutBoardScene(source);
  const bounds = boardBounds(scene);
  // Detailed artwork can exceed the upload budget. Keep its proportions on retry.
  for (const edge of [GALLERY_MAX_EDGE, 900, 600]) {
    const { width, height, camera } = galleryLayout(bounds, edge);
    const canvas = renderer.previewCanvas(scene, camera, width, height);
    const blob = await encodeJpeg(
      canvas,
      edge === GALLERY_MAX_EDGE ? 0.9 : 0.82,
    );
    if (blob.size <= MAX_PREVIEW_BYTES) return blob;
  }
  throw new Error("Could not encode a gallery image within the upload limit.");
}

export async function renderShareImage(renderer: Renderer, source: Scene) {
  const scene = layoutBoardScene(source);
  const { width, height, camera } = shareLayout(boardBounds(scene));
  const card = shareCard(renderer.previewCanvas(scene, camera, width, height));
  const blob = await encodeJpeg(card, 0.88);
  if (blob.size > MAX_PREVIEW_BYTES)
    throw new Error("Could not encode a share image within the upload limit.");
  return blob;
}

/** Only a deliberate copy can upload a preview. Cache a successful revision across both buttons. */
export function createSharePreview(
  endpoint: string,
  saved: () => BoardSnapshot | undefined,
  ready: (scene: Scene) => boolean,
  render: (scene: Scene) => Promise<Blob>,
  lifetime: AbortSignal,
  timeout = 3000,
) {
  let cached: number | undefined;

  async function prepare(signal: AbortSignal) {
    for (;;) {
      signal.throwIfAborted();
      const snapshot = saved();
      if (!snapshot) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      const { scene, revision } = snapshot;
      if (!scene.children.length) return;
      if (revision === cached) return revision;
      const response = await fetch(endpoint, { signal, redirect: "error" });
      if (!response.ok) return;
      const status = await response.json();
      if (saved()?.revision !== revision) continue;
      if (status.revision === revision) {
        cached = revision;
        return revision;
      }
      while (saved()?.revision === revision && !ready(scene)) {
        signal.throwIfAborted();
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (saved()?.revision !== revision) continue;
      signal.throwIfAborted();
      const body = await render(scene);
      if (saved()?.revision !== revision) continue;
      signal.throwIfAborted();
      const upload = await fetch(endpoint + "?revision=" + revision, {
        method: "PUT",
        body,
        signal,
        redirect: "error",
      });
      if (!upload.ok) return;
      cached = revision;
      return revision;
    }
  }

  return async () => {
    // Encoding can stall independently of fetch. Never hold the clipboard open indefinitely.
    try {
      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(timeout)]);
      return await Promise.race([
        prepare(signal),
        new Promise<undefined>((resolve) =>
          signal.addEventListener("abort", () => resolve(undefined), {
            once: true,
          }),
        ),
      ]);
    } catch {
      return undefined;
    }
  };
}
