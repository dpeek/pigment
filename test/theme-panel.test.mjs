import test from "node:test";
import assert from "node:assert/strict";
import { setMaxListeners } from "node:events";
const { createThemePanel } = await import("../src/ui/theme-panel.ts");
const { createMotion } = await import("../src/core/motion.ts");
const { snapshotTheme, restoreTheme, resetTheme, themeColor } =
  await import("../src/theme.ts");
const { snapshotMetrics, restoreMetrics, resetMetrics, uiMetrics } =
  await import("../src/ui/metrics.ts");
const {
  snapshotTypography,
  restoreTypography,
  resetTypography,
  typographySettings,
} = await import("../src/ui/typography.ts");

class ElementStub extends EventTarget {
  constructor(tagName = "section") {
    super();
    this.tagName = tagName;
    this.style = {
      setProperty(name, value) {
        this[name] = value;
      },
    };
    this.dataset = {};
    this.children = [];
    this.attributes = new Map();
    this.captures = new Set();
    this.clientWidth = 1000;
    this.clientHeight = 800;
    this.scrollTop = 0;
  }
  append(...children) {
    for (const child of children) {
      child.remove();
      child.parent = this;
      this.children.push(child);
    }
  }
  remove() {
    if (this.parent)
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  matches(selector) {
    return (
      selector === ":focus-visible" &&
      this.tagName === "input" &&
      this === document.activeElement
    );
  }
  contains(element) {
    return (
      element === this || this.children.some((child) => child.contains(element))
    );
  }
  closest(selector) {
    const match = selector
      .split(",")
      .some((part) =>
        part.startsWith("#")
          ? this.id === part.slice(1)
          : part === "[data-theme-panel]"
            ? this.dataset.themePanel !== undefined
            : part === "[data-paint-choice]"
              ? this.dataset.paintChoice !== undefined
              : this.tagName === part,
      );
    return match ? this : (this.parent?.closest(selector) ?? null);
  }
  focus() {
    if (document.activeElement !== this) document.activeElement?.blur();
    document.activeElement = this;
    this.dispatchEvent(new Event("focus"));
  }
  select() {}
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
    this.dispatchEvent(
      Object.assign(new Event("lostpointercapture"), { pointerId: id }),
    );
  }
}
const descendants = (element) =>
  element.children.flatMap((child) => [child, ...descendants(child)]);
function setup(t, motion) {
  setMaxListeners(1000);
  const body = new ElementStub("body");
  const globals = {
    Element: ElementStub,
    window: new EventTarget(),
    OffscreenCanvas: class {
      getContext() {
        return {
          measureText(text) {
            const size = Number(/([\d.]+)px/.exec(this.font)[1]);
            return {
              width: (text.length * size) / 2,
              actualBoundingBoxAscent: size * 0.7,
            };
          },
        };
      }
    },
    document: {
      body,
      createElement: (tag) => new ElementStub(tag),
      getElementById: (id) =>
        descendants(body).find((element) => element.id === id),
    },
  };
  const old = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  Object.assign(globalThis, globals);
  const originals = {
    colors: snapshotTheme(),
    metrics: snapshotMetrics(),
    typography: snapshotTypography(),
  };
  resetTheme();
  resetMetrics();
  resetTypography();
  const baseline = {
    colors: snapshotTheme(),
    metrics: snapshotMetrics(),
    typography: snapshotTypography(),
  };
  const surface = new ElementStub();
  surface.id = "theme-panel";
  body.append(surface);
  const panel = createThemePanel(surface, motion);
  panel.setActive(true);
  const element = (id) => document.getElementById(id);
  const click = (id) => {
    const target = element(id);
    assert.ok(target && !target.disabled, id);
    target.dispatchEvent(new Event("click"));
  };
  const draft = (id, value) => {
    const input = element(id);
    input.value = String(value);
    input.dispatchEvent(new Event("input"));
  };
  const key = (target, key, extra = {}) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      key,
      isComposing: false,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      ...extra,
    });
    target.dispatchEvent(event);
    return event;
  };
  const pointer = (target, type, x, y, extra = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      isPrimary: true,
      pointerId: 1,
      ...extra,
    });
    target.dispatchEvent(event);
    return event;
  };
  t.after(() => {
    panel.destroy();
    restoreTheme(originals.colors);
    restoreMetrics(originals.metrics);
    restoreTypography(originals.typography);
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { panel, surface, element, click, draft, key, pointer, baseline };
}

test("the Scale select animates its hover fill and releases it when clipped", (t) => {
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 0,
  );
  const { panel, surface, pointer } = setup(t, motion);
  surface.clientHeight = 1400;
  const field = () =>
    panel.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "theme-scale");
  const bounds = field(),
    rest = themeColor("field-background");
  assert.deepEqual(bounds.fill.color, rest);
  pointer(surface, "pointermove", bounds.x + 10, bounds.y + 10);
  assert.deepEqual(field().fill.color, rest);
  motion.sample(30);
  assert.ok(
    field().fill.color.r > rest.r &&
      field().fill.color.r < themeColor("hover").r,
  );
  pointer(surface, "pointermove", 0, 0);
  field();
  surface.clientHeight = 400;
  assert.equal(field(), undefined);
  const afterClip = requests;
  motion.sample(40);
  assert.equal(requests, afterClip);
  surface.clientHeight = 1400;
  assert.deepEqual(field().fill.color, rest);
});

