import type { LiquidGlassPaint, SolidPaint } from "../src/core/paint";
import type { Camera } from "../src/core/camera";
import { createRenderer } from "../src/renderer";
import type { RectNode, SceneNode } from "../src/scene";
import { sizeTextNode } from "../src/text-layout";

const solid = (r: number, g: number, b: number): SolidPaint => ({
  type: "solid",
  color: { r, g, b, a: 1 },
});
const glass: LiquidGlassPaint = {
  type: "liquid-glass",
  color: { r: 1, g: 1, b: 1, a: 1 },
  lens: {
    depth: 0.36,
    bend: 1,
    dispersion: 0.175,
    zoom: 1,
    frost: 1.5,
    rim: 0.5,
  },
};
const card: RectNode = {
  type: "rect",
  id: "glass",
  x: 20,
  y: 20,
  width: 200,
  height: 140,
  cornerRadius: 24,
  fill: glass,
};
const rectangle = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: SolidPaint,
): RectNode => ({ type: "rect", id, x, y, width, height, fill });

/** Read back backdrop-dependent paints through the actual rectangle render pipeline. */
export async function verifyGlassRendering(): Promise<void> {
  for (const pixelRatio of [1, 2]) {
    const canvas = document.createElement("canvas");
    canvas.style.cssText =
      "position:fixed;left:-600px;top:0;width:240px;height:180px";
    document.body.append(canvas);
    const errors: string[] = [];
    const renderer = await createRenderer(
      canvas,
      (error) => errors.push(error.message),
      { pixelRatio },
    );
    try {
      const capture = async (
        children: SceneNode[],
        camera?: Camera,
      ): Promise<ImageData> => {
        renderer.render(
          { background: solid(0.05, 0.07, 0.1), children },
          undefined,
          camera,
        );
        await renderer.whenIdle();
        const context = new OffscreenCanvas(
          canvas.width,
          canvas.height,
        ).getContext("2d")!;
        context.drawImage(canvas, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const pixel = (image: ImageData, x: number, y: number) => {
        const index =
          4 *
          (Math.floor(y * pixelRatio) * image.width +
            Math.floor(x * pixelRatio));
        return Array.from(image.data.subarray(index, index + 4));
      };
      const assertSame = (
        name: string,
        actual: ImageData,
        expected: ImageData,
      ) => {
        if (
          actual.width !== expected.width ||
          actual.height !== expected.height ||
          !actual.data.every((value, index) => value === expected.data[index])
        ) {
          throw new Error(`Glass (${pixelRatio}×): ${name}`);
        }
      };
      const assertPixel = (
        name: string,
        image: ImageData,
        x: number,
        y: number,
        predicate: (rgba: number[]) => boolean,
      ) => {
        const rgba = pixel(image, x, y);
        if (!predicate(rgba))
          throw new Error(
            `Glass (${pixelRatio}×): ${name}; pixel ${x},${y} is ${rgba.join(",")}`,
          );
      };
      const backdrop = [
        rectangle("red", 0, 0, 120, 180, solid(0.9, 0.08, 0.05)),
        rectangle("blue", 120, 0, 120, 180, solid(0.05, 0.1, 0.9)),
      ];
      const plain = await capture(backdrop);
      const refracted = await capture([...backdrop, card]);
      assertPixel(
        "left backdrop was replaced by a flat tint",
        refracted,
        70,
        90,
        ([r, , b]) => r > b + 100,
      );
      assertPixel(
        "right backdrop was replaced by a flat tint",
        refracted,
        170,
        90,
        ([r, , b]) => b > r + 100,
      );
      assertPixel("glass escaped its bounds", refracted, 4, 4, (rgba) =>
        rgba.every((value, index) => value === pixel(plain, 4, 4)[index]),
      );
      assertSame(
        "identical frames changed",
        await capture([...backdrop, card]),
        refracted,
      );
      assertSame(
        "zero-opacity glass changed the backdrop",
        await capture([
          ...backdrop,
          { ...card, fill: { ...glass, color: { ...glass.color, a: 0 } } },
        ]),
        plain,
      );
      assertSame(
        "disabled glass fill changed the backdrop",
        await capture([...backdrop, { ...card, fillEnabled: false }]),
        plain,
      );

      // A snapshot must include all earlier content, while later shapes stay on top.
      const green = rectangle("green", 55, 65, 130, 50, solid(0, 0.8, 0));
      assertPixel(
        "a later opaque rectangle was refracted",
        await capture([...backdrop, card, green]),
        100,
        90,
        ([r, g, b]) => r === 0 && g === 204 && b === 0,
      );
      const secondGlass: RectNode = {
        ...card,
        id: "second-glass",
        x: 40,
        y: 40,
        width: 160,
        height: 100,
        cornerRadius: 16,
      };
      assertPixel(
        "overlapping glass used an outdated backdrop",
        await capture([...backdrop, card, green, secondGlass]),
        100,
        90,
        ([r, g, b]) => g > r + 100 && g > b + 100,
      );

      // Text and icons use separate renderers: they must be flushed before sampling.
      const label = sizeTextNode({
        type: "text",
        id: "text",
        x: 70,
        y: 72,
        text: "HH",
        fontSize: 36,
        fill: solid(1, 0, 0),
      });
      const icon: SceneNode = {
        type: "icon",
        id: "icon",
        iconId: "minus",
        x: 140,
        y: 60,
        width: 64,
        height: 64,
        fill: solid(0, 0, 1),
      };
      const white = rectangle("white", 0, 0, 240, 180, solid(1, 1, 1));
      const underGlass = await capture([white, label, icon, card]);
      let redInk = 0,
        blueInk = 0;
      for (let y = 60 * pixelRatio; y < 125 * pixelRatio; y++) {
        for (let x = 60 * pixelRatio; x < 205 * pixelRatio; x++) {
          const index = 4 * (y * underGlass.width + x);
          const [r, g, b] = underGlass.data.subarray(index, index + 3);
          if (r > g + 60 && r > b + 60) redInk++;
          if (b > r + 60 && b > g + 60) blueInk++;
        }
      }
      if (redInk < 10 * pixelRatio ** 2 || blueInk < 10 * pixelRatio ** 2) {
        throw new Error(
          `Glass (${pixelRatio}×): text or icon content was missing from the backdrop`,
        );
      }

      const stripes = Array.from({ length: 30 }, (_, index) =>
        rectangle(
          `stripe-${index}`,
          index * 8,
          0,
          8,
          180,
          index % 2 ? solid(0.8, 0.8, 0.8) : solid(0.1, 0.1, 0.1),
        ),
      );
      const noRefraction = await capture([
        ...stripes,
        {
          ...card,
          fill: { ...glass, lens: { ...glass.lens, bend: 0, frost: 0 } },
        },
      ]);
      const withRefraction = await capture([
        ...stripes,
        {
          ...card,
          fill: { ...glass, lens: { ...glass.lens, bend: 1.5, frost: 0 } },
        },
      ]);
      let displacedPixels = 0;
      for (let index = 0; index < withRefraction.data.length; index += 4) {
        if (
          Math.abs(withRefraction.data[index] - noRefraction.data[index]) > 12
        )
          displacedPixels++;
      }
      if (displacedPixels < 40 * pixelRatio ** 2)
        throw new Error(
          `Glass (${pixelRatio}×): refraction did not displace the backdrop`,
        );

      // White glass has a genuinely clear interior. A neutral tint must not lift
      // dark artwork, and turning off frost/specular must preserve fine detail.
      const clearPaint: LiquidGlassPaint = {
        ...glass,
        lens: { ...glass.lens, frost: 0, zoom: 1, dispersion: 0, rim: 0 },
      };
      const stripeSource = await capture(stripes);
      const clearLens = await capture([
        ...stripes,
        { ...card, fill: clearPaint },
      ]);
      for (let y = 65 * pixelRatio; y < 115 * pixelRatio; y++) {
        for (let x = 65 * pixelRatio; x < 175 * pixelRatio; x++) {
          const index = 4 * (y * clearLens.width + x);
          if (Math.abs(clearLens.data[index] - stripeSource.data[index]) > 1) {
            throw new Error(
              `Glass (${pixelRatio}×): neutral glass changed a clear interior pixel`,
            );
          }
        }
      }
      const magnified = await capture([
        ...stripes,
        {
          ...card,
          fill: { ...clearPaint, lens: { ...clearPaint.lens, zoom: 1.25 } },
        },
      ]);
      let enlargedPixels = 0;
      for (let y = 65 * pixelRatio; y < 115 * pixelRatio; y++) {
        for (let x = 65 * pixelRatio; x < 175 * pixelRatio; x++) {
          const index = 4 * (y * magnified.width + x);
          if (Math.abs(magnified.data[index] - clearLens.data[index]) > 30)
            enlargedPixels++;
        }
      }
      if (enlargedPixels < 200 * pixelRatio ** 2)
        throw new Error(
          `Glass (${pixelRatio}×): magnification did not enlarge interior artwork`,
        );

      // Dispersion splits monochrome detail at the bevel, leaving the flat center neutral.
      const dispersedPaint: LiquidGlassPaint = {
        ...clearPaint,
        lens: { ...clearPaint.lens, bend: 1.5, dispersion: 2 },
      };
      const dispersed = await capture([
        ...stripes,
        { ...card, fill: dispersedPaint },
      ]);
      let fringePixels = 0;
      for (let index = 0; index < dispersed.data.length; index += 4) {
        const [r, g, b] = dispersed.data.subarray(index, index + 3);
        if (Math.max(r, g, b) - Math.min(r, g, b) > 6) fringePixels++;
      }
      if (fringePixels < 40 * pixelRatio ** 2)
        throw new Error(
          `Glass (${pixelRatio}×): dispersion did not split the refracted channels`,
        );
      assertPixel(
        "dispersion colored the flat center",
        dispersed,
        80,
        90,
        ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) <= 1,
      );

      const lensPaint: LiquidGlassPaint = {
        type: "liquid-glass",
        color: glass.color,
        lens: { bend: 3, zoom: 1, dispersion: 0, rim: 0 },
      };
      const edgeBackdrop = [
        rectangle("edge-red", 0, 0, 40, 180, solid(1, 0, 0)),
        rectangle("edge-blue", 40, 0, 200, 180, solid(0, 0, 1)),
      ];
      const inward = await capture([
        ...edgeBackdrop,
        { ...card, fill: lensPaint },
      ]);
      assertPixel(
        "Lens bend did not pull the backdrop inward",
        inward,
        28,
        90,
        ([r, , b]) => b > r + 120,
      );
      const shallow = await capture([
        ...edgeBackdrop,
        {
          ...card,
          fill: { ...lensPaint, lens: { ...lensPaint.lens, depth: 0.05 } },
        },
      ]);
      assertPixel(
        "Lens depth did not narrow the bevel",
        shallow,
        28,
        90,
        ([r, , b]) => r > b + 120,
      );
      const oldPaint: LiquidGlassPaint = {
        type: "liquid-glass",
        color: glass.color,
        bevelWidth: 0.275,
        refraction: 57.75,
        magnification: 1,
        dispersion: 0,
        blur: 0,
        specular: 0,
      };
      assertSame(
        "old scene fields did not resolve to the same lens optics",
        await capture([...edgeBackdrop, { ...card, fill: oldPaint }]),
        inward,
      );

      // Frost must filter each dispersed channel. Sampling sharp red/blue after
      // blurring green produces visibly sharper colored contours at the rim.
      const fineStripes = Array.from({ length: 120 }, (_, index) =>
        rectangle(
          `fine-${index}`,
          index * 2,
          0,
          2,
          180,
          index % 2 ? solid(0.9, 0.9, 0.9) : solid(0.1, 0.1, 0.1),
        ),
      );
      const sharp = await capture([
        ...fineStripes,
        { ...card, fill: dispersedPaint },
      ]);
      const frosted = await capture([
        ...fineStripes,
        {
          ...card,
          fill: {
            ...dispersedPaint,
            lens: { ...dispersedPaint.lens, frost: 3.1 },
          },
        },
      ]);
      for (let channel = 0; channel < 3; channel++) {
        let sharpContrast = 0,
          frostContrast = 0;
        for (let y = 24 * pixelRatio; y < 38 * pixelRatio; y++) {
          for (let x = 60 * pixelRatio; x < 180 * pixelRatio; x++) {
            const index = 4 * (y * sharp.width + x) + channel;
            sharpContrast += Math.abs(
              sharp.data[index + 4] - sharp.data[index],
            );
            frostContrast += Math.abs(
              frosted.data[index + 4] - frosted.data[index],
            );
          }
        }
        if (frostContrast >= sharpContrast * 0.85) {
          throw new Error(
            `Glass (${pixelRatio}×): frost retained sharp channel ${channel} detail (${frostContrast}/${sharpContrast})`,
          );
        }
      }

      // A single glyph stem should soften into one continuous band at high zoom.
      // Detached bright peaks to either side look like copies of the lettering.
      const black = rectangle("black", 0, 0, 240, 180, solid(0, 0, 0));
      const stem = rectangle("stem", 119.5, 0, 1, 180, solid(1, 1, 1));
      for (const [kind, frost] of [
        ["fill", 5],
        ["fill", 12],
        ["stroke", 5],
      ] as const) {
        const paint = {
          ...clearPaint,
          lens: { ...clearPaint.lens, bend: 0, frost },
        };
        const lens =
          kind === "fill"
            ? { ...card, fill: paint }
            : { ...card, fill: undefined, stroke: { width: 16, paint } };
        // Put the center of the image in the fill or the middle of the top stroke.
        const camera = { zoom: 2, x: -120, y: kind === "fill" ? -90 : 34 };
        const image = await capture([black, stem, lens], camera);
        if (kind === "stroke") {
          assertPixel(
            "glass stroke blurred the uncovered stem",
            image,
            120,
            130,
            ([r]) => r >= 250,
          );
        }
        const row = 4 * (90 * pixelRatio * image.width + 120 * pixelRatio);
        const intensity = (offset: number) => image.data[row + 4 * offset];
        if (intensity(0) < 4 || intensity(0) > 120) {
          throw new Error(
            `Glass ${kind} (${pixelRatio}×, frost ${frost}): frosted glyph stem disappeared or remained sharp`,
          );
        }
        for (const direction of [-1, 1]) {
          let dimmest = intensity(0);
          for (
            let offset = 1;
            offset <= 2 * frost * camera.zoom * pixelRatio;
            offset++
          ) {
            const light = intensity(direction * offset);
            if (light > dimmest + 4) {
              throw new Error(
                `Glass ${kind} (${pixelRatio}×, frost ${frost}): ghost stem ${direction * offset}px from center (${dimmest} to ${light})`,
              );
            }
            dimmest = Math.min(dimmest, light);
          }
        }
      }

      // An outward bend compresses two pairs of bright letter strokes. Compare
      // with area-averaged pixels from a 4× zoom into the same optical mapping.
      const stems = [69, 72, 76, 79, 113, 116].map((x, i) =>
        rectangle(`letter-stem-${i}`, x, 45, 1.25, 70, solid(1, 1, 1)),
      );
      const letterLens = {
        ...card,
        x: 80,
        y: 42,
        width: 125,
        height: 76,
        cornerRadius: 15,
        fill: {
          ...clearPaint,
          lens: { ...clearPaint.lens, bend: -1, depth: 0.74 },
        },
      };
      const captureRim = (zoom: number) =>
        capture([black, ...stems, letterLens], {
          zoom,
          x: 155 - letterLens.x * zoom,
          y: 90 - 80 * zoom,
        });
      const rimPixel = (image: ImageData, x: number, y: number) =>
        image.data[
          4 * ((90 * pixelRatio + y) * image.width + 155 * pixelRatio + x)
        ];
      for (const zoom of [1, 1.5, 2]) {
        const scale = zoom * pixelRatio;
        const image = await captureRim(zoom);
        const reference = await captureRim(zoom * 4);
        let error = 0,
          count = 0;
        for (let y = -Math.floor(3 * scale); y < 3 * scale; y++) {
          for (let x = 0; x < 5 * scale; x++) {
            let sum = 0;
            for (let j = 0; j < 4; j++)
              for (let i = 0; i < 4; i++) {
                sum += rimPixel(reference, 4 * x + i, 4 * y + j);
              }
            error += Math.abs(rimPixel(image, x, y) - sum / 16);
            count++;
          }
        }
        if (error / count > 27) {
          throw new Error(
            `Glass (${pixelRatio}×, zoom ${zoom}): compressed stems alias against the supersampled rim (mean error ${error / count})`,
          );
        }
        // The third pair is on the flat portion and should stay crisp and distinct.
        let strokes = 0,
          bright = false;
        for (let x = 31 * scale; x < 39 * scale; x++) {
          const value = rimPixel(image, x, 0);
          if (value >= 200 && !bright) {
            strokes++;
            bright = true;
          }
          if (value <= 40) bright = false;
        }
        if (strokes !== 2)
          throw new Error(
            `Glass (${pixelRatio}×, zoom ${zoom}): flat interior shows ${strokes} distinct letter stems`,
          );
      }

      const stroke: RectNode = {
        ...card,
        fill: undefined,
        stroke: { width: 12, paint: glass },
      };
      const glassStroke = await capture([...backdrop, stroke]);
      assertPixel(
        "glass stroke painted the unfilled center",
        glassStroke,
        70,
        90,
        (rgba) =>
          rgba.every((value, index) => value === pixel(plain, 70, 90)[index]),
      );
      assertSame(
        "disabled glass stroke changed the backdrop",
        await capture([...backdrop, { ...stroke, strokeEnabled: false }]),
        plain,
      );

      // Reallocate backing textures, then sample near the newly exposed right edge.
      canvas.style.width = "300px";
      canvas.style.height = "220px";
      const wideBackdrop = rectangle(
        "wide-green",
        0,
        0,
        300,
        220,
        solid(0, 0.8, 0),
      );
      const resized = await capture([
        wideBackdrop,
        { ...card, x: 180, y: 80, width: 110, height: 120 },
      ]);
      assertPixel(
        "resizing retained the old backdrop dimensions",
        resized,
        250,
        140,
        ([r, g, b]) => g > r + 100 && g > b + 100,
      );
      await renderer.whenIdle();
      if (errors.length) throw new Error(errors.join("\n"));
    } finally {
      renderer.destroy();
      canvas.remove();
    }
  }
}
