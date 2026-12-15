import test from "node:test";
import assert from "node:assert/strict";
import { setMaxListeners } from "node:events";
import { createMotion } from "../src/core/motion.ts";
import { iconCatalog } from "../src/icons/index.ts";
import { editGlassPaint } from "../src/core/paint.ts";

const { createPaintPicker } = await import("../src/ui/color-picker.ts");
const { layoutColorPicker } = await import("../src/ui/color-picker-layout.ts");
const { themeColor, updateThemeColor, snapshotTheme, restoreTheme } =
  await import("../src/theme.ts");

class ElementStub extends EventTarget {
  constructor(tagName = "div") {
    super();
    this.tagName = tagName;
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.attributes = new Map();
    this.captures = new Set();
    this.clientWidth = 1000;
    this.clientHeight = 800;
  }
  append(child) {
    child.parent = this;
    this.children.push(child);
  }
  remove() {
    if (this.parent)
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  matches() {
    return false;
  }
  contains(element) {
    return (
      element === this || this.children.some((child) => child.contains(element))
    );
  }
  closest(selector) {
    return selector === "[data-paint-choice]" && this.dataset.paintChoice
      ? this
      : (this.parent?.closest(selector) ?? null);
  }
  focus() {
    document.activeElement?.blur();
    document.activeElement = this;
    this.dispatchEvent(new Event("focus"));
  }
  blur() {
    if (document.activeElement === this) {
      document.activeElement = undefined;
      this.dispatchEvent(new Event("blur"));
    }
  }
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }
  setPointerCapture(id) {
    this.captures.add(id);
  }
  hasPointerCapture(id) {
    return this.captures.has(id);
  }
  releasePointerCapture(id) {
    this.captures.delete(id);
    this.onRelease?.(id);
  }
}

function descendants(element) {
  return element.children.flatMap((child) => [child, ...descendants(child)]);
}

function setup(
  t,
  initial = { type: "solid", color: { r: 1, g: 0, b: 0, a: 0.4 } },
  config = {},
) {
  setMaxListeners(1000);
  const globals = {
    Element: ElementStub,
    window: new EventTarget(),
    OffscreenCanvas: class {
      getContext() {
        return { measureText: (text) => ({ width: text.length * 6 }) };
      }
    },
    document: {
      body: new ElementStub("body"),
      createElement: (tag) => new ElementStub(tag),
    },
  };
  const old = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  Object.assign(globalThis, globals);
  const theme = snapshotTheme();
  let paint = initial;
  const changes = [],
    closes = [];
  const surface = new ElementStub("svg");
  const picker = createPaintPicker(surface, {
    ...config,
    changeImagePlacement:
      config.changeImagePlacement &&
      ((change) => (paint = config.changeImagePlacement(change, paint))),
    change(change) {
      changes.push(change);
      if (change.kind === "color") {
        if (config.solidOnly) paint = { type: "solid", color: change.color };
        else if (paint.type !== "linear-gradient")
          paint = { ...paint, color: change.color };
        else
          paint = {
            ...paint,
            colors: paint.colors.map((color, i) =>
              i === change.stop ? change.color : color,
            ),
          };
      } else if (change.kind === "glassSetting") {
        const { width, height } = config.imageBounds ?? anchor;
        paint = editGlassPaint(paint, change, Math.min(width, height));
      } else {
        const color =
          paint.type === "linear-gradient"
            ? paint.colors[0]
            : paint.type === "image"
              ? themeColor("accent")
              : paint.color;
        paint =
          change.mode === "linear-gradient"
            ? {
                type: change.mode,
                start: { x: 0, y: 0 },
                end: { x: 100, y: 0 },
                colors: [color, color],
              }
            : { type: change.mode, color };
      }
      return paint;
    },
    close(commit) {
      closes.push(commit);
    },
  });
  const anchor = { x: 764, y: 100, width: 220, height: 32 };
  picker.open(
    paint,
    anchor,
    "Fill",
    config.allowImage ? "rect-fill" : "paint",
    config.imageBounds,
  );
  const layout = () =>
    layoutColorPicker(
      surface.clientWidth,
      surface.clientHeight,
      anchor,
      paint.type,
      {
        ...config,
        imagePlacement: !!config.changeImagePlacement,
        glassControls: !!config.allowImage,
      },
    );
  const button = (suffix) =>
    descendants(document.body).find(
      (child) =>
        child.id === `${config.idPrefix ?? "editor-color-picker"}-${suffix}`,
    );
  function pointer(type, point, extra = {}) {
    return picker.handlePointer(
      Object.assign(new Event(type, { cancelable: true }), {
        clientX: point.x,
        clientY: point.y,
        pointerId: 1,
        button: 0,
        buttons: 1,
        isPrimary: true,
        ...extra,
      }),
    );
  }
  function swatchPoint(token) {
    const { bounds } = layout().swatches.find(
      (swatch) => swatch.token === token,
    );
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  }
  function key(key, target) {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      key,
      isComposing: false,
    });
    if (target) Object.defineProperty(event, "target", { value: target });
    window.dispatchEvent(event);
    return event;
  }
  t.after(() => {
    picker.destroy();
    restoreTheme(theme);
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    picker,
    surface,
    changes,
    closes,
    layout,
    button,
    pointer,
    swatchPoint,
    key,
    paint: () => paint,
  };
}

