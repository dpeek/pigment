import shader from "./raster.wgsl?raw";
import type { UiIcon, TextLabel, UiLayer } from "./ui";
import { isValidVectorGraphic, vectorGraphicKey } from "./core/path";
import { paintVectorGraphic } from "./path-raster";
import { IDENTITY, transformPoint } from "./core/geometry";
import type { Affine2D } from "./core/geometry";
import { clearFontMetrics, measureFontBox } from "./text-metrics";
import { createSlugRenderer } from "./slug-renderer";
import type { SlugGeometryRequest, SlugRendererStats } from "./slug-renderer";
import { ResourceCache } from "./core/resource-cache";
import type { GpuTimer } from "./gpu-timer";

// Enlarged editable icons can be megabytes each; entry count alone is not a memory bound.
const CACHE_BYTE_LIMIT = 32 * 1024 * 1024;
// A large text run still fits in the cache with space for padding and other layers.
const MAX_TEXT_PIXELS = 4 * 1024 * 1024;
const MAX_DOCUMENT_ICON_SIDE = 2048;
const FLOATS_PER_QUAD = 12;
const BYTES_PER_QUAD = FLOATS_PER_QUAD * Float32Array.BYTES_PER_ELEMENT;
const PADDING = 2;

type RasterizedImage = {
  kind: "text" | "icon";
  texture: GPUTexture;
  bindGroup: GPUBindGroup;
  advance: number;
  left: number;
  top: number;
  width: number;
  height: number;
  bytes: number;
};

type RasterItem = { key: string; scaleX: number; scaleY: number } & (
  | { kind: "text"; value: TextLabel }
  | {
      kind: "icon";
      value: UiIcon;
      sourceKey: string;
      pixelWidth: number;
      pixelHeight: number;
    }
);

export type PathBackend = "canvas" | "slug" | "slug-direct";
export type RasterCacheOptions = {
  /** Retained coverage payload, keys and estimated entry metadata. Zero disables retention. */
  rasterCacheBytes?: number;
  /** Retained Slug geometry payload, keys and estimated entry metadata. */
  slugGeometryCacheBytes?: number;
};
export type RasterStats = {
  /** Per-frame counters. Uploads count source pixels and instance bytes, not GPU-only writes. */
  cacheHits: number;
  cacheMisses: number;
  iconMasks: number;
  textMasks: number;
  uploadedBytes: number;
  preparationMs: number;
  /** GPU coverage payload only; accounted bytes also include cache keys and metadata. */
  cachedBytes: number;
  cacheAccountedBytes: number;
  cacheBudgetBytes: number;
  cacheEntries: number;
  /** Cumulative pressure-driven evictions; excludes explicit invalidation. */
  cacheEvictions: number;
  /** Masks kept alive for this frame but not retained for later frames. */
  transientBytes: number;
  transientMasks: number;
};

/** Document assets reuse coverage across camera zooms within the same resolution bucket. */
function rasterScale(
  t: Affine2D | undefined,
  scaleX: number,
  scaleY: number,
  kind: "icon" | "text",
) {
  if (!t) return { scaleX, scaleY };
  const x = Math.hypot(t.a * scaleX, t.b * scaleY);
  const y = Math.hypot(t.c * scaleX, t.d * scaleY);
  // Trigonometric roundoff at a bucket boundary must not double the mask size.
  const epsilon = 4 * Number.EPSILON;
  if (
    kind === "icon" &&
    Math.abs(x - scaleX) <= epsilon * scaleX &&
    Math.abs(y - scaleY) <= epsilon * scaleY
  ) {
    // A rotation at native density can share the untransformed icon's exact DPR.
    return { scaleX, scaleY };
  }
  return {
    scaleX: 2 ** Math.ceil(Math.log2(x * (1 - epsilon))),
    scaleY: 2 ** Math.ceil(Math.log2(y * (1 - epsilon))),
  };
}

