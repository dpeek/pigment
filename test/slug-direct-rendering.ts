import { createRenderer } from "../src/renderer";
import type { Renderer } from "../src/renderer";
import type { Affine2D } from "../src/core/geometry";
import type { VectorGraphic } from "../src/core/path";
import type { UiIcon, UiOverlay } from "../src/ui";
import {
  clippedGraphic,
  compoundGraphic,
  editedGraphic,
  slugFixtures,
} from "./slug-fixtures";
import { compareSilhouettes, verifySlugRendering } from "./slug-rendering";

const black = { type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 } };
const red = { r: 1, g: 0, b: 0, a: 1 };
const SIZE = 256;
const scene = { background: black, children: [] };
const one = (icon: UiIcon): UiOverlay => ({
  rectangles: [],
  labels: [],
  icons: [icon],
});
const icon = (graphic: VectorGraphic, transform?: Affine2D): UiIcon => ({
  source: { kind: "path", graphic },
  x: 92,
  y: 92,
  width: 72,
  height: 72,
  color: red,
  transform,
});

function canvas(): HTMLCanvasElement {
  const result = document.createElement("canvas");
  result.style.cssText = `position:fixed;left:-10000px;top:0;width:${SIZE}px;height:${SIZE}px`;
  document.body.append(result);
  return result;
}

