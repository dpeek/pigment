import { createRenderer } from "../src/renderer";
import type { Renderer } from "../src/renderer";
import type { VectorGraphic } from "../src/core/path";
import type { Affine2D } from "../src/core/geometry";
import type { UiIcon, UiOverlay } from "../src/ui";
import {
  compoundGraphic,
  clippedGraphic,
  editedGraphic,
  slugFixtures,
  slugStrokeFixtures,
} from "./slug-fixtures";

const black = { type: "solid" as const, color: { r: 0, g: 0, b: 0, a: 1 } };
const red = { r: 1, g: 0, b: 0, a: 1 };

/** Interior/topology assertions tolerate antialiasing differences at boundaries. */
export async function verifySlugRendering(
  pathBackend: "slug" | "slug-direct" = "slug",
): Promise<void> {
  for (const pixelRatio of [1, 2]) {
    try {
      await verifyAtScale(pixelRatio, pathBackend);
    } catch (error) {
      throw new Error(
        `${pathBackend} DPR ${pixelRatio}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** Compare foreground support with a small spatial allowance for different edge filters. */
export function compareSilhouettes(
  reference: Uint8ClampedArray,
  actual: Uint8ClampedArray,
  width: number,
  height: number,
  name: string,
  strict = false,
): void {
  const edgeAllowance = strict ? 1 : 2;
  const hasNearbyInk = (
    data: Uint8ClampedArray,
    x: number,
    y: number,
  ): boolean => {
    for (let dy = -edgeAllowance; dy <= edgeAllowance; dy++)
      for (let dx = -edgeAllowance; dx <= edgeAllowance; dx++) {
        const xx = x + dx,
          yy = y + dy;
        if (
          xx >= 0 &&
          xx < width &&
          yy >= 0 &&
          yy < height &&
          data[(yy * width + xx) * 4] > 32
        )
          return true;
      }
    return false;
  };
  let missing = 0,
    extra = 0,
    referenceInk = 0,
    referenceMass = 0,
    actualMass = 0;
  let boundaryPixels = 0,
    interiorCoverageError = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      referenceMass += reference[offset] / 255;
      actualMass += actual[offset] / 255;
      if (reference[offset] > 128) {
        referenceInk++;
        if (!hasNearbyInk(actual, x, y)) missing++;
      }
      if (actual[offset] > 128 && !hasNearbyInk(reference, x, y)) extra++;
      if (strict) {
        // Exclude a one-pixel neighborhood of the reference edge from coverage
        // mass checks. Different AA filters can distribute up to a pixel of ink
        // around that boundary, especially where a stroke retraces itself. The
        // allowed error then follows the boundary's length rather than the area
        // of the shape. Fully covered interiors and distant exteriors must still
        // agree, so holes/cancellation cannot hide behind an overall mass budget.
        let minimum = 255,
          maximum = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx,
              yy = y + dy;
            const value =
              xx >= 0 && xx < width && yy >= 0 && yy < height
                ? reference[(yy * width + xx) * 4]
                : 0;
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
          }
        if (minimum < 250 && maximum > 5) boundaryPixels++;
        else
          interiorCoverageError +=
            Math.abs(reference[offset] - actual[offset]) / 255;
      }
    }
  const spatialAllowance = strict
    ? 2
    : Math.max(3, Math.ceil(referenceInk * 0.001));
  // Very thin strokes may differ in their AA distribution while retaining the same outline.
  const massAllowance = Math.max(8, referenceMass * 0.08);
  const coverageFailed = strict
    ? interiorCoverageError > 2
    : Math.abs(referenceMass - actualMass) > massAllowance;
  if (missing + extra > spatialAllowance || coverageFailed) {
    throw new Error(
      `${name} silhouette: ${missing} missing / ${extra} extra pixels beyond a ${edgeAllowance}-backing-pixel edge allowance; ` +
        `coverage area ${actualMass.toFixed(1)} vs reference ${referenceMass.toFixed(1)} pixels` +
        (strict
          ? `; ${interiorCoverageError.toFixed(2)} pixel-equivalents of coverage error outside ${boundaryPixels} edge-band pixels (maximum 2)`
          : ""),
    );
  }
}

async function verifyAtScale(
  pixelRatio: number,
  pathBackend: "slug" | "slug-direct",
): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;left:-10000px;top:0;width:144px;height:128px";
  document.body.append(canvas);
  const errors: string[] = [];
  let renderer: Renderer | undefined;
  let referenceRenderer: Renderer | undefined;
  let referenceCanvas: HTMLCanvasElement | undefined;
  try {
    renderer = await createRenderer(
      canvas,
      (error) => errors.push(error.message),
      { pathBackend, pixelRatio },
    );
    const makeIcon = (
      graphic: VectorGraphic,
      alpha = 1,
      transform?: Affine2D,
    ): UiIcon => ({
      source: { kind: "path", graphic },
      x: 20,
      y: 20,
      width: 72,
      height: 72,
      color: { ...red, a: alpha },
      transform,
    });
    const capture = async (overlay: UiOverlay) => {
      renderer!.render({ background: black, children: [] }, overlay);
      await renderer!.whenIdle();
      const context = new OffscreenCanvas(
        canvas.width,
        canvas.height,
      ).getContext("2d")!;
      context.drawImage(canvas, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const pixel = (data: Uint8ClampedArray, x: number, y: number) => {
      const index =
        4 *
        (Math.floor((y * canvas.height) / 128) * canvas.width +
          Math.floor((x * canvas.width) / 144));
      return [data[index], data[index + 1], data[index + 2], data[index + 3]];
    };
    const expect = (
      actual: number,
      expected: number,
      label: string,
      tolerance = 3,
    ) => {
      if (Math.abs(actual - expected) > tolerance)
        throw new Error(`${label}: expected ${expected}, received ${actual}`);
    };
    const one = (icon: UiIcon): UiOverlay => ({
      rectangles: [],
      labels: [],
      icons: [icon],
    });

    // A cache miss must use the GPU path implementation, never the browser Path2D adapter.
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
    Object.defineProperty(globalThis, "Path2D", {
      configurable: true,
      value: class {
        constructor() {
          throw new Error("Slug attempted to use the Canvas2D path fallback");
        }
      },
    });
    let compound: Uint8ClampedArray;
    try {
      compound = await capture(one(makeIcon(compoundGraphic, 0.5)));
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "Path2D", descriptor);
      else Reflect.deleteProperty(globalThis, "Path2D");
    }
    expect(pixel(compound, 32, 32)[0], 128, "Single path opacity");
    expect(
      pixel(compound, 56, 56)[0],
      128,
      "Compound overlap receives opacity once",
    );

    for (const fixture of slugFixtures.slice(0, 2)) {
      const data = await capture(one(makeIcon(fixture.graphic)));
      expect(pixel(data, 32, 32)[0], 255, `${fixture.name} shell`);
      expect(pixel(data, 56, 56)[0], 0, `${fixture.name} centre`);
    }

    // Straight open strokes have distinct cap extents at the same source endpoint.
    const caps = await capture(one(makeIcon(slugFixtures[4].graphic)));
    expect(pixel(caps, 32, 35)[0], 0, "Butt cap stops at its endpoint");
    expect(
      pixel(caps, 32, 56)[0],
      255,
      "Round cap extends past its endpoint",
      15,
    );
    expect(pixel(caps, 32, 77)[0], 255, "Square cap extends past its endpoint");

    const angle = Math.PI / 4,
      c = Math.cos(angle),
      s = Math.sin(angle);
    const transform = {
      a: c,
      b: s,
      c: -s,
      d: c,
      tx: 56 - c * 56 + s * 56,
      ty: 56 - s * 56 - c * 56,
    };
    const rotated = await capture(one(makeIcon(clippedGraphic, 1, transform)));
    expect(pixel(rotated, 56, 56)[0], 255, "Rotated clipped icon centre");
    expect(
      pixel(rotated, 86, 86)[0],
      0,
      "Rotated viewBox clips overflowing geometry",
    );
    const scissored = await capture({
      ...one(makeIcon(compoundGraphic)),
      clip: { x: 0, y: 0, width: 50, height: 128 },
    });
    expect(pixel(scissored, 42, 42)[0], 255, "Layer scissor interior");
    expect(pixel(scissored, 56, 56)[0], 0, "Layer scissor exterior");

    const green = { type: "solid" as const, color: { r: 0, g: 1, b: 0, a: 1 } };
    const strip = {
      type: "rect" as const,
      id: "strip",
      x: 40,
      y: 40,
      width: 30,
      height: 30,
      fill: green,
    };
    const under = await capture({
      rectangles: [strip],
      labels: [],
      icons: [makeIcon(compoundGraphic, 0.5)],
    });
    expect(pixel(under, 56, 56)[0], 128, "Icon above rectangle red");
    expect(pixel(under, 56, 56)[1], 127, "Icon above rectangle green");
    const over = await capture({
      ...one(makeIcon(compoundGraphic)),
      layers: [{ rectangles: [strip], labels: [], icons: [] }],
    });
    expect(pixel(over, 56, 56)[0], 0, "Later rectangle covers icon");
    expect(pixel(over, 56, 56)[1], 255, "Later rectangle green");

    const label = {
      text: "H",
      font: "28px sans-serif",
      x: 40,
      y: 56,
      color: { r: 0, g: 0, b: 1, a: 1 },
    };
    const textOnTop = await capture({
      ...one(makeIcon(compoundGraphic)),
      labels: [label],
    });
    const iconOnTop = await capture({
      rectangles: [],
      icons: [],
      labels: [label],
      layers: [one(makeIcon(compoundGraphic))],
    });
    const rectangleOnTop = await capture({
      rectangles: [],
      icons: [],
      labels: [label],
      layers: [{ rectangles: [strip], icons: [], labels: [] }],
    });
    let bluePixels = 0;
    for (let offset = 0; offset < textOnTop.length; offset += 4) {
      if (textOnTop[offset + 2] < 230) continue;
      bluePixels++;
      expect(iconOnTop[offset], 255, "Later icon covers text");
      expect(iconOnTop[offset + 2], 0, "Covered text has no blue");
      expect(rectangleOnTop[offset + 1], 255, "Later rectangle covers text");
    }
    if (bluePixels < 12)
      throw new Error(
        "Text interleaving fixture did not produce enough visible glyph pixels",
      );

    const cachedGraphic = editedGraphic(1.2345);
    await capture(one(makeIcon(cachedGraphic)));
    const before = renderer.getStats();
    if (!before.slug) throw new Error("Slug statistics are missing");
    await capture(
      one({
        ...makeIcon(cachedGraphic, 0.3),
        color: { r: 0.2, g: 0.4, b: 1, a: 0.3 },
        transform: { a: 1, b: 0, c: 0, d: 1, tx: 4, ty: 6 },
      }),
    );
    const tinted = renderer.getStats();
    if (
      tinted.slug?.geometryUploads !== before.slug.geometryUploads ||
      tinted.raster.iconMasks !== 0
    ) {
      throw new Error(
        "Tint/translation rebuilt cached Slug geometry or coverage",
      );
    }
    // A smaller mask may be needed, but it can reuse the existing more accurate curve data.
    await capture(
      one(
        makeIcon(cachedGraphic, 1, {
          a: 0.5,
          b: 0,
          c: 0,
          d: 0.5,
          tx: 20,
          ty: 20,
        }),
      ),
    );
    if (
      renderer.getStats().slug?.geometryUploads !== before.slug.geometryUploads
    ) {
      throw new Error("Zooming out unnecessarily rebuilt Slug geometry");
    }
    await capture(one(makeIcon(editedGraphic(2.3456))));
    if (
      (renderer.getStats().slug?.geometryUploads ?? 0) <=
      before.slug.geometryUploads
    ) {
      throw new Error("Editing a path did not invalidate its Slug geometry");
    }

    // Execute every pathological/stroke/catalogue fixture on the GPU, including empty contours.
    for (const fixture of slugFixtures) {
      const data = await capture(one(makeIcon(fixture.graphic)));
      let inkPixels = 0;
      for (let index = 0; index < data.length; index += 4)
        if (data[index] > 20) inkPixels++;
      if (inkPixels < 4)
        throw new Error(`${fixture.name} produced no visible coverage`);
    }

    // Compare the complete fixture corpus at two logical sizes. Both canvases use
    // the same backing scale, and the reference is actual Canvas2D path coverage.
    canvas.style.width = canvas.style.height = "192px";
    referenceCanvas = document.createElement("canvas");
    referenceCanvas.style.cssText =
      "position:fixed;left:-10000px;top:0;width:192px;height:192px";
    document.body.append(referenceCanvas);
    referenceRenderer = await createRenderer(
      referenceCanvas,
      (error) => errors.push(error.message),
      { pathBackend: "canvas", pixelRatio },
    );
    for (const size of [72, 144])
      for (const fixture of slugFixtures) {
        const overlay = one({
          ...makeIcon(fixture.graphic),
          width: size,
          height: size,
        });
        const actual = await capture(overlay);
        referenceRenderer.render({ background: black, children: [] }, overlay);
        await referenceRenderer.whenIdle();
        const context = new OffscreenCanvas(
          referenceCanvas.width,
          referenceCanvas.height,
        ).getContext("2d")!;
        context.drawImage(referenceCanvas, 0, 0);
        const reference = context.getImageData(
          0,
          0,
          referenceCanvas.width,
          referenceCanvas.height,
        ).data;
        compareSilhouettes(
          reference,
          actual,
          canvas.width,
          canvas.height,
          `${fixture.name} at ${size}px`,
        );
      }
    // These strokes have enough width to judge their topology and offset
    // boundaries with a tighter tolerance than the subpixel fixture deck.
    for (const size of [72, 144])
      for (const fixture of slugStrokeFixtures) {
        const overlay = one({
          ...makeIcon(fixture.graphic),
          width: size,
          height: size,
        });
        const actual = await capture(overlay);
        referenceRenderer.render({ background: black, children: [] }, overlay);
        await referenceRenderer.whenIdle();
        const context = new OffscreenCanvas(
          referenceCanvas.width,
          referenceCanvas.height,
        ).getContext("2d")!;
        context.drawImage(referenceCanvas, 0, 0);
        const reference = context.getImageData(
          0,
          0,
          referenceCanvas.width,
          referenceCanvas.height,
        ).data;
        compareSilhouettes(
          reference,
          actual,
          canvas.width,
          canvas.height,
          `${fixture.name} at ${size}px`,
          true,
        );
      }
    // High camera zoom must not create an oversized transient mask every frame.
    // At DPR 2 this requests 4096px of coverage before the document mask cap.
    const enlarged = one({
      ...makeIcon(compoundGraphic),
      width: 256,
      height: 256,
      transform: { a: 8, b: 0, c: 0, d: 8, tx: 0, ty: 0 },
    });
    renderer.render({ background: black, children: [] }, enlarged);
    await renderer.whenIdle();
    renderer.render({ background: black, children: [] }, enlarged);
    await renderer.whenIdle();
    if (renderer.getStats().raster.iconMasks !== 0) {
      throw new Error(
        "An unchanged high-zoom icon regenerated its oversized coverage mask",
      );
    }
    await renderer.whenIdle();
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer?.destroy();
    referenceRenderer?.destroy();
    canvas.remove();
    referenceCanvas?.remove();
  }
}
