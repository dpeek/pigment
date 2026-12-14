import test from "node:test";
import assert from "node:assert/strict";
import {
  IDENTITY,
  compose,
  invert,
  rotation,
  scaling,
  transformPoint,
  translation,
} from "../src/core/geometry.ts";
import {
  getNodeMetrics,
  getRectCenter,
  getRectCorners,
  hitTestNode,
  pickCornerHandle,
  pickNode,
  resizeNode,
  rotateNode,
  scaleNode,
  translateNode,
  RESIZE_HIT_RADIUS,
  ROTATE_HIT_RADIUS,
} from "../src/editor/geometry.ts";

const opaque = { type: "solid", color: { r: 1, g: 0.5, b: 0, a: 1 } };
const transparent = { type: "solid", color: { r: 1, g: 0, b: 0, a: 0 } };
const rect = {
  type: "rect",
  id: "test",
  x: 10,
  y: 20,
  width: 100,
  height: 60,
  fill: opaque,
};

function approximately(actual, expected, tolerance = 1e-9) {
  for (const key of Object.keys(expected)) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) <= tolerance,
      `${key}: expected ${expected[key]}, got ${actual[key]}`,
    );
  }
}

test("inverse roundtrips translation, reflection, rotation and shear without a scale threshold", () => {
  for (const transform of [
    translation(12, -3),
    scaling(-2, 3),
    rotation(Math.PI / 3),
    { a: 2, b: 1, c: -1, d: 3, tx: 50, ty: -20 },
  ]) {
    const inverse = invert(transform);
    assert.ok(inverse);
    approximately(compose(inverse, transform), IDENTITY);
    approximately(
      transformPoint(inverse, transformPoint(transform, { x: 17, y: -9 })),
      { x: 17, y: -9 },
    );
  }
  for (const factor of [1e-200, 1e200]) {
    const inverse = invert(scaling(factor));
    assert.ok(inverse);
    approximately(compose(inverse, scaling(factor)), IDENTITY);
  }
  assert.equal(invert(scaling(0, 1)), null);
  assert.equal(invert({ a: 1, b: 2, c: 2, d: 4, tx: 0, ty: 0 }), null);
  assert.equal(invert({ ...IDENTITY, tx: Infinity }), null);
});

test("selection corners and center use logical bounds under the complete transform", () => {
  const node = {
    ...rect,
    transform: compose(translation(200, 100), rotation(Math.PI / 2)),
  };
  const corners = getRectCorners(node);
  approximately(corners.nw, { x: 180, y: 110 });
  approximately(corners.ne, { x: 180, y: 210 });
  approximately(corners.se, { x: 120, y: 210 });
  approximately(corners.sw, { x: 120, y: 110 });
  approximately(getRectCenter(node), { x: 150, y: 160 });
  approximately(getNodeMetrics(node), { width: 100, height: 60, rotation: 90 });
});

test("each corner has a circular resize disk and surrounding rotation ring with inclusive boundaries", () => {
  assert.equal(RESIZE_HIT_RADIUS, 12);
  assert.equal(ROTATE_HIT_RADIUS, 24);
  const corners = getRectCorners(rect);
  for (const corner of ["nw", "ne", "se", "sw"]) {
    const sign = corner === "nw" || corner === "sw" ? -1 : 1;
    const point = corners[corner];
    for (const [distance, kind] of [
      [0, "resize"],
      [12, "resize"],
      [12.01, "rotate"],
      [24, "rotate"],
    ]) {
      assert.deepEqual(
        pickCornerHandle(rect, { x: point.x + sign * distance, y: point.y }),
        { kind, corner },
      );
    }
    assert.equal(
      pickCornerHandle(rect, { x: point.x + sign * 24.01, y: point.y }),
      undefined,
    );
  }
  // The diagonal is measured radially, rather than as a square hit box.
  assert.deepEqual(pickCornerHandle(rect, { x: 1, y: 11 }), {
    kind: "rotate",
    corner: "nw",
  });
  assert.equal(pickCornerHandle(rect, { x: -8, y: 2 }), undefined);
});

