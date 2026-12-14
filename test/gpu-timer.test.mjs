import test from "node:test";
import assert from "node:assert/strict";
import { GpuTimer } from "../src/gpu-timer.ts";

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function mockGpu(t, { feature = true, enabled = true } = {}) {
  const globals = {
    GPUBufferUsage: { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 },
    GPUMapMode: { READ: 1 },
  };
  const previous = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() =>
    previous.forEach(([key, descriptor]) => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }),
  );
  const lost = deferred(),
    querySets = [],
    buffers = [],
    maps = [],
    fences = [];
  let serial = 0;
  const device = {
    features: new Set(feature ? ["timestamp-query"] : []),
    lost: lost.promise,
    createQuerySet(descriptor) {
      assert.ok(descriptor.count <= 4096);
      const queries = {
        descriptor,
        values: new BigUint64Array(descriptor.count),
        destroyed: 0,
        destroy() {
          this.destroyed++;
        },
      };
      querySets.push(queries);
      return queries;
    },
    createBuffer(descriptor) {
      const buffer = {
        descriptor,
        data: new ArrayBuffer(descriptor.size),
        destroyed: 0,
        state: "unmapped",
        unmaps: 0,
        copiedAt: 0,
        ticket: undefined,
        mapAsync(mode, offset, size) {
          assert.equal(
            this.state,
            "unmapped",
            "a buffer cannot be mapped twice concurrently",
          );
          assert.equal(mode, GPUMapMode.READ);
          assert.equal(offset, 0);
          assert.ok(size > 0 && size <= descriptor.size && size % 16 === 0);
          assert.ok(
            this.copiedAt > 0,
            "mapping starts after the copy command is submitted",
          );
          this.state = "pending";
          this.ticket = deferred();
          maps.push(this);
          return this.ticket.promise;
        },
        getMappedRange(offset, size) {
          assert.equal(this.state, "mapped");
          return this.data.slice(offset, offset + size);
        },
        unmap() {
          this.unmaps++;
          this.state = "unmapped";
        },
        // Deliberately leave pending mock mappings unresolved on destroy. The
        // timer must still settle its own wait on loss/destruction.
        destroy() {
          this.destroyed++;
          this.state = "destroyed";
        },
      };
      buffers.push(buffer);
      return buffer;
    },
    queue: {
      submit(encoders) {
        serial++;
        for (const encoder of encoders)
          for (const command of encoder.commands) command();
      },
      onSubmittedWorkDone() {
        const fence = deferred();
        fences.push(fence);
        return fence.promise;
      },
    },
  };
  const encoder = () => ({
    commands: [],
    resolveCalls: 0,
    copyCalls: 0,
    pass(writes, start, end) {
      if (writes)
        this.commands.push(() => {
          assert.equal(writes.querySet.destroyed, 0);
          writes.querySet.values[writes.beginningOfPassWriteIndex] = start;
          writes.querySet.values[writes.endOfPassWriteIndex] = end;
        });
    },
    resolveQuerySet(queries, first, count, target, offset) {
      this.resolveCalls++;
      assert.equal(
        offset % 256,
        0,
        "query resolve offset respects WebGPU alignment",
      );
      this.commands.push(() =>
        new BigUint64Array(target.data, offset, count).set(
          queries.values.subarray(first, first + count),
        ),
      );
    },
    copyBufferToBuffer(source, sourceOffset, target, targetOffset, size) {
      this.copyCalls++;
      this.commands.push(() => {
        new Uint8Array(target.data, targetOffset, size).set(
          new Uint8Array(source.data, sourceOffset, size),
        );
        target.copiedAt = serial;
      });
    },
  });
  const timer = new GpuTimer(device, enabled);
  t.after(() => timer.destroy());
  function finishFrame(commandEncoder) {
    timer.resolve(commandEncoder);
    device.queue.submit([commandEncoder]);
    timer.submitted();
  }
  function frame(start = 0n, end = 1_000_000n) {
    timer.beginFrame();
    const commandEncoder = encoder(),
      writes = timer.timestampWrites();
    commandEncoder.pass(writes, start, end);
    finishFrame(commandEncoder);
    return { writes, encoder: commandEncoder, readback: maps.at(-1) };
  }
  const completeMap = (buffer) => {
    buffer.state = "mapped";
    buffer.ticket.resolve();
  };
  const rejectMap = (buffer) => {
    buffer.state = "unmapped";
    buffer.ticket.reject(new Error("Driver map failed"));
  };
  return {
    timer,
    device,
    lost,
    querySets,
    buffers,
    maps,
    fences,
    encoder,
    finishFrame,
    frame,
    completeMap,
    rejectMap,
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

for (const options of [
  { feature: true, enabled: false },
  { feature: false, enabled: true },
]) {
  test(`${options.feature ? "disabled" : "unsupported"} timing allocates no GPU resources`, async (t) => {
    const gpu = mockGpu(t, options);
    const result = gpu.frame();
    assert.equal(result.writes, undefined);
    assert.equal(result.encoder.resolveCalls, 0);
    assert.equal(gpu.querySets.length, 0);
    assert.equal(gpu.buffers.length, 0);
    assert.equal(gpu.maps.length, 0);
    assert.equal(gpu.fences.length, 0);
    await gpu.timer.waitForPending();
    assert.deepEqual(gpu.timer.stats(), {
      enabled: options.enabled,
      available: options.feature,
      frameId: 1,
      completedFrameId: 0,
      gpuMs: null,
      passCount: 1,
      droppedFrames: 0,
      status: options.enabled ? "unavailable" : "disabled",
    });
  });
}

test("sums mask and final pass intervals across submissions, excluding gaps", async (t) => {
  const gpu = mockGpu(t);
  const { timer } = gpu;
  timer.beginFrame();
  const first = gpu.encoder(),
    second = gpu.encoder(),
    final = gpu.encoder();
  const writes = [
    timer.timestampWrites(),
    timer.timestampWrites(),
    timer.timestampWrites(),
  ];
  assert.deepEqual(
    writes.map((write) => [
      write.beginningOfPassWriteIndex,
      write.endOfPassWriteIndex,
    ]),
    [
      [0, 1],
      [2, 3],
      [4, 5],
    ],
  );
  assert.ok(writes.every((write) => write.querySet === writes[0].querySet));
  first.pass(writes[0], 100_000n, 1_000_000n);
  second.pass(writes[1], 5_000_000n, 5_500_000n);
  final.pass(writes[2], 10_000_000n, 12_000_000n);
  gpu.device.queue.submit([first]);
  gpu.device.queue.submit([second]);
  timer.resolve(final);
  assert.equal(
    gpu.maps.length,
    0,
    "resolve records commands without starting an early map",
  );
  gpu.device.queue.submit([final]);
  timer.submitted();
  assert.equal(gpu.maps.length, 1);
  assert.equal(timer.stats().gpuMs, null);
  assert.equal(timer.stats().status, "pending");
  let settled = false;
  const waiting = timer.waitForPending().then(() => {
    settled = true;
  });
  await flush();
  assert.equal(settled, false, "waitForPending observes the pending readback");
  gpu.completeMap(gpu.maps[0]);
  await waiting;
  assert.deepEqual(timer.stats(), {
    enabled: true,
    available: true,
    frameId: 1,
    completedFrameId: 1,
    gpuMs: 3.4,
    passCount: 3,
    droppedFrames: 0,
    status: "ready",
  });
  assert.equal(gpu.maps[0].unmaps, 1);
  assert.equal(gpu.maps[0].state, "unmapped");
  assert.deepEqual(
    gpu.buffers.map((buffer) => buffer.descriptor.usage),
    [3, 12],
  );
});

test("three in-flight slots stay bounded and old completions never masquerade as the current frame", async (t) => {
  const gpu = mockGpu(t);
  const first = gpu.frame(),
    second = gpu.frame(),
    third = gpu.frame();
  const dropped = gpu.frame();
  assert.equal(dropped.writes, undefined);
  assert.equal(gpu.querySets.length, 3);
  assert.equal(gpu.buffers.length, 6);
  assert.equal(gpu.maps.length, 3);
  assert.equal(gpu.timer.stats().status, "dropped");
  assert.equal(gpu.timer.stats().droppedFrames, 1);

  gpu.completeMap(second.readback);
  await flush();
  assert.equal(gpu.timer.stats().completedFrameId, 2);
  assert.equal(gpu.timer.stats().frameId, 4);
  assert.equal(gpu.timer.stats().gpuMs, null);
  const fifth = gpu.frame(100_000_000n, 102_000_000n);
  assert.equal(
    fifth.writes.querySet,
    second.writes.querySet,
    "only the completed, unmapped slot is reused",
  );
  assert.equal(fifth.writes.beginningOfPassWriteIndex, 0);
  assert.equal(gpu.querySets.length, 3);
  gpu.completeMap(first.readback);
  await flush();
  assert.equal(
    gpu.timer.stats().completedFrameId,
    2,
    "older results cannot move the completed ID backwards",
  );
  assert.equal(gpu.timer.stats().gpuMs, null);
  gpu.completeMap(third.readback);
  gpu.completeMap(fifth.readback);
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().completedFrameId, 5);
  assert.equal(gpu.timer.stats().gpuMs, 2);
  assert.equal(gpu.timer.stats().droppedFrames, 1);
  gpu.timer.beginFrame();
  assert.equal(
    gpu.timer.stats().gpuMs,
    null,
    "beginFrame clears the previous completed duration",
  );
});

