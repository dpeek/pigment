import assert from "node:assert/strict";
import test from "node:test";
import { createMotion } from "../src/core/motion.ts";
import {
  restoreTheme,
  snapshotTheme,
  themeColor,
  updateThemeColor,
} from "../src/theme.ts";
import { UI_SHADOWS } from "../src/ui.ts";
import {
  snapshotMetrics,
  restoreMetrics,
  updateMetric,
} from "../src/ui/metrics.ts";
import {
  resolveTextStyle,
  snapshotTypography,
  restoreTypography,
  updateTypography,
} from "../src/ui/typography.ts";
import { BUTTON_SIZES } from "../src/ui/button-size.ts";

const { createButton, createButtonMotion, measureButton, renderButton } =
  await import("../src/ui/button.ts");
const { iconCatalog, updateIconGraphic } =
  await import("../src/icons/index.ts");

// Model an advance and cap height that both change with the font sent to Canvas.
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

const bounds = { x: 10, y: 20, width: 120, height: 32 };
const props = { id: "button", bounds, icon: "rectangle" };

function nativeElement() {
  const attributes = new Map();
  return Object.assign(new EventTarget(), {
    id: "duplicate",
    style: {},
    classList: { add() {} },
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    matches: (selector) => selector === ":focus-visible",
  });
}

test("a clipped live button keeps its full name and uses the same bounds for focus and activation", (t) => {
  const element = nativeElement();
  let activations = 0;
  const button = createButton(() => activations++, element);
  t.after(() => button.destroy());
  const content = {
    label: "Duplicate selection",
    icon: "duplicate",
    bounds: { ...bounds, width: 78 },
  };
  button.update(content, { x: 4, y: 5 });
  assert.equal(element.type, "button");
  assert.equal(element.getAttribute("aria-label"), content.label);
  assert.deepEqual(element.style, {
    left: "6px",
    top: "15px",
    width: "78px",
    height: "32px",
  });
  const drawing = button.render();
  assert.ok(drawing.labels[0].text.endsWith("…"));
  const { x, y, width, height, shadow } = drawing.rectangles[0];
  assert.deepEqual({ x, y, width, height }, content.bounds);
  assert.equal(shadow, "focus");
  element.dispatchEvent(new Event("click"));
  assert.equal(activations, 1);
  button.update({
    bounds,
    icon: "duplicate",
    accessibleLabel: "Duplicate selection",
    disabled: true,
  });
  assert.equal(element.disabled, true);
  assert.equal(element.getAttribute("aria-label"), content.label);
  assert.equal(button.render().labels.length, 0);
  assert.equal(button.render().rectangles[0].shadow, undefined);
  element.dispatchEvent(new Event("click"));
  assert.equal(activations, 1);
});

test("a native toggle uses its full hit area and paints selection at the visual bounds", (t) => {
  const element = nativeElement();
  const button = createButton(() => {}, element);
  t.after(() => button.destroy());
  const content = {
    bounds: { x: 17, y: 28, width: 32, height: 32 },
    icon: "snap",
    accessibleLabel: "Snap",
    hitBounds: { x: 10, y: 21, width: 46, height: 46 },
  };
  const origin = { x: 4, y: 5 };
  for (const selected of [false, true]) {
    button.update({ ...content, selected }, origin);
    assert.equal(element.getAttribute("aria-pressed"), String(selected));
    assert.deepEqual(element.style, {
      left: "6px",
      top: "16px",
      width: "46px",
      height: "46px",
    });
    const { x, y, width, height, fill, shadow } = button.render().rectangles[0];
    assert.deepEqual({ x, y, width, height }, content.bounds);
    assert.equal(fill.color, themeColor(selected ? "accent" : "surface"));
    assert.equal(shadow, "focus");
  }
  button.update({ ...content, hitBounds: undefined }, origin);
  assert.equal(element.getAttribute("aria-pressed"), null);
  assert.deepEqual(element.style, {
    left: "13px",
    top: "23px",
    width: "32px",
    height: "32px",
  });
  assert.equal(button.render().rectangles[0].fill.color, themeColor("surface"));
  button.update(
    { ...content, bounds: { ...content.bounds, width: 0 } },
    origin,
  );
  assert.equal(
    element.hidden,
    true,
    "an empty painted slot cannot receive native input",
  );
});