test("theme sections reveal full-size fields and move the following header and its hit area together", (t) => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const { panel, surface, element, click, pointer } = setup(t, motion);
  surface.clientHeight = 1600;
  const section = element("theme-spacing"),
    body = element("theme-spacing-content");
  const first = "theme-metric-controlRadius",
    second = "theme-metric-listItemRadius";
  const layers = () => panel.overlay.layers;
  const layer = (id) =>
    layers().find((part) => part.rectangles.some((item) => item.id === id));
  const rect = (id) => layer(id).rectangles.find((item) => item.id === id);
  const viewport = surface.children[0];
  const fullY = rect("theme-typography").y;
  const secondRow = rect(second);
  assert.ok(rect(section.id).height > parseFloat(section.style.height));
  assert.equal(rect(section.id).y + rect(section.id).height + 8, fullY);
  const currentLayers = layers();
  const indexOf = (id) =>
    currentLayers.findIndex((layer) =>
      layer.rectangles.some((rect) => rect.id === id),
    );
  assert.ok(
    indexOf(section.id) < indexOf(second),
    "the section surface paints behind its controls",
  );

  click(section.id);
  assert.equal(body.hidden, true);
  assert.equal(rect("theme-typography").y, fullY);
  motion.sample((now = 56));
  const closingY = rect("theme-typography").y;
  const closingClip = layer(second).clip;
  assert.ok(
    closingY < fullY && closingY > rect(section.id).y + rect(section.id).height,
  );
  assert.equal(rect(section.id).y + rect(section.id).height + 8, closingY);
  assert.equal(
    parseFloat(element("theme-typography").style.top) +
      parseFloat(viewport.style.top),
    closingY + 2,
  );
  assert.equal(rect(second).height, secondRow.height);
  assert.equal(rect(second).y, secondRow.y);
  assert.ok(
    closingClip.y + closingClip.height > secondRow.y &&
      closingClip.y + closingClip.height < secondRow.y + secondRow.height,
  );
  const press = (row, y) => pointer(surface, "pointerdown", row.x + 5, y);
  press(rect(first), rect(first).y + 5);
  assert.equal(
    surface.captures.size,
    0,
    "the closing body has released input ownership",
  );
  click(section.id);
  assert.equal(body.hidden, false);
  assert.equal(rect("theme-typography").y, closingY);
  press(secondRow, closingClip.y + closingClip.height + 2);
  assert.equal(
    surface.captures.size,
    0,
    "the unrevealed slice cannot capture input",
  );
  motion.sample((now += 40));
  assert.ok(
    rect("theme-typography").y > closingY && rect("theme-typography").y < fullY,
  );
  motion.setReducedMotion(true);
  assert.equal(rect("theme-typography").y, fullY);
  click(section.id);
  assert.equal(layer(second), undefined);
  assert.equal(rect(section.id).height, parseFloat(section.style.height) + 4);
  const afterClose = requests;
  motion.sample((now += 140));
  assert.equal(requests, afterClose);
});

test("numeric field hover moves between rows and pressing preserves native editing feedback", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { panel, surface, element, click, pointer, draft } = setup(t, motion);
  click("theme-colors");
  const rect = (id) =>
    panel.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === id);
  const first = "theme-metric-controlRadius",
    second = "theme-metric-listItemRadius";
  function point(type, id) {
    const row = rect(id);
    pointer(surface, type, row.x + 5, row.y + row.height / 2);
  }
  point("pointermove", second);
  rect(second);
  motion.sample((now += 110));
  assert.deepEqual(rect(second).fill.color, themeColor("hover"));
  point("pointermove", first);
  rect(first);
  motion.sample((now += 110));
  assert.deepEqual(rect(first).fill.color, themeColor("hover"));
  assert.deepEqual(rect(second).fill.color, themeColor("field-background"));
  point("pointerdown", first);
  assert.deepEqual(rect(first).fill.color, themeColor("hover"));
  motion.sample((now += 60));
  assert.deepEqual(rect(first).fill.color, themeColor("pressed"));
  point("pointerup", first);
  assert.equal(element(first).dataset.editing, "true");
  assert.equal(rect(first).shadow, "focus");
  assert.equal(rect(first).stroke, undefined);
  draft(first, "-");
  assert.equal(element(first).attributes.get("aria-invalid"), "true");
  assert.equal(rect(first).shadow, "invalid");
  assert.equal(rect(first).stroke, undefined);
  draft(first, "4");
  assert.equal(element(first).attributes.get("aria-invalid"), "false");
  assert.equal(rect(first).shadow, "focus");
  motion.sample((now += 110));
  assert.deepEqual(rect(first).fill.color, themeColor("hover"));
  element(first).blur();
  assert.equal(rect(first).shadow, undefined);
});