test("corner hit radii stay fixed in screen units under rotation, reflection and scaling", () => {
  for (const transform of [
    IDENTITY,
    rotation(Math.PI / 3),
    scaling(-2, 3),
    scaling(0.25),
    scaling(10),
  ]) {
    const node = { ...rect, transform };
    const center = getRectCenter(node);
    for (const [corner, point] of Object.entries(getRectCorners(node))) {
      const dx = point.x - center.x;
      const dy = point.y - center.y;
      const length = Math.hypot(dx, dy);
      const atDistance = (distance) => ({
        x: point.x + (dx * distance) / length,
        y: point.y + (dy * distance) / length,
      });
      assert.deepEqual(pickCornerHandle(node, atDistance(11)), {
        kind: "resize",
        corner,
      });
      assert.deepEqual(pickCornerHandle(node, atDistance(18)), {
        kind: "rotate",
        corner,
      });
      assert.equal(pickCornerHandle(node, atDistance(25)), undefined);
    }
  }
});

test("overlapping corner regions use the nearest corner with a stable tie order", () => {
  const small = { ...rect, x: 0, y: 0, width: 8, height: 8 };
  assert.deepEqual(pickCornerHandle(small, { x: 9, y: 9 }), {
    kind: "resize",
    corner: "se",
  });
  assert.deepEqual(pickCornerHandle(small, { x: 1, y: 9 }), {
    kind: "resize",
    corner: "sw",
  });
  assert.deepEqual(pickCornerHandle(small, { x: 4, y: 4 }), {
    kind: "resize",
    corner: "nw",
  });
  assert.deepEqual(pickCornerHandle(small, { x: -18, y: 4 }), {
    kind: "rotate",
    corner: "nw",
  });
});

test("camera zoom keeps corner resize and rotation hit areas fixed in screen pixels", () => {
  const node = {
    ...rect,
    transform: compose(translation(123, -45), rotation(Math.PI / 5)),
  };
  const center = getRectCenter(node);
  for (const zoom of [0.1, 0.25, 1, 2.5, 8]) {
    for (const [corner, point] of Object.entries(getRectCorners(node))) {
      const dx = point.x - center.x;
      const dy = point.y - center.y;
      const length = Math.hypot(dx, dy);
      const atScreenDistance = (distance) => ({
        x: point.x + ((dx / length) * distance) / zoom,
        y: point.y + ((dy / length) * distance) / zoom,
      });
      assert.deepEqual(pickCornerHandle(node, atScreenDistance(11.99), zoom), {
        kind: "resize",
        corner,
      });
      assert.deepEqual(pickCornerHandle(node, atScreenDistance(12.01), zoom), {
        kind: "rotate",
        corner,
      });
      assert.deepEqual(pickCornerHandle(node, atScreenDistance(23.99), zoom), {
        kind: "rotate",
        corner,
      });
      assert.equal(
        pickCornerHandle(node, atScreenDistance(24.01), zoom),
        undefined,
      );
    }
  }
  for (const zoom of [0, -1, NaN, Infinity]) {
    assert.equal(
      pickCornerHandle(node, getRectCorners(node).nw, zoom),
      undefined,
    );
  }
});

test("corner picking ignores paint but rejects empty, singular and nonfinite inputs without mutation", () => {
  const node = Object.freeze({
    ...rect,
    fill: undefined,
    transform: Object.freeze(translation(30, 40)),
  });
  const point = Object.freeze({ x: 40, y: 60 });
  const snapshot = structuredClone(node);
  assert.deepEqual(pickCornerHandle(node, point), {
    kind: "resize",
    corner: "nw",
  });
  for (const dimensions of [{ width: 0 }, { height: 0 }, { width: -1 }]) {
    assert.equal(
      pickCornerHandle({ ...node, ...dimensions }, point),
      undefined,
    );
  }
  assert.equal(
    pickCornerHandle({ ...node, transform: scaling(0, 1) }, point),
    undefined,
  );
  assert.equal(pickCornerHandle(node, { x: NaN, y: 60 }), undefined);
  assert.equal(pickCornerHandle(node, { x: 40, y: Infinity }), undefined);
  assert.deepEqual(node, snapshot);
  assert.deepEqual(point, { x: 40, y: 60 });
});