test("the picker shadow extends beyond the content clip and passes clicks through", (t) => {
  const { picker, layout, pointer } = setup(t);
  const { panel } = layout();
  const overlay = picker.overlay;
  assert.equal(overlay.rectangles[0].shadow, "panel");
  assert.equal(overlay.clip, undefined);
  assert.deepEqual(overlay.layers[0].clip, panel);
  const shadowPoint = {
    x: panel.x + panel.width / 2,
    y: panel.y + panel.height + 3,
  };
  assert.equal(picker.hit(shadowPoint), false);
  assert.equal(pointer("pointerdown", shadowPoint), false);
});

test("theme swatches copy the current RGBA value into a solid paint without keeping a token link", (t) => {
  const { button, changes, paint } = setup(t);
  const color = { r: 0.2, g: 0.4, b: 0.6, a: 0.35 };
  updateThemeColor("accent", color);
  const swatch = button("swatch-accent");
  assert.equal(swatch.attributes.get("aria-label"), "Use accent color");
  swatch.dispatchEvent(new Event("click"));
  assert.deepEqual(changes, [{ kind: "color", stop: 0, color }]);
  assert.notEqual(paint().color, themeColor("accent"));
  updateThemeColor("accent", { r: 1, g: 0, b: 1, a: 1 });
  assert.deepEqual(paint().color, color);
});

test("a theme swatch replaces only the selected gradient stop and preserves its alpha and geometry", (t) => {
  const original = {
    type: "linear-gradient",
    start: { x: 2, y: 3 },
    end: { x: 82, y: 50 },
    colors: [
      { r: 1, g: 0, b: 0, a: 0.4 },
      { r: 0, g: 0, b: 1, a: 0.8 },
    ],
  };
  const { button, paint, changes } = setup(t, original);
  const end = descendants(document.body).find(
    (child) => child.id === "editor-paint-picker-end",
  );
  end.dispatchEvent(new Event("click"));
  const expected = { ...themeColor("text-muted") };
  button("swatch-text-muted").dispatchEvent(new Event("click"));
  assert.deepEqual(changes, [{ kind: "color", stop: 1, color: expected }]);
  assert.deepEqual(paint(), {
    ...original,
    colors: [original.colors[0], expected],
  });
  updateThemeColor("text-muted", { r: 0, g: 1, b: 0, a: 0.2 });
  assert.deepEqual(paint().colors[1], expected);
});

test("swatches apply on matching pointer-up only and release capture on cancellation", (t) => {
  const { pointer, swatchPoint, surface, changes, picker } = setup(t);
  const point = swatchPoint("accent");
  pointer("pointerdown", point);
  assert.equal(changes.length, 0);
  pointer("pointerup", point, { pointerId: 2 });
  assert.equal(changes.length, 0);
  pointer("pointerup", { x: 0, y: 0 });
  assert.equal(changes.length, 0);
  assert.equal(surface.captures.size, 0);
  pointer("pointerdown", point);
  pointer("pointercancel", point);
  assert.equal(surface.captures.size, 0);
  pointer("pointerup", point);
  assert.equal(changes.length, 0);
  pointer("pointerdown", point);
  pointer("pointerup", point);
  assert.equal(changes.length, 1);
  assert.equal(picker.isOpen, true);
});

