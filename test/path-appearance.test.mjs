import assert from "node:assert/strict";
import test from "node:test";
import { applyPathAppearance } from "../src/core/path-appearance.ts";
import {
  isValidVectorGraphic,
  vectorGraphicEditKey,
  vectorGraphicKey,
} from "../src/core/path.ts";
import { line, move, strokeIcon } from "../src/icons/path-helpers.ts";

const drawing = () => {
  const graphic = strokeIcon(
    [move(0, 0), line(8, 8)],
    [move(4, 0), line(4, 8)],
  );
  return {
    ...graphic,
    shapes: [
      {
        ...graphic.shapes[0],
        fill: "evenodd",
        stroke: { width: 3.5, cap: "square", join: "miter", miterLimit: 5 },
      },
      graphic.shapes[1],
    ],
  };
};
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("fill toggles preserve fill rules, strokes, geometry and unaffected shapes", () => {
  const original = freeze(drawing());
  const off = applyPathAppearance(original, [0], {
    type: "fill",
    enabled: false,
  });
  assert.equal(off.shapes[0].fill, undefined);
  assert.equal(off.shapes[0].disabledFill, "evenodd");
  assert.equal(off.shapes[0].path, original.shapes[0].path);
  assert.equal(off.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(off.shapes[1], original.shapes[1]);
  const on = applyPathAppearance(off, [0], { type: "fill", enabled: true });
  assert.deepEqual(on, original);
  assert.equal(on.shapes[0].disabledFill, undefined);
  assert.equal(
    applyPathAppearance(on, [0], { type: "fill", enabled: true }),
    on,
  );
});

test("stroke toggles retain width, caps, joins and miter limits through repeated selection changes", () => {
  const original = freeze(drawing());
  const off = applyPathAppearance(original, [0], {
    type: "stroke",
    enabled: false,
  });
  assert.equal(off.shapes[0].stroke, undefined);
  assert.equal(off.shapes[0].disabledStroke, original.shapes[0].stroke);
  assert.equal(
    applyPathAppearance(off, [0], { type: "stroke", enabled: false }),
    off,
  );
  const on = applyPathAppearance(off, [0], { type: "stroke", enabled: true });
  assert.deepEqual(on, original);
  assert.equal(on.shapes[0].disabledStroke, undefined);
  const unpainted = {
    ...original,
    shapes: [{ path: original.shapes[0].path }],
  };
  const defaults = applyPathAppearance(unpainted, [0], {
    type: "stroke",
    enabled: true,
  });
  assert.deepEqual(defaults.shapes[0].stroke, {
    width: 2,
    cap: "round",
    join: "round",
  });
  const filled = applyPathAppearance(unpainted, [0], {
    type: "fill",
    enabled: true,
  });
  assert.equal(filled.shapes[0].fill, "nonzero");
});

test("width edits apply one decimal value to selected shapes while preserving stroke style and disabled state", () => {
  const original = freeze(drawing());
  const off = applyPathAppearance(original, [1], {
    type: "stroke",
    enabled: false,
  });
  const edited = applyPathAppearance(off, [0, 1, 1, 500], {
    type: "stroke-width",
    value: 0.75,
  });
  assert.deepEqual(edited.shapes[0].stroke, {
    width: 0.75,
    cap: "square",
    join: "miter",
    miterLimit: 5,
  });
  assert.equal(edited.shapes[1].stroke, undefined);
  assert.deepEqual(edited.shapes[1].disabledStroke, {
    width: 0.75,
    cap: "round",
    join: "round",
  });
  assert.equal(edited.shapes[0].path, original.shapes[0].path);
  assert.equal(edited.viewBox, original.viewBox);
  assert.equal(edited.shapes[0].fill, "evenodd");
  assert.equal(
    applyPathAppearance(edited, [0, 1], { type: "stroke-width", value: 0.75 }),
    edited,
  );
  assert.equal(isValidVectorGraphic(edited), true);
});

test("disabled appearance is validated and part of history without affecting coverage", () => {
  const original = freeze(drawing());
  const off = applyPathAppearance(original, [0], {
    type: "stroke",
    enabled: false,
  });
  const edited = applyPathAppearance(off, [0], {
    type: "stroke-width",
    value: 8,
  });
  assert.equal(vectorGraphicKey(edited), vectorGraphicKey(off));
  assert.notEqual(vectorGraphicEditKey(edited), vectorGraphicEditKey(off));
  assert.equal(
    isValidVectorGraphic({
      ...off,
      shapes: [{ ...off.shapes[0], disabledStroke: { width: NaN } }],
    }),
    false,
  );
  assert.equal(
    isValidVectorGraphic({
      ...off,
      shapes: [{ ...off.shapes[0], disabledFill: "invalid" }],
    }),
    false,
  );
});

test("invalid widths, selections and graphics are immutable no-ops", () => {
  const original = freeze(drawing());
  for (const value of [0, 0.099, -1, 1001, NaN, Infinity]) {
    assert.equal(
      applyPathAppearance(original, [0], { type: "stroke-width", value }),
      original,
    );
  }
  assert.equal(
    applyPathAppearance(original, [], { type: "fill", enabled: false }),
    original,
  );
  assert.equal(
    applyPathAppearance(original, [-1, 0.5, 50, NaN], {
      type: "fill",
      enabled: false,
    }),
    original,
  );
  const invalid = { ...original, shapes: [{ path: [line(1, 1)] }] };
  assert.equal(
    applyPathAppearance(invalid, [0], { type: "fill", enabled: true }),
    invalid,
  );
  assert.deepEqual(original, drawing());
});
