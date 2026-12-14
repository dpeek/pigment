type FramePlatform = {
  now(): number;
  requestFrame(paint: (timestamp: number) => void): number;
  cancelFrame(handle: number): void;
  setTimer(callback: () => void, delay: number): number;
  clearTimer(handle: number): void;
};

const browser: FramePlatform = {
  now: () => performance.now(),
  requestFrame: (paint) => window.requestAnimationFrame(paint),
  cancelFrame: (handle) => window.cancelAnimationFrame(handle),
  setTimer: (callback, delay) => window.setTimeout(callback, delay),
  clearTimer: (handle) => window.clearTimeout(handle),
};

/** Coalesce painting on the display clock. A future deadline can wake an idle app. */
export function createFrameClock(
  paint: (timestamp: number) => void,
  platform: FramePlatform = browser,
) {
  let frame: number | undefined;
  let timer: number | undefined;
  let deadline: number | undefined;
  let painting = false;
  let destroyed = false;
  let updates = new Set<(timestamp: number) => void>();

  function clearTimer(): void {
    if (timer !== undefined) platform.clearTimer(timer);
    timer = undefined;
  }

  function invalidate(): void {
    if (!destroyed && frame === undefined)
      frame = platform.requestFrame(onFrame);
  }

  function scheduleWake(): void {
    if (
      destroyed ||
      painting ||
      frame !== undefined ||
      timer !== undefined ||
      deadline === undefined
    )
      return;
    const delay = deadline - platform.now();
    if (delay <= 0) invalidate();
    else
      timer = platform.setTimer(() => {
        timer = undefined;
        invalidate();
      }, Math.ceil(delay));
  }

  function onFrame(timestamp: number): void {
    frame = undefined;
    if (destroyed) return;
    if (deadline !== undefined && timestamp >= deadline) {
      deadline = undefined;
      clearTimer();
    }
    painting = true;
    try {
      if (updates.size) {
        const ready = updates;
        updates = new Set();
        for (const update of ready) {
          if (destroyed) return;
          update(timestamp);
        }
      }
      if (destroyed) return;
      paint(timestamp);
    } finally {
      painting = false;
      scheduleWake();
    }
  }

  return {
    invalidate,
    /** Run a one-shot input update, such as drag autoscroll, before this frame is painted. */
    beforePaint(update: (timestamp: number) => void): () => void {
      const pending = updates;
      if (!destroyed) {
        pending.add(update);
        invalidate();
      }
      return () => {
        pending.delete(update);
      };
    },
    /** Set the next absolute wake-up time in the rAF time domain, or clear it. */
    wakeAt(timestamp: number | undefined): void {
      if (destroyed || timestamp === deadline) return;
      if (timestamp !== undefined && !Number.isFinite(timestamp))
        throw new RangeError("Invalid frame deadline.");
      deadline = timestamp;
      clearTimer();
      scheduleWake();
    },
    destroy(): void {
      destroyed = true;
      if (frame !== undefined) platform.cancelFrame(frame);
      frame = undefined;
      clearTimer();
      updates.clear();
    },
  };
}

export type FrameClock = ReturnType<typeof createFrameClock>;
