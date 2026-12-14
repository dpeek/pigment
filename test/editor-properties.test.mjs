import test from "node:test";
import assert from "node:assert/strict";
import {
  compose,
  rotation,
  scaling,
  translation,
} from "../src/core/geometry.ts";
import {
  getNodeMetrics,
  getRectCenter,
  getRectCorners,
  resizeNode,
} from "../src/editor/geometry.ts";
import {
  getNodeProperty,
  getRectProperty,
  MAX_PROPERTY_VALUE,
  parsePropertyValue,
  propertyMinimum,
  setNodeProperty,
  setRectProperty,
} from "../src/editor/properties.ts";

const node = {
  type: "rect",
  id: "properties",
  x: 12,
  y: -8,
  width: 80,
  height: 40,
};
const colors = [
  { r: 1, g: 0.2, b: 0.3, a: 1 },
  { r: 0.1, g: 0.7, b: 1, a: 0.5 },
];
const gradient = {
  type: "linear-gradient",
  start: { x: 10, y: 5 },
  end: { x: 70, y: 35 },
  colors,
};

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("numeric drafts accept complete decimals and exponents without accepting partial or nonnumeric text", () => {
  for (const [text, expected] of [
    ["1.", 1],
    [" .5 ", 0.5],
    ["+12.25", 12.25],
    ["0012", 12],
    ["2.5e2", 250],
    ["1E-2", 0.01],
    ["1e+6", 1_000_000],
  ])
    assert.equal(parsePropertyValue(text, "width"), expected, text);
  for (const text of [
    "",
    " ",
    "-",
    "+",
    ".",
    "-.",
    "1e",
    "1e-",
    "1x",
    "10px",
    "1 2",
    "1,5",
    "0xff",
    "0b10",
    "1_000",
    "Infinity",
    "+Infinity",
    "NaN",
    "1e999",
    "1e-999",
    "-2",
  ]) {
    assert.equal(parsePropertyValue(text, "width"), null, text);
  }
});

test("dimensions and radius enforce their own finite ranges", () => {
  assert.equal(propertyMinimum("width"), 0.01);
  assert.equal(propertyMinimum("height"), 0.01);
  assert.equal(propertyMinimum("cornerRadius"), 0);
  for (const property of ["width", "height", "cornerRadius"]) {
    assert.equal(
      parsePropertyValue(String(MAX_PROPERTY_VALUE), property),
      MAX_PROPERTY_VALUE,
    );
    assert.equal(
      parsePropertyValue(String(MAX_PROPERTY_VALUE + 1), property),
      null,
    );
    assert.equal(parsePropertyValue("-0.01", property), null);
    for (const value of [
      NaN,
      Infinity,
      -Infinity,
      -1,
      MAX_PROPERTY_VALUE + 1,
    ]) {
      assert.equal(setRectProperty(node, property, value), node);
    }
  }
  assert.equal(parsePropertyValue("0", "width"), null);
  assert.equal(parsePropertyValue("0.009", "height"), null);
  assert.equal(parsePropertyValue("0", "cornerRadius"), 0);
  assert.equal(parsePropertyValue("-0", "cornerRadius"), 0);
  assert.equal(setRectProperty(node, "width", 0), node);
  assert.equal(setRectProperty(node, "height", 0.009), node);
});

test("weights retain fractional coordinates and respect the selected family’s available axis", () => {
  const text = {
    ...node,
    type: "text",
    text: "Sample",
    sizing: "fixed",
    fontSize: 14,
  };
  assert.equal(getNodeProperty(text, "fontWeight"), 400);
  assert.equal(setNodeProperty(text, "fontWeight", 400), text);
  for (const [family, maximum] of [
    ["katagami-sans", 900],
    ["katagami-serif", 900],
    ["katagami-mono", 700],
  ]) {
    const styled = { ...text, fontFamily: family };
    for (const value of [100, 537.5, maximum]) {
      assert.equal(
        parsePropertyValue(String(value), "fontWeight", family),
        value,
      );
      assert.equal(
        setNodeProperty(styled, "fontWeight", value).fontWeight,
        value,
      );
    }
    for (const value of [99, maximum + 1, Infinity, NaN]) {
      assert.equal(
        parsePropertyValue(String(value), "fontWeight", family),
        null,
      );
      assert.equal(setNodeProperty(styled, "fontWeight", value), styled);
    }
  }
});

