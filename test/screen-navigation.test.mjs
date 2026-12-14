import assert from "node:assert/strict";
import test from "node:test";
import { createMotion } from "../src/core/motion.ts";
import { themeColor } from "../src/theme.ts";

const { createScreenNavigation } = await import("../src/screen-navigation.ts");
const { appContentBounds, layoutScreenNavigation, SCREENS } =
  await import("../src/app-layout.ts");
const { snapshotMetrics, restoreMetrics, updateMetric } =
  await import("../src/ui/metrics.ts");
const { snapshotTypography, restoreTypography, updateTypography } =
  await import("../src/ui/typography.ts");

class ElementStub extends EventTarget {
  constructor(tagName = "nav") {
    super();
    this.tagName = tagName;
    this.children = [];
    this.style = {};
    this.attributes = new Map();
    this.clientWidth = 900;
    this.clientHeight = 720;
  }
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  matches() {
    return false;
  }
  focus() {
    if (document.activeElement !== this)
      document.activeElement?.dispatchEvent(new Event("blur"));
    document.activeElement = this;
    this.dispatchEvent(new Event("focus"));
  }
}

function setup(t, motion) {
  const previous = new Map(
    ["document", "window"].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );
  globalThis.document = {
    createElement: (tag) => new ElementStub(tag),
    activeElement: undefined,
  };
  globalThis.window = new EventTarget();
  const metrics = snapshotMetrics();
  const typography = snapshotTypography();
  const surface = new ElementStub();
  const changes = [];
  const backChanges = [];
  const navigation = createScreenNavigation(
    surface,
    (screen) => {
      changes.push(screen);
      navigation.setScreen(screen);
    },
    motion,
    undefined,
    () => {
      backChanges.push("icons");
      navigation.setScreen("icons");
      navigation.setBackVisible(false);
    },
  );
  navigation.setScreen("components");
  const all = (element) => [element, ...element.children.flatMap(all)];
  const button = (id) => all(surface).find((element) => element.id === id);
  const toolbar = surface.children[0];
  const tabs = all(surface).find(
    (element) => element.getAttribute("role") === "tablist",
  );
  const key = (id, value) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      key: value,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
    });
    button(id).dispatchEvent(event);
    return event;
  };
  t.after(() => {
    navigation.destroy();
    restoreMetrics(metrics);
    restoreTypography(typography);
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return {
    navigation,
    surface,
    toolbar,
    tabs,
    changes,
    backChanges,
    button,
    key,
  };
}

test("navigation exposes the four screens while inspectors remain persistent", (t) => {
  const { navigation, surface, tabs, changes, backChanges, button } = setup(t);
  assert.deepEqual(
    tabs.children.map((element) => element.id),
    SCREENS.map((screen) => `screen-${screen}`),
  );
  assert.equal(tabs.getAttribute("aria-orientation"), "horizontal");
  assert.equal(button("theme-toggle"), undefined);
  assert.equal(surface.children.length, 1);
  assert.equal(button("screen-back").hidden, true);
  assert.equal(button("screen-back").disabled, true);
  assert.equal(button("screen-back").tabIndex, -1);
  assert.ok(
    !navigation.overlay.rectangles.some((rect) => rect.id === "app-tab-back"),
  );
  assert.ok(
    !navigation.overlay.tooltipTargets.some(
      (target) => target.id === "screen-back",
    ),
  );
  button("screen-back").dispatchEvent(new Event("click"));
  assert.deepEqual(backChanges, []);
  assert.equal(
    button("screen-components").getAttribute("aria-selected"),
    "true",
  );
  button("screen-editor").dispatchEvent(new Event("click"));
  assert.equal(
    button("screen-components").getAttribute("aria-selected"),
    "false",
  );
  assert.equal(button("screen-editor").getAttribute("aria-selected"), "true");
  assert.deepEqual(changes, ["editor"]);
});

test("a held floating tab keeps its glass press until the owning key or pointer releases", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { navigation, button, key } = setup(t, motion);
  const tab = button("screen-editor");
  const fill = () =>
    navigation.overlay.rectangles.find((rect) => rect.id === "app-tab-editor")
      .fill.color;
  const send = (target, type, properties) =>
    target.dispatchEvent(Object.assign(new Event(type), properties));
  const light = themeColor("text");
  const idle = { ...light, a: 0 },
    pressed = { ...light, a: light.a * 0.18 },
    hovered = { ...light, a: light.a * 0.1 };
  assert.deepEqual(fill(), idle);
  tab.focus();
  key("screen-editor", " ");
  fill();
  send(window, "keyup", { key: "Shift" });
  motion.sample((now += 60));
  assert.deepEqual(fill(), pressed);
  send(window, "keyup", { key: " " });
  fill();
  motion.sample((now += 110));
  assert.deepEqual(fill(), idle);
  send(tab, "pointerenter", {});
  send(tab, "pointerdown", { isPrimary: true, button: 0, pointerId: 1 });
  fill();
  send(window, "pointerup", { pointerId: 2 });
  motion.sample((now += 60));
  assert.deepEqual(fill(), pressed);
  send(window, "pointercancel", { pointerId: 1 });
  fill();
  motion.sample((now += 110));
  assert.deepEqual(fill(), hovered);
});

