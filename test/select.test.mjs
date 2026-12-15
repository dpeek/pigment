import test from "node:test";
import assert from "node:assert/strict";
import { setMaxListeners } from "node:events";
import { createBoardComponentPlayback } from "../src/board/component-playback.ts";
import { IDENTITY, transformBounds } from "../src/core/geometry.ts";

const { createSelect } = await import("../src/ui/select.ts");
const { createMotion } = await import("../src/core/motion.ts");
const { themeColor } = await import("../src/theme.ts");
const { renderButton } = await import("../src/ui/button.ts");
const { iconCatalog } = await import("../src/icons/index.ts");
const { resolveSelectSize, selectFieldWidth } =
  await import("../src/ui/select-layout.ts");
const { resetMetrics, updateMetric } = await import("../src/ui/metrics.ts");
const { resetTypography, updateTypography } =
  await import("../src/ui/typography.ts");

class ElementStub extends EventTarget {
  constructor(tagName = "div") {
    super();
    this.tagName = tagName;
    this.style = {};
    this.children = [];
    this.attributes = new Map();
    this.captures = new Set();
    this.clientWidth = 1000;
    this.clientHeight = 800;
    this.focusVisible = false;
    this.dataset = {};
  }
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  remove() {
    if (this.parent)
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
    if (name === "disabled") this.disabled = true;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === "disabled") this.disabled = false;
  }
  click() {
    if (!this.disabled) this.dispatchEvent(new Event("click"));
  }
  contains(element) {
    return (
      element === this || this.children.some((child) => child.contains(element))
    );
  }
  matches(selector) {
    return (
      selector === ":focus-visible" &&
      document.activeElement === this &&
      this.focusVisible
    );
  }
  focus() {
    if (document.activeElement === this) return;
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
  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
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
    if (this.captures.delete(id)) this.onRelease?.(id);
  }
}

const options = [
  { value: "fruit-1", label: "Apple" },
  { value: "fruit-2", label: "Apricot", icon: "check" },
  { value: "fruit-3", label: "Banana" },
  { value: "fruit-4", label: "Blueberry" },
  { value: "fruit-5", label: "Cherry" },
];
const anchor = { x: 764, y: 100, width: 220, height: 32 };
function pointerEvent(type, point, extra = {}) {
  return Object.assign(new Event(type, { cancelable: true }), {
    clientX: point.x,
    clientY: point.y,
    pointerId: 1,
    isPrimary: true,
    button: 0,
    pointerType: "mouse",
    buttons: type === "pointerup" ? 0 : 1,
    ...extra,
  });
}
const descendants = (element) =>
  element.children.flatMap((child) => [child, ...descendants(child)]);
const center = (rect) => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

function installDom(t) {
  setMaxListeners(1000);
  const globals = {
    Element: ElementStub,
    window: new EventTarget(),
    document: {
      body: new ElementStub("body"),
      createElement: (tag) => new ElementStub(tag),
    },
    OffscreenCanvas: class {
      getContext() {
        return {
          measureText(text) {
            const size = Number(this.font.match(/([\d.]+)px/)[1]);
            return {
              width: text.length * 6,
              actualBoundingBoxAscent: size * 0.72,
            };
          },
        };
      }
    },
  };
  const old = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  Object.assign(globalThis, globals);
  t.after(() => {
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
}

function setup(
  t,
  items = options,
  initial = items[0]?.value,
  popupViewport,
  motion,
  labelShaper,
  labelForUnlistedValue,
) {
  installDom(t);
  const surface = new ElementStub("svg"),
    changes = [],
    opens = [];
  const select = createSelect(surface, {
    id: "fruit",
    label: "Fruit",
    options: items,
    popupViewport,
    motion,
    labelShaper,
    labelForUnlistedValue,
    placeholder: "Choose a fruit",
    onChange: (value) => changes.push(value),
    onOpen: () => opens.push(true),
  });
  select.update(initial, anchor, false, "first");
  const element = (id) =>
    descendants(document.body).find((candidate) => candidate.id === id);
  const key = (key, extra = {}) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      ...extra,
    });
    window.dispatchEvent(event);
    return event;
  };
  const pointer = (type, point, extra) =>
    select.handlePointer(pointerEvent(type, point, extra));
  const wheel = (point, extra = {}) => {
    const event = Object.assign(new Event("wheel", { cancelable: true }), {
      clientX: point.x,
      clientY: point.y,
      deltaY: 64,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      ...extra,
    });
    return { handled: select.handleWheel(event), event };
  };
  const rows = () =>
    select.popupLayers.filter((layer) =>
      layer.rectangles[0]?.id.startsWith("fruit-row-"),
    );
  const rowPoint = (index) => {
    const layer = rows().find(
      (candidate) => candidate.rectangles[0].id === `fruit-row-${index}`,
    );
    assert.ok(layer, `visible row ${index}`);
    const rect = layer.rectangles[0],
      clip = layer.clip;
    return {
      x: rect.x + rect.width / 2,
      y:
        (Math.max(rect.y, clip.y) +
          Math.min(rect.y + rect.height, clip.y + clip.height)) /
        2,
    };
  };
  const active = () => select.trigger.attributes.get("aria-activedescendant");
  const open = () => {
    select.trigger.focus();
    key("Enter");
    assert.equal(select.isOpen, true);
  };
  t.after(select.destroy);
  return {
    select,
    surface,
    changes,
    opens,
    element,
    key,
    pointer,
    wheel,
    rows,
    rowPoint,
    active,
    open,
  };
}

