import { MAX_ZOOM, MIN_ZOOM, zoomCameraAt, type Camera } from './camera.ts';
import type { Point } from './geometry.ts';
import type { Motion, ScalarTransition } from './motion.ts';

const ZOOM_STEPS = [MIN_ZOOM, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, MAX_ZOOM];
const ZOOM_DURATION_MS = 180;
type Animation = { from: Camera; anchor: Point; target: number; transition: ScalarTransition };

/** Step from either the current magnification or an animation's pending destination. */
export function nextZoomLevel(zoom: number, direction: 1 | -1): number {
  return direction === 1
    ? ZOOM_STEPS.find((level) => level > zoom + 1e-9) ?? MAX_ZOOM
    : [...ZOOM_STEPS].reverse().find((level) => level < zoom - 1e-9) ?? MIN_ZOOM;
}

/** Shared zoom timing and anchoring; hosts retain ownership of interaction cancellation. */
export function createZoomMotion(motion?: Motion) {
  let animation: Animation | undefined;

  function stop(): void {
    animation?.transition.destroy();
    animation = undefined;
  }

  return {
    targetZoom(fallback: number): number { return animation?.target ?? fallback; },
    /** Animated changes start at the displayed camera; direct changes return their destination. */
    to(camera: Camera, anchor: Point, target: number): Camera {
      const destination = zoomCameraAt(camera, anchor, target);
      const zoom = destination.zoom;
      if (zoom === (animation?.target ?? camera.zoom)) return camera;
      if (!motion || motion.reducedMotion) {
        stop();
        return destination;
      }
      const transition = animation?.transition ?? motion.scalar(camera.zoom);
      animation = { from: { ...camera }, anchor: { ...anchor }, target: zoom, transition };
      transition.to(zoom, ZOOM_DURATION_MS);
      return camera;
    },
    /** Read after the shared Motion sample. The exact final camera is returned once. */
    sample(): Camera | undefined {
      const current = animation;
      if (!current) return;
      const zoom = current.transition.value;
      if (zoom === current.target) stop();
      return zoomCameraAt(current.from, current.anchor, zoom);
    },
    stop,
    destroy: stop,
  };
}