test("position accepts zero and signed document coordinates within finite limits", () => {
  for (const property of ["x", "y"]) {
    assert.equal(propertyMinimum(property), -MAX_PROPERTY_VALUE);
    for (const value of [
      -MAX_PROPERTY_VALUE,
      -12.5,
      0,
      12.5,
      MAX_PROPERTY_VALUE,
    ]) {
      assert.equal(parsePropertyValue(String(value), property), value);
      assert.equal(
        getRectProperty(setRectProperty(node, property, value), property),
        value,
      );
    }
    assert.equal(parsePropertyValue("-0", property), 0);
    for (const text of [
      "",
      "-",
      "12px",
      "Infinity",
      "NaN",
      "-1000001",
      "1000001",
    ]) {
      assert.equal(parsePropertyValue(text, property), null);
    }
    for (const value of [
      NaN,
      Infinity,
      -Infinity,
      -MAX_PROPERTY_VALUE - 1,
      MAX_PROPERTY_VALUE + 1,
    ]) {
      assert.equal(setRectProperty(node, property, value), node);
    }
    assert.equal(
      setRectProperty(node, property, getRectProperty(node, property)),
      node,
    );
  }
});

test("position fields move the transformed top-left along document axes without changing geometry or paint", () => {
  for (const transform of [
    undefined,
    { a: 0, b: 1, c: -1, d: 0, tx: 200, ty: 100 },
    compose(
      translation(200, 100),
      compose(rotation(Math.PI / 3), scaling(2, 3)),
    ),
    { a: -2, b: 0.5, c: 1, d: 3, tx: 25, ty: -11 },
  ]) {
    const original = freeze({
      ...node,
      transform,
      cornerRadius: 16,
      fill: structuredClone(gradient),
      fillAlternate: { type: "solid", color: colors[0] },
      stroke: { width: 4, paint: structuredClone(gradient) },
      strokeAlternate: { type: "solid", color: colors[1] },
    });
    const before = structuredClone(original);
    const corners = getRectCorners(original);
    assert.equal(getRectProperty(original, "x"), corners.nw.x);
    assert.equal(getRectProperty(original, "y"), corners.nw.y);
    for (const property of ["x", "y"]) {
      const next = setRectProperty(original, property, -30);
      const delta = -30 - corners.nw[property];
      const nextCorners = getRectCorners(next);
      for (const corner of Object.keys(corners)) {
        for (const axis of ["x", "y"]) {
          const expected =
            corners[corner][axis] + (axis === property ? delta : 0);
          assert.ok(Math.abs(nextCorners[corner][axis] - expected) < 1e-9);
        }
      }
      assert.ok(Math.abs(getRectProperty(next, property) + 30) < 1e-9);
      assert.equal(
        setRectProperty(next, property, getRectProperty(next, property)),
        next,
      );
      assert.deepEqual(
        [next.x, next.y, next.width, next.height, next.cornerRadius],
        [12, -8, 80, 40, 16],
      );
      assert.deepEqual(getNodeMetrics(next), getNodeMetrics(original));
      for (const paint of [
        "fill",
        "fillAlternate",
        "stroke",
        "strokeAlternate",
      ])
        assert.equal(next[paint], original[paint]);
      for (const [coefficient, identity] of [
        ["a", 1],
        ["b", 0],
        ["c", 0],
        ["d", 1],
      ]) {
        assert.equal(
          next.transform[coefficient],
          transform?.[coefficient] ?? identity,
        );
      }
    }
    assert.deepEqual(original, before);
  }
});

