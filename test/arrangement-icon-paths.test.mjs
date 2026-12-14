import assert from "node:assert/strict";
import test from "node:test";
import { isValidVectorGraphic } from "../src/core/path.ts";
import { alignLeftGraphic } from "../src/icons/arrange-align-left.ts";
import { alignCenterXGraphic } from "../src/icons/arrange-align-center-x.ts";
import { alignRightGraphic } from "../src/icons/arrange-align-right.ts";
import { alignTopGraphic } from "../src/icons/arrange-align-top.ts";
import { alignCenterYGraphic } from "../src/icons/arrange-align-center-y.ts";
import { alignBottomGraphic } from "../src/icons/arrange-align-bottom.ts";
import { distributeXGraphic } from "../src/icons/arrange-distribute-x.ts";
import { distributeYGraphic } from "../src/icons/arrange-distribute-y.ts";

// Semantic layout fixtures: guide/bar roles and bounds in painter order.
const icons = [
  [
    "align left",
    alignLeftGraphic,
    [
      ["guide", 3, 3, 0, 18],
      ["bar", 7, 5, 14, 4],
      ["bar", 7, 15, 9, 4],
    ],
  ],
  [
    "align center X",
    alignCenterXGraphic,
    [
      ["guide", 12, 2, 0, 20],
      ["bar", 4, 5, 16, 4],
      ["bar", 7, 15, 10, 4],
    ],
  ],
  [
    "align right",
    alignRightGraphic,
    [
      ["guide", 21, 3, 0, 18],
      ["bar", 3, 5, 14, 4],
      ["bar", 8, 15, 9, 4],
    ],
  ],
  [
    "align top",
    alignTopGraphic,
    [
      ["guide", 3, 3, 18, 0],
      ["bar", 5, 7, 4, 14],
      ["bar", 15, 7, 4, 9],
    ],
  ],
  [
    "align center Y",
    alignCenterYGraphic,
    [
      ["guide", 2, 12, 20, 0],
      ["bar", 5, 4, 4, 16],
      ["bar", 15, 7, 4, 10],
    ],
  ],
  [
    "align bottom",
    alignBottomGraphic,
    [
      ["guide", 3, 21, 18, 0],
      ["bar", 5, 3, 4, 14],
      ["bar", 15, 8, 4, 9],
    ],
  ],
  [
    "distribute X",
    distributeXGraphic,
    [
      ["bar", 2, 7, 4, 10],
      ["bar", 10, 4, 4, 16],
      ["bar", 18, 7, 4, 10],
      ["guide", 6, 12, 12, 0],
    ],
  ],
  [
    "distribute Y",
    distributeYGraphic,
    [
      ["bar", 7, 2, 10, 4],
      ["bar", 4, 10, 16, 4],
      ["bar", 7, 18, 10, 4],
      ["guide", 12, 6, 0, 12],
    ],
  ],
];

function bounds(path) {
  const points = path.flatMap((command) =>
    command.type === "close"
      ? []
      : command.type === "cubic"
        ? [command.control1, command.control2, command.to]
        : [command.to],
  );
  const xs = points.map((point) => point.x),
    ys = points.map((point) => point.y);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

test("arrangement paths preserve guide and rounded bar layouts in painter order", () => {
  for (const [name, graphic, shapes] of icons) {
    assert.equal(isValidVectorGraphic(graphic), true, name);
    assert.deepEqual(graphic.viewBox, { x: 0, y: 0, width: 24, height: 24 });
    assert.equal(graphic.shapes.length, shapes.length, name);
    for (const [index, shape] of graphic.shapes.entries()) {
      assert.deepEqual(shape.stroke, { width: 2, cap: "round", join: "round" });
      assert.equal(shape.fill, undefined);
      const [role, x, y, width, height] = shapes[index];
      assert.deepEqual(
        bounds(shape.path),
        { x, y, width, height },
        `${name}: ${role} ${index}`,
      );
      if (role === "guide") {
        assert.ok(
          shape.path.every(
            (command) => command.type === "move" || command.type === "line",
          ),
        );
        continue;
      }
      assert.equal(shape.path.at(-1).type, "close");
      assert.equal(
        shape.path.filter((command) => command.type === "cubic").length,
        4,
      );
    }
  }
});

test("horizontal and vertical arrangement icons transpose the same geometry and preserve disconnected guides", () => {
  const transpose = ({ x, y, width, height }) => ({
    x: y,
    y: x,
    width: height,
    height: width,
  });
  for (const [horizontal, vertical] of [
    [alignLeftGraphic, alignTopGraphic],
    [alignRightGraphic, alignBottomGraphic],
    [alignCenterXGraphic, alignCenterYGraphic],
    [distributeXGraphic, distributeYGraphic],
  ]) {
    assert.deepEqual(
      horizontal.shapes.map((shape) => transpose(bounds(shape.path))),
      vertical.shapes.map((shape) => bounds(shape.path)),
    );
    horizontal.shapes.forEach((shape, index) => {
      assert.equal(
        shape.path.filter((command) => command.type === "move").length,
        vertical.shapes[index].path.filter((command) => command.type === "move")
          .length,
      );
    });
  }
  for (const graphic of [alignCenterXGraphic, alignCenterYGraphic]) {
    assert.deepEqual(
      graphic.shapes[0].path.map((command) => command.type),
      ["move", "line", "move", "line", "move", "line"],
    );
  }
  for (const graphic of [distributeXGraphic, distributeYGraphic]) {
    assert.deepEqual(
      graphic.shapes.at(-1).path.map((command) => command.type),
      ["move", "line", "move", "line"],
    );
  }
});