test("swatch backplates retarget into a press while their paint stays exact, and closing releases the transition", (t) => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const { pointer, swatchPoint, picker } = setup(t, undefined, { motion });
  const color = (id) =>
    picker.overlay.layers[0].rectangles.find((rect) => rect.id === id).fill
      .color;
  const id = "ui-color-picker-swatch-accent";
  const background = () => color(`${id}-background`);
  const point = swatchPoint("accent");
  assert.deepEqual(background(), themeColor("field-background"));
  pointer("pointermove", point);
  assert.deepEqual(background(), themeColor("field-background"));
  motion.sample((now = 45));
  const hover = background();
  assert.notDeepEqual(hover, themeColor("field-background"));
  assert.notDeepEqual(hover, themeColor("hover"));
  assert.deepEqual(color(id), themeColor("accent"));
  pointer("pointerdown", point);
  assert.deepEqual(background(), hover);
  motion.sample((now += 60));
  assert.deepEqual(background(), themeColor("pressed"));
  pointer("pointerup", point);
  assert.deepEqual(background(), themeColor("pressed"));
  assert.deepEqual(color(id), themeColor("accent"));
  picker.close();
  requests = 0;
  motion.sample((now += 15));
  assert.equal(requests, 0);
});

test("synchronous capture loss preserves swatch hover and matching swatch or Done clicks", (t) => {
  const { pointer, swatchPoint, surface, changes, closes, layout, picker } =
    setup(t);
  surface.onRelease = (pointerId) =>
    pointer("lostpointercapture", { x: 0, y: 0 }, { pointerId });
  const point = swatchPoint("accent");
  pointer("pointerdown", point);
  pointer("pointerup", point);
  assert.equal(changes.length, 1);
  const swatch = picker.overlay.layers[0].rectangles.find(
    (r) => r.id === "ui-color-picker-swatch-accent-background",
  );
  assert.deepEqual(swatch.fill.color, themeColor("hover"));
  const { done } = layout();
  const donePoint = { x: done.x + done.width / 2, y: done.y + done.height / 2 };
  pointer("pointerdown", donePoint);
  pointer("pointerup", donePoint);
  assert.deepEqual(closes, [true]);
});

test("swatch hover and keyboard focus show token names and Enter keeps the picker open", (t) => {
  const { pointer, swatchPoint, picker, button, key, closes } = setup(t);
  const labels = () =>
    picker.overlay.layers
      .flatMap((layer) => layer.labels)
      .map((label) => label.text);
  pointer("pointermove", swatchPoint("canvas-background"));
  assert.ok(labels().includes("canvas-background"));
  picker.clearHover();
  const swatch = button("swatch-border");
  swatch.focus();
  assert.ok(labels().includes("border"));
  assert.equal(key("Enter", swatch).defaultPrevented, false);
  swatch.dispatchEvent(new Event("click"));
  assert.equal(picker.isOpen, true);
  assert.deepEqual(closes, []);
  key("Escape", swatch);
  assert.deepEqual(closes, [false]);
  assert.equal(picker.isOpen, false);
});

test("solid-only token pickers use distinct semantic IDs and expose no mode or stop choices", (t) => {
  const initial = {
    type: "linear-gradient",
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
    colors: [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 1 },
    ],
  };
  const { picker, button, paint } = setup(t, initial, {
    solidOnly: true,
    idPrefix: "theme-color-picker",
  });
  assert.ok(button("h"));
  assert.ok(button("done"));
  assert.equal(document.activeElement, button("h"));
  assert.equal(button("solid"), undefined);
  assert.equal(button("linear"), undefined);
  assert.equal(button("glass"), undefined);
  assert.equal(button("start"), undefined);
  assert.equal(button("end"), undefined);
  const ids = picker.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .map((rect) => rect.id);
  assert.ok(!ids.includes("ui-paint-picker-gradient"));
  button("swatch-accent").dispatchEvent(new Event("click"));
  assert.equal(paint().type, "solid");
});

test("Glass is selectable by pointer and keyboard and edits its tint as a single color", (t) => {
  const { picker, pointer, layout, paint, button, changes } = setup(t);
  const glass = descendants(document.body).find(
    (child) => child.id === "editor-paint-picker-glass",
  );
  assert.equal(glass.textContent, "Liquid glass paint");
  assert.equal(glass.attributes.get("aria-pressed"), "false");
  const bounds = layout().glass;
  const point = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  pointer("pointerdown", point);
  pointer("pointerup", point);
  assert.equal(paint().type, "liquid-glass");
  assert.deepEqual(changes[0], { kind: "paintMode", mode: "liquid-glass" });
  assert.equal(glass.attributes.get("aria-pressed"), "true");
  const row = picker.overlay.layers[0];
  assert.equal(row.icons.length, 6);
  assert.equal(row.icons[1].source, iconCatalog["liquid-glass"]);
  assert.ok(
    row.tooltipTargets.some(
      (target) => target.label === "Liquid glass" && target.hovered,
    ),
  );
  assert.ok(
    !picker.overlay.layers[0].rectangles.some(
      (rect) => rect.id === "ui-paint-picker-gradient",
    ),
  );
  const start = descendants(document.body).find(
    (child) => child.id === "editor-paint-picker-start",
  );
  assert.equal(start.hidden, true);
  const alpha = button("a");
  alpha.value = "25";
  alpha.dispatchEvent(new Event("input"));
  assert.equal(paint().type, "liquid-glass");
  assert.equal(paint().color.a, 0.25);
  assert.equal(changes.at(-1).stop, 0);
  const solid = descendants(document.body).find(
    (child) => child.id === "editor-paint-picker-solid",
  );
  solid.dispatchEvent(new Event("click"));
  glass.dispatchEvent(new Event("click"));
  assert.equal(paint().type, "liquid-glass");
});