test("theme color rows animate their background while displaying the exact token", (t) => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const { panel, element } = setup(t, motion);
  const rect = (id) =>
    panel.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === id);
  const button = element("theme-color-accent");
  const background = () => rect("theme-color-row-accent").fill.color;
  assert.deepEqual(background(), themeColor("surface"));
  button.dispatchEvent(new Event("pointerenter"));
  background();
  motion.sample((now = 40));
  const mid = background();
  assert.notDeepEqual(mid, themeColor("hover"));
  assert.notDeepEqual(mid, themeColor("surface"));
  assert.deepEqual(
    rect("theme-color-swatch-accent").fill.color,
    themeColor("accent"),
  );
  panel.setActive(false);
  const afterHide = requests;
  motion.sample((now = 60));
  assert.equal(requests, afterHide);
});

test("the panel persists committed theme edits, undo, redo and reset while drafts stay local", (t) => {
  const { panel, element, click, draft, key, baseline } = setup(t);
  const entries = new Map();
  window.localStorage = {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
  const saved = () =>
    JSON.parse(window.localStorage.getItem("pigment.theme.overrides"));
  click("theme-color-accent");
  draft("theme-color-picker-h", 0);
  draft("theme-color-picker-s", 50);
  const color = { ...themeColor("accent") };
  assert.notDeepEqual(color, baseline.colors.accent);
  assert.equal(saved(), null);
  click("theme-color-picker-done");
  const colorOverride = { colors: { accent: color } };
  assert.deepEqual(saved(), colorOverride);
  const input = element("theme-metric-contentGapEm");
  input.focus();
  assert.equal(input.attributes.get("aria-label"), "Icon / label gap");
  assert.equal(
    input.attributes.get("aria-description"),
    "One em equals the font size of the control.",
  );
  draft(input.id, 0.25);
  key(input, "Escape");
  assert.deepEqual(saved(), colorOverride);
  input.focus();
  draft(input.id, 1.5);
  draft(input.id, 1.83);
  assert.equal(uiMetrics.contentGapEm, 1.83);
  assert.deepEqual(saved(), colorOverride);
  key(input, "Enter");
  const bothOverrides = { ...colorOverride, metrics: { contentGapEm: 1.83 } };
  assert.deepEqual(saved(), bothOverrides);
  panel.perform("undo");
  assert.equal(uiMetrics.contentGapEm, baseline.metrics.contentGapEm);
  assert.deepEqual(themeColor("accent"), color);
  assert.deepEqual(saved(), colorOverride);
  panel.perform("undo");
  assert.deepEqual(snapshotTheme(), baseline.colors);
  assert.equal(saved(), null);
  panel.perform("redo");
  panel.perform("redo");
  assert.equal(uiMetrics.contentGapEm, 1.83);
  assert.deepEqual(saved(), bothOverrides);
  panel.perform("reset");
  assert.deepEqual(snapshotTheme(), baseline.colors);
  assert.deepEqual(snapshotMetrics(), baseline.metrics);
  assert.equal(saved(), null);
  panel.perform("undo");
  assert.equal(uiMetrics.contentGapEm, 1.83);
  assert.deepEqual(themeColor("accent"), color);
  assert.deepEqual(saved(), bothOverrides);
  assert.ok(panel.overlay.layers.length > 0);
});

test("Escape cancels a preview without hiding the persistent panel or recording history", (t) => {
  const { panel, surface, element, click, draft, key, baseline } = setup(t);
  click("theme-color-accent");
  draft("theme-color-picker-h", 60);
  key(window, "Escape");
  assert.equal(surface.hidden, false);
  assert.deepEqual(snapshotTheme(), baseline.colors);
  assert.equal(panel.canPerform("undo"), false);
  const input = element("theme-metric-controlPaddingYEm");
  input.focus();
  draft(input.id, 1.33);
  key(input, "Escape");
  assert.equal(uiMetrics.controlPaddingYEm, baseline.metrics.controlPaddingYEm);
  assert.equal(surface.hidden, false);
  assert.equal(panel.canPerform("undo"), false);
  key(surface, "Escape");
  assert.equal(surface.hidden, false);
  assert.equal(surface.inert, false);
  assert.equal(input.hidden, false);
  assert.equal(panel.occluders.length, 2);
  assert.equal(element("theme-close"), undefined);
});

test("padding fields scrub in hundredths of an em and resize the typography controls", (t) => {
  const { panel, surface, element, click, pointer } = setup(t);
  const rect = (id) =>
    panel.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === id);
  click("theme-colors");
  const before = rect("theme-scale");
  const input = element("theme-metric-controlPaddingYEm");
  assert.equal(input.value, "0.67");
  assert.match(input.attributes.get("aria-description"), /font size/);
  const row = rect(input.id),
    x = row.x + row.width - 5,
    y = row.y + row.height / 2;
  pointer(surface, "pointerdown", x, y);
  assert.equal(rect(input.id).stroke.paint.color, themeColor("accent"));
  pointer(surface, "pointermove", x + 50, y);
  pointer(surface, "pointerup", x + 50, y);
  assert.equal(uiMetrics.controlPaddingYEm, 1.17);
  const after = rect("theme-scale");
  assert.equal(after.height, before.height + 12);
  const baseSize = rect("theme-base-size");
  assert.ok(baseSize.y + baseSize.height < after.y);
});

