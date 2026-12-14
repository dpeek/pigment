import { MAX_ZOOM, MIN_ZOOM, zoomCameraAt, type Camera } from "./camera.ts";
import type { Point } from "./geometry.ts";
import type { Motion, ScalarTransition } from "./motion.ts";

const ZOOM_STEPS = [
  MIN_ZOOM,
  0.25,
  0.5,
  0.75,
  1,
  1.25,
  1.5,
  2,
  3,
  4,
  6,
  MAX_ZOOM,
];
const ZOOM_DURATION_MS = 180;
type Animation = { from: Camera; target: Camera; transition: ScalarTransition };

function sameCamera(a: Camera, b: Camera): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

/** Step from either the current magnification or an animation's pending destination. */
export function nextZoomLevel(zoom: number, direction: 1 | -1): number {
  return direction === 1
    ? (ZOOM_STEPS.find((level) => level > zoom + 1e-9) ?? MAX_ZOOM)
    : ([...ZOOM_STEPS].reverse().find((level) => level < zoom - 1e-9) ??
        MIN_ZOOM);
}

/** Shared zoom timing and anchoring; hosts retain ownership of interaction cancellation. */
export function createZoomMotion(motion?: Motion) {
  let animation: Animation | undefined;

  function stop(): void {
    animation?.transition.destroy();
    animation = undefined;
  }

  function toCamera(camera: Camera, target: Camera): Camera {
    if (sameCamera(target, animation?.target ?? camera)) return camera;
    stop();
    if (sameCamera(target, camera)) return camera;
    if (!motion || motion.reducedMotion) return target;
    const transition = motion.scalar(0);
    animation = { from: { ...camera }, target: { ...target }, transition };
    transition.to(1, ZOOM_DURATION_MS);
    return camera;
  }

  return {
    targetZoom(fallback: number): number {
      return animation?.target.zoom ?? fallback;
    },
    /** Animated changes start at the displayed camera; direct changes return their destination. */
    to(camera: Camera, anchor: Point, target: number): Camera {
      const destination = zoomCameraAt(camera, anchor, target);
      return destination.zoom === (animation?.target.zoom ?? camera.zoom)
        ? camera
        : toCamera(camera, destination);
    },
    toCamera,
    /** Read after the shared Motion sample. The exact final camera is returned once. */
    sample(): Camera | undefined {
      if (!animation) return;
      const { from, target, transition } = animation;
      const t = transition.value;
      if (t === 1) {
        stop();
        return target;
      }
      // Offset and zoom follow the same interpolation, keeping a fixed screen anchor fixed.
      return {
        x: from.x + (target.x - from.x) * t,
        y: from.y + (target.y - from.y) * t,
        zoom: from.zoom + (target.zoom - from.zoom) * t,
      };
    },
    stop,
    destroy: stop,
  };
}