test("native text and mixed buttons can announce more than their painted label", (t) => {
  const element = nativeElement();
  const button = createButton(() => {}, element);
  t.after(() => button.destroy());
  for (const icon of [undefined, "reset"]) {
    button.update({
      bounds,
      icon,
      label: "72%",
      accessibleLabel: "Reset zoom to 100% (current: 72%)",
    });
    assert.equal(
      element.getAttribute("aria-label"),
      "Reset zoom to 100% (current: 72%)",
    );
    const drawing = button.render();
    assert.deepEqual(
      drawing.labels.map(({ text }) => text),
      ["72%"],
    );
    assert.equal(drawing.icons.length, icon ? 1 : 0);
  }
  button.update({ bounds, label: "Reset" });
  assert.equal(element.getAttribute("aria-label"), "Reset");
  assert.deepEqual(
    button.render().labels.map(({ text }) => text),
    ["Reset"],
  );
});

test("button states share theme colors with explicit precedence and disabled interaction", () => {
  const fill = (state) => renderButton(props, state).rectangles[0].fill.color;
  assert.equal(fill({}), themeColor("surface"));
  assert.equal(fill({ hovered: true }), themeColor("hover"));
  assert.equal(fill({ hovered: true, pressed: true }), themeColor("pressed"));
  assert.equal(
    fill({ hovered: true, pressed: true, selected: true }),
    themeColor("accent"),
  );
  assert.equal(
    fill({ hovered: true, pressed: true, disabled: true }),
    themeColor("surface"),
  );
  assert.equal(fill({ selected: true, disabled: true }), themeColor("accent"));
  const focused = renderButton(props, { focused: true, selected: true });
  assert.equal(focused.rectangles[0].shadow, "focus");
  assert.equal(focused.rectangles[0].stroke, undefined);
  const disabled = renderButton(props, { disabled: true, focused: true });
  assert.equal(disabled.rectangles[0].shadow, undefined);
  assert.equal(disabled.icons[0].color.a, themeColor("text").a * 0.4);
});

test("a live button reverses from its displayed fill and snaps to edited tokens and semantic states", (t) => {
  const original = snapshotTheme();
  t.after(() => restoreTheme(original));
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const fills = createButtonMotion(motion);
  const fill = (state) =>
    renderButton({ ...props, motion: fills }, state).rectangles[0].fill.color;
  assert.deepEqual(fill({}), themeColor("surface"));
  assert.deepEqual(fill({ hovered: true }), themeColor("surface"));
  motion.sample((now = 35));
  const hovered = fill({ hovered: true });
  assert.ok(
    hovered.r > themeColor("surface").r && hovered.r < themeColor("hover").r,
  );
  assert.deepEqual(fill({ pressed: true }), hovered);
  motion.sample((now = 65));
  const pressed = fill({ pressed: true });
  assert.ok(pressed.r > hovered.r && pressed.r < themeColor("pressed").r);
  assert.deepEqual(fill({}), pressed);
  motion.sample((now = 85));
  assert.ok(fill({}).r < pressed.r);

  updateThemeColor("surface", { r: 0.4, g: 0.1, b: 0.3, a: 0.6 });
  assert.deepEqual(fill({}), themeColor("surface"));
  fill({ hovered: true });
  assert.deepEqual(
    fill({ selected: true, pressed: true }),
    themeColor("accent"),
  );
  assert.deepEqual(fill({ hovered: true }), themeColor("hover"));
  fill({ pressed: true });
  assert.deepEqual(
    fill({ pressed: true, disabled: true }),
    themeColor("surface"),
  );
  requests = 0;
  motion.sample((now = 200));
  assert.equal(requests, 0);
});