test("opening an existing glass paint focuses Glass and preserves its optical settings", (t) => {
  const initial = {
    type: "liquid-glass",
    color: { r: 0.8, g: 0.9, b: 1, a: 0.7 },
    lens: { bend: 2, frost: 4 },
  };
  const { button, paint } = setup(t, initial);
  assert.equal(document.activeElement.id, "editor-paint-picker-glass");
  button("swatch-accent").dispatchEvent(new Event("click"));
  assert.deepEqual(paint(), { ...initial, color: themeColor("accent") });
});

test("glass sliders preview pointer and keyboard updates using one set of lens settings", (t) => {
  const initial = { type: "liquid-glass", color: { r: 1, g: 1, b: 1, a: 1 } };
  const { button, paint, layout, pointer, changes, key, closes, surface } =
    setup(t, initial, { idPrefix: "fill", allowImage: true });
  surface.clientWidth = 320;
  surface.clientHeight = 360;
  const bend = button("bend");
  assert.equal(bend.value, "1.7");
  assert.equal(button("classic"), undefined);
  assert.equal(button("lens"), undefined);
  bend.value = "-0.5";
  bend.dispatchEvent(new Event("input"));
  const { bounds } = layout().glassControls.find(
    ({ part }) => part === "depth",
  );
  const point = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  pointer("pointerdown", point);
  pointer("pointerup", { ...point, x: bounds.x + bounds.width + 20 });
  assert.deepEqual(paint().lens, { bend: -0.5, depth: 1 });
  assert.equal(button("depth").value, "1");
  assert.equal(bend.value, "-0.5");
  assert.deepEqual(changes.at(-1), {
    kind: "glassSetting",
    property: "depth",
    value: 1,
  });
  assert.equal(key("Escape", bend).defaultPrevented, true);
  assert.deepEqual(closes, [false]);
});

test("an image fill previews the registered artwork, offers native replacement and can switch to color", (t) => {
  let requests = 0;
  const image = { type: "image", assetId: "cover", opacity: 0.65 };
  const { picker, pointer, layout, button, key, closes, paint } = setup(
    t,
    image,
    { idPrefix: "fill", allowImage: true, chooseImage: () => requests++ },
  );
  assert.equal(document.activeElement, button("image"));
  assert.equal(button("image").attributes.get("aria-pressed"), "true");
  const {
    icons,
    labels,
    tooltipTargets,
    rectangles: rects,
  } = picker.overlay.layers[0];
  const sources = [
    "solid",
    "liquid-glass",
    "image",
    "linear-gradient",
    "radial-gradient",
    "angular-gradient",
    "diamond-gradient",
  ];
  assert.deepEqual(
    icons.map((icon) => icon.source),
    sources.map((id) => iconCatalog[id]),
  );
  assert.equal(tooltipTargets.length, 7);
  assert.equal(tooltipTargets.find((target) => target.focused).label, "Image");
  for (const [i, { anchor, label }] of tooltipTargets.entries()) {
    assert.equal(icons[i].x + icons[i].width / 2, anchor.x + anchor.width / 2);
    assert.equal(
      icons[i].y + icons[i].height / 2,
      anchor.y + anchor.height / 2,
    );
    assert.ok(!labels.some((item) => item.text === label));
  }
  assert.deepEqual(
    rects.find((rect) => rect.id === "ui-paint-picker-image-preview").fill,
    image,
  );
  assert.equal(
    rects.some((rect) => rect.id === "ui-color-picker-sv"),
    false,
  );
  assert.equal(button("h").disabled, true);
  assert.equal(button("swatch-accent").hidden, true);
  const replace = button("replace");
  replace.focus();
  assert.equal(key("Enter", replace).defaultPrevented, false);
  replace.dispatchEvent(new Event("click"));
  assert.equal(requests, 1);
  window.dispatchEvent(new Event("blur"));
  assert.deepEqual(closes, []);
  picker.finishImageChoice();
  const bounds = layout().replace;
  const point = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  pointer("pointerdown", point);
  pointer("pointerup", point);
  assert.equal(requests, 2);
  picker.finishImageChoice();
  button("solid").dispatchEvent(new Event("click"));
  assert.equal(paint().type, "solid");
  assert.equal(button("h").disabled, false);
  assert.equal(button("replace").hidden, true);
  assert.ok(
    picker.overlay.layers[0].rectangles.some(
      (rect) => rect.id === "ui-color-picker-sv",
    ),
  );
});