test("hit testing includes the complete local bounds under rotation, reflection and shear", () => {
  const rounded = { ...rect, id: "rounded", cornerRadius: 20 };
  for (const transform of [
    IDENTITY,
    compose(translation(200, 100), rotation(Math.PI / 3)),
    { a: -2, b: 0.5, c: 0.3, d: 1, tx: 200, ty: 100 },
  ]) {
    const node = { ...rounded, transform };
    // Include all four bounds corners even where rounding removes visible paint.
    for (const point of [
      { x: 10, y: 20 },
      { x: 110, y: 20 },
      { x: 110, y: 80 },
      { x: 10, y: 80 },
      { x: 60, y: 50 },
    ])
      assert.equal(hitTestNode(node, transformPoint(transform, point)), true);
    for (const point of [
      { x: 9, y: 50 },
      { x: 111, y: 50 },
      { x: 60, y: 19 },
      { x: 60, y: 81 },
    ])
      assert.equal(hitTestNode(node, transformPoint(transform, point)), false);
  }
  const diamond = {
    ...rect,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    transform: compose(translation(200, 100), rotation(Math.PI / 4)),
  };
  // Inside the world AABB (roughly x=129..271, y=100..241), outside the rotated square.
  assert.equal(hitTestNode(diamond, { x: 135, y: 110 }), false);
  assert.equal(hitTestNode(diamond, { x: 200, y: 170 }), true);
  for (const dimensions of [{ width: 0 }, { height: 0 }, { width: -1 }]) {
    assert.equal(
      hitTestNode({ ...rect, ...dimensions }, { x: 10, y: 20 }),
      false,
    );
  }
  assert.equal(
    hitTestNode({ ...rect, transform: scaling(0, 1) }, { x: 0, y: 50 }),
    false,
  );
  assert.equal(hitTestNode(rect, { x: NaN, y: 50 }), false);
  assert.equal(hitTestNode(rect, { x: 60, y: Infinity }), false);
});

test("overflow hits the outer unclipped frame until an intervening frame clips it", () => {
  const child = { ...rect, x: 55, y: 5, width: 20, height: 20 };
  const nested = {
    type: "frame",
    id: "inner",
    x: 0,
    y: 0,
    width: 30,
    height: 30,
    cornerRadius: 10,
    transform: translation(20, 40),
    children: [child],
  };
  const outer = {
    ...nested,
    id: "outer",
    transform: translation(100, 60),
    children: [nested],
  };
  const below = { ...rect, x: 160, y: 100, width: 60, height: 40 };
  const point = { x: 182, y: 113 };
  assert.equal(pickNode([below, outer], point), outer);
  assert.equal(
    pickNode(
      [below, { ...outer, children: [{ ...nested, clipContent: true }] }],
      point,
    ),
    below,
  );
});

test("outline interiors and transparent or absent paints select in painter order", () => {
  const gradient = {
    type: "linear-gradient",
    start: { x: 0, y: 0 },
    end: { x: 100, y: 0 },
    colors: [
      { r: 1, g: 0, b: 0, a: 0 },
      { r: 1, g: 0, b: 0, a: 1 },
    ],
  };
  const outline = {
    ...rect,
    id: "outline",
    fill: undefined,
    stroke: { width: 8, paint: opaque },
    cornerRadius: 16,
  };
  for (const node of [
    outline,
    { ...outline, stroke: { width: 0, paint: opaque } },
    { ...outline, stroke: { width: 8, paint: transparent } },
    { ...rect, fill: transparent },
    { ...rect, fill: undefined },
  ]) {
    assert.equal(hitTestNode(node, { x: 60, y: 50 }), true);
    assert.equal(hitTestNode(node, { x: 10, y: 20 }), true);
    assert.equal(hitTestNode(node, { x: 111, y: 50 }), false);
    assert.equal(pickNode([rect, node], { x: 60, y: 50 }), node);
  }
  assert.equal(
    hitTestNode({ ...rect, fill: gradient }, { x: 10, y: 50 }),
    true,
  );
  assert.equal(
    hitTestNode({ ...rect, fill: gradient }, { x: 60, y: 50 }),
    true,
  );
  assert.equal(pickNode([outline, rect], { x: 60, y: 50 }), rect);
  assert.equal(pickNode([rect, outline], { x: 300, y: 300 }), undefined);
  assert.equal(pickNode([], { x: 60, y: 50 }), undefined);
});

