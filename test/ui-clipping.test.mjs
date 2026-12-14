import test from "node:test";
import assert from "node:assert/strict";
import { clipToScissor } from "../src/ui/clipping.ts";

test("UI clipping uses actual framebuffer scale independently on each axis", () => {
  assert.deepEqual(clipToScissor(undefined, 100, 50, 150, 80), {
    x: 0,
    y: 0,
    width: 150,
    height: 80,
  });
  assert.deepEqual(
    clipToScissor(
      { x: 10.4, y: 5.1, width: 3.2, height: 2.7 },
      100,
      50,
      150,
      80,
    ),
    {
      x: 16,
      y: 8,
      width: 4,
      height: 4,
    },
  );
  assert.deepEqual(
    clipToScissor({ x: 10, y: 5, width: 20, height: 10 }, 100, 50, 200, 100),
    {
      x: 20,
      y: 10,
      width: 40,
      height: 20,
    },
  );
});

test("UI clipping intersects the viewport before producing a valid scissor", () => {
  assert.deepEqual(
    clipToScissor({ x: -10, y: 20, width: 30, height: 80 }, 100, 50, 200, 150),
    {
      x: 0,
      y: 60,
      width: 40,
      height: 90,
    },
  );
  assert.deepEqual(
    clipToScissor(
      { x: -100, y: -100, width: 1000, height: 1000 },
      100,
      50,
      150,
      80,
    ),
    {
      x: 0,
      y: 0,
      width: 150,
      height: 80,
    },
  );
  for (const clip of [
    { x: 100, y: 0, width: 20, height: 10 },
    { x: -20, y: 0, width: 20, height: 10 },
    { x: 0, y: 50, width: 20, height: 10 },
    { x: 0, y: -10, width: 20, height: 10 },
    { x: 0, y: 0, width: 0, height: 10 },
    { x: 0, y: 0, width: 20, height: -10 },
    { x: NaN, y: 0, width: 20, height: 10 },
    { x: 0, y: 0, width: Infinity, height: 10 },
  ])
    assert.equal(clipToScissor(clip, 100, 50, 200, 100), null);
});

test("fractional clipping keeps only pixels whose centers lie inside the clip", () => {
  const width = 8;
  const height = 6;
  for (const pixelWidth of [8, 12, 16]) {
    for (const pixelHeight of [6, 9, 12]) {
      for (const x of [-1, 0, 0.25, 0.5, 2.75, 7.75, 8]) {
        for (const y of [-1, 0, 0.25, 0.5, 2.75, 5.75, 6]) {
          const clip = { x, y, width: 2.5, height: 1.5 };
          const scissor = clipToScissor(
            clip,
            width,
            height,
            pixelWidth,
            pixelHeight,
          );
          for (let px = 0; px < pixelWidth; px++) {
            for (let py = 0; py < pixelHeight; py++) {
              const cx = ((px + 0.5) * width) / pixelWidth;
              const cy = ((py + 0.5) * height) / pixelHeight;
              const expected =
                cx >= x &&
                cx < x + clip.width &&
                cy >= y &&
                cy < y + clip.height;
              const actual =
                scissor !== null &&
                px >= scissor.x &&
                px < scissor.x + scissor.width &&
                py >= scissor.y &&
                py < scissor.y + scissor.height;
              assert.equal(
                actual,
                expected,
                JSON.stringify({
                  clip,
                  scissor,
                  pixelWidth,
                  pixelHeight,
                  px,
                  py,
                }),
              );
            }
          }
        }
      }
    }
  }
});

test("adjacent fractional clips meet without double painting a boundary pixel", () => {
  for (const split of [0.25, 0.5, 7.25, 7.75, 19.75]) {
    const left = clipToScissor(
      { x: 0, y: 0, width: split, height: 10 },
      20,
      10,
      40,
      20,
    );
    const right = clipToScissor(
      { x: split, y: 0, width: 20 - split, height: 10 },
      20,
      10,
      40,
      20,
    );
    assert.equal((left?.width ?? 0) + (right?.width ?? 0), 40);
    assert.equal(left ? left.x + left.width : 0, right?.x ?? 40);
  }
});