export type RasterRenderer = {
  /** Rasterize changed assets and upload all instance data before encoding a pass. */
  prepare(layers: readonly UiLayer[], scaleX: number, scaleY: number): void;
  /** Draw a prepared layer; its caller owns the scissor and painter order. */
  render(pass: GPURenderPassEncoder, layerIndex: number): void;
  getStats(): { raster: RasterStats; slug?: SlugRendererStats };
  destroy(): void;
};

/** Browser text and cached paths share coverage; direct paths draw in the final pass. */
export async function createRasterRenderer(
  device: GPUDevice,
  format: GPUTextureFormat,
  viewportBuffer: GPUBuffer,
  pathBackend: PathBackend = "slug-direct",
  options: RasterCacheOptions = {},
  timer?: GpuTimer,
): Promise<RasterRenderer> {
  const cacheBudgetBytes = options.rasterCacheBytes ?? CACHE_BYTE_LIMIT;
  const cache = new ResourceCache<RasterizedImage>(cacheBudgetBytes, (raster) =>
    raster.texture.destroy(),
  );
  const direct = pathBackend === "slug-direct";
  const slug =
    pathBackend !== "canvas"
      ? await createSlugRenderer(device, options.slugGeometryCacheBytes, {
          directTarget: direct ? { format, viewportBuffer } : undefined,
          timer,
        })
      : undefined;
  // A paths-only Slug scene never constructs a browser rasterizer.
  let canvas: OffscreenCanvas | undefined;
  let context: OffscreenCanvasRenderingContext2D | undefined;
  function browserContext(): OffscreenCanvasRenderingContext2D {
    if (!context) {
      canvas = new OffscreenCanvas(1, 1);
      context = canvas.getContext("2d") ?? undefined;
      if (!context)
        throw new Error(
          "Canvas2D is unavailable for browser text and reference paths.",
        );
    }
    return context;
  }
  const stats: RasterStats = {
    cacheHits: 0,
    cacheMisses: 0,
    iconMasks: 0,
    textMasks: 0,
    uploadedBytes: 0,
    preparationMs: 0,
    cachedBytes: 0,
    cacheAccountedBytes: 0,
    cacheBudgetBytes,
    cacheEntries: 0,
    cacheEvictions: 0,
    transientBytes: 0,
    transientMasks: 0,
  };
  const module = device.createShaderModule({
    label: "Cached raster shader",
    code: shader,
  });
  const sourceOver: GPUBlendComponent = {
    operation: "add",
    srcFactor: "one",
    dstFactor: "one-minus-src-alpha",
  };
  const pipeline = await device.createRenderPipelineAsync({
    label: "Cached text and vector icons",
    layout: "auto",
    vertex: {
      module,
      entryPoint: "vertexMain",
      buffers: [
        {
          arrayStride: BYTES_PER_QUAD,
          stepMode: "instance",
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x4" },
            { shaderLocation: 1, offset: 16, format: "float32x4" },
            { shaderLocation: 2, offset: 32, format: "float32x4" },
          ],
        },
      ],
    },
    fragment: {
      module,
      entryPoint: "fragmentMain",
      targets: [{ format, blend: { color: sourceOver, alpha: sourceOver } }],
    },
    primitive: { topology: "triangle-list" },
  });
  const viewport = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: viewportBuffer } }],
  });
  const sampler = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });

  let transient: RasterizedImage[] = [];
  let frame: RasterizedImage[] = [];
  let ranges: { start: number; count: number }[] = [];
  let capacity = 0;
  let data = new Float32Array(0);
  let instances: GPUBuffer | undefined;
  let destroyed = false;
  let fontsChanged = false;
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  const invalidateFonts = () => {
    clearFontMetrics();
    fontsChanged = true;
  };
  fonts?.addEventListener("loadingdone", invalidateFonts);
  fonts?.addEventListener("loadingerror", invalidateFonts);

  function clearCache(textOnly = false): void {
    if (textOnly) cache.clear((raster) => raster.kind === "text");
    else cache.clear();
  }

  function resizeCanvas(width: number, height: number): void {
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width > device.limits.maxTextureDimension2D ||
      height > device.limits.maxTextureDimension2D
    ) {
      throw new Error("Raster asset exceeds the maximum GPU texture size.");
    }
    // Resizing clears the bitmap and resets the drawing state between producers.
    browserContext();
    canvas!.width = width;
    canvas!.height = height;
  }

  function rasterize(item: RasterItem): RasterizedImage {
    let { scaleX, scaleY } = item;
    let advance = 0;
    let left: number;
    let top: number;
    let texture: GPUTexture | undefined;
    let textureWidth = 0,
      textureHeight = 0;
    if (item.kind === "text") {
      stats.textMasks++;
      browserContext();
      const label = item.value;
      context!.font = label.font;
      context!.textAlign = "left";
      context!.textBaseline = "alphabetic";
      const metrics = context!.measureText(label.text);
      advance = metrics.width;
      // Long pasted lines and large type still fit in one coverage texture.
      // Only its resolution changes. Layout and placement stay in local units.
      const inkWidth = Math.max(
        1,
        metrics.actualBoundingBoxRight + metrics.actualBoundingBoxLeft,
      );
      const inkHeight = Math.max(
        1,
        metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent,
      );
      const limit = device.limits.maxTextureDimension2D - 2 * PADDING - 2;
      scaleX = Math.min(scaleX, limit / inkWidth);
      scaleY = Math.min(scaleY, limit / inkHeight);
      const reduction = Math.min(
        1,
        Math.sqrt(MAX_TEXT_PIXELS / (inkWidth * scaleX * inkHeight * scaleY)),
      );
      scaleX *= reduction;
      scaleY *= reduction;
      // Round outward in backing pixels, preserving overhangs and antialiasing padding.
      left = Math.floor(-metrics.actualBoundingBoxLeft * scaleX) - PADDING;
      top = Math.floor(-metrics.actualBoundingBoxAscent * scaleY) - PADDING;
      const right =
        Math.ceil(metrics.actualBoundingBoxRight * scaleX) + PADDING;
      const bottom =
        Math.ceil(metrics.actualBoundingBoxDescent * scaleY) + PADDING;
      resizeCanvas(Math.max(1, right - left), Math.max(1, bottom - top));
      context!.font = label.font;
      context!.textAlign = "left";
      context!.textBaseline = "alphabetic";
      context!.fillStyle = "white";
      context!.setTransform(scaleX, 0, 0, scaleY, -left, -top);
      context!.fillText(label.text, 0, 0);
    } else {
      stats.iconMasks++;
      const icon = item.value;
      const { pixelWidth, pixelHeight } = item;
      left = top = -PADDING;
      textureWidth = Math.ceil(pixelWidth) + PADDING * 2;
      textureHeight = Math.ceil(pixelHeight) + PADDING * 2;
      if (slug) {
        // White components accumulate before tinting, preserving compound-icon opacity.
        texture = slug.renderGraphic(
          icon.source.graphic,
          pixelWidth,
          pixelHeight,
          PADDING,
          item.sourceKey,
        ).texture;
      } else {
        resizeCanvas(textureWidth, textureHeight);
        paintVectorGraphic(context!, icon.source.graphic, {
          x: PADDING,
          y: PADDING,
          width: pixelWidth,
          height: pixelHeight,
        });
      }
    }

    if (!texture) {
      textureWidth = canvas!.width;
      textureHeight = canvas!.height;
      texture = device.createTexture({
        label:
          item.kind === "text"
            ? `Text: ${item.value.text}`
            : "Vector icon coverage",
        size: [textureWidth, textureHeight],
        format: "rgba8unorm",
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      try {
        device.queue.copyExternalImageToTexture(
          { source: canvas! },
          { texture, premultipliedAlpha: true },
          [textureWidth, textureHeight],
        );
        stats.uploadedBytes += textureWidth * textureHeight * 4;
      } catch (error) {
        texture.destroy();
        throw error;
      }
    }
    try {
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(1),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: sampler },
        ],
      });
      return {
        kind: item.kind,
        texture,
        bindGroup,
        advance,
        left: left / scaleX,
        top:
          top / scaleY +
          (item.kind === "text"
            ? measureFontBox(item.value.font).capHeight / 2
            : 0),
        width: textureWidth / scaleX,
        height: textureHeight / scaleY,
        bytes: textureWidth * textureHeight * 4,
      };
    } catch (error) {
      texture.destroy();
      throw error;
    }
  }

  return {
    prepare(layers, scaleX, scaleY) {
      if (destroyed) return;
      const started = performance.now();
      Object.assign(stats, {
        cacheHits: 0,
        cacheMisses: 0,
        iconMasks: 0,
        textMasks: 0,
        uploadedBytes: 0,
        preparationMs: 0,
        transientBytes: 0,
        transientMasks: 0,
      });
      // The preceding frame has been submitted before its transient textures retire.
      for (const raster of transient) raster.texture.destroy();
      transient = [];
      frame = [];
      ranges = [];
      if (fontsChanged) {
        clearCache(true);
        fontsChanged = false;
      }
      if (!(
        scaleX > 0 &&
        scaleY > 0 &&
        Number.isFinite(scaleX) &&
        Number.isFinite(scaleY)
      )) {
        if (direct) slug!.prepareDirect([], 1, 1);
        return;
      }
      if (direct) slug!.prepareDirect(layers, scaleX, scaleY);

      // Preserve layer order while sharing one upload and cache across the frame.
      const items: RasterItem[] = [];
      const graphicKeys = new Map<UiIcon["source"]["graphic"], string | null>();
      for (const layer of layers) {
        const start = items.length;
        for (const icon of layer.icons) {
          if (direct) continue;
          if (
            !(icon.width > 0 && icon.height > 0) ||
            ![icon.x, icon.y, icon.width, icon.height].every(Number.isFinite)
          )
            continue;
          const source = icon.source;
          if (!graphicKeys.has(source.graphic)) {
            graphicKeys.set(
              source.graphic,
              isValidVectorGraphic(source.graphic)
                ? vectorGraphicKey(source.graphic)
                : null,
            );
          }
          const graphicKey = graphicKeys.get(source.graphic);
          if (!graphicKey) continue;
          let { scaleX: sx, scaleY: sy } = rasterScale(
            icon.transform,
            scaleX,
            scaleY,
            "icon",
          );
          if (
            !(sx > 0 && sy > 0) ||
            !Number.isFinite(sx) ||
            !Number.isFinite(sy)
          )
            continue;
          // Key and protect the actual bounded mask resolution. Both producers
          // retain the same document-icon cap; scale beyond it reuses that mask.
          const limit =
            Math.min(
              device.limits.maxTextureDimension2D,
              icon.transform ? MAX_DOCUMENT_ICON_SIDE : Infinity,
            ) -
            2 * PADDING;
          // Clamp pixels directly. Multiplying width * (limit / width) can round
          // above the integer limit and allocate an extra row/column after ceil.
          const pixelWidth = Math.min(icon.width * sx, limit);
          const pixelHeight = Math.min(icon.height * sy, limit);
          sx = pixelWidth / icon.width;
          sy = pixelHeight / icon.height;
          if (!(
            pixelWidth > 0 &&
            pixelHeight > 0 &&
            Number.isFinite(sx) &&
            Number.isFinite(sy)
          ))
            continue;
          items.push({
            kind: "icon",
            value: icon,
            sourceKey: graphicKey,
            pixelWidth,
            pixelHeight,
            scaleX: sx,
            scaleY: sy,
            // Tint/placement are instance data. Geometry, stroke style, and backing
            // resolution determine coverage; editing any of them invalidates it.
            key: JSON.stringify([
              "icon",
              graphicKey,
              icon.width,
              icon.height,
              pixelWidth,
              pixelHeight,
            ]),
          });
        }
        for (const label of layer.labels) {
          if (
            !label.text ||
            !Number.isFinite(label.x) ||
            !Number.isFinite(label.y)
          )
            continue;
          const { scaleX: sx, scaleY: sy } = rasterScale(
            label.transform,
            scaleX,
            scaleY,
            "text",
          );
          if (
            !(sx > 0 && sy > 0) ||
            !Number.isFinite(sx) ||
            !Number.isFinite(sy)
          )
            continue;
          items.push({
            kind: "text",
            value: label,
            scaleX: sx,
            scaleY: sy,
            key: JSON.stringify(["text", label.font, label.text, sx, sy]),
          });
        }
        ranges.push({ start, count: items.length - start });
      }
      if (items.length > capacity) {
        capacity = Math.max(items.length, capacity * 2);
        data = new Float32Array(capacity * FLOATS_PER_QUAD);
        instances?.destroy();
        instances = device.createBuffer({
          label: "Raster asset instances",
          size: data.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      // Pin the complete submitted working set before admitting any misses. An
      // early new item must not evict a cached item drawn later in this frame.
      cache.setProtected(items.map((item) => item.key));
      if (slug && !direct) {
        // Repeated instances need one protection lookup per unique mask, not one
        // per draw. This prepass also includes masks already resident in the cache.
        const requests = new Map<string, SlugGeometryRequest>();
        for (const item of items)
          if (item.kind === "icon" && !requests.has(item.key)) {
            requests.set(item.key, {
              graphic: item.value.source.graphic,
              sourceKey: item.sourceKey,
              pixelWidth: item.pixelWidth,
              pixelHeight: item.pixelHeight,
            });
          }
        slug.beginFrame([...requests.values()]);
      }
      const frameCache = new Map<string, RasterizedImage>();
      for (const item of items) {
        const { key, value } = item;
        let raster = frameCache.get(key) ?? cache.get(key);
        if (!raster) {
          stats.cacheMisses++;
          raster = rasterize(item);
          if (!cache.retain(key, raster, raster.bytes)) {
            transient.push(raster);
            stats.transientBytes += raster.bytes;
            stats.transientMasks++;
          }
        } else {
          stats.cacheHits++;
        }
        frameCache.set(key, raster);
        const anchorX =
          value.x -
          (item.kind === "text" && item.value.align === "center"
            ? raster.advance / 2
            : 0);
        const transform = value.transform ?? IDENTITY;
        const origin = transformPoint(transform, {
          x: anchorX + raster.left,
          y: value.y + raster.top,
        });
        const { r, g, b, a } = value.color;
        data.set(
          [
            origin.x,
            origin.y,
            raster.width,
            raster.height,
            r,
            g,
            b,
            a,
            transform.a,
            transform.b,
            transform.c,
            transform.d,
          ],
          frame.length * FLOATS_PER_QUAD,
        );
        frame.push(raster);
      }
      if (frame.length) {
        device.queue.writeBuffer(
          instances!,
          0,
          data,
          0,
          frame.length * FLOATS_PER_QUAD,
        );
        stats.uploadedBytes += frame.length * BYTES_PER_QUAD;
      }
      stats.preparationMs = performance.now() - started;
    },
    render(pass, layerIndex) {
      if (destroyed) return;
      if (direct) slug!.renderDirect(pass, layerIndex);
      const range = ranges[layerIndex];
      if (!range?.count) return;
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, viewport);
      pass.setVertexBuffer(0, instances!);
      for (
        let index = range.start;
        index < range.start + range.count;
        index++
      ) {
        pass.setBindGroup(1, frame[index].bindGroup);
        pass.draw(6, 1, 0, index);
      }
    },
    getStats() {
      return {
        raster: {
          ...stats,
          cachedBytes: cache.payloadBytes,
          cacheAccountedBytes: cache.accountedBytes,
          cacheEntries: cache.size,
          cacheEvictions: cache.evictions,
        },
        slug: slug?.stats(),
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      fonts?.removeEventListener("loadingdone", invalidateFonts);
      fonts?.removeEventListener("loadingerror", invalidateFonts);
      clearCache();
      for (const raster of transient) raster.texture.destroy();
      transient = [];
      frame = [];
      ranges = [];
      instances?.destroy();
      slug?.destroy();
      if (canvas) canvas.width = canvas.height = 1;
    },
  };
}
