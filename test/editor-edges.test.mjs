import test from "node:test";
import assert from "node:assert/strict";
import {
  IDENTITY,
  compose,
  rotation,
  scaling,
  transformPoint,
  translation,
} from "../src/core/geometry.ts";
import {
  EDGE_HIT_RADIUS,
  getNodeMetrics,
  getRectCorners,
  getRectEdgeCenters,
  pickCornerHandle,
  pickResizeEdge,
  resizeNodeEdge,
} from "../src/editor/geometry.ts";

const rect = {
  type: "rect",
  id: "edge-test",
  x: 10,
  y: 20,
  width: 100,
  height: 60,
};
const edgeCorners = {
  n: ["nw", "ne"],
  e: ["ne", "se"],
  s: ["se", "sw"],
  w: ["sw", "nw"],
};
const opposite = { n: "s", e: "w", s: "n", w: "e" };

function approximately(actual, expected, tolerance = 1e-9) {
  for (const key of Object.keys(expected)) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) <= tolerance,
      `${key}: expected ${expected[key]}, got ${actual[key]}`,
    );
  }
}

test("edge hit bands follow complete transformed edges at a fixed screen width", () => {
  assert.equal(EDGE_HIT_RADIUS, 6);
  for (const transform of [
    IDENTITY,
    compose(translation(210, -50), rotation(Math.PI / 3)),
    { a: -2, b: 0.5, c: 0.3, d: 3, tx: 200, ty: 80 },
  ]) {
    const node = { ...rect, width: 2400, height: 1600, transform };
    const corners = getRectCorners(node);
    const centers = getRectEdgeCenters(node);
    for (const [edge, [first, last]] of Object.entries(edgeCorners)) {
      const a = corners[first];
      const b = corners[last];
      approximately(centers[edge], { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const normal = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
      for (const zoom of [0.1, 1, 4, 8]) {
        for (const fraction of [0.25, 0.5, 0.75]) {
          const midpoint = {
            x: a.x + (b.x - a.x) * fraction,
            y: a.y + (b.y - a.y) * fraction,
          };
          for (const sign of [-1, 1]) {
            const atDistance = (distance) => ({
              x: midpoint.x + (normal.x * distance * sign) / zoom,
              y: midpoint.y + (normal.y * distance * sign) / zoom,
            });
            assert.equal(pickResizeEdge(node, atDistance(5.99), zoom), edge);
            assert.equal(
              pickResizeEdge(node, atDistance(6.01), zoom),
              undefined,
            );
          }
        }
      }
    }
  }
  assert.equal(
    pickResizeEdge(rect, { x: 60, y: 14 }),
    "n",
    "the exact band boundary is included",
  );
  assert.equal(pickResizeEdge(rect, { x: 60, y: 13.99 }), undefined);
});

test("corner controls take precedence and overlapping edges choose the nearest stable target", () => {
  for (const point of [
    { x: 10, y: 20 },
    { x: 22, y: 20 },
    { x: 34, y: 20 },
  ]) {
    assert.ok(pickCornerHandle(rect, point));
    assert.equal(pickResizeEdge(rect, point), undefined);
  }
  assert.equal(pickResizeEdge(rect, { x: 35, y: 20 }), "n");
  const thin = { ...rect, x: 0, y: 0, width: 200, height: 8 };
  assert.equal(pickResizeEdge(thin, { x: 100, y: 3 }), "n");
  assert.equal(pickResizeEdge(thin, { x: 100, y: 4 }), "n");
  assert.equal(pickResizeEdge(thin, { x: 100, y: 5 }), "s");
  const tiny = { ...thin, width: 8 };
  assert.equal(pickResizeEdge(tiny, { x: 4, y: 4 }), undefined);
});

test("a one-letter text box has room to move between its resize handles", () => {
  const text = {
    type: "text",
    id: "letter",
    text: "A",
    fontSize: 24,
    x: 0,
    y: 0,
    width: 16,
    height: 17,
  };
  const center = { x: 8, y: 8.5 };
  assert.equal(pickCornerHandle(text, center), undefined);
  assert.equal(pickResizeEdge(text, center), undefined);
  assert.deepEqual(pickCornerHandle(text, { x: 2, y: 2 }), {
    kind: "resize",
    corner: "nw",
  });
  assert.equal(pickResizeEdge(text, { x: -1, y: center.y }), "w");
});

test("each edge changes just its own axis and fixes the opposite edge under rotation, scale and shear", () => {
  const targets = {
    n: { x: 500, y: -10 },
    e: { x: 160, y: 500 },
    s: { x: -500, y: 110 },
    w: { x: -40, y: -500 },
  };
  const expected = {
    n: { x: 10, y: -10, width: 100, height: 90 },
    e: { x: 10, y: 20, width: 150, height: 60 },
    s: { x: 10, y: 20, width: 100, height: 90 },
    w: { x: -40, y: 20, width: 150, height: 60 },
  };
  for (const transform of [
    undefined,
    compose(translation(200, 100), rotation(Math.PI / 3)),
    { a: -2, b: 0.5, c: 0.3, d: 3, tx: 20, ty: 80 },
  ]) {
    const node = Object.freeze({ ...rect, transform });
    const before = getRectCorners(node);
    for (const edge of Object.keys(edgeCorners)) {
      const next = resizeNodeEdge(
        node,
        edge,
        transformPoint(transform ?? IDENTITY, targets[edge]),
      );
      approximately(next, expected[edge]);
      assert.equal(next.transform, node.transform);
      for (const corner of edgeCorners[opposite[edge]])
        approximately(getRectCorners(next)[corner], before[corner]);
    }
  }
});

test("edge resizing preserves stroke and radius while gradients track only the resized axis", () => {
  const gradient = {
    type: "linear-gradient",
    start: { x: 10, y: 12 },
    end: { x: 90, y: 48 },
    colors: [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 1 },
    ],
  };
  const node = {
    ...rect,
    fill: gradient,
    cornerRadius: 18,
    stroke: { width: 4, paint: gradient },
  };
  const before = structuredClone(node);
  const width = resizeNodeEdge(node, "w", { x: -90, y: -500 });
  approximately(width, {
    x: -90,
    y: 20,
    width: 200,
    height: 60,
    cornerRadius: 18,
  });
  assert.deepEqual(width.fill.start, { x: 20, y: 12 });
  assert.deepEqual(width.stroke.paint.end, { x: 180, y: 48 });
  const height = resizeNodeEdge(node, "n", { x: 500, y: -40 });
  approximately(height, {
    x: 10,
    y: -40,
    width: 100,
    height: 120,
    cornerRadius: 18,
  });
  assert.deepEqual(height.fill.start, { x: 10, y: 24 });
  assert.deepEqual(height.stroke.paint.end, { x: 90, y: 96 });
  assert.equal(width.stroke.width, 4);
  assert.equal(height.stroke.width, 4);
  assert.equal(width.fill.colors, gradient.colors);
  assert.deepEqual(node, before);
});

test("edge resizing clamps crossing with a zoom-aware minimum and retains existing tiny sizes", () => {
  const node = {
    ...rect,
    transform: compose(rotation(Math.PI / 4), scaling(2, 0.5)),
  };
  for (const zoom of [0.1, 1, 4, 8]) {
    for (const edge of Object.keys(edgeCorners)) {
      const target = getRectEdgeCenters(node)[opposite[edge]];
      const resized = resizeNodeEdge(node, edge, target, 8 / zoom);
      const horizontal = edge === "e" || edge === "w";
      const dimension = horizontal ? "width" : "height";
      approximately(
        { size: getNodeMetrics(resized)[dimension] * zoom },
        { size: Math.min(8, getNodeMetrics(node)[dimension] * zoom) },
      );
      assert.equal(
        resized[horizontal ? "height" : "width"],
        node[horizontal ? "height" : "width"],
      );
      for (const corner of edgeCorners[opposite[edge]])
        approximately(
          getRectCorners(resized)[corner],
          getRectCorners(node)[corner],
        );
    }
  }
  const tiny = { ...rect, width: 0.01 };
  assert.equal(resizeNodeEdge(tiny, "e", { x: tiny.x - 1, y: 50 }), tiny);
  approximately(resizeNodeEdge(tiny, "e", { x: tiny.x + 0.02, y: -500 }), {
    width: 0.02,
    height: 60,
  });
});

test("edge helpers reject invalid hits and edits without mutating or manufacturing paint", () => {
  const point = getRectEdgeCenters(rect).e;
  for (const zoom of [0, -1, NaN, Infinity])
    assert.equal(pickResizeEdge(rect, point, zoom), undefined);
  for (const invalid of [
    { ...rect, width: 0 },
    { ...rect, height: Infinity },
    { ...rect, transform: scaling(0, 1) },
  ]) {
    assert.equal(pickResizeEdge(invalid, point), undefined);
    assert.equal(resizeNodeEdge(invalid, "e", point), invalid);
  }
  for (const invalidPoint of [
    { x: NaN, y: 50 },
    { x: 110, y: Infinity },
  ]) {
    assert.equal(pickResizeEdge(rect, invalidPoint), undefined);
    assert.equal(resizeNodeEdge(rect, "e", invalidPoint), rect);
  }
  for (const minimum of [0, -1, NaN, Infinity])
    assert.equal(resizeNodeEdge(rect, "e", { x: 200, y: 50 }, minimum), rect);
  const frozen = Object.freeze({
    ...rect,
    transform: Object.freeze(rotation(Math.PI / 3)),
  });
  for (const edge of Object.keys(edgeCorners))
    assert.equal(
      resizeNodeEdge(frozen, edge, getRectEdgeCenters(frozen)[edge]),
      frozen,
    );
  const next = resizeNodeEdge(rect, "e", { x: 200, y: 50 });
  assert.equal("fill" in next, false);
  assert.equal("stroke" in next, false);
  assert.equal("cornerRadius" in next, false);
});