test("size fields change local geometry while preserving the transformed top-left and appearance", () => {
  const original = freeze({
    ...node,
    transform: compose(
      translation(200, 100),
      compose(rotation(Math.PI / 3), scaling(2, 3)),
    ),
    cornerRadius: 16,
    fill: structuredClone(gradient),
    stroke: {
      width: 4,
      paint: {
        ...structuredClone(gradient),
        start: { x: 20, y: 10 },
        end: { x: 60, y: 30 },
      },
    },
  });
  const before = structuredClone(original);
  assert.equal(
    getRectProperty(original, "width"),
    80,
    "the field does not report transformed or camera-scaled width",
  );
  const wider = setRectProperty(original, "width", 160);
  assert.deepEqual(
    [wider.x, wider.y, wider.width, wider.height],
    [12, -8, 160, 40],
  );
  assert.deepEqual(getRectCorners(wider).nw, getRectCorners(original).nw);
  assert.equal(wider.transform, original.transform);
  assert.equal(wider.cornerRadius, 16);
  assert.equal(wider.stroke.width, 4);
  assert.deepEqual(wider.fill.start, { x: 20, y: 5 });
  assert.deepEqual(wider.fill.end, { x: 140, y: 35 });
  assert.deepEqual(wider.stroke.paint.start, { x: 40, y: 10 });
  assert.deepEqual(wider.stroke.paint.end, { x: 120, y: 30 });
  assert.deepEqual(wider.fill.colors, original.fill.colors);

  const taller = setRectProperty(wider, "height", 120);
  assert.deepEqual([taller.width, taller.height], [160, 120]);
  assert.deepEqual(taller.fill.start, { x: 20, y: 15 });
  assert.deepEqual(taller.fill.end, { x: 140, y: 105 });
  assert.deepEqual(taller.stroke.paint.start, { x: 40, y: 30 });
  assert.deepEqual(taller.stroke.paint.end, { x: 120, y: 90 });
  assert.deepEqual(getRectCorners(taller).nw, getRectCorners(original).nw);
  assert.deepEqual(original, before);
});

test("radius edits retain the stored radius even beyond the rendered clamp and do not affect geometry", () => {
  const original = freeze({
    ...node,
    fill: structuredClone(gradient),
    cornerRadius: 12,
  });
  const rounded = setRectProperty(original, "cornerRadius", 999);
  assert.deepEqual(rounded, { ...original, cornerRadius: 999 });
  assert.equal(rounded.fill, original.fill);
  assert.equal(getRectProperty(rounded, "cornerRadius"), 999);
  assert.equal(
    getRectProperty(setRectProperty(rounded, "width", 20), "cornerRadius"),
    999,
  );
  assert.equal(
    getRectProperty(
      setRectProperty(rounded, "cornerRadius", 0),
      "cornerRadius",
    ),
    0,
  );
  assert.equal(original.cornerRadius, 12);
});

test("rotation accepts signed degrees and wraps full turns without changing equivalent orientations", () => {
  assert.equal(propertyMinimum("rotation"), -MAX_PROPERTY_VALUE);
  for (const value of [-1_000_000, -450, -90.5, 0, 90, 450, 1_000_000]) {
    assert.equal(parsePropertyValue(String(value), "rotation"), value);
  }
  assert.equal(parsePropertyValue("-0", "rotation"), 0);
  for (const text of [
    "",
    "-",
    "90deg",
    "90°",
    "NaN",
    "Infinity",
    "-1000001",
    "1000001",
  ]) {
    assert.equal(parsePropertyValue(text, "rotation"), null);
  }
  const original = freeze({ ...node });
  for (const value of [
    0,
    -0,
    360,
    -720,
    NaN,
    Infinity,
    -Infinity,
    -1_000_001,
    1_000_001,
  ]) {
    assert.equal(setRectProperty(original, "rotation", value), original);
  }
  const turned = setRectProperty(original, "rotation", -450);
  assert.ok(Math.abs(getRectProperty(turned, "rotation") + 90) < 1e-10);
  assert.equal(setRectProperty(turned, "rotation", 270), turned);
});