test("pass capacity exhaustion drops the entire sample and releases its slot", async (t) => {
  const gpu = mockGpu(t);
  gpu.timer.beginFrame();
  const encoder = gpu.encoder();
  for (let index = 0; index < 2048; index++) {
    const writes = gpu.timer.timestampWrites();
    assert.ok(writes);
    encoder.pass(writes, 1n, 2n);
  }
  assert.equal(gpu.timer.timestampWrites(), undefined);
  assert.equal(gpu.timer.timestampWrites(), undefined);
  gpu.finishFrame(encoder);
  assert.equal(gpu.timer.stats().passCount, 2050);
  assert.equal(
    gpu.timer.stats().droppedFrames,
    1,
    "one capacity overflow counts once per frame",
  );
  gpu.completeMap(gpu.maps[0]);
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().status, "dropped");
  assert.equal(
    gpu.timer.stats().gpuMs,
    null,
    "a partial sum must never be reported",
  );
  assert.equal(gpu.timer.stats().completedFrameId, 0);
  const next = gpu.frame();
  assert.equal(gpu.querySets.length, 1);
  gpu.completeMap(next.readback);
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().gpuMs, 1);
});

test("empty frames and coarse equal timestamps are valid zero-duration samples", async (t) => {
  const gpu = mockGpu(t);
  gpu.timer.beginFrame();
  gpu.finishFrame(gpu.encoder());
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().gpuMs, 0);
  assert.equal(gpu.timer.stats().passCount, 0);
  assert.equal(gpu.timer.stats().completedFrameId, 1);
  assert.equal(gpu.querySets.length, 0, "empty frames need no GPU allocation");
  const sample = gpu.frame(0n, 0n);
  gpu.completeMap(sample.readback);
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().gpuMs, 0);
  assert.equal(gpu.timer.stats().status, "ready");
});

