import test from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, rotation, transformPoint } from "../src/core/geometry.ts";
import { SNAP_DISTANCE, SNAP_REACH } from "../src/core/snapping.ts";
import {
  getRectCorners,
  getRectEdgeCenters,
  resizeNode,
  resizeNodeEdge,
} from "../src/editor/geometry.ts";
import { snapResize } from "../src/editor/resize-snapping.ts";

const box = (x, y, width = 80, height = 80) => ({ x, y, width, height });
const rect = { type: "rect", id: "rect", ...box(100, 100, 100, 80) };
const opposite = { nw: "se", ne: "sw", se: "nw", sw: "ne" };
const edgeCorners = {
  n: ["nw", "ne"],
  e: ["ne", "se"],
  s: ["sw", "se"],
  w: ["nw", "sw"],
};
const oppositeEdge = { n: "s", e: "w", s: "n", w: "e" };

test("icon handles resize uniformly and keep their opposite anchor fixed after rotation", () => {
  const node = {
    type: "icon",
    id: "icon",
    iconId: "check",
    ...box(10, 20, 40, 40),
    transform: rotation(Math.PI / 6),
  };
  const corners = getRectCorners(node),
    edges = getRectEdgeCenters(node);
  for (const [handle, fixed] of Object.entries(opposite)) {
    const resized = resizeNode(node, handle, {
      x: corners[handle].x + 30,
      y: corners[handle].y - 15,
    });
    assert.equal(resized.width, resized.height);
    assert.notEqual(resized.width, node.width);
    near(getRectCorners(resized)[fixed], corners[fixed]);
  }
  for (const [handle, fixed] of Object.entries(oppositeEdge)) {
    const target = { x: edges[handle].x + 24, y: edges[handle].y + 12 };
    const resized = resizeNodeEdge(node, handle, target);
    assert.equal(resized.width, resized.height);
    assert.notEqual(resized.width, node.width);
    near(getRectEdgeCenters(resized)[fixed], edges[fixed]);
  }
});

test("square views snap a corner along its diagonal and a side by its moving endpoint", () => {
  const icon = {
    type: "icon",
    id: "icon",
    iconId: "check",
    ...box(100, 100, 40, 40),
  };
  const corner = snapResize(icon, "se", { x: 165, y: 152 }, [box(160, 200)], 2);
  near(corner.node, box(100, 100, 60, 60));
  assert.deepEqual(
    corner.guides.map((guide) => guide.position),
    [160],
  );
  // With the west midpoint fixed at (100,120), the top of a 60px icon reaches y=90.
  const side = snapResize(
    icon,
    "e",
    { x: 158, y: 120 },
    [box(200, 90, 20, 10)],
    2,
  );
  near(side.node, box(100, 90, 60, 60));
  assert.deepEqual(
    side.guides.map((guide) => [guide.axis, guide.position]),
    [["y", 90]],
  );
});
const transforms = [
  IDENTITY,
  rotation(Math.PI / 3),
  rotation(Math.PI / 2),
  { a: 1.2, b: 0.4, c: 0.7, d: 1.5, tx: 30, ty: -20 },
  { a: -1, b: 0.5, c: 0.3, d: 2, tx: 300, ty: 50 },
];
function near(actual, expected, epsilon = 1e-8) {
  for (const key of Object.keys(expected))
    assert.ok(
      Math.abs(actual[key] - expected[key]) < epsilon,
      `${key}: expected ${expected[key]}, got ${actual[key]}`,
    );
}
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("all free corners can snap both world axes while keeping the opposite corner fixed", () => {
  for (const transform of transforms) {
    const original = { ...rect, transform };
    const before = getRectCorners(original);
    for (const handle of ["nw", "ne", "se", "sw"]) {
      const local = {
        x: handle.includes("w") ? rect.x - 60 : rect.x + rect.width + 60,
        y: handle.includes("n") ? rect.y - 40 : rect.y + rect.height + 40,
      };
      const desired = transformPoint(transform, local);
      const result = snapResize(
        original,
        handle,
        { x: desired.x - 3, y: desired.y - 3 },
        [box(desired.x, desired.y)],
        1,
      );
      near(getRectCorners(result.node)[handle], desired);
      near(
        getRectCorners(result.node)[opposite[handle]],
        before[opposite[handle]],
      );
      near(result.node, { width: 160, height: 120 });
      assert.deepEqual(
        result.guides.map(({ axis, position }) => ({ axis, position })),
        [
          { axis: "x", position: desired.x },
          { axis: "y", position: desired.y },
        ],
      );
      assert.equal(result.node.transform, transform);
    }
  }
});