test("board Select menus scale their rows, icons, and labels with the artboard and pick at painted coordinates", (t) => {
  installDom(t);
  const canvas = new ElementStub("canvas");
  const controller = new AbortController();
  t.after(() => controller.abort());
  const controls = createBoardComponentPlayback(
    canvas,
    () => {},
    controller.signal,
  );
  const fill = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } };
  const boardOptions = [
    ...options,
    ...Array.from({ length: 5 }, (_, index) => ({
      value: `item-${index}`,
      label: `Item ${index}`,
    })),
  ];
  const scene = {
    background: fill,
    children: [
      {
        id: "fruit",
        type: "component",
        component: "select",
        version: 1,
        x: 80,
        y: 80,
        width: 160,
        height: 32,
        fill,
        props: {
          label: "Fruit",
          options: boardOptions,
          initialValue: options[0].value,
        },
      },
    ],
  };
  const click = (point) => {
    canvas.dispatchEvent(pointerEvent("pointerdown", point));
    canvas.dispatchEvent(pointerEvent("pointerup", point));
  };
  for (const zoom of [2, 0.5]) {
    const camera = { x: 24, y: 40, zoom };
    controls.render(scene, camera);
    click({ x: 160 * zoom + camera.x, y: 96 * zoom + camera.y });
    const { overlay } = controls.render(scene, camera);
    const [panel, , row] = overlay.layers;
    const rowRect = row.rectangles[0];
    assert.equal(panel.rectangles[0].width, 160 * zoom);
    assert.equal(rowRect.height, resolveSelectSize().height * zoom);
    assert.equal(
      transformBounds(row.icons[0].transform ?? IDENTITY, row.icons[0]).width,
      resolveSelectSize().iconSize * zoom,
    );
    assert.equal(row.labels[0].transform?.a, zoom);

    const point = center(rowRect);
    const wheel = Object.assign(new Event("wheel", { cancelable: true }), {
      clientX: point.x,
      clientY: point.y,
      deltaMode: 0,
      deltaY: 16,
    });
    canvas.dispatchEvent(wheel);
    assert.equal(wheel.defaultPrevented, true);
    const scrolled = controls
      .render(scene, camera)
      .overlay.layers.flatMap((layer) => layer.rectangles);
    assert.equal(
      scrolled.find(({ id }) => id === rowRect.id).y,
      rowRect.y - 16,
    );
    const index = zoom > 1 ? 1 : 2;
    click(center(scrolled.find(({ id }) => id.endsWith(`-row-${index}`))));
    const result = controls.render(scene, camera);
    assert.equal(result.playback.get("fruit").value, boardOptions[index].value);
    assert.equal(result.overlay.layers.length, 0);
  }
});

test("board playback keeps Checkbox and Select choices local and seeds a new session from their defaults", (t) => {
  installDom(t);
  const canvas = new ElementStub("canvas");
  const controller = new AbortController();
  t.after(() => controller.abort());
  const fill = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } };
  const scene = {
    background: fill,
    children: [
      {
        id: "fruit",
        type: "component",
        component: "select",
        version: 1,
        x: 80,
        y: 80,
        width: 160,
        height: 32,
        props: { label: "Fruit", options, initialValue: options[0].value },
      },
      {
        id: "updates",
        type: "component",
        component: "checkbox",
        version: 1,
        x: 80,
        y: 160,
        width: 160,
        height: 32,
        props: { label: "Send updates", initialChecked: true },
      },
      {
        id: "disabled",
        type: "component",
        component: "checkbox",
        version: 1,
        x: 80,
        y: 200,
        width: 160,
        height: 32,
        props: { label: "Unavailable", disabled: true },
      },
    ],
  };
  const authored = structuredClone(scene);
  const camera = { x: 20, y: 10, zoom: 1.5 };
  const click = (x, y) => {
    const point = {
      x: x * camera.zoom + camera.x,
      y: y * camera.zoom + camera.y,
    };
    canvas.dispatchEvent(pointerEvent("pointerdown", point));
    canvas.dispatchEvent(pointerEvent("pointerup", point));
  };
  const session = new AbortController();
  t.after(() => session.abort());
  const controls = createBoardComponentPlayback(
    canvas,
    () => {},
    session.signal,
  );
  const state = () => controls.render(scene, camera).playback;
  const field = (id) =>
    descendants(document.body).find(
      (element) => element.dataset.componentId === id,
    );
  assert.equal(state().get("updates").appearance.checked, true);
  const checkbox = field("updates");
  assert.equal(checkbox.attributes.get("role"), "checkbox");
  assert.equal(checkbox.attributes.get("aria-checked"), "true");
  click(220, 184);
  assert.equal(state().get("updates").appearance.checked, true);
  click(220, 174);
  click(220, 214);
  assert.equal(state().get("updates").appearance.checked, false);
  assert.equal(state().get("disabled").appearance.checked, false);
  const enter = Object.assign(new Event("keydown", { cancelable: true }), {
    key: "Enter",
  });
  checkbox.dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, true);
  assert.equal(state().get("updates").appearance.checked, false);
  field("disabled").dispatchEvent(new Event("click"));
  assert.equal(state().get("disabled").appearance.checked, false);
  const select = field("fruit");
  select.dispatchEvent(new Event("click"));
  descendants(document.body)
    .find((element) => element.id === `${select.id}-option-1`)
    .dispatchEvent(new Event("click"));
  assert.equal(state().get("fruit").value, options[1].value);
  assert.deepEqual(scene, authored);
  session.abort();
  assert.equal(
    descendants(document.body).some((element) => element.dataset.componentId),
    false,
  );
  const reopened = createBoardComponentPlayback(
    canvas,
    () => {},
    controller.signal,
  ).render(scene, camera).playback;
  assert.equal(reopened.get("fruit").value, options[0].value);
  assert.equal(reopened.get("updates").appearance.checked, true);
});

