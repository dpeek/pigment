import { cameraTransform, type Camera } from "../src/core/camera";
import {
  compose,
  invert,
  rotation,
  transformPoint,
  translation,
} from "../src/core/geometry";
import { roundedRectDistance } from "../src/core/shapes";
import type { SolidPaint } from "../src/core/paint";
import { createRenderer } from "../src/renderer";
import {
  localizeGeometry,
  type FrameNode,
  type RectNode,
  type SceneNode,
} from "../src/scene";
import { sizeTextNode } from "../src/text-layout";
import type { UiOverlay } from "../src/ui";

const solid = (r: number, g: number, b: number): SolidPaint => ({
  type: "solid",
  color: { r, g, b, a: 1 },
});
const black = solid(0, 0, 0),
  red = solid(1, 0, 0),
  blue = solid(0, 0, 1),
  green = solid(0, 1, 0);
const flood: RectNode = {
  type: "rect",
  id: "flood",
  x: -200,
  y: -200,
  width: 400,
  height: 400,
  fill: red,
};
const frameOrigin = { x: 16, y: 12 };
const frame: FrameNode = localizeGeometry({
  type: "frame" as const,
  id: "frame",
  ...frameOrigin,
  width: 62,
  height: 48,
  cornerRadius: 16,
  clipContent: true,
  children: [flood],
});
function inFrame<T extends Exclude<SceneNode, FrameNode>>(node: T): T {
  return { ...node, x: node.x - frameOrigin.x, y: node.y - frameOrigin.y };
}

function checkPixel(
  image: ImageData,
  x: number,
  y: number,
  rgb: ArrayLike<number>,
  label: string,
) {
  const i = 4 * (y * image.width + x);
  for (let c = 0; c < 3; c++) {
    if (Math.abs(image.data[i + c] - rgb[c]) > 2) {
      throw new Error(
        `Frame clip (${label}) at ${x},${y}: got ${image.data.slice(i, i + 3)}, expected ${rgb}`,
      );
    }
  }
}