test("every edge follows its local resize axis under rotation, shear, and reflection", () => {
  for (const transform of transforms) {
    const original = { ...rect, transform };
    const before = getRectCorners(original);
    for (const handle of ["n", "e", "s", "w"]) {
      const horizontal = handle === "e" || handle === "w";
      const direction = horizontal
        ? { x: transform.a, y: transform.b }
        : { x: transform.c, y: transform.d };
      const length = Math.hypot(direction.x, direction.y);
      direction.x /= length;
      direction.y /= length;
      const local = {
        x: horizontal
          ? handle === "w"
            ? rect.x - 60
            : rect.x + rect.width + 60
          : rect.x + rect.width / 2,
        y: horizontal
          ? rect.y + rect.height / 2
          : handle === "n"
            ? rect.y - 40
            : rect.y + rect.height + 40,
      };
      const desired = transformPoint(transform, local);
      const expected = resizeNodeEdge(original, handle, desired);
      const corners = getRectCorners(expected);
      const axis = Math.abs(direction.x) > 0.3 ? "x" : "y";
      const orthogonal = axis === "x" ? "y" : "x";
      const far =
        Math.max(
          ...edgeCorners[handle].map((corner) => corners[corner][orthogonal]),
        ) + 60;
      const target = axis === "x" ? box(desired.x, far) : box(far, desired.y);
      const inactive = horizontal
        ? { x: transform.c, y: transform.d }
        : { x: transform.a, y: transform.b };
      const pointer = {
        x: desired.x - direction.x * 3 + inactive.x * 25,
        y: desired.y - direction.y * 3 + inactive.y * 25,
      };
      const result = snapResize(original, handle, pointer, [target], 1);
      near(result.node, {
        x: expected.x,
        y: expected.y,
        width: expected.width,
        height: expected.height,
      });
      for (const corner of edgeCorners[oppositeEdge[handle]])
        near(getRectCorners(result.node)[corner], before[corner]);
      assert.equal(result.node.transform, transform);
      assert.equal(
        result.node[horizontal ? "height" : "width"],
        original[horizontal ? "height" : "width"],
      );
      assert.deepEqual(
        result.guides.map((guide) => guide.axis),
        [axis],
      );
      near(
        { position: result.guides[0].position },
        { position: desired[axis] },
      );
    }
  }
});

test("edge endpoints and midpoint can align to target minimum, center, and maximum", () => {
  const original = { ...rect, transform: rotation(Math.PI / 4) };
  const desired = transformPoint(original.transform, { x: 260, y: 140 });
  const expected = resizeNodeEdge(original, "e", desired);
  const featurePoints = [
    getRectCorners(expected).ne,
    getRectEdgeCenters(expected).e,
    getRectCorners(expected).se,
  ];
  for (let feature = 0; feature < 3; feature++) {
    for (const fraction of [0, 0.5, 1]) {
      const target = box(featurePoints[feature].x - 80 * fraction, 400);
      const result = snapResize(
        original,
        "e",
        { x: desired.x - 2, y: desired.y - 2 },
        [target],
        1,
      );
      near(getRectEdgeCenters(result.node).e, desired);
      assert.equal(result.guides.length, 1);
      near(
        { position: result.guides[0].position },
        { position: featurePoints[feature].x },
      );
    }
  }
});

test("aspect-locked corners snap along their original diagonal and ignore off-diagonal pointer movement", () => {
  for (const transform of transforms) {
    const original = { ...rect, transform };
    const before = getRectCorners(original);
    for (const handle of ["nw", "ne", "se", "sw"]) {
      const anchor = before[opposite[handle]];
      const dx = before[handle].x - anchor.x,
        dy = before[handle].y - anchor.y;
      const length = Math.hypot(dx, dy);
      const direction = { x: dx / length, y: dy / length };
      const desired = { x: anchor.x + dx * 1.5, y: anchor.y + dy * 1.5 };
      const pointer = {
        x: desired.x - direction.x * 3 - direction.y * 40,
        y: desired.y - direction.y * 3 + direction.x * 40,
      };
      const axis = Math.abs(direction.x) > 0.3 ? "x" : "y";
      const target =
        axis === "x"
          ? box(desired.x, desired.y + 60)
          : box(desired.x + 60, desired.y);
      const result = snapResize(original, handle, pointer, [target], 1, true);
      near(getRectCorners(result.node)[handle], desired);
      near(getRectCorners(result.node)[opposite[handle]], anchor);
      near(result.node, { width: 150, height: 120 });
      near(
        { ratio: result.node.width / result.node.height },
        { ratio: rect.width / rect.height },
      );
      assert.equal(result.node.transform, transform);
      assert.equal(result.guides[0].axis, axis);
    }
  }
});

