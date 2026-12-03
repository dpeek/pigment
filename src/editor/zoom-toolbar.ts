import { MAX_ZOOM, MIN_ZOOM } from '../core/camera.ts';
import type { Motion } from '../core/motion.ts';
import { createActionToolbar } from '../ui/action-toolbar.ts';
import type { ActionToolbarLayout } from '../ui/action-toolbar-layout.ts';
import { layoutZoomToolbar, type ZoomAction } from './zoom-toolbar-layout.ts';

type ZoomActions = { zoomIn(): void; zoomOut(): void; resetZoom(): void };
export type ZoomToolbarOptions = {
  semanticPrefix?: string;
  id?: string;
  parent?: HTMLElement;
  layout?: (zoom: number) => ActionToolbarLayout<ZoomAction>;
};

/** Camera controls use the same glass surface, hit cells, focus and tooltips as editor tools. */
export function createZoomToolbar(surface: HTMLElement | SVGSVGElement, actions: ZoomActions, motion?: Motion, options: ZoomToolbarOptions = {}) {
  const prefix = options.semanticPrefix ?? 'editor';
  const semantics = document.createElement('div');
  semantics.id = `${prefix}-zoom-toolbar`;
  semantics.className = 'visually-hidden';
  semantics.setAttribute('role', 'toolbar');
  semantics.setAttribute('aria-label', 'Zoom controls');
  const buttons = new Map<ZoomAction, HTMLButtonElement>();
  for (const action of ['zoom-out', 'zoom-reset', 'zoom-in'] as const) {
    const button = document.createElement('button');
    button.id = `${prefix}-${action}`;
    button.type = 'button';
    button.disabled = true;
    semantics.append(button);
    buttons.set(action, button);
  }
  // The editor surface is SVG; keep native HTML controls in its owning screen.
  (options.parent ?? document.querySelector<HTMLElement>('#editor-screen') ?? surface.parentElement ?? document.body).append(semantics);
  let zoom = 1;
  const toolbar = createActionToolbar(surface, {
    id: options.id ?? 'ui-zoom-toolbar', buttons, defaultAction: 'zoom-reset', motion,
    layout: () => options.layout?.(zoom) ?? layoutZoomToolbar(surface.clientWidth, surface.clientHeight, zoom),
    activate(action) {
      if (action === 'zoom-in') actions.zoomIn();
      else if (action === 'zoom-out') actions.zoomOut();
      else actions.resetZoom();
    },
  });

  return {
    update(nextZoom: number, blocked = false): void {
      zoom = Number.isFinite(nextZoom) ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom)) : 1;
      const percent = `${Math.round(zoom * 100)}%`;
      buttons.get('zoom-out')!.textContent = 'Zoom out';
      buttons.get('zoom-reset')!.textContent = percent;
      buttons.get('zoom-in')!.textContent = 'Zoom in';
      toolbar.update([
        { action: 'zoom-out', icon: 'minus', label: 'Zoom out', hidden: zoom <= MIN_ZOOM },
        { action: 'zoom-reset', text: percent, label: `Reset zoom to 100% (current: ${percent})` },
        { action: 'zoom-in', icon: 'plus', label: 'Zoom in', hidden: zoom >= MAX_ZOOM },
      ], blocked);
    },
    get pointerId() { return toolbar.pointerId; },
    hit: toolbar.hit,
    clearHover: toolbar.clearHover,
    handlePointer: toolbar.handlePointer,
    get overlay() { return toolbar.overlay; },
    destroy(): void { toolbar.destroy(); semantics.remove(); },
  };
}