test("movement applies a scene-space delta even when the node is rotated", () => {
  const node = {
    ...rect,
    transform: compose(translation(200, 100), rotation(Math.PI / 2)),
  };
  const moved = translateNode(node, { x: 30, y: -12 });
  const before = getRectCorners(node);
  const after = getRectCorners(moved);
  for (const corner of ["nw", "ne", "se", "sw"]) {
    approximately(after[corner], {
      x: before[corner].x + 30,
      y: before[corner].y - 12,
    });
  }
  approximately(getNodeMetrics(moved), getNodeMetrics(node));
});

test("each scaling handle preserves its opposite anchor under rotation, reflection and shear", () => {
  const opposite = { nw: "se", ne: "sw", se: "nw", sw: "ne" };
  for (const transform of [
    compose(translation(200, 100), rotation(Math.PI / 3)),
    { a: -1, b: 0.5, c: 0.3, d: 2, tx: 300, ty: 50 },
  ]) {
    const node = { ...rect, transform };
    const before = getRectCorners(node);
    for (const corner of ["nw", "ne", "se", "sw"]) {
      const anchor = before[opposite[corner]];
      const target = {
        x: anchor.x + 1.5 * (before[corner].x - anchor.x),
        y: anchor.y + 1.5 * (before[corner].y - anchor.y),
      };
      const result = scaleNode(node, corner, target);
      approximately(getRectCorners(result)[opposite[corner]], anchor);
      approximately(getRectCorners(result)[corner], target);
      approximately(getNodeMetrics(result), {
        ...getNodeMetrics(node),
        width: getNodeMetrics(node).width * 1.5,
        height: getNodeMetrics(node).height * 1.5,
      });
      assert.equal(result.x, node.x);
      assert.equal(result.y, node.y);
      assert.equal(result.width, node.width);
      assert.equal(result.height, node.height);
      assert.equal(result.fill, node.fill);
    }
  }
});

test("scaling permits independent axes, clamps corner crossing, and locks aspect on request", () => {
  const independent = scaleNode(rect, "se", { x: 210, y: 50 });
  approximately(getNodeMetrics(independent), {
    width: 200,
    height: 30,
    rotation: 0,
  });
  approximately(getRectCorners(independent).nw, { x: 10, y: 20 });
  const clamped = scaleNode(rect, "se", { x: -10, y: -10 });
  approximately(getNodeMetrics(clamped), { width: 8, height: 8, rotation: 0 });
  const locked = scaleNode(rect, "se", { x: 210, y: 50 }, true);
  const metrics = getNodeMetrics(locked);
  approximately({ ratio: metrics.width / metrics.height }, { ratio: 100 / 60 });
  approximately(getRectCorners(locked).nw, { x: 10, y: 20 });
  const lockClamped = getNodeMetrics(
    scaleNode(rect, "se", { x: -10, y: -10 }, true),
  );
  approximately(lockClamped, { width: (8 * 100) / 60, height: 8, rotation: 0 });
});

test("geometry resizing preserves each opposite corner and the original transform", () => {
  const opposite = { nw: "se", ne: "sw", se: "nw", sw: "ne" };
  for (const transform of [
    undefined,
    compose(translation(200, 100), rotation(Math.PI / 3)),
    { a: -1, b: 0.5, c: 0.3, d: 2, tx: 300, ty: 50 },
  ]) {
    const node = {
      ...rect,
      transform,
      cornerRadius: 18,
      stroke: { width: 4, paint: opaque },
    };
    const before = getRectCorners(node);
    for (const corner of ["nw", "ne", "se", "sw"]) {
      const anchor = before[opposite[corner]];
      const target = {
        x: anchor.x + 1.5 * (before[corner].x - anchor.x),
        y: anchor.y + 1.5 * (before[corner].y - anchor.y),
      };
      const result = resizeNode(node, corner, target);
      approximately(getRectCorners(result)[opposite[corner]], anchor);
      approximately(getRectCorners(result)[corner], target);
      approximately(result, { width: 150, height: 90 });
      assert.equal(result.transform, node.transform);
      assert.equal(result.cornerRadius, 18);
      assert.equal(result.stroke, node.stroke);
      assert.equal(result.fill, node.fill);
    }
  }
});

