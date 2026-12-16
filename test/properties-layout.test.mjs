import test from "node:test";
import assert from "node:assert/strict";
import {
  layoutProperties,
  layoutPropertiesPanel,
} from "../src/editor/properties-layout.ts";
import {
  fieldFitsClip,
  containsFieldPoint,
  scrubNumericValue,
} from "../src/ui/numeric-field-layout.ts";
import { layoutLayers } from "../src/editor/layers-layout.ts";
import { layoutToolbar } from "../src/editor/toolbar-layout.ts";
import {
  snapshotMetrics,
  restoreMetrics,
  updateMetric,
} from "../src/ui/metrics.ts";
import { insetAccordionPanel } from "../src/ui/accordion-layout.ts";

test("frame geometry and Clip content precede Fill, Stroke and Drop shadow on desktop and mobile", () => {
  for (const [width, height] of [
    [1280, 800],
    [320, 568],
  ]) {
    const result = layoutPropertiesPanel(width, height, 0, "frame");
    assert.deepEqual(
      result.fields.map(({ property }) => property),
      ["x", "y", "width", "height", "rotation", "cornerRadius"],
    );
    const { fill, stroke, shadow } = result.appearance.sections;
    assert.deepEqual(result.sizing, []);
    assert.equal(result.iconSelector, undefined);
    const [rotation, radius] = result.fields
      .slice(-2)
      .map((field) => field.row);
    assert.equal(rotation.y, radius.y);
    assert.equal(rotation.width, radius.width);
    assert.equal(rotation.x + rotation.width + 8, radius.x);
    assert.ok(
      fieldFitsClip(rotation, result.clip) &&
        fieldFitsClip(radius, result.clip),
    );
    assert.equal(radius.y + radius.height + 8, result.clipContent.y);
    assert.equal(
      result.clipContent.y + result.clipContent.height + 8,
      result.layoutTitle.y,
    );
    assert.ok(result.flow.y + result.flow.height <= fill.bounds.y);
    assert.equal(result.align, undefined);
    const stacked = layoutPropertiesPanel(
      width,
      height,
      0,
      "frame",
      true,
      1,
      undefined,
      { enabled: true },
    );
    assert.ok(stacked.flow.y + stacked.flow.height < stacked.align.y);
    assert.ok(
      stacked.align.y + stacked.align.height <
        stacked.fields.find(({ property }) => property === "gap").row.y,
    );
    assert.equal(fill.bounds.y + fill.bounds.height + 8, stroke.bounds.y);
    assert.equal(stroke.bounds.y + stroke.bounds.height + 8, shadow.bounds.y);
    const bottom = layoutPropertiesPanel(
      width,
      height,
      result.scroll.maximum,
      "frame",
    );
    assert.ok(
      fieldFitsClip(bottom.appearance.sections.shadow.blur.row, bottom.clip),
    );
  }
});

test("collapsed Properties occupies only the trigger and releases every control and scroll target", () => {
  const current = layoutPropertiesPanel(1280, 300, 100, "text", false);
  assert.deepEqual(insetAccordionPanel(current.panel), current.header);
  assert.equal(current.clip.height, 0);
  assert.equal(current.scroll.maximum, 0);
  assert.equal(current.scroll.track, undefined);
  assert.deepEqual(current.fields, []);
  assert.deepEqual(current.sizing, []);
  assert.deepEqual(current.appearance.sections, {});
});

test("Properties spans its trigger width and has its own toolbar clearance", (t) => {
  const metrics = snapshotMetrics();
  t.after(() => restoreMetrics(metrics));
  updateMetric("controlPaddingXEm", 1.4);
  const top = layoutPropertiesPanel(1280, 900, 0, "rect");
  const { layersViewport, panelViewport } = layoutToolbar(1280, 900);
  assert.equal(top.panel.y, panelViewport.y);
  assert.ok(top.panel.x > layersViewport.x + layersViewport.width);
  assert.equal(top.header.y, top.panel.y + 2);
  assert.equal(top.fields[0].row.x, top.header.x);
  assert.equal(
    top.fields[1].row.x + top.fields[1].row.width,
    top.header.x + top.header.width,
  );
});

