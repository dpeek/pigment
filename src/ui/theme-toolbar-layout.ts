import { layoutComponentWorkspace, toolbarFrameScale } from "../app-layout.ts";
import {
  layoutActionToolbarAtCorner,
  type ActionToolbarLayout,
} from "./action-toolbar-layout.ts";
import { metricsRevision } from "./metrics.ts";
import { typographyRevision } from "./typography.ts";

export const themeActions = ["undo", "redo", "reset"] as const;
export type ThemeAction = (typeof themeActions)[number];
export type ThemeToolbarAvailability = Partial<Record<ThemeAction, boolean>>;
const allAvailable: ThemeToolbarAvailability = {
  undo: true,
  redo: true,
  reset: true,
};
type Toolbar = ActionToolbarLayout<ThemeAction>;
let cached:
  | {
      width: number;
      height: number;
      metrics: number;
      type: number;
      actions: string;
      toolbar: Toolbar;
    }
  | undefined;

/** The painted toolbar, its hit area and preview clearance share this layout. */
export function layoutThemeToolbar(
  width: number,
  height: number,
  availability: ThemeToolbarAvailability = allAvailable,
): Toolbar {
  const metrics = metricsRevision(),
    type = typographyRevision();
  const actions = themeActions.filter((action) => availability[action]);
  const key = actions.join(",");
  if (
    !cached ||
    cached.width !== width ||
    cached.height !== height ||
    cached.metrics !== metrics ||
    cached.type !== type ||
    cached.actions !== key
  ) {
    const frame = layoutComponentWorkspace(width, height).toolbarFrame;
    const toolbar = layoutActionToolbarAtCorner(
      frame,
      [{ actions, gapBefore: 0 }],
      "bottom-right",
      {},
      toolbarFrameScale(frame),
    );
    cached = { width, height, metrics, type, actions: key, toolbar };
  }
  return cached.toolbar;
}
