import assert from "node:assert/strict";
import test from "node:test";

const { createThemeToolbar } = await import("../src/ui/theme-toolbar.ts");
const { layoutThemeToolbar } =
  await import("../src/ui/theme-toolbar-layout.ts");
const { layoutComponentWorkspace } = await import("../src/app-layout.ts");

class ElementStub extends EventTarget {
  constructor(tagName = "div") {
    super();
    this.tagName = tagName;
    this.children = [];
    this.style = {};
    this.attributes = new Map();
    this.clientWidth = 1280;
    this.clientHeight = 720;
    this.captures = new Set();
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
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  matches(selector) {
    return selector === ":focus-visible" && document.activeElement === this;
  }
  focus() {
    if (document.activeElement !== this)
      document.activeElement?.dispatchEvent(new Event("blur"));
    document.activeElement = this;
    this.dispatchEvent(new Event("focus"));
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

function setup(t, initial = {}) {
  const originals = new Map(
    ["document", "window", "navigator"].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );
  const globals = {
    document: { createElement: (tag) => new ElementStub(tag) },
    window: new EventTarget(),
    navigator: { platform: "MacIntel" },
  };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { configurable: true, value });
  const root = new ElementStub();
  let availability = initial,
    finishes = 0;
  const performed = [];
  const toolbar = createThemeToolbar(root, {
    canPerform: (action) => !!availability[action],
    perform(action) {
      performed.push(action);
      availability = action === "undo" ? { redo: true } : {};
    },
    finishEditing() {
      finishes++;
    },
  });
  toolbar.setActive(true);
  const surface = root.children[0],
    group = surface.children[0];
  const button = (action) =>
    group.children.find((child) => child.id === `theme-${action}`);
  const emit = (target, type, extra = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), extra);
    target.dispatchEvent(event);
    return event;
  };
  const pointer = (type, x, y) =>
    emit(surface, type, {
      clientX: x,
      clientY: y,
      pointerId: 1,
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
    });
  t.after(() => {
    toolbar.destroy();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return {
    toolbar,
    surface,
    group,
    button,
    emit,
    pointer,
    performed,
    finishes: () => finishes,
    setAvailability(next) {
      availability = next;
      return toolbar.overlay;
    },
    layout: () =>
      layoutThemeToolbar(root.clientWidth, root.clientHeight, availability),
  };
}

test("theme actions hide unavailable history, resize their glass pill, and restore focus when an action disappears", (t) => {
  const { toolbar, surface, group, button, emit, performed, setAvailability } =
    setup(t);
  assert.deepEqual(toolbar.overlay.rectangles, []);
  assert.equal(group.hidden, true);
  for (const action of ["undo", "redo", "reset"])
    assert.equal(button(action).hidden, true);
  emit(button("undo"), "click");
  assert.deepEqual(performed, []);

  const overlay = setAvailability({ undo: true, reset: true });
  const panel = overlay.rectangles.find((rect) => rect.id === "theme-action");
  const { toolbarFrame, themeViewport } = layoutComponentWorkspace(1280, 720);
  assert.equal(panel.x + panel.width, toolbarFrame.x + toolbarFrame.width);
  assert.equal(panel.y + panel.height, toolbarFrame.y + toolbarFrame.height);
  assert.ok(
    panel.x + panel.width < themeViewport.x,
    "theme actions remain beside the inspector",
  );
  assert.equal(group.hidden, false);
  assert.equal(panel.fill.type, "liquid-glass");
  assert.equal(panel.shadow, "glass");
  assert.equal(panel.cornerRadius, panel.height / 2);
  assert.deepEqual(
    overlay.tooltipTargets.map(({ id }) => id),
    ["theme-undo", "theme-reset"],
  );
  assert.equal(button("redo").hidden, true);
  button("undo").focus();
  emit(button("undo"), "keydown", { key: "ArrowRight" });
  assert.equal(document.activeElement, button("reset"));
  emit(button("reset"), "keydown", { key: "Home" });
  assert.equal(document.activeElement, button("undo"));
  emit(button("undo"), "click");
  assert.deepEqual(performed, ["undo"]);
  assert.equal(document.activeElement, button("redo"));
  assert.equal(button("undo").hidden, true);
  assert.equal(button("reset").hidden, true);
  const one = toolbar.overlay.rectangles.find(
    (rect) => rect.id === "theme-action",
  );
  assert.ok(one.width < panel.width);
  assert.equal(one.x + one.width, panel.x + panel.width);
  emit(button("redo"), "click");
  assert.deepEqual(performed, ["undo", "redo"]);
  assert.deepEqual(toolbar.overlay.rectangles, []);
  assert.equal(group.hidden, true);
  assert.equal(document.activeElement, surface);
});

test("theme toolbar spacing participates in hover and click with matching press-release ownership", (t) => {
  const { toolbar, surface, pointer, layout, performed, finishes } = setup(t, {
    undo: true,
    redo: true,
    reset: true,
  });
  const current = layout(),
    [undo, redo] = current.buttons;
  const boundary = redo.hitBounds.x,
    y = current.panel.y + 1;
  pointer("pointermove", boundary - 0.1, y);
  assert.equal(
    toolbar.overlay.tooltipTargets.find(({ hovered }) => hovered)?.id,
    "theme-undo",
  );
  pointer("pointerdown", boundary - 0.1, y);
  pointer("pointerup", boundary, y);
  assert.deepEqual(
    performed,
    [],
    "crossing a hit-cell boundary cancels activation",
  );
  pointer("pointermove", boundary, y);
  assert.equal(
    toolbar.overlay.tooltipTargets.find(({ hovered }) => hovered)?.id,
    "theme-redo",
  );
  pointer("pointerdown", undo.hitBounds.x, y);
  pointer("pointerup", undo.hitBounds.x, y);
  assert.deepEqual(
    performed,
    ["undo"],
    "outer panel padding belongs to the first available action",
  );
  assert.equal(finishes(), 2);
  assert.equal(surface.captures.size, 0);
  toolbar.setActive(false);
  assert.deepEqual(toolbar.overlay.rectangles, []);
  toolbar.setActive(true);
  assert.deepEqual(
    toolbar.overlay.tooltipTargets.map(({ id }) => id),
    ["theme-redo"],
  );
});
