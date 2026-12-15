import shader from "./rect.wgsl?raw";
import affineShader from "./shaders/affine.wgsl?raw";
import paintShader from "./shaders/paint.wgsl?raw";
import shapesShader from "./shaders/shapes.wgsl?raw";
import strokeShader from "./shaders/stroke.wgsl?raw";
import glassShader from "./shaders/glass.wgsl?raw";
import {
  IDENTITY,
  compose,
  intersectRects,
  invert,
  transformBounds,
  translation,
} from "./core/geometry";
import type { Affine2D } from "./core/geometry";
import { cameraTransform, DEFAULT_CAMERA } from "./core/camera";
import type { Camera } from "./core/camera";
import {
  gradientBasis,
  gradientStops,
  isGradient,
  glassSettings,
  glassValue,
  IMAGE_CENTER,
  type Paint,
  type RectFill,
} from "./core/paint";
import { premultipliedOklab, type Color } from "./core/color";
import type { Stroke } from "./core/stroke";
import type { DropShadow, FrameNode, Scene, SceneNode } from "./scene";
import { iconCatalog } from "./icons/index.ts";
import type { TextLabel, UiIcon, UiLayer, UiOverlay, UiRect } from "./ui";
import { UI_SHADOWS, uiLayers } from "./ui";
import { clipToScissor } from "./ui/clipping";
import { createRasterRenderer } from "./raster-renderer";
import { createImageAssets } from "./image-assets";
import { createGlassBackdrop } from "./glass-backdrop";
import type {
  PathBackend,
  RasterCacheOptions,
  RasterRenderer,
} from "./raster-renderer";
import type { GlyphRun } from "./core/glyph-run";
import { layoutOutlineText, layoutText } from "./text-layout";
import { GpuTimer } from "./gpu-timer";
import { reflowScene } from "./frame-layout";
import { renderSelectField, type SelectFieldAppearance } from "./ui/select.ts";
import { renderCheckbox, type CheckboxState } from "./ui/checkbox.ts";
import { renderBoardButton } from "./ui/board-button.ts";
import type { ButtonState } from "./ui/button.ts";
import {
  BOARD_INPUT_PADDING,
  renderBoardTextInput,
  type BoardTextInputAppearance,
} from "./ui/board-text-input.ts";
import { layoutBoardField, renderBoardFieldLabel } from "./ui/board-field.ts";
import { drawGlyphLabels } from "./ui/glyph-labels.ts";

// GPU vertex-buffer ABI: bounds, fill paint (two RGBA stops + gradient endpoints),
// affine basis, translation, radius + stroke width, stroke paint, blur + opacity,
// checkerboard, fill/stroke glass parameters (enabled, bend, frost),
// and fill/stroke optics (depth, zoom, dispersion, rim).
// Explicit ramps replace the second color with (first stop index, count, kind, -1 for sRGB or -2 for OKLab).
// For centered gradients the first color holds the inverse basis in row order.
// Solid paints use identical stops and a zero-length line; absent paints are zeroed.
// Core geometry types stay independent of this packed representation.
const FLOATS_PER_RECT = 55;
const BYTES_PER_RECT = FLOATS_PER_RECT * Float32Array.BYTES_PER_ELEMENT;
const OPAQUE_SURFACE: Paint = {
  type: "solid",
  color: { r: 1, g: 1, b: 1, a: 1 },
};

// Frame shadows, backgrounds and borders may be separated by a whole subtree.
type RenderRect = UiRect & {
  shadowOnly?: boolean;
  frameEdge?: "clip" | "underBorder";
};

function shadowFor(rect: UiRect): DropShadow | undefined {
  if (rect.shadow) return UI_SHADOWS[rect.shadow];
  return rect.dropShadow?.enabled === false ? undefined : rect.dropShadow;
}

function instanceCount(rectangles: readonly RenderRect[]): number {
  return rectangles.reduce(
    (count, rect) => count + (shadowFor(rect) && !rect.shadowOnly ? 2 : 1),
    0,
  );
}

function finite(
  value: number | undefined,
  fallback: number,
  minimum = 0,
  maximum = 1_000_000,
): number {
  return Number.isFinite(value)
    ? Math.max(minimum, Math.min(maximum, value!))
    : fallback;
}

function glassFilterRadius(rect: RenderRect): number | undefined {
  const fill = rect.fillEnabled !== false ? rect.fill : undefined;
  const stroke =
    rect.frameEdge !== "underBorder" &&
    rect.strokeEnabled !== false &&
    rect.stroke &&
    rect.stroke.width > 0
      ? rect.stroke.paint
      : undefined;
  let radius: number | undefined;
  for (const paint of [fill, stroke]) {
    if (paint?.type !== "liquid-glass" || paint.color.a <= 0) continue;
    // Adjacent pixels can bend in opposite directions. Bound both derivative axes
    // (including the outer color channels) so even a clear rim can use the mip chain.
    const shortSide = Math.min(rect.width, rect.height);
    const settings = glassSettings(paint, shortSide);
    const pull =
      (Math.abs(glassValue(settings, "bend")) *
        shortSide *
        glassValue(settings, "depth")) /
      4;
    const split = glassValue(settings, "dispersion") * 0.2;
    const displacement = pull * (1 + split);
    radius = Math.max(
      radius ?? 0,
      glassValue(settings, "frost") + 2 * Math.SQRT2 * displacement,
    );
  }
  return radius;
}