test("near-parallel snap lines cannot cause large jumps and static axes produce no guides", () => {
  const original = { ...rect, transform: rotation(Math.PI / 2 - 1e-4) };
  const point = transformPoint(original.transform, { x: 260, y: 140 });
  const baseline = resizeNodeEdge(original, "e", point);
  const target = box(getRectCorners(baseline).ne.x + 1, 400);
  assert.deepEqual(snapResize(original, "e", point, [target], 1), {
    node: baseline,
    guides: [],
  });
  const vertical = { ...rect, transform: rotation(Math.PI / 2) };
  const verticalPoint = transformPoint(vertical.transform, { x: 260, y: 140 });
  const staticLine = getRectCorners(vertical).ne.x;
  const result = snapResize(
    vertical,
    "e",
    verticalPoint,
    [box(staticLine, 260)],
    1,
  );
  assert.deepEqual(
    result.guides.map((guide) => guide.axis),
    ["y"],
  );
});

test("minimum-size clamping never invents a snap or rejects an independent valid axis", () => {
  const crossedEdge = { x: -100, y: 140 };
  assert.deepEqual(snapResize(rect, "e", crossedEdge, [box(110, 200)], 1), {
    node: resizeNodeEdge(rect, "e", crossedEdge),
    guides: [],
  });
  const crossedCorner = { x: -100, y: -100 };
  assert.deepEqual(snapResize(rect, "se", crossedCorner, [box(110, 110)], 1), {
    node: resizeNode(rect, "se", crossedCorner),
    guides: [],
  });
  assert.deepEqual(
    snapResize(rect, "se", crossedCorner, [box(110, 110)], 1, true),
    {
      node: resizeNode(rect, "se", crossedCorner, true),
      guides: [],
    },
  );
  const pointer = { x: 297, y: 105 };
  const result = snapResize(rect, "se", pointer, [box(300, 0, 80, 104)], 1);
  near(result.node, { width: 200, height: 8 });
  assert.deepEqual(result.guides, [
    { axis: "x", position: 300, start: 0, end: 108 },
  ]);
  const belowMinimum = { x: 105, y: 140 };
  assert.deepEqual(snapResize(rect, "e", belowMinimum, [box(104, 200)], 1), {
    node: resizeNodeEdge(rect, "e", belowMinimum),
    guides: [],
  });
});

test("capture distance and perpendicular reach remain fixed in screen pixels", () => {
  for (const zoom of [0.1, 0.5, 1, 2, 8]) {
    const scale = (bounds) =>
      Object.fromEntries(
        Object.entries(bounds).map(([key, value]) => [key, value / zoom]),
      );
    const original = { type: "rect", id: "zoom", ...scale(box(0, 0, 100, 80)) };
    const target = scale(box(200, 100));
    const pointer = { x: (200 - SNAP_DISTANCE) / zoom, y: 40 / zoom };
    const result = snapResize(original, "e", pointer, [target], zoom);
    near({ width: result.node.width * zoom }, { width: 200 });
    assert.equal(result.guides.length, 1);
    const outside = { ...pointer, x: (200 - SNAP_DISTANCE - 0.01) / zoom };
    assert.deepEqual(snapResize(original, "e", outside, [target], zoom), {
      node: resizeNodeEdge(original, "e", outside, 8 / zoom),
      guides: [],
    });
    const distant = scale(box(200, 80 + SNAP_REACH + 0.01));
    assert.deepEqual(snapResize(original, "e", pointer, [distant], zoom), {
      node: resizeNodeEdge(original, "e", pointer, 8 / zoom),
      guides: [],
    });
  }
});

