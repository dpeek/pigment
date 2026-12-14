import { applyBoardOperations, diffBoardScenes } from "../board/document.ts";
import type { Scene } from "../scene.ts";

/**
 * Replay a local edit on a newer board only when applying the local and remote
 * changes in either order gives the same result. This also catches structural
 * conflicts such as deleting a layer another editor has since modified.
 */
export function rebaseBoardEdit(
  before: Scene,
  after: Scene,
  current: Scene,
): Scene | undefined {
  try {
    const remote = diffBoardScenes(before, current);
    if (!remote.length) return after;
    const local = diffBoardScenes(before, after);
    if (!local.length) return current;
    const merged = applyBoardOperations(current, local);
    const otherOrder = applyBoardOperations(after, remote);
    if (!diffBoardScenes(merged, otherOrder).length) return merged;
  } catch {
    // A required layer or insertion anchor no longer exists or changed its type.
  }
}