function read(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const context = new OffscreenCanvas(canvas.width, canvas.height).getContext(
    "2d",
  )!;
  context.drawImage(canvas, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

function expectPixel(
  data: Uint8ClampedArray,
  width: number,
  pixelRatio: number,
  x: number,
  y: number,
  expected: readonly number[],
  label: string,
): void {
  const offset =
    (Math.floor(y * pixelRatio) * width + Math.floor(x * pixelRatio)) * 4;
  for (const [channel, value] of expected.entries()) {
    if (Math.abs(data[offset + channel] - value) > 3) {
      throw new Error(
        `${label}: expected [${expected}], received [${Array.from(data.slice(offset, offset + 4))}]`,
      );
    }
  }
}

function noMasks(renderer: Renderer): void {
  const { raster, slug } = renderer.getStats();
  if (
    raster.iconMasks !== 0 ||
    raster.cachedBytes !== 0 ||
    raster.transientBytes !== 0 ||
    slug?.maskRenders !== 0
  ) {
    throw new Error(
      "Icons-only direct rendering allocated or rendered coverage textures",
    );
  }
}

/** Block browser path generation only during rendering, then restore it for test readback. */
async function withoutBrowserRasterization(
  action: () => Promise<void>,
): Promise<void> {
  const pathDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
  const prototypes = [HTMLCanvasElement.prototype, OffscreenCanvas.prototype];
  const descriptors = prototypes.map((prototype) =>
    Object.getOwnPropertyDescriptor(prototype, "getContext")!,
  );
  Object.defineProperty(globalThis, "Path2D", {
    configurable: true,
    value: class {
      constructor() {
        throw new Error("Direct paths attempted to construct a browser Path2D");
      }
    },
  });
  prototypes.forEach((prototype, index) =>
    Object.defineProperty(prototype, "getContext", {
      ...descriptors[index],
      value: function (this: unknown, kind: string, ...args: unknown[]) {
        if (kind === "2d")
          throw new Error(
            "Direct paths attempted to create a Canvas2D rasterizer",
          );
        return Reflect.apply(descriptors[index].value, this, [kind, ...args]);
      },
    }),
  );
  try {
    await action();
  } finally {
    prototypes.forEach((prototype, index) =>
      Object.defineProperty(prototype, "getContext", descriptors[index]),
    );
    if (pathDescriptor)
      Object.defineProperty(globalThis, "Path2D", pathDescriptor);
    else Reflect.deleteProperty(globalThis, "Path2D");
  }
}

async function verifyDirectAtScale(pixelRatio: number): Promise<void> {
  const target = canvas(),
    reference = canvas();
  const errors: string[] = [];
  const error = (value: Error) => errors.push(value.message);
  let renderer: Renderer | undefined,
    referenceRenderer: Renderer | undefined,
    transientRenderer: Renderer | undefined;
  let transientCanvas: HTMLCanvasElement | undefined;
  try {
    renderer = await createRenderer(target, error, {
      pathBackend: "slug-direct",
      pixelRatio,
      gpuTiming: true,
    });
    referenceRenderer = await createRenderer(reference, error, {
      pathBackend: "canvas",
      pixelRatio,
    });
    await withoutBrowserRasterization(async () => {
      renderer!.render(scene, one(icon(compoundGraphic)));
      await renderer!.whenIdle();
    });
    noMasks(renderer);
    const timing = renderer.getStats().gpuTiming;
    if (
      timing.available &&
      (timing.gpuMs === null ||
        !Number.isFinite(timing.gpuMs) ||
        timing.gpuMs < 0)
    ) {
      throw new Error(
        "GPU timestamp timing did not complete with the direct frame",
      );
    }

    const angle = Math.PI * 0.17;
    const transformations = [
      {
        name: "rotation",
        a: Math.cos(angle),
        b: Math.sin(angle),
        c: -Math.sin(angle),
        d: Math.cos(angle),
      },
      { name: "reflection", a: -1, b: 0, c: 0, d: 1 },
      { name: "shear", a: 1, b: 0.2, c: 0.65, d: 1 },
      { name: "nonuniform scale", a: 1.8, b: 0, c: 0, d: 0.55 },
      { name: "reflected shear", a: -1.1, b: 0.25, c: 0.4, d: 0.9 },
    ];
    for (const { name, a, b, c, d } of transformations) {
      const transform = {
        a,
        b,
        c,
        d,
        tx: 128 - a * 128 - c * 128,
        ty: 128 - b * 128 - d * 128,
      };
      for (const fixture of [
        slugFixtures[0],
        slugFixtures[2],
        slugFixtures[5],
        { name: "local viewport clip", graphic: clippedGraphic },
      ]) {
        const overlay = {
          ...one(icon(fixture.graphic, transform)),
          clip: { x: 30, y: 30, width: 196, height: 196 },
        };
        renderer.render(scene, overlay);
        referenceRenderer.render(scene, overlay);
        await Promise.all([renderer.whenIdle(), referenceRenderer.whenIdle()]);
        compareSilhouettes(
          read(reference),
          read(target),
          target.width,
          target.height,
          `Direct ${name}: ${fixture.name}`,
        );
        noMasks(renderer);
      }
    }

    // A 6,144px-wide path exceeds the old coverage cap even at DPR 1. Its edge
    // remains at screen resolution instead of magnifying a capped mask texel.
    const halfPlane: VectorGraphic = {
      viewBox: { x: 0, y: 0, width: 24, height: 24 },
      shapes: [
        {
          fill: "nonzero",
          path: [
            { type: "move", to: { x: 12, y: 0 } },
            { type: "line", to: { x: 24, y: 0 } },
            { type: "line", to: { x: 24, y: 24 } },
            { type: "line", to: { x: 12, y: 24 } },
            { type: "close" },
          ],
        },
      ],
    };
    renderer.render(
      scene,
      one({
        ...icon(halfPlane),
        x: 0,
        y: 0,
        width: 24,
        height: 24,
        transform: {
          a: 256,
          b: 0,
          c: 0,
          d: 256,
          tx: 96 - 12 * 256,
          ty: 128 - 12 * 256,
        },
      }),
    );
    await renderer.whenIdle();
    const enlarged = read(target);
    expectPixel(
      enlarged,
      target.width,
      pixelRatio,
      92,
      128,
      [0, 0, 0, 255],
      "Large zoom exterior",
    );
    expectPixel(
      enlarged,
      target.width,
      pixelRatio,
      100,
      128,
      [255, 0, 0, 255],
      "Large zoom interior",
    );
    let partialPixels = 0;
    for (let x = 88 * pixelRatio; x < 104 * pixelRatio; x++) {
      const value = enlarged[(128 * pixelRatio * target.width + x) * 4];
      if (value > 3 && value < 252) partialPixels++;
    }
    if (partialPixels > 2)
      throw new Error(
        `Large zoom blurred a straight edge across ${partialPixels} backing pixels`,
      );
    noMasks(renderer);

    // Zero retention ensures buffers are transient. All prepared buffers must
    // survive until the final pass has submitted, including later UI layers.
    transientCanvas = canvas();
    transientRenderer = await createRenderer(transientCanvas, error, {
      pathBackend: "slug-direct",
      pixelRatio,
      slugGeometryCacheBytes: 0,
    });
    const transientIcons = Array.from({ length: 8 }, (_, index) => ({
      ...icon(editedGraphic(index / 7)),
      x: 4 + index * 30,
      y: 8,
      width: 24,
      height: 24,
    }));
    transientRenderer.render(scene, {
      rectangles: [],
      labels: [],
      icons: transientIcons,
    });
    await transientRenderer.whenIdle();
    const transientStats = transientRenderer.getStats();
    if (
      transientStats.slug?.geometryEntries !== 0 ||
      transientStats.slug.accountedGeometryBytes !== 0 ||
      transientStats.slug.transientGeometryUploads < 8
    )
      throw new Error("Zero-budget direct geometry was not transient");
    const transientPixels = read(transientCanvas);
    for (let index = 0; index < 8; index++) {
      expectPixel(
        transientPixels,
        transientCanvas.width,
        pixelRatio,
        16 + index * 30,
        24,
        [255, 0, 0, 255],
        `Transient icon ${index} survives submission`,
      );
    }
    const overlapping = {
      ...icon(compoundGraphic),
      x: 20,
      y: 20,
      color: { ...red, a: 0.5 },
    };
    transientRenderer.render(scene, {
      ...one(overlapping),
      layers: [
        {
          rectangles: [
            {
              type: "rect",
              id: "between-direct-paths",
              x: 48,
              y: 48,
              width: 24,
              height: 24,
              fill: { type: "solid", color: { r: 0, g: 1, b: 0, a: 1 } },
            },
          ],
          labels: [],
          icons: [],
        },
        one({ ...overlapping, color: { r: 0, g: 0, b: 1, a: 0.5 } }),
      ],
    });
    await transientRenderer.whenIdle();
    expectPixel(
      read(transientCanvas),
      transientCanvas.width,
      pixelRatio,
      56,
      56,
      [0, 127, 128, 255],
      "Transient direct geometry preserves rectangle/icon painter order and compound opacity",
    );
    noMasks(transientRenderer);
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer?.destroy();
    referenceRenderer?.destroy();
    transientRenderer?.destroy();
    target.remove();
    reference.remove();
    transientCanvas?.remove();
  }
}

export async function verifySlugDirectRendering(): Promise<void> {
  await verifySlugRendering("slug-direct");
  for (const pixelRatio of [1, 2]) {
    try {
      await verifyDirectAtScale(pixelRatio);
    } catch (error) {
      throw new Error(
        `Slug direct DPR ${pixelRatio}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