test("vertical padding on the icon selector moves the property fields below it", (t) => {
  const metrics = snapshotMetrics();
  t.after(() => restoreMetrics(metrics));
  const inspector = () => layoutPropertiesPanel(1280, 800, 0, "icon");
  const before = inspector();
  updateMetric("controlPaddingYEm", 1.5);
  const after = inspector();
  assert.equal(after.iconSelector.height, 16 + 2 * 18);
  assert.equal(
    after.fields[0].row.y,
    after.iconSelector.y + after.iconSelector.height + 8,
  );
  assert.equal(
    after.scroll.contentHeight - before.scroll.contentHeight,
    after.iconSelector.height - before.iconSelector.height,
  );
});

test("text family and weight sit together above type size and scroll into a short inspector", () => {
  const top = layoutPropertiesPanel(700, 360, 0, "text");
  const current = layoutPropertiesPanel(
    700,
    360,
    top.fontSelector.y - top.clip.y,
    "text",
  );
  const weight = current.fields.find(
    (field) => field.property === "fontWeight",
  );
  const size = current.fields.find((field) => field.property === "fontSize");
  assert.ok(current.scroll.offset > 0);
  assert.ok(fieldFitsClip(current.fontSelector, current.clip));
  assert.equal(
    weight.row.y,
    current.fontSelector.y + current.fontSelector.height + 8,
  );
  assert.equal(size.row.y, weight.row.y + weight.row.height + 8);
  assert.equal(weight.label.width, size.label.width);
  assert.ok(weight.value.width > 0);
  for (const type of ["rect", "frame", "icon"]) {
    const other = layoutPropertiesPanel(700, 360, 0, type);
    assert.equal(other.fontSelector, undefined);
    assert.ok(!other.fields.some((field) => field.property === "fontWeight"));
  }
});

test("property fields keep label and value hit regions separate at narrow and normal widths", () => {
  for (const width of [24, 80, 164, 204]) {
    const bounds = { x: 20, y: 400, width, height: 160 };
    const fields = layoutProperties(bounds);
    assert.deepEqual(
      fields.map((field) => field.property),
      ["x", "y", "width", "height", "rotation", "cornerRadius"],
    );
    fields.forEach((field, index) => {
      assert.equal(field.row.y, 400 + [0, 0, 40, 40, 80, 80][index]);
      assert.equal(field.row.height, 32);
      assert.equal(fieldFitsClip(field.row, bounds), true);
      assert.ok(field.label.x + field.label.width <= field.value.x);
      assert.ok(field.value.x + field.value.width <= bounds.x + bounds.width);
      assert.ok(field.value.width >= 0);
      assert.equal(
        containsFieldPoint(field.label, {
          x: field.value.x + 1,
          y: field.value.y + 1,
        }),
        false,
      );
    });
    for (const [left, right] of [
      fields.slice(0, 2),
      fields.slice(2, 4),
      fields.slice(4, 6),
    ]) {
      assert.equal(left.row.y, right.row.y);
      assert.equal(left.row.width, right.row.width);
      assert.equal(right.row.x - left.row.x - left.row.width, 8);
      const gap = { x: left.row.x + left.row.width + 4, y: left.row.y + 16 };
      assert.equal(containsFieldPoint(left.row, gap), false);
      assert.equal(containsFieldPoint(right.row, gap), false);
    }
  }
});

test("property hit testing excludes rows outside the visible viewport", () => {
  const clip = { x: 10, y: 100, width: 204, height: 80 };
  const fields = layoutProperties(clip);
  assert.deepEqual(
    fields.map((field) => fieldFitsClip(field.row, clip)),
    [true, true, true, true, false, false],
  );
  assert.equal(containsFieldPoint(clip, { x: 40, y: 180 }), false);
  assert.equal(fieldFitsClip(fields[0].row, { ...clip, height: 31 }), false);
});

test("numeric scrubbing uses document units with fine/coarse modifiers and bounded values", () => {
  assert.equal(scrubNumericValue(240, 25, 0.01, 1e6, false, false), 265);
  assert.equal(scrubNumericValue(240, 25, 0.01, 1e6, true, false), 242.5);
  assert.equal(scrubNumericValue(240, 25, 0.01, 1e6, false, true), 490);
  assert.equal(scrubNumericValue(1, -100, 0.01, 1e6, false, false), 0.01);
  assert.equal(scrubNumericValue(12, -100, 0, 1e6, false, false), 0);
  assert.equal(scrubNumericValue(999999, 100, 0, 1e6, false, false), 1e6);
});