test("geometry resizing changes independent dimensions and enforces aspect and minimum bounds", () => {
  const independent = resizeNode(rect, "se", { x: 210, y: 50 });
  approximately(independent, { x: 10, y: 20, width: 200, height: 30 });
  assert.equal(independent.transform, undefined);
  const west = resizeNode(rect, "nw", { x: -90, y: 50 });
  approximately(west, { x: -90, y: 50, width: 200, height: 30 });
  const clamped = resizeNode(rect, "se", { x: -10, y: -10 });
  approximately(clamped, { x: 10, y: 20, width: 8, height: 8 });
  const locked = resizeNode(rect, "se", { x: 210, y: 50 }, true);
  approximately({ ratio: locked.width / locked.height }, { ratio: 100 / 60 });
  const lockClamped = resizeNode(rect, "se", { x: -10, y: -10 }, true);
  approximately(lockClamped, { width: (8 * 100) / 60, height: 8 });
  const transformed = { ...rect, transform: scaling(2, 0.5) };
  const transformedClamp = resizeNode(transformed, "se", { x: -20, y: -20 });
  approximately(transformedClamp, { width: 4, height: 16 });
  approximately(getNodeMetrics(transformedClamp), { width: 8, height: 8 });
});

for (const kind of ["rect", "frame"])
  test(`resizing a ${kind} keeps its fill and stroke gradients proportional to its bounds`, () => {
    const gradient = {
      type: "linear-gradient",
      start: { x: 10, y: 12 },
      end: { x: 90, y: 48 },
      colors: [
        { r: 1, g: 0, b: 0, a: 1 },
        { r: 0, g: 0, b: 1, a: 1 },
      ],
    };
    const geometry =
      kind === "frame"
        ? {
            x: 0,
            y: 0,
            transform: translation(rect.x, rect.y),
            children: [rect],
          }
        : {};
    const node = {
      ...rect,
      ...geometry,
      type: kind,
      fill: gradient,
      cornerRadius: 18,
      stroke: {
        width: 4,
        paint: { ...gradient, start: { x: 0, y: 30 }, end: { x: 100, y: 30 } },
      },
    };
    // Dragging the northwest corner changes origin as well as the dimensions.
    const result = resizeNode(node, "nw", { x: -90, y: 50 });
    approximately(getRectCorners(result).nw, { x: -90, y: 50 });
    approximately(result, { width: 200, height: 30, cornerRadius: 18 });
    assert.deepEqual(result.fill.start, { x: 20, y: 6 });
    assert.deepEqual(result.fill.end, { x: 180, y: 24 });
    assert.equal(result.fill.colors, gradient.colors);
    assert.deepEqual(result.stroke.paint.start, { x: 0, y: 15 });
    assert.deepEqual(result.stroke.paint.end, { x: 200, y: 15 });
    assert.equal(result.stroke.paint.colors, gradient.colors);
    assert.equal(result.stroke.width, 4);
    if (kind === "frame") {
      assert.equal(result.x, 0);
      assert.equal(result.y, 0);
      assert.equal(result.children, node.children);
    } else assert.equal(result.transform, node.transform);
  });

test("zoom-aware resizing keeps smaller existing edges stable and clamps ordinary edges to eight screen pixels", () => {
  // A rectangle drawn as 8 × 8 screen pixels at 400% is only 2 × 2 document units.
  const small = { ...rect, x: 100, y: 100, width: 2, height: 2 };
  const resized = resizeNode(
    small,
    "se",
    { x: 102.25, y: 102.5 },
    false,
    8 / 4,
  );
  approximately(resized, { x: 100, y: 100, width: 2.25, height: 2.5 });
  approximately(getRectCorners(resized).nw, getRectCorners(small).nw);
  const shrunk = resizeNode(small, "se", { x: 101, y: 101 }, false, 8 / 4);
  approximately(shrunk, { width: 2, height: 2 });

  const node = {
    ...rect,
    transform: compose(rotation(Math.PI / 4), scaling(2, 0.5)),
  };
  const anchor = getRectCorners(node).nw;
  for (const zoom of [0.1, 0.25, 1, 4, 8]) {
    for (const lockAspect of [false, true]) {
      const result = resizeNode(node, "se", anchor, lockAspect, 8 / zoom);
      const metrics = getNodeMetrics(result);
      approximately(
        { shortestScreenEdge: Math.min(metrics.width, metrics.height) * zoom },
        { shortestScreenEdge: Math.min(8, getNodeMetrics(node).height * zoom) },
      );
      if (!lockAspect)
        approximately(
          { longestScreenEdge: Math.max(metrics.width, metrics.height) * zoom },
          { longestScreenEdge: 8 },
        );
      else
        approximately(
          { ratio: metrics.width / metrics.height },
          { ratio: getNodeMetrics(node).width / getNodeMetrics(node).height },
        );
      approximately(getRectCorners(result).nw, anchor);
    }
  }
  for (const minimum of [0, -1, NaN, Infinity]) {
    assert.equal(
      resizeNode(small, "se", { x: 105, y: 105 }, false, minimum),
      small,
    );
  }
});

