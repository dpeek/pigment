import type { SolidPaint } from "../src/core/paint";
import { createRenderer } from "../src/renderer";
import type { RectNode } from "../src/scene";

const solid = (r: number, g: number, b: number): SolidPaint => ({
  type: "solid",
  color: { r, g, b, a: 1 },
});
const image = { type: "image", assetId: "pattern" } as const;
const wide: RectNode = {
  type: "rect",
  id: "wide",
  x: 8,
  y: 8,
  width: 80,
  height: 16,
  fill: image,
};

/** Five cells across and three down, with distinct colors and alpha in the middle row. */
async function pattern(): Promise<ImageBitmap> {
  const source = new OffscreenCanvas(40, 24);
  const context = source.getContext("2d")!;
  for (const [x, y, color] of [
    [16, 0, "#ffff00"],
    [16, 16, "#ff00ff"],
    [0, 8, "#ff0000"],
    [8, 8, "#00ff00"],
    [16, 8, "#a0502880"],
    [32, 8, "#0000ff"],
  ] as const) {
    context.fillStyle = color;
    context.fillRect(x, y, 8, 8);
  }
  return createImageBitmap(source);
}

function expectPixel(
  image: ImageData,
  x: number,
  y: number,
  expected: readonly number[],
  name: string,
): void {
  const index = 4 * (image.width * y + x);
  const actual = image.data.subarray(index, index + 4);
  if (
    expected.some((value, channel) => Math.abs(value - actual[channel]) > 2)
  ) {
    throw new Error(
      `Image fill (${name}) at ${x},${y}: expected ${expected}, got ${actual}`,
    );
  }
}

