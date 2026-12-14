import assert from "node:assert/strict";
import test from "node:test";
import { intersectRects, rectFitsClip } from "../src/core/geometry.ts";
import { layoutPropertiesPanel } from "../src/editor/properties-layout.ts";
import { layoutTextWorkspace } from "../src/screens/text-workspace-layout.ts";

test("text canvas and floating controls leave room for each other on desktop and phone viewports", () => {
  for (const [width, height] of [
    [1180, 800],
    [390, 650],
    [320, 440],
  ]) {
    const layout = layoutTextWorkspace(width, height);
    for (const rect of [
      layout.canvas,
      layout.panel,
      layout.zoomBounds,
      layout.status,
    ]) {
      assert.ok(rect.width > 0 && rect.height > 0);
      assert.ok(rectFitsClip(rect, layout.viewport));
    }
    for (const field of [
      layout.family,
      ...layout.fields.map(({ row }) => row),
      layout.guides,
    ]) {
      assert.ok(rectFitsClip(field, layout.panel));
      assert.ok(field.height >= 16);
    }
    for (const control of [layout.panel, layout.zoomBounds, layout.status])
      assert.equal(intersectRects(layout.canvas, control), null);
    assert.equal(intersectRects(layout.panel, layout.zoomBounds), null);
    assert.ok(
      layout.menuViewport.y >= layout.zoomBounds.y + layout.zoomBounds.height,
    );
  }
});

test("the specimen and editor use the same typography field arrangement and icon slots", () => {
  const specimen = layoutTextWorkspace(1180, 800);
  const inspector = layoutPropertiesPanel(1180, 800, 0, "text");
  const arrangement = (family, fields) =>
    fields.map(({ row, label }) => ({
      y: row.y - family.y,
      height: row.height,
      labelWidth: label.width,
    }));
  const typography = inspector.fields.filter(({ property }) =>
    specimen.fields.some((field) => field.property === property),
  );
  assert.deepEqual(
    arrangement(specimen.family, specimen.fields),
    arrangement(inspector.fontSelector, typography),
  );
  const [weight, size, lineHeight] = specimen.fields.map(({ row }) => row);
  assert.equal(specimen.family.width, weight.width);
  assert.equal(size.width, lineHeight.width);
  assert.equal(
    lineHeight.x - size.x - size.width,
    size.y - weight.y - weight.height,
  );
});