test("scrolling a short properties panel reaches the stroke and shadow fields without moving its heading", () => {
  const top = layoutPropertiesPanel(320, 300);
  const bottom = layoutPropertiesPanel(320, 300, 1e6);
  assert.ok(top.scroll.track);
  assert.equal(top.scroll.offset, 0);
  assert.deepEqual(bottom.panel, top.panel);
  assert.deepEqual(bottom.clip, top.clip);
  assert.equal(
    bottom.scroll.offset,
    bottom.scroll.contentHeight - bottom.clip.height,
  );
  const middle = layoutPropertiesPanel(
    320,
    300,
    top.appearance.sections.stroke.strokeWidth.row.y - top.clip.y,
  );
  assert.equal(
    fieldFitsClip(
      middle.appearance.sections.stroke.strokeWidth.row,
      middle.clip,
    ),
    true,
  );
  assert.equal(
    fieldFitsClip(bottom.appearance.sections.shadow.blur.row, bottom.clip),
    true,
  );
  assert.equal(fieldFitsClip(bottom.fields[0].row, bottom.clip), false);
  assert.ok(bottom.clip.x + bottom.clip.width <= bottom.scroll.track.x);
  const expanded = layoutPropertiesPanel(1280, 900, bottom.scroll.offset);
  assert.equal(expanded.scroll.offset, 0);
  assert.equal(expanded.scroll.track, undefined);
});

test("geometry, paints and drop shadow fit the content-sized inspector", () => {
  const result = layoutPropertiesPanel(1280, 900);
  assert.deepEqual(result.panel, { x: 988, y: 70, width: 276, height: 476 });
  assert.equal(result.scroll.contentHeight, 436);
  assert.deepEqual(
    result.fields.map((field) => field.row.y - result.panel.y),
    [38, 38, 78, 78, 118, 118],
  );
  assert.deepEqual(
    result.fields.map((field) => field.row.width),
    [132, 132, 132, 132, 132, 132],
  );
  const { fill, stroke, shadow } = result.appearance.sections;
  assert.deepEqual(fill.toggle, {
    x: 1238,
    y: result.panel.y + 162,
    width: 20,
    height: 20,
  });
  assert.deepEqual(fill.input, {
    x: 990,
    y: result.panel.y + 186,
    width: 132,
    height: 32,
  });
  assert.equal(fill.opacity.row.y, fill.input.y);
  assert.equal(stroke.opacity.row.y, stroke.input.y);
  assert.equal(stroke.strokeWidth.row.y, result.panel.y + 294);
  assert.equal(shadow.offsetX.row.y, shadow.offsetY.row.y);
  assert.equal(
    shadow.offsetX.row.x + shadow.offsetX.row.width + 8,
    shadow.offsetY.row.x,
  );
  assert.equal(
    shadow.blur.row.y,
    shadow.offsetX.row.y + shadow.offsetX.row.height + 8,
  );
  assert.equal(
    shadow.blur.row.y + shadow.blur.row.height,
    result.panel.y + result.panel.height - 2,
  );
  for (const control of [
    ...result.fields.map((field) => field.row),
    fill.opacity.row,
    stroke.opacity.row,
    stroke.strokeWidth.row,
    shadow.toggle,
    shadow.input,
    shadow.opacity.row,
    shadow.offsetX.row,
    shadow.offsetY.row,
    shadow.blur.row,
  ]) {
    assert.equal(fieldFitsClip(control, result.clip), true);
  }
});

test("the floating inspector uses the height between the toolbars and scrolls when constrained", () => {
  const top = layoutPropertiesPanel(1280, 900);
  assert.equal(top.scroll.maximum, 0);
  assert.equal(
    fieldFitsClip(top.appearance.sections.shadow.blur.row, top.clip),
    true,
  );
  const constrained = layoutPropertiesPanel(1280, 480);
  const bottom = layoutPropertiesPanel(1280, 480, 1e6);
  assert.deepEqual(constrained.panel, layoutToolbar(1280, 480).panelViewport);
  assert.equal(
    fieldFitsClip(
      constrained.appearance.sections.shadow.blur.row,
      constrained.clip,
    ),
    false,
  );
  assert.ok(constrained.scroll.maximum > 0);
  assert.equal(bottom.scroll.offset, constrained.scroll.maximum);
  assert.ok(constrained.scroll.track);
  assert.equal(
    fieldFitsClip(bottom.appearance.sections.shadow.blur.row, bottom.clip),
    true,
  );
  const blur = bottom.appearance.sections.shadow.blur.row;
  assert.equal(blur.y + blur.height, bottom.panel.y + bottom.panel.height - 2);
  const fitsAt =
    900 - (layoutToolbar(1280, 900).panelViewport.height - top.panel.height);
  assert.equal(layoutPropertiesPanel(1280, fitsAt).scroll.track, undefined);
  assert.equal(layoutPropertiesPanel(1280, fitsAt - 1).scroll.maximum, 1);
});