test("choosing Image defers changing a color fill until import succeeds and keeps failure feedback accessible", (t) => {
  let requests = 0;
  const { picker, button, changes, paint } = setup(t, undefined, {
    idPrefix: "fill",
    allowImage: true,
    chooseImage: () => requests++,
  });
  button("image").dispatchEvent(new Event("click"));
  picker.finishImageChoice();
  picker.showImageStatus("Couldn’t load this image.");
  assert.equal(requests, 1);
  assert.equal(paint().type, "solid");
  assert.deepEqual(changes, []);
  assert.equal(button("image-error").attributes.get("role"), "status");
  assert.equal(button("image-error").textContent, "Couldn’t load this image.");
  assert.ok(
    picker.overlay.layers[0].labels.some(
      ({ text }) => text === "Couldn’t load this image.",
    ),
  );
  button("image").dispatchEvent(new Event("click"));
  assert.equal(button("image-error").textContent, "");
  assert.equal(requests, 2);
});

test("pointer and keyboard image placement update the selected rectangle preview and selection indicators", (t) => {
  const image = { type: "image", assetId: "art", opacity: 0.8 };
  const edits = [];
  const imageBounds = { width: 300, height: 100, cornerRadius: 12 };
  const { picker, paint, layout, pointer, button } = setup(t, image, {
    idPrefix: "fill",
    allowImage: true,
    imageBounds,
    chooseImage() {},
    changeImagePlacement(change, current) {
      edits.push(change);
      return change.kind === "imageFit"
        ? { ...current, fit: change.fit }
        : { ...current, position: change.position };
    },
  });
  const isPressed = (id) =>
    button(id).attributes.get("aria-pressed") === "true";
  const rect = (suffix) =>
    picker.overlay.layers[0].rectangles.find(
      (rect) => rect.id === `ui-paint-picker-${suffix}`,
    );
  const preview = rect("image-preview"),
    area = layout().preview;
  assert.equal(preview.width / preview.height, 3);
  assert.equal(
    preview.cornerRadius,
    (imageBounds.cornerRadius * preview.width) / imageBounds.width,
  );
  assert.equal(preview.x + preview.width / 2, area.x + area.width / 2);
  assert.equal(preview.y + preview.height / 2, area.y + area.height / 2);
  assert.equal(isPressed("cover"), true);
  assert.equal(isPressed("position-center"), true);
  assert.equal(button("position-center").tabIndex, 0);
  assert.equal(button("position-bottom-right").tabIndex, -1);
  for (const choice of ["contain", "position-bottom-right"]) {
    const { bounds } = layout().placement.controls.find(
      ({ part }) => part === choice,
    );
    const point = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    };
    pointer("pointerdown", point);
    pointer("pointerup", point);
    assert.equal(isPressed(choice), true);
    assert.deepEqual(rect(choice).fill.color, themeColor("accent"));
  }
  const expected = { ...image, fit: "contain", position: { x: 1, y: 1 } };
  assert.deepEqual(paint(), expected);
  assert.deepEqual(rect("image-preview").fill, expected);
  assert.equal(button("position-bottom-right").tabIndex, 0);
  assert.equal(button("position-center").tabIndex, -1);
  const arrow = Object.assign(new Event("keydown", { cancelable: true }), {
    key: "ArrowUp",
  });
  button("position-bottom-right").dispatchEvent(arrow);
  assert.equal(arrow.defaultPrevented, true);
  assert.equal(document.activeElement, button("position-right"));
  assert.equal(isPressed("position-right"), true);
  button("position-right").dispatchEvent(new Event("click"));
  assert.deepEqual(edits, [
    { kind: "imageFit", fit: "contain" },
    { kind: "imagePosition", position: { x: 1, y: 1 } },
    { kind: "imagePosition", position: { x: 1, y: 0.5 } },
  ]);
  button("solid").dispatchEvent(new Event("click"));
  assert.equal(button("contain").hidden, true);
  assert.equal(button("position-right").disabled, true);
  assert.equal(rect("alignment-grid"), undefined);
});
