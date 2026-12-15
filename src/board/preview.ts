import { DEFAULT_CAMERA } from "../core/camera.ts";
import { initialSceneCamera } from "../editor/initial-camera.ts";
import type { Renderer } from "../renderer.ts";
import type { Scene } from "../scene.ts";
import type { BoardSnapshot } from "./store.ts";
import { MAX_PREVIEW_BYTES, SOCIAL_IMAGE_SIZE } from "./image-assets.ts";
import { boardBounds, layoutBoardScene } from "./viewer.ts";

function previewCamera(scene: Scene, width: number, height: number) {
  const bounds = boardBounds(scene);
  return bounds
    ? initialSceneCamera(bounds, width, height, { allowZoomOutToFit: true })
    : DEFAULT_CAMERA;
}

export function renderThumbnail(renderer: Renderer, scene: Scene) {
  return renderer.thumbnail(scene, previewCamera(scene, 1024, 640), 1024, 640);
}

export async function renderShareImage(renderer: Renderer, source: Scene) {
  const scene = layoutBoardScene(source);
  const { width, height } = SOCIAL_IMAGE_SIZE;
  const blob = await renderer.previewImage(
    scene,
    previewCamera(scene, width, height),
    width,
    height,
  );
  if (blob.type !== "image/jpeg" || blob.size > MAX_PREVIEW_BYTES)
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
