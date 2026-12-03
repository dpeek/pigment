import shader from './rect.wgsl?raw';
import affineShader from './shaders/affine.wgsl?raw';
import paintShader from './shaders/paint.wgsl?raw';
import shapesShader from './shaders/shapes.wgsl?raw';
import strokeShader from './shaders/stroke.wgsl?raw';
import glassShader from './shaders/glass.wgsl?raw';
import { IDENTITY, compose, intersectRects, invert, transformBounds } from './core/geometry';
import type { Affine2D } from './core/geometry';
import { cameraTransform, DEFAULT_CAMERA } from './core/camera';
import type { Camera } from './core/camera';
import type { Paint } from './core/paint';
import type { Color } from './core/color';
import type { Stroke } from './core/stroke';
import type { DropShadow, Scene } from './scene';
import { iconCatalog } from './icons/index.ts';
import type { TextLabel, UiIcon, UiLayer, UiOverlay, UiRect } from './ui';
import { UI_SHADOWS, uiLayers } from './ui';
import { clipToScissor } from './ui/clipping';
import { createRasterRenderer } from './raster-renderer';
import type { PathBackend, RasterCacheOptions, RasterRenderer } from './raster-renderer';
import { layoutText } from './text-layout';
import { GpuTimer } from './gpu-timer';
import { resolveScene } from './editor/scene-tree';

// GPU vertex-buffer ABI: bounds, fill paint (two RGBA stops + gradient endpoints),
// affine basis, translation, radius + stroke width, stroke paint, blur + opacity,
// checkerboard, fill/stroke glass parameters (enabled, refraction, blur),
// and fill/stroke optics (bevel width, magnification, dispersion, specular).
// Solid paints use identical stops and a zero-length line; absent paints are zeroed.
// Core geometry types stay independent of this packed representation.
const FLOATS_PER_RECT = 55;
const BYTES_PER_RECT = FLOATS_PER_RECT * Float32Array.BYTES_PER_ELEMENT;
const OPAQUE_SURFACE: Paint = { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } };

function shadowFor(rect: UiRect): DropShadow | undefined {
  if (rect.shadow) return UI_SHADOWS[rect.shadow];
  return rect.dropShadow?.enabled === false ? undefined : rect.dropShadow;
}

function instanceCount(rectangles: readonly UiRect[]): number {
  return rectangles.reduce((count, rect) => count + (shadowFor(rect) ? 2 : 1), 0);
}

function hasGlass(rect: UiRect): boolean {
  return (rect.fillEnabled !== false && rect.fill?.type === 'liquid-glass' && rect.fill.color.a > 0)
    || (rect.strokeEnabled !== false && !!rect.stroke && rect.stroke.width > 0
      && rect.stroke.paint.type === 'liquid-glass' && rect.stroke.paint.color.a > 0);
}

/** A batch draws rectangles, then icons, then text. Start another when document order requires it. */
export function documentLayers(scene: Scene, camera: Camera, width: number, height: number): UiLayer[] {
  const newLayer = (): { rectangles: UiRect[]; icons: UiIcon[]; labels: TextLabel[] } => ({ rectangles: [], icons: [], labels: [] });
  let layer = newLayer();
  layer.rectangles.push({ type: 'rect', id: 'background', x: 0, y: 0, width, height, fill: scene.background });
  const layers: UiLayer[] = [layer];
  const viewport = { x: -2, y: -2, width: width + 4, height: height + 4 };
  const documentToScreen = cameraTransform(camera);
  for (const { world: node } of resolveScene(scene)) {
    // Frames define an editing boundary, without painting or clipping their contents.
    if (node.type === 'frame') continue;
    const transform = compose(documentToScreen, node.transform ?? IDENTITY);
    if (node.type !== 'rect' && (node.fillEnabled === false || node.fill.color.a === 0)) continue;
    if (node.type === 'icon' && !intersectRects(transformBounds(transform, node), viewport)) continue;
    if ((node.type === 'rect' && (layer.icons.length || layer.labels.length)) || (node.type === 'icon' && layer.labels.length)) {
      layer = newLayer();
      layers.push(layer);
    }
    if (node.type === 'rect') {
      layer.rectangles.push({ ...node, transform });
    } else if (node.type === 'icon') {
      layer.icons.push({ source: iconCatalog[node.iconId], x: node.x, y: node.y, width: node.width, height: node.height,
        color: node.fill.color, transform });
    } else {
      const inverse = invert(transform);
      if (!inverse) continue;
      // Skip offscreen lines of long pasted text before allocating coverage textures.
      const visible = transformBounds(inverse, viewport);
      visible.x -= node.x;
      visible.y -= node.y;
      const { runs, font } = layoutText(node);
      for (const run of runs) {
        if (!intersectRects(run.ink, visible)) continue;
        layer.labels.push({ text: run.text, font, x: node.x + run.x, y: node.y + run.y,
          color: node.fill.color, transform });
      }
    }
  }
  return layers;
}

