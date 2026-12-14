const FRAME_SLOTS = 3;
// WebGPU permits at most 4096 queries in one query set; each pass needs two.
const PASSES_PER_FRAME = 2048;
const QUERY_BYTES = BigUint64Array.BYTES_PER_ELEMENT;
const BUFFER_BYTES = PASSES_PER_FRAME * 2 * QUERY_BYTES;
const MAX_PRECISE_NANOSECONDS = BigInt(Number.MAX_SAFE_INTEGER);

export type GpuTimingStatus =
  | "disabled"
  | "unavailable"
  | "recording"
  | "pending"
  | "ready"
  | "dropped"
  | "error"
  | "destroyed";

export type GpuTimingStats = {
  /** Whether timing was requested. The device must also enable timestamp-query. */
  enabled: boolean;
  available: boolean;
  frameId: number;
  /** Most recent successfully measured frame; zero until the first result. */
  completedFrameId: number;
  /** Sum of render-pass durations for frameId, or null while unavailable/pending. */
  gpuMs: number | null;
  passCount: number;
  droppedFrames: number;
  status: GpuTimingStatus;
};

type Slot = {
  queries: GPUQuerySet;
  resolve: GPUBuffer;
  readback: GPUBuffer;
  busy: boolean;
  destroyed: boolean;
};

type Frame = {
  id: number;
  passCount: number;
  queryCount: number;
  slot?: Slot;
  phase: "recording" | "resolved" | "submitted";
  copied: boolean;
  dropped: boolean;
  gpuMs: number | null;
  status: GpuTimingStatus;
};

/**
 * Optional, nonblocking render-pass timing. One frame may span several queue
 * submissions: call timestampWrites for each mask pass and the final pass, then
 * resolve on the final encoder and submitted AFTER that encoder is submitted.
 * Only the sum of pass intervals is measured, excluding CPU/submission gaps.
 *
 * Three independent query/readback slots bound retained resources. A slot is
 * reused only after its mapping has completed and the buffer has been unmapped.
 * Busy/over-capacity frames are dropped in full. An abandoned frame's already
 * submitted work is fenced before reuse; its unsubmitted encoders must be discarded.
 */
export class GpuTimer {
  readonly #device: GPUDevice;
  readonly #enabled: boolean;
  readonly #available: boolean;
  readonly #slots: Slot[] = [];
  readonly #pending = new Set<Promise<void>>();
  readonly #pendingFrames = new Set<Frame>();
  readonly #stopped: Promise<void>;
  readonly #stop: () => void;
  #frame: Frame | undefined;
  #frameId = 0;
  #completedFrameId = 0;
  #droppedFrames = 0;
  #destroyed = false;
  #lost = false;

