import type { Point, Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, row } from '../core/layout.ts';
import { appContentBounds } from '../app-layout.ts';
import { layoutActionToolbar } from '../ui/action-toolbar-layout.ts';

export type IconEditorAction = 'select' | 'pen' | 'handles-free' | 'handles-aligned' | 'handles-mirrored' | 'delete' | 'undo' | 'redo' | 'reset' | 'snap';

/** The artboard has a fixed fitted scale; resizing the window never edits geometry. */
export function layoutIconEditor(width: number, height: number, viewBox: Rect, showHandleModes = false) {
  const viewport = appContentBounds(width, height);
  const margin = Math.min(16, viewport.width / 2);
  const innerWidth = Math.max(0, viewport.width - margin * 2);
  const baseGroups = [
    { actions: ['select', 'pen'] as IconEditorAction[], gapBefore: 0 },
    { actions: ['delete'] as IconEditorAction[], gapBefore: 8 },
    { actions: ['undo', 'redo', 'reset'] as IconEditorAction[], gapBefore: 8 },
    { actions: ['snap'] as IconEditorAction[], gapBefore: 8 },
  ];
  const baseToolbar = layoutActionToolbar(width, height, baseGroups);
  const toolbar = showHandleModes ? layoutActionToolbar<IconEditorAction>(width, height, [
    { actions: ['select', 'pen'], gapBefore: 0 },
    { actions: ['handles-free', 'handles-aligned', 'handles-mirrored'], gapBefore: 8 },
    { actions: ['delete'], gapBefore: 8 },
    { actions: ['undo', 'redo', 'reset'], gapBefore: 8 },
    { actions: ['snap'], gapBefore: 8 },
  ]) : baseToolbar;
  // The contextual toolbar shrinks in narrow windows. Reserve its usual height
  // so selecting an anchor never shifts the artboard underneath the pointer.
  const toolbarTop = baseToolbar.panel.y;
  const headerY = Math.min(margin, viewport.height);
  const tileHeight = Math.min(112, Math.max(0, toolbarTop - headerY - 12));
  const backWidth = Math.min(56, innerWidth / 3);
  const tileWidth = Math.min(160, Math.max(0, innerWidth - backWidth - Math.min(12, innerWidth / 3)));
  const tileScale = tileHeight / 112;
  const inset = Math.min(8, tileWidth / 2);
  const iconSize = Math.min(32 * tileScale, Math.max(0, tileWidth - inset * 2));
  const heading = row([
    box('back', { width: backWidth, height: Math.min(32, tileHeight) }),
    box('spacer', { width: 'fill', height: 0 }),
    column([
      box('preview-icon', { width: iconSize, height: iconSize }),
      box('preview-label', { width: 'fill', height: 20 * tileScale }),
    ], {
      id: 'preview-tile', width: tileWidth, height: tileHeight,
      padding: { left: inset, right: inset, top: 22 * tileScale },
      gap: 16 * tileScale, align: 'center',
    }),
  ], { width: 'fill' });
  const resolved = layout(heading, { x: viewport.x + margin, y: headerY, width: innerWidth, height: tileHeight });
  const tile = findLayout(resolved, 'preview-tile').bounds;
  const appearance = { x: tile.x, y: tile.y + tile.height + 8, width: tile.width,
    height: Math.max(0, Math.min(132, toolbarTop - (tile.y + tile.height + 8) - 12)) };
  const sidebar = viewport.width >= 552;
  const header = { x: viewport.x, y: 0, width: viewport.width,
    height: Math.min(viewport.height, sidebar ? headerY + tileHeight + 12 : appearance.y + appearance.height + 12) };
  const body = { x: viewport.x, y: header.height,
    width: sidebar ? Math.max(0, appearance.x - 12 - viewport.x) : viewport.width,
    height: Math.max(0, toolbarTop - 12 - header.height) };
  const padding = Math.min(32, body.width / 2, body.height / 2);
  const scale = Math.max(0, Math.min(20,
    Math.max(0, body.width - padding * 2) / viewBox.width,
    Math.max(0, body.height - padding * 2) / viewBox.height));
  const artboard = {
    x: body.x + (body.width - viewBox.width * scale) / 2,
    y: body.y + (body.height - viewBox.height * scale) / 2,
    width: viewBox.width * scale, height: viewBox.height * scale,
  };
  return {
    viewport, header, body, artboard, scale, toolbar, appearance,
    back: findLayout(resolved, 'back').bounds,
    previewTile: {
      bounds: findLayout(resolved, 'preview-tile').bounds,
      icon: findLayout(resolved, 'preview-icon').bounds,
      label: findLayout(resolved, 'preview-label').bounds,
    },
  };
}

export function iconPointToScreen(point: Point, viewBox: Rect, artboard: Rect): Point {
  return { x: artboard.x + (point.x - viewBox.x) * artboard.width / viewBox.width,
    y: artboard.y + (point.y - viewBox.y) * artboard.height / viewBox.height };
}

/** Snapping begins only once a gesture moves; a click preserves fractional geometry. */
export function draggedIconPoint(original: Point, start: Point, current: Point, scale: number, snap: boolean): Point {
  if (!(scale > 0)) return original;
  const point = { x: original.x + (current.x - start.x) / scale, y: original.y + (current.y - start.y) / scale };
  return snap ? { x: Math.round(point.x), y: Math.round(point.y) } : point;
}
