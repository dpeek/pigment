import test from "node:test";
import assert from "node:assert/strict";
import { circle, roundedRect, strokeIcon } from "../src/icons/path-helpers.ts";
import { isValidVectorGraphic } from "../src/core/path.ts";

function sample(start, command, t) {
  const s = 1 - t;
  return Object.fromEntries(
    ["x", "y"].map((axis) => [
      axis,
      s ** 3 * start[axis] +
        3 * s * s * t * command.control1[axis] +
        3 * s * t * t * command.control2[axis] +
        t ** 3 * command.to[axis],
    ]),
  );
}

test("authored circles close smoothly and approximate their intended radius", () => {
  for (const radius of [0.5, 2, 10]) {
    const path = circle(7, 11, radius);
    assert.equal(isValidVectorGraphic(strokeIcon(path)), true);
    let start = path[0].to;
    for (const curve of path.slice(1, -1)) {
      for (let i = 0; i <= 100; i++) {
        const p = sample(start, curve, i / 100);
        assert.ok(
          Math.abs(Math.hypot(p.x - 7, p.y - 11) - radius) <= radius * 0.000273,
        );
      }
      const tangentStart = {
        x: curve.control1.x - start.x,
        y: curve.control1.y - start.y,
      };
      const tangentEnd = {
        x: curve.to.x - curve.control2.x,
        y: curve.to.y - curve.control2.y,
      };
      assert.ok(
        Math.abs(
          (start.x - 7) * tangentStart.x + (start.y - 11) * tangentStart.y,
        ) < 1e-10,
      );
      assert.ok(
        Math.abs(
          (curve.to.x - 7) * tangentEnd.x + (curve.to.y - 11) * tangentEnd.y,
        ) < 1e-10,
      );
      start = curve.to;
    }
    assert.deepEqual(start, path[0].to);
    assert.equal(path.at(-1).type, "close");
  }
});

test("rounded rectangles stay within bounds and clamp their radius to the shorter side", () => {
  const bounds = { x: 3, y: 5, width: 18, height: 4 };
  for (const radius of [0, 1, 2, 50]) {
    const path = roundedRect(3, 5, 18, 4, radius);
    const graphic = strokeIcon(path, circle(10, 10, 2));
    assert.equal(isValidVectorGraphic(graphic), true);
    assert.notEqual(graphic.shapes[0].stroke, graphic.shapes[1].stroke);
    let start = path[0].to;
    for (const command of path.slice(1, -1)) {
      const points =
        command.type === "cubic"
          ? Array.from({ length: 101 }, (_, i) =>
              sample(start, command, i / 100),
            )
          : [command.to];
      for (const p of points) {
        assert.ok(
          p.x >= bounds.x - 1e-10 && p.x <= bounds.x + bounds.width + 1e-10,
        );
        assert.ok(
          p.y >= bounds.y - 1e-10 && p.y <= bounds.y + bounds.height + 1e-10,
        );
      }
      start = command.to;
    }
    assert.equal(path.at(-1).type, "close");
  }
  assert.deepEqual(roundedRect(3, 5, 18, 4, 50), roundedRect(3, 5, 18, 4, 2));
});