test("board text fields type locally and expose only masked password text to the painter", (t) => {
  installDom(t);
  const canvas = new ElementStub("canvas");
  const session = new AbortController();
  const nextSession = new AbortController();
  t.after(() => {
    session.abort();
    nextSession.abort();
  });
  const fill = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } };
  const field = {
    type: "component",
    component: "text-input",
    version: 1,
    x: 80,
    width: 160,
    height: 32,
  };
  const scene = {
    background: fill,
    children: [
      {
        ...field,
        id: "email",
        y: 80,
        props: { label: "Email", mode: "email" },
      },
      {
        ...field,
        id: "password",
        y: 120,
        props: { label: "Password", mode: "password" },
      },
    ],
  };
  const authored = structuredClone(scene);
  const camera = { x: 10, y: 20, zoom: 2 };
  const controls = createBoardComponentPlayback(
    canvas,
    () => {},
    session.signal,
  );
  const state = () => controls.render(scene, camera).playback;
  state();
  const input = (id) =>
    descendants(document.body).find(
      (element) => element.dataset.componentId === id,
    );
  assert.equal(input("email").inputMode, "email");
  input("email").value = "reader@example.test";
  input("email").dispatchEvent(new Event("input"));
  assert.equal(state().get("email").appearance.text, "reader@example.test");
  assert.equal(input("password").type, "password");
  const point = { x: 210, y: 290 };
  canvas.dispatchEvent(pointerEvent("pointerdown", point));
  canvas.dispatchEvent(pointerEvent("pointerup", point));
  const password = input("password");
  assert.equal(document.activeElement, password);
  password.value = "P👩‍💻ss";
  password.setSelectionRange(1, 6);
  password.dispatchEvent(new Event("input"));
  const { appearance } = state().get("password");
  assert.equal(appearance.text, "••••");
  assert.deepEqual([appearance.draft.start, appearance.draft.end], [1, 2]);
  assert.deepEqual(scene, authored);
  session.abort();
  assert.equal(input("password"), undefined);
  const reopened = createBoardComponentPlayback(
    canvas,
    () => {},
    nextSession.signal,
  ).render(scene, camera).playback;
  assert.equal(reopened.get("email").appearance.text, "");
  assert.equal(reopened.get("password").appearance.text, "");
});

test("a board Button activates through Effect UI and discards playback state when closed", (t) => {
  installDom(t);
  const canvas = new ElementStub("canvas");
  const session = new AbortController();
  const nextSession = new AbortController();
  t.after(() => {
    session.abort();
    nextSession.abort();
  });
  const fill = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } };
  const button = {
    type: "component",
    component: "button",
    version: 1,
    x: 80,
    width: 160,
    height: 36,
  };
  const scene = {
    background: fill,
    children: [
      { ...button, id: "submit", y: 80, props: { label: "Sign in" } },
      {
        ...button,
        id: "cancel",
        y: 130,
        props: { label: "Cancel", style: "secondary" },
      },
      {
        ...button,
        id: "disabled",
        y: 180,
        props: { label: "Disabled", disabled: true },
      },
    ],
  };
  const authored = structuredClone(scene);
  const camera = { x: 10, y: 20, zoom: 2 };
  const controls = createBoardComponentPlayback(
    canvas,
    () => {},
    session.signal,
  );
  const state = () => controls.render(scene, camera).playback;
  const field = (id) =>
    descendants(document.body).find(
      (element) => element.dataset.componentId === id,
    );
  assert.equal(state().get("submit").appearance.pressed, false);
  assert.equal(field("submit").attributes.get("aria-label"), "Sign in");
  const press = (type, x, y) =>
    canvas.dispatchEvent(pointerEvent(type, { x, y }));
  press("pointerdown", 210, 210);
  press("pointerup", 610, 210);
  assert.equal(state().get("submit").appearance.pressed, false);
  press("pointerdown", 210, 210);
  press("pointerup", 210, 210);
  assert.equal(state().get("submit").appearance.pressed, true);
  field("cancel").dispatchEvent(new Event("click"));
  assert.equal(state().get("cancel").appearance.pressed, true);
  field("disabled").dispatchEvent(new Event("click"));
  assert.equal(state().get("disabled").appearance.pressed, false);
  assert.deepEqual(scene, authored);
  session.abort();
  assert.equal(field("submit"), undefined);
  const reopened = createBoardComponentPlayback(
    canvas,
    () => {},
    nextSession.signal,
  ).render(scene, camera).playback;
  assert.equal(reopened.get("submit").appearance.pressed, false);
});

