import { renderGalleryImage, renderShareImage } from "../src/board/preview";
import { createRenderer } from "../src/renderer";
import type { Color } from "../src/core/color";
import { samplePaint } from "../src/core/paint";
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
    // Real storage-buffer reads, including growth past the initial allocation,
    // distinct fill/stroke ranges, hard edges, and a translucent middle stop.
    const multi: Paint = {
      type: "linear-gradient",
      start: { x: 0, y: 0 },
      end: { x: 320, y: 0 },
      stops: [
        { offset: 0.1, color: gray(40) },
        { offset: 0.3, color: gray(120, 0.5) },
        { offset: 0.5, color: gray(60) },
        { offset: 0.5, color: gray(190) },
        { offset: 0.9, color: gray(80) },
      ],
    };
    const stripe: Paint = {
      ...multi,
      stops: Array.from({ length: 21 }, (_, i) => ({
        offset: i / 20,
        color: gray(i * 10),
      })),
    };
    const image = read(white, {
      ...rect,
      fill: multi,
      stroke: { width: 8, paint: stripe },
    });
    const checkRamp = (image: ImageData, paint: Paint, y: number) => {
      const row = Math.floor((y * image.height) / rect.height);
      for (let col = 2; col < image.width - 2; col++) {
        const x = ((col + 0.5) * rect.width) / image.width;
        if (x < 10 || x > 310) continue;
        const c = samplePaint(paint, {
          x,
          y: ((row + 0.5) * rect.height) / image.height,
        });
        [c.r, c.g, c.b].forEach((channel, i) => {
          const expected = (channel + 1 - c.a) * 255;
          const actual = image.data[4 * (row * image.width + col) + i];
          if (Math.abs(expected - actual) > 2)
            throw new Error(
              `Gradient at ${x},${y}, channel ${i}: expected ${expected}, got ${actual}`,
            );
        });
      }
    };
    checkRamp(image, multi, 32);
    checkRamp(image, stripe, 4);
    checkRamp(read(stripe), stripe, 32);
    const red = { r: 1, g: 0, b: 0, a: 1 },
      blue = { r: 0, g: 0, b: 1, a: 1 };
    const perceptual: Paint = {
      ...multi,
      interpolation: "oklab",
      stops: [
        { offset: 0, color: red },
        { offset: 0.45, color: { ...blue, a: 0.35 } },
        { offset: 0.8, color: { r: 0, g: 1, b: 0, a: 1 } },
        { offset: 1, color: { ...red, a: 0 } },
      ],
    };
    checkRamp(read(white, { ...rect, fill: perceptual }), perceptual, 32);
    const legacy: Paint = {
      type: "linear-gradient",
      start: multi.start,
      end: multi.end,
      colors: [red, blue],
      interpolation: "oklab",
    };
    checkRamp(read(legacy), legacy, 32);
    const collapsed = { ...multi, end: multi.start };
    checkPatch("Collapsed multi-stop gradient", read(collapsed), 100, () => 40);
    // Compare actual fragment output against CPU samples in all quadrants.
    // The two axes are intentionally skewed to catch transposed bases.
    for (const type of [
      "radial-gradient",
      "angular-gradient",
      "diamond-gradient",
    ] as const) {
      const centered: Paint = {
        type,
        start: { x: 160, y: 32 },
        end: { x: 209, y: 44 },
        secondary: { x: 155, y: 55 },
        stops: [
          { offset: 0, color: gray(220) },
          { offset: 0.34, color: gray(20, 0.4) },
          { offset: 1, color: gray(80) },
        ],
      };
      const lab: Paint = {
        ...centered,
        interpolation: "oklab",
        stops: perceptual.stops,
      };
      checkRamp(
        read(white, { ...rect, stroke: { width: 40, paint: lab } }),
        lab,
        32.5,
      );
      for (const [name, frame] of [
        ["fill", read(white, { ...rect, fill: centered })],
        [
          "stroke",
          read(white, { ...rect, stroke: { width: 40, paint: centered } }),
        ],
      ] as const) {
        for (let row = 2; row < frame.height - 2; row += 3) {
          for (let col = 2; col < frame.width - 2; col += 5) {
            const x = ((col + 0.5) * rect.width) / frame.width,
              y = ((row + 0.5) * rect.height) / frame.height;
            const c = samplePaint(centered, { x, y });
            const expected = (c.r + 1 - c.a) * 255;
            const actual = frame.data[4 * (row * frame.width + col)];
            if (Math.abs(expected - actual) > 2)
              throw new Error(
                `${type} ${name} at ${x}, ${y}: expected ${expected}, got ${actual}`,
              );
          }
        }
      }
      checkPatch(
        type + " singular",
        read({ ...centered, secondary: centered.end }),
        140,
        () => 220,
      );
    }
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
    // Recents render offscreen with their own camera, leaving the editor frame intact.
    const original = read(white);
    const url = renderer.thumbnail(
      {
        background: solid(gray(0)),
        children: [{ ...rect, x: 1000, fill: white }],
      },
      { x: -1000, y: 0, zoom: 1 },
      640,
      400,
    );
    const after = capture();
    if (
      after.width !== original.width ||
      after.height !== original.height ||
      after.data.some((v, i) => v !== original.data[i])
    )
      throw new Error("Thumbnail rendering changed the visible canvas");
    const thumbnail = new Image();
    thumbnail.src = url;
    await thumbnail.decode();
    const ctx = new OffscreenCanvas(64, 40).getContext("2d")!;
    ctx.drawImage(thumbnail, 0, 0, 64, 40);
    if (
      ctx.getImageData(12, 3, 1, 1).data[0] < 245 ||
      ctx.getImageData(52, 3, 1, 1).data[0] > 10
    )
      throw new Error("Thumbnail did not retain its own camera and scene");
    // A tall board must retain both ends and color the spare space on each side.
    const portrait = {
      background: solid(gray(0)),
      children: [
        {
          ...rect,
          x: 400,
          y: 10,
          width: 100,
          height: 100,
          fill: solid({ r: 1, g: 0, b: 0, a: 1 }),
        },
        {
          ...rect,
          id: "bottom",
          x: 400,
          y: 110,
          width: 100,
          height: 100,
          fill: solid({ r: 0, g: 0, b: 1, a: 1 }),
        },
      ],
    };
    const gallery = await createImageBitmap(
      await renderGalleryImage(renderer, portrait),
    );
    try {
      if (gallery.width !== 600 || gallery.height !== 1200)
        throw new Error("Gallery preview lost its portrait proportions");
      const corners = new OffscreenCanvas(600, 1200).getContext("2d")!;
      corners.drawImage(gallery, 0, 0);
      if (
        corners.getImageData(1, 1, 1, 1).data[0] < 235 ||
        corners.getImageData(598, 1198, 1, 1).data[2] < 235
      )
        throw new Error("Gallery preview cropped or padded the artwork");
    } finally {
      gallery.close();
    }
    const card = await createImageBitmap(
      await renderShareImage(renderer, portrait),
    );
    try {
      if (card.width !== 1200 || card.height !== 630)
        throw new Error("Social preview size changed");
      const pixels = new OffscreenCanvas(card.width, card.height).getContext(
        "2d",
      )!;
      pixels.drawImage(card, 0, 0);
      const sample = (x: number, y: number) =>
        pixels.getImageData(x, y, 1, 1).data;
      if (sample(600, 3)[0] < 235 || sample(600, 626)[2] < 235)
        throw new Error("Social preview cropped or padded the portrait");
      if (sample(120, 100)[0] < 65 || sample(1080, 530)[2] < 65)
        throw new Error("Social preview did not extend the artwork colors");
    } finally {
      card.close();
    }
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer.destroy();
    canvas.remove();
  }
}
