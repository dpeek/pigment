import { defaultFont, fontForFamily } from "../src/font";
import type { SolidPaint } from "../src/core/paint";
import { createRenderer } from "../src/renderer";
import type { RectNode, SceneNode, TextNode } from "../src/scene";
import { layoutText, sizeTextNode, styleTextBox } from "../src/text-layout";
import { measureTextRun, supportsTextBoxTrim } from "../src/text-metrics";
import { renderButton } from "../src/ui/button";
import type { UiOverlay } from "../src/ui";
import { hitTestNode } from "../src/editor/geometry";

const solid = (r: number, g: number, b: number): SolidPaint => ({
  type: "solid",
  color: { r, g, b, a: 1 },
});

/** Read back the same rotated text above and below an opaque strip at a non-default camera. */
export async function verifyTextRendering(): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;left:-400px;top:0;width:180px;height:140px";
  const errors: string[] = [];
  const renderer = await createRenderer(canvas, (error) =>
    errors.push(error.message),
  );
  document.body.append(canvas);
  try {
    const back: RectNode = {
      type: "rect",
      id: "back",
      x: 0,
      y: 0,
      width: 140,
      height: 120,
      fill: solid(0, 0, 1),
    };
    const strip: RectNode = {
      ...back,
      id: "strip",
      y: 28,
      height: 12,
      fill: solid(0, 1, 0),
    };
    const text = sizeTextNode({
      type: "text",
      id: "title",
      x: 0,
      y: 0,
      text: "MMM\nMMM",
      fontSize: 20,
      transform: { a: 0, b: 1, c: -1, d: 0, tx: 80, ty: 8 },
      fill: solid(1, 0, 0),
    });
    const camera = { x: 10, y: 4, zoom: 1.5 };
    const capture = (
      children: SceneNode[],
      view = camera,
      overlay?: UiOverlay,
    ) => {
      renderer.render({ background: solid(0, 0, 0), children }, overlay, view);
      const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext(
        "2d",
      )!;
      ctx.drawImage(canvas, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const covered = capture([back, text, strip]);
    const exposed = capture([back, strip, text]);
    const visibleLines = [0, 0];
    let occluded = 0;
    for (let y = 0; y < canvas.height; y++)
      for (let x = 0; x < canvas.width; x++) {
        const i = 4 * (y * canvas.width + x);
        if (exposed[i] < 180) continue;
        const worldX =
          (((x + 0.5) * canvas.clientWidth) / canvas.width - camera.x) /
          camera.zoom;
        const worldY =
          (((y + 0.5) * canvas.clientHeight) / canvas.height - camera.y) /
          camera.zoom;
        const localX = worldY - 8,
          localY = 80 - worldX;
        if (
          localX < -1 ||
          localX > text.width + 1 ||
          localY < 0 ||
          localY >= text.height
        ) {
          throw new Error("Text coverage escaped its rotated line boxes");
        }
        if (worldY > strip.y + 1 && worldY < strip.y + strip.height - 1) {
          if (covered[i] !== 0 || covered[i + 1] !== 255)
            throw new Error("A later rectangle failed to cover text");
          occluded++;
        } else if (
          worldY < strip.y - 1 ||
          worldY > strip.y + strip.height + 1
        ) {
          if (covered[i] !== exposed[i])
            throw new Error("Layer order changed uncovered text");
          visibleLines[Math.floor(localY / (text.height / 2))]++;
        }
      }
    if (occluded < 10 || visibleLines.some((count) => count < 10))
      throw new Error("Missing text in the overlapping layers");

    const fixed = sizeTextNode({
      ...text,
      transform: undefined,
      x: 6,
      y: 4,
      sizing: "fixed",
      width: 76.5,
      height: 8,
      text: "Wide lines wrap below the box",
    });
    const automatic = sizeTextNode({ ...fixed, sizing: "auto-height" });
    const unwrapped = sizeTextNode({ ...fixed, sizing: "auto-width" });
    if (
      automatic.width !== fixed.width ||
      automatic.height <= 2 * fixed.fontSize ||
      unwrapped.width <= fixed.width ||
      unwrapped.height !== layoutText(unwrapped).capHeight
    ) {
      throw new Error("Text sizing modes produced incorrect box dimensions");
    }
    const view = { x: 0, y: 0, zoom: 1 };
    const styled: TextNode = {
      ...unwrapped,
      text: "Ag 15",
      x: 6,
      y: 12,
      fontFamily: "katagami-serif",
      fontWeight: 425.5,
    };
    const serifFont = fontForFamily("katagami-serif", styled.fontSize, 425.5);
    if (!(await document.fonts.load(serifFont, styled.text)).length)
      throw new Error("The scene text test requires Katagami Serif");
    const serif = layoutText(styled);
    if (
      serif.font !== serifFont ||
      Math.abs(serif.width - measureTextRun(styled.text, serifFont).width) >
        0.01
    ) {
      throw new Error(
        "Scene text measurement ignored its family or fractional weight",
      );
    }
    const regular = capture([styled], view);
    styled.fontWeight = 850;
    const bold = capture([styled], view);
    if (regular.every((byte, i) => byte === bold[i]))
      throw new Error("Changing scene text weight reused stale glyph coverage");
    styled.fontFamily = "katagami-sans";
    const sans = capture([styled], view);
    if (bold.every((byte, i) => byte === sans[i]))
      throw new Error("Changing scene text family reused stale glyph coverage");
    if (supportsTextBoxTrim) {
      const reference = document.createElement("div");
      reference.style.cssText =
        "position:fixed;left:-400px;top:0;visibility:hidden;white-space:pre;text-box-trim:trim-both;text-box-edge:cap alphabetic";
      document.body.append(reference);
      try {
        for (const fontSize of [12, 24.5, 48]) {
          reference.style.font = defaultFont(fontSize);
          for (const lineHeight of [undefined, fontSize + 5.5, fontSize * 2]) {
            reference.style.lineHeight =
              lineHeight === undefined ? "1.2" : `${lineHeight}px`;
            for (const value of ["H", "x", "Égj", "H\n\nH", "g\n", ""]) {
              reference.textContent = value + "\u200b"; // Give a trailing empty line a line box.
              const { height } = layoutText({
                text: value,
                fontSize,
                lineHeight,
              });
              if (
                Math.abs(height - reference.getBoundingClientRect().height) >
                0.05
              ) {
                throw new Error(
                  `Trimmed height disagrees for ${JSON.stringify(value)} at font size ${fontSize} and line height ${lineHeight ?? "auto"}`,
                );
              }
            }
          }
        }
      } finally {
        reference.remove();
      }
    }

    const inkPixels = (pixels: Uint8ClampedArray) => {
      const points = [];
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] < 160 || pixels[i + 1] > 50) continue;
        const pixel = i / 4;
        points.push({
          x:
            (((pixel % canvas.width) + 0.5) * canvas.clientWidth) /
            canvas.width,
          y:
            ((Math.floor(pixel / canvas.width) + 0.5) * canvas.clientHeight) /
            canvas.height,
        });
      }
      if (!points.length) throw new Error("Missing text ink");
      return points;
    };
    const bounds = { x: 10, y: 20, width: 110, height: 32 };
    const black = solid(0, 0, 0).color;
    const button = renderButton(
      { id: "cap-center", bounds, text: "HH" },
      {},
      {
        text: solid(1, 0, 0).color,
        surface: black,
        hover: black,
        pressed: black,
        accent: black,
      },
    );
    const caps = inkPixels(capture([], view, button));
    if (
      Math.abs(
        (caps[0].y + caps.at(-1)!.y) / 2 - bounds.y - bounds.height / 2,
      ) > 1
    ) {
      throw new Error("The button did not center the cap-to-alphabetic box");
    }
    const accents = sizeTextNode({
      ...unwrapped,
      x: 10,
      y: 25,
      fontSize: 36,
      text: "Égj",
    });
    const ink = inkPixels(capture([accents], view));
    if (
      !ink.some((p) => p.y < accents.y && hitTestNode(accents, p)) ||
      !ink.some(
        (p) => p.y > accents.y + accents.height && hitTestNode(accents, p),
      )
    ) {
      throw new Error(
        "An accent or descender outside the trimmed box was missing or could not be selected",
      );
    }

    const fixedPixels = capture([fixed], view);
    const autoPixels = capture([automatic], view);
    if (!fixedPixels.every((byte, index) => byte === autoPixels[index]))
      throw new Error("Fixed height changed the rendered text");
    const below = Math.ceil(
      ((fixed.y + fixed.height + fixed.fontSize) * canvas.height) /
        canvas.clientHeight,
    );
    if (
      !fixedPixels
        .subarray(4 * canvas.width * below)
        .some((byte, index) => index % 4 === 0 && byte > 180)
    ) {
      throw new Error("Wrapped glyphs below the box were clipped");
    }

    const single = sizeTextNode({ ...fixed, text: "HH", sizing: "auto-width" });
    for (const lineHeight of [0, 4, 32]) {
      const spaced = { ...fixed, text: "HH\n\nHH", lineHeight };
      const natural = sizeTextNode({ ...spaced, sizing: "auto-height" });
      if (Math.abs(natural.height - (single.height + 2 * lineHeight)) > 0.05)
        throw new Error("Line spacing changed the outer cap edges");
      const spacedPixels = capture([spaced], view);
      const separateLines = capture(
        [single, { ...single, id: "last", y: single.y + 2 * lineHeight }],
        view,
      );
      if (!spacedPixels.every((byte, i) => byte === separateLines[i]))
        throw new Error(
          "Blank lines lost their baseline spacing in a fixed box",
        );
    }

    // Full native caret rows include the leading removed from the outer text box.
    const input = document.createElement("textarea");
    input.style.cssText =
      "position:fixed;left:-400px;visibility:hidden;height:1px;overflow:hidden;padding:0;border:0";
    input.wrap = "soft";
    document.body.append(input);
    try {
      styleTextBox(input, serif.font, serif.lineHeight, false);
      if (
        !input.style.fontFamily.includes("Pigment Serif") ||
        input.style.fontWeight !== "425.5"
      ) {
        throw new Error(
          "Native editing lost the scene text family or fractional weight",
        );
      }
      for (const width of [8, 40.5, 76, 180]) {
        for (const value of [
          "a b  c  \n\nZ\n",
          "👩‍💻e\u0301長い単語",
          "a\tb\tc",
          "soft\u00adhyphen andaverylongword",
        ]) {
          const layout = layoutText({ ...fixed, text: value, width });
          input.style.width = `${width}px`;
          styleTextBox(input, layout.font, layout.lineHeight, true);
          input.style.textBoxTrim = "none";
          input.value = value;
          const fullHeight =
            layout.height - layout.capHeight + layout.lineHeight;
          if (Math.abs(input.scrollHeight - fullHeight) > 1)
            throw new Error(
              `Wrapped caret rows disagree at width ${width} for ${value}`,
            );
        }
      }
      const word = "MMMM";
      const width = measureTextRun(word, defaultFont(20)).width + 2;
      const runs = layoutText({
        ...fixed,
        text: `${word} ${word}`,
        width,
      }).runs;
      if (
        runs.length !== 2 ||
        runs.some((run) => run.text.trim() !== word) ||
        runs[1].y <= runs[0].y
      ) {
        throw new Error("Wrapping split a word that fits on its own line");
      }
      const tight = layoutText({
        ...fixed,
        text: `${word} ${word}`,
        width,
        lineHeight: 4,
      });
      if (
        tight.runs.length !== 2 ||
        tight.runs.some((run) => run.text.trim() !== word) ||
        Math.abs(tight.runs[1].y - tight.runs[0].y - 4) > 0.01 ||
        Math.abs(tight.height - tight.capHeight - 4) > 0.01
      ) {
        throw new Error("Wrapped lines lost their tight baseline spacing");
      }
    } finally {
      input.remove();
    }
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer.destroy();
    canvas.remove();
  }
}