test("theme controls retain the editor panel inset while standalone labels stay padded", (t) => {
  const { panel, surface, element, draft, key } = setup(t);
  surface.clientHeight = 1400;
  const input = element("theme-metric-controlPaddingXEm");
  for (const padding of [0, 1.4]) {
    input.focus();
    draft(input.id, padding);
    key(input, "Enter");
    const { layers } = panel.overlay;
    const layer = (id) =>
      layers.find(({ rectangles }) =>
        rectangles.some((rect) => rect.id === id),
      );
    const rect = (id) => layer(id).rectangles.find((item) => item.id === id);
    const label = (text) =>
      layers.flatMap(({ labels }) => labels).find((item) => item.text === text);
    const right = (bounds) => bounds.x + bounds.width;
    const spacing = rect("theme-spacing-header"),
      typography = rect("theme-typography-header"),
      colors = rect("theme-colors-header");
    for (const name of ["spacing", "typography", "colors"]) {
      const panel = rect(`theme-${name}`),
        header = rect(`theme-${name}-header`);
      assert.equal(header.x, panel.x + 2);
      assert.equal(header.y, panel.y + 2);
      assert.equal(header.width, panel.width - 4);
      assert.equal(
        parseFloat(element(`theme-${name}`).style.height),
        header.height,
      );
    }
    assert.equal(label("Control radius").x, spacing.x + 8);
    assert.equal(right(rect("theme-metric-controlRadius")), right(spacing));
    const bottom = (bounds) => bounds.y + bounds.height;
    assert.equal(
      bottom(rect("theme-metric-toolbarRadius")),
      bottom(rect("theme-spacing")) - 2,
    );
    assert.equal(
      bottom(rect("theme-scale")),
      bottom(rect("theme-typography")) - 2,
    );
    for (const name of ["Base font size", "Scale"])
      assert.equal(label(name).x, typography.x + 8);
    for (const id of ["theme-base-size", "theme-scale"]) {
      assert.equal(right(rect(id)), right(typography));
    }
    const colorRow = rect("theme-color-row-surface");
    assert.equal(colorRow.x, colors.x);
    assert.equal(right(colorRow), right(colors));
    const colorButton = element("theme-color-surface");
    assert.equal(colorButton.style.left, "0px");
    assert.equal(element("theme-colors-content").style.left, "2px");
    assert.equal(colorButton.style.width, `${colorRow.width}px`);
  }
});

