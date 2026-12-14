import assert from "node:assert/strict";
import test from "node:test";
import { transformBounds, translation } from "../src/core/geometry.ts";

const { renderCheckbox } = await import("../src/ui/checkbox.ts");
const { iconCatalog } = await import("../src/icons/index.ts");
const { documentLayers } = await import("../src/renderer.ts");

const textWidth = (text) => text.length * 6;
globalThis.OffscreenCanvas = class {
  getContext() {
    return { measureText: (text) => ({ width: textWidth(text) }) };
  }
};

const bounds = { x: 15, y: 11, width: 160, height: 32 };
const props = { id: "clip", bounds };
const indicator = (layer) =>
  layer.rectangles.find((rect) => rect.id === props.id);

test("artboard checkboxes align with the top-left of their frame’s content area", () => {
  const parent = {
    id: "form",
    type: "frame",
    x: 0,
    y: 0,
    width: 128,
    height: 48,
    transform: translation(100, 50),
    layout: { direction: "column", paddingX: 12, paddingY: 6 },
    children: [
      {
        id: "remember",
        type: "component",
        component: "checkbox",
        version: 1,
        x: 0,
        y: 0,
        width: 100,
        height: 32,
        props: { label: "Remember me", initialChecked: true },
      },
    ],
  };
  const layers = documentLayers(
    {
      background: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
      children: [parent],
    },
    { x: 0, y: 0, zoom: 1 },
    300,
    200,
  );
  const box = layers
    .flatMap(({ rectangles }) => rectangles)
    .find(({ id }) => id === "remember");
  assert.deepEqual(transformBounds(box.transform, box), {
    x: 112,
    y: 56,
    width: 20,
    height: 20,
  });
  const label = layers
    .flatMap(({ labels }) => labels)
    .find(({ text }) => text === "Remember me");
  assert.equal(label.y, box.y + box.height / 2);
});

test("checkbox labels default to the right and can sit to the left of the indicator", () => {
  for (const labelPosition of [undefined, "right", "left"]) {
    const layer = renderCheckbox(
      { ...props, label: "Clip content", labelPosition },
      { checked: false },
    );
    const box = indicator(layer);
    const [label] = layer.labels;
    assert.equal(box.width, 20);
    assert.equal(box.height, 20);
    assert.equal(box.y + box.height / 2, bounds.y + bounds.height / 2);
    assert.equal(label.text, "Clip content");
    assert.equal(label.y, box.y + box.height / 2);
    assert.ok(
      label.x >= bounds.x &&
        label.x + textWidth(label.text) <= bounds.x + bounds.width,
    );
    if (labelPosition === "left")
      assert.ok(label.x + textWidth(label.text) < box.x);
    else assert.ok(box.x + box.width < label.x);
  }
});

test("an unlabeled checkbox centers its square independently of label position", () => {
  for (const labelPosition of [undefined, "left", "right"]) {
    const layer = renderCheckbox(
      { ...props, labelPosition },
      { checked: true },
    );
    const box = indicator(layer);
    assert.deepEqual(layer.labels, []);
    assert.equal(box.width, 20);
    assert.equal(box.height, 20);
    assert.equal(box.x + box.width / 2, bounds.x + bounds.width / 2);
    assert.equal(box.y + box.height / 2, bounds.y + bounds.height / 2);
  }
});

test("checked and mixed states draw distinct marks inside the square, including when disabled", () => {
  const labeled = { ...props, label: "Stroke" };
  for (const [checked, mark] of [
    [false, undefined],
    [true, "check"],
    ["mixed", "minus"],
  ]) {
    const enabled = renderCheckbox(labeled, { checked, focused: true });
    const disabled = renderCheckbox(labeled, {
      checked,
      disabled: true,
      hovered: true,
      pressed: true,
      focused: true,
    });
    assert.ok(enabled.rectangles.some((rect) => rect.id === "clip-focus"));
    assert.deepEqual(
      disabled,
      renderCheckbox(labeled, { checked, disabled: true }),
    );
    assert.ok(disabled.labels[0].color.a < enabled.labels[0].color.a);
    for (const layer of [enabled, disabled]) {
      const box = indicator(layer);
      assert.ok(box.fill.color.a > 0 || box.stroke?.paint.color.a > 0);
      assert.equal(layer.icons.length, mark ? 1 : 0);
      if (mark) {
        const [glyph] = layer.icons;
        assert.equal(glyph.source, iconCatalog[mark]);
        assert.ok(glyph.width > 0 && glyph.height > 0);
        assert.ok(
          glyph.x >= box.x && glyph.x + glyph.width <= box.x + box.width,
        );
        assert.ok(
          glyph.y >= box.y && glyph.y + glyph.height <= box.y + box.height,
        );
      }
    }
  }
});

test("narrow controls fit the square and truncate the label without overlapping it", () => {
  for (const [width, height] of [
    [54, 32],
    [12, 8],
    [0, 0],
  ]) {
    for (const labelPosition of ["left", "right"]) {
      const layer = renderCheckbox(
        {
          ...props,
          bounds: { ...bounds, width, height },
          label: "Long label",
          labelPosition,
        },
        { checked: false },
      );
      const box = indicator(layer);
      if (!box) {
        assert.equal(width, 0);
        continue;
      }
      assert.equal(box.width, box.height);
      assert.ok(box.width >= 0 && box.width <= Math.min(width, height));
      assert.ok(box.x >= bounds.x && box.x + box.width <= bounds.x + width);
      assert.ok(box.y >= bounds.y && box.y + box.height <= bounds.y + height);
      for (const label of layer.labels.filter((item) => item.text)) {
        assert.notEqual(label.text, "Long label");
        assert.ok(
          label.x >= bounds.x &&
            label.x + textWidth(label.text) <= bounds.x + width,
        );
        if (labelPosition === "left")
          assert.ok(label.x + textWidth(label.text) <= box.x);
        else assert.ok(box.x + box.width <= label.x);
      }
    }
  }
});
