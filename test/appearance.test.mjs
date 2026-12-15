import test from "node:test";
import { validatePatch } from "../src/board/operation-schema.ts";
import assert from "node:assert/strict";
import {
  getPaint,
  getPaintColor,
  getPaintOpacity,
  isPaintEnabled,
  isValidAppearanceChange,
  setAppearance,
} from "../src/editor/appearance.ts";
import { resizeNodeGeometry } from "../src/editor/geometry.ts";
import { duplicateRectNode } from "../src/editor/creation.ts";

const colors = [
  { r: 1, g: 0.4, b: 0.2, a: 0.8 },
  { r: 0.1, g: 0.6, b: 1, a: 0.2 },
];
const gradient = {
  type: "linear-gradient",
  start: { x: 20, y: 30 },
  end: { x: 170, y: 50 },
  colors,
};
const node = {
  type: "rect",
  id: "appearance",
  x: 10,
  y: 20,
  width: 200,
  height: 100,
  cornerRadius: 12,
  transform: { a: 0, b: 1, c: -1, d: 0, tx: 400, ty: 10 },
  fill: gradient,
  stroke: { width: 4, paint: { type: "solid", color: colors[1] } },
};

test("frames start transparent and can paint each surface while preserving descendants and clipping", () => {
  const frame = freeze({
    type: "frame",
    id: "frame",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    clipContent: true,
    cornerRadius: 12,
    children: [structuredClone(node)],
  });
  for (const target of ["fill", "stroke", "shadow"]) {
    assert.equal(getPaint(frame, target), undefined);
    assert.equal(isPaintEnabled(frame, target), false);
    assert.equal(
      setAppearance(frame, {
        kind: "color",
        target,
        stop: 0,
        color: colors[0],
      }),
      frame,
    );
    const enabled = setAppearance(frame, {
      kind: "enabled",
      target,
      enabled: true,
    });
    const painted = setAppearance(enabled, {
      kind: "color",
      target,
      stop: 0,
      color: colors[0],
    });
    assert.equal(isPaintEnabled(painted, target), true);
    assert.deepEqual(getPaintColor(painted, target), colors[0]);
    assert.equal(painted.children, frame.children);
    assert.equal(painted.clipContent, true);
    assert.equal(painted.cornerRadius, 12);
    const hidden = setAppearance(painted, {
      kind: "enabled",
      target,
      enabled: false,
    });
    assert.equal(isPaintEnabled(hidden, target), false);
    assert.deepEqual(getPaintColor(hidden, target), colors[0]);
  }
  assert.equal(setAppearance(frame, { kind: "strokeWidth", width: 5 }), frame);
});

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("fill and stroke toggles retain paints and widths and create sensible missing defaults", () => {
  const original = freeze(structuredClone(node));
  for (const target of ["fill", "stroke"]) {
    assert.equal(isPaintEnabled(original, target), true);
    assert.equal(
      setAppearance(original, { kind: "enabled", target, enabled: true }),
      original,
    );
    const hidden = setAppearance(original, {
      kind: "enabled",
      target,
      enabled: false,
    });
    assert.equal(isPaintEnabled(hidden, target), false);
    assert.equal(getPaint(hidden, target), getPaint(original, target));
    const restored = setAppearance(hidden, {
      kind: "enabled",
      target,
      enabled: true,
    });
    assert.equal(isPaintEnabled(restored, target), true);
    assert.equal(getPaint(restored, target), getPaint(original, target));
    assert.equal(restored.stroke.width, 4);
  }
  const empty = freeze({
    type: "rect",
    id: "empty",
    x: 1,
    y: 2,
    width: 3,
    height: 4,
  });
  assert.equal(
    setAppearance(empty, { kind: "enabled", target: "fill", enabled: false }),
    empty,
  );
  const filled = setAppearance(empty, {
    kind: "enabled",
    target: "fill",
    enabled: true,
  });
  assert.deepEqual(filled.fill, {
    type: "solid",
    color: { r: 22 / 255, g: 135 / 255, b: 1, a: 1 },
  });
  const stroked = setAppearance(empty, {
    kind: "enabled",
    target: "stroke",
    enabled: true,
  });
  assert.deepEqual(stroked.stroke, {
    width: 2,
    paint: { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } },
  });
  assert.equal(empty.fill, undefined);
});

