import { appWorkspaceBounds } from "./app-layout";
import type { Color } from "./core/color";
import {
  compose,
  IDENTITY,
  rotation,
  scaling,
  translation,
} from "./core/geometry";
import type { Paint } from "./core/paint";
import type { RectNode, Scene, SceneNode, TextNode } from "./scene";

const color = (hex: number, a = 1): Color => ({
  r: ((hex >> 16) & 255) / 255,
  g: ((hex >> 8) & 255) / 255,
  b: (hex & 255) / 255,
  a,
});
const solid = (hex: number, a = 1): Paint => ({
  type: "solid",
  color: color(hex, a),
});
const gradient = (
  start: number,
  end: number,
  width: number,
  height: number,
): Paint => ({
  type: "linear-gradient",
  start: { x: 0, y: 0 },
  end: { x: width, y: height },
  colors: [color(start), color(end)],
});
const rect = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: Paint,
  cornerRadius = 0,
): RectNode => ({
  type: "rect",
  id,
  x,
  y,
  width,
  height,
  fill,
  cornerRadius,
});
const text = (
  id: string,
  value: string,
  x: number,
  y: number,
  fontSize: number,
  hex = 0xf3f5ff,
  alpha = 1,
): TextNode => ({
  type: "text",
  id,
  text: value,
  x,
  y,
  width: 1,
  height: 1,
  fontSize,
  sizing: "auto-width",
  fill: { type: "solid", color: color(hex, alpha) },
});

/** Ordinary editable scene nodes: move a lens to see it refract the artwork beneath. */
export function createLiquidGlassScene(
  viewportWidth: number,
  viewportHeight: number,
): Scene {
  const children: SceneNode[] = [
    text("material-study", "MATERIAL STUDY  /  01", 32, 22, 12, 0xaebbd4),
    text("liquid-glass-title", "Liquid glass.", 28, 56, 52),
    text(
      "glass-instructions",
      "Drag a glass shape across the artwork.",
      32,
      124,
      16,
      0xaebbd4,
    ),
    rect(
      "artwork",
      32,
      174,
      696,
      340,
      gradient(0x24448f, 0x25214e, 696, 340),
      28,
    ),
    rect(
      "sunset",
      62,
      198,
      278,
      278,
      gradient(0xffca78, 0xf04d68, 90, 278),
      139,
    ),
    rect(
      "lagoon",
      444,
      236,
      250,
      250,
      gradient(0xa6f5d8, 0x168dba, 250, 190),
      125,
    ),
    ...Array.from({ length: 25 }, (_, index) =>
      rect(
        `vertical-line-${index + 1}`,
        58 + index * 27,
        194,
        1,
        300,
        solid(0xffffff, 0.18),
      ),
    ),
    ...Array.from({ length: 9 }, (_, index) =>
      rect(
        `horizontal-line-${index + 1}`,
        52,
        212 + index * 34,
        656,
        1,
        solid(0xffffff, 0.12),
      ),
    ),
    text("backdrop-type", "FLOW", 150, 300, 116, 0xffffff, 0.9),
    text("backdrop-detail", "COLOR IN MOTION", 76, 218, 11, 0x41213e, 0.8),
    text("backdrop-number", "01", 633, 450, 24, 0xe0fffa, 0.9),
    {
      ...rect(
        "glass-card",
        172,
        252,
        392,
        182,
        {
          type: "liquid-glass",
          color: color(0xe2ecff),
          lens: {
            depth: 0.4,
            bend: 1.1,
            dispersion: 0.4,
            zoom: 1.04,
            frost: 0.5,
            rim: 0.55,
          },
        },
        46,
      ),
      transform: compose(
        translation(368, 343),
        compose(rotation(-0.055), translation(-368, -343)),
      ),
      dropShadow: {
        offsetX: 0,
        offsetY: 10,
        blur: 22,
        color: color(0x060d2b, 0.14),
      },
    },
    {
      ...rect(
        "glass-orb",
        370,
        352,
        112,
        112,
        {
          type: "liquid-glass",
          color: color(0xffffff),
        },
        56,
      ),
      name: "Lens orb",
      dropShadow: {
        offsetX: 0,
        offsetY: 8,
        blur: 14,
        color: color(0x060d2b, 0.14),
      },
    },
    {
      ...rect(
        "glass-pill",
        86,
        442,
        220,
        62,
        {
          type: "liquid-glass",
          color: color(0xffe8da),
          lens: {
            depth: 0.55,
            bend: 1.6,
            dispersion: 0.25,
            zoom: 1.02,
            frost: 2,
            rim: 0.5,
          },
        },
        31,
      ),
      dropShadow: {
        offsetX: 0,
        offsetY: 6,
        blur: 12,
        color: color(0x060d2b, 0.2),
      },
    },
    text(
      "glass-caption",
      "A little light. A different perspective.",
      32,
      550,
      20,
    ),
    text(
      "glass-help",
      "Select a rectangle, then choose Fill → Glass to try your own.",
      32,
      586,
      13,
      0xaebbd4,
    ),
  ];
  const workspace = appWorkspaceBounds(viewportWidth, viewportHeight);
  const scale = Math.max(
    0.1,
    Math.min(1.2, (workspace.width - 32) / 760, (workspace.height - 96) / 620),
  );
  const fit = compose(
    translation(
      workspace.x + (workspace.width - 760 * scale) / 2,
      Math.max(24, (workspace.height - 620 * scale - 48) / 2),
    ),
    scaling(scale),
  );
  return {
    background: gradient(0x101a30, 0x17233a, viewportWidth, viewportHeight),
    children: children.map((node) => ({
      ...node,
      transform: compose(fit, node.transform ?? IDENTITY),
    })),
  };
}
