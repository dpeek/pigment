import type { SolidPaint } from "../src/core/paint";
import { iconCatalog, updateIconGraphic } from "../src/icons/index.ts";
import { roundedRect } from "../src/icons/path-helpers";
import { createRenderer } from "../src/renderer";
import type { IconNode, RectNode, SceneNode } from "../src/scene";
import { sizeTextNode } from "../src/text-layout";

const solid = (r: number, g: number, b: number, a = 1): SolidPaint => ({
  type: "solid",
  color: { r, g, b, a },
});

export async function verifyIconRendering(): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;left:-400px;top:0;width:140px;height:100px";
  const errors: string[] = [];
  const renderer = await createRenderer(canvas, (error) =>
    errors.push(error.message),
  );
  document.body.append(canvas);
  const original = iconCatalog.minus.graphic;
  try {
    const icon: IconNode = {
      type: "icon",
      id: "view",
      iconId: "minus",
      x: 4,
      y: 6,
      width: 48,
      height: 48,
      transform: { a: 0, b: 1, c: -1, d: 0, tx: 68, ty: 2 },
      fill: solid(1, 0, 0, 0.5),
    };
    const capture = (children: SceneNode[]) => {
      renderer.render({ background: solid(0, 0, 0), children }, undefined, {
        x: 6,
        y: 4,
        zoom: 1.5,
      });
      const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext(
        "2d",
      )!;
      ctx.drawImage(canvas, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const pixel = (x: number, y: number) =>
      4 *
      (Math.floor((y * canvas.height) / canvas.clientHeight) * canvas.width +
        Math.floor((x * canvas.width) / canvas.clientWidth));
    const strip: RectNode = {
      type: "rect",
      id: "strip",
      x: 30,
      y: 20,
      width: 18,
      height: 18,
      fill: solid(0, 1, 0),
    };
    const tinted = capture([strip, icon]);
    const onStroke = pixel(63, 42),
      offStroke = pixel(76, 49);
    if (
      Math.abs(tinted[onStroke] - 128) > 1 ||
      Math.abs(tinted[onStroke + 1] - 127) > 1 ||
      tinted[offStroke] !== 0
    ) {
      throw new Error(
        "The rotated, zoomed catalogue stroke did not blend with its solid tint",
      );
    }
    const covered = capture([icon, strip]);
    if (covered[onStroke] !== 0 || covered[onStroke + 1] !== 255)
      throw new Error("A later rectangle failed to cover an icon");
    if (capture([{ ...icon, fillEnabled: false }])[onStroke] !== 0)
      throw new Error("A disabled icon fill was visible");

    updateIconGraphic("minus", {
      viewBox: original.viewBox,
      shapes: [{ path: roundedRect(0, 0, 24, 24, 0), fill: "nonzero" }],
    });
    if (Math.abs(capture([icon])[offStroke] - 128) > 1)
      throw new Error("Placed icon did not reflect the catalogue edit");
    const opaque = { ...icon, fill: solid(1, 0, 0) };
    const label = sizeTextNode({
      type: "text",
      id: "label",
      x: 20,
      y: 16,
      text: "H",
      fontSize: 22,
      fill: solid(0, 0, 1),
    });
    const textOnTop = capture([opaque, label]);
    const iconOnTop = capture([label, opaque]);
    let ink = 0;
    for (let i = 0; i < textOnTop.length; i += 4) {
      if (textOnTop[i + 2] < 230) continue;
      ink++;
      if (iconOnTop[i] !== 255 || iconOnTop[i + 2] !== 0)
        throw new Error("Text and icon painter order was reversed");
    }
    if (ink < 10) throw new Error("The text above the icon was missing");
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    updateIconGraphic("minus", original);
    renderer.destroy();
    canvas.remove();
  }
}