test("color editing preserves gradient geometry and the other stop without mutating inputs", () => {
  const original = freeze(structuredClone(node));
  const color = freeze({ r: 0.7, g: 0.1, b: 0.5, a: 0.6 });
  const changed = setAppearance(original, {
    kind: "color",
    target: "fill",
    stop: 1,
    color,
  });
  assert.deepEqual(changed.fill.colors[1], color);
  assert.notEqual(
    changed.fill.colors[1],
    color,
    "the document owns the newly supplied color",
  );
  assert.equal(changed.fill.colors[0], original.fill.colors[0]);
  assert.equal(changed.fill.start, original.fill.start);
  assert.equal(changed.fill.end, original.fill.end);
  assert.equal(changed.stroke, original.stroke);
  assert.equal(changed.transform, original.transform);
  assert.equal(changed.cornerRadius, original.cornerRadius);
  assert.deepEqual(
    [changed.x, changed.y, changed.width, changed.height],
    [10, 20, 200, 100],
  );
  const stroke = setAppearance(original, {
    kind: "color",
    target: "stroke",
    stop: 0,
    color,
  });
  assert.deepEqual(stroke.stroke.paint.color, color);
  assert.equal(stroke.stroke.width, 4);
  assert.equal(stroke.fill, original.fill);
  assert.equal(
    setAppearance(original, {
      kind: "color",
      target: "fill",
      stop: 0,
      color: colors[0],
    }),
    original,
  );
  assert.equal(
    setAppearance(original, {
      kind: "color",
      target: "stroke",
      stop: 1,
      color,
    }),
    original,
  );
});

test("paint opacity scales gradient stop alphas while preserving their ratio and RGB", () => {
  const original = freeze(structuredClone(node));
  assert.equal(getPaintOpacity(original, "fill"), 80);
  assert.equal(getPaintOpacity(original, "stroke"), 20);
  const changed = setAppearance(original, {
    kind: "opacity",
    target: "fill",
    opacity: 40,
  });
  assert.deepEqual(changed.fill.colors, [
    { ...colors[0], a: 0.4 },
    { ...colors[1], a: 0.1 },
  ]);
  assert.equal(changed.fill.start, original.fill.start);
  assert.equal(changed.fill.end, original.fill.end);
  assert.equal(
    setAppearance(original, { kind: "opacity", target: "fill", opacity: 80 }),
    original,
  );
  const solid = setAppearance(original, {
    kind: "opacity",
    target: "stroke",
    opacity: 0,
  });
  assert.deepEqual(solid.stroke.paint.color, { ...colors[1], a: 0 });
  const transparent = setAppearance(original, {
    kind: "opacity",
    target: "fill",
    opacity: 0,
  });
  const visible = setAppearance(transparent, {
    kind: "opacity",
    target: "fill",
    opacity: 60,
  });
  assert.deepEqual(
    visible.fill.colors.map((color) => color.a),
    [0.6, 0.6],
  );
  assert.equal(visible.fill.type, "linear-gradient");
});

test("image fills retain their asset on resize and when switching to a color paint", () => {
  const image = { type: "image", assetId: "artwork", opacity: 0.25 };
  const original = { ...node, fill: image };
  assert.equal(resizeNodeGeometry(original, 100, 400).fill, image);
  assert.equal(
    setAppearance(original, {
      kind: "color",
      target: "fill",
      stop: 0,
      color: colors[0],
    }),
    original,
  );
  const changed = setAppearance(original, {
    kind: "paintMode",
    target: "fill",
    mode: "linear-gradient",
  });
  assert.equal(changed.fillAlternate, image);
  assert.equal(changed.fill.type, "linear-gradient");
  assert.equal(getPaintOpacity(changed, "fill"), 25);
  const restored = setAppearance(
    { ...original, fillAlternate: gradient },
    { kind: "paintMode", target: "fill", mode: "linear-gradient" },
  );
  assert.equal(restored.fill, gradient);
});

