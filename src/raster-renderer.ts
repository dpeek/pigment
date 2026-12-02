import shader from './raster.wgsl?raw';
import type { UiIcon, TextLabel, UiLayer } from './ui';
import { isValidVectorGraphic, vectorGraphicKey } from './core/path';
import { paintVectorGraphic } from './path-raster';
import { IDENTITY, transformPoint } from './core/geometry';
import type { Affine2D } from './core/geometry';
import { clearFontMetrics, measureFontBox } from './text-metrics';

const CACHE_LIMIT = 128;
// Enlarged editable icons can be megabytes each; entry count alone is not a memory bound.
const CACHE_BYTE_LIMIT = 32 * 1024 * 1024;
// A large text run still fits in the cache with space for padding and other layers.
const MAX_TEXT_PIXELS = 4 * 1024 * 1024;
const MAX_DOCUMENT_ICON_SIDE = 2048;
const FLOATS_PER_QUAD = 12;
const BYTES_PER_QUAD = FLOATS_PER_QUAD * Float32Array.BYTES_PER_ELEMENT;
const PADDING = 2;

type RasterizedImage = {
  kind: 'text' | 'icon';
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
  { kind: 'text'; value: TextLabel } | { kind: 'icon'; value: UiIcon }
);

/** Document assets reuse coverage across camera zooms within the same resolution bucket. */
function rasterScale(t: Affine2D | undefined, scaleX: number, scaleY: number) {
  if (!t) return { scaleX, scaleY };
  return {
    scaleX: 2 ** Math.ceil(Math.log2(Math.hypot(t.a * scaleX, t.b * scaleY))),
    scaleY: 2 ** Math.ceil(Math.log2(Math.hypot(t.c * scaleX, t.d * scaleY))),
  };
}

export type RasterRenderer = {
  /** Rasterize changed assets and upload all instance data before encoding a pass. */
  prepare(layers: readonly UiLayer[], scaleX: number, scaleY: number): void;
  /** Draw a prepared layer; its caller owns the scissor and painter order. */
  render(pass: GPURenderPassEncoder, layerIndex: number): void;
  destroy(): void;
};