export type Renderer = {
  render(scene: Scene, overlay?: UiOverlay, camera?: Camera): void;
  /** CPU submission time excludes asynchronous GPU execution. */
  getStats(): ReturnType<RasterRenderer['getStats']> & {
    pathBackend: PathBackend; frameCpuMs: number; gpuTiming: ReturnType<GpuTimer['stats']>;
  };
  whenIdle(): Promise<void>;
  destroy(): void;
};

export type RendererOptions = RasterCacheOptions & {
  /** Icons use direct vector coverage by default; browser text is unchanged. */
  pathBackend?: PathBackend;
  /** Fixed backing scale for deterministic comparisons; otherwise follows the display. */
  pixelRatio?: number;
  /** Opt in to asynchronous timestamp queries when the adapter supports them. */
  gpuTiming?: boolean;
};

export async function createRenderer(
  canvas: HTMLCanvasElement,
  onError: (error: Error) => void,
  options: RendererOptions = {},
): Promise<Renderer> {
  if (options.pixelRatio !== undefined && (!Number.isFinite(options.pixelRatio) || options.pixelRatio <= 0)) {
    throw new RangeError('Renderer pixel ratio must be positive and finite.');
  }
  for (const budget of [options.rasterCacheBytes, options.slugGeometryCacheBytes]) {
    if (budget !== undefined && (!Number.isSafeInteger(budget) || budget < 0)) {
      throw new RangeError('Renderer cache budgets must be nonnegative safe integers.');
    }
  }
  if (!navigator.gpu) throw new Error('WebGPU is unavailable in this browser.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('No WebGPU adapter is available.');

  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('Unable to create a WebGPU canvas context.');
  const device = await adapter.requestDevice({
    requiredFeatures: options.gpuTiming && adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
  });
  const format = navigator.gpu.getPreferredCanvasFormat();
  const module = device.createShaderModule({
    label: 'Rectangle shader',
    code: `${affineShader}\n${paintShader}\n${shapesShader}\n${strokeShader}\n${shader}\n${glassShader}`,
  });
  const sourceOver: GPUBlendComponent = {
    operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha',
  };

  const vertexBuffers: GPUVertexBufferLayout[] = [{
    arrayStride: BYTES_PER_RECT,
    stepMode: 'instance',
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x4' },
      { shaderLocation: 1, offset: 16, format: 'float32x4' },
      { shaderLocation: 2, offset: 32, format: 'float32x4' },
      { shaderLocation: 3, offset: 48, format: 'float32x4' },
      { shaderLocation: 4, offset: 64, format: 'float32x4' },
      { shaderLocation: 5, offset: 80, format: 'float32x2' },
      { shaderLocation: 6, offset: 88, format: 'float32x2' },
      { shaderLocation: 7, offset: 96, format: 'float32x4' },
      { shaderLocation: 8, offset: 112, format: 'float32x4' },
      { shaderLocation: 9, offset: 128, format: 'float32x4' },
      { shaderLocation: 10, offset: 144, format: 'float32x2' },
      { shaderLocation: 11, offset: 152, format: 'float32x3' },
      { shaderLocation: 12, offset: 164, format: 'float32x3' },
      { shaderLocation: 13, offset: 176, format: 'float32x3' },
      { shaderLocation: 14, offset: 188, format: 'float32x4' },
      { shaderLocation: 15, offset: 204, format: 'float32x4' },
    ],
  }];
  const viewportLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
  ] });
  const backdropLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
  ] });
  const pipeline = await device.createRenderPipelineAsync({
    label: 'Painted rectangles',
    layout: device.createPipelineLayout({ bindGroupLayouts: [viewportLayout] }),
    vertex: { module, entryPoint: 'vertexMain', buffers: vertexBuffers },
    fragment: {
      module,
      entryPoint: 'fragmentMain',
      targets: [{ format, blend: { color: sourceOver, alpha: sourceOver } }],
    },
    primitive: { topology: 'triangle-list' },
  });
  const glassPipeline = await device.createRenderPipelineAsync({
    label: 'Liquid glass rectangles',
    layout: device.createPipelineLayout({ bindGroupLayouts: [viewportLayout, backdropLayout] }),
    vertex: { module, entryPoint: 'vertexMain', buffers: vertexBuffers },
    fragment: { module, entryPoint: 'glassFragment', targets: [{ format, blend: { color: sourceOver, alpha: sourceOver } }] },
    primitive: { topology: 'triangle-list' },
  });
  const backdropSampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  let backdropTexture: GPUTexture | undefined;
  let backdropBindings: GPUBindGroup | undefined;

  function prepareBackdrop(width: number, height: number): void {
    if (backdropTexture?.width === width && backdropTexture.height === height) return;
    backdropTexture?.destroy();
    backdropTexture = device.createTexture({
      label: 'Liquid glass backdrop', size: [width, height], format,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
    });
    backdropBindings = device.createBindGroup({ layout: backdropLayout, entries: [
      { binding: 0, resource: backdropTexture.createView() },
      { binding: 1, resource: backdropSampler },
    ] });
  }

  const viewportData = new Float32Array(4);
  const viewportBuffer = device.createBuffer({
    label: 'Logical viewport size and backing scale',
    size: viewportData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const bindGroup = device.createBindGroup({
    layout: viewportLayout,
    entries: [{ binding: 0, resource: { buffer: viewportBuffer } }],
  });
  const pathBackend = options.pathBackend ?? 'slug-direct';
  const timer = new GpuTimer(device, options.gpuTiming ?? false);
  const rasterRenderer = await createRasterRenderer(device, format, viewportBuffer, pathBackend, options, timer);
  let frameCpuMs = 0;

  let capacity = 0;
  let instanceData = new Float32Array(0);
  let instanceBuffer: GPUBuffer | undefined;
  let destroyed = false;

  device.lost.then((info) => {
    if (!destroyed && info.reason !== 'destroyed') {
      onError(new Error(`GPU device lost: ${info.message}`));
    }
  });
  device.addEventListener('uncapturederror', (event) => {
    if (!destroyed) onError(new Error(event.error.message));
  });
  context.configure({ device, format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });

  function writePaint(offset: number, paint?: Paint, tint?: Color): void {
    if (!paint) {
      instanceData.fill(0, offset, offset + 12);
      return;
    }
    const color0 = paint.type === 'linear-gradient' ? paint.colors[0] : paint.color;
    const color1 = paint.type === 'linear-gradient' ? paint.colors[1] : paint.color;
    const rgb0 = tint ?? color0, rgb1 = tint ?? color1;
    const start = paint.type === 'linear-gradient' ? paint.start : { x: 0, y: 0 };
    const end = paint.type === 'linear-gradient' ? paint.end : { x: 0, y: 0 };
    instanceData.set(
      [
        rgb0.r, rgb0.g, rgb0.b, color0.a,
        rgb1.r, rgb1.g, rgb1.b, color1.a,
        start.x, start.y, end.x, end.y,
      ],
      offset,
    );
  }

  function writeGlass(offset: number, opticsOffset: number, paint?: Paint): void {
    const glass = paint?.type === 'liquid-glass' ? paint : undefined;
    const finite = (value: number | undefined, fallback: number, minimum = 0, maximum = 1_000_000) =>
      Number.isFinite(value) ? Math.max(minimum, Math.min(maximum, value!)) : fallback;
    instanceData.set(glass ? [1, finite(glass.refraction, 12), finite(glass.blur, 1.5)] : [0, 0, 0], offset);
    instanceData.set(glass ? [finite(glass.bevelWidth, 0.18, 0.02, 0.5), finite(glass.magnification, 1, 1, 2),
      finite(glass.dispersion, 0.035, 0, 0.25), finite(glass.specular, 1, 0, 2)] : [0, 1, 0, 0], opticsOffset);
  }

  function writeRect(
    index: number, x: number, y: number, width: number, height: number,
    fill: Paint | undefined, transform: Affine2D = IDENTITY, cornerRadius = 0,
    stroke?: Stroke, shadow?: DropShadow, checkerboard?: UiRect['checkerboard'],
  ): void {
    const offset = index * FLOATS_PER_RECT;
    const { a, b, c, d, tx, ty } = transform;
    instanceData.set([x, y, width, height], offset);
    const shadowColor = shadow?.color;
    writePaint(offset + 4, fill, shadowColor);
    instanceData.set([a, b, c, d, tx, ty, cornerRadius, stroke?.width ?? 0], offset + 16);
    writePaint(offset + 24, stroke?.paint, shadowColor);
    instanceData[offset + 36] = shadow?.blur ?? 0;
    instanceData[offset + 37] = shadowColor?.a ?? 1;
    instanceData[offset + 38] = checkerboard?.cellSize ?? 0;
    instanceData[offset + 39] = checkerboard?.light ?? 0;
    instanceData[offset + 40] = checkerboard?.dark ?? 0;
    // Shadows use the glass opacity as a silhouette, never the refracted backdrop.
    writeGlass(offset + 41, offset + 47, shadow ? undefined : fill);
    writeGlass(offset + 44, offset + 51, shadow ? undefined : stroke?.paint);
  }

  function writeNode(index: number, rect: UiRect, transform: Affine2D): number {
    const fill = rect.fillEnabled === false ? undefined : rect.fill;
    const stroke = rect.strokeEnabled === false ? undefined : rect.stroke;
    const shadow = shadowFor(rect);
    if (shadow) {
      // UI presets cast from the panel bounds. Document effects follow the painted silhouette.
      writeRect(index++, rect.x + shadow.offsetX, rect.y + shadow.offsetY, rect.width, rect.height,
        rect.shadow ? OPAQUE_SURFACE : fill, transform, rect.cornerRadius, rect.shadow ? undefined : stroke, shadow);
    }
    writeRect(index, rect.x, rect.y, rect.width, rect.height, fill, transform, rect.cornerRadius, stroke, undefined, rect.checkerboard);
    return index + 1;
  }

  return {
    render(scene, overlay, camera = DEFAULT_CAMERA) {
      if (destroyed) return;
      const frameStarted = performance.now();
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width === 0 || height === 0) return;

      const limit = device.limits.maxTextureDimension2D;
      const pixelRatio = options.pixelRatio ?? devicePixelRatio;
      const pixelWidth = Math.max(1, Math.min(limit, Math.round(width * pixelRatio)));
      const pixelHeight = Math.max(1, Math.min(limit, Math.round(height * pixelRatio)));
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

      const ordered = documentLayers(scene, camera, width, height);
      if (overlay) ordered.push(...uiLayers(overlay));
      const layers = ordered.flatMap((layer) => {
        const scissor = clipToScissor(layer.clip, width, height, pixelWidth, pixelHeight);
        if (!scissor) return [];
        const instances = instanceCount(layer.rectangles);
        return [{ layer, scissor, instances }];
      });
      const count = layers.reduce((total, layer) => total + layer.instances, 0);
      if (layers.some(({ layer }) => layer.rectangles.some(hasGlass))) prepareBackdrop(pixelWidth, pixelHeight);
      if (count > capacity) {
        capacity = Math.max(count, capacity * 2);
        instanceData = new Float32Array(capacity * FLOATS_PER_RECT);
        instanceBuffer?.destroy();
        instanceBuffer = device.createBuffer({
          label: 'Rectangle instances',
          size: instanceData.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }

      let nextInstance = 0;
      for (const { layer } of layers) {
        for (const rect of layer.rectangles) {
          nextInstance = writeNode(nextInstance, rect, rect.transform ?? IDENTITY);
        }
      }
      device.queue.writeBuffer(instanceBuffer!, 0, instanceData, 0, count * FLOATS_PER_RECT);
      viewportData.set([width, height, pixelWidth / width, pixelHeight / height]);
      device.queue.writeBuffer(viewportBuffer, 0, viewportData);
      timer.beginFrame();
      rasterRenderer.prepare(
        layers.map(({ layer }) => layer), pixelWidth / width, pixelHeight / height,
      );

      const encoder = device.createCommandEncoder();
      const target = context.getCurrentTexture();
      const view = target.createView();
      const beginPass = (loadOp: GPULoadOp) => encoder.beginRenderPass({
        timestampWrites: timer.timestampWrites(),
        colorAttachments: [{
          view,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp,
          storeOp: 'store',
        }],
      });
      let pass = beginPass('clear');
      let rectStart = 0;
      layers.forEach(({ layer, scissor, instances }, index) => {
        // Each layer restores its own clip, including the full viewport when absent.
        pass.setScissorRect(scissor.x, scissor.y, scissor.width, scissor.height);
        const drawRectangles = (start: number, count: number) => {
          if (!count) return;
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, bindGroup);
          pass.setVertexBuffer(0, instanceBuffer!);
          pass.draw(6, count, 0, start);
        };
        let cursor = rectStart;
        let batchStart = cursor;
        for (const rect of layer.rectangles) {
          if (shadowFor(rect)) cursor++;
          if (hasGlass(rect)) {
            // Finish everything behind this shape, including its shadow and any
            // earlier text/icons, before taking a snapshot. A separate pass avoids
            // sampling the active render attachment and preserves painter's order.
            drawRectangles(batchStart, cursor - batchStart);
            pass.end();
            encoder.copyTextureToTexture({ texture: target }, { texture: backdropTexture! }, [pixelWidth, pixelHeight]);
            pass = beginPass('load');
            pass.setScissorRect(scissor.x, scissor.y, scissor.width, scissor.height);
            pass.setPipeline(glassPipeline);
            pass.setBindGroup(0, bindGroup);
            pass.setBindGroup(1, backdropBindings!);
            pass.setVertexBuffer(0, instanceBuffer!);
            pass.draw(6, 1, 0, cursor);
            batchStart = cursor + 1;
          }
          cursor++;
        }
        drawRectangles(batchStart, cursor - batchStart);
        rasterRenderer.render(pass, index);
        rectStart += instances;
      });
      pass.end();
      timer.resolve(encoder);
      device.queue.submit([encoder.finish()]);
      timer.submitted();
      frameCpuMs = performance.now() - frameStarted;
    },
    getStats() { return { pathBackend, frameCpuMs, gpuTiming: timer.stats(), ...rasterRenderer.getStats() }; },
    async whenIdle() {
      await device.queue.onSubmittedWorkDone();
      await timer.waitForPending();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      rasterRenderer.destroy();
      timer.destroy();
      instanceBuffer?.destroy();
      backdropTexture?.destroy();
      viewportBuffer.destroy();
      context.unconfigure();
      device.destroy();
    },
  };
}