test("typography previews live, cancels invalid edits and shares undoable theme history", (t) => {
  const { panel, surface, element, click, draft, key, baseline } = setup(t);
  const spacing = element("theme-metric-controlPaddingXEm");
  spacing.focus();
  draft(spacing.id, 1.5);
  key(spacing, "Enter");
  const input = element("theme-base-size");
  assert.equal(input.hidden, false);
  assert.equal(input.attributes.get("aria-label"), "Base font size");
  input.focus();
  draft(input.id, 20);
  draft(input.id, 28);
  assert.equal(typographySettings.baseSize, 28);
  const header = panel.overlay.layers.find((layer) =>
    layer.rectangles.some((rect) => rect.id === "theme-typography-header"),
  );
  assert.deepEqual(
    header.icons.map((icon) => icon.width),
    [16, 16],
    "both header icons use the compact inspector sizing",
  );
  key(input, "Escape");
  assert.deepEqual(snapshotTypography(), baseline.typography);
  input.focus();
  draft(input.id, 100);
  assert.equal(input.attributes.get("aria-invalid"), "true");
  assert.deepEqual(snapshotTypography(), baseline.typography);
  key(input, "Escape");
  input.focus();
  draft(input.id, 28);
  key(input, "Enter");
  const scale = element("theme-scale");
  assert.equal(scale.attributes.get("role"), "combobox");
  assert.equal(scale.attributes.get("aria-label"), "Scale");
  assert.equal(scale.textContent, "Standard");
  scale.focus();
  key(window, "End");
  key(window, "Enter");
  assert.equal(scale.textContent, "Subtle");
  assert.equal(
    element("theme-scale-option-1").attributes.get("aria-selected"),
    "true",
  );
  assert.equal(
    element("theme-scale-option-0").attributes.get("aria-selected"),
    "false",
  );
  const changedTypography = {
    ...baseline.typography,
    baseSize: 28,
    interval: "subtle",
  };
  assert.deepEqual(snapshotTypography(), changedTypography);
  const labels = () => panel.overlay.layers.flatMap((layer) => layer.labels);
  assert.ok(labels().some((label) => label.text === "Typography"));
  surface.clientWidth = 150;
  click("theme-typography");
  assert.ok(labels().some((label) => label.text.endsWith("…")));
  panel.perform("reset");
  assert.deepEqual(snapshotTypography(), baseline.typography);
  assert.equal(uiMetrics.controlPaddingXEm, baseline.metrics.controlPaddingXEm);
  panel.perform("undo");
  assert.deepEqual(snapshotTypography(), changedTypography);
  assert.equal(uiMetrics.controlPaddingXEm, 1.5);
  panel.perform("undo");
  assert.equal(typographySettings.interval, "standard");
  panel.perform("undo");
  assert.deepEqual(snapshotTypography(), baseline.typography);
  panel.perform("undo");
  assert.equal(uiMetrics.controlPaddingXEm, baseline.metrics.controlPaddingXEm);
  panel.perform("redo");
  panel.perform("redo");
  panel.perform("redo");
  assert.deepEqual(snapshotTypography(), changedTypography);
  click("theme-typography");
  assert.equal(input.hidden, true);
  assert.equal(element("theme-typography-content").hidden, true);
});

test("the Scale menu in the compact Typography popover accepts pointer selection and closes on Escape", (t) => {
  const { panel, surface, element, click, key, pointer } = setup(t);
  surface.clientWidth = 390;
  surface.clientHeight = 350;
  const rect = (id) =>
    panel.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === id);
  const tap = (id) => {
    const { x, y, width, height } = rect(id);
    pointer(surface, "pointerdown", x + width / 2, y + height / 2);
    pointer(surface, "pointerup", x + width / 2, y + height / 2);
  };
  void panel.overlay;
  click("theme-typography");
  const scale = element("theme-scale");
  scale.focus();
  key(window, "End");
  key(window, "Escape");
  assert.equal(scale.value, "standard");
  assert.equal(scale.attributes.get("aria-expanded"), "false");
  assert.equal(
    element("theme-typography").attributes.get("aria-expanded"),
    "true",
  );
  tap("theme-scale");
  tap("theme-scale-row-1");
  assert.equal(typographySettings.interval, "subtle");
  assert.equal(scale.attributes.get("aria-expanded"), "false");
  assert.equal(element("theme-typography-content").hidden, false);
});

test("theme typography keeps its scale selector and uses the default font families", (t) => {
  const { panel, element, click, key, baseline } = setup(t);
  for (const id of [
    "theme-body-family",
    "theme-heading-family",
    "theme-mono-family",
  ])
    assert.equal(element(id), undefined);
  const scale = element("theme-scale");
  assert.equal(scale.attributes.get("role"), "combobox");
  assert.equal(scale.attributes.get("aria-haspopup"), "listbox");
  scale.focus();
  key(window, "End");
  key(window, "Escape");
  assert.deepEqual(snapshotTypography(), baseline.typography);
  click(scale.id);
  key(window, "End");
  key(window, "Enter");
  assert.equal(typographySettings.interval, "subtle");
  assert.equal(panel.canPerform("reset"), true);
  const changed = snapshotTypography();
  panel.perform("reset");
  assert.deepEqual(snapshotTypography(), baseline.typography);
  panel.perform("undo");
  assert.deepEqual(snapshotTypography(), changed);
  panel.perform("undo");
  assert.equal(scale.value, baseline.typography.interval);
  panel.perform("redo");
  assert.equal(scale.value, "subtle");
  click(scale.id);
  panel.setActive(false);
  assert.equal(scale.attributes.get("aria-expanded"), "false");
  assert.equal(scale.hidden, true);
  assert.equal(scale.disabled, true);
});