test("Field labels name and focus the correct native input at artboard zoom", (t) => {
  installDom(t);
  const canvas = new ElementStub("canvas");
  const session = new AbortController();
  t.after(() => session.abort());
  const scene = {
    background: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
    children: [],
  };
  const field = (id, label, y, showLabel, disabled) => ({
    id,
    type: "component",
    component: "field",
    version: 1,
    x: 80,
    y,
    width: 160,
    height: showLabel ? 56 : 36,
    props: {
      showLabel,
      control: {
        component: "text-input",
        version: 1,
        props: { label, disabled },
      },
    },
  });
  scene.children.push(
    field("email", "Email address", 80, true, false),
    field("disabled", "Unavailable", 160, true, true),
    field("hidden", "Search", 240, false, false),
  );
  const camera = { x: 10, y: 20, zoom: 2 };
  const controls = createBoardComponentPlayback(
    canvas,
    () => {},
    session.signal,
  );
  controls.render(scene, camera);
  const input = (id) =>
    descendants(document.body).find(
      (entry) => entry.dataset.componentId === id,
    );
  const label = (id) =>
    input(id).parent.children.find((entry) => entry.tagName === "label");
  assert.equal(label("email").textContent, "Email address");
  assert.equal(
    label("email").attributes.get("for"),
    input("email").attributes.get("id"),
  );
  assert.notEqual(
    input("email").attributes.get("id"),
    input("disabled").attributes.get("id"),
  );
  assert.equal(label("hidden"), undefined);
  assert.equal(input("hidden").attributes.get("aria-label"), "Search");
  assert.equal(input("email").style.height, "36px");
  const press = (y) => {
    const point = { x: 200, y };
    canvas.dispatchEvent(pointerEvent("pointerdown", point));
    canvas.dispatchEvent(pointerEvent("pointerup", point));
  };
  press(196);
  assert.equal(document.activeElement, input("email"));
  input("email").value = "reader@example.test";
  input("email").dispatchEvent(new Event("input"));
  assert.equal(
    controls.render(scene, camera).playback.get("email").appearance.text,
    "reader@example.test",
  );
  press(356);
  assert.equal(
    document.activeElement,
    input("email"),
    "a disabled Field does not take focus",
  );
});

test("a select in a pane positions its open menu and hit region inside the current pane bounds", (t) => {
  let pane = { x: 300, y: 50, width: 320, height: 420 };
  const { select, open } = setup(t, options, options[0].value, () => pane);
  const field = { x: 315, y: 250, width: 140, height: 32 };
  select.update(options[0].value, field);
  open();
  const below = select.popupBounds;
  assert.ok(below.x >= pane.x && below.y > field.y);
  assert.equal(select.hitPopup(center(below)), true);
  pane = { ...pane, height: 250 };
  const above = select.popupBounds;
  assert.ok(above.y >= pane.y && above.y + above.height < field.y);
  assert.equal(select.hitPopup(center(below)), false);
  assert.equal(select.hitPopup(center(above)), true);
});

test("selects remeasure open menus and fit the trigger from the same outline runs when the shaper arrives", (t) => {
  const runs = new Map();
  const shape = (label) => {
    if (!runs.has(label))
      runs.set(label, { advance: label.length * 10, capHeight: 9, glyphs: [] });
    return runs.get(label);
  };
  let ready = false;
  const { select, open, rows } = setup(
    t,
    options,
    options[0].value,
    undefined,
    undefined,
    () => (ready ? shape : undefined),
  );
  select.update(options[0].value, {
    ...anchor,
    width: selectFieldWidth(20, false),
  });
  open();
  const browserWidth = select.popupBounds.width;
  ready = true;
  assert.ok(select.popupBounds.width > browserWidth);
  const [fitted] = select.layers[0].labels;
  assert.equal(fitted.text, "A…");
  assert.equal(fitted.glyphRun, shape(fitted.text));
  assert.equal(select.trigger.textContent, "Apple");
  for (const [index, layer] of rows().entries()) {
    const [label] = layer.labels;
    assert.equal(label.text, options[index].label);
    assert.equal(label.glyphRun, shape(label.text));
  }
});

test("selects support plain text values, optional icons and accessible selected state", (t) => {
  const { select, element, open, key, changes } = setup(t);
  assert.equal(select.trigger.tagName, "button");
  assert.equal(select.trigger.attributes.get("role"), "combobox");
  assert.equal(select.trigger.attributes.get("aria-controls"), "fruit-listbox");
  assert.equal(select.trigger.textContent, "Apple");
  assert.equal(
    select.layers[0].icons.length,
    1,
    "plain text fields draw only the chevron",
  );
  assert.equal(
    element("fruit-option-0").attributes.get("aria-selected"),
    "true",
  );
  open();
  assert.equal(element("fruit-listbox").hidden, false);
  assert.equal(select.popupLayers[0].rectangles[0].shadow, "panel");
  assert.equal(
    select.popupLayers[0].clip,
    undefined,
    "popup shadow is not clipped",
  );
  key("ArrowDown");
  key("Enter");
  assert.deepEqual(changes, ["fruit-2"]);
  assert.equal(select.trigger.value, "fruit-2");
  assert.equal(select.layers[0].icons[0].source, iconCatalog.check);
  assert.equal(
    element("fruit-option-0").attributes.get("aria-selected"),
    "false",
  );
  assert.equal(
    element("fruit-option-1").attributes.get("aria-selected"),
    "true",
  );
  assert.equal(element("fruit-listbox").hidden, true);
  assert.equal(
    select.trigger.attributes.get("aria-activedescendant"),
    undefined,
  );
});

