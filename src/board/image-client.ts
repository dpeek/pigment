import type { Scene } from "../scene.ts";
import type { Renderer } from "../renderer.ts";
import type { Board } from "./client.ts";
import {
  BOARD_IMAGE_ID_PATTERN,
  BOARD_IMAGE_TYPES,
  BoardImageImportError,
  MAX_BOARD_IMAGE_BYTES,
  boardImageIds,
} from "./image-assets.ts";

const supportedTypes = new Set<string>(BOARD_IMAGE_TYPES);
const assetIdPattern = new RegExp(BOARD_IMAGE_ID_PATTERN);
const retryable = (status: number) =>
  status === 408 || status === 429 || status >= 500;

/** A decoded bitmap belongs to this call, even if the picker closes during decoding. */
export async function withImageBitmap<T>(
  blob: Blob,
  signal: AbortSignal,
  use: (bitmap: ImageBitmap) => T | Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(blob);
  try {
    signal.throwIfAborted();
    return await use(bitmap);
  } finally {
    bitmap.close();
  }
}

type ImageRenderer = Pick<
  Renderer,
  "maxTextureDimension2D" | "registerImage" | "removeImage"
>;

export function createBoardImages(
  board: Pick<Board, "access" | "scene" | "assetsUrl">,
  renderer: ImageRenderer,
  invalidate: () => void,
  signal: AbortSignal,
) {
  // WebGPU image textures are single-level RGBA8. Keep recent editor undo textures within 16 MiB.
  const inactiveBudget = board.access === "edit" ? 16 * 1024 * 1024 : 0;
  const loaded = new Map<string, number>();
  const loading = new Map<string, AbortController>();
  const queue = new Map<string, number>();
  const unreadable = new Set<string>();
  const retries = new Map<string, ReturnType<typeof setTimeout>>();
  let wanted = new Set<string>();

  function register(id: string, bitmap: ImageBitmap): void {
    if (loaded.has(id)) return;
    renderer.registerImage(id, bitmap);
    loaded.set(id, bitmap.width * bitmap.height * 4);
    queue.delete(id);
    clearTimeout(retries.get(id));
    retries.delete(id);
    unreadable.delete(id);
    invalidate();
  }

  function trimInactive(): void {
    let bytes = 0;
    for (const [id, size] of loaded) if (!wanted.has(id)) bytes += size;
    for (const [id, size] of loaded) {
      if (bytes <= inactiveBudget) break;
      if (!wanted.has(id)) {
        renderer.removeImage(id);
        loaded.delete(id);
        bytes -= size;
      }
    }
  }

  function enqueue(id: string, delay = 500): void {
    if (
      wanted.has(id) &&
      !loaded.has(id) &&
      !unreadable.has(id) &&
      !loading.has(id) &&
      !retries.has(id) &&
      !queue.has(id)
    ) {
      queue.set(id, delay);
    }
  }

  function drainQueue(): void {
    if (signal.aborted) return;
    for (const [id, delay] of queue) {
      if (loading.size >= 3) break;
      queue.delete(id);
      const request = new AbortController();
      loading.set(id, request);
      void load(id, delay, AbortSignal.any([signal, request.signal]));
    }
  }

  async function load(
    id: string,
    delay: number,
    readSignal: AbortSignal,
  ): Promise<void> {
    let transient = true;
    try {
      const response = await fetch(
        board.assetsUrl + "/" + encodeURIComponent(id),
        { signal: readSignal },
      );
      if (!response.ok) {
        transient = retryable(response.status);
        throw new Error("HTTP " + response.status);
      }
      const blob = await response.blob();
      if (loaded.has(id) || !wanted.has(id)) return;
      transient = false;
      if (
        !supportedTypes.has(blob.type) ||
        blob.size > MAX_BOARD_IMAGE_BYTES ||
        !blob.size
      )
        throw new Error("Invalid image file");
      await withImageBitmap(blob, readSignal, (bitmap) => {
        if (wanted.has(id)) register(id, bitmap);
      });
    } catch (error) {
      if (readSignal.aborted || loaded.has(id)) return;
      if (!transient) {
        unreadable.add(id);
        console.warn("Could not display board image", id, error);
      } else if (wanted.has(id)) {
        retries.set(
          id,
          setTimeout(() => {
            retries.delete(id);
            enqueue(id, Math.min(delay * 2, 10000));
            drainQueue();
          }, delay),
        );
      }
    } finally {
      loading.delete(id);
      // Undo may reintroduce an ID while its canceled GET is unwinding.
      if (readSignal.aborted && !signal.aborted) enqueue(id);
      drainQueue();
    }
  }

  function hydrate(scene: Scene): void {
    if (signal.aborted) return;
    const next = boardImageIds(scene);
    for (const id of wanted) {
      if (next.has(id)) continue;
      queue.delete(id);
      loading.get(id)?.abort();
      clearTimeout(retries.get(id));
      retries.delete(id);
      const size = loaded.get(id);
      if (size !== undefined) {
        // Newly unreferenced textures are the most recent undo candidates.
        loaded.delete(id);
        loaded.set(id, size);
      }
    }
    wanted = next;
    trimInactive();
    for (const id of wanted) enqueue(id);
    drainQueue();
  }

  async function importImage(
    file: File,
    editSignal: AbortSignal,
  ): Promise<string> {
    const uploadSignal = AbortSignal.any([signal, editSignal]);
    uploadSignal.throwIfAborted();
    if (board.access !== "edit")
      throw new BoardImageImportError(
        "An edit link is required to add images.",
      );
    if (!supportedTypes.has(file.type))
      throw new BoardImageImportError("Choose a PNG, JPEG or WebP image.");
    if (!file.size)
      throw new BoardImageImportError("This image file is empty.");
    if (file.size > MAX_BOARD_IMAGE_BYTES)
      throw new BoardImageImportError("Image exceeds 8 MiB.");
    return withImageBitmap(file, uploadSignal, async (bitmap) => {
      if (
        !bitmap.width ||
        !bitmap.height ||
        Math.max(bitmap.width, bitmap.height) > renderer.maxTextureDimension2D
      ) {
        throw new RangeError("Image exceeds the device texture size limit.");
      }
      let response: Response;
      try {
        response = await fetch(board.assetsUrl, {
          method: "POST",
          body: file,
          signal: uploadSignal,
        });
      } catch {
        uploadSignal.throwIfAborted();
        throw new BoardImageImportError(
          "Upload failed. Check your connection.",
        );
      }
      if (!response.ok) {
        const detail = await response.json().catch(() => undefined);
        throw new BoardImageImportError(
          typeof detail?.error === "string"
            ? detail.error
            : "Couldn’t upload this image. Try again.",
        );
      }
      const { assetId } = await response.json();
      if (typeof assetId !== "string" || !assetIdPattern.test(assetId))
        throw new Error("Invalid board image receipt");
      uploadSignal.throwIfAborted();
      register(assetId, bitmap);
      loading.get(assetId)?.abort();
      return assetId;
    });
  }

  signal.addEventListener(
    "abort",
    () => {
      for (const timer of retries.values()) clearTimeout(timer);
      retries.clear();
      queue.clear();
      for (const id of loaded.keys()) renderer.removeImage(id);
      loaded.clear();
    },
    { once: true },
  );
  hydrate(board.scene);
  return {
    hydrate,
    importImage,
    discardImport: trimInactive,
    hasImages(scene: Scene) {
      return [...boardImageIds(scene)].every((id) => loaded.has(id));
    },
  };
}
