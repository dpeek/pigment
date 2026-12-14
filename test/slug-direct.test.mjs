import assert from "node:assert/strict";
import test from "node:test";
import { slugDirectTransform } from "../src/core/slug-direct.ts";

const identity = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
const near = (actual, expected, epsilon = 1e-10) =>
  assert.ok(
    Math.abs(actual - expected) < epsilon,
    `${actual} differs from ${expected}`,
  );

test("direct placement maps normalized viewBox corners to transformed icon bounds", () => {
  const viewBox = { x: -17, y: 12, width: 20, height: 10 };
  const bounds = { x: 8, y: -3, width: 80, height: 90 };
  const transform = { a: -2, b: 1, c: 0.75, d: 3, tx: 41, ty: -11 };
  const result = slugDirectTransform(viewBox, bounds, transform, 2, 1.5);
  assert.ok(result);
  for (const [u, v] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]) {
    const x = u * result.clipSize[0],
      y = v * result.clipSize[1];
    near(
      result.origin[0] + result.basis[0] * x + result.basis[2] * y,
      transform.a * (bounds.x + u * bounds.width) +
        transform.c * (bounds.y + v * bounds.height) +
        transform.tx,
    );
    near(
      result.origin[1] + result.basis[1] * x + result.basis[3] * y,
      transform.b * (bounds.x + u * bounds.width) +
        transform.d * (bounds.y + v * bounds.height) +
        transform.ty,
    );
  }
});

test("direct tolerance bounds backing-pixel error under shear, reflection and unequal DPR", () => {
  const viewBox = { x: 0, y: 0, width: 20, height: 10 };
  const bounds = { x: 0, y: 0, width: 30, height: 40 };
  for (const transform of [
    identity,
    { a: 1, b: 0, c: 3, d: 1, tx: 0, ty: 0 },
    { a: -2, b: 1, c: 0.75, d: 3, tx: 0, ty: 0 },
    { a: 0, b: 40, c: -0.25, d: 0, tx: 0, ty: 0 },
  ]) {
    const result = slugDirectTransform(viewBox, bounds, transform, 2, 1.5);
    assert.ok(result);
    let maximum = 0;
    for (let index = 0; index < 4096; index++) {
      const angle = (index * 2 * Math.PI) / 4096;
      const x = (Math.cos(angle) * bounds.width) / viewBox.width;
      const y = (Math.sin(angle) * bounds.height) / viewBox.height;
      const length = Math.hypot(
        2 * (transform.a * x + transform.c * y),
        1.5 * (transform.b * x + transform.d * y),
      );
      assert.ok(length <= result.pixelsPerSourceUnit * (1 + 1e-12));
      maximum = Math.max(maximum, length);
    }
    assert.ok(maximum >= result.pixelsPerSourceUnit * 0.999999);
  }
});

test("direct dilation encloses the full inverse-projected half-pixel footprint", () => {
  const box = { x: 0, y: 0, width: 20, height: 10 };
  const result = slugDirectTransform(
    box,
    box,
    { a: -2, b: 1, c: 3, d: 0.5, tx: 0, ty: 0 },
    2,
    1.5,
  );
  assert.ok(result);
  const [a, b, c, d] = result.basis.map(
    (value, index) => value * (index % 2 ? 1.5 : 2),
  );
  const determinant = a * d - b * c;
  const footprint = [
    [-0.5, -0.5],
    [-0.5, 0.5],
    [0.5, -0.5],
    [0.5, 0.5],
  ].map(([x, y]) => [
    (d * x - c * y) / determinant,
    (-b * x + a * y) / determinant,
  ]);
  near(result.dilation[0], Math.max(...footprint.map(([x]) => Math.abs(x))));
  near(result.dilation[1], Math.max(...footprint.map(([, y]) => Math.abs(y))));
});

test("direct accuracy continues beyond the cached-mask resolution cap", () => {
  const box = { x: 0, y: 0, width: 24, height: 24 };
  const result = slugDirectTransform(
    box,
    box,
    { ...identity, a: 1000, d: 1000 },
    2,
    2,
  );
  assert.ok(result);
  assert.equal(result.pixelsPerSourceUnit, 2000);
  near(result.dilation[0], 0.5 / 48000);
});

test("direct preparation rejects singular or non-finite placement", () => {
  const box = { x: 0, y: 0, width: 24, height: 24 };
  for (const transform of [
    { ...identity, d: 0 },
    { ...identity, a: 1, b: 2, c: 2, d: 4 },
    { ...identity, a: Infinity },
    { ...identity, tx: NaN },
  ]) {
    assert.equal(slugDirectTransform(box, box, transform, 2, 2), null);
  }
  assert.equal(slugDirectTransform(box, box, identity, 0, 2), null);
  assert.equal(
    slugDirectTransform(box, { ...box, width: -1 }, identity, 2, 2),
    null,
  );
});