test("horizontal navigation keys move focus and select screens with wraparound", (t) => {
  const { button, key, changes } = setup(t);
  for (const [pressed, target] of [
    ["ArrowLeft", "icons"],
    ["ArrowRight", "text"],
    ["Home", "editor"],
    ["End", "text"],
  ]) {
    button("screen-components").focus();
    assert.equal(key("screen-components", pressed).defaultPrevented, true);
    assert.equal(document.activeElement, button(`screen-${target}`));
    assert.equal(
      button(`screen-${target}`).getAttribute("aria-selected"),
      "true",
    );
  }
  assert.equal(
    button("screen-text").getAttribute("aria-controls"),
    "text-screen",
  );
  const count = changes.length;
  assert.equal(key("screen-components", "ArrowUp").defaultPrevented, true);
  assert.equal(key("screen-components", "ArrowDown").defaultPrevented, true);
  assert.equal(changes.length, count);
  assert.equal(document.activeElement, button("screen-text"));
});

test("typography, padding and viewport size update the floating pill and native hit areas together", (t) => {
  const { navigation, surface, toolbar, tabs, button } = setup(t);
  const before = button("screen-components").style.cssText;
  assert.equal(navigation.overlay.icons[0].width, 16);
  updateTypography({ baseSize: 28 });
  assert.equal(navigation.overlay.icons[0].width, 33);
  assert.notEqual(button("screen-components").style.cssText, before);
  updateMetric("controlPaddingYEm", 1);
  updateMetric("toolbarGap", 10);
  const overlay = navigation.overlay;
  const layout = layoutScreenNavigation(
    surface.clientWidth,
    surface.clientHeight,
  );
  assert.deepEqual(appContentBounds(900, surface.clientHeight), {
    x: 0,
    y: 0,
    width: 900,
    height: surface.clientHeight,
  });
  assert.equal(surface.style.width, undefined);
  assert.equal(
    toolbar.style.cssText,
    `left:${layout.bounds.x}px;top:${layout.bounds.y}px;width:${layout.bounds.width}px;height:${layout.bounds.height}px`,
  );
  for (const bounds of layout.buttons) {
    assert.equal(bounds.width, 83);
    assert.equal(bounds.height, bounds.width);
    const id = `screen-${bounds.action}`;
    const hit = bounds.hitBounds;
    assert.equal(
      button(id).style.cssText,
      `left:${hit.x - layout.bounds.x}px;top:${hit.y - layout.bounds.y}px;width:${hit.width}px;height:${hit.height}px`,
    );
    const drawing = overlay.rectangles.find(
      (rect) => rect.id === `app-tab-${bounds.action}`,
    );
    assert.deepEqual(
      {
        x: drawing.x,
        y: drawing.y,
        width: drawing.width,
        height: drawing.height,
      },
      { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    );
  }
  assert.ok(
    overlay.icons.every((icon) => icon.width === 33 && icon.height === 33),
  );
  const wideHitAreas = tabs.children.map((tab) => tab.style.cssText);
  surface.clientWidth = 100;
  surface.clientHeight = 100;
  const compact = navigation.overlay;
  const panel = compact.rectangles[0];
  const last = compact.rectangles.find(
    (rect) => rect.id === "app-tab-components",
  );
  assert.ok(
    panel.x >= 0 &&
      panel.y >= 0 &&
      panel.x + panel.width <= 100 &&
      panel.y + panel.height <= 100,
  );
  assert.equal(last.width, last.height);
  assert.ok(
    compact.icons.every(
      (icon) => icon.width < last.width && icon.width === icon.height,
    ),
  );
  assert.notDeepEqual(
    tabs.children.map((tab) => tab.style.cssText),
    wideHitAreas,
  );
});

test("glass navigation retains selection, luminous hover and keyboard focus with tooltips below", (t) => {
  const { navigation, button } = setup(t);
  const editor = button("screen-editor");
  editor.matches = () => true;
  editor.focus();
  editor.dispatchEvent(new Event("pointerenter"));
  const overlay = navigation.overlay;
  const panel = overlay.rectangles.find((rect) => rect.id === "app-navigation");
  assert.equal(panel.fill.type, "liquid-glass");
  assert.equal(panel.shadow, "glass");
  assert.equal(panel.cornerRadius, panel.height / 2);
  assert.equal(
    overlay.rectangles.find((rect) => rect.id === "app-tab-editor").shadow,
    "focus",
  );
  assert.ok(
    overlay.rectangles.some((rect) => rect.id === "app-tab-editor-halo"),
  );
  assert.deepEqual(
    overlay.rectangles.find((rect) => rect.id === "app-tab-components").fill
      .color,
    themeColor("accent"),
  );
  assert.ok(
    !overlay.rectangles.some((rect) => rect.id === "app-tab-components-halo"),
  );
  const target = overlay.tooltipTargets.find(
    (target) => target.id === "screen-editor",
  );
  assert.equal(target.side, "bottom");
  assert.equal(target.hovered, true);
  assert.equal(target.focused, true);
  assert.equal(target.anchor.y + target.anchor.height, panel.y + panel.height);
});

test("native tab hit areas cover only the compact pill and wheel blocking stays inside it", (t) => {
  const { navigation, surface, toolbar, button } = setup(t);
  const layout = layoutScreenNavigation(
    surface.clientWidth,
    surface.clientHeight,
  );
  const first = layout.buttons[0].hitBounds,
    last = layout.buttons.at(-1).hitBounds;
  assert.equal(first.x, layout.bounds.x);
  assert.equal(last.x + last.width, layout.bounds.x + layout.bounds.width);
  for (const [index, { action, hitBounds: hit }] of layout.buttons.entries()) {
    assert.equal(hit.y, layout.bounds.y);
    assert.equal(hit.height, layout.bounds.height);
    if (index) {
      const previous = layout.buttons[index - 1].hitBounds;
      assert.equal(previous.x + previous.width, hit.x);
    }
    assert.equal(
      button(`screen-${action}`).style.cssText,
      `left:${hit.x - layout.bounds.x}px;top:0px;width:${hit.width}px;height:${hit.height}px`,
    );
  }
  const outside = new Event("wheel", { cancelable: true });
  surface.dispatchEvent(outside);
  assert.equal(outside.defaultPrevented, false);
  const inside = new Event("wheel", { cancelable: true });
  toolbar.dispatchEvent(inside);
  assert.equal(inside.defaultPrevented, true);
  navigation.destroy();
  const afterDestroy = new Event("wheel", { cancelable: true });
  toolbar.dispatchEvent(afterDestroy);
  assert.equal(afterDestroy.defaultPrevented, false);
});

test("icon editing replaces screen tabs with a compact Back action and restores them on return", (t) => {
  const {
    navigation,
    surface,
    toolbar,
    tabs,
    button,
    key,
    changes,
    backChanges,
  } = setup(t);
  navigation.setScreen("icons");
  button("screen-icons").focus();
  const original = navigation.overlay.rectangles[0];
  navigation.setBackVisible(true);
  const back = button("screen-back");
  assert.equal(toolbar.children[0], back);
  assert.equal(back.hidden, false);
  assert.equal(back.disabled, false);
  assert.equal(back.tabIndex, 0);
  assert.equal(back.getAttribute("role"), null);
  assert.equal(back.getAttribute("aria-selected"), null);
  assert.equal(back.getAttribute("aria-label"), "Back to icons");
  assert.equal(
    document.activeElement,
    back,
    "focus transfers from a disappearing screen tab to Back",
  );
  assert.equal(
    button("screen-icons").getAttribute("aria-controls"),
    "icon-editor-screen",
  );
  assert.deepEqual(
    tabs.children.map((tab) => tab.id),
    SCREENS.map((screen) => `screen-${screen}`),
  );
  assert.equal(tabs.hidden, true);
  assert.ok(
    tabs.children.every(
      (tab) => tab.hidden && tab.disabled && tab.tabIndex === -1,
    ),
  );
  const layout = layoutScreenNavigation(
    surface.clientWidth,
    surface.clientHeight,
    undefined,
    true,
  );
  const overlay = navigation.overlay;
  assert.deepEqual(
    layout.buttons.map((item) => item.action),
    ["back"],
  );
  assert.ok(layout.bounds.width < original.width);
  assert.equal(
    layout.bounds.width,
    layout.bounds.height,
    "one round action uses a compact circular pill",
  );
  const backHit = layout.buttons[0].hitBounds;
  assert.deepEqual(backHit, {
    x: layout.bounds.x,
    y: layout.bounds.y,
    width: layout.bounds.width,
    height: layout.bounds.height,
  });
  assert.equal(
    back.style.cssText,
    `left:0px;top:0px;width:${backHit.width}px;height:${backHit.height}px`,
  );
  assert.deepEqual(
    overlay.tooltipTargets.map((target) => target.id),
    ["screen-back"],
  );
  assert.equal(
    overlay.rectangles.find((rect) => rect.id === "app-tab-back").fill.color.a,
    0,
  );
  assert.ok(
    SCREENS.every(
      (screen) =>
        !overlay.rectangles.some((rect) => rect.id === `app-tab-${screen}`),
    ),
  );
  assert.equal(overlay.icons.length, 1);
  navigation.setScreen("icons");
  assert.ok(
    tabs.children.every((tab) => tab.tabIndex === -1),
    "selection updates do not restore hidden tab stops",
  );
  assert.equal(key("screen-back", "ArrowUp").defaultPrevented, true);
  assert.equal(key("screen-back", "ArrowDown").defaultPrevented, true);
  key("screen-back", "Enter");
  back.dispatchEvent(new Event("click"));
  assert.deepEqual(backChanges, ["icons"]);
  assert.equal(back.hidden, true);
  assert.equal(document.activeElement, button("screen-icons"));
  assert.equal(tabs.hidden, false);
  assert.ok(tabs.children.every((tab) => !tab.hidden && !tab.disabled));
  assert.deepEqual(
    tabs.children.map((tab) => tab.tabIndex),
    [-1, 0, -1, -1],
  );
  assert.equal(
    button("screen-icons").getAttribute("aria-controls"),
    "icon-catalog-screen",
  );
  assert.equal(navigation.overlay.rectangles[0].width, original.width);
  assert.deepEqual(
    navigation.overlay.tooltipTargets.map((target) => target.id),
    SCREENS.map((screen) => `screen-${screen}`),
  );
  button("screen-editor").focus();
  key("screen-editor", "ArrowLeft");
  assert.equal(
    document.activeElement,
    button("screen-text"),
    "restored tab arrows wrap within the screen tablist",
  );
  assert.deepEqual(changes, ["text"]);
});
