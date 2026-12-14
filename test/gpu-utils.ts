export const ABSOLUTE_TOLERANCE = 1e-5;
export const RELATIVE_TOLERANCE = 1e-5;

export type GpuSuite = {
  name: string;
  names: string[];
  shader: string;
  entryPoint: string;
  inputs: Float32Array;
  components: string[];
  /** Evaluate the CPU reference using values from the already-quantized inputs. */
  reference(index: number): number[];
};

export type GpuResult = {
  name: string;
  cases: number;
  maxError: number;
  failures: string[];
};

/** Execute one actual GPU compute suite and compare the readback with its reference. */
export async function runGpuSuite(
  device: GPUDevice,
  suite: GpuSuite,
): Promise<GpuResult> {
  const resources: GPUBuffer[] = [];
  let scopeOpen = true;
  let uncapturedError: GPUError | undefined;
  const onError = (event: GPUUncapturedErrorEvent) => {
    uncapturedError = event.error;
  };
  device.addEventListener("uncapturederror", onError);
  device.pushErrorScope("validation");

  try {
    const input = device.createBuffer({
      size: suite.inputs.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    resources.push(input);
    const byteLength =
      suite.names.length *
      suite.components.length *
      Float32Array.BYTES_PER_ELEMENT;
    const output = device.createBuffer({
      size: byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    resources.push(output);
    const readback = device.createBuffer({
      size: byteLength,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    resources.push(readback);
    device.queue.writeBuffer(input, 0, suite.inputs);

    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: suite.shader }),
        entryPoint: suite.entryPoint,
      },
    });
    const bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: input } },
        { binding: 1, resource: { buffer: output } },
      ],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindings);
    pass.dispatchWorkgroups(Math.ceil(suite.names.length / 64));
    pass.end();
    encoder.copyBufferToBuffer(output, 0, readback, 0, byteLength);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const actual = new Float32Array(readback.getMappedRange().slice(0));
    readback.unmap();
    const validationError = await device.popErrorScope();
    scopeOpen = false;
    if (validationError) throw new Error(validationError.message);
    if (uncapturedError) throw new Error(uncapturedError.message);

    const result: GpuResult = {
      name: suite.name,
      cases: suite.names.length,
      maxError: 0,
      failures: [],
    };
    suite.names.forEach((name, index) => {
      const expected = suite.reference(index);
      if (expected.length !== suite.components.length)
        throw new Error("Invalid reference result size");
      suite.components.forEach((component, offset) => {
        const reference = expected[offset];
        const observed = actual[index * suite.components.length + offset];
        const error = Math.abs(observed - reference);
        const tolerance =
          ABSOLUTE_TOLERANCE + RELATIVE_TOLERANCE * Math.abs(reference);
        if (Number.isFinite(error))
          result.maxError = Math.max(result.maxError, error);
        if (
          !Number.isFinite(observed) ||
          !Number.isFinite(reference) ||
          error > tolerance
        ) {
          result.failures.push(
            `${name}, case ${index}, ${component}: CPU ${reference}, GPU ${observed}, error ${error}, limit ${tolerance}`,
          );
        }
      });
    });
    return result;
  } finally {
    if (scopeOpen) await device.popErrorScope().catch(() => undefined);
    device.removeEventListener("uncapturederror", onError);
    for (const buffer of resources) buffer.destroy();
  }
}
