import {
  DEFAULT_CAMERA,
  MIN_ZOOM,
  panCamera,
  zoomCameraAt,
  type Camera,
} from "../core/camera.ts";
import type { Point } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import { createZoomMotion, nextZoomLevel } from "../core/zoom-motion.ts";
import { initialSceneCamera } from "../editor/initial-camera.ts";
import { mapNodes, resolveScene } from "../editor/scene-tree.ts";
import { getSelectionBounds } from "../editor/selection.ts";
import { reflowScene } from "../frame-layout.ts";
import type { Scene } from "../scene.ts";
import { refreshTextBounds } from "../text-layout.ts";
import { onFontMetricsChange } from "../text-metrics.ts";
import { createPinchZoom } from "../ui/pinch-zoom.ts";

export function layoutBoardScene(scene: Scene): Scene {
  const children = mapNodes(scene.children, (node) =>
    node.type === "text" ? refreshTextBounds(node) : node,
  );
  return reflowScene(
    children === scene.children ? scene : { ...scene, children },
  );
}

/** A clipped frame's own bounds already enclose everything visible through it. */
export function boardBounds(scene: Scene) {
  return getSelectionBounds(
    resolveScene(scene)
      .filter((entry) => !entry.clipFrames.length)
      .map((entry) => entry.world),
  );
}

