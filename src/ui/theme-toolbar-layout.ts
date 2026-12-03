import { layoutComponentWorkspace } from '../app-layout.ts';
import { layoutActionToolbarInBounds, type ActionToolbarLayout } from './action-toolbar-layout.ts';
import { metricsRevision } from './metrics.ts';
import { typographyRevision } from './typography.ts';

export const themeActions = ['undo', 'redo', 'reset'] as const;
export type ThemeAction = typeof themeActions[number];
const groups = [{ actions: themeActions, gapBefore: 0 }];
type Toolbar = ActionToolbarLayout<ThemeAction>;
let cached: { width: number; height: number; metrics: number; type: number; toolbar: Toolbar } | undefined;

/** The painted toolbar, its hit area and preview clearance share this layout. */
export function layoutThemeToolbar(width: number, height: number): Toolbar {
  const metrics = metricsRevision(), type = typographyRevision();
  if (!cached || cached.width !== width || cached.height !== height || cached.metrics !== metrics || cached.type !== type) {
    const preview = layoutComponentWorkspace(width, height).preview;
    // Even at the largest control size a short preview keeps room for its content.
    const bandHeight = Math.floor(preview.height * 0.4);
    const toolbar = layoutActionToolbarInBounds({ ...preview, y: preview.y + preview.height - bandHeight, height: bandHeight }, groups);
    cached = { width, height, metrics, type, toolbar };
  }
  return cached.toolbar;
}
