import { createRenderer } from "../src/renderer";
import type { Color } from "../src/core/color";
import type { Paint } from "../src/core/paint";
import type { RectNode } from "../src/scene";
import type { UiRect } from "../src/ui";
import { paintSwatch } from "../src/ui/paint-swatch";

const gray = (byte: number, a = 1): Color => ({
  r: byte / 255,
  g: byte / 255,
  b: byte / 255,
  a,
});
const solid = (color: Color): Paint => ({ type: "solid", color });
const ramp = (start: Color, end: Color): Paint => ({
  type: "linear-gradient",
  start: { x: 32, y: 0 },
  end: { x: 288, y: 0 },
  colors: [start, end],
});

/** Check the 8-bit pixels written by the production render pipeline, including blending. */
export async function verifyGradientRendering(): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;left:-400px;top:0;width:320px;height:64px";
  const errors: string[] = [];
  const renderer = await createRenderer(canvas, (error) =>
    errors.push(error.message),
  );
  document.body.append(canvas);
  try {
    const rect: RectNode = {
      type: "rect",
      id: "sample",
      x: 0,
      y: 0,
      width: 320,
      height: 64,
    };
    const paint = ramp(gray(32), gray(36));
    const white = solid(gray(255));
    const capture = (): ImageData => {
      const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext(
        "2d",
      )!;
      ctx.drawImage(canvas, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    };
    const read = (background: Paint, ...children: RectNode[]): ImageData => {
      renderer.render({ background, children });
      return capture();
    };
    // Average a block of physical pixels against the ideal (unquantized) ramp.
    // A band rounded to a single 8-bit value fails at the quarter-step sample.
    const checkPatch = (
      name: string,
      image: ImageData,
      cssX: number,
      expected: (x: number) => number,
    ) => {
      const scale = image.width / rect.width;
      const left = Math.round(cssX * scale) - 4,
        top = Math.floor((image.height - 8) / 2);
      let total = 0;
      for (let dy = 0; dy < 8; dy++)
        for (let dx = 0; dx < 8; dx++) {
          const index = 4 * ((top + dy) * image.width + left + dx);
          const value = image.data[index];
          const target = expected((left + dx + 0.5) / scale);
          if (
            value < Math.floor(target) ||
            value > Math.ceil(target) ||
            image.data[index + 1] !== value ||
            image.data[index + 2] !== value ||
            image.data[index + 3] !== 255
          ) {
            throw new Error(
              `${name}: unexpected pixel at ${left + dx}, ${top + dy}`,
            );
          }
          total += value;
        }
      const average = total / 64,
        target = expected((left + 4) / scale);
      if (Math.abs(average - target) > 0.08)
        throw new Error(
          `${name}: block average ${average}, expected ${target}`,
        );
    };
    const expected = (x: number) => 32 + (x - 32) / 64;
    const background = read(paint);
    checkPatch("Background", background, 48, expected);
    checkPatch("Fill", read(white, { ...rect, fill: paint }), 48, expected);
    checkPatch(
      "Stroke",
      read(white, { ...rect, stroke: { width: 40, paint } }),
      48,
      expected,
    );
    const fade = ramp(gray(0, 32 / 255), gray(0, 36 / 255));
    checkPatch(
      "Alpha gradient over white",
      read(white, { ...rect, fill: fade }),
      48,
      (x) => 255 - expected(x),
    );
    const shadow = read(white, {
      ...rect,
      x: -320,
      y: -160,
      height: 384,
      fill: white,
      dropShadow: {
        offsetX: 48,
        offsetY: 0,
        blur: 240,
        color: gray(0, 8.5 / 255),
      },
    });
    checkPatch("Soft shadow", shadow, 48, (x) => {
      const t = 0.5 - (x - 48) / 480;
      return 255 - 8.5 * t * t * (3 - 2 * t);
    });
    const flat = gray(72.4);
    checkPatch("Solid", read(solid(flat)), 48, () => 72);
    checkPatch("Identical stops", read(ramp(flat, flat)), 48, () => 72);
    checkPatch("Clamped stop", read(ramp(flat, gray(80))), 16, () => 72);
    const repeat = read(paint);
    if (
      !background.data.every((value, index) => value === repeat.data[index])
    ) {
      throw new Error("Gradient pixels changed between identical frames");
    }

    // Each corner of a disabled swatch should match a single rounded rectangle
    // of the paint, checker tile and disabled tint already composited together.
    const bounds = { x: 32, y: 20, width: 24, height: 24 };
    const field = solid(gray(29));
    const readSwatch = (swatch: UiRect) => {
      renderer.render(
        { background: field, children: [] },
        { rectangles: [swatch], labels: [], icons: [] },
      );
      return capture();
    };
    const swatch = paintSwatch(
      "shadow-preview",
      bounds,
      solid(gray(0, 0.32)),
      2,
      gray(29, 0.6),
    );
    const preview = readSwatch(swatch);
    const reference = (tile: number) =>
      read(field, {
        ...rect,
        ...bounds,
        cornerRadius: 2,
        fill: solid(gray(29 * 0.6 + 255 * tile * 0.68 * 0.4)),
      });
    const light = reference(0.65),
      dark = reference(0.35);
    const scaleX = preview.width / rect.width,
      scaleY = preview.height / rect.height;
    for (const right of [false, true])
      for (const bottom of [false, true]) {
        const x = bounds.x + (right ? bounds.width : 0),
          y = bounds.y + (bottom ? bounds.height : 0);
        const expected = right === bottom ? light : dark;
        for (
          let py = Math.floor((y - 4) * scaleY);
          py < (y + 4) * scaleY;
          py++
        ) {
          for (
            let px = Math.floor((x - 4) * scaleX);
            px < (x + 4) * scaleX;
            px++
          ) {
            const index = 4 * (py * preview.width + px);
            if (Math.abs(preview.data[index] - expected.data[index]) > 1) {
              throw new Error(
                `Paint swatch corner at ${px}, ${py}: got ${preview.data[index]}, expected ${expected.data[index]}`,
              );
            }
          }
        }
      }
    // Place the first tile boundary through a physical pixel's center.
    const boundary = Math.round((bounds.x + 6) * scaleX);
    const shifted = { ...bounds, x: (boundary + 0.5) / scaleX - 6 };
    const checker = readSwatch(
      paintSwatch("transparent-preview", shifted, solid(gray(0, 0))),
    );
    const row = Math.floor((bounds.y + 3) * scaleY);
    const halfway = checker.data[4 * (row * checker.width + boundary)];
    if (Math.abs(halfway - 127.5) > 1)
      throw new Error(
        `Checker tile boundary: got ${halfway}, expected half of each shade`,
      );
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer.destroy();
    canvas.remove();
  }
}