/** The viewer only projects shared scenes. All input acts on this visitor's camera. */
export function createBoardViewer(
  canvas: HTMLCanvasElement,
  initialScene: Scene,
  invalidate: () => void,
  signal: AbortSignal,
  {
    initialCamera,
    motion,
    fitInset = 0,
  }: { initialCamera?: Camera; motion?: Motion; fitInset?: number } = {},
) {
  let source = initialScene;
  let scene = layoutBoardScene(source);
  let bounds = boardBounds(scene);
  let camera = initialCamera ?? fittedCamera();
  let pan: { id: number; start: Point; camera: Camera } | undefined;
  const zoomMotion = createZoomMotion(motion);
  let zoomViewport: { width: number; height: number } | undefined;

  function fittedCamera(): Camera {
    if (!bounds) return { ...DEFAULT_CAMERA };
    const inset = Math.min(fitInset, canvas.clientHeight / 4);
    const fitted = initialSceneCamera(
      bounds,
      canvas.clientWidth,
      canvas.clientHeight - 2 * inset,
      {
        allowZoomOutToFit: true,
      },
    );
    return { ...fitted, y: fitted.y + inset };
  }
  function minimumZoom(): number {
    // Large boards fit below the usual 10%. Also keep the reader's current view
    // navigable if an incoming change shrinks the board's extent.
    return Math.min(MIN_ZOOM, fittedCamera().zoom, camera.zoom);
  }
  function setCamera(next: Camera): void {
    camera = next;
    invalidate();
  }
  function at(event: MouseEvent): Point {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * canvas.clientWidth) / (rect.width || 1),
      y:
        ((event.clientY - rect.top) * canvas.clientHeight) / (rect.height || 1),
    };
  }
  function stopZoom(): void {
    zoomMotion.stop();
    zoomViewport = undefined;
  }
  function updateMotion(): void {
    if (!zoomViewport) return;
    if (
      zoomViewport.width !== canvas.clientWidth ||
      zoomViewport.height !== canvas.clientHeight
    ) {
      stopZoom();
      return;
    }
    const next = zoomMotion.sample();
    if (next) camera = next;
    else zoomViewport = undefined;
  }
  function animateCamera(destination: Camera): void {
    if (pan || pinch.active) return;
    const next = zoomMotion.toCamera(camera, destination);
    zoomViewport = { width: canvas.clientWidth, height: canvas.clientHeight };
    if (next !== camera) setCamera(next);
    updateMotion();
  }
  function setZoom(value: number): void {
    const anchor = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    const destination = zoomCameraAt(camera, anchor, value, minimumZoom());
    if (destination.zoom !== zoomMotion.targetZoom(camera.zoom))
      animateCamera(destination);
  }
  function fit(): void {
    animateCamera(fittedCamera());
  }
  function zoomIn(): void {
    setZoom(nextZoomLevel(zoomMotion.targetZoom(camera.zoom), 1));
  }
  function zoomOut(): void {
    const target = zoomMotion.targetZoom(camera.zoom);
    setZoom(target <= MIN_ZOOM ? target / 1.5 : nextZoomLevel(target, -1));
  }
  function endPan(): void {
    if (!pan) return;
    const { id } = pan;
    pan = undefined;
    canvas.style.cursor = "";
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  const pinch = createPinchZoom(
    canvas,
    {
      pointFromEvent: at,
      canStart: (_event, _point, first) => !pan || pan.id === first,
      begin() {
        stopZoom();
        endPan();
        return camera;
      },
      minZoom: minimumZoom,
      update: setCamera,
    },
    signal,
  );

  const events = { signal };
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (
        pan ||
        pinch.active ||
        !event.isPrimary ||
        (event.button !== 0 && event.button !== 1)
      )
        return;
      stopZoom();
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      pan = { id: event.pointerId, start: at(event), camera };
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = "grabbing";
    },
    events,
  );
  function samplePan(event: PointerEvent): void {
    if (!pan || pan.id !== event.pointerId) return;
    const point = at(event);
    setCamera(
      panCamera(pan.camera, {
        x: point.x - pan.start.x,
        y: point.y - pan.start.y,
      }),
    );
  }
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (pan?.id === event.pointerId && !event.buttons) endPan();
      else samplePan(event);
    },
    events,
  );
  canvas.addEventListener(
    "pointerup",
    (event) => {
      if (pan?.id !== event.pointerId) return;
      samplePan(event);
      endPan();
    },
    events,
  );
  for (const type of ["pointercancel", "lostpointercapture"] as const) {
    canvas.addEventListener(
      type,
      (event) => {
        if (pan?.id === event.pointerId) endPan();
      },
      events,
    );
  }
  function cancelNavigation(): void {
    stopZoom();
    endPan();
  }
  window.addEventListener("blur", cancelNavigation, events);
  signal.addEventListener("abort", cancelNavigation, { once: true });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (pan || pinch.active) return;
      stopZoom();
      const line = event.deltaMode === WheelEvent.DOM_DELTA_LINE,
        page = event.deltaMode === WheelEvent.DOM_DELTA_PAGE;
      const dx = event.deltaX * (line ? 16 : page ? canvas.clientWidth : 1);
      const dy = event.deltaY * (line ? 16 : page ? canvas.clientHeight : 1);
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-Math.max(-1000, Math.min(1000, dy)) * 0.002);
        setCamera(
          zoomCameraAt(camera, at(event), camera.zoom * factor, minimumZoom()),
        );
      } else
        setCamera(
          panCamera(
            camera,
            event.shiftKey && !dx ? { x: -dy, y: 0 } : { x: -dx, y: -dy },
          ),
        );
    },
    { signal, passive: false },
  );
  canvas.addEventListener(
    "keydown",
    (event) => {
      if (pan || pinch.active || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const step = event.shiftKey ? 120 : 40;
      switch (event.key) {
        case "ArrowLeft":
          stopZoom();
          setCamera(panCamera(camera, { x: step, y: 0 }));
          break;
        case "ArrowRight":
          stopZoom();
          setCamera(panCamera(camera, { x: -step, y: 0 }));
          break;
        case "ArrowUp":
          stopZoom();
          setCamera(panCamera(camera, { x: 0, y: step }));
          break;
        case "ArrowDown":
          stopZoom();
          setCamera(panCamera(camera, { x: 0, y: -step }));
          break;
        case "+":
        case "=":
          zoomIn();
          break;
        case "-":
          zoomOut();
          break;
        case "Home":
          fit();
          break;
        default:
          return;
      }
      event.preventDefault();
    },
    events,
  );
  function applyBoardScene(next: Scene): void {
    source = next;
    scene = layoutBoardScene(source);
    bounds = boardBounds(scene);
    invalidate();
  }
  onFontMetricsChange(() => applyBoardScene(source), signal);
  invalidate();
  return {
    get scene() {
      return scene;
    },
    get camera() {
      return camera;
    },
    get minZoom() {
      return minimumZoom();
    },
    zoomIn,
    zoomOut,
    fit,
    updateMotion,
    resetZoom() {
      setZoom(DEFAULT_CAMERA.zoom);
    },
    applyBoardScene,
  };
}