test("hidden and reduced-motion buttons need no further animation frames", () => {
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 0,
  );
  const fills = createButtonMotion(motion);
  const fill = (id, state) =>
    renderButton({ ...props, id, motion: fills }, state).rectangles[0].fill
      .color;
  for (const id of ["a", "b"]) {
    fill(id, {});
    fill(id, { hovered: true });
  }
  fills.clear("a");
  motion.sample(20);
  assert.deepEqual(
    fill("a", { pressed: true }),
    themeColor("pressed"),
    "a remounted button starts at its current state",
  );
  const b = fill("b", { hovered: true });
  assert.ok(b.r > themeColor("surface").r && b.r < themeColor("hover").r);
  fills.clear();
  requests = 0;
  motion.sample(30);
  assert.equal(requests, 0);
  motion.setReducedMotion(true);
  fill("a", {});
  assert.deepEqual(fill("a", { hovered: true }), themeColor("hover"));
  assert.deepEqual(fill("a", { pressed: true }), themeColor("pressed"));
  motion.sample(40);
  assert.equal(requests, 0);
});

test("intrinsic bounds fit the cap height, actual icon and per-axis padding", () => {
  const text = measureButton({ text: "Select" });
  assert.equal(text.font, resolveTextStyle("label").font);
  assert.equal(text.width, 36 + 2 * 10);
  assert.equal(text.height, Math.ceil(12 * 0.7 + 2 * 8));
  assert.equal(text.capHeight, 12 * 0.7);
  const mixed = measureButton({ icon: "rectangle", text: "Select" });
  assert.equal(mixed.width, text.width + 16 + 6);
  assert.equal(mixed.height, 16 + 2 * 8);
  const icon = measureButton({ icon: "rectangle" });
  assert.deepEqual(
    [icon.width, icon.height, icon.iconSize],
    [32, mixed.height, mixed.iconSize],
  );
  const largeIcon = measureButton({
    icon: "rectangle",
    iconSize: 24,
    text: "Select",
  });
  assert.equal(largeIcon.height, 24 + 2 * 8);
  assert.equal(
    measureButton({ icon: "rectangle", iconSize: 24 }).width,
    largeIcon.height,
  );
});

test("drawing optically centers measured content and truncates at the resolved font size", () => {
  const icon = renderButton(props).icons[0];
  assert.equal(icon.x + icon.width / 2, bounds.x + bounds.width / 2);
  assert.equal(icon.y + icon.height / 2, bounds.y + bounds.height / 2);
  assert.equal(
    renderButton({ ...props, bounds: { ...bounds, width: 20 } }).icons[0].width,
    10,
  );
  const text = renderButton({ id: "text", bounds, text: "Select" }).labels[0];
  assert.equal(text.font, resolveTextStyle("label").font);
  assert.equal(text.x, bounds.x + bounds.width / 2);
  assert.equal(text.y, icon.y + icon.height / 2);
  const combined = { ...props, text: "Select" };
  const measurement = measureButton(combined);
  const drawing = renderButton({ ...combined, measurement });
  const left = drawing.icons[0].x;
  const right = drawing.labels[0].x + 36 / 2;
  assert.equal((left + right) / 2, bounds.x + bounds.width / 2);
  assert.equal(drawing.labels[0].x - 36 / 2 - left - drawing.icons[0].width, 6);
  const smaller = renderButton({
    ...combined,
    bounds: { ...bounds, width: 40, height: 16 },
  });
  assert.equal(smaller.labels[0].text, "Sel…");
  assert.equal(smaller.labels[0].font, measurement.font);
  const smallSquare = renderButton({
    ...props,
    bounds: { ...bounds, width: 16, height: 16 },
  });
  assert.equal(smaller.icons[0].width, smallSquare.icons[0].width);
  assert.equal(smaller.icons[0].x, bounds.x + 1);
  const narrow = renderButton({
    ...combined,
    bounds: { ...bounds, width: 24 },
  });
  assert.equal(narrow.labels.length, 0);
  assert.equal(narrow.icons[0].x, bounds.x + (24 - 16) / 2);
  const empty = renderButton({
    ...combined,
    bounds: { ...bounds, width: 0, height: 0 },
  });
  assert.equal(empty.icons.length, 0);
  assert.equal(empty.labels.length, 0);
});

