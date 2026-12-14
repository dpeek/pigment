import test from "node:test";
import assert from "node:assert/strict";
import { colorToHex, hsvToRgb, rgbToHsv } from "../src/core/color.ts";

function close(actual, expected) {
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(
      Math.abs(actual[key] - value) < 1e-12,
      `${key}: ${actual[key]} != ${value}`,
    );
  }
}

test("HSV conversions match primary, secondary, and achromatic colors", () => {
  for (const [hue, rgb] of [
    [0, [1, 0, 0]],
    [60, [1, 1, 0]],
    [120, [0, 1, 0]],
    [180, [0, 1, 1]],
    [240, [0, 0, 1]],
    [300, [1, 0, 1]],
  ]) {
    const color = { r: rgb[0], g: rgb[1], b: rgb[2], a: 0.6 };
    close(rgbToHsv(color), { h: hue, s: 1, v: 1 });
    close(hsvToRgb({ h: hue, s: 1, v: 1 }, 0.6), color);
  }
  close(rgbToHsv({ r: 0.4, g: 0.4, b: 0.4, a: 1 }), { h: 0, s: 0, v: 0.4 });
  close(rgbToHsv({ r: 0, g: 0, b: 0, a: 1 }), { h: 0, s: 0, v: 0 });
  close(hsvToRgb({ h: 137, s: 0, v: 1 }), { r: 1, g: 1, b: 1, a: 1 });
});

test("HSV preserves fractional color channels and alpha through conversion", () => {
  for (const r of [0, 0.17, 0.5, 1])
    for (const g of [0, 0.38, 0.7, 1])
      for (const b of [0, 0.13, 0.9, 1]) {
        const color = Object.freeze({ r, g, b, a: 0.23 });
        const hsv = Object.freeze(rgbToHsv(color));
        close(hsvToRgb(hsv, color.a), color);
      }
  close(hsvToRgb({ h: -60, s: 1, v: 1 }), { r: 1, g: 0, b: 1, a: 1 });
  close(hsvToRgb({ h: 420, s: 1, v: 1 }), { r: 1, g: 1, b: 0, a: 1 });
});

test("hex labels round RGB channels and color controls constrain out-of-range inputs", () => {
  assert.equal(
    colorToHex({ r: 22 / 255, g: 135 / 255, b: 1, a: 0.1 }),
    "#1687FF",
  );
  assert.equal(colorToHex({ r: 0.5, g: 0, b: 0.1, a: 1 }), "#80001A");
  assert.equal(colorToHex({ r: -1, g: 2, b: NaN, a: 1 }), "#00FF00");
  close(hsvToRgb({ h: NaN, s: 2, v: 3 }, 5), { r: 1, g: 0, b: 0, a: 1 });
  close(hsvToRgb({ h: Infinity, s: -1, v: -1 }, NaN), {
    r: 0,
    g: 0,
    b: 0,
    a: 0,
  });
});