test("invalid elapsed timestamps are rejected without losing precision on large clock values", async (t) => {
  const gpu = mockGpu(t);
  let rejected = 0;
  for (const [start, end] of [
    [20n, 10n],
    [-1n, 10n],
    [0n, BigInt(Number.MAX_SAFE_INTEGER) + 1n],
  ]) {
    const sample = gpu.frame(start, end);
    gpu.completeMap(sample.readback);
    await gpu.timer.waitForPending();
    assert.equal(gpu.timer.stats().gpuMs, null);
    assert.equal(gpu.timer.stats().status, "error");
    assert.equal(gpu.timer.stats().droppedFrames, ++rejected);
    assert.equal(gpu.timer.stats().completedFrameId, 0);
  }
  const largeClock = 1n << 62n;
  const valid = gpu.frame(largeClock, largeClock + 1_000n);
  gpu.completeMap(valid.readback);
  await gpu.timer.waitForPending();
  assert.equal(
    gpu.timer.stats().gpuMs,
    0.001,
    "subtract integer timestamps before conversion to Number",
  );
  assert.equal(
    gpu.querySets.length,
    1,
    "failed samples still unmap and free their slots",
  );
});

test("mapping failures settle without rejection and permit the slot to be reused", async (t) => {
  const gpu = mockGpu(t);
  const first = gpu.frame();
  gpu.rejectMap(first.readback);
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().status, "error");
  assert.equal(gpu.timer.stats().gpuMs, null);
  assert.equal(gpu.timer.stats().droppedFrames, 1);
  assert.equal(first.readback.unmaps, 1);
  const next = gpu.frame();
  assert.equal(next.writes.querySet, first.writes.querySet);
  gpu.completeMap(next.readback);
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().status, "ready");
});