test("focusing the offscreen scale reveals it and places the menu above a short inspector", (t) => {
  const { panel, surface, element, click, pointer } = setup(t);
  surface.clientWidth = 640;
  surface.clientHeight = 480;
  const scale = element("theme-scale");
  scale.focus();
  click(scale.id);
  assert.ok(Number(surface.dataset.scrollOffset) > 0);
  const rects = panel.overlay.layers.flatMap((layer) => layer.rectangles);
  const trigger = rects.find((rect) => rect.id === scale.id);
  const popup = rects.find((rect) => rect.id === scale.id + "-select-popup");
  const viewport = surface.children[0];
  const top = parseFloat(viewport.style.top),
    bottom = top + parseFloat(viewport.style.height);
  assert.ok(
    trigger.y >= top && trigger.y + trigger.height <= bottom,
    "focus reveals the entire native field in the scroll viewport",
  );
  assert.equal(bottom, surface.clientHeight);
  const triggerLayer = panel.overlay.layers.find((layer) =>
    layer.rectangles.some((rect) => rect.id === scale.id),
  );
  assert.ok(
    triggerLayer.clip.y >= top &&
      triggerLayer.clip.y + triggerLayer.clip.height <= bottom,
  );
  assert.ok(
    trigger.y >= triggerLayer.clip.y &&
      trigger.y + trigger.height <=
        triggerLayer.clip.y + triggerLayer.clip.height,
    "the GPU clip reveals the same complete field as the native control",
  );
  assert.ok(popup.y + popup.height < trigger.y);
  assert.deepEqual(panel.occluders.at(-1), {
    x: popup.x,
    y: popup.y,
    width: popup.width,
    height: popup.height,
  });
  const underlyingPanels = panel.occluders.slice(0, -1);
  const option = rects.find((rect) => rect.id === scale.id + "-row-1");
  const x = option.x + option.width / 2,
    y = option.y + option.height / 2;
  pointer(surface, "pointerdown", x, y);
  pointer(surface, "pointerup", x, y);
  assert.equal(typographySettings.interval, "subtle");
  assert.deepEqual(
    panel.occluders,
    underlyingPanels,
    "closing the menu removes only its popup occluder",
  );
});

test("outside pointer commits popup, and screen changes preserve metric and color history", (t) => {
  const { panel, surface, element, click, draft, pointer, baseline } = setup(t);
  click("theme-color-surface");
  draft("theme-color-picker-v", 60);
  const color = { ...themeColor("surface") };
  pointer(window, "pointerdown", 100, 700);
  assert.equal(element("theme-color-picker").hidden, true);
  assert.equal(panel.occluders.length, 2);
  assert.deepEqual(themeColor("surface"), color);
  const input = element("theme-metric-toolbarGap");
  input.focus();
  draft(input.id, 12);
  panel.setActive(false);
  assert.equal(uiMetrics.toolbarGap, 12);
  assert.equal(surface.hidden, true);
  assert.equal(surface.inert, true);
  assert.equal(input.hidden, true);
  assert.equal(input.disabled, true);
  assert.deepEqual(panel.occluders, []);
  assert.deepEqual(panel.overlay, { rectangles: [], labels: [], icons: [] });
  panel.setActive(true);
  panel.perform("undo");
  assert.equal(uiMetrics.toolbarGap, baseline.metrics.toolbarGap);
  panel.perform("undo");
  assert.deepEqual(snapshotTheme(), baseline.colors);
  assert.equal(panel.canPerform("undo"), false);
});

