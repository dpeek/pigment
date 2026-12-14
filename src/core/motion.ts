import { interpolateColors, sameColor, type Color } from "./color.ts";

type Transition<T> = {
  readonly value: T;
  to(target: T, durationMs: number): void;
  destroy(): void;
};
export type ScalarTransition = Transition<number>;
export type ColorTransition = Transition<Color>;

export type Motion = {
  readonly reducedMotion: boolean;
  scalar(initial: number): ScalarTransition;
  color(initial: Color): ColorTransition;
  sample(timestamp: number): void;
  setReducedMotion(reduced: boolean): void;
  destroy(): void;
};

type Track = { sample(timestamp: number): void; finish(): void };

type Interpolation<T> = {
  snapshot(value: T): T;
  equal(a: T, b: T): boolean;
  mix(from: T, to: T, progress: number): T;
};

const scalar: Interpolation<number> = {
  snapshot(value) {
    if (!Number.isFinite(value)) throw new RangeError("Invalid motion value.");
    return value;
  },
  equal: (a, b) => a === b,
  mix: (from, to, t) => from + (to - from) * t,
};

const color: Interpolation<Color> = {
  snapshot(value) {
    if (
      ![value.r, value.g, value.b, value.a].every(
        (v) => Number.isFinite(v) && v >= 0 && v <= 1,
      )
    ) {
      throw new RangeError("Invalid motion color.");
    }
    // Theme edits mutate their stable token objects in place.
    return { ...value };
  },
  equal: sameColor,
  mix(from, to, t) {
    // Match gradient interpolation, then return straight RGBA for the paint input.
    const blend = interpolateColors(from, to, t);
    if (blend.a > 0) {
      blend.r /= blend.a;
      blend.g /= blend.a;
      blend.b /= blend.a;
    }
    return blend;
  },
};

/** The caller samples once before painting. Only moving values live in the active set. */
export function createMotion(
  invalidate: () => void,
  now = () => performance.now(),
): Motion {
  const active = new Set<Track>();
  let reduced = false;
  let destroyed = false;

  function transition<T>(initial: T, values: Interpolation<T>): Transition<T> {
    let value = values.snapshot(initial),
      from = value,
      target = value;
    let start = 0,
      duration = 0,
      disposed = false;

    const track: Track = {
      finish() {
        value = target;
        active.delete(track);
      },
      sample(timestamp) {
        const progress = (timestamp - start) / duration;
        if (progress >= 1) track.finish();
        else if (progress > 0)
          value = values.mix(from, target, 1 - (1 - progress) ** 3);
      },
    };

    return {
      get value() {
        return value;
      },
      to(next, durationMs) {
        if (disposed || destroyed) return;
        if (!Number.isFinite(durationMs))
          throw new RangeError("Invalid motion duration.");
        if (values.equal(next, target)) {
          if (durationMs <= 0 && active.has(track)) {
            track.finish();
            invalidate();
          }
          return;
        }
        target = values.snapshot(next);
        if (reduced || durationMs <= 0 || values.equal(value, target))
          track.finish();
        else {
          // Retarget from the last displayed sample, including between display frames.
          from = value;
          start = now();
          duration = durationMs;
          active.add(track);
        }
        invalidate();
      },
      destroy() {
        disposed = true;
        active.delete(track);
      },
    };
  }

  return {
    get reducedMotion() {
      return reduced;
    },
    scalar: (initial) => transition(initial, scalar),
    color: (initial) => transition(initial, color),
    sample(timestamp) {
      for (const track of active) track.sample(timestamp);
      if (active.size) invalidate();
    },
    setReducedMotion(next) {
      reduced = next;
      if (!reduced || !active.size) return;
      for (const track of active) track.finish();
      invalidate();
    },
    destroy() {
      destroyed = true;
      active.clear();
    },
  };
}