test("an open select uses the control radius for its field and the list item radius for every option", (t) => {
  const { select, open, rows } = setup(t);
  t.after(resetMetrics);
  updateMetric("controlRadius", 14);
  open();
  for (const radius of [0, 5]) {
    updateMetric("listItemRadius", radius);
    assert.equal(select.layers[0].rectangles[0].cornerRadius, 14);
    assert.deepEqual(
      rows().map((row) => row.rectangles[0].cornerRadius),
      options.map(() => radius),
    );
  }
});

test("selected options keep their check while the active option controls row highlighting", (t) => {
  const { open, key, rows } = setup(t);
  open();
  key("ArrowDown");
  const [selected, active] = rows();
  assert.equal(selected.rectangles[0].fill.color, themeColor("surface"));
  assert.equal(active.rectangles[0].fill.color, themeColor("hover"));
  assert.equal(selected.icons.at(-1).source, iconCatalog.check);
  assert.equal(selected.icons.at(-1).color, themeColor("accent"));
  assert.equal(
    selected.labels[0].x,
    rows()[2].labels[0].x,
    "the check slot is reserved on unselected text rows too",
  );
});

test("the field and option rows resolve padding and icon gaps from the label size", (t) => {
  const { select, open, rows, pointer, rowPoint } = setup(
    t,
    options,
    "fruit-2",
  );
  t.after(() => {
    resetMetrics();
    resetTypography();
  });
  updateMetric("controlPaddingXEm", 1.25);
  updateMetric("controlPaddingYEm", 0.9);
  updateMetric("contentGapEm", 0.75);
  for (const [baseSize, labelSize] of [
    [14, 12],
    [28, 25],
  ]) {
    updateTypography({ baseSize });
    const style = resolveSelectSize();
    const field = {
      ...anchor,
      height: style.height,
      width: selectFieldWidth(7 * 6, true, style),
    };
    select.update("fruit-2", field);
    open();
    const optionRow = rows().find(
      (row) => row.rectangles[0].id === "fruit-row-1",
    );
    for (const layer of [select.layers[0], optionRow]) {
      const [rect] = layer.rectangles,
        [leading, trailing] = layer.icons;
      assert.equal(leading.x - rect.x, Math.round(labelSize * 1.25));
      assert.equal(
        rect.x + rect.width - (trailing.x + trailing.width),
        Math.round(labelSize * 1.25),
      );
      assert.equal(leading.y - rect.y, Math.round(labelSize * 0.9));
      assert.equal(
        rect.y + rect.height - (trailing.y + trailing.height),
        Math.round(labelSize * 0.9),
      );
      assert.equal(
        layer.labels[0].x - (leading.x + leading.width),
        Math.round(labelSize * 0.75),
      );
      assert.equal(
        layer.labels[0].text,
        "Apricot",
        "a naturally sized field fits the whole label",
      );
    }
    const point = rowPoint(2);
    pointer("pointerdown", point);
    pointer("pointerup", point);
    assert.equal(
      select.trigger.value,
      "fruit-3",
      "the option hit area grows with the painted row",
    );
  }
});

test("an open menu remeasures its widest option as theme padding and icon gaps change", (t) => {
  const label = "Choose a longer option from the catalogue";
  const items = Array.from({ length: 20 }, (_, index) => ({
    value: String(index),
    icon: "check",
    label,
  }));
  const { open, rows, select } = setup(t, items);
  t.after(resetMetrics);
  open();
  for (const ratio of [0.5, 2]) {
    updateMetric("controlPaddingXEm", ratio);
    const [first] = rows();
    assert.equal(first.labels[0].text, label);
    assert.equal(
      first.rectangles[0].width,
      selectFieldWidth(label.length * 6, true),
    );
    assert.equal(
      select.popupBounds.x + select.popupBounds.width,
      anchor.x + anchor.width,
    );
  }
  const originalWidth = select.popupBounds.width;
  updateMetric("contentGapEm", 0);
  const [first] = rows();
  assert.equal(select.popupBounds.width, originalWidth - 2 * 6);
  assert.equal(first.labels[0].x, first.icons[0].x + first.icons[0].width);
  assert.equal(first.icons[1].x, first.labels[0].x + label.length * 6);
});

test("a trigger with no width fits its selected content, including after an option commits", (t) => {
  const { select, open, key } = setup(t);
  t.after(resetMetrics);
  const placement = { x: 240, y: 100, height: 32 };
  function checkField(label, hasIcon) {
    const width = selectFieldWidth(label.length * 6, hasIcon);
    const [field] = select.layers;
    assert.deepEqual(select.fieldBounds, { ...placement, width });
    assert.deepEqual(field.clip, select.fieldBounds);
    assert.equal(field.rectangles[0].width, width);
    assert.equal(field.labels[0].text, label);
    assert.equal(
      select.hit({ x: placement.x + width - 1, y: placement.y + 1 }),
      true,
    );
    assert.equal(
      select.hit({ x: placement.x + width, y: placement.y + 1 }),
      false,
    );
  }
  select.update(undefined, placement);
  checkField("Choose a fruit", false);
  select.update("fruit-1", placement);
  checkField("Apple", false);
  open();
  const popupWidth = select.popupBounds.width;
  key("ArrowDown");
  key("Enter");
  checkField("Apricot", true);
  open();
  assert.equal(select.popupBounds.width, popupWidth);
  assert.equal(
    select.popupBounds.x + popupWidth,
    placement.x + select.fieldBounds.width,
  );
  key("Escape");
  updateMetric("contentGapEm", 1);
  checkField("Apricot", true);

  select.update("fruit-2", { ...placement, width: 54 });
  assert.equal(select.fieldBounds.width, 54);
  assert.notEqual(select.layers[0].labels[0].text, "Apricot");
  select.update("fruit-2", { ...placement, width: 0 });
  assert.equal(select.fieldBounds.width, 0);
});

