import test from "node:test";
import assert from "node:assert/strict";
import { layerName, normalizeLayerName } from "../src/editor/layer-name.ts";

const bounds = { id: "rectangle-12", x: 0, y: 0, width: 10, height: 10 };

test("layer labels preserve generated defaults for every scene node type", () => {
  assert.equal(layerName({ ...bounds, type: "rect" }), "Rectangle 12");
  assert.equal(
    layerName({ ...bounds, id: "frame-4", type: "frame", children: [] }),
    "Frame 4",
  );
  assert.equal(
    layerName({ ...bounds, type: "icon", iconId: "check" }),
    "check",
  );
  assert.equal(
    layerName({
      ...bounds,
      type: "text",
      text: "\n  First line\nSecond line",
      fontSize: 12,
    }),
    "First line",
  );
  assert.equal(
    layerName({
      ...bounds,
      id: "text-2",
      type: "text",
      text: "  \n ",
      fontSize: 12,
    }),
    "Text 2",
  );
});

test("custom layer names override generated labels independently of text content and IDs", () => {
  const text = {
    ...bounds,
    id: "text-2",
    type: "text",
    text: "Original text",
    fontSize: 12,
    name: "  Heading  ",
  };
  assert.equal(layerName(text), "Heading");
  assert.equal(layerName({ ...text, text: "Updated text" }), "Heading");
  assert.equal(layerName({ ...text, name: "" }), "Original text");
  assert.equal(layerName({ ...text, name: undefined }), "Original text");
  assert.equal(
    layerName({ ...bounds, type: "rect", name: "<Card & Title>" }),
    "<Card & Title>",
  );
});

test("name normalization trims, flattens line breaks, and treats whitespace-only names as unset", () => {
  assert.equal(normalizeLayerName("  Hero card  "), "Hero card");
  assert.equal(
    normalizeLayerName("Title\r\nSubtitle\u2028Caption"),
    "Title Subtitle Caption",
  );
  assert.equal(normalizeLayerName("  "), undefined);
  assert.equal(normalizeLayerName("\r\n\t"), undefined);
  assert.equal(normalizeLayerName(""), undefined);
});
