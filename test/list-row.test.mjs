import assert from "node:assert/strict";
import test from "node:test";
import {
  restoreMetrics,
  snapshotMetrics,
  updateMetric,
} from "../src/ui/metrics.ts";
import {
  restoreTypography,
  snapshotTypography,
  updateTypography,
} from "../src/ui/typography.ts";
import { themeColor } from "../src/theme.ts";

const { renderListRow } = await import("../src/ui/list-row.ts");
const { layoutListRowContent, resolveListRowSize } =
  await import("../src/ui/list-row-layout.ts");
const { measureText } = await import("../src/ui/text.ts");
const { iconCatalog, updateIconGraphic } =
  await import("../src/icons/index.ts");

globalThis.OffscreenCanvas = class {
  getContext() {
    return {
      measureText(text) {
        const size = Number(this.font.match(/([\d.]+)px/)[1]);
        return {
          width: (text.length * size) / 2,
          actualBoundingBoxAscent: size * 0.7,
        };
      },
    };
  }
};

const bounds = { x: 10, y: 20, width: 240, height: 40 };

test("list content reserves icon slots and keeps indented labels inside constrained rows", () => {
  for (const width of [0, 1, 12, 24, 48, 120, 240]) {
    for (const height of [0, 8, 40]) {
      for (const indent of [0, 18, 999]) {
        for (const leading of [false, true]) {
          for (const trailing of [false, true]) {
            const row = { ...bounds, width, height };
            const content = layoutListRowContent(row, {
              leading,
              trailing,
              indent,
            });
            assert.ok(
              Number.isFinite(content.labelX) &&
                Number.isFinite(content.labelWidth),
            );
            assert.ok(content.labelWidth >= 0);
            assert.ok(content.labelX >= row.x);
            assert.ok(
              content.labelX + content.labelWidth <= row.x + row.width + 1e-9,
            );
            for (const icon of [
              leading && content.leading,
              trailing && content.trailing,
            ].filter(Boolean)) {
              assert.ok(
                [icon.x, icon.y, icon.width, icon.height].every(
                  Number.isFinite,
                ),
              );
              assert.ok(icon.width >= 0 && icon.height >= 0);
              assert.ok(icon.x >= row.x && icon.y >= row.y);
              assert.ok(icon.x + icon.width <= row.x + row.width + 1e-9);
              assert.ok(icon.y + icon.height <= row.y + row.height + 1e-9);
            }
            if (leading)
              assert.ok(
                content.leading.x + content.leading.width <=
                  content.labelX + 1e-9,
              );
            if (trailing)
              assert.ok(
                content.labelX + content.labelWidth <=
                  content.trailing.x + 1e-9,
              );
          }
        }
      }
    }
  }
});

test("row labels fit between icons and reserve a trailing slot without painting it", () => {
  const props = {
    id: "row",
    bounds: { ...bounds, width: 130 },
    label: "A long nested layer name",
    icon: "rectangle",
    indent: 18,
  };
  const checked = renderListRow({ ...props, trailingIcon: "check" });
  const reserved = renderListRow({ ...props, reserveTrailingIcon: true });
  assert.equal(checked.icons.length, 2);
  assert.equal(reserved.icons.length, 1);
  assert.deepEqual(
    reserved.labels,
    checked.labels,
    "selected and unselected options keep identical label geometry",
  );
  const [leading, trailing] = checked.icons;
  const label = checked.labels[0];
  assert.ok(label.text.length > 0 && label.text !== props.label);
  assert.ok(label.x >= leading.x + leading.width);
  assert.ok(label.x + measureText(label.text, label.font) <= trailing.x);
  const empty = renderListRow({ ...props, bounds: { ...bounds, width: 8 } });
  assert.ok(
    empty.labels.every((label) => !label.text),
    "a row with no text space cannot paint past its bounds",
  );
});

test("list rows follow live typography, spacing and list radius metrics", (t) => {
  const metrics = snapshotMetrics(),
    typography = snapshotTypography();
  t.after(() => {
    restoreMetrics(metrics);
    restoreTypography(typography);
  });
  const base = resolveListRowSize();
  updateTypography({ baseSize: 28 });
  updateMetric("controlPaddingXEm", 1.25);
  updateMetric("contentGapEm", 0.75);
  updateMetric("listItemRadius", 9);
  const enlarged = resolveListRowSize();
  assert.ok(enlarged.height > base.height);
  assert.ok(enlarged.iconSize > base.iconSize);
  assert.ok(enlarged.paddingX > base.paddingX);
  const row = { ...bounds, width: 600, height: enlarged.height };
  const drawing = renderListRow({
    id: "large",
    bounds: row,
    label: "Layer",
    icon: "frame",
    trailingIcon: "check",
  });
  assert.equal(drawing.rectangles[0].cornerRadius, 9);
  assert.equal(drawing.labels[0].font, enlarged.font);
  assert.equal(drawing.icons[0].width, enlarged.iconSize);
  assert.equal(drawing.icons[0].x - row.x, enlarged.paddingX);
  assert.equal(
    drawing.labels[0].x - drawing.icons[0].x - drawing.icons[0].width,
    enlarged.gap,
  );
  assert.equal(drawing.labels[0].text, "Layer");
});

test("row icons resolve live catalog graphics and share disabled color with labels", (t) => {
  const original = iconCatalog.rectangle.graphic;
  t.after(() => updateIconGraphic("rectangle", original));
  const props = {
    id: "live",
    bounds,
    label: "Rectangle",
    icon: "rectangle",
    trailingIcon: "check",
  };
  const previous = renderListRow(props).icons[0].source;
  updateIconGraphic("rectangle", structuredClone(iconCatalog.text.graphic));
  const updated = renderListRow(props);
  assert.notEqual(updated.icons[0].source, previous);
  assert.equal(updated.icons[0].source, iconCatalog.rectangle);
  const disabled = renderListRow(props, {
    disabled: true,
    hovered: true,
    pressed: true,
    focused: true,
  });
  assert.deepEqual(disabled.rectangles[0].fill.color, themeColor("surface"));
  for (const item of [...disabled.icons, ...disabled.labels])
    assert.equal(item.color.a, themeColor("text").a * 0.4);
  assert.ok(
    disabled.rectangles.every((rect) => !rect.stroke),
    "disabled rows do not show focus",
  );
  const focused = renderListRow(props, { selected: true, focused: true });
  assert.ok(
    focused.rectangles.some((rect) => rect.stroke),
    "selected rows keep a visible focus indicator",
  );
  for (const rect of focused.rectangles) {
    assert.ok(rect.x >= bounds.x && rect.y >= bounds.y);
    assert.ok(rect.x + rect.width <= bounds.x + bounds.width);
    assert.ok(rect.y + rect.height <= bounds.y + bounds.height);
  }
});