test("button paints follow live tokens and resolve the latest semantic icon without mutating inputs", () => {
  const original = snapshotTheme();
  const originalGraphic = iconCatalog.rectangle.graphic;
  const immutable = Object.freeze({
    ...props,
    bounds: Object.freeze({ ...bounds }),
  });
  const state = Object.freeze({ selected: true, focused: true });
  const before = renderButton(immutable, state);
  const glow = UI_SHADOWS[before.rectangles[0].shadow];
  try {
    const accent = { r: 0.9, g: 0.1, b: 0.4, a: 0.8 };
    const foreground = { r: 0.3, g: 0.5, b: 0.7, a: 0.5 };
    updateThemeColor("accent", accent);
    updateThemeColor("text", foreground);
    const edited = structuredClone(originalGraphic);
    edited.shapes[0].path[0].to.x += 1;
    updateIconGraphic("rectangle", edited);
    const next = renderButton(immutable, state);
    assert.deepEqual(before.rectangles[0].fill.color, accent);
    assert.deepEqual(glow.color, { ...accent, a: accent.a * 0.55 });
    assert.deepEqual(next.rectangles[0].fill.color, accent);
    assert.deepEqual(next.icons[0].color, foreground);
    assert.equal(next.icons[0].source.graphic, edited);
    const disabled = renderButton(
      { ...immutable, text: "Select" },
      { disabled: true },
    );
    assert.equal(disabled.icons[0].color.a, 0.2);
    assert.equal(disabled.labels[0].color.a, 0.2);
    assert.deepEqual(themeColor("text"), foreground);
    assert.deepEqual(immutable.bounds, bounds);
    assert.deepEqual(state, { selected: true, focused: true });
  } finally {
    restoreTheme(original);
    updateIconGraphic("rectangle", originalGraphic);
  }
});

test("icon buttons share artwork size and target height across the label scale", () => {
  const typography = snapshotTypography();
  try {
    for (const [baseSize, interval, size, paddingY] of [
      [14, "standard", 16, 8],
      [14, "subtle", 17, 9],
      [28, "standard", 33, 17],
      [28, "subtle", 35, 17],
    ]) {
      updateTypography({ baseSize, interval });
      const square = measureButton(props);
      const labeled = measureButton({ ...props, text: "Select" });
      assert.equal(square.iconSize, size);
      assert.equal(labeled.iconSize, size);
      assert.equal(labeled.height, size + 2 * paddingY);
      assert.deepEqual(
        [square.width, square.height],
        [labeled.height, labeled.height],
      );
      for (const text of [undefined, "Select"]) {
        const geometry = text ? labeled : square;
        const drawing = renderButton({
          ...props,
          text,
          bounds: { ...bounds, width: geometry.width, height: geometry.height },
        });
        assert.equal(drawing.icons[0].width, size);
      }
    }
  } finally {
    restoreTypography(typography);
  }
});