test("image framing belongs to the rectangle and honors centered cover defaults", () => {
  const original = freeze({
    ...node,
    fill: { type: "image", assetId: "art", opacity: 0.4 },
  });
  const fit = { kind: "imageFit", target: "fill", fit: "contain" };
  const align = {
    kind: "imagePosition",
    target: "fill",
    position: { x: 0.25, y: 1 },
  };
  const center = { ...align, position: { x: 0.5, y: 0.5 } };
  const cover = { ...fit, fit: "cover" };
  assert.equal(setAppearance(original, center), original);
  assert.equal(setAppearance(original, cover), original);
  const placed = setAppearance(setAppearance(original, fit), align);
  assert.deepEqual(placed.fill, {
    ...original.fill,
    fit: "contain",
    position: align.position,
  });
  assert.notEqual(placed.fill.position, align.position);
  assert.equal(setAppearance(placed, align), placed);
  assert.deepEqual(
    setAppearance(setAppearance(placed, cover), center).fill,
    original.fill,
  );
  assert.equal(resizeNodeGeometry(placed, 80, 240).fill, placed.fill);
  assert.deepEqual(
    setAppearance(placed, {
      kind: "imageSource",
      target: "fill",
      assetId: "new",
    }).fill,
    { ...placed.fill, assetId: "new" },
  );
  assert.equal(setAppearance(node, align), node);
  const disabled = { ...placed, fillEnabled: false };
  assert.equal(setAppearance(disabled, cover), disabled);
  for (const invalid of [
    { ...fit, fit: "stretch" },
    { ...fit, target: "stroke" },
    { ...align, position: { x: NaN, y: 0 } },
    { ...align, position: { x: 0.5, y: 1.1 } },
  ]) {
    assert.equal(isValidAppearanceChange(invalid), false);
    assert.equal(setAppearance(original, invalid), original);
  }
});

test("choosing or replacing an image preserves fill opacity, the previous paint and geometry", () => {
  const change = {
    kind: "imageSource",
    target: "fill",
    assetId: "first-image",
  };
  const first = setAppearance(node, change);
  assert.deepEqual(first.fill, {
    type: "image",
    assetId: "first-image",
    opacity: 0.8,
  });
  assert.equal(first.fillAlternate, node.fill);
  assert.equal(first.stroke, node.stroke);
  assert.equal(first.transform, node.transform);
  assert.equal(first.cornerRadius, node.cornerRadius);
  const replaced = setAppearance(first, { ...change, assetId: "second-image" });
  assert.deepEqual(replaced.fill, { ...first.fill, assetId: "second-image" });
  assert.equal(replaced.fillAlternate, node.fill);
  assert.equal(
    setAppearance(replaced, {
      kind: "paintMode",
      target: "fill",
      mode: "linear-gradient",
    }).fill,
    node.fill,
  );
  assert.equal(setAppearance(first, change), first);
  assert.equal(setAppearance(node, { ...change, assetId: "" }), node);
  assert.equal(isValidAppearanceChange({ ...change, target: "stroke" }), false);
  const disabled = { ...node, fillEnabled: false };
  assert.equal(setAppearance(disabled, change), disabled);
  const text = {
    ...node,
    type: "text",
    fill: { type: "solid", color: colors[0] },
  };
  assert.equal(setAppearance(text, change), text);
});

test("stroke width edits leave paint and geometry intact, including a zero-width stroke", () => {
  const original = freeze(structuredClone(node));
  for (const width of [0, 0.1, 24, 1_000_000]) {
    const changed = setAppearance(original, { kind: "strokeWidth", width });
    assert.equal(changed.stroke.width, width);
    assert.equal(changed.stroke.paint, original.stroke.paint);
    assert.equal(changed.fill, original.fill);
    assert.equal(changed.width, original.width);
    assert.equal(changed.cornerRadius, 12);
    assert.equal(isPaintEnabled(changed, "stroke"), true);
  }
  assert.equal(
    setAppearance(original, { kind: "strokeWidth", width: 4 }),
    original,
  );
});

