import type { Scene, SceneNode } from "../scene.ts";

export const BOARD_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;
export const MAX_BOARD_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_BOARD_IMAGE_STORAGE_BYTES = 64 * 1024 * 1024;
export const GALLERY_MAX_EDGE = 1200;
export const MAX_PREVIEW_BYTES = 512 * 1024;
// Increment when the artwork composition changes so stored previews can be refreshed.
export const SOCIAL_IMAGE_VERSION = 2;
export const SOCIAL_IMAGE_SIZE = { width: 1200, height: 630 } as const;
export const BOARD_IMAGE_ID_PATTERN = "^[0-9a-f]{64}$";

export function previewQuery(
  revision: number,
  version: number = SOCIAL_IMAGE_VERSION,
) {
  return `?v=${revision}&preview=${version}`;
}

/** A message the fill picker can show for a failed board upload. */
export class BoardImageImportError extends Error {}

/** Include inactive fills so switching paint modes and undo can restore their images. */
export function boardImageIds(scene: Scene): Set<string> {
  const ids = new Set<string>();
  function visit(nodes: SceneNode[]): void {
    for (const node of nodes) {
      if (node.type !== "rect" && node.type !== "frame") continue;
      if (node.fill?.type === "image") ids.add(node.fill.assetId);
      if (node.fillAlternate?.type === "image")
        ids.add(node.fillAlternate.assetId);
      if (node.type === "frame") visit(node.children);
    }
  }
  visit(scene.children);
  return ids;
}