test("floating panels leave the canvas visible around their surfaces and stay anchored after resizing", (t) => {
  const { panel, surface, pointer, element, click } = setup(t);
  const before = panel.occluders[0];
  assert.deepEqual(before, { x: 708, y: 16, width: 276, height: 428 });
  const hit = surface.children[0];
  assert.deepEqual(
    [hit.style.left, hit.style.top, hit.style.width, hit.style.height],
    ["708px", "0px", "292px", "800px"],
  );
  assert.equal(
    before.y - parseFloat(hit.style.top),
    16,
    "the first panel has padding inside the full-height scroll viewport",
  );
  assert.equal(
    surface.clientWidth - before.x - before.width,
    before.y,
    "the right margin matches the top padding",
  );
  assert.equal(
    panel.occluders[1].y - before.y - before.height,
    8,
    "panel gaps leave the preview unoccluded",
  );
  const painted = (id) =>
    panel.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === id);
  const surfaceLayer = panel.overlay.layers.find((layer) =>
    layer.rectangles.some(({ id }) => id === "theme-colors"),
  );
  const panelSurface = surfaceLayer.rectangles.find(
    ({ id }) => id === "theme-colors",
  );
  assert.equal(panelSurface.shadow, "panel");
  assert.equal(panelSurface.cornerRadius, 10);
  assert.equal(surfaceLayer.clip.y, 0);
  assert.equal(
    surfaceLayer.clip.height,
    surface.clientHeight,
    "GPU panel shadows use the full native scroll height",
  );
  pointer(surface, "pointerdown", before.x + 30, before.y + 20);
  pointer(surface, "pointermove", -1000, 500);
  assert.deepEqual(panel.occluders[0], before);
  assert.equal(surface.captures.size, 0);
  const scrollbar = painted("theme-scrollbar");
  assert.ok(
    scrollbar.x >= before.x + before.width &&
      scrollbar.x + scrollbar.width <= surface.clientWidth,
    "the scrollbar uses the existing outer margin",
  );
  assert.equal(hit.style.scrollbarWidth, "none");
  const track = element("theme-scrollbar-hit");
  const x = scrollbar.x + scrollbar.width / 2,
    y = scrollbar.y + scrollbar.height / 2;
  pointer(track, "pointerdown", x, y);
  assert.equal(track.hasPointerCapture(1), true);
  pointer(track, "pointermove", x, y + 100);
  pointer(track, "pointerup", x, y + 100);
  assert.equal(track.hasPointerCapture(1), false);
  assert.ok(
    hit.scrollTop > 0,
    "dragging the Pigment thumb scrolls its native content",
  );
  hit.scrollTop = 0;
  for (const section of ["colors", "spacing", "typography"])
    click(`theme-${section}`);
  assert.equal(painted("theme-scrollbar"), undefined);
  for (const section of ["colors", "spacing", "typography"]) {
    assert.equal(
      painted(`theme-${section}`).width,
      before.width,
      "removing overflow does not change the panel width",
    );
    assert.equal(
      parseFloat(element(`theme-${section}`).style.width),
      before.width - 4,
      "the native header keeps the same inset within the GPU panel",
    );
  }
  assert.equal(hit.style.width, "292px");
  for (const section of ["colors", "spacing", "typography"])
    click(`theme-${section}`);
  assert.deepEqual(
    panel.occluders[0],
    before,
    "reopening the stack restores scrolling without shifting the panels",
  );
  assert.ok(painted("theme-scrollbar"));
  surface.clientWidth = 640;
  surface.clientHeight = 480;
  const labels = panel.overlay.layers.flatMap((layer) =>
    layer.labels.map((label) => label.text),
  );
  assert.ok(labels.includes("Colors"));
  assert.ok(!labels.includes("Theme"));
  assert.deepEqual(panel.occluders[0], {
    x: 348,
    y: 16,
    width: 276,
    height: 428,
  });
  assert.deepEqual(
    [hit.style.left, hit.style.top, hit.style.width, hit.style.height],
    ["348px", "0px", "292px", "480px"],
  );
  const wheel = Object.assign(new Event("wheel", { cancelable: true }), {
    deltaY: 60,
    deltaMode: 0,
  });
  surface.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented, true);
});

test("compact theme sections keep the icon rail fixed and show color rows in an adjacent popover", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { panel, surface, element, click } = setup(t, motion);
  surface.clientWidth = 390;
  const layer = (id) =>
    panel.overlay.layers.find((part) =>
      part.rectangles.some((rect) => rect.id === id),
    );
  const rect = (id) => layer(id).rectangles.find((rect) => rect.id === id);
  const trigger = element("theme-colors"),
    viewport = surface.children[0];
  assert.equal(panel.occluders.length, 3);
  for (const id of ["colors", "spacing", "typography"]) {
    const collapsed = rect(`theme-${id}`);
    assert.equal(collapsed.width, collapsed.height);
    assert.equal(collapsed.x + collapsed.width, 382);
    assert.equal(
      element(`theme-${id}`).attributes.get("aria-expanded"),
      "false",
    );
    assert.equal(layer(`theme-${id}-header`).icons.length, 1);
  }
  const closed = rect("theme-colors");
  const lastTrigger = rect("theme-typography");
  assert.deepEqual(
    ["left", "top", "width", "height"].map((key) =>
      parseFloat(viewport.style[key]),
    ),
    [
      closed.x,
      closed.y,
      closed.width,
      lastTrigger.y + lastTrigger.height - closed.y,
    ],
    "the native scroll viewport occupies only the three theme triggers",
  );
  assert.equal(
    parseFloat(trigger.style.left) + parseFloat(viewport.style.left),
    closed.x + 2,
  );
  assert.equal(parseFloat(trigger.style.width), closed.width - 4);
  click(trigger.id);
  motion.sample((now = 50));
  assert.deepEqual(rect(trigger.id), closed);
  const popup = rect(trigger.id + "-popover"),
    rowId = "theme-color-row-surface";
  assert.ok(popup.x + popup.width <= closed.x - 8);
  const clip = layer(rowId).clip,
    row = rect(rowId),
    body = element("theme-colors-content");
  assert.equal(row.x, popup.x + 2);
  assert.equal(clip.x, row.x);
  assert.equal(
    parseFloat(body.style.left) +
      parseFloat(element("theme-color-surface").style.left),
    row.x,
  );
  assert.ok(
    body.parent === surface,
    "the popup rows are outside the rail’s native scroll viewport",
  );
  click("theme-color-surface");
  assert.equal(element("theme-color-picker").hidden, false);
  click("theme-spacing");
  assert.equal(trigger.attributes.get("aria-expanded"), "false");
  assert.equal(element("theme-color-picker").hidden, true);
  assert.equal(layer(trigger.id + "-popover"), undefined);
  assert.ok(rect("theme-spacing-popover"));
});

