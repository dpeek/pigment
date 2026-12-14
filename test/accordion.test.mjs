import assert from "node:assert/strict";
import test from "node:test";
import { createMotion } from "../src/core/motion.ts";
import { themeColor } from "../src/theme.ts";
import { transformPoint } from "../src/core/geometry.ts";
import { layoutAccordionPopover } from "../src/ui/accordion-layout.ts";
import { resetMetrics, updateMetric } from "../src/ui/metrics.ts";
import {
  inspectorLabelStyle,
  resetTypography,
  updateTypography,
} from "../src/ui/typography.ts";

const { createAccordion, accordionHeaderHeight } =
  await import("../src/ui/accordion.ts");
const { iconCatalog } = await import("../src/icons/index.ts");

class ElementStub extends EventTarget {
  constructor(tagName) {
    super();
    this.tagName = tagName;
    this.style = {};
    this.attributes = new Map();
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  append(...children) {
    for (const child of children) {
      this.children.push(child);
      child.parent = this;
    }
  }
  contains(element) {
    return (
      this === element || this.children.some((child) => child.contains(element))
    );
  }
  matches() {
    return false;
  }
  focus() {
    document.activeElement = this;
  }
  remove() {
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
}

function stubDocument(t) {
  const previous = new Map(
    ["document", "OffscreenCanvas"].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );
  const owner = new EventTarget();
  owner.defaultView = new EventTarget();
  owner.createElement = (tag) =>
    Object.assign(new ElementStub(tag), { ownerDocument: owner });
  owner.activeElement = null;
  globalThis.document = owner;
  globalThis.OffscreenCanvas = class {
    getContext() {
      return {
        measureText(text) {
          return { width: text.length * 7 };
        },
      };
    }
  };
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
}

test("a disclosure controls its own section, restores focus on collapse and retains its state while hidden", (t) => {
  stubDocument(t);
  const parent = document.createElement("div"),
    changes = [];
  const section = createAccordion(parent, {
    id: "spacing",
    label: "Spacing",
    icon: "hash",
    initiallyExpanded: true,
    onChange: (open) => changes.push(open),
  });
  const input = document.createElement("input");
  section.content.append(input);
  const bounds = { x: 20, y: 40, width: 180, height: 32 };
  section.update(bounds, { ...bounds, y: 100 });
  assert.equal(section.trigger.tagName, "button");
  assert.equal(
    section.trigger.attributes.get("aria-controls"),
    section.content.id,
  );
  assert.equal(
    section.content.attributes.get("aria-labelledby"),
    section.trigger.id,
  );
  assert.equal(section.trigger.style.top, "100px");
  assert.equal(section.content.hidden, false);
  assert.equal(section.layer.labels[0].text, "Spacing");
  input.focus();
  section.setExpanded(false);
  assert.equal(document.activeElement, section.trigger);
  assert.equal(section.content.hidden, true);
  assert.equal(section.trigger.attributes.get("aria-expanded"), "false");
  section.update({ ...bounds, width: 90 });
  assert.ok(section.layer.labels[0].text.endsWith("…"));
  assert.equal(section.trigger.textContent, "Spacing");
  section.trigger.dispatchEvent(new Event("click"));
  section.update(undefined);
  assert.ok(section.expanded && section.content.hidden);
  section.update(bounds);
  assert.equal(section.content.hidden, false);
  assert.deepEqual(changes, [false, true]);
  section.destroy();
  assert.deepEqual(parent.children, []);
});

test("the leading icon stays fixed while the trailing chevron rotates, reverses and honors reduced motion", (t) => {
  stubDocument(t);
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const section = createAccordion(document.createElement("div"), {
    id: "sample",
    label: "Sample",
    icon: "frame",
    motion,
  });
  section.update({ x: 20, y: 40, width: 180, height: 32 });
  const glyph = () =>
    section.layer.icons.find((icon) => icon.source === iconCatalog.frame);
  const chevron = () =>
    section.layer.icons.find(
      (icon) => icon.source === iconCatalog["chevron-down"],
    );
  const leading = glyph(),
    closed = chevron().transform;
  const title = section.layer.labels[0];
  assert.equal(section.layer.icons.length, 2);
  assert.equal(leading.transform, undefined);
  assert.ok(leading.x + leading.width < title.x && title.x < chevron().x);
  assert.equal(leading.y, chevron().y);
  section.trigger.dispatchEvent(new Event("click"));
  assert.equal(section.trigger.attributes.get("aria-expanded"), "true");
  assert.equal(section.content.hidden, false);
  assert.deepEqual(chevron().transform, closed);
  assert.equal(section.expansion, 0);

  motion.sample((now = 60));
  const intermediate = chevron();
  assert.deepEqual(glyph(), leading);
  const fraction = section.expansion;
  assert.ok(fraction > 0 && fraction < 1);
  assert.ok(
    Math.abs(
      intermediate.transform.b - Math.sin(((fraction - 1) * Math.PI) / 2),
    ) < 1e-10,
  );
  assert.ok(
    intermediate.transform.b > closed.b && intermediate.transform.b < 0,
  );
  const center = {
    x: intermediate.x + intermediate.width / 2,
    y: intermediate.y + intermediate.height / 2,
  };
  const point = transformPoint(intermediate.transform, center);
  assert.ok(Math.hypot(point.x - center.x, point.y - center.y) < 1e-10);
  section.setExpanded(false);
  assert.equal(section.content.hidden, true);
  assert.equal(section.expansion, fraction);
  assert.deepEqual(chevron().transform, intermediate.transform);
  motion.sample((now = 80));
  assert.ok(chevron().transform.b < intermediate.transform.b);

  motion.setReducedMotion(true);
  assert.equal(section.expansion, 0);
  assert.deepEqual(chevron().transform, closed);
  section.setExpanded(true);
  assert.equal(chevron().transform, undefined);
  assert.deepEqual(glyph(), leading);
  section.destroy();
});

test("mobile icons stay in place, switch popovers and dismiss on outside press or Escape", (t) => {
  stubDocument(t);
  let width = 390,
    nested = false;
  const rail = { x: 346, y: 68, width: 36, height: 36 };
  const viewport = { x: 8, y: 60, width: 374, height: 550 };
  function create(id, label, anchor) {
    const accordion = createAccordion(document.createElement("div"), {
      id,
      label,
      icon: "sliders-horizontal",
      initiallyExpanded: true,
      viewportWidth: () => width,
      ownsPopoverEvent: () => nested,
    });
    const popup = layoutAccordionPopover(anchor, viewport, 180);
    const draw = () => {
      accordion.update(
        anchor,
        anchor,
        viewport,
        anchor,
        accordion.expanded ? popup : undefined,
      );
      return accordion.layer;
    };
    t.after(() => accordion.destroy());
    return {
      accordion,
      popup,
      draw,
      tap: () => accordion.trigger.dispatchEvent(new Event("click")),
    };
  }
  const layers = create("layers", "Layers", rail);
  const properties = create("properties", "Properties", { ...rail, y: 112 });
  const closed = layers.draw();
  properties.draw();
  assert.deepEqual(closed.labels, []);
  assert.deepEqual(
    closed.icons.map((icon) => icon.source),
    [iconCatalog["sliders-horizontal"]],
  );
  assert.equal(
    closed.icons[0].x + closed.icons[0].width / 2,
    rail.x + rail.width / 2,
  );
  layers.tap();
  const open = layers.draw();
  assert.deepEqual(open.rectangles[0], closed.rectangles[0]);
  assert.deepEqual(open.icons, closed.icons);
  assert.ok(
    open.rectangles.some(
      (rect) => rect.id === "layers-popover" && rect.x + rect.width < rail.x,
    ),
  );
  assert.equal(open.labels[0].text, "Layers");
  assert.equal(
    layers.accordion.trigger.attributes.get("aria-haspopup"),
    "dialog",
  );
  assert.equal(layers.accordion.content.attributes.get("role"), "dialog");
  assert.equal(document.activeElement, layers.accordion.content);

  function press(clientX, clientY) {
    document.defaultView.dispatchEvent(
      Object.assign(new Event("pointerdown"), { clientX, clientY }),
    );
  }
  const escape = () =>
    document.dispatchEvent(
      Object.assign(new Event("keydown", { cancelable: true }), {
        key: "Escape",
      }),
    );
  press(layers.popup.x + 1, layers.popup.y + 24);
  assert.equal(layers.accordion.expanded, true);
  properties.tap();
  properties.draw();
  assert.equal(layers.accordion.expanded, false);
  assert.equal(layers.accordion.content.hidden, true);
  nested = true;
  press(0, 0);
  escape();
  assert.equal(properties.accordion.expanded, true);
  nested = false;
  escape();
  assert.equal(properties.accordion.expanded, false);
  assert.equal(document.activeElement, properties.accordion.trigger);
  layers.tap();
  layers.draw();
  press(0, 0);
  assert.equal(layers.accordion.expanded, false);
  layers.tap();
  layers.tap();
  assert.equal(layers.accordion.expanded, false);

  width = 560;
  assert.equal(layers.draw().icons.length, 2);
  assert.equal(layers.accordion.expanded, true);
  assert.equal(layers.accordion.content.attributes.get("role"), "region");
  width = 559;
  assert.equal(layers.accordion.expanded, false);
  layers.tap();
  layers.accordion.update(undefined);
  assert.equal(layers.accordion.expanded, false);
});

test("mobile popovers fit beside either rail and stay within short or narrow viewports", () => {
  const viewport = { x: 8, y: 60, width: 304, height: 210 };
  const rail = { x: 276, y: 236, width: 36, height: 30 };
  assert.deepEqual(layoutAccordionPopover(rail, viewport, 300), {
    x: 8,
    y: 60,
    width: 260,
    height: 210,
  });
  assert.deepEqual(
    layoutAccordionPopover({ ...rail, x: 8 }, viewport, 100, 190, "right"),
    { x: 52, y: 170, width: 190, height: 100 },
  );
  assert.deepEqual(
    layoutAccordionPopover({ ...rail, x: 8 }, viewport, 100, 190),
    { x: 52, y: 170, width: 190, height: 100 },
  );
});

test("hidden, clipped and destroyed disclosures release active motion", (t) => {
  stubDocument(t);
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 0,
  );
  const bounds = { x: 20, y: 40, width: 16, height: 32 };
  const section = createAccordion(document.createElement("div"), {
    id: "sample",
    label: "Sample",
    icon: "frame",
    motion,
  });
  function expectIdle() {
    requests = 0;
    motion.sample(50);
    assert.equal(requests, 0);
  }
  section.update(bounds);
  section.setExpanded(true);
  section.update(undefined);
  expectIdle();
  section.update(bounds);
  assert.equal(
    section.layer.icons.find(
      (icon) => icon.source === iconCatalog["chevron-down"],
    ).transform,
    undefined,
  );

  section.setExpanded(false);
  section.update(bounds, bounds, { ...bounds, y: 0 });
  expectIdle();
  assert.equal(section.trigger.parent.hidden, false);

  section.update(bounds);
  section.setExpanded(true);
  section.destroy();
  expectIdle();
});

test("a header above the viewport can move visible content, and focusing the body finishes the reveal", (t) => {
  stubDocument(t);
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 0,
  );
  const section = createAccordion(document.createElement("div"), {
    id: "sample",
    label: "Sample",
    icon: "frame",
    motion,
  });
  const bounds = { x: 0, y: 0, width: 100, height: 32 };
  section.update(bounds);
  section.setExpanded(true);
  section.update(bounds, bounds, { ...bounds, y: 80 });
  motion.sample(35);
  assert.ok(section.expansion > 0 && section.expansion < 1);
  section.content.dispatchEvent(new Event("focus"));
  assert.equal(section.expansion, 1);
  const afterFocus = requests;
  motion.sample(60);
  assert.equal(requests, afterFocus);
  section.destroy();
});