type DocumentLayer = Omit<UiLayer, "rectangles"> & {
  rectangles: readonly RenderRect[];
};
export type ComponentPlaybackState =
  | {
      component: "select";
      value: string | undefined;
      appearance: SelectFieldAppearance;
    }
  | { component: "checkbox"; appearance: CheckboxState }
  | { component: "text-input"; appearance: BoardTextInputAppearance }
  | { component: "button"; appearance: ButtonState };
export type ComponentPlayback = ReadonlyMap<string, ComponentPlaybackState>;
const noClipFrames: readonly FrameNode[] = [];

/** Each batch shares a clip stack, and draws rectangles, then icons, then text. */
export function documentLayers(
  scene: Scene,
  camera: Camera,
  width: number,
  height: number,
  glyphRuns?: ReadonlyMap<string, Pick<GlyphRun, "glyphs">>,
  playback?: ComponentPlayback,
): DocumentLayer[] {
  const newLayer = (clipFrames: readonly FrameNode[]) => ({
    rectangles: [] as RenderRect[],
    icons: [] as UiIcon[],
    labels: [] as TextLabel[],
    clipFrames,
  });
  let layer = newLayer(noClipFrames);
  layer.rectangles.push({
    type: "rect",
    id: "background",
    x: 0,
    y: 0,
    width,
    height,
    fill: scene.background,
  });
  const layers: DocumentLayer[] = [layer];
  const viewport = { x: -2, y: -2, width: width + 4, height: height + 4 };
  const documentToScreen = cameraTransform(camera);

  function batch(kind: "rect" | "icon" | "text", clips: readonly FrameNode[]) {
    if (
      clips !== layer.clipFrames ||
      (kind === "rect" && (layer.icons.length || layer.labels.length)) ||
      (kind === "icon" && layer.labels.length)
    ) {
      layer = newLayer(clips);
      layers.push(layer);
    }
    return layer;
  }

  function paintComponentContent(
    field: UiLayer,
    transform: Affine2D,
    clips: readonly FrameNode[],
  ): void {
    for (const part of drawGlyphLabels([field])) {
      for (const { shadow, ...rect } of part.rectangles) {
        batch("rect", clips).rectangles.push({
          ...rect,
          transform,
          dropShadow: shadow ? UI_SHADOWS[shadow] : undefined,
        });
      }
      for (const icon of part.icons)
        batch("icon", clips).icons.push({ ...icon, transform });
      for (const label of part.labels)
        batch("text", clips).labels.push({ ...label, transform });
    }
  }

  function paintFrame(
    node: FrameNode,
    world: Affine2D,
    transform: Affine2D,
    clips: readonly FrameNode[],
  ) {
    const { id, width, height, cornerRadius } = node;
    const rect = {
      type: "rect",
      id,
      x: 0,
      y: 0,
      width,
      height,
      cornerRadius,
      transform,
    } as const;
    const fill = node.fillEnabled === false ? undefined : node.fill;
    const stroke =
      node.strokeEnabled !== false && node.stroke && node.stroke.width > 0
        ? node.stroke
        : undefined;
    const shadow =
      node.dropShadow?.enabled === false ? undefined : node.dropShadow;
    // A glass border samples the frame fill even with no children, so those
    // two paints still need separate draws and a fresh backdrop between them.
    if (
      !node.children.length &&
      !(fill && stroke?.paint.type === "liquid-glass")
    ) {
      if (fill || stroke)
        batch("rect", clips).rectangles.push({
          ...rect,
          fill,
          stroke,
          dropShadow: shadow,
        });
      return;
    }
    if (shadow && (fill || stroke)) {
      batch("rect", clips).rectangles.push({
        ...rect,
        fill,
        stroke,
        dropShadow: shadow,
        shadowOnly: true,
      });
    }
    let contents = clips;
    if (node.clipContent) {
      if (
        width <= 0 ||
        height <= 0 ||
        !invert(transform) ||
        !intersectRects(transformBounds(transform, rect), viewport)
      )
        return;
      contents = [...clips, { ...node, transform: world }];
    }
    if (fill) {
      // Clipped paint shares the group's outer edge. Unclipped paint accounts for
      // the stroke that will later be drawn over the children.
      const frameEdge = node.clipContent
        ? "clip"
        : stroke
          ? "underBorder"
          : undefined;
      batch("rect", contents).rectangles.push({
        ...rect,
        fill,
        stroke: node.clipContent ? undefined : stroke,
        frameEdge,
      });
    }
    visit(node.children, world, contents);
    if (stroke)
      batch("rect", contents).rectangles.push({
        ...rect,
        stroke,
        frameEdge: node.clipContent ? "clip" : undefined,
      });
  }

  function visit(
    nodes: readonly SceneNode[],
    parent: Affine2D,
    clips: readonly FrameNode[],
  ) {
    for (const node of nodes) {
      const world = compose(parent, node.transform ?? IDENTITY);
      const transform = compose(documentToScreen, world);
      if (node.type === "frame") {
        paintFrame(node, world, transform, clips);
      } else if (node.type === "rect") {
        batch("rect", clips).rectangles.push({ ...node, transform });
      } else if (node.type === "component") {
        if (
          !(node.width > 0 && node.height > 0) ||
          !intersectRects(transformBounds(transform, node), viewport)
        )
          continue;
        const bounds = {
          x: node.x,
          y: node.y,
          width: node.width,
          height: node.height,
        };
        const live = playback?.get(node.id);
        if (node.component === "text-input" || node.component === "field") {
          const appearance =
            live?.component === "text-input" ? live.appearance : undefined;
          const props =
            node.component === "field" ? node.props.control.props : node.props;
          const parts =
            node.component === "field"
              ? layoutBoardField(bounds, node.props)
              : { control: bounds };
          if (parts.label)
            paintComponentContent(
              renderBoardFieldLabel(parts.label, props.label, props.disabled),
              transform,
              clips,
            );
          const { control } = parts;
          const { surface, content } = renderBoardTextInput(
            node.id,
            control,
            props,
            appearance,
          );
          batch("rect", clips).rectangles.push({ ...surface, transform });
          if (appearance?.draft && !props.disabled) {
            const width = control.width - 2 * (BOARD_INPUT_PADDING - 1);
            if (width <= 0) continue;
            const clip: FrameNode = {
              type: "frame",
              id: `${node.id}-input-clip`,
              x: 0,
              y: 0,
              width,
              height: control.height,
              children: [],
              transform: compose(
                world,
                translation(control.x + BOARD_INPUT_PADDING - 1, control.y),
              ),
            };
            paintComponentContent(content, transform, [...clips, clip]);
          } else {
            paintComponentContent(content, transform, clips);
          }
          continue;
        }
        let field: UiLayer;
        if (node.component === "checkbox") {
          field = renderCheckbox(
            { id: node.id, bounds, label: node.props.label, flush: true },
            live?.component === "checkbox"
              ? live.appearance
              : {
                  checked: node.props.initialChecked ?? false,
                  disabled: node.props.disabled,
                },
          );
        } else if (node.component === "button") {
          field = renderBoardButton(
            node.id,
            bounds,
            node.props,
            live?.component === "button" ? live.appearance : undefined,
          );
        } else {
          const { props } = node;
          const current = live?.component === "select" ? live : undefined;
          const option = props.options.find(
            ({ value }) =>
              value === (current ? current.value : props.initialValue),
          );
          field = renderSelectField(
            node.id,
            bounds,
            {
              label: option?.label ?? props.placeholder ?? "Select…",
              icon: props.showIcons === false ? undefined : option?.icon,
            },
            current?.appearance ?? {
              disabled: props.disabled || props.options.length === 0,
            },
          );
        }
        paintComponentContent(field, transform, clips);
      } else if (node.fillEnabled === false || node.fill.color.a === 0) {
        continue;
      } else if (node.type === "icon") {
        if (!intersectRects(transformBounds(transform, node), viewport))
          continue;
        batch("icon", clips).icons.push({
          source: iconCatalog[node.iconId],
          x: node.x,
          y: node.y,
          width: node.width,
          height: node.height,
          color: node.fill.color,
          transform,
        });
      } else {
        const inverse = invert(transform);
        if (!inverse) continue;
        // Skip offscreen lines of long pasted text before allocating coverage textures.
        const visible = transformBounds(inverse, viewport);
        visible.x -= node.x;
        visible.y -= node.y;
        const shaped =
          glyphRuns?.get(node.id) ?? layoutOutlineText(node)?.paragraph;
        if (shaped) {
          for (const { drawing, ink } of shaped.glyphs) {
            if (!drawing || !ink || !intersectRects(ink, visible)) continue;
            batch("icon", clips).icons.push({
              source: { kind: "path", graphic: drawing.graphic },
              x: node.x + drawing.x,
              y: node.y + drawing.y,
              width: drawing.width,
              height: drawing.height,
              color: node.fill.color,
              transform,
            });
          }
          continue;
        }
        const { runs, font } = layoutText(node);
        for (const run of runs) {
          if (!intersectRects(run.ink, visible)) continue;
          batch("text", clips).labels.push({
            text: run.text,
            font,
            x: node.x + run.x,
            y: node.y + run.y,
            color: node.fill.color,
            transform,
          });
        }
      }
    }
  }
  visit(reflowScene(scene).children, IDENTITY, noClipFrames);
  return layers;
}