test("pointer focus keeps the open fill while keyboard-visible and preview focus use the button glow", (t) => {
  const { select, pointer, key } = setup(t);
  const initial = select.layers[0].rectangles[0];
  const pinnedHover = select.fieldLayers({ hovered: true })[0].rectangles[0];
  const pinnedFocus = select.fieldLayers({ focused: true })[0].rectangles[0];
  assert.equal(select.isOpen, false);
  assert.notEqual(document.activeElement, select.trigger);
  assert.equal(select.trigger.attributes.get("aria-expanded"), "false");
  assert.equal(initial.shadow, undefined);
  assert.notDeepEqual(pinnedHover.fill, initial.fill);
  const buttonGlow = renderButton(
    { id: "button", bounds: anchor },
    { focused: true },
  ).rectangles[0].shadow;
  assert.equal(buttonGlow, "focus");
  assert.equal(pinnedFocus.shadow, buttonGlow);
  assert.equal(pinnedFocus.stroke, undefined);

  const previous = new ElementStub("button");
  previous.focusVisible = true;
  previous.focus();
  const down = pointerEvent("pointerdown", center(anchor));
  select.handlePointer(down);
  assert.equal(
    down.defaultPrevented,
    false,
    "the surface can receive native pointer focus",
  );
  assert.equal(
    document.activeElement,
    previous,
    "the trigger waits until release to take focus",
  );
  pointer("pointerup", center(anchor));
  assert.equal(document.activeElement, select.trigger);
  assert.equal(select.isOpen, true);
  const interacting = select.layers[0].rectangles[0];
  assert.deepEqual(pinnedHover.fill, interacting.fill);
  assert.equal(interacting.shadow, undefined);

  select.trigger.focusVisible = true;
  key("ArrowDown");
  assert.equal(select.layers[0].rectangles[0].shadow, buttonGlow);
  key("Escape");
  assert.equal(select.layers[0].rectangles[0].shadow, buttonGlow);
  select.update("fruit-1", anchor, true);
  assert.equal(
    select.fieldLayers({ focused: true })[0].rectangles[0].shadow,
    undefined,
  );
});

test("a focused select clips its glow to the viewport and its contents to the visible field", (t) => {
  const { select } = setup(t);
  const viewport = {
    x: anchor.x - 12,
    y: anchor.y + 4,
    width: anchor.width + 24,
    height: anchor.height + 8,
  };
  const [surface, content] = select.fieldLayers({ focused: true }, viewport);
  assert.equal(surface.rectangles[0].shadow, "focus");
  assert.deepEqual(surface.clip, viewport);
  assert.deepEqual(content.clip, {
    ...anchor,
    y: viewport.y,
    height: anchor.height - 4,
  });
  assert.equal(content.labels[0].text, "Apple");
  assert.equal(content.icons.length, 1);
  assert.equal(select.hit({ x: anchor.x - 1, y: anchor.y + 10 }), false);
  assert.equal(select.fieldLayers({ focused: true })[0].clip, undefined);
});

test("select fills retarget on press and option hover, with immediate keyboard focus and selection", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { select, pointer, key, rows, rowPoint, changes } = setup(
    t,
    options,
    "fruit-1",
    undefined,
    motion,
  );
  const field = () => select.layers[0].rectangles[0].fill.color;
  const row = (index) => rows()[index].rectangles[0].fill.color;
  const rest = themeColor("field-background"),
    hover = themeColor("hover"),
    pressed = themeColor("pressed");
  assert.deepEqual(field(), rest);
  assert.deepEqual(
    select.fieldLayers({ hovered: true })[0].rectangles[0].fill.color,
    hover,
  );
  pointer("pointermove", center(anchor));
  assert.deepEqual(field(), rest);
  motion.sample((now = 35));
  const entering = field();
  assert.notDeepEqual(entering, rest);
  assert.notDeepEqual(entering, hover);
  pointer("pointerdown", center(anchor));
  assert.deepEqual(field(), entering);
  motion.sample((now += 60));
  assert.deepEqual(field(), pressed);
  pointer("pointerup", center(anchor));
  assert.equal(select.isOpen, true);
  assert.deepEqual(field(), pressed);
  motion.sample((now += 110));
  assert.deepEqual(field(), hover);
  const second = rowPoint(1);
  pointer("pointermove", second);
  assert.deepEqual(row(1), themeColor("surface"));
  motion.sample((now += 40));
  const rolling = row(1);
  assert.notDeepEqual(rolling, hover);
  assert.notDeepEqual(rolling, themeColor("surface"));
  pointer("pointerdown", second);
  assert.deepEqual(row(1), rolling);
  motion.sample((now += 60));
  assert.deepEqual(row(1), pressed);
  pointer("pointercancel", second);
  select.trigger.focusVisible = true;
  key("ArrowDown");
  assert.equal(select.layers[0].rectangles[0].shadow, "focus");
  assert.deepEqual(row(1), themeColor("surface"));
  assert.deepEqual(row(2), hover);
  key("Enter");
  assert.deepEqual(changes, ["fruit-3"]);
  assert.equal(select.isOpen, false);
});