test("header hover and presses animate independently of the expanded panel while focus is immediate", (t) => {
  stubDocument(t);
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const section = createAccordion(document.createElement("div"), {
    id: "sample",
    label: "Sample",
    icon: "frame",
    motion,
  });
  const bounds = { x: 0, y: 0, width: 180, height: 32 };
  const panel = { ...bounds, height: 160 };
  section.update(bounds, bounds, undefined, panel);
  const rect = () => {
    const layer = section.layer;
    assert.deepEqual(layer.rectangles[0].fill.color, themeColor("surface"));
    assert.equal(layer.rectangles[0].height, panel.height);
    const header = layer.rectangles.find((rect) => rect.id === "sample-header");
    assert.deepEqual(
      { x: header.x, y: header.y, width: header.width, height: header.height },
      bounds,
    );
    return header;
  };
  const states = new Set();
  section.trigger.matches = (selector) => states.has(selector);
  assert.equal(rect().fill.color.a, 0);
  states.add(":hover");
  rect();
  motion.sample((now = 50));
  const hover = rect().fill.color;
  assert.notDeepEqual(hover, themeColor("hover"));
  assert.notDeepEqual(hover, themeColor("surface"));
  states.add(":active");
  states.add(":focus-visible");
  assert.deepEqual(rect().fill.color, hover);
  assert.ok(
    section.layer.rectangles.find((rect) => rect.id === "sample-focus").stroke,
  );
  motion.sample((now += 60));
  assert.deepEqual(rect().fill.color, themeColor("pressed"));
  states.clear();
  rect();
  motion.sample((now += 110));
  assert.equal(rect().fill.color.a, 0);
  states.add(":hover");
  rect();
  section.update(bounds, bounds, { ...bounds, y: 200 });
  const afterClip = requests;
  motion.sample((now += 30));
  assert.equal(requests, afterClip);
  section.destroy();
});