test("vertical padding resizes all button targets and horizontal padding fits labels", () => {
  const original = snapshotMetrics();
  const typography = snapshotTypography();
  const button = { ...props, text: "Spacing" };
  try {
    const before = measureButton(button);
    updateMetric("controlPaddingXEm", 0);
    updateMetric("controlPaddingYEm", 0);
    const compact = measureButton({ text: "I" });
    assert.deepEqual([compact.width, compact.height], [24, 24]);
    assert.equal(measureButton(props).height, 24);
    restoreMetrics(original);
    updateTypography({ baseSize: 28 });
    const large = measureButton(button);
    assert.ok(large.width > before.width);
    assert.ok(large.height > before.height);
    assert.equal(renderButton(button).labels[0].font, large.font);
    updateMetric("controlPaddingYEm", 1);
    assert.equal(measureButton(button).height, large.iconSize + 2 * 25);
    assert.equal(measureButton(props).width, large.iconSize + 2 * 25);
    assert.equal(measureButton(button).width, large.width);
    updateMetric("controlPaddingXEm", 2);
    assert.equal(
      measureButton(button).width,
      Math.ceil(large.textWidth + large.gap + large.iconSize + 2 * 50),
    );
    assert.equal(measureButton(props).width, large.iconSize + 2 * 25);
    const chrome = {
      id: "fixed",
      text: "Spacing",
      labelStyle: { font: before.font, fontSize: 12 },
      bounds: { ...bounds, width: 48, height: 28 },
    };
    assert.equal(measureButton(chrome).width, before.textWidth + 2 * 24);
    assert.equal(
      measureButton(chrome).height,
      Math.ceil(before.capHeight + 2 * 12),
    );
    assert.equal(renderButton(chrome).labels[0].text, chrome.text);
    assert.equal(renderButton(chrome).labels[0].font, before.font);
  } finally {
    restoreMetrics(original);
    restoreTypography(typography);
  }
});

test("size variants share theme-relative type, icon and spacing across content variants", (t) => {
  const typography = snapshotTypography();
  const metrics = snapshotMetrics();
  t.after(() => {
    restoreTypography(typography);
    restoreMetrics(metrics);
  });

  const mixed = { icon: "rectangle", text: "Select" };
  assert.deepEqual(
    measureButton(mixed),
    measureButton({ ...mixed, size: "medium" }),
  );
  for (const [baseSize, interval, paddingYEm, gapEm, labelSizes] of [
    [14, "standard", 0.67, 0.5, [11, 12, 14]],
    [28, "subtle", 1, 0.75, [25, 26, 28]],
  ]) {
    updateTypography({ baseSize, interval });
    updateMetric("controlPaddingYEm", paddingYEm);
    updateMetric("contentGapEm", gapEm);
    BUTTON_SIZES.forEach((size, index) => {
      const labelSize = labelSizes[index];
      const gap = Math.round(labelSize * gapEm);
      const iconSize = Math.round((labelSize * 4) / 3);
      const height = iconSize + 2 * Math.round(labelSize * paddingYEm);
      const square = measureButton({ icon: mixed.icon, size });
      const labeled = measureButton({ ...mixed, size });
      const text = measureButton({ text: mixed.text, size });
      assert.deepEqual(
        [square.width, square.height, labeled.height, labeled.iconSize],
        [height, height, height, iconSize],
      );
      assert.equal(
        text.width,
        3 * labelSize + 2 * Math.round(labelSize * 0.83),
      );
      assert.equal(labeled.width, text.width + gap + iconSize);
      assert.deepEqual([square.gap, text.gap, labeled.gap], [0, 0, gap]);
      const drawing = renderButton({
        id: "mixed",
        ...mixed,
        size,
        bounds: { x: 0, y: 0, width: labeled.width, height },
      });
      assert.equal(drawing.icons[0].width, iconSize);
      assert.equal(
        drawing.labels[0].x -
          labeled.textWidth / 2 -
          drawing.icons[0].x -
          iconSize,
        gap,
      );
      assert.equal(drawing.labels[0].font, text.font);
      assert.equal(drawing.labels[0].text, mixed.text);
    });
  }
  const override = {
    ...mixed,
    size: "large",
    labelStyle: { font: "500 12px sans-serif", fontSize: 12 },
  };
  assert.equal(measureButton(override).gap, 9);
  updateMetric("contentGapEm", 0);
  assert.equal(measureButton(override).gap, 0);
});