test("abandoned early mask submissions are fenced before query reuse", async (t) => {
  const gpu = mockGpu(t);
  gpu.timer.beginFrame();
  const early = gpu.encoder(),
    writes = gpu.timer.timestampWrites();
  early.pass(writes, 0n, 20n);
  gpu.device.queue.submit([early]);
  const next = gpu.frame();
  assert.equal(gpu.fences.length, 1);
  assert.notEqual(next.writes.querySet, writes.querySet);
  assert.equal(gpu.timer.stats().droppedFrames, 1);
  gpu.completeMap(next.readback);
  gpu.fences[0].resolve();
  await gpu.timer.waitForPending();
  const third = gpu.frame();
  assert.equal(third.writes.querySet, writes.querySet);
  gpu.completeMap(third.readback);
  await gpu.timer.waitForPending();
});

test("encoding errors use a submission fence and do not report a partial duration", async (t) => {
  const gpu = mockGpu(t);
  gpu.timer.beginFrame();
  const encoder = gpu.encoder(),
    writes = gpu.timer.timestampWrites();
  encoder.pass(writes, 1n, 10n);
  encoder.copyBufferToBuffer = () => {
    throw new Error("Copy encoding failed");
  };
  gpu.finishFrame(encoder);
  assert.equal(gpu.maps.length, 0);
  assert.equal(gpu.fences.length, 1);
  assert.equal(gpu.timer.stats().status, "error");
  gpu.fences[0].resolve();
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().gpuMs, null);
  const next = gpu.frame();
  assert.equal(next.writes.querySet, writes.querySet);
  gpu.completeMap(next.readback);
  await gpu.timer.waitForPending();
});

test("device loss settles stuck mappings, destroys resources once, and disables further sampling", async (t) => {
  const gpu = mockGpu(t);
  gpu.frame();
  gpu.frame();
  gpu.lost.resolve({ reason: "unknown", message: "Test loss" });
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().status, "unavailable");
  assert.equal(gpu.timer.stats().gpuMs, null);
  assert.equal(
    gpu.timer.stats().droppedFrames,
    2,
    "every in-flight frame is counted once",
  );
  assert.ok(
    [...gpu.querySets, ...gpu.buffers].every(
      (resource) => resource.destroyed === 1,
    ),
  );
  const next = gpu.frame();
  assert.equal(next.writes, undefined);
  assert.equal(gpu.querySets.length, 2);
  gpu.timer.destroy();
  gpu.timer.destroy();
  assert.ok(
    [...gpu.querySets, ...gpu.buffers].every(
      (resource) => resource.destroyed === 1,
    ),
  );
});

test("device loss after a completed measurement does not count it as dropped", async (t) => {
  const gpu = mockGpu(t);
  const sample = gpu.frame();
  gpu.completeMap(sample.readback);
  await gpu.timer.waitForPending();
  gpu.lost.resolve({ reason: "unknown", message: "Later loss" });
  await flush();
  assert.equal(gpu.timer.stats().droppedFrames, 0);
  assert.equal(gpu.timer.stats().completedFrameId, 1);
  assert.equal(gpu.timer.stats().gpuMs, null);
  assert.equal(gpu.timer.stats().status, "unavailable");
});

test("destroy cancels stuck readbacks and is idempotent", async (t) => {
  const gpu = mockGpu(t);
  gpu.frame();
  gpu.frame();
  gpu.timer.destroy();
  gpu.timer.destroy();
  await gpu.timer.waitForPending();
  assert.equal(gpu.timer.stats().status, "destroyed");
  assert.equal(gpu.timer.stats().gpuMs, null);
  assert.ok(
    [...gpu.querySets, ...gpu.buffers].every(
      (resource) => resource.destroyed === 1,
    ),
  );
  assert.equal(gpu.timer.timestampWrites(), undefined);
  gpu.lost.resolve({ reason: "destroyed", message: "Already destroyed" });
  await flush();
  assert.ok(
    [...gpu.querySets, ...gpu.buffers].every(
      (resource) => resource.destroyed === 1,
    ),
  );
});
