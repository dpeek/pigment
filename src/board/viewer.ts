import { DEFAULT_CAMERA, MAX_ZOOM, MIN_ZOOM, panCamera, zoomCameraAt, type Camera } from '../core/camera.ts';
import type { Point } from '../core/geometry.ts';
import { nextZoomLevel } from '../core/zoom-motion.ts';
import { initialSceneCamera } from '../editor/initial-camera.ts';
import { mapNodes, resolveScene } from '../editor/scene-tree.ts';
import { getSelectionBounds } from '../editor/selection.ts';
import { reflowScene } from '../frame-layout.ts';
import type { Scene } from '../scene.ts';
import { refreshTextBounds } from '../text-layout.ts';
import { onFontMetricsChange } from '../text-metrics.ts';
import { createPinchZoom } from '../ui/pinch-zoom.ts';

type ViewerControls = { zoomIn: HTMLButtonElement; zoomOut: HTMLButtonElement; fit: HTMLButtonElement };

function layoutScene(scene: Scene): Scene {
  const children = mapNodes(scene.children, node => node.type === 'text' ? refreshTextBounds(node) : node);
  return reflowScene(children === scene.children ? scene : { ...scene, children });
}

/** A clipped frame's own bounds already enclose everything visible through it. */
function boardBounds(scene: Scene) {
  return getSelectionBounds(resolveScene(scene).filter(entry => !entry.clipFrames.length).map(entry => entry.world));
}

/** The viewer only projects shared scenes. All input acts on this visitor's camera. */
export function createBoardViewer(canvas: HTMLCanvasElement, initialScene: Scene, invalidate: () => void,
  controls: ViewerControls | undefined, signal: AbortSignal, initialCamera?: Camera) {
  let source = initialScene;
  let scene = layoutScene(source);
  let bounds = boardBounds(scene);
  let camera = initialCamera ?? fittedCamera();
  let pan: { id: number; start: Point; camera: Camera } | undefined;

  function fittedCamera(): Camera {
    return bounds ? initialSceneCamera(bounds, canvas.clientWidth, canvas.clientHeight, { allowZoomOutToFit: true })
      : { ...DEFAULT_CAMERA };
  }
  function minimumZoom(): number {
    // Large boards fit below the usual 10%. Also keep the reader's current view
    // navigable if an incoming change shrinks the board's extent.
    return Math.min(MIN_ZOOM, fittedCamera().zoom, camera.zoom);
  }
  function refresh(): void {
    if (controls) {
      controls.zoomIn.disabled = camera.zoom >= MAX_ZOOM;
      controls.zoomOut.disabled = camera.zoom <= minimumZoom();
    }
    invalidate();
  }
  function setCamera(next: Camera): void {
    camera = next;
    refresh();
  }
  function at(event: MouseEvent): Point {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * canvas.clientWidth / (rect.width || 1),
      y: (event.clientY - rect.top) * canvas.clientHeight / (rect.height || 1) };
  }
  function setZoom(value: number, anchor = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }): void {
    setCamera(zoomCameraAt(camera, anchor, value, minimumZoom()));
  }
  function zoom(factor: number, anchor?: Point): void {
    setZoom(camera.zoom * factor, anchor);
  }
  function zoomIn(): void {
    setZoom(controls ? camera.zoom * 1.5 : nextZoomLevel(camera.zoom, 1));
  }
  function zoomOut(): void {
    setZoom(controls || camera.zoom <= MIN_ZOOM ? camera.zoom / 1.5 : nextZoomLevel(camera.zoom, -1));
  }
  function endPan(): void {
    if (!pan) return;
    const { id } = pan;
    pan = undefined;
    canvas.style.cursor = '';
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  const pinch = createPinchZoom(canvas, {
    pointFromEvent: at,
    canStart: (_event, _point, first) => !pan || pan.id === first,
    begin() { endPan(); return camera; },
    minZoom: minimumZoom,
    update: setCamera,
  }, signal);

  const events = { signal };
  canvas.addEventListener('pointerdown', event => {
    if (pan || pinch.active || !event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    pan = { id: event.pointerId, start: at(event), camera };
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = 'grabbing';
  }, events);
  function samplePan(event: PointerEvent): void {
    if (!pan || pan.id !== event.pointerId) return;
    const point = at(event);
    setCamera(panCamera(pan.camera, { x: point.x - pan.start.x, y: point.y - pan.start.y }));
  }
  canvas.addEventListener('pointermove', event => {
    if (pan?.id === event.pointerId && !event.buttons) endPan();
    else samplePan(event);
  }, events);
  canvas.addEventListener('pointerup', event => {
    if (pan?.id !== event.pointerId) return;
    samplePan(event);
    endPan();
  }, events);
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(type, event => { if (pan?.id === event.pointerId) endPan(); }, events);
  }
  window.addEventListener('blur', endPan, events);
  signal.addEventListener('abort', endPan, { once: true });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    if (pan || pinch.active) return;
    const line = event.deltaMode === WheelEvent.DOM_DELTA_LINE, page = event.deltaMode === WheelEvent.DOM_DELTA_PAGE;
    const dx = event.deltaX * (line ? 16 : page ? canvas.clientWidth : 1);
    const dy = event.deltaY * (line ? 16 : page ? canvas.clientHeight : 1);
    if (event.ctrlKey || event.metaKey) zoom(Math.exp(-Math.max(-1000, Math.min(1000, dy)) * 0.002), at(event));
    else setCamera(panCamera(camera, event.shiftKey && !dx ? { x: -dy, y: 0 } : { x: -dx, y: -dy }));
  }, { signal, passive: false });
  canvas.addEventListener('keydown', event => {
    if (pan || pinch.active || event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? 120 : 40;
    switch (event.key) {
      case 'ArrowLeft': setCamera(panCamera(camera, { x: step, y: 0 })); break;
      case 'ArrowRight': setCamera(panCamera(camera, { x: -step, y: 0 })); break;
      case 'ArrowUp': setCamera(panCamera(camera, { x: 0, y: step })); break;
      case 'ArrowDown': setCamera(panCamera(camera, { x: 0, y: -step })); break;
      case '+': case '=': zoomIn(); break;
      case '-': zoomOut(); break;
      case 'Home': setCamera(fittedCamera()); break;
      default: return;
    }
    event.preventDefault();
  }, events);
  controls?.zoomIn.addEventListener('click', zoomIn, events);
  controls?.zoomOut.addEventListener('click', zoomOut, events);
  controls?.fit.addEventListener('click', () => setCamera(fittedCamera()), events);

  function applyBoardScene(next: Scene): void {
    source = next;
    scene = layoutScene(source);
    bounds = boardBounds(scene);
    refresh();
  }
  onFontMetricsChange(() => applyBoardScene(source), signal);
  refresh();
  return {
    get scene() { return scene; },
    get camera() { return camera; },
    get minZoom() { return minimumZoom(); },
    zoomIn,
    zoomOut,
    resetZoom() { setZoom(DEFAULT_CAMERA.zoom); },
    applyBoardScene,
  };
}