test("geometry resizing preserves absent paints, handles no-ops, and leaves frozen inputs unchanged", () => {
  const node = Object.freeze({
    ...rect,
    transform: Object.freeze(rotation(Math.PI / 3)),
    cornerRadius: 18,
    stroke: Object.freeze({ width: 4, paint: opaque }),
  });
  const snapshot = structuredClone(node);
  assert.equal(resizeNode(node, "nw", getRectCorners(node).nw), node);
  assert.equal(
    resizeNode({ ...node, transform: scaling(0) }, "se", { x: 10, y: 10 })
      .width,
    node.width,
  );
  const empty = { ...node, width: 0 };
  assert.equal(resizeNode(empty, "se", { x: 10, y: 10 }), empty);
  assert.equal(resizeNode(node, "se", { x: Infinity, y: 10 }), node);
  resizeNode(node, "se", Object.freeze({ x: 200, y: 200 }));
  assert.deepEqual(node, snapshot);
  const unpainted = {
    type: "rect",
    id: "empty-paint",
    x: 0,
    y: 0,
    width: 100,
    height: 60,
  };
  const resized = resizeNode(unpainted, "se", { x: 200, y: 120 });
  assert.equal("fill" in resized, false);
  assert.equal("stroke" in resized, false);
});

test("rotation preserves center and edge lengths, and snapping uses final orientation", () => {
  const node = {
    ...rect,
    transform: compose(translation(200, 100), rotation((10 * Math.PI) / 180)),
  };
  const center = getRectCenter(node);
  const start = { x: center.x, y: center.y - 100 };
  const current = { x: center.x + 100, y: center.y };
  const result = rotateNode(node, start, current);
  approximately(getRectCenter(result), center);
  approximately(getNodeMetrics(result), {
    width: 100,
    height: 60,
    rotation: 100,
  });
  const snapped = rotateNode(node, start, current, true);
  approximately(getRectCenter(snapped), center);
  approximately(getNodeMetrics(snapped), {
    width: 100,
    height: 60,
    rotation: 105,
  });
  assert.equal(rotateNode(node, center, current), node);
});

test("singular and empty shapes are not interactive, and operations do not mutate inputs", () => {
  const singular = { ...rect, transform: scaling(0, 1) };
  assert.equal(hitTestNode(singular, { x: 0, y: 50 }), false);
  assert.equal(scaleNode(singular, "se", { x: 20, y: 20 }), singular);
  assert.equal(
    rotateNode(singular, { x: 20, y: 20 }, { x: 30, y: 30 }),
    singular,
  );
  assert.equal(hitTestNode({ ...rect, width: 0 }, { x: 10, y: 50 }), false);
  const node = Object.freeze({
    ...rect,
    transform: Object.freeze(translation(30, 40)),
    stroke: Object.freeze({ width: 3, paint: opaque }),
  });
  const snapshot = structuredClone(node);
  const point = Object.freeze({ x: 200, y: 200 });
  getRectCorners(node);
  getRectCenter(node);
  pickCornerHandle(node, point);
  hitTestNode(node, point);
  translateNode(node, point);
  const scaled = scaleNode(node, "se", point);
  rotateNode(node, point, { x: 300, y: 200 });
  assert.equal(scaled.fill, node.fill);
  assert.equal(scaled.stroke, node.stroke);
  assert.deepEqual(node, snapshot);
  assert.deepEqual(point, { x: 200, y: 200 });
});
