import shader from "./shaders/slug.wgsl?raw";
import coverageShader from "./shaders/slug-coverage.wgsl?raw";
import directShader from "./shaders/slug-direct.wgsl?raw";
import { isValidVectorGraphic, vectorGraphicKey } from "./core/path";
import type { VectorGraphic } from "./core/path";
import { ResourceCache } from "./core/resource-cache";
import { prepareSlugGraphic } from "./core/slug-path";
import type { PreparedSlugPath, SlugCurve } from "./core/slug-path";
import { IDENTITY } from "./core/geometry";
import { slugDirectTransform } from "./core/slug-direct";
import type { SlugDirectTransform } from "./core/slug-direct";
import type { UiIcon, UiLayer } from "./ui";
import type { GpuTimer } from "./gpu-timer";

const CACHE_BYTE_LIMIT = 16 * 1024 * 1024;
const MAX_CURVES = 100_000;
// Curves are flattened/approximated to at most this many pixels at the mask scale.
const PIXEL_TOLERANCE = 0.125;
const DIRECT_INSTANCE_FLOATS = 20;

export type SlugRendererStats = {
  cacheHits: number;
  cacheMisses: number;
  preparedPaths: number;
  preparedCurves: number;
  geometryUploads: number;
  uploadedBytes: number;
  drawCalls: number;
  maskRenders: number;
  prepareMs: number;
  lastPrepareMs: number;
  /** CPU time allocating a mask, encoding its draws and submitting; excludes geometry preparation. */
  maskEncodeMs: number;
  lastMaskEncodeMs: number;
  /** Retained GPU buffer bytes, excluding cache bookkeeping. */
  cachedGeometryBytes: number;
  /** Retained buffers, string keys and the cache's fixed metadata allowance. */
  accountedGeometryBytes: number;
  geometryBudgetBytes: number;
  geometryEntries: number;
  geometryEvictions: number;
  transientGeometryUploads: number;
  /** Cumulative final-target draws, prepared instances and instance-buffer upload bytes. */
  directDraws: number;
  directInstances: number;
  instanceUploadedBytes: number;
};

export type SlugMask = {
  texture: GPUTexture;
  width: number;
  height: number;
  bytes: number;
};
export type SlugGeometryRequest = {
  graphic: VectorGraphic;
  pixelWidth: number;
  pixelHeight: number;
  /** Optional vectorGraphicKey(graphic), recomputed whenever the source changes. */
  sourceKey?: string;
};
export type SlugRenderer = {
  /** Protect the complete visible working set before rendering any missing masks. */
  beginFrame(requests: readonly SlugGeometryRequest[]): void;
  /** Render white source-over path coverage on the GPU. Caller owns the returned texture. */
  renderGraphic(
    graphic: VectorGraphic,
    pixelWidth: number,
    pixelHeight: number,
    padding?: number,
    sourceKey?: string,
  ): SlugMask;
  /** Prepare direct instances before the parent render pass. Previous draws must be submitted. */
  prepareDirect(
    layers: readonly UiLayer[],
    scaleX: number,
    scaleY: number,
  ): void;
  /** Draw icons for one layer; the caller supplies painter order and scissoring. */
  renderDirect(pass: GPURenderPassEncoder, layerIndex: number): void;
  stats(): SlugRendererStats;
  destroy(): void;
};
export type SlugRendererOptions = {
  directTarget?: { format: GPUTextureFormat; viewportBuffer: GPUBuffer };
  timer?: GpuTimer;
};

type PackedGraphic = {
  buffers: GPUBuffer[];
  bindGroup: GPUBindGroup;
  directBindGroup?: GPUBindGroup;
  bytes: number;
  pathCount: number;
  normalization: number;
  sourceKey: string;
  tolerance: number;
  bounds: readonly [number, number, number, number];
};

type PackedData = {
  curves: Float32Array;
  paths: ArrayBuffer;
  bands: Uint32Array;
  indices: Uint32Array;
  pathCount: number;
  curveCount: number;
  bounds: readonly [number, number, number, number];
};