test("rotated minimum-size constraints can require two corrections that are infeasible individually", () => {
  const original = {
    type: "rect",
    id: "minimum",
    ...box(0, 0, 100, 100),
    transform: rotation(Math.PI / 4),
  };
  const pointer = { x: 5, y: 10 };
  const targets = [box(5, 13, 30, 20), box(1, 13, 30, 20)];
  const result = snapResize(original, "se", pointer, targets, 1);
  near(getRectCorners(result.node).se, { x: 1, y: 13 });
  near(getRectCorners(result.node).nw, { x: 0, y: 0 });
  assert.deepEqual(
    result.guides.map(({ axis, position }) => ({ axis, position })),
    [
      { axis: "x", position: 1 },
      { axis: "y", position: 13 },
    ],
  );
  assert.deepEqual(
    result,
    snapResize(original, "se", pointer, [...targets].reverse(), 1),
  );
});

test("compatible lines produce at most one guide per axis with deterministic target-order ties", () => {
  const point = { x: 297, y: 257 };
  const targets = [box(299, 260), box(295, 260), box(299, 300)];
  assert.deepEqual(
    snapResize(rect, "se", point, targets, 1),
    snapResize(rect, "se", point, [...targets].reverse(), 1),
  );
  const result = snapResize(rect, "se", point, targets, 1);
  assert.deepEqual(result.guides, [
    { axis: "x", position: 295, start: 100, end: 340 },
    { axis: "y", position: 260, start: 100, end: 379 },
  ]);
  const diagonal = { ...rect, transform: rotation(Math.PI / 4) };
  const desired = transformPoint(diagonal.transform, { x: 260, y: 140 });
  const edgeResult = snapResize(
    diagonal,
    "e",
    { x: desired.x - 2, y: desired.y - 2 },
    [box(desired.x, desired.y)],
    1,
  );
  near(getRectEdgeCenters(edgeResult.node).e, desired);
  assert.deepEqual(
    edgeResult.guides.map((guide) => guide.axis),
    ["x", "y"],
  );
});

test("snapping preserves appearance, resizes active and remembered gradients, and reads frozen input", () => {
  const gradient = {
    type: "linear-gradient",
    start: { x: 10, y: 20 },
    end: { x: 100, y: 80 },
    colors: [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 1 },
    ],
  };
  const original = freeze({
    ...rect,
    transform: { ...IDENTITY },
    cornerRadius: 18,
    fill: gradient,
    fillAlternate: gradient,
    strokeAlternate: gradient,
    stroke: { width: 4, paint: gradient },
    fillEnabled: false,
  });
  const pointer = freeze({ x: 297, y: 257 });
  const targets = freeze([box(300, 260)]);
  const snapshot = structuredClone({ original, pointer, targets });
  const result = snapResize(original, "se", pointer, targets, 1);
  assert.deepEqual(result.node, resizeNode(original, "se", { x: 300, y: 260 }));
  assert.equal(result.node.cornerRadius, 18);
  assert.equal(result.node.stroke.width, 4);
  assert.equal(result.node.transform, original.transform);
  for (const paint of [
    result.node.fill,
    result.node.fillAlternate,
    result.node.strokeAlternate,
    result.node.stroke.paint,
  ]) {
    assert.deepEqual(paint.start, { x: 20, y: 40 });
    assert.deepEqual(paint.end, { x: 200, y: 160 });
  }
  assert.deepEqual({ original, pointer, targets }, snapshot);
});

test("invalid inputs fall back to raw resizing and invalid targets are ignored", () => {
  const point = { x: 297, y: 140 },
    target = box(300, 200);
  for (const original of [
    { ...rect, width: 0 },
    { ...rect, height: -1 },
    { ...rect, x: NaN },
    { ...rect, transform: { ...IDENTITY, a: 0 } },
    { ...rect, transform: { ...IDENTITY, tx: Infinity } },
  ])
    assert.deepEqual(snapResize(original, "e", point, [target], 1), {
      node: resizeNodeEdge(original, "e", point),
      guides: [],
    });
  for (const zoom of [0, -1, NaN, Infinity, Number.MIN_VALUE]) {
    assert.deepEqual(snapResize(rect, "e", point, [target], zoom), {
      node: resizeNodeEdge(rect, "e", point, 8 / zoom),
      guides: [],
    });
  }
  for (const pointer of [
    { x: NaN, y: 140 },
    { x: 297, y: Infinity },
  ]) {
    assert.deepEqual(snapResize(rect, "e", pointer, [target], 1), {
      node: resizeNodeEdge(rect, "e", pointer),
      guides: [],
    });
  }
  assert.deepEqual(
    snapResize(rect, "e", point, [box(NaN, 0), box(300, 200, 0), target], 1),
    snapResize(rect, "e", point, [target], 1),
  );
});