test("drop shadows retain their color and geometry across toggles and duplicates", () => {
  const original = freeze(structuredClone(node));
  assert.equal(isPaintEnabled(original, "shadow"), false);
  const enabled = setAppearance(original, {
    kind: "enabled",
    target: "shadow",
    enabled: true,
  });
  assert.deepEqual(enabled.dropShadow, {
    enabled: true,
    offsetX: 0,
    offsetY: 4,
    blur: 12,
    color: { r: 0, g: 0, b: 0, a: 0.32 },
  });
  const color = { r: 0.6, g: 0.1, b: 0.3, a: 0.5 };
  let edited = setAppearance(enabled, {
    kind: "color",
    target: "shadow",
    stop: 0,
    color,
  });
  for (const [property, value] of [
    ["offsetX", -18.5],
    ["offsetY", 9],
    ["blur", 0],
  ]) {
    edited = setAppearance(edited, {
      kind: "shadowDimension",
      property,
      value,
    });
  }
  edited = setAppearance(edited, {
    kind: "opacity",
    target: "shadow",
    opacity: 25,
  });
  assert.deepEqual(edited.dropShadow, {
    enabled: true,
    offsetX: -18.5,
    offsetY: 9,
    blur: 0,
    color: { ...color, a: 0.25 },
  });
  assert.equal(getPaintOpacity(edited, "shadow"), 25);
  assert.equal(edited.fill, original.fill);
  assert.equal(edited.stroke, original.stroke);
  const off = setAppearance(edited, {
    kind: "enabled",
    target: "shadow",
    enabled: false,
  });
  assert.equal(isPaintEnabled(off, "shadow"), false);
  assert.equal(
    setAppearance(off, {
      kind: "shadowDimension",
      property: "blur",
      value: 99,
    }),
    off,
  );
  const copy = duplicateRectNode(off, "copy");
  assert.notEqual(copy.dropShadow.color, off.dropShadow.color);
  assert.deepEqual(
    setAppearance(copy, { kind: "enabled", target: "shadow", enabled: true })
      .dropShadow,
    edited.dropShadow,
  );
});

test("invalid appearance drafts and edits of disabled paints cannot alter the document", () => {
  const original = freeze(structuredClone(node));
  const invalid = [
    { kind: "shadowDimension", property: "blur", value: -1 },
    { kind: "shadowDimension", property: "offsetY", value: NaN },
    { kind: "shadowDimension", property: "offsetX", value: -1_000_001 },
    { kind: "shadowDimension", property: "width", value: 4 },
    { kind: "color", target: "shadow", stop: 1, color: colors[0] },
    { kind: "paintMode", target: "shadow", mode: "linear-gradient" },
    { kind: "opacity", target: "fill", opacity: -1 },
    { kind: "opacity", target: "fill", opacity: 101 },
    { kind: "opacity", target: "stroke", opacity: NaN },
    { kind: "strokeWidth", width: -1 },
    { kind: "strokeWidth", width: Infinity },
    { kind: "strokeWidth", width: 1_000_001 },
    { kind: "color", target: "fill", stop: -1, color: colors[0] },
    { kind: "color", target: "fill", stop: 0, color: { ...colors[0], a: 2 } },
    { kind: "color", target: "fill", stop: 0, color: { ...colors[0], r: NaN } },
    { kind: "enabled", target: "fill", enabled: "yes" },
    { kind: "enabled", target: "other", enabled: true },
    { kind: "paintMode", target: "fill", mode: "radial" },
    { kind: "paintMode", target: "other", mode: "solid" },
  ];
  for (const change of invalid) {
    assert.equal(isValidAppearanceChange(change), false);
    assert.equal(setAppearance(original, change), original);
  }
  const hidden = freeze({
    ...original,
    fillEnabled: false,
    strokeEnabled: false,
  });
  for (const change of [
    { kind: "color", target: "fill", stop: 0, color: colors[1] },
    { kind: "opacity", target: "fill", opacity: 20 },
    { kind: "opacity", target: "stroke", opacity: 60 },
    { kind: "strokeWidth", width: 20 },
    { kind: "paintMode", target: "fill", mode: "solid" },
    { kind: "paintMode", target: "stroke", mode: "linear-gradient" },
  ])
    assert.equal(setAppearance(hidden, change), hidden);
  assert.equal(getPaintColor(hidden, "fill", 1), hidden.fill.colors[1]);
  assert.equal(getPaintOpacity(hidden, "fill"), 80);
});