export type Renderer = {
  readonly maxTextureDimension2D: number;
  render(
    scene: Scene,
    overlay?: UiOverlay,
    camera?: Camera,
    glyphRuns?: ReadonlyMap<string, Pick<GlyphRun, "glyphs">>,
    playback?: ComponentPlayback,
  ): void;
  /** Render a fitted scene on a separate canvas, reusing this device and its image assets. */
  thumbnail(
    scene: Scene,
    camera: Camera,
    width: number,
    height: number,
  ): string;
  previewImage(
    scene: Scene,
    camera: Camera,
    width: number,
    height: number,
  ): Promise<Blob>;
  /** Upload or replace an image fill asset. The caller retains ownership of the bitmap. */
  registerImage(assetId: string, source: ImageBitmap): void;
  /** Release the texture. Layers referencing this ID draw a transparent fill. */
  removeImage(assetId: string): void;
  /** CPU submission time excludes asynchronous GPU execution. */
  getStats(): ReturnType<RasterRenderer["getStats"]> & {
    pathBackend: PathBackend;
    frameCpuMs: number;
    gpuTiming: ReturnType<GpuTimer["stats"]>;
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
  if (
    options.pixelRatio !== undefined &&
    (!Number.isFinite(options.pixelRatio) || options.pixelRatio <= 0)
  ) {
    throw new RangeError("Renderer pixel ratio must be positive and finite.");
  }
  for (const budget of [
    options.rasterCacheBytes,
    options.slugGeometryCacheBytes,
  ]) {
    if (budget !== undefined && (!Number.isSafeInteger(budget) || budget < 0)) {
      throw new RangeError(
        "Renderer cache budgets must be nonnegative safe integers.",
      );
    }
  }
  if (!navigator.gpu) throw new Error("WebGPU is unavailable in this browser.");
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error("No WebGPU adapter is available.");

  const context = canvas.getContext("webgpu");
  if (!context) throw new Error("Unable to create a WebGPU canvas context.");
  const device = await adapter.requestDevice({
    requiredFeatures:
      options.gpuTiming && adapter.features.has("timestamp-query")
        ? ["timestamp-query"]
        : [],
  });
  const format = navigator.gpu.getPreferredCanvasFormat();
  const module = device.createShaderModule({
    label: "Rectangle shader",
    code: `${affineShader}\n${paintShader}\n${shapesShader}\n${strokeShader}\n${shader}\n${glassShader}`,
  });
  const sourceOver: GPUBlendComponent = {
    operation: "add",
    srcFactor: "one",
    dstFactor: "one-minus-src-alpha",
  };

  const vertexBuffers: GPUVertexBufferLayout[] = [
    {
      arrayStride: BYTES_PER_RECT,
      stepMode: "instance",
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x4" },
        { shaderLocation: 1, offset: 16, format: "float32x4" },
        { shaderLocation: 2, offset: 32, format: "float32x4" },
        { shaderLocation: 3, offset: 48, format: "float32x4" },
        { shaderLocation: 4, offset: 64, format: "float32x4" },
        { shaderLocation: 5, offset: 80, format: "float32x2" },
        { shaderLocation: 6, offset: 88, format: "float32x2" },
        { shaderLocation: 7, offset: 96, format: "float32x4" },
        { shaderLocation: 8, offset: 112, format: "float32x4" },
        { shaderLocation: 9, offset: 128, format: "float32x4" },
        { shaderLocation: 10, offset: 144, format: "float32x2" },
        { shaderLocation: 11, offset: 152, format: "float32x3" },
        { shaderLocation: 12, offset: 164, format: "float32x3" },
        { shaderLocation: 13, offset: 176, format: "float32x3" },
        { shaderLocation: 14, offset: 188, format: "float32x4" },
        { shaderLocation: 15, offset: 204, format: "float32x4" },
      ],
    },
  ];
  const viewportLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform" },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage" },
      },
    ],
  });
  const textureLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: "float" },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: "filtering" },
      },
    ],
  });
  function rectPipeline(
    label: string,
    entryPoint: string,
    bindGroupLayouts: (GPUBindGroupLayout | null)[],
    blend: GPUBlendState = { color: sourceOver, alpha: sourceOver },
  ) {
    return device.createRenderPipelineAsync({
      label,
      layout: device.createPipelineLayout({ bindGroupLayouts }),
      vertex: { module, entryPoint: "vertexMain", buffers: vertexBuffers },
      fragment: { module, entryPoint, targets: [{ format, blend }] },
      primitive: { topology: "triangle-list" },
    });
  }
  const attenuate: GPUBlendComponent = {
    srcFactor: "zero",
    dstFactor: "one-minus-src-alpha",
  };
  const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
  const [
    pipeline,
    glassPipeline,
    imagePipeline,
    imageGlassPipeline,
    clipMaskPipeline,
    clipAddPipeline,
    foregroundPipeline,
    glassBackdrop,
  ] = await Promise.all([
    rectPipeline("Painted rectangles", "fragmentMain", [viewportLayout]),
    rectPipeline("Liquid glass rectangles", "glassFragment", [
      viewportLayout,
      textureLayout,
    ]),
    rectPipeline("Image rectangles", "imageFragment", [
      viewportLayout,
      null,
      textureLayout,
    ]),
    rectPipeline("Image rectangles with glass strokes", "imageGlassFragment", [
      viewportLayout,
      textureLayout,
      textureLayout,
    ]),
    rectPipeline(
      "Frame clip backdrop coverage",
      "clipMaskFragment",
      [viewportLayout],
      { color: attenuate, alpha: attenuate },
    ),
    rectPipeline(
      "Frame clip subtree coverage",
      "clipAddFragment",
      [viewportLayout, null, textureLayout],
      { color: add, alpha: add },
    ),
    rectPipeline("Editor foreground composite", "clipAddFragment", [
      viewportLayout,
      null,
      textureLayout,
    ]),
    createGlassBackdrop(device, format, textureLayout),
  ]);
  const imageAssets = createImageAssets(device, textureLayout);
  const clipSampler = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
  });
  const clipTargets: {
    texture: GPUTexture;
    view: GPUTextureView;
    bindings: GPUBindGroup;
  }[] = [];

  // Keep one scratch target per simultaneously open clip, reused by sibling frames.
  function prepareClipTargets(
    depth: number,
    width: number,
    height: number,
  ): void {
    if (
      clipTargets.length &&
      (clipTargets[0].texture.width !== width ||
        clipTargets[0].texture.height !== height)
    ) {
      for (const target of clipTargets) target.texture.destroy();
      clipTargets.length = 0;
    }
    while (clipTargets.length > depth) clipTargets.pop()!.texture.destroy();
    while (clipTargets.length < depth) {
      const texture = device.createTexture({
        label: "Clipped frame contents",
        size: [width, height],
        format,
        usage:
          GPUTextureUsage.COPY_SRC |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.TEXTURE_BINDING,
      });
      const view = texture.createView();
      const bindings = device.createBindGroup({
        layout: textureLayout,
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: clipSampler },
        ],
      });
      clipTargets.push({ texture, view, bindings });
    }
  }

  const viewportData = new Float32Array(4);
  const viewportBuffer = device.createBuffer({
    label: "Logical viewport size and backing scale",
    size: viewportData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  // GradientStop in rect.wgsl has a 32-byte stride (aligned to vec4f).
  const stride = 8;
  let stopData = new Float32Array(16 * stride);
  let stopCount = 0;
  let stopBuffer: GPUBuffer;
  function bindPaintBuffers() {
    stopBuffer?.destroy();
    stopBuffer = device.createBuffer({
      label: "Gradient stops",
      size: stopData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    return device.createBindGroup({
      layout: viewportLayout,
      entries: [
        { binding: 0, resource: { buffer: viewportBuffer } },
        { binding: 1, resource: { buffer: stopBuffer } },
      ],
    });
  }
  let bindGroup = bindPaintBuffers();
  const pathBackend = options.pathBackend ?? "slug-direct";
  const timer = new GpuTimer(device, options.gpuTiming ?? false);
  const rasterRenderer = await createRasterRenderer(
    device,
    format,
    viewportBuffer,
    pathBackend,
    options,
    timer,
  );
  let frameCpuMs = 0;

  let capacity = 0;
  let instanceData = new Float32Array(0);
  let instanceBuffer: GPUBuffer | undefined;
  let destroyed = false;

  device.lost.then((info) => {
    if (!destroyed && info.reason !== "destroyed") {
      onError(new Error(`GPU device lost: ${info.message}`));
    }
  });
  device.addEventListener("uncapturederror", (event) => {
    if (!destroyed) onError(new Error(event.error.message));
  });
  const configuration: GPUCanvasConfiguration = {
    device,
    format,
    alphaMode: "opaque",
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  };
  context.configure(configuration);

  function writePaint(offset: number, paint?: RectFill, tint?: Color): void {
    if (!paint) {
      instanceData.fill(0, offset, offset + 12);
      return;
    }
    if (paint.type === "image") {
      // Identical stops bypass gradient dithering. Images reuse the four gradient
      // coordinates for the shadow-tint flag, contain flag and local alignment.
      const opacity = Math.min(1, Math.max(0, paint.opacity ?? 1));
      const r = tint?.r ?? 0,
        g = tint?.g ?? 0,
        b = tint?.b ?? 0;
      instanceData.set(
        [
          r,
          g,
          b,
          opacity,
          r,
          g,
          b,
          opacity,
          tint ? 1 : 0,
          paint.fit === "contain" ? 1 : 0,
          finite(paint.position?.x, IMAGE_CENTER.x, 0, 1),
          finite(paint.position?.y, IMAGE_CENTER.y, 0, 1),
        ],
        offset,
      );
      return;
    }
    if (isGradient(paint) && (paint.stops || paint.interpolation === "oklab")) {
      const { start, end } = paint;
      const stops = gradientStops(paint);
      const perceptual = paint.interpolation === "oklab" && !tint;
      const needed = (stopCount + stops.length) * stride;
      if (needed > stopData.length) {
        const expanded = new Float32Array(
          Math.max(needed, stopData.length * 2),
        );
        expanded.set(stopData);
        stopData = expanded;
      }
      const kind = {
        "linear-gradient": 0,
        "radial-gradient": 1,
        "angular-gradient": 2,
        "diamond-gradient": 3,
      }[paint.type];
      const basis =
        paint.type === "linear-gradient" ? null : gradientBasis(paint);
      instanceData.set(
        [
          basis?.a ?? 0,
          basis?.c ?? 0,
          basis?.b ?? 0,
          basis?.d ?? 0,
          stopCount,
          stops.length,
          kind,
          perceptual ? -2 : -1,
          start.x,
          start.y,
          end.x,
          end.y,
        ],
        offset,
      );
      for (const stop of stops) {
        const rgb = tint ?? stop.color;
        const base = stopCount++ * stride;
        stopData.set([rgb.r, rgb.g, rgb.b, stop.color.a, stop.offset], base);
        if (perceptual) stopData.set(premultipliedOklab(stop.color), base + 5);
      }
      return;
    }
    const color0 = isGradient(paint) ? paint.colors[0] : paint.color;
    const color1 = isGradient(paint) ? paint.colors[1] : paint.color;
    const rgb0 = tint ?? color0,
      rgb1 = tint ?? color1;
    const start =
      paint.type === "linear-gradient" ? paint.start : { x: 0, y: 0 };
    const end = paint.type === "linear-gradient" ? paint.end : { x: 0, y: 0 };
    instanceData.set(
      [
        rgb0.r,
        rgb0.g,
        rgb0.b,
        color0.a,
        rgb1.r,
        rgb1.g,
        rgb1.b,
        color1.a,
        start.x,
        start.y,
        end.x,
        end.y,
      ],
      offset,
    );
  }

  function writeGlass(
    offset: number,
    opticsOffset: number,
    shortSide: number,
    paint?: RectFill,
  ): void {
    const glass = paint?.type === "liquid-glass" ? paint : undefined;
    const settings = glass && glassSettings(glass, shortSide);
    instanceData.set(
      glass
        ? [1, glassValue(settings, "bend"), glassValue(settings, "frost")]
        : [0, 0, 0],
      offset,
    );
    instanceData.set(
      glass
        ? [
            glassValue(settings, "depth"),
            glassValue(settings, "zoom"),
            glassValue(settings, "dispersion"),
            glassValue(settings, "rim"),
          ]
        : [0, 1, 0, 0],
      opticsOffset,
    );
  }

  function writeRect(
    index: number,
    x: number,
    y: number,
    width: number,
    height: number,
    fill: RectFill | undefined,
    transform: Affine2D = IDENTITY,
    cornerRadius = 0,
    stroke?: Stroke,
    shadow?: DropShadow,
    checkerboard?: UiRect["checkerboard"],
    frameEdge?: RenderRect["frameEdge"],
  ): void {
    const offset = index * FLOATS_PER_RECT;
    const { a, b, c, d, tx, ty } = transform;
    instanceData.set([x, y, width, height], offset);
    const shadowColor = shadow?.color;
    writePaint(offset + 4, fill, shadowColor);
    instanceData.set(
      [a, b, c, d, tx, ty, cornerRadius, stroke?.width ?? 0],
      offset + 16,
    );
    writePaint(offset + 24, stroke?.paint, shadowColor);
    instanceData[offset + 36] = shadow?.blur ?? 0;
    instanceData[offset + 37] = shadowColor?.a ?? 1;
    // Document surfaces never have a checkerboard; negative cell sizes identify frame edge handling.
    instanceData[offset + 38] =
      frameEdge === "clip"
        ? -1
        : frameEdge === "underBorder"
          ? -2
          : (checkerboard?.cellSize ?? 0);
    instanceData[offset + 39] = checkerboard?.light ?? 0;
    instanceData[offset + 40] = checkerboard?.dark ?? 0;
    // Shadows use the glass opacity as a silhouette, never the refracted backdrop.
    const shortSide = Math.min(width, height);
    writeGlass(offset + 41, offset + 47, shortSide, shadow ? undefined : fill);
    writeGlass(
      offset + 44,
      offset + 51,
      shortSide,
      shadow || frameEdge === "underBorder" ? undefined : stroke?.paint,
    );
  }

  function writeNode(
    index: number,
    rect: RenderRect,
    transform: Affine2D,
  ): number {
    const missingImage =
      rect.fill?.type === "image" && !imageAssets.get(rect.fill.assetId);
    const fill =
      rect.fillEnabled === false || missingImage ? undefined : rect.fill;
    const stroke = rect.strokeEnabled === false ? undefined : rect.stroke;
    const shadow = shadowFor(rect);
    if (shadow) {
      // UI presets cast from the panel bounds. Document effects follow the painted silhouette.
      writeRect(
        index++,
        rect.x + shadow.offsetX,
        rect.y + shadow.offsetY,
        rect.width,
        rect.height,
        rect.shadow ? OPAQUE_SURFACE : fill,
        transform,
        rect.cornerRadius,
        rect.shadow ? undefined : stroke,
        shadow,
      );
      if (rect.shadowOnly) return index;
    }
    writeRect(
      index,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      fill,
      transform,
      rect.cornerRadius,
      stroke,
      undefined,
      rect.checkerboard,
      rect.frameEdge,
    );
    return index + 1;
  }

  let preview:
    { canvas: HTMLCanvasElement; context: GPUCanvasContext } | undefined;
  function renderPreview(
    scene: Scene,
    camera: Camera,
    width: number,
    height: number,
    pixelRatio: number,
  ) {
    if (destroyed) throw new Error("Renderer unavailable.");
    if (!preview) {
      const target = document.createElement("canvas");
      const gpu = target.getContext("webgpu");
      if (!gpu) throw new Error("Unable to create a thumbnail canvas.");
      gpu.configure(configuration);
      preview = { canvas: target, context: gpu };
    }
    renderer.render(scene, undefined, camera, undefined, undefined, {
      ...preview,
      width,
      height,
      pixelRatio,
    });
    return preview.canvas;
  }
  const renderer = {
    maxTextureDimension2D: device.limits.maxTextureDimension2D,
    registerImage: imageAssets.register,
    removeImage: imageAssets.remove,
    thumbnail(scene, camera, width, height) {
      return renderPreview(scene, camera, width, height, 448 / width).toDataURL(
        "image/webp",
        0.82,
      );
    },
    async previewImage(scene, camera, width, height) {
      const target = renderPreview(scene, camera, width, height, 1);
      return new Promise<Blob>((resolve, reject) => {
        target.toBlob(
          (blob) =>
            blob
              ? resolve(blob)
              : reject(new Error("Could not encode preview.")),
          "image/jpeg",
          0.88,
        );
      });
    },
    render(
      scene,
      overlay,
      camera: Camera = DEFAULT_CAMERA,
      glyphRuns,
      playback,
      output?: {
        canvas: HTMLCanvasElement;
        context: GPUCanvasContext;
        width: number;
        height: number;
        pixelRatio: number;
      },
    ) {
      if (destroyed) return;
      const frameStarted = performance.now();
      const width = output?.width ?? canvas.clientWidth;
      const height = output?.height ?? canvas.clientHeight;
      if (width === 0 || height === 0) return;

      const limit = device.limits.maxTextureDimension2D;
      const pixelRatio =
        output?.pixelRatio ?? options.pixelRatio ?? devicePixelRatio;
      const pixelWidth = Math.max(
        1,
        Math.min(limit, Math.round(width * pixelRatio)),
      );
      const pixelHeight = Math.max(
        1,
        Math.min(limit, Math.round(height * pixelRatio)),
      );
      const surface = output?.canvas ?? canvas;
      if (surface.width !== pixelWidth) surface.width = pixelWidth;
      if (surface.height !== pixelHeight) surface.height = pixelHeight;

      const ordered = documentLayers(
        scene,
        camera,
        width,
        height,
        glyphRuns,
        playback,
      );
      if (overlay) ordered.push(...uiLayers(overlay));
      const prepareLayers = (layers: readonly DocumentLayer[]) =>
        layers.flatMap((layer) => {
          const scissor = clipToScissor(
            layer.clip,
            width,
            height,
            pixelWidth,
            pixelHeight,
          );
          if (!scissor) return [];
          const instances = instanceCount(layer.rectangles);
          return [{ layer, scissor, instances }];
        });
      const painted = prepareLayers(ordered);
      const foreground = prepareLayers(overlay?.foreground ?? []);
      const layers = [...painted, ...foreground];
      const occluders = foreground.length
        ? painted.flatMap(({ layer, scissor }) =>
            layer.rectangles
              .filter(
                (rect) =>
                  rect.occludesForeground && rect.width > 0 && rect.height > 0,
              )
              .map((rect) => ({ rect, scissor })),
          )
        : [];
      const rectCount = layers.reduce(
        (total, layer) => total + layer.instances,
        0,
      );
      const clipInstances = new Map<FrameNode, number>();
      let clipDepth = 0;
      for (const { layer } of layers) {
        const frames = layer.clipFrames ?? noClipFrames;
        clipDepth = Math.max(clipDepth, frames.length);
        for (const frame of frames) {
          if (!clipInstances.has(frame))
            clipInstances.set(frame, rectCount + clipInstances.size);
        }
      }
      prepareClipTargets(
        clipDepth + Number(foreground.length > 0),
        pixelWidth,
        pixelHeight,
      );
      const maskStart = rectCount + clipInstances.size;
      const count = maskStart + occluders.length;
      if (count > capacity) {
        capacity = Math.max(count, capacity * 2);
        instanceData = new Float32Array(capacity * FLOATS_PER_RECT);
        instanceBuffer?.destroy();
        instanceBuffer = device.createBuffer({
          label: "Rectangle instances",
          size: instanceData.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }

      stopCount = 0;
      let nextInstance = 0;
      for (const { layer } of layers) {
        for (const rect of layer.rectangles) {
          nextInstance = writeNode(
            nextInstance,
            rect,
            rect.transform ?? IDENTITY,
          );
        }
      }
      const cameraMatrix = cameraTransform(camera);
      for (const [frame, index] of clipInstances) {
        writeRect(
          index,
          0,
          0,
          frame.width,
          frame.height,
          undefined,
          compose(cameraMatrix, frame.transform ?? IDENTITY),
          frame.cornerRadius,
        );
      }
      occluders.forEach(({ rect }, index) => {
        writeRect(
          maskStart + index,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          undefined,
          rect.transform,
          rect.cornerRadius,
        );
      });
      if (stopBuffer.size < stopData.byteLength) bindGroup = bindPaintBuffers();
      if (stopCount)
        device.queue.writeBuffer(
          stopBuffer,
          0,
          stopData,
          0,
          stopCount * stride,
        );
      device.queue.writeBuffer(
        instanceBuffer!,
        0,
        instanceData,
        0,
        count * FLOATS_PER_RECT,
      );
      viewportData.set([
        width,
        height,
        pixelWidth / width,
        pixelHeight / height,
      ]);
      device.queue.writeBuffer(viewportBuffer, 0, viewportData);
      timer.beginFrame();
      rasterRenderer.prepare(
        layers.map(({ layer }) => layer),
        pixelWidth / width,
        pixelHeight / height,
      );

      const encoder = device.createCommandEncoder();
      const canvasTexture = (output?.context ?? context).getCurrentTexture();
      const canvasTarget = {
        texture: canvasTexture,
        view: canvasTexture.createView(),
      };
      let baseTarget = canvasTarget;
      let target = baseTarget;
      const beginPass = (loadOp: GPULoadOp) =>
        encoder.beginRenderPass({
          timestampWrites: timer.timestampWrites(),
          colorAttachments: [
            {
              view: target.view,
              clearValue: { r: 0, g: 0, b: 0, a: 0 },
              loadOp,
              storeOp: "store",
            },
          ],
        });
      let pass = beginPass("clear");
      let activeClips = noClipFrames;
      function switchClips(next: readonly FrameNode[]): void {
        if (activeClips === next) return;
        let shared = 0;
        while (
          shared < activeClips.length &&
          shared < next.length &&
          activeClips[shared] === next[shared]
        )
          shared++;
        for (let i = activeClips.length - 1; i >= shared; i--) {
          pass.end();
          target = i === 0 ? baseTarget : clipTargets[i - 1];
          pass = beginPass("load");
          const instance = clipInstances.get(activeClips[i])!;
          // Interpolate premultiplied RGBA between the untouched parent and the
          // completed subtree. Its antialiased edge gets coverage exactly once.
          pass.setPipeline(clipMaskPipeline);
          pass.setBindGroup(0, bindGroup);
          pass.setVertexBuffer(0, instanceBuffer!);
          pass.draw(6, 1, 0, instance);
          pass.setPipeline(clipAddPipeline);
          pass.setBindGroup(2, clipTargets[i].bindings);
          pass.draw(6, 1, 0, instance);
        }
        for (let i = shared; i < next.length; i++) {
          pass.end();
          const child = clipTargets[i];
          // A glass descendant must see the scene behind its enclosing frame.
          encoder.copyTextureToTexture(
            { texture: target.texture },
            { texture: child.texture },
            [pixelWidth, pixelHeight],
          );
          target = child;
          pass = beginPass("load");
        }
        activeClips = next;
      }
      let rectStart = 0;
      layers.forEach(({ layer, scissor, instances }, index) => {
        if (index === painted.length) {
          // Keep editor marks outside glass backdrop captures, including their sampling fringe.
          switchClips(noClipFrames);
          pass.end();
          target = baseTarget = clipTargets[clipDepth];
          pass = beginPass("clear");
        }
        switchClips(layer.clipFrames ?? noClipFrames);
        // Each layer restores its own clip, including the full viewport when absent.
        pass.setScissorRect(
          scissor.x,
          scissor.y,
          scissor.width,
          scissor.height,
        );
        const drawRectangles = (
          start: number,
          count: number,
          image?: GPUBindGroup,
          glass?: GPUBindGroup,
        ) => {
          if (!count) return;
          const material = glass
            ? image
              ? imageGlassPipeline
              : glassPipeline
            : image
              ? imagePipeline
              : pipeline;
          pass.setPipeline(material);
          pass.setBindGroup(0, bindGroup);
          if (glass) pass.setBindGroup(1, glass);
          if (image) pass.setBindGroup(2, image);
          pass.setVertexBuffer(0, instanceBuffer!);
          pass.draw(6, count, 0, start);
        };
        let cursor = rectStart;
        let batchStart = cursor;
        let batchImage: GPUBindGroup | undefined;
        const visibleGlassArea = {
          x: (scissor.x - 2) / viewportData[2],
          y: (scissor.y - 2) / viewportData[3],
          width: (scissor.width + 4) / viewportData[2],
          height: (scissor.height + 4) / viewportData[3],
        };
        const switchImage = (image: GPUBindGroup | undefined) => {
          if (image === batchImage) return;
          drawRectangles(batchStart, cursor - batchStart, batchImage);
          batchStart = cursor;
          batchImage = image;
        };
        for (const rect of layer.rectangles) {
          const image =
            rect.fillEnabled !== false && rect.fill?.type === "image"
              ? imageAssets.get(rect.fill.assetId)
              : undefined;
          if (shadowFor(rect)) {
            switchImage(rect.shadow ? undefined : image);
            cursor++;
            if (rect.shadowOnly) continue;
          }
          switchImage(image);
          const filterRadius = glassFilterRadius(rect);
          if (filterRadius !== undefined) {
            // Finish everything behind this shape, including its shadow and any
            // earlier text/icons, before taking a snapshot. A separate pass avoids
            // sampling the active render attachment and preserves painter's order.
            drawRectangles(batchStart, cursor - batchStart, batchImage);
            const transform = rect.transform ?? IDENTITY;
            const bounds = transformBounds(transform, rect);
            if (invert(transform) && intersectRects(visibleGlassArea, bounds)) {
              pass.end();
              const { a, b, c, d } = transform;
              const scaleX = viewportData[2],
                scaleY = viewportData[3];
              const footprint =
                1 +
                filterRadius *
                  Math.hypot(a * scaleX, b * scaleY, c * scaleX, d * scaleY);
              const backdrop = glassBackdrop.capture(
                encoder,
                target.texture,
                footprint,
                timer,
                {
                  x: bounds.x * scaleX,
                  y: bounds.y * scaleY,
                  width: bounds.width * scaleX,
                  height: bounds.height * scaleY,
                },
              );
              pass = beginPass("load");
              pass.setScissorRect(
                scissor.x,
                scissor.y,
                scissor.width,
                scissor.height,
              );
              drawRectangles(cursor, 1, image, backdrop);
            }
            batchStart = cursor + 1;
          }
          cursor++;
        }
        drawRectangles(batchStart, cursor - batchStart, batchImage);
        rasterRenderer.render(pass, index);
        rectStart += instances;
      });
      switchClips(noClipFrames);
      if (foreground.length) {
        pass.setPipeline(clipMaskPipeline);
        pass.setBindGroup(0, bindGroup);
        pass.setVertexBuffer(0, instanceBuffer!);
        occluders.forEach(({ scissor }, index) => {
          pass.setScissorRect(
            scissor.x,
            scissor.y,
            scissor.width,
            scissor.height,
          );
          pass.draw(6, 1, 0, maskStart + index);
        });
        pass.end();
        target = canvasTarget;
        pass = beginPass("load");
        pass.setPipeline(foregroundPipeline);
        pass.setBindGroup(0, bindGroup);
        pass.setBindGroup(2, clipTargets[clipDepth].bindings);
        pass.setVertexBuffer(0, instanceBuffer!);
        // The background instance covers the viewport on the same pixel grid.
        pass.draw(6, 1, 0, 0);
      }
      pass.end();
      timer.resolve(encoder);
      device.queue.submit([encoder.finish()]);
      timer.submitted();
      frameCpuMs = performance.now() - frameStarted;
    },
    getStats() {
      return {
        pathBackend,
        frameCpuMs,
        gpuTiming: timer.stats(),
        ...rasterRenderer.getStats(),
      };
    },
    async whenIdle() {
      await device.queue.onSubmittedWorkDone();
      await timer.waitForPending();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      imageAssets.destroy();
      rasterRenderer.destroy();
      timer.destroy();
      instanceBuffer?.destroy();
      glassBackdrop.destroy();
      for (const target of clipTargets) target.texture.destroy();
      stopBuffer.destroy();
      viewportBuffer.destroy();
      preview?.context.unconfigure();
      context.unconfigure();
      device.destroy();
    },
  } satisfies Renderer;
  return renderer;
}
