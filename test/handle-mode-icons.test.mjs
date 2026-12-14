import test from "node:test";
import assert from "node:assert/strict";
import { isValidVectorGraphic, vectorGraphicKey } from "../src/core/path.ts";
import {
  handlesFreeGraphic,
  handlesAlignedGraphic,
  handlesMirroredGraphic,
} from "../src/icons/handle-modes.ts";

const graphics = [
  handlesFreeGraphic,
  handlesAlignedGraphic,
  handlesMirroredGraphic,
];

test("handle-mode diagrams keep their full strokes inside the icon viewBox", () => {
  for (const graphic of graphics) {
    assert.equal(isValidVectorGraphic(graphic), true);
    for (const shape of graphic.shapes) {
      assert.deepEqual(shape.stroke, { width: 2, cap: "round", join: "round" });
      for (const command of shape.path) {
        for (const part of ["to", "control1", "control2"]) {
          const point = command[part];
          if (!point) continue;
          // Cubics stay in their control hull; allow the centered one-unit stroke.
          assert.ok(point.x >= 1 && point.x <= 23);
          assert.ok(point.y >= 1 && point.y <= 23);
        }
      }
    }
  }
  assert.equal(new Set(graphics.map(vectorGraphicKey)).size, 3);
});

test("aligned and mirrored diagrams distinguish unequal and equal opposite handles", () => {
  const centers = (graphic) => {
    const square = graphic.shapes[2].path[0].to;
    const controls = graphic.shapes.slice(3).map((shape) => ({
      x: shape.path[0].to.x - 1.5,
      y: shape.path[0].to.y,
    }));
    return { anchor: { x: square.x + 2, y: square.y + 2 }, controls };
  };
  for (const [graphic, equalLengths] of [
    [handlesAlignedGraphic, false],
    [handlesMirroredGraphic, true],
  ]) {
    const {
      anchor,
      controls: [left, right],
    } = centers(graphic);
    assert.equal(left.y, anchor.y);
    assert.equal(right.y, anchor.y);
    assert.ok(left.x < anchor.x && right.x > anchor.x);
    assert.equal(anchor.x - left.x === right.x - anchor.x, equalLengths);
  }
  const {
    anchor,
    controls: [first, second],
  } = centers(handlesFreeGraphic);
  assert.notEqual(
    (first.x - anchor.x) * (second.y - anchor.y) -
      (first.y - anchor.y) * (second.x - anchor.x),
    0,
  );
});