  constructor(device: GPUDevice, enabled: boolean) {
    this.#device = device;
    this.#enabled = enabled;
    this.#available = device.features.has("timestamp-query");
    let stop!: () => void;
    this.#stopped = new Promise<void>((resolve) => {
      stop = resolve;
    });
    this.#stop = stop;
    // Device loss resolves outstanding waits even if a driver never settles a
    // mapping promise. Both promise branches are handled; timing never leaks a rejection.
    void device.lost.then(
      () => this.#deviceLost(),
      () => this.#deviceLost(),
    );
  }

  beginFrame(): void {
    const previous = this.#frame;
    if (previous && previous.phase !== "submitted" && previous.slot) {
      this.#drop(previous, "dropped");
      this.#retireAfterSubmission(previous);
    }
    this.#frame = {
      id: ++this.#frameId,
      passCount: 0,
      queryCount: 0,
      phase: "recording",
      copied: false,
      dropped: false,
      gpuMs: null,
      status: this.#destroyed
        ? "destroyed"
        : !this.#enabled
          ? "disabled"
          : !this.#available || this.#lost
            ? "unavailable"
            : "recording",
    };
  }

  timestampWrites(): GPURenderPassTimestampWrites | undefined {
    const frame = this.#frame;
    if (!frame || frame.phase !== "recording") return undefined;
    frame.passCount++;
    if (!this.#active() || frame.dropped) return undefined;
    if (frame.queryCount === PASSES_PER_FRAME * 2) {
      this.#drop(frame, "dropped");
      return undefined;
    }
    if (!frame.slot) {
      try {
        frame.slot = this.#acquire();
      } catch {
        this.#drop(frame, "error");
      }
      if (!frame.slot) {
        this.#drop(frame, frame.status === "error" ? "error" : "dropped");
        return undefined;
      }
    }
    const beginningOfPassWriteIndex = frame.queryCount;
    frame.queryCount += 2;
    return {
      querySet: frame.slot.queries,
      beginningOfPassWriteIndex,
      endOfPassWriteIndex: beginningOfPassWriteIndex + 1,
    };
  }

  /** Call after the final pass ends, before finishing/submitting its encoder. */
  resolve(encoder: GPUCommandEncoder): void {
    const frame = this.#frame;
    if (!frame || frame.phase !== "recording") return;
    frame.phase = "resolved";
    if (!this.#active()) return;
    if (!frame.dropped) frame.status = "pending";
    if (!frame.slot || !frame.queryCount) return;
    try {
      encoder.resolveQuerySet(
        frame.slot.queries,
        0,
        frame.queryCount,
        frame.slot.resolve,
        0,
      );
      encoder.copyBufferToBuffer(
        frame.slot.resolve,
        0,
        frame.slot.readback,
        0,
        frame.queryCount * QUERY_BYTES,
      );
      frame.copied = true;
    } catch {
      this.#drop(frame, "error");
    }
  }

  /** Must follow queue.submit, so mapping observes all writes to this frame's buffer. */
  submitted(): void {
    const frame = this.#frame;
    if (!frame || frame.phase !== "resolved") return;
    frame.phase = "submitted";
    if (!this.#active()) return;
    if (!frame.slot || !frame.queryCount) {
      if (!frame.dropped) this.#complete(frame, 0);
      return;
    }
    if (!frame.copied) {
      this.#retireAfterSubmission(frame);
      return;
    }
    const slot = frame.slot;
    this.#track(
      frame,
      (async () => {
        try {
          await Promise.race([
            slot.readback.mapAsync(
              GPUMapMode.READ,
              0,
              frame.queryCount * QUERY_BYTES,
            ),
            this.#stopped,
          ]);
          if (slot.destroyed || !this.#active() || frame.dropped) return;
          const values = new BigUint64Array(
            slot.readback.getMappedRange(0, frame.queryCount * QUERY_BYTES),
          );
          let nanoseconds = 0n;
          for (let index = 0; index < values.length; index += 2) {
            const start = values[index],
              end = values[index + 1];
            if (end < start)
              throw new RangeError("GPU timestamp interval is reversed.");
            nanoseconds += end - start;
            if (nanoseconds > MAX_PRECISE_NANOSECONDS)
              throw new RangeError(
                "GPU timestamp duration exceeds precise numeric range.",
              );
          }
          this.#complete(frame, Number(nanoseconds) / 1_000_000);
        } catch {
          if (!slot.destroyed) this.#drop(frame, "error");
        } finally {
          // Keep the slot busy through unmap, including rejected/invalid samples.
          if (!slot.destroyed) slot.readback.unmap();
          slot.busy = false;
        }
      })(),
    );
  }

  /** Wait only when explicitly requested, for example by a benchmark or teardown. */
  async waitForPending(): Promise<void> {
    while (this.#pending.size) await Promise.all(this.#pending);
  }

  stats(): GpuTimingStats {
    return {
      enabled: this.#enabled,
      available: this.#available,
      frameId: this.#frameId,
      completedFrameId: this.#completedFrameId,
      gpuMs: this.#frame?.gpuMs ?? null,
      passCount: this.#frame?.passCount ?? 0,
      droppedFrames: this.#droppedFrames,
      status: this.#destroyed
        ? "destroyed"
        : (this.#frame?.status ??
          (!this.#enabled
            ? "disabled"
            : this.#available && !this.#lost
              ? "recording"
              : "unavailable")),
    };
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#stop();
    if (this.#frame) {
      this.#frame.gpuMs = null;
      this.#frame.status = "destroyed";
    }
    for (const slot of this.#slots) this.#destroySlot(slot);
  }

  #active(): boolean {
    return this.#enabled && this.#available && !this.#lost && !this.#destroyed;
  }

  #acquire(): Slot | undefined {
    const idle = this.#slots.find((slot) => !slot.busy && !slot.destroyed);
    if (idle) {
      idle.busy = true;
      return idle;
    }
    if (this.#slots.length === FRAME_SLOTS) return undefined;
    let queries: GPUQuerySet | undefined,
      resolve: GPUBuffer | undefined,
      readback: GPUBuffer | undefined;
    try {
      queries = this.#device.createQuerySet({
        label: "Frame render-pass timestamps",
        type: "timestamp",
        count: PASSES_PER_FRAME * 2,
      });
      resolve = this.#device.createBuffer({
        label: "Resolved render-pass timestamps",
        size: BUFFER_BYTES,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      });
      readback = this.#device.createBuffer({
        label: "Render-pass timestamp readback",
        size: BUFFER_BYTES,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const slot = { queries, resolve, readback, busy: true, destroyed: false };
      this.#slots.push(slot);
      return slot;
    } catch (error) {
      queries?.destroy();
      resolve?.destroy();
      readback?.destroy();
      throw error;
    }
  }

  #complete(frame: Frame, gpuMs: number): void {
    this.#completedFrameId = Math.max(this.#completedFrameId, frame.id);
    frame.gpuMs = gpuMs;
    frame.status = "ready";
  }

  #drop(frame: Frame, status: "dropped" | "error"): void {
    if (!frame.dropped) this.#droppedFrames++;
    frame.dropped = true;
    frame.gpuMs = null;
    frame.status = status;
  }

  #retireAfterSubmission(frame: Frame): void {
    const slot = frame.slot;
    if (!slot || slot.destroyed) return;
    if (!frame.queryCount) {
      slot.busy = false;
      return;
    }
    this.#track(
      frame,
      (async () => {
        try {
          await Promise.race([
            this.#device.queue.onSubmittedWorkDone(),
            this.#stopped,
          ]);
        } catch {
          this.#drop(frame, "error");
        } finally {
          slot.busy = false;
        }
      })(),
    );
  }

  #track(frame: Frame, work: Promise<void>): void {
    // Also catch unexpected cleanup failures so optional instrumentation cannot
    // cause unhandled rejections or leave waitForPending permanently unsettled.
    const settled = work.catch(() => {
      if (!this.#destroyed) this.#drop(frame, "error");
    });
    this.#pending.add(settled);
    this.#pendingFrames.add(frame);
    void settled.then(() => {
      this.#pending.delete(settled);
      this.#pendingFrames.delete(frame);
    });
  }

  #destroySlot(slot: Slot): void {
    if (slot.destroyed) return;
    slot.destroyed = true;
    slot.readback.unmap();
    slot.readback.destroy();
    slot.resolve.destroy();
    slot.queries.destroy();
  }

  #deviceLost(): void {
    if (this.#lost || this.#destroyed) return;
    this.#lost = true;
    this.#stop();
    for (const frame of this.#pendingFrames) {
      if (frame.status !== "ready") this.#drop(frame, "error");
    }
    if (this.#frame) {
      if (this.#enabled && this.#available && this.#frame.status !== "ready")
        this.#drop(this.#frame, "error");
      this.#frame.gpuMs = null;
      this.#frame.status = this.#enabled ? "unavailable" : "disabled";
    }
    for (const slot of this.#slots) this.#destroySlot(slot);
  }
}