test("activating the sidebar never steals keyboard focus and deactivation releases a numeric scrub", (t) => {
  const { panel, surface, element, click, pointer } = setup(t);
  assert.equal(document.activeElement, undefined);
  const input = element("theme-metric-controlPaddingXEm");
  input.focus();
  panel.setActive(true);
  assert.equal(document.activeElement, input);
  panel.finishEditing();
  const row = panel.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === "theme-metric-controlPaddingXEm");
  assert.ok(row);
  pointer(
    surface,
    "pointerdown",
    row.x + row.width - 5,
    row.y + row.height / 2,
  );
  assert.equal(surface.captures.size, 1);
  panel.setActive(false);
  assert.equal(surface.captures.size, 0);
  assert.equal(input.disabled, true);
  assert.equal(input.hidden, true);
});

test("a short theme popover scrolls its body without moving the trigger rail", (t) => {
  const { panel, surface, element, click, key } = setup(t);
  surface.clientWidth = 390;
  surface.clientHeight = 330;
  void panel.overlay;
  click("theme-colors");
  const rect = (id) =>
    panel.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((row) => row.id === id);
  const body = element("theme-colors-content");
  const header = rect("theme-colors"),
    next = rect("theme-spacing");
  const top = rect("theme-color-row-canvas-background").y;
  key(surface, "End");
  assert.ok(body.scrollTop > 0);
  assert.deepEqual(rect("theme-colors"), header);
  assert.deepEqual(rect("theme-spacing"), next);
  assert.equal(
    rect("theme-color-row-canvas-background").y,
    top - body.scrollTop,
  );
  const last = rect("theme-color-row-border");
  assert.equal(
    last.y + last.height,
    parseFloat(body.style.top) + parseFloat(body.style.height),
  );
  key(surface, "Home");
  assert.equal(body.scrollTop, 0);
  assert.equal(rect("theme-color-row-canvas-background").y, top);
});

test("a touch that dismisses the picker consumes its synthesized click", (t) => {
  const { panel, surface, element, click, pointer } = setup(t);
  click("theme-color-border");
  const done = panel.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === "ui-color-picker-done");
  const x = done.x + done.width / 2,
    y = done.y + done.height / 2;
  pointer(surface, "pointerdown", x, y, { pointerType: "touch" });
  pointer(surface, "pointerup", x, y, { pointerType: "touch" });
  assert.equal(element("theme-color-picker").hidden, true);
  const tapClick = () =>
    Object.assign(new Event("click", { cancelable: true }), { detail: 1 });
  assert.equal(window.dispatchEvent(tapClick()), false);
  assert.equal(
    window.dispatchEvent(tapClick()),
    true,
    "later clicks still work",
  );
});

test("all three sections open independently and collapsing a section finishes its current edit", (t) => {
  const { panel, element, click, draft, baseline } = setup(t);
  const sections = ["colors", "spacing", "typography"].map((key) =>
    element(`theme-${key}`),
  );
  const expanded = () =>
    sections.map((button) => button.attributes.get("aria-expanded"));
  assert.deepEqual(expanded(), ["true", "true", "true"]);
  assert.equal(element("theme-undo"), undefined);
  const gap = element("theme-metric-contentGapEm");
  gap.focus();
  draft(gap.id, "1.2");
  click("theme-spacing");
  assert.deepEqual(expanded(), ["true", "false", "true"]);
  assert.equal(gap.hidden, true);
  assert.equal(uiMetrics.contentGapEm, 1.2);
  panel.perform("undo");
  assert.equal(uiMetrics.contentGapEm, baseline.metrics.contentGapEm);
  click("theme-color-accent");
  draft("theme-color-picker-v", 55);
  click("theme-colors");
  assert.equal(element("theme-color-picker").hidden, true);
  assert.deepEqual(expanded(), ["false", "false", "true"]);
  panel.setActive(false);
  panel.setActive(true);
  assert.deepEqual(expanded(), ["false", "false", "true"]);
  click("theme-spacing");
  assert.equal(gap.hidden, false);
  assert.deepEqual(expanded(), ["false", "true", "true"]);
});

test("growing the control padding keeps the active spacing row revealed through commit", (t) => {
  const { panel, surface, element, click, draft, key } = setup(t);
  surface.clientWidth = 640;
  surface.clientHeight = 480;
  const input = element("theme-metric-controlPaddingYEm");
  input.focus();
  const before = Number(surface.dataset.scrollOffset);
  draft(input.id, 2);
  panel.overlay;
  assert.equal(input.dataset.editing, "true");
  assert.equal(document.activeElement, input);
  assert.ok(Number(surface.dataset.scrollOffset) > before);
  key(input, "Enter");
  assert.equal(uiMetrics.controlPaddingYEm, 2);
  assert.ok(panel.canPerform("undo"));
});