test("one rounded surface follows the displayed body while trigger hit areas and focus stay on the header", (t) => {
  stubDocument(t);
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const section = createAccordion(document.createElement("div"), {
    id: "section-trigger",
    surfaceId: "section-panel",
    label: "Section",
    icon: "frame",
    shadow: "panel",
    motion,
  });
  const header = { x: 20, y: 40, width: 180, height: 32 };
  const native = { ...header, x: 0, y: 100 };
  const update = () =>
    section.update(header, native, undefined, {
      ...header,
      height: header.height + section.expansion * 90,
    });
  const surface = () =>
    section.layer.rectangles.find((rect) => rect.id === "section-panel");
  update();
  assert.equal(surface().height, header.height);
  assert.equal(surface().cornerRadius, 10);
  assert.equal(surface().shadow, "panel");
  assert.deepEqual(surface().fill.color, themeColor("surface"));
  const labelY = section.layer.labels[0].y;
  section.setExpanded(true);
  motion.sample((now = 60));
  update();
  const intermediate = surface();
  assert.ok(
    intermediate.height > header.height &&
      intermediate.height < header.height + 90,
  );
  assert.equal(section.trigger.style.top, "100px");
  assert.equal(section.trigger.style.height, "32px");
  assert.equal(section.layer.labels[0].y, labelY);
  section.trigger.matches = (selector) => selector === ":focus-visible";
  const headerRect = section.layer.rectangles.find(
    (rect) => rect.id === "section-trigger-header",
  );
  assert.deepEqual(
    {
      x: headerRect.x,
      y: headerRect.y,
      width: headerRect.width,
      height: headerRect.height,
    },
    header,
  );
  assert.equal(
    headerRect.fill.color.a,
    0,
    "idle headers leave the shared background visible",
  );
  assert.equal(headerRect.shadow, undefined);
  const focus = section.layer.rectangles.find(
    (rect) => rect.id === "section-trigger-focus",
  );
  assert.deepEqual(
    { x: focus.x, y: focus.y, width: focus.width, height: focus.height },
    header,
  );
  assert.equal(focus.fill, undefined);
  section.setExpanded(false);
  update();
  assert.equal(surface().height, intermediate.height);
  motion.sample((now += 140));
  update();
  assert.equal(surface().height, header.height);
  section.update({ ...header, width: 12 });
  assert.equal(surface().cornerRadius, 6);
  section.update(undefined);
  assert.deepEqual(section.layer, { rectangles: [], labels: [], icons: [] });
  section.destroy();
});

test("disclosure headers use the active label size and share the vertical control padding", (t) => {
  t.after(() => {
    resetMetrics();
    resetTypography();
  });
  assert.equal(accordionHeaderHeight(), 32);
  updateTypography({ baseSize: 28 });
  updateMetric("controlPaddingYEm", 1);
  assert.equal(accordionHeaderHeight(), 33 + 2 * 25);
  assert.equal(accordionHeaderHeight(inspectorLabelStyle), 16 + 2 * 12);
});