test("paint mode switches retain independent solid and linear settings for fill and stroke", () => {
  const original = freeze(structuredClone(node));
  assert.equal(
    setAppearance(original, {
      kind: "paintMode",
      target: "fill",
      mode: "linear-gradient",
    }),
    original,
  );
  const solid = setAppearance(original, {
    kind: "paintMode",
    target: "fill",
    mode: "solid",
  });
  assert.deepEqual(solid.fill, { type: "solid", color: colors[0] });
  assert.equal(solid.fillAlternate, original.fill);
  const newColor = { r: 0.6, g: 0.7, b: 0.2, a: 0.5 };
  const edited = setAppearance(solid, {
    kind: "color",
    target: "fill",
    stop: 0,
    color: newColor,
  });
  const restored = setAppearance(edited, {
    kind: "paintMode",
    target: "fill",
    mode: "linear-gradient",
  });
  assert.equal(restored.fill, original.fill);
  assert.deepEqual(restored.fillAlternate, { type: "solid", color: newColor });
  const endColor = { r: 0.2, g: 0.1, b: 0.8, a: 0.9 };
  const editedGradient = setAppearance(restored, {
    kind: "color",
    target: "fill",
    stop: 1,
    color: endColor,
  });
  const restoredSolid = setAppearance(editedGradient, {
    kind: "paintMode",
    target: "fill",
    mode: "solid",
  });
  assert.deepEqual(restoredSolid.fill, { type: "solid", color: newColor });
  assert.deepEqual(restoredSolid.fillAlternate.colors, [colors[0], endColor]);
  const strokeGradient = setAppearance(restoredSolid, {
    kind: "paintMode",
    target: "stroke",
    mode: "linear-gradient",
  });
  assert.deepEqual(strokeGradient.stroke.paint, {
    type: "linear-gradient",
    start: { x: 0, y: 50 },
    end: { x: 200, y: 50 },
    colors: [colors[1], { ...colors[1], a: 0 }],
  });
  assert.equal(strokeGradient.stroke.width, 4);
  assert.equal(strokeGradient.strokeAlternate, original.stroke.paint);
  assert.equal(strokeGradient.fill, restoredSolid.fill);
  assert.equal(strokeGradient.fillAlternate, restoredSolid.fillAlternate);
  assert.deepEqual(
    setAppearance(strokeGradient, {
      kind: "paintMode",
      target: "stroke",
      mode: "solid",
    }).stroke,
    original.stroke,
  );
  assert.equal(original.fillAlternate, undefined);
  assert.equal(original.strokeAlternate, undefined);
});

test("retained gradients follow geometry resizing and duplication owns both paint modes", () => {
  const original = freeze({
    ...structuredClone(node),
    stroke: { width: 4, paint: structuredClone(gradient) },
  });
  const fillSolid = setAppearance(original, {
    kind: "paintMode",
    target: "fill",
    mode: "solid",
  });
  const bothSolid = freeze(
    setAppearance(fillSolid, {
      kind: "paintMode",
      target: "stroke",
      mode: "solid",
    }),
  );
  const resized = resizeNodeGeometry(bothSolid, 400, 50);
  for (const target of ["fill", "stroke"]) {
    const restored = setAppearance(resized, {
      kind: "paintMode",
      target,
      mode: "linear-gradient",
    });
    const paint = getPaint(restored, target);
    assert.deepEqual(paint.start, { x: 40, y: 15 });
    assert.deepEqual(paint.end, { x: 340, y: 25 });
    assert.deepEqual(paint.colors, colors);
  }
  assert.deepEqual(bothSolid.fillAlternate, gradient);
  assert.deepEqual(bothSolid.strokeAlternate, gradient);
  const duplicate = duplicateRectNode(resized, "copy");
  assert.deepEqual(duplicate.fillAlternate, resized.fillAlternate);
  assert.deepEqual(duplicate.strokeAlternate, resized.strokeAlternate);
  assert.notEqual(duplicate.fillAlternate, resized.fillAlternate);
  assert.notEqual(
    duplicate.strokeAlternate.colors[0],
    resized.strokeAlternate.colors[0],
  );
});