type GeometryRequest = { sourceKey: string; tolerance: number; key: string };
type DirectItem = {
  icon: UiIcon;
  transform: SlugDirectTransform;
  request: GeometryRequest;
};

/** Geometry stays in local coordinates; the packed representation uses a stable em-like scale. */
function packPaths(
  paths: PreparedSlugPath[],
  graphic: VectorGraphic,
  normalization: number,
): PackedData {
  const allCurves: number[] = [];
  const headers: number[] = [];
  const indices: number[] = [];
  const pathBuffer = new ArrayBuffer(Math.max(32, paths.length * 32));
  const pathFloats = new Float32Array(pathBuffer);
  const pathInts = new Uint32Array(pathBuffer);
  let curveCount = 0;
  let pathCount = 0;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const originX = graphic.viewBox.x;
  const originY = graphic.viewBox.y;
  for (const path of paths) {
    if (
      !path.curves.length ||
      !(path.bounds.width > 0 && path.bounds.height > 0)
    )
      continue;
    curveCount += path.curves.length;
    if (curveCount > MAX_CURVES)
      throw new RangeError("Slug POC geometry exceeds 100,000 curves.");
    const curveStart = allCurves.length / 8;
    const localCurves: SlugCurve[] = path.curves.map((curve) => [
      (curve[0] - originX) / normalization,
      (curve[1] - originY) / normalization,
      (curve[2] - originX) / normalization,
      (curve[3] - originY) / normalization,
      (curve[4] - originX) / normalization,
      (curve[5] - originY) / normalization,
    ]);
    if (
      localCurves.some((curve) =>
        curve.some((value) => !Number.isFinite(Math.fround(value))),
      )
    ) {
      throw new RangeError(
        "Slug path coordinates exceed the GPU floating-point range.",
      );
    }
    for (const curve of localCurves) allCurves.push(...curve, 0, 0);
    const bounds = [
      (path.bounds.x - originX) / normalization,
      (path.bounds.y - originY) / normalization,
      path.bounds.width / normalization,
      path.bounds.height / normalization,
    ];
    if (
      bounds.some((value) => !Number.isFinite(Math.fround(value))) ||
      Math.fround(bounds[2]) <= 0 ||
      Math.fround(bounds[3]) <= 0
    ) {
      throw new RangeError(
        "Slug path bounds exceed the GPU floating-point range.",
      );
    }
    const bandCount = Math.max(
      4,
      Math.min(64, Math.ceil(Math.sqrt(path.curves.length))),
    );
    const firstBand = headers.length / 2;
    const horizontal: number[][] = Array.from({ length: bandCount }, () => []);
    const vertical: number[][] = Array.from({ length: bandCount }, () => []);
    const addToBands = (
      list: number[][],
      min: number,
      max: number,
      origin: number,
      size: number,
      curve: number,
    ) => {
      // A small overlap prevents quantization of curves exactly on a band boundary from dropping them.
      const overlap = Math.max(size * 1e-6, 1e-8);
      const start = Math.max(
        0,
        Math.min(
          bandCount - 1,
          Math.floor(((min - origin - overlap) / size) * bandCount),
        ),
      );
      const end = Math.max(
        0,
        Math.min(
          bandCount - 1,
          Math.floor(((max - origin + overlap) / size) * bandCount),
        ),
      );
      for (let band = start; band <= end; band++) list[band].push(curve);
    };
    localCurves.forEach((curve, index) => {
      const minX = Math.min(curve[0], curve[2], curve[4]);
      const maxX = Math.max(curve[0], curve[2], curve[4]);
      const minY = Math.min(curve[1], curve[3], curve[5]);
      const maxY = Math.max(curve[1], curve[3], curve[5]);
      // A ray parallel to an exactly straight segment cannot change its winding count.
      if (minY !== maxY)
        addToBands(horizontal, minY, maxY, bounds[1], bounds[3], index);
      if (minX !== maxX)
        addToBands(vertical, minX, maxX, bounds[0], bounds[2], index);
    });
    for (const [lists, axis] of [
      [horizontal, 0],
      [vertical, 1],
    ] as const) {
      for (const list of lists) {
        list.sort(
          (a, b) =>
            Math.max(
              localCurves[b][axis],
              localCurves[b][axis + 2],
              localCurves[b][axis + 4],
            ) -
            Math.max(
              localCurves[a][axis],
              localCurves[a][axis + 2],
              localCurves[a][axis + 4],
            ),
        );
        headers.push(indices.length, list.length);
        for (const index of list) indices.push(curveStart + index);
      }
    }
    const offset = pathCount * 8;
    pathFloats.set(bounds, offset);
    minX = Math.min(minX, bounds[0]);
    minY = Math.min(minY, bounds[1]);
    maxX = Math.max(maxX, bounds[0] + bounds[2]);
    maxY = Math.max(maxY, bounds[1] + bounds[3]);
    pathInts.set(
      [firstBand, bandCount, path.fillRule === "evenodd" ? 1 : 0, 0],
      offset + 4,
    );
    pathCount++;
  }
  return {
    curves: new Float32Array(
      allCurves.length ? allCurves : new Array<number>(8).fill(0),
    ),
    paths: pathBuffer.slice(0, Math.max(32, pathCount * 32)),
    bands: new Uint32Array(headers.length ? headers : [0, 0]),
    indices: new Uint32Array(indices.length ? indices : [0]),
    pathCount,
    curveCount,
    bounds: pathCount ? [minX, minY, maxX - minX, maxY - minY] : [0, 0, 0, 0],
  };
}