export async function verifyImageFillRendering(): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;left:-400px;top:0;width:192px;height:88px";
  document.body.append(canvas);
  const errors: string[] = [];
  const renderer = await createRenderer(
    canvas,
    (error) => errors.push(error.message),
    { pixelRatio: 1 },
  );
  try {
    const readback = (): ImageData => {
      const context = new OffscreenCanvas(
        canvas.width,
        canvas.height,
      ).getContext("2d")!;
      context.drawImage(canvas, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    };
    const capture = (...children: RectNode[]): ImageData => {
      renderer.render({ background: solid(0, 0, 0), children });
      return readback();
    };
    const black = [0, 0, 0],
      red = [255, 0, 0],
      blue = [0, 0, 255],
      yellow = [255, 255, 0];
    expectPixel(capture(wide), 16, 10, black, "unregistered image");
    const bitmap = await pattern();
    renderer.registerImage("pattern", bitmap);
    bitmap.close();

    // The wide rectangle crops to the middle row and the tall rectangle to the middle column.
    const horizontal = capture(wide);
    expectPixel(horizontal, 16, 10, red, "wide top left");
    expectPixel(horizontal, 80, 22, blue, "wide bottom right");
    const vertical = capture({ ...wide, width: 16, height: 48 });
    expectPixel(vertical, 10, 16, yellow, "tall top left");
    expectPixel(vertical, 21, 48, [255, 0, 255], "tall bottom right");
    const rotated = capture({
      ...wide,
      x: 0,
      y: 0,
      transform: { a: 0, b: 1, c: -1, d: 0, tx: 40, ty: 0 },
    });
    expectPixel(rotated, 32, 8, red, "rotated left cell");
    expectPixel(rotated, 32, 72, blue, "rotated right cell");

    const topLeft = { x: 0, y: 0 },
      bottomRight = { x: 1, y: 1 };
    const topCrop = { ...wide, fill: { ...image, position: topLeft } };
    const bottomCrop = {
      ...wide,
      x: 100,
      id: "bottom-crop",
      fill: { ...image, position: bottomRight },
    };
    const shared = capture(topCrop, bottomCrop);
    expectPixel(shared, 48, 16, yellow, "top crop on shared image");
    expectPixel(shared, 140, 16, [255, 0, 255], "bottom crop on shared image");
    expectPixel(
      capture({ ...topCrop, width: 16, height: 48 }),
      16,
      32,
      red,
      "left crop after resize",
    );
    expectPixel(
      capture({ ...bottomCrop, width: 16, height: 48 }),
      108,
      32,
      blue,
      "right crop after resize",
    );

    const contain = { ...image, fit: "contain" } as const;
    const rightFit = {
      ...wide,
      height: 24,
      fill: { ...contain, position: bottomRight },
    };
    const fitBackground = {
      ...wide,
      height: 24,
      id: "fit-background",
      fill: solid(0, 1, 0),
    };
    const fit = capture(fitBackground, rightFit);
    expectPixel(
      fit,
      32,
      20,
      [0, 255, 0],
      "wide fit reveals the underlying layer in its left margin",
    );
    expectPixel(
      fit,
      50,
      20,
      red,
      "right-aligned fit starts at the first source column",
    );
    expectPixel(
      fit,
      84,
      20,
      blue,
      "right-aligned fit ends at the last source column",
    );
    const tallFit = capture({ ...rightFit, width: 40, height: 64 });
    expectPixel(tallFit, 28, 39, black, "tall fit leaves the top margin empty");
    expectPixel(
      tallFit,
      28,
      52,
      yellow,
      "bottom-aligned fit includes top source row",
    );
    expectPixel(
      tallFit,
      28,
      68,
      [255, 0, 255],
      "bottom-aligned fit includes bottom source row",
    );
    const fitShadow = capture({
      ...rightFit,
      dropShadow: {
        offsetX: 96,
        offsetY: 0,
        blur: 0,
        color: { r: 1, g: 1, b: 0, a: 1 },
      },
    });
    expectPixel(fitShadow, 128, 20, black, "fit margin casts no shadow");
    expectPixel(
      fitShadow,
      146,
      20,
      yellow,
      "fit shadow follows aligned source pixels",
    );

    const card: RectNode = {
      ...wide,
      height: 48,
      cornerRadius: 12,
      stroke: { width: 4, paint: solid(1, 1, 1) },
    };
    const backed: RectNode = {
      ...card,
      id: "back",
      cornerRadius: 0,
      stroke: undefined,
      fill: solid(0, 0, 1),
    };
    const front: RectNode = {
      ...wide,
      id: "front",
      x: 12,
      y: 28,
      width: 8,
      height: 8,
      fill: solid(0, 1, 0),
    };
    const composited = capture(
      backed,
      { ...card, fill: { ...image, opacity: 0.5 } },
      front,
    );
    expectPixel(composited, 8, 8, blue, "rounded corner");
    expectPixel(composited, 48, 10, [255, 255, 255], "inset stroke");
    expectPixel(composited, 16, 32, [0, 255, 0], "later sibling");
    expectPixel(
      composited,
      48,
      32,
      [40, 20, 201],
      "source alpha multiplied by fill opacity",
    );
    expectPixel(
      composited,
      64,
      32,
      blue,
      "earlier sibling through transparent pixels",
    );

    const glass: RectNode = {
      ...card,
      stroke: {
        width: 6,
        paint: {
          type: "liquid-glass",
          color: { r: 1, g: 1, b: 1, a: 1 },
          lens: { bend: 0, zoom: 1, rim: 0 },
        },
      },
    };
    const glassStroke = capture(backed, glass);
    expectPixel(glassStroke, 32, 32, [0, 255, 0], "image inside glass stroke");
    expectPixel(
      glassStroke,
      48,
      10,
      blue,
      "glass stroke sampling the backdrop",
    );
    const shadow = capture({
      ...wide,
      dropShadow: {
        offsetX: 96,
        offsetY: 0,
        blur: 0,
        color: { r: 1, g: 1, b: 0, a: 1 },
      },
    });
    expectPixel(shadow, 112, 16, yellow, "shadow tint");
    expectPixel(
      shadow,
      144,
      16,
      [128, 128, 0],
      "shadow from semitransparent texels",
    );
    expectPixel(shadow, 160, 16, black, "shadow through transparent texels");

    const replacement = await createImageBitmap(
      new ImageData(new Uint8ClampedArray([255, 255, 0, 255]), 1, 1),
    );
    renderer.registerImage("other", replacement);
    const subpixelFit = {
      ...wide,
      id: "fit-aa",
      x: 8.25,
      width: 64,
      height: 16,
      fill: { ...contain, assetId: "other" },
    };
    expectPixel(
      capture(subpixelFit),
      32,
      16,
      [191, 191, 0],
      "antialiased interior fit edge",
    );
    expectPixel(
      capture({ ...subpixelFit, width: 16.25 }),
      8,
      16,
      [159, 159, 0],
      "fractional margin at shape edge",
    );
    const roundedFit = {
      ...subpixelFit,
      cornerRadius: 8,
      fill: { ...subpixelFit.fill, position: topLeft },
    };
    const edge = capture(roundedFit);
    expectPixel(edge, 8, 8, black, "rounded fit corner");
    const roundedCover = capture({
      ...roundedFit,
      fill: { ...roundedFit.fill, fit: "cover" },
    });
    const edgeIndex = 4 * (roundedCover.width * 16 + 8);
    expectPixel(
      edge,
      8,
      16,
      Array.from(roundedCover.data.subarray(edgeIndex, edgeIndex + 4)),
      "aligned edge has single AA coverage",
    );
    const preview = {
      ...subpixelFit,
      checkerboard: { cellSize: 4, light: 0.6, dark: 0.4 },
    };
    renderer.render(
      { background: solid(0, 0, 0), children: [] },
      { rectangles: [preview], labels: [], icons: [] },
    );
    expectPixel(
      readback(),
      21,
      17,
      [102, 102, 102],
      "fit preview shows checkerboard through margin",
    );
    const mixed = capture(
      wide,
      {
        ...wide,
        id: "other",
        x: 28,
        width: 12,
        fill: { type: "image", assetId: "other" },
      },
      { ...wide, id: "repeat", x: 92 },
    );
    expectPixel(mixed, 32, 16, yellow, "overlapping second image");
    expectPixel(mixed, 100, 16, red, "reused first image");
    renderer.registerImage("pattern", replacement);
    replacement.close();
    expectPixel(capture(wide), 16, 10, yellow, "replaced asset");
    expectPixel(
      capture({ ...wide, fillEnabled: false }),
      16,
      10,
      black,
      "disabled fill",
    );
    renderer.removeImage("pattern");
    expectPixel(capture(wide), 16, 10, black, "removed asset");
    await renderer.whenIdle();
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer.destroy();
    canvas.remove();
  }
}