test("glass edits preserve optical settings, geometry and the previous paint for fill and stroke", () => {
  for (const target of ["fill", "stroke"]) {
    const original = freeze(structuredClone(node));
    const glass = setAppearance(original, {
      kind: "paintMode",
      target,
      mode: "liquid-glass",
    });
    assert.equal(getPaint(glass, target).type, "liquid-glass");
    assert.deepEqual(
      getPaintColor(glass, target),
      getPaintColor(original, target),
    );
    const restored = setAppearance(glass, {
      kind: "paintMode",
      target,
      mode: getPaint(original, target).type,
    });
    assert.equal(getPaint(restored, target), getPaint(original, target));
    assert.equal(
      getPaint(
        setAppearance(restored, {
          kind: "paintMode",
          target,
          mode: "liquid-glass",
        }),
        target,
      ),
      getPaint(glass, target),
    );
  }
  const paint = {
    type: "liquid-glass",
    color: colors[0],
    lens: { bend: 1.8, frost: 3 },
  };
  const original = freeze({ ...structuredClone(node), fill: paint });
  const tint = { r: 0.9, g: 0.7, b: 0.5, a: 0.4 };
  const edited = setAppearance(original, {
    kind: "color",
    target: "fill",
    stop: 0,
    color: tint,
  });
  assert.deepEqual(edited.fill, { ...paint, color: tint });
  assert.equal(
    setAppearance(original, {
      kind: "color",
      target: "fill",
      stop: 1,
      color: tint,
    }),
    original,
  );
  assert.equal(getPaintOpacity(edited, "fill"), 40);
  const transparent = setAppearance(edited, {
    kind: "opacity",
    target: "fill",
    opacity: 0,
  });
  assert.deepEqual(transparent.fill, { ...paint, color: { ...tint, a: 0 } });
  const resized = resizeNodeGeometry(transparent, 400, 200);
  assert.equal(
    resized.fill,
    transparent.fill,
    "lens distances stay in local CSS pixels during a resize",
  );
  assert.notEqual(
    duplicateRectNode(resized, "glass-copy").fill.color,
    resized.fill.color,
  );
  const disabled = setAppearance(original, {
    kind: "enabled",
    target: "fill",
    enabled: false,
  });
  assert.equal(
    setAppearance(disabled, {
      kind: "color",
      target: "fill",
      stop: 0,
      color: tint,
    }),
    disabled,
  );

  const legacy = freeze({
    ...structuredClone(node),
    fill: {
      type: "liquid-glass",
      color: colors[0],
      bevelWidth: 0.25,
      refraction: 18.75,
      magnification: 1.1,
      dispersion: 0.1,
      blur: 3,
      specular: 0.8,
    },
  });
  const migrated = setAppearance(legacy, {
    kind: "glassSetting",
    target: "fill",
    property: "frost",
    value: 4,
  });
  assert.deepEqual(migrated.fill, {
    type: "liquid-glass",
    color: colors[0],
    lens: {
      depth: 0.5,
      bend: 1.5,
      dispersion: 0.5,
      zoom: 1.1,
      frost: 4,
      rim: 0.4,
    },
  });
});

test("glass mode is unavailable to text, icons and drop shadows", () => {
  for (const type of ["text", "icon"]) {
    const original = {
      ...node,
      type,
      fill: { type: "solid", color: colors[0] },
    };
    assert.equal(
      setAppearance(original, {
        kind: "paintMode",
        target: "fill",
        mode: "liquid-glass",
      }),
      original,
    );
  }
  assert.equal(
    isValidAppearanceChange({
      kind: "paintMode",
      target: "shadow",
      mode: "liquid-glass",
    }),
    false,
  );
});

test("stop lists validate on boards and in previews, scale opacity and survive mode changes", () => {
  const stops = [
    { offset: 0, color: colors[0] },
    { offset: 0.4, color: { ...colors[0], a: 1 } },
    { offset: 1, color: colors[1] },
  ];
  const change = { kind: "gradientStops", target: "fill", stops };
  const edited = setAppearance(node, change);
  assert.equal(edited.fill.colors, undefined);
  assert.equal(getPaintOpacity(edited, "fill"), 100);
  assert.equal(getPaintColor(edited, "fill", 2), colors[1]);
  const half = setAppearance(edited, {
    kind: "opacity",
    target: "fill",
    opacity: 50,
  });
  assert.deepEqual(
    half.fill.stops.map((s) => s.color.a),
    [0.4, 0.5, 0.1],
  );
  const solid = setAppearance(half, {
    kind: "paintMode",
    target: "fill",
    mode: "solid",
  });
  assert.deepEqual(
    setAppearance(solid, {
      kind: "paintMode",
      target: "fill",
      mode: "linear-gradient",
    }).fill,
    half.fill,
  );
  validatePatch(node, { fill: edited.fill });
  validatePatch(node, { fill: gradient });
  assert.throws(() =>
    validatePatch(node, { fill: { ...edited.fill, colors } }),
  );
  for (const invalid of [
    [],
    [stops[0]],
    stops.toReversed(),
    [stops[0], { ...stops[1], offset: 1.1 }],
    [stops[0], { ...stops[1], offset: NaN }],
  ]) {
    assert.equal(setAppearance(node, { ...change, stops: invalid }), node);
    assert.throws(() =>
      validatePatch(node, { fill: { ...edited.fill, stops: invalid } }),
    );
  }
  assert.equal(
    setAppearance(node, {
      kind: "color",
      target: "fill",
      stop: 2,
      color: colors[0],
    }),
    node,
  );
  assert.equal(
    setAppearance(node, {
      kind: "gradientAxis",
      target: "fill",
      start: { x: NaN, y: 10 },
      end: gradient.end,
    }),
    node,
  );
});