test("absolute rotation preserves center, local geometry and appearance under scale, shear and reflection", () => {
  for (const transform of [
    undefined,
    compose(
      translation(200, 100),
      compose(rotation(Math.PI / 3), scaling(2, 3)),
    ),
    { a: -2, b: 0.5, c: 1, d: 3, tx: 25, ty: -11 },
  ]) {
    const original = freeze({
      ...node,
      transform,
      cornerRadius: 16,
      fill: structuredClone(gradient),
      stroke: { width: 4, paint: structuredClone(gradient) },
    });
    const before = structuredClone(original);
    const center = getRectCenter(original);
    const size = getNodeMetrics(original);
    const corners = Object.values(getRectCorners(original));
    for (const angle of [-179, -45, 0, 90, 170, 450]) {
      const next = setRectProperty(original, "rotation", angle);
      const actual = getNodeMetrics(next);
      const expected = ((angle + 540) % 360) - 180;
      assert.ok(Math.abs(actual.rotation - expected) < 1e-10);
      assert.ok(Math.abs(getRectCenter(next).x - center.x) < 1e-9);
      assert.ok(Math.abs(getRectCenter(next).y - center.y) < 1e-9);
      assert.ok(Math.abs(actual.width - size.width) < 1e-9);
      assert.ok(Math.abs(actual.height - size.height) < 1e-9);
      const afterCorners = Object.values(getRectCorners(next));
      // Every pairwise distance is unchanged, including both diagonals of a shear.
      for (let a = 0; a < corners.length; a++)
        for (let b = a + 1; b < corners.length; b++) {
          const beforeDistance = Math.hypot(
            corners[a].x - corners[b].x,
            corners[a].y - corners[b].y,
          );
          const afterDistance = Math.hypot(
            afterCorners[a].x - afterCorners[b].x,
            afterCorners[a].y - afterCorners[b].y,
          );
          assert.ok(Math.abs(beforeDistance - afterDistance) < 1e-9);
        }
      assert.deepEqual(
        [next.x, next.y, next.width, next.height, next.cornerRadius],
        [12, -8, 80, 40, 16],
      );
      assert.equal(next.fill, original.fill);
      assert.equal(next.stroke, original.stroke);
    }
    assert.deepEqual(original, before);
  }
  const singular = freeze({ ...node, transform: scaling(0, 1) });
  assert.equal(setRectProperty(singular, "rotation", 90), singular);
});

test("unchanged values preserve identity and absent paint or radius properties remain absent", () => {
  const original = freeze({ ...node });
  assert.equal(getRectProperty(original, "cornerRadius"), 0);
  assert.equal(setRectProperty(original, "cornerRadius", 0), original);
  assert.equal(setRectProperty(original, "width", 80), original);
  assert.equal(setRectProperty(original, "height", 40), original);
  const next = setRectProperty(original, "height", 60);
  assert.deepEqual(next, { ...original, height: 60 });
  for (const property of ["transform", "fill", "stroke", "cornerRadius"])
    assert.equal(property in next, false);

  const solid = freeze({
    ...node,
    fill: { type: "solid", color: colors[0] },
    stroke: { width: 3, paint: { type: "solid", color: colors[1] } },
  });
  const larger = setRectProperty(solid, "width", 100);
  assert.equal(larger.fill, solid.fill);
  assert.equal(larger.stroke, solid.stroke);
});

test("precise typed dimensions grow smoothly through handles without jumping to the usual drag minimum", () => {
  const narrow = setRectProperty(node, "width", 0.01);
  const anchor = getRectCorners(narrow).nw;
  const wider = resizeNode(narrow, "se", {
    x: narrow.x + 0.02,
    y: narrow.y + 41,
  });
  assert.ok(Math.abs(wider.width - 0.02) < 1e-9);
  assert.equal(wider.height, 41);
  assert.deepEqual(getRectCorners(wider).nw, anchor);

  const shrunk = resizeNode(narrow, "se", anchor);
  assert.equal(
    shrunk.width,
    0.01,
    "a small existing edge keeps its original minimum",
  );
  assert.equal(
    shrunk.height,
    8,
    "an ordinary edge retains the regular drag minimum",
  );
  const lockedShrink = resizeNode(narrow, "se", anchor, true);
  assert.equal(lockedShrink.width, 0.01);
  assert.equal(lockedShrink.height, 40);
  const lockedGrowth = resizeNode(
    narrow,
    "se",
    { x: narrow.x + 0.02, y: narrow.y + 80 },
    true,
  );
  assert.ok(Math.abs(lockedGrowth.width - 0.02) < 1e-9);
  assert.ok(Math.abs(lockedGrowth.height - 80) < 1e-9);

  const rotated = {
    ...narrow,
    transform: compose(rotation(Math.PI / 3), scaling(2, 3)),
  };
  const rotatedAnchor = getRectCorners(rotated).nw;
  const clamped = resizeNode(rotated, "se", rotatedAnchor, false, 80);
  assert.equal(clamped.width, 0.01);
  assert.ok(Math.abs(clamped.height - 80 / 3) < 1e-9);
  assert.deepEqual(getRectCorners(clamped).nw, rotatedAnchor);
});
