import { DEFAULT_CAMERA, MIN_ZOOM, type Camera } from '../core/camera.ts';
import type { Rect } from '../core/geometry.ts';
import { layoutScreenNavigation } from '../app-layout.ts';
import { layoutAccordionWidth } from '../ui/accordion-layout.ts';
import { measureEditorPanelHeight } from './panel-layout.ts';
import { layoutEditorTopChrome } from './top-chrome-layout.ts';
import { layoutToolbar } from './toolbar-layout.ts';

/** Fit once on opening a document, without baking viewport dimensions into its geometry. */
export function initialSceneCamera(bounds: Rect, width: number, height: number): Camera {
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
    || bounds.width <= 0 || bounds.height <= 0) return { ...DEFAULT_CAMERA };

  const { toolbarFrame, panelViewport, zoomBounds } = layoutEditorTopChrome(width, height);
  const navigation = layoutScreenNavigation(width, height, toolbarFrame).bounds;
  const bottomPanels = layoutToolbar(width, height).panels;
  const left = toolbarFrame.x;
  const inspector = layoutAccordionWidth(panelViewport, width, 0, measureEditorPanelHeight(0, false));
  const right = Math.max(left, Math.min(toolbarFrame.x + toolbarFrame.width, inspector.x - 8));
  const top = Math.max(navigation.y + navigation.height, zoomBounds.y + zoomBounds.height);
  const bottom = Math.max(top, Math.min(...bottomPanels.map((panel) => panel.y)));
  const availableWidth = right - left;
  const availableHeight = bottom - top;
  // Keep a little breathing room, reducing it when a narrow viewport reaches the camera limit.
  const paddingX = Math.min(20, Math.max(0, (availableWidth - bounds.width * MIN_ZOOM) / 2));
  const paddingY = Math.min(20, Math.max(0, (availableHeight - bounds.height * MIN_ZOOM) / 2));
  const zoom = Math.max(MIN_ZOOM, Math.min(1,
    (availableWidth - 2 * paddingX) / bounds.width,
    (availableHeight - 2 * paddingY) / bounds.height));

  return {
    x: left + availableWidth / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: top + availableHeight / 2 - (bounds.y + bounds.height / 2) * zoom,
    zoom,
  };
}