test("centered paints preserve their ramp across modes, resizing and board serialization", () => {
  const stops = [
    { offset: 0, color: colors[0] },
    { offset: 0.4, color: colors[1] },
    { offset: 1, color: colors[0] },
  ];
  const change = (layer, mode) =>
    setAppearance(layer, { kind: "paintMode", target: "fill", mode });
  const linear = setAppearance(node, {
    kind: "gradientStops",
    target: "fill",
    stops,
  });
  const radial = change(linear, "radial-gradient");
  assert.deepEqual(radial.fill.start, { x: 95, y: 40 });
  assert.deepEqual(radial.fill.end, gradient.end);
  const angular = change(radial, "angular-gradient");
  const diamond = change(angular, "diamond-gradient");
  for (const layer of [radial, angular, diamond]) {
    assert.deepEqual(layer.fill.stops, stops);
    assert.deepEqual(layer.fill.secondary, radial.fill.secondary);
    validatePatch(node, {
      fill: layer.fill,
      stroke: { width: 3, paint: layer.fill },
    });
    assert.throws(() =>
      validatePatch(node, { fill: { ...layer.fill, secondary: { x: 2 } } }),
    );
    assert.throws(() =>
      validatePatch(node, {
        fill: {
          type: layer.fill.type,
          start: gradient.start,
          end: gradient.end,
          colors,
        },
      }),
    );
    assert.deepEqual(
      change(change(layer, "solid"), layer.fill.type).fill,
      layer.fill,
    );
  }
  const edited = setAppearance(diamond, {
    kind: "color",
    target: "fill",
    stop: 1,
    color: colors[0],
  });
  const back = change(edited, "angular-gradient");
  assert.deepEqual(back.fill.stops[1].color, colors[0]);
  assert.deepEqual(change(back, "linear-gradient").fill.start, gradient.start);
  const resized = resizeNodeGeometry(diamond, 400, 50);
  for (const paint of [resized.fill, resized.fillAlternate]) {
    for (const key of ["start", "end", "secondary"]) {
      assert.deepEqual(paint[key], {
        x: diamond.fill[key].x * 2,
        y: diamond.fill[key].y / 2,
      });
    }
    assert.deepEqual(paint.stops, stops);
  }
});

test("interpolation validates and persists through legacy, explicit and centered gradient edits", () => {
  const change = {
    kind: "gradientInterpolation",
    target: "fill",
    interpolation: "oklab",
  };
  const edited = setAppearance(node, change);
  assert.deepEqual(edited.fill, { ...gradient, interpolation: "oklab" });
  const stops = colors.map((color, offset) => ({ color, offset }));
  const explicit = setAppearance(edited, {
    kind: "gradientStops",
    target: "fill",
    stops,
  });
  const centered = setAppearance(explicit, {
    kind: "paintMode",
    target: "fill",
    mode: "diamond-gradient",
  });
  for (const { fill } of [edited, explicit, centered]) {
    assert.equal(fill.interpolation, "oklab");
    validatePatch(node, { fill });
    assert.throws(() =>
      validatePatch(node, { fill: { ...fill, interpolation: "unknown" } }),
    );
  }
  assert.deepEqual(
    setAppearance(edited, { ...change, interpolation: "srgb" }).fill,
    gradient,
  );
  assert.equal(
    isValidAppearanceChange({ ...change, interpolation: "unknown" }),
    false,
  );
});