export async function verifyFrameClipRendering(): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;left:-400px;top:0;width:100px;height:80px";
  document.body.append(canvas);
  const errors: string[] = [];
  const dpr = 2;
  const renderer = await createRenderer(
    canvas,
    (error) => errors.push(error.message),
    { pixelRatio: dpr },
  );
  try {
    const capture = (
      children: SceneNode[],
      camera?: Camera,
      background = black,
      overlay?: UiOverlay,
    ): ImageData => {
      renderer.render({ background, children }, overlay, camera);
      const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext(
        "2d",
      )!;
      ctx.drawImage(canvas, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    };
    checkPixel(
      capture([{ ...frame, clipContent: undefined }]),
      2,
      2,
      [255, 0, 0],
      "unclipped overflow",
    );
    const square = capture([{ ...frame, cornerRadius: undefined }]);
    checkPixel(square, 2, 2, [0, 0, 0], "square overflow");
    checkPixel(square, 17 * dpr, 13 * dpr, [255, 0, 0], "square corner");
    const rounded = capture([frame]);
    checkPixel(rounded, 17 * dpr, 13 * dpr, [0, 0, 0], "rounded corner");
    checkPixel(rounded, 45 * dpr, 35 * dpr, [255, 0, 0], "rounded interior");
    const overlap = capture([
      { ...frame, children: [{ ...flood, id: "behind", fill: blue }, flood] },
    ]);
    let edgePixels = 0;
    for (let i = 0; i < rounded.data.length; i += 4) {
      if (rounded.data[i] < 12 || rounded.data[i] > 243) continue;
      edgePixels++;
      // The opaque red child covers the blue child before the common AA mask is applied.
      checkPixel(
        overlap,
        (i / 4) % overlap.width,
        Math.floor(i / 4 / overlap.width),
        [rounded.data[i], 0, 0],
        "group edge",
      );
    }
    if (edgePixels < 8) throw new Error("Frame clip lacks an antialiased edge");

    const border = { width: 5, paint: blue };
    const geometry = {
      ...frameOrigin,
      width: frame.width,
      height: frame.height,
      cornerRadius: frame.cornerRadius,
    };
    const emptyRect: RectNode = {
      type: "rect",
      id: "reference",
      ...geometry,
      fill: red,
      stroke: border,
    };
    const reference = capture([emptyRect]);
    const patch: RectNode = {
      ...flood,
      x: 34,
      y: 22,
      width: 20,
      height: 20,
      fill: green,
    };
    const localPatch = inFrame(patch);
    const withPatch = capture([emptyRect, patch]);
    for (const clipContent of [true, false]) {
      const painted = capture([
        {
          ...frame,
          clipContent,
          fill: red,
          stroke: border,
          children: [localPatch],
        },
      ]);
      for (let y = 0; y < painted.height; y++)
        for (let x = 0; x < painted.width; x++) {
          const i = 4 * (y * painted.width + x);
          checkPixel(
            painted,
            x,
            y,
            withPatch.data.subarray(i, i + 3),
            "frame fill and border coverage",
          );
        }
      const fullBleed = capture([
        {
          ...frame,
          clipContent,
          fill: blue,
          stroke: border,
          children: [flood],
        },
      ]);
      checkPixel(
        fullBleed,
        17 * dpr,
        35 * dpr,
        [0, 0, 255],
        "border covers child",
      );
      checkPixel(
        fullBleed,
        40 * dpr,
        35 * dpr,
        [255, 0, 0],
        "child covers fill",
      );
      checkPixel(
        fullBleed,
        2,
        2,
        clipContent ? [0, 0, 0] : [255, 0, 0],
        "optional child clip",
      );
      if (clipContent) {
        for (let i = 0; i < reference.data.length; i += 4) {
          checkPixel(
            fullBleed,
            (i / 4) % reference.width,
            Math.floor(i / 4 / reference.width),
            reference.data.subarray(i, i + 3),
            "full-bleed child and foreground border share one outer edge",
          );
        }
      }
    }

    const shadowed: FrameNode = {
      ...frame,
      fill: green,
      children: [localPatch],
      dropShadow: { offsetX: 12, offsetY: 2, blur: 0, color: red.color },
    };
    checkPixel(
      capture([shadowed]),
      84 * dpr,
      35 * dpr,
      [255, 0, 0],
      "own shadow extends beyond content clip",
    );
    checkPixel(
      capture([
        {
          ...frame,
          id: "parent",
          width: 66,
          children: [{ ...shadowed, transform: undefined }],
        },
      ]),
      84 * dpr,
      35 * dpr,
      [0, 0, 0],
      "ancestor clips frame shadow",
    );

    // Clipped content already contains the backdrop. Blending it over that
    // backdrop a second time would brighten the blue channel under translucent red.
    const dimBlue: SolidPaint = { ...blue, color: { ...blue.color, a: 0.5 } };
    const dimRed = {
      ...flood,
      fill: { ...red, color: { ...red.color, a: 0.5 } },
    };
    const plain = capture([dimRed], undefined, dimBlue);
    const grouped = capture(
      [{ ...frame, children: [dimRed] }],
      undefined,
      dimBlue,
    );
    const center = 4 * (35 * dpr * plain.width + 45 * dpr);
    checkPixel(
      grouped,
      45 * dpr,
      35 * dpr,
      plain.data.subarray(center, center + 3),
      "translucent backdrop",
    );

    // Check the intersection of two independent local outlines under parent and camera transforms.
    const bitmap = await createImageBitmap(
      new ImageData(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1),
    );
    try {
      renderer.registerImage("pixel", bitmap);
    } finally {
      bitmap.close();
    }
    const fitted: FrameNode = {
      ...frame,
      fill: {
        type: "image",
        assetId: "pixel",
        fit: "contain",
        position: { x: 1, y: 0 },
      },
      children: [localPatch],
    };
    const imageFill = capture([fitted]);
    checkPixel(
      imageFill,
      20 * dpr,
      40 * dpr,
      [0, 0, 0],
      "frame image Fit leaves transparent margin",
    );
    checkPixel(
      imageFill,
      65 * dpr,
      40 * dpr,
      [255, 0, 0],
      "frame image Fit aligns to right",
    );
    const innerTransform = compose(
      translation(7, 8),
      compose(rotation(-0.4), translation(3, 3)),
    );
    const outerTransform = compose(
      translation(20, 10),
      compose(rotation(0.25), translation(2, 1)),
    );
    const inner: FrameNode = {
      ...frame,
      id: "inner",
      width: 52,
      height: 31,
      transform: innerTransform,
      children: [{ ...flood, fill: { type: "image", assetId: "pixel" } }],
    };
    const outer: FrameNode = {
      ...frame,
      width: 40,
      height: 40,
      transform: outerTransform,
      children: [inner],
    };
    const camera = { x: 4, y: 5, zoom: 1.15 };
    const nested = capture([outer], camera);
    const outerToScreen = compose(cameraTransform(camera), outerTransform);
    const outlines = [
      [outer, invert(outerToScreen)!],
      [inner, invert(compose(outerToScreen, innerTransform))!],
    ] as const;
    for (let y = 0; y < nested.height; y += 2)
      for (let x = 0; x < nested.width; x += 2) {
        const distances = outlines.map(([node, inverse]) => {
          const p = transformPoint(inverse, {
            x: (x + 0.5) / dpr,
            y: (y + 0.5) / dpr,
          });
          return roundedRectDistance(
            { x: p.x - node.x, y: p.y - node.y },
            node.width,
            node.height,
            node.cornerRadius,
          );
        });
        const distance = Math.max(...distances);
        if (Math.abs(distance) > 1.5)
          checkPixel(
            nested,
            x,
            y,
            distance < 0 ? [255, 0, 0] : [0, 0, 0],
            "nested image",
          );
      }

    // A transparent group leaves the preceding backdrop available to the glass shader.
    const stripe: RectNode = {
      ...flood,
      id: "stripe",
      x: 36,
      width: 6,
      fill: green,
    };
    const glass: RectNode = {
      ...flood,
      id: "lens",
      x: 0,
      y: 0,
      width: 96,
      height: 72,
      fill: {
        type: "liquid-glass",
        color: { r: 1, g: 1, b: 1, a: 1 },
        lens: { bend: 0, zoom: 1.5, rim: 0 },
      },
    };
    const label = sizeTextNode({
      type: "text",
      id: "text",
      x: 4,
      y: 23,
      text: "H H",
      fontSize: 34,
      fill: red,
    });
    const icon: SceneNode = {
      type: "icon",
      id: "icon",
      iconId: "minus",
      x: 53,
      y: 34,
      width: 46,
      height: 46,
      fill: green,
    };
    const before = [{ ...flood, fill: blue }, stripe];
    const after = { ...flood, id: "later", x: 10, y: 28, width: 20, height: 8 };
    const children = [glass, label, icon];
    const glassFrame = capture([
      ...before,
      { ...frame, fill: glass.fill, children: [localPatch] },
    ]);
    const glassRect = capture([
      ...before,
      { ...emptyRect, fill: glass.fill, stroke: undefined },
      patch,
    ]);
    for (let i = 0; i < glassRect.data.length; i += 4) {
      checkPixel(
        glassFrame,
        (i / 4) % glassRect.width,
        Math.floor(i / 4 / glassRect.width),
        glassRect.data.subarray(i, i + 3),
        "glass frame samples backing scene",
      );
    }
    // A magnifying glass border reads a child stripe that lies outside the border itself.
    const glassBorder = {
      width: 8,
      paint: {
        type: "liquid-glass",
        color: { r: 1, g: 1, b: 1, a: 1 },
        lens: { bend: 0, zoom: 1.5, rim: 0 },
      },
    } as const;
    const childStripe = { ...stripe, x: frameOrigin.x + 11, width: 10 };
    const magnifiedBorder: FrameNode = {
      ...frame,
      fill: blue,
      stroke: glassBorder,
      children: [inFrame(childStripe)],
    };
    const borderResult = capture([magnifiedBorder]);
    const emptyGlassFrame = capture([{ ...magnifiedBorder, children: [] }]);
    checkPixel(
      emptyGlassFrame,
      19 * dpr,
      36 * dpr,
      [0, 0, 255],
      "glass border sees empty frame fill",
    );
    const expectedBorder = capture([
      { ...emptyRect, fill: blue, stroke: undefined },
      childStripe,
      { ...emptyRect, fill: undefined, stroke: glassBorder },
    ]);
    const borderX = 19 * dpr,
      borderY = 36 * dpr,
      borderIndex = 4 * (borderY * borderResult.width + borderX);
    if (expectedBorder.data[borderIndex + 1] < 100)
      throw new Error("Glass border fixture must refract the green child");
    checkPixel(
      borderResult,
      borderX,
      borderY,
      expectedBorder.data.subarray(borderIndex, borderIndex + 3),
      "glass stroke sees child",
    );

    const unmasked = capture([...before, ...children, after]);
    const withoutFrame = capture([...before, after]);
    const clipped = capture([
      ...before,
      { ...frame, children: children.map(inFrame) },
      after,
    ]);
    for (let y = 0; y < clipped.height; y++)
      for (let x = 0; x < clipped.width; x++) {
        const distance = roundedRectDistance(
          {
            x: (x + 0.5) / dpr - frameOrigin.x,
            y: (y + 0.5) / dpr - frameOrigin.y,
          },
          frame.width,
          frame.height,
          frame.cornerRadius,
        );
        if (Math.abs(distance) < 2) continue;
        const i = 4 * (y * clipped.width + x);
        const expected = distance < 0 ? unmasked : withoutFrame;
        checkPixel(
          clipped,
          x,
          y,
          expected.data.subarray(i, i + 3),
          "text, icon, glass and sibling order",
        );
      }

    const chrome = {
      rectangles: [
        {
          ...glass,
          x: 22,
          y: 32,
          width: 22,
          height: 24,
          cornerRadius: 8,
          occludesForeground: true,
        },
        {
          ...emptyRect,
          x: 36,
          y: 32,
          width: 24,
          height: 24,
          cornerRadius: 8,
          stroke: undefined,
          fill: { ...blue, color: { ...blue.color, a: 0.5 } },
          occludesForeground: true,
        },
      ],
      labels: [],
      icons: [],
    };
    const innerClip = {
      ...frame,
      transform: translation(12, 0),
      width: 70,
      height: 50,
      cornerRadius: 14,
    };
    const referenceChrome = capture([], undefined, black, chrome);
    const foreground = capture([], undefined, black, {
      ...chrome,
      foreground: [
        {
          rectangles: [flood],
          labels: [],
          icons: [],
          clipFrames: [frame, innerClip],
        },
      ],
    });
    for (const x of [24, 40, 50]) {
      const i = 4 * (42 * dpr * foreground.width + x * dpr);
      checkPixel(
        foreground,
        x * dpr,
        42 * dpr,
        referenceChrome.data.subarray(i, i + 3),
        "glass and overlapping chrome hide foreground",
      );
    }
    checkPixel(
      foreground,
      23 * dpr,
      33 * dpr,
      [255, 0, 0],
      "foreground visible at rounded chrome corner",
    );
    checkPixel(
      foreground,
      72 * dpr,
      42 * dpr,
      [255, 0, 0],
      "foreground outside chrome",
    );
    checkPixel(
      foreground,
      17 * dpr,
      13 * dpr,
      [0, 0, 0],
      "foreground outer rounded clip",
    );
    checkPixel(
      foreground,
      75 * dpr,
      49 * dpr,
      [0, 0, 0],
      "foreground inner rounded clip",
    );

    await renderer.whenIdle();
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer.destroy();
    canvas.remove();
  }
}
