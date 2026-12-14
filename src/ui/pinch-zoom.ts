import { panCamera, zoomCameraAt, type Camera } from "../core/camera.ts";
import type { Point } from "../core/geometry.ts";

type PinchOptions = {
  pointFromEvent(event: PointerEvent): Point;
  canStart(
    event: PointerEvent,
    point: Point,
    firstPointerId: number | undefined,
  ): boolean;
  begin(): Camera;
  minZoom?(): number;
  update(camera: Camera): void;
  end?(): void;
};

type PinchSurface = Element & {
  addEventListener(
    type:
      | "pointerdown"
      | "pointermove"
      | "pointerup"
      | "pointercancel"
      | "lostpointercapture",
    listener: (event: PointerEvent) => void,
    options: AddEventListenerOptions,
  ): void;
};

function measure(a: Point, b: Point) {
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(b.x - a.x, b.y - a.y),
  };
}

/** Leave the first touch to the editor until a second canvas touch takes over. */
export function createPinchZoom(
  surface: PinchSurface,
  options: PinchOptions,
  signal: AbortSignal,
) {
  const contacts = new Map<number, Point>();
  let active = false;
  let pair:
    | {
        first: number;
        second: number;
        camera: Camera;
        start: ReturnType<typeof measure>;
      }
    | undefined;

  function consume(event: PointerEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function reset(): void {
    const captured = active ? [...contacts.keys()] : [];
    const wasActive = active;
    contacts.clear();
    pair = undefined;
    active = false;
    for (const id of captured) {
      if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    }
    if (wasActive) options.end?.();
  }

  function down(event: PointerEvent): void {
    if (event.pointerType !== "touch" || event.button !== 0) return;
    const point = options.pointFromEvent(event);
    if (active) {
      // Extra fingers cannot change the pair or start an edit before all fingers lift.
      contacts.set(event.pointerId, point);
      surface.setPointerCapture(event.pointerId);
      consume(event);
      return;
    }
    if (event.isPrimary) contacts.clear();
    const first = contacts.keys().next().value;
    if (first === undefined && !event.isPrimary) return;
    if (!options.canStart(event, point, first)) return;
    contacts.set(event.pointerId, point);
    if (first === undefined) return;

    active = true;
    // Rolling back the first finger's edit can synchronously release its capture.
    const camera = options.begin();
    pair = {
      first,
      second: event.pointerId,
      camera,
      start: measure(contacts.get(first)!, point),
    };
    surface.setPointerCapture(first);
    surface.setPointerCapture(event.pointerId);
    consume(event);
  }

  function sample(event: PointerEvent): void {
    const point = options.pointFromEvent(event);
    const previous = contacts.get(event.pointerId)!;
    if (previous.x === point.x && previous.y === point.y) return;
    contacts.set(event.pointerId, point);
    if (
      !pair ||
      (event.pointerId !== pair.first && event.pointerId !== pair.second)
    )
      return;
    const current = measure(
      contacts.get(pair.first)!,
      contacts.get(pair.second)!,
    );
    if (pair.start.distance === 0) {
      // Coincident contacts have no scale until they separate.
      pair.start = current;
      return;
    }
    const { camera, start } = pair;
    const scaled = zoomCameraAt(
      camera,
      start.center,
      (camera.zoom * current.distance) / start.distance,
      options.minZoom?.(),
    );
    options.update(
      panCamera(scaled, {
        x: current.center.x - start.center.x,
        y: current.center.y - start.center.y,
      }),
    );
  }

  function move(event: PointerEvent): void {
    if (!contacts.has(event.pointerId)) return;
    sample(event);
    if (active) consume(event);
  }

  function finish(event: PointerEvent): void {
    if (!contacts.has(event.pointerId)) return;
    if (active) {
      if (event.type === "pointerup") sample(event);
      consume(event);
      if (
        pair &&
        (event.pointerId === pair.first || event.pointerId === pair.second)
      )
        pair = undefined;
    }
    contacts.delete(event.pointerId);
    if (active && surface.hasPointerCapture(event.pointerId))
      surface.releasePointerCapture(event.pointerId);
    if (active && contacts.size === 0) reset();
  }

  const capture = { capture: true, signal };
  surface.addEventListener("pointerdown", down, capture);
  surface.addEventListener("pointermove", move, capture);
  surface.addEventListener("pointerup", finish, capture);
  surface.addEventListener("pointercancel", finish, capture);
  surface.addEventListener(
    "lostpointercapture",
    (event: PointerEvent) => {
      if (!contacts.has(event.pointerId) || event.target !== surface) return;
      if (!active) contacts.delete(event.pointerId);
      else {
        // During begin(), the editor yields capture and the pinch immediately retakes it.
        // A later external capture loss freezes navigation until the touches end.
        if (
          pair &&
          !surface.hasPointerCapture(event.pointerId) &&
          (event.pointerId === pair.first || event.pointerId === pair.second)
        )
          pair = undefined;
        consume(event);
      }
    },
    capture,
  );
  // A capture transfer can send the final release to another element.
  window.addEventListener("pointerup", finish, { signal });
  window.addEventListener("pointercancel", finish, { signal });
  window.addEventListener("blur", reset, { signal });
  signal.addEventListener("abort", reset, { once: true });
  return {
    get active() {
      return active;
    },
    reset,
  };
}