test("dismissed menus and clipped select fields stop requesting motion frames", (t) => {
  let now = 0,
    wakes = 0;
  const motion = createMotion(
    () => wakes++,
    () => now,
  );
  const { select, open, pointer, rowPoint } = setup(
    t,
    options,
    "fruit-1",
    undefined,
    motion,
  );
  open();
  pointer("pointermove", rowPoint(2));
  void select.popupLayers;
  const before = wakes;
  assert.ok(before > 0);
  select.close();
  motion.sample((now += 10));
  assert.equal(wakes, before);
  void select.layers;
  pointer("pointermove", center(anchor));
  void select.layers;
  assert.ok(wakes > before);
  assert.deepEqual(
    select.fieldLayers({}, { x: 0, y: 0, width: 20, height: 20 }),
    [],
  );
  const clipped = wakes;
  motion.sample((now += 10));
  assert.equal(wakes, clipped);
});

test("a tap transfers focus after the native click and a dismissed menu drops the pending transfer", (t) => {
  const { select, surface, pointer } = setup(t);
  for (const dismiss of [true, false]) {
    pointer("pointerdown", center(anchor), { pointerType: "touch" });
    pointer("pointerup", center(anchor), { pointerType: "touch" });
    assert.equal(select.isOpen, true);
    surface.focus(); // Touch browsers run their default mouse focus action after pointerup.
    if (dismiss) select.close();
    window.dispatchEvent(new Event("click"));
    assert.equal(document.activeElement, dismiss ? surface : select.trigger);
    assert.equal(select.isOpen, !dismiss);
  }
});

test("keyboard navigation highlights without editing, Escape cancels and explicit acceptance commits once", (t) => {
  const { select, changes, key, active, open } = setup(t);
  open();
  key("End");
  assert.equal(active(), "fruit-option-4");
  assert.equal(select.trigger.value, "fruit-1");
  assert.deepEqual(changes, []);
  assert.equal(key("Escape").defaultPrevented, true);
  assert.equal(select.isOpen, false);
  assert.equal(select.trigger.value, "fruit-1");
  assert.equal(document.activeElement, select.trigger);
  open();
  key("ArrowDown");
  key("ArrowDown");
  key("ArrowUp");
  key(" ");
  assert.deepEqual(changes, ["fruit-2"]);
  open();
  key("Enter");
  assert.deepEqual(
    changes,
    ["fruit-2"],
    "reaccepting the selected option creates no change",
  );
});

test("Tab, focus loss and document shortcuts dismiss without consuming focus navigation or edits", (t) => {
  const { select, changes, open, key } = setup(t);
  open();
  key("ArrowDown");
  assert.equal(key("Tab").defaultPrevented, false);
  assert.equal(select.isOpen, false);
  const next = new ElementStub("button");
  next.focus();
  assert.equal(document.activeElement, next);
  open();
  next.focus();
  assert.equal(select.isOpen, false);
  open();
  key("End");
  assert.equal(key("z", { metaKey: true }).defaultPrevented, false);
  assert.equal(select.isOpen, false);
  assert.deepEqual(changes, []);
});

test("typeahead searches labels, cycles repeated letters and ignores composition", (t) => {
  const { select, open, key, active, changes } = setup(t);
  open();
  key("b");
  assert.equal(active(), "fruit-option-2");
  key("b");
  assert.equal(active(), "fruit-option-3");
  key("b");
  assert.equal(active(), "fruit-option-2");
  key("Escape");
  open();
  key("a");
  key("p");
  key("r");
  assert.equal(active(), "fruit-option-1");
  assert.equal(key("c", { isComposing: true }).defaultPrevented, false);
  assert.equal(active(), "fruit-option-1");
  key("Enter");
  assert.deepEqual(changes, ["fruit-2"]);
  assert.equal(select.trigger.textContent, "Apricot");
});

test("keyboard navigation reveals distant choices and wheel scrolling stays inside the popup", (t) => {
  const items = Array.from({ length: 40 }, (_, i) => ({
    value: `value-${i}`,
    label: `Choice ${i}`,
  }));
  const { select, open, key, active, rows, rowPoint, wheel } = setup(
    t,
    items,
    "value-35",
  );
  open();
  assert.equal(active(), "fruit-option-35");
  rowPoint(35);
  key("End");
  rowPoint(39);
  key("Home");
  assert.equal(rows()[0].rectangles[0].id, "fruit-row-0");
  const point = rowPoint(0);
  const scrolled = wheel(point, { deltaY: 2, deltaMode: 1 });
  assert.equal(scrolled.handled, true);
  assert.equal(scrolled.event.defaultPrevented, true);
  assert.equal(rows()[0].rectangles[0].id, "fruit-row-2");
  wheel(point, { ctrlKey: true, deltaY: 500 });
  assert.equal(rows()[0].rectangles[0].id, "fruit-row-2");
  assert.equal(wheel({ x: 10, y: 10 }).handled, false);
  key("Home");
  key("PageDown");
  assert.equal(active(), "fruit-option-8");
  rowPoint(8);
  key("PageUp");
  assert.equal(active(), "fruit-option-0");
  rowPoint(0);
  assert.equal(select.trigger.value, "value-35");
});