/** Browser-rasterized text and editable paths share a tinted coverage cache. */
export async function createRasterRenderer(
  device: GPUDevice, format: GPUTextureFormat, viewportBuffer: GPUBuffer,
): Promise<RasterRenderer> {
  const canvas = new OffscreenCanvas(1, 1);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas2D is unavailable for rasterizing text and icons.');
  const module = device.createShaderModule({ label: 'Cached raster shader', code: shader });
  const sourceOver: GPUBlendComponent = {
    operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha',
  };
  const pipeline = await device.createRenderPipelineAsync({
    label: 'Cached text and vector icons',
    layout: 'auto',
    vertex: {
      module, entryPoint: 'vertexMain',
      buffers: [{
        arrayStride: BYTES_PER_QUAD,
        stepMode: 'instance',
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x4' },
          { shaderLocation: 1, offset: 16, format: 'float32x4' },
          { shaderLocation: 2, offset: 32, format: 'float32x4' },
        ],
      }],
    },
    fragment: {
      module, entryPoint: 'fragmentMain',
      targets: [{ format, blend: { color: sourceOver, alpha: sourceOver } }],
    },
    primitive: { topology: 'triangle-list' },
  });
  const viewport = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: viewportBuffer } }],
  });
  const sampler = device.createSampler({
    minFilter: 'linear', magFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
  });

  const cache = new Map<string, RasterizedImage>();
  let cachedBytes = 0;
  let transient: RasterizedImage[] = [];
  let frame: RasterizedImage[] = [];
  let ranges: { start: number; count: number }[] = [];
  let capacity = 0;
  let data = new Float32Array(0);
  let instances: GPUBuffer | undefined;
  let destroyed = false;
  let fontsChanged = false;
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  const invalidateFonts = () => { clearFontMetrics(); fontsChanged = true; };
  fonts?.addEventListener('loadingdone', invalidateFonts);
  fonts?.addEventListener('loadingerror', invalidateFonts);

  function clearCache(textOnly = false): void {
    for (const [key, raster] of cache) {
      if (textOnly && raster.kind !== 'text') continue;
      raster.texture.destroy();
      cachedBytes -= raster.bytes;
      cache.delete(key);
    }
  }

  function resizeCanvas(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height)
      || width > device.limits.maxTextureDimension2D || height > device.limits.maxTextureDimension2D) {
      throw new Error('Raster asset exceeds the maximum GPU texture size.');
    }
    // Resizing clears the bitmap and resets the drawing state between producers.
    canvas.width = width;
    canvas.height = height;
  }

  function rasterize(item: RasterItem): RasterizedImage {
    let { scaleX, scaleY } = item;
    let advance = 0;
    let left: number;
    let top: number;
    if (item.kind === 'text') {
      const label = item.value;
      context!.font = label.font;
      context!.textAlign = 'left';
      context!.textBaseline = 'alphabetic';
      const metrics = context!.measureText(label.text);
      advance = metrics.width;
      // Long pasted lines and large type still fit in one coverage texture.
      // Only its resolution changes. Layout and placement stay in local units.
      const inkWidth = Math.max(1, metrics.actualBoundingBoxRight + metrics.actualBoundingBoxLeft);
      const inkHeight = Math.max(1, metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent);
      const limit = device.limits.maxTextureDimension2D - 2 * PADDING - 2;
      scaleX = Math.min(scaleX, limit / inkWidth);
      scaleY = Math.min(scaleY, limit / inkHeight);
      const reduction = Math.min(1, Math.sqrt(MAX_TEXT_PIXELS / (inkWidth * scaleX * inkHeight * scaleY)));
      scaleX *= reduction;
      scaleY *= reduction;
      // Round outward in backing pixels, preserving overhangs and antialiasing padding.
      left = Math.floor(-metrics.actualBoundingBoxLeft * scaleX) - PADDING;
      top = Math.floor(-metrics.actualBoundingBoxAscent * scaleY) - PADDING;
      const right = Math.ceil(metrics.actualBoundingBoxRight * scaleX) + PADDING;
      const bottom = Math.ceil(metrics.actualBoundingBoxDescent * scaleY) + PADDING;
      resizeCanvas(Math.max(1, right - left), Math.max(1, bottom - top));
      context!.font = label.font;
      context!.textAlign = 'left';
      context!.textBaseline = 'alphabetic';
      context!.fillStyle = 'white';
      context!.setTransform(scaleX, 0, 0, scaleY, -left, -top);
      context!.fillText(label.text, 0, 0);
    } else {
      const icon = item.value;
      // Large document views retain their local dimensions when their texture reaches the limit.
      const limit = Math.min(device.limits.maxTextureDimension2D, icon.transform ? MAX_DOCUMENT_ICON_SIDE : Infinity) - 2 * PADDING;
      scaleX = Math.min(scaleX, limit / icon.width);
      scaleY = Math.min(scaleY, limit / icon.height);
      const pixelWidth = icon.width * scaleX;
      const pixelHeight = icon.height * scaleY;
      left = top = -PADDING;
      resizeCanvas(Math.ceil(pixelWidth) + PADDING * 2, Math.ceil(pixelHeight) + PADDING * 2);
      paintVectorGraphic(context!, icon.source.graphic,
        { x: PADDING, y: PADDING, width: pixelWidth, height: pixelHeight });
    }

    const texture = device.createTexture({
      label: item.kind === 'text' ? `Text: ${item.value.text}` : 'Vector icon coverage',
      size: [canvas.width, canvas.height],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    try {
      device.queue.copyExternalImageToTexture(
        { source: canvas }, { texture, premultipliedAlpha: true }, [canvas.width, canvas.height],
      );
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(1),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: sampler },
        ],
      });
      return {
        kind: item.kind, texture, bindGroup, advance,
        left: left / scaleX, top: top / scaleY + (item.kind === 'text' ? measureFontBox(item.value.font).capHeight / 2 : 0),
        width: canvas.width / scaleX, height: canvas.height / scaleY,
        bytes: canvas.width * canvas.height * 4,
      };
    } catch (error) {
      texture.destroy();
      throw error;
    }
  }

  return {
    prepare(layers, scaleX, scaleY) {
      if (destroyed) return;
      // The preceding frame has been submitted before its transient textures retire.
      for (const raster of transient) raster.texture.destroy();
      transient = [];
      frame = [];
      ranges = [];
      if (fontsChanged) { clearCache(true); fontsChanged = false; }
      if (!(scaleX > 0 && scaleY > 0 && Number.isFinite(scaleX) && Number.isFinite(scaleY))) return;

      // Preserve layer order while sharing one upload and cache across the frame.
      const items: RasterItem[] = [];
      for (const layer of layers) {
        const start = items.length;
        for (const icon of layer.icons) {
          if (!(icon.width > 0 && icon.height > 0)
            || ![icon.x, icon.y, icon.width, icon.height].every(Number.isFinite)) continue;
          const source = icon.source;
          if (!isValidVectorGraphic(source.graphic)) continue;
          const { scaleX: sx, scaleY: sy } = rasterScale(icon.transform, scaleX, scaleY);
          if (!(sx > 0 && sy > 0) || !Number.isFinite(sx) || !Number.isFinite(sy)) continue;
          items.push({ kind: 'icon', value: icon, scaleX: sx, scaleY: sy,
            // Tint/placement are instance data. Geometry, stroke style, and backing
            // resolution determine coverage; editing any of them invalidates it.
            key: JSON.stringify(['icon', vectorGraphicKey(source.graphic),
              icon.width, icon.height, sx, sy]) });
        }
        for (const label of layer.labels) {
          if (!label.text || !Number.isFinite(label.x) || !Number.isFinite(label.y)) continue;
          const { scaleX: sx, scaleY: sy } = rasterScale(label.transform, scaleX, scaleY);
          if (!(sx > 0 && sy > 0) || !Number.isFinite(sx) || !Number.isFinite(sy)) continue;
          items.push({ kind: 'text', value: label, scaleX: sx, scaleY: sy,
            key: JSON.stringify(['text', label.font, label.text, sx, sy]) });
        }
        ranges.push({ start, count: items.length - start });
      }
      if (items.length > capacity) {
        capacity = Math.max(items.length, capacity * 2);
        data = new Float32Array(capacity * FLOATS_PER_QUAD);
        instances?.destroy();
        instances = device.createBuffer({
          label: 'Raster asset instances', size: data.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      const protectedKeys = new Set(items.map((item) => item.key));
      const frameCache = new Map<string, RasterizedImage>();
      for (const item of items) {
        const { key, value } = item;
        let raster = frameCache.get(key) ?? cache.get(key);
        if (!raster) {
          raster = rasterize(item);
          if (raster.bytes <= CACHE_BYTE_LIMIT) {
            for (const [oldKey, oldRaster] of cache) {
              if (cache.size < CACHE_LIMIT && cachedBytes + raster.bytes <= CACHE_BYTE_LIMIT) break;
              if (protectedKeys.has(oldKey)) continue;
              oldRaster.texture.destroy();
              cachedBytes -= oldRaster.bytes;
              cache.delete(oldKey);
            }
          }
          if (cache.size < CACHE_LIMIT && cachedBytes + raster.bytes <= CACHE_BYTE_LIMIT) {
            cache.set(key, raster);
            cachedBytes += raster.bytes;
          }
          else transient.push(raster);
        } else if (cache.has(key)) {
          // Insertion order tracks least-recently-used assets.
          cache.delete(key);
          cache.set(key, raster);
        }
        frameCache.set(key, raster);
        const anchorX = value.x - (item.kind === 'text' && item.value.align === 'center' ? raster.advance / 2 : 0);
        const transform = value.transform ?? IDENTITY;
        const origin = transformPoint(transform, { x: anchorX + raster.left, y: value.y + raster.top });
        const { r, g, b, a } = value.color;
        data.set([
          origin.x, origin.y, raster.width, raster.height,
          r, g, b, a, transform.a, transform.b, transform.c, transform.d,
        ], frame.length * FLOATS_PER_QUAD);
        frame.push(raster);
      }
      if (frame.length) {
        device.queue.writeBuffer(instances!, 0, data, 0, frame.length * FLOATS_PER_QUAD);
      }
    },
    render(pass, layerIndex) {
      const range = ranges[layerIndex];
      if (destroyed || !range?.count) return;
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, viewport);
      pass.setVertexBuffer(0, instances!);
      for (let index = range.start; index < range.start + range.count; index++) {
        pass.setBindGroup(1, frame[index].bindGroup);
        pass.draw(6, 1, 0, index);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      fonts?.removeEventListener('loadingdone', invalidateFonts);
      fonts?.removeEventListener('loadingerror', invalidateFonts);
      clearCache();
      for (const raster of transient) raster.texture.destroy();
      transient = [];
      frame = [];
      ranges = [];
      instances?.destroy();
      canvas.width = canvas.height = 1;
    },
  };
}