/** Slug is the coverage producer; tint and group opacity remain in Pigment's existing compositor. */
export async function createSlugRenderer(
  device: GPUDevice,
  cacheBudgetBytes = CACHE_BYTE_LIMIT,
  options: SlugRendererOptions = {},
): Promise<SlugRenderer> {
  if (!Number.isSafeInteger(cacheBudgetBytes) || cacheBudgetBytes < 0) {
    throw new RangeError("Invalid Slug geometry cache budget.");
  }
  const module = device.createShaderModule({
    label: "Slug path coverage",
    code: `${coverageShader}\n${shader}`,
  });
  const blend: GPUBlendComponent = {
    operation: "add",
    srcFactor: "one",
    dstFactor: "one-minus-src-alpha",
  };
  const pipeline = await device.createRenderPipelineAsync({
    label: "Slug GPU coverage mask",
    layout: "auto",
    vertex: { module, entryPoint: "vertexMain" },
    fragment: {
      module,
      entryPoint: "fragmentMain",
      targets: [
        { format: "rgba8unorm", blend: { color: blend, alpha: blend } },
      ],
    },
    primitive: { topology: "triangle-list" },
  });
  let directPipeline: GPURenderPipeline | undefined;
  let directViewport: GPUBindGroup | undefined;
  if (options.directTarget) {
    const directModule = device.createShaderModule({
      label: "Slug direct coverage",
      code: `${coverageShader}\n${directShader}`,
    });
    directPipeline = await device.createRenderPipelineAsync({
      label: "Slug direct final-target paths",
      layout: "auto",
      vertex: {
        module: directModule,
        entryPoint: "vertexMain",
        buffers: [
          {
            arrayStride: DIRECT_INSTANCE_FLOATS * 4,
            stepMode: "instance",
            attributes: Array.from({ length: 5 }, (_, index) => ({
              shaderLocation: index,
              offset: index * 16,
              format: "float32x4" as const,
            })),
          },
        ],
      },
      fragment: {
        module: directModule,
        entryPoint: "fragmentMain",
        targets: [
          {
            format: options.directTarget.format,
            blend: { color: blend, alpha: blend },
          },
        ],
      },
      primitive: { topology: "triangle-list" },
    });
    directViewport = device.createBindGroup({
      layout: directPipeline.getBindGroupLayout(0),
      entries: [
        {
          binding: 0,
          resource: { buffer: options.directTarget.viewportBuffer },
        },
      ],
    });
  }
  const viewportBuffer = device.createBuffer({
    label: "Slug mask viewport",
    size: 32,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const viewportData = new Float32Array(8);
  // The source index bounds finer-outline lookup to this graphic's scale variants.
  const sources = new Map<string, Map<number, string>>();
  let cachedGeometryBytes = 0;
  let destroyed = false;
  let directCapacity = 0;
  let directData = new Float32Array(0);
  let directInstances: GPUBuffer | undefined;
  let directFrame: PackedGraphic[] = [];
  let directRanges: { start: number; count: number }[] = [];
  let directTransient: PackedGraphic[] = [];
  const totals = {
    cacheHits: 0,
    cacheMisses: 0,
    preparedPaths: 0,
    preparedCurves: 0,
    geometryUploads: 0,
    uploadedBytes: 0,
    drawCalls: 0,
    maskRenders: 0,
    prepareMs: 0,
    lastPrepareMs: 0,
    maskEncodeMs: 0,
    lastMaskEncodeMs: 0,
    transientGeometryUploads: 0,
    directDraws: 0,
    directInstances: 0,
    instanceUploadedBytes: 0,
  };
  const release = (entry: PackedGraphic) =>
    entry.buffers.forEach((buffer) => buffer.destroy());
  const cache = new ResourceCache<PackedGraphic>(
    cacheBudgetBytes,
    (entry, key) => {
      const variants = sources.get(entry.sourceKey);
      if (variants?.get(entry.tolerance) === key)
        variants.delete(entry.tolerance);
      if (variants?.size === 0) sources.delete(entry.sourceKey);
      cachedGeometryBytes -= entry.bytes;
      // Masks are already submitted; direct draws protect their full working set.
      release(entry);
    },
  );

  function requestAtScale(
    sourceKey: string,
    pixelsPerSourceUnit: number,
  ): GeometryRequest {
    // Powers of two let multiple sizes share a prepared path with a known error bound.
    // Rotating at a fixed scale can put the computed singular value a few ULPs above a bucket boundary.
    const tolerance =
      2 **
      Math.floor(
        Math.log2(
          PIXEL_TOLERANCE / (pixelsPerSourceUnit * (1 - 4 * Number.EPSILON)),
        ),
      );
    if (!Number.isFinite(tolerance) || tolerance <= 0)
      throw new RangeError("Invalid Slug geometry scale.");
    return { sourceKey, tolerance, key: `${sourceKey}|${tolerance}` };
  }

  function geometryRequest(
    graphic: VectorGraphic,
    pixelWidth: number,
    pixelHeight: number,
    precomputedSourceKey?: string,
  ): GeometryRequest {
    if (
      ![pixelWidth, pixelHeight].every(Number.isFinite) ||
      pixelWidth <= 0 ||
      pixelHeight <= 0
    ) {
      throw new RangeError("Invalid Slug mask size.");
    }
    const sourceKey = precomputedSourceKey ?? vectorGraphicKey(graphic);
    return requestAtScale(
      sourceKey,
      Math.max(
        pixelWidth / graphic.viewBox.width,
        pixelHeight / graphic.viewBox.height,
      ),
    );
  }

  function reusableKey(
    sourceKey: string,
    tolerance: number,
  ): string | undefined {
    const variants = sources.get(sourceKey);
    const exact = variants?.get(tolerance);
    if (exact !== undefined) return exact;
    let closest = -Infinity;
    let key: string | undefined;
    // Zooming out can reuse a finer prepared outline; only increased accuracy needs rebuilding.
    if (variants) {
      for (const [candidateTolerance, candidateKey] of variants) {
        if (candidateTolerance <= tolerance && candidateTolerance > closest) {
          closest = candidateTolerance;
          key = candidateKey;
        }
      }
    }
    return key;
  }

  function protectRequests(requests: Iterable<GeometryRequest>): void {
    const protectedKeys = new Set<string>();
    for (const { sourceKey, tolerance, key } of requests) {
      const retainedKey = reusableKey(sourceKey, tolerance);
      if (retainedKey !== undefined) cache.get(retainedKey);
      protectedKeys.add(retainedKey ?? key);
    }
    // Include future admissions; do not pin unneeded zoom variants.
    cache.setProtected(protectedKeys);
  }

  function getGeometry(
    graphic: VectorGraphic,
    { sourceKey, tolerance, key }: GeometryRequest,
  ): { entry: PackedGraphic; transient: boolean } {
    const cachedKey = reusableKey(sourceKey, tolerance);
    const cached = cachedKey === undefined ? undefined : cache.get(cachedKey);
    if (cached) {
      totals.cacheHits++;
      totals.lastPrepareMs = 0;
      return { entry: cached, transient: false };
    }
    totals.cacheMisses++;
    const start = performance.now();
    const normalization = Math.max(
      graphic.viewBox.width,
      graphic.viewBox.height,
    );
    const paths = prepareSlugGraphic(graphic, tolerance);
    const packed = packPaths(paths, graphic, normalization);
    const inputs = [
      packed.curves,
      new Uint8Array(packed.paths),
      packed.bands,
      packed.indices,
    ];
    const bytes = inputs.reduce((sum, input) => sum + input.byteLength, 0);
    if (
      inputs.some(
        (input) => input.byteLength > device.limits.maxStorageBufferBindingSize,
      )
    ) {
      throw new RangeError(
        "Slug POC geometry exceeds the GPU storage buffer limit.",
      );
    }
    const buffers: GPUBuffer[] = [];
    let entry: PackedGraphic;
    try {
      for (const [index, input] of inputs.entries()) {
        const buffer = device.createBuffer({
          label: [
            "Slug curves",
            "Slug path metadata",
            "Slug bands",
            "Slug curve indices",
          ][index],
          size: input.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        buffers.push(buffer);
        device.queue.writeBuffer(buffer, 0, input);
      }
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [viewportBuffer, ...buffers].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      });
      const directBindGroup = directPipeline
        ? device.createBindGroup({
            layout: directPipeline.getBindGroupLayout(1),
            entries: buffers.map((buffer, binding) => ({
              binding,
              resource: { buffer },
            })),
          })
        : undefined;
      entry = {
        buffers,
        bindGroup,
        directBindGroup,
        bytes,
        pathCount: packed.pathCount,
        normalization,
        sourceKey,
        tolerance,
        bounds: packed.bounds,
      };
    } catch (error) {
      buffers.forEach((buffer) => buffer.destroy());
      throw error;
    }
    totals.geometryUploads++;
    totals.uploadedBytes += bytes;
    totals.preparedPaths += packed.pathCount;
    totals.preparedCurves += packed.curveCount;
    totals.lastPrepareMs = performance.now() - start;
    totals.prepareMs += totals.lastPrepareMs;
    // The cache accounts its composite key and metadata; the source index retains
    // the canonical string separately. Count that string conservatively per variant.
    if (!cache.retain(key, entry, bytes + sourceKey.length * 2)) {
      totals.transientGeometryUploads++;
      return { entry, transient: true };
    }
    let variants = sources.get(sourceKey);
    if (!variants) sources.set(sourceKey, (variants = new Map()));
    variants.set(tolerance, key);
    cachedGeometryBytes += bytes;
    return { entry, transient: false };
  }

  return {
    beginFrame(requests) {
      if (destroyed) throw new Error("Slug renderer has been destroyed.");
      protectRequests(
        requests.map(({ graphic, pixelWidth, pixelHeight, sourceKey }) =>
          geometryRequest(graphic, pixelWidth, pixelHeight, sourceKey),
        ),
      );
    },
    renderGraphic(graphic, pixelWidth, pixelHeight, padding = 2, sourceKey) {
      if (destroyed) throw new Error("Slug renderer has been destroyed.");
      if (
        ![pixelWidth, pixelHeight, padding].every(Number.isFinite) ||
        pixelWidth <= 0 ||
        pixelHeight <= 0 ||
        !Number.isInteger(padding) ||
        padding < 0
      )
        throw new RangeError("Invalid Slug mask size.");
      const width = Math.ceil(pixelWidth) + padding * 2;
      const height = Math.ceil(pixelHeight) + padding * 2;
      if (
        width > device.limits.maxTextureDimension2D ||
        height > device.limits.maxTextureDimension2D
      ) {
        throw new RangeError("Slug mask exceeds the GPU texture size limit.");
      }
      const { entry, transient } = getGeometry(
        graphic,
        geometryRequest(graphic, pixelWidth, pixelHeight, sourceKey),
      );
      const encodeStart = performance.now();
      let texture: GPUTexture | undefined;
      try {
        texture = device.createTexture({
          label: "Slug vector coverage",
          size: [width, height],
          format: "rgba8unorm",
          usage:
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.RENDER_ATTACHMENT |
            GPUTextureUsage.COPY_SRC,
        });
        viewportData.set([
          width,
          height,
          pixelWidth,
          pixelHeight,
          (pixelWidth / graphic.viewBox.width) * entry.normalization,
          (pixelHeight / graphic.viewBox.height) * entry.normalization,
          padding,
          padding,
        ]);
        if (
          viewportData.some((value) => !Number.isFinite(value)) ||
          viewportData[4] <= 0 ||
          viewportData[5] <= 0
        ) {
          throw new RangeError(
            "Slug viewport exceeds the GPU floating-point range.",
          );
        }
        device.queue.writeBuffer(viewportBuffer, 0, viewportData);
        const encoder = device.createCommandEncoder({
          label: "Slug coverage encoder",
        });
        const pass = encoder.beginRenderPass({
          label: "Slug coverage mask",
          timestampWrites: options.timer?.timestampWrites(),
          colorAttachments: [
            {
              view: texture.createView(),
              clearValue: { r: 0, g: 0, b: 0, a: 0 },
              loadOp: "clear",
              storeOp: "store",
            },
          ],
        });
        if (entry.pathCount) {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, entry.bindGroup);
          // Each path remains a separate source-over draw, preserving fill/stroke and shape order.
          for (let path = 0; path < entry.pathCount; path++)
            pass.draw(6, 1, 0, path);
        }
        pass.end();
        device.queue.submit([encoder.finish()]);
        totals.drawCalls += entry.pathCount;
        totals.maskRenders++;
        totals.lastMaskEncodeMs = performance.now() - encodeStart;
        totals.maskEncodeMs += totals.lastMaskEncodeMs;
        return { texture, width, height, bytes: width * height * 4 };
      } catch (error) {
        texture?.destroy();
        throw error;
      } finally {
        if (transient) release(entry);
      }
    },
    prepareDirect(layers, scaleX, scaleY) {
      if (destroyed) throw new Error("Slug renderer has been destroyed.");
      if (!directPipeline)
        throw new Error("Slug direct target was not configured.");
      // The parent submits a complete frame before preparing the next one.
      for (const entry of directTransient) release(entry);
      directTransient = [];
      directFrame = [];
      directRanges = [];
      const sourceKeys = new Map<VectorGraphic, string | null>();
      const uniqueRequests = new Map<string, GeometryRequest>();
      let itemCount = 0;
      const directLayers = layers.map((layer) => {
        const items: DirectItem[] = [];
        for (const icon of layer.icons) {
          if (
            ![icon.x, icon.y, icon.width, icon.height].every(Number.isFinite) ||
            icon.width <= 0 ||
            icon.height <= 0
          )
            continue;
          const graphic = icon.source.graphic;
          if (!sourceKeys.has(graphic))
            sourceKeys.set(
              graphic,
              isValidVectorGraphic(graphic) ? vectorGraphicKey(graphic) : null,
            );
          const sourceKey = sourceKeys.get(graphic);
          if (sourceKey === null || sourceKey === undefined) continue;
          const transform = slugDirectTransform(
            graphic.viewBox,
            icon,
            icon.transform ?? IDENTITY,
            scaleX,
            scaleY,
          );
          if (!transform) continue;
          const request = requestAtScale(
            sourceKey,
            transform.pixelsPerSourceUnit,
          );
          uniqueRequests.set(request.key, request);
          items.push({ icon, transform, request });
        }
        itemCount += items.length;
        return items;
      });
      protectRequests(uniqueRequests.values());
      if (itemCount > directCapacity) {
        const capacity = Math.max(itemCount, directCapacity * 2);
        const bytes = capacity * DIRECT_INSTANCE_FLOATS * 4;
        if (bytes > device.limits.maxBufferSize)
          throw new RangeError(
            "Slug direct instances exceed the GPU buffer limit.",
          );
        const buffer = device.createBuffer({
          label: "Slug direct instances",
          size: bytes,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
        directInstances?.destroy();
        directInstances = buffer;
        directCapacity = capacity;
        directData = new Float32Array(capacity * DIRECT_INSTANCE_FLOATS);
      }
      // Include transient entries: repeated instances must not prepare one outline
      // repeatedly merely because the retained budget is smaller than this frame.
      const frameGeometry = new Map<string, PackedGraphic>();
      for (const items of directLayers) {
        const start = directFrame.length;
        for (const { icon, transform, request } of items) {
          let entry = frameGeometry.get(request.key);
          if (!entry) {
            const prepared = getGeometry(icon.source.graphic, request);
            entry = prepared.entry;
            if (prepared.transient) directTransient.push(entry);
            frameGeometry.set(request.key, entry);
          }
          if (!entry.pathCount) continue;
          const [bx, by, bw, bh] = entry.bounds;
          const left = Math.max(0, bx),
            top = Math.max(0, by);
          const right = Math.min(transform.clipSize[0], bx + bw);
          const bottom = Math.min(transform.clipSize[1], by + bh);
          if (!(right > left && bottom > top)) continue;
          const { r, g, b, a } = icon.color;
          directData.set(
            [
              ...transform.basis,
              ...transform.origin,
              ...transform.clipSize,
              r,
              g,
              b,
              a,
              left,
              top,
              right - left,
              bottom - top,
              ...transform.dilation,
              entry.pathCount,
              0,
            ],
            directFrame.length * DIRECT_INSTANCE_FLOATS,
          );
          directFrame.push(entry);
        }
        directRanges.push({ start, count: directFrame.length - start });
      }
      if (directFrame.length) {
        device.queue.writeBuffer(
          directInstances!,
          0,
          directData,
          0,
          directFrame.length * DIRECT_INSTANCE_FLOATS,
        );
        totals.instanceUploadedBytes +=
          directFrame.length * DIRECT_INSTANCE_FLOATS * 4;
      }
      totals.directInstances += directFrame.length;
    },
    renderDirect(pass, layerIndex) {
      const range = directRanges[layerIndex];
      if (destroyed || !range?.count) return;
      pass.setPipeline(directPipeline!);
      pass.setBindGroup(0, directViewport!);
      pass.setVertexBuffer(0, directInstances!);
      for (
        let index = range.start;
        index < range.start + range.count;
        index++
      ) {
        pass.setBindGroup(1, directFrame[index].directBindGroup!);
        pass.draw(6, 1, 0, index);
      }
      totals.directDraws += range.count;
      totals.drawCalls += range.count;
    },
    stats: () => ({
      ...totals,
      cachedGeometryBytes,
      accountedGeometryBytes: cache.accountedBytes,
      geometryBudgetBytes: cacheBudgetBytes,
      geometryEntries: cache.size,
      geometryEvictions: cache.evictions,
    }),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cache.clear();
      cache.setProtected([]);
      for (const entry of directTransient) release(entry);
      directTransient = [];
      directFrame = [];
      directRanges = [];
      directInstances?.destroy();
      viewportBuffer.destroy();
    },
  };
}