test("scrollbar track clicks and captured thumb drags scroll without selecting options", (t) => {
  const items = Array.from({ length: 40 }, (_, i) => ({
    value: `value-${i}`,
    label: `Choice ${i}`,
  }));
  const { select, surface, open, pointer, rows, changes } = setup(t, items);
  const thumb = () =>
    select.popupLayers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "fruit-scrollbar");
  open();
  const clip = rows()[0].clip;
  const trackBottom = {
    x: thumb().x + thumb().width / 2,
    y: clip.y + clip.height - 1,
  };
  pointer("pointerdown", trackBottom);
  assert.equal(surface.captures.size, 1);
  assert.equal(rows().at(-1).rectangles[0].id, "fruit-row-39");
  pointer("pointerup", trackBottom);
  assert.equal(surface.captures.size, 0);
  assert.equal(select.isOpen, true);
  pointer("pointerdown", center(thumb()));
  const aboveTrack = { x: trackBottom.x, y: clip.y - 100 };
  pointer("pointermove", aboveTrack);
  assert.equal(
    rows()[0].rectangles[0].id,
    "fruit-row-0",
    "dragging beyond the track clamps to the first option",
  );
  pointer("pointerup", aboveTrack);
  assert.equal(surface.captures.size, 0);
  assert.equal(select.pointerId, undefined);
  assert.equal(select.isOpen, true);
  assert.equal(select.trigger.value, "value-0");
  assert.deepEqual(changes, []);
});

test("pointer selection requires a matching release and survives synchronous capture loss", (t) => {
  const { select, surface, pointer, rowPoint, changes } = setup(t);
  surface.onRelease = (pointerId) =>
    pointer("lostpointercapture", { x: 0, y: 0 }, { pointerId });
  pointer("pointerdown", center(anchor));
  pointer("pointerup", center(anchor));
  assert.equal(select.isOpen, true);
  const second = rowPoint(1),
    third = rowPoint(2);
  pointer("pointerdown", second);
  pointer("pointerup", second, { pointerId: 2 });
  assert.equal(select.pointerId, 1);
  assert.deepEqual(changes, []);
  pointer("pointerup", third);
  assert.deepEqual(changes, []);
  assert.equal(surface.captures.size, 0);
  pointer("pointerdown", second);
  pointer("pointercancel", second);
  pointer("pointerup", second);
  assert.deepEqual(changes, []);
  assert.equal(surface.captures.size, 0);
  pointer("pointerdown", second);
  pointer("pointerup", second);
  assert.deepEqual(changes, ["fruit-2"]);
  assert.equal(select.isOpen, false);
  assert.equal(surface.captures.size, 0);
  assert.equal(document.activeElement, select.trigger);
});

test("outside presses and window blur dismiss without committing or swallowing the outside event", (t) => {
  const { select, open, key, changes } = setup(t);
  open();
  key("ArrowDown");
  const outside = Object.assign(
    new Event("pointerdown", { cancelable: true }),
    { clientX: 10, clientY: 10 },
  );
  window.dispatchEvent(outside);
  assert.equal(select.isOpen, false);
  assert.equal(outside.defaultPrevented, false);
  open();
  key("End");
  window.dispatchEvent(new Event("blur"));
  assert.equal(select.isOpen, false);
  assert.deepEqual(changes, []);
});

test("disabling, hiding, changing value or changing owner cancels pending selection and capture", (t) => {
  const { select, open, pointer, rowPoint, surface, changes } = setup(t);
  open();
  pointer("pointerdown", rowPoint(2));
  select.update("fruit-1", anchor, false, "second");
  assert.equal(select.isOpen, false);
  assert.equal(surface.captures.size, 0);
  open();
  select.update("fruit-4", anchor, false, "second");
  assert.equal(select.isOpen, false);
  assert.equal(select.trigger.textContent, "Blueberry");
  open();
  select.update("fruit-4", anchor, true, "second");
  assert.equal(select.isOpen, false);
  assert.equal(select.trigger.disabled, true);
  select.trigger.dispatchEvent(new Event("click"));
  assert.equal(select.isOpen, false);
  select.update("fruit-4", undefined, false, "second");
  assert.equal(select.trigger.hidden, true);
  assert.deepEqual(select.layers, []);
  assert.equal(select.hit(center(anchor)), false);
  assert.deepEqual(changes, []);
});

test("a saved unlisted value can be displayed without adding it to the choices", (t) => {
  const { select, element, key, open, rows, changes } = setup(
    t,
    options,
    "legacy",
    undefined,
    undefined,
    undefined,
    () => "Saved value",
  );
  assert.equal(select.trigger.textContent, "Saved value");
  open();
  assert.equal(rows().length, options.length);
  assert.ok(
    element("fruit-listbox").children.every(
      (child) => child.attributes.get("aria-selected") === "false",
    ),
  );
  key("Enter");
  assert.equal(select.trigger.textContent, "Apple");
  assert.deepEqual(changes, ["fruit-1"]);
});

test("empty selects expose a placeholder and cannot open", (t) => {
  const { select, key, pointer, changes, opens } = setup(t, []);
  assert.equal(select.trigger.textContent, "Choose a fruit");
  assert.equal(select.trigger.disabled, true);
  select.trigger.focus();
  key("Enter");
  select.trigger.dispatchEvent(new Event("click"));
  pointer("pointerdown", center(anchor));
  pointer("pointerup", center(anchor));
  assert.equal(select.isOpen, false);
  assert.deepEqual(select.popupLayers, []);
  assert.deepEqual(changes, []);
  assert.deepEqual(opens, []);
});