test("properties remain separate from Layers and scroll through every field after navigation clearance", () => {
  const controls = (result) => {
    const { fill, stroke, shadow } = result.appearance.sections;
    return [
      ...result.fields.map(({ row }) => row),
      fill.toggle,
      fill.input,
      fill.opacity.row,
      stroke.toggle,
      stroke.input,
      stroke.opacity.row,
      stroke.strokeWidth.row,
      shadow.toggle,
      shadow.input,
      shadow.opacity.row,
      shadow.offsetX.row,
      shadow.offsetY.row,
      shadow.blur.row,
    ];
  };
  for (const width of [320, 1280]) {
    for (const height of [300, 480, 880]) {
      const layers = layoutLayers(width, height, 100, 0);
      const top = layoutPropertiesPanel(width, height);
      const bottom = layoutPropertiesPanel(width, height, 1e6);
      const chrome = layoutToolbar(width, height);
      const { panelViewport } = chrome;
      assert.ok(layers.panel.x + layers.panel.width < top.panel.x);
      assert.equal(top.panel.y, panelViewport.y);
      assert.equal(
        top.scroll.maximum > 0,
        top.scroll.contentHeight > top.scroll.viewport.height,
      );
      assert.equal(fieldFitsClip(top.fields[0].row, top.clip), true);
      assert.equal(
        fieldFitsClip(bottom.appearance.sections.shadow.blur.row, bottom.clip),
        true,
      );
      assert.ok(
        bottom.panel.y + bottom.panel.height <=
          panelViewport.y + panelViewport.height,
      );
      controls(top).forEach((control, index) => {
        const revealed = layoutPropertiesPanel(
          width,
          height,
          control.y - top.clip.y,
        );
        assert.equal(
          fieldFitsClip(controls(revealed)[index], revealed.clip),
          true,
          `control ${index} remains usable at ${width}×${height}`,
        );
      });
    }
  }
});

test("paint and trailing-percent opacity inputs share rows and remain disjoint while scrolling", () => {
  for (const width of [320, 556, 1280]) {
    const top = layoutPropertiesPanel(width, 300);
    const bottom = layoutPropertiesPanel(width, 300, 1e6);
    for (const target of ["fill", "stroke", "shadow"]) {
      const a = top.appearance.sections[target];
      const b = bottom.appearance.sections[target];
      assert.equal(a.input.width, a.opacity.row.width);
      assert.equal(b.input.width, b.opacity.row.width);
      assert.equal(a.input.x, b.input.x);
      assert.equal(a.input.y - b.input.y, bottom.scroll.offset);
      assert.equal(b.opacity.row.y, b.input.y);
      assert.equal(b.opacity.row.x - b.input.x - b.input.width, 8);
      assert.equal(b.opacity.value.x, b.opacity.row.x);
      assert.equal(
        b.opacity.label.x,
        b.opacity.value.x + b.opacity.value.width,
      );
      assert.equal(
        b.opacity.label.x + b.opacity.label.width,
        bottom.clip.x + bottom.clip.width,
      );
    }
  }
});

test("artboard details follow the canvas fill only when editing without a selection", () => {
  for (const [width, height] of [
    [1280, 720],
    [375, 590],
    [320, 320],
  ]) {
    const layout = (type, offset = 0) =>
      layoutPropertiesPanel(width, height, offset, type, true, 1, undefined, {
        boardDetails: true,
      });
    const panel = layout("canvas");
    assert.equal(panel.details.author, undefined);
    let previous = panel.appearance.sections.background.input;
    for (const name of ["title", "description"]) {
      const { input, label } = panel.details[name];
      assert.ok(label.y >= previous.y + previous.height);
      assert.ok(input.y >= label.y + label.height);
      assert.equal(input.width, previous.width);
      previous = input;
    }
    assert.ok(panel.details.tags.label.y >= previous.y + previous.height);
    const end = layout("canvas", panel.scroll.maximum);
    assert.ok(fieldFitsClip(end.details.tags.input, end.clip));
    assert.equal(layout("rect").details, undefined);
    assert.equal(layout("component").details, undefined);
    assert.equal(
      layoutPropertiesPanel(width, height, 0, "canvas").details,
      undefined,
    );
  }
});
