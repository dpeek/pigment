import assert from "node:assert/strict";
import test from "node:test";
import { createMotion } from "../src/core/motion.ts";
import { setMaxListeners } from "node:events";

const { createComponentsScreen } = await import("../src/screens/components.ts");
const { iconCatalog } = await import("../src/icons/index.ts");
const { UI_SHADOWS } = await import("../src/ui.ts");
const { snapshotTheme, restoreTheme, themeColor, updateThemeColor } =
  await import("../src/theme.ts");
const { resolveListRowSize } = await import("../src/ui/list-row-layout.ts");
const { snapshotMetrics, restoreMetrics, updateMetric } =
  await import("../src/ui/metrics.ts");
const { scrollTrackWidth } = await import("../src/ui/scroll-container.ts");
const { measureText } = await import("../src/ui/text.ts");
const { snapshotTypography, restoreTypography, updateTypography } =
  await import("../src/ui/typography.ts");
const { layoutThemeToolbar } =
  await import("../src/ui/theme-toolbar-layout.ts");

class ElementStub extends EventTarget {
  constructor(tagName = "section") {
    super();
    this.tagName = tagName;
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.scrollLeft = 0;
    this.scrollTop = 0;
    this.attributes = new Map();
    this.captures = new Set();
    this.clientWidth = 1000;
    this.clientHeight = 800;
  }
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  prepend(...children) {
    for (const child of children) child.parent = this;
    this.children.unshift(...children);
  }
  classList = { add() {} };
  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }
  remove() {
    if (this.parent)
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  contains(element) {
    return (
      element === this || this.children.some((child) => child.contains(element))
    );
  }
  closest(selector) {
    return this.tagName === selector
      ? this
      : (this.parent?.closest(selector) ?? null);
  }
  matches() {
    return document.activeElement === this;
  }
  focus() {
    if (this.disabled) return;
    if (document.activeElement !== this) document.activeElement?.blur();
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
    const parent = this.parent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const left = parent.left + (parseFloat(this.style.left) || 0),
      top = parent.top + (parseFloat(this.style.top) || 0);
    const width =
      this.style.width === undefined
        ? this.clientWidth
        : parseFloat(this.style.width);
    const height =
      this.style.height === undefined
        ? this.clientHeight
        : parseFloat(this.style.height);
    return {
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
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
const event = (type, data = {}) =>
  Object.assign(new Event(type, { cancelable: true }), data);
const key = (key) => window.dispatchEvent(event("keydown", { key }));

function setup(t, onPageChange, motion, historyToolbarTop) {
  setMaxListeners(1000);
  const globals = {
    Element: ElementStub,
    window: new EventTarget(),
    document: { createElement: (tag) => new ElementStub(tag) },
    OffscreenCanvas: class {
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
    },
  };
  const old = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  Object.assign(globalThis, globals);
  const theme = snapshotTheme();
  const metrics = snapshotMetrics();
  const typography = snapshotTypography();
  const surface = new ElementStub();
  const screen = createComponentsScreen(
    surface,
    onPageChange,
    motion,
    historyToolbarTop,
  );
  screen.setActive(true);
  const find = (id) =>
    descendants(surface).find((element) => element.id === id);
  const axis = (name, value) => {
    const select = find("button-axis-" + name);
    select.focus();
    key("Home");
    for (let i = 0; i < ["variant", "state", "size"].indexOf(value); i++)
      key("ArrowDown");
    key("Enter");
    assert.equal(select.value, value);
  };
  t.after(() => {
    screen.destroy();
    restoreTheme(theme);
    restoreMetrics(metrics);
    restoreTypography(typography);
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { screen, surface, find, axis };
}

function specimens(screen) {
  return screen.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .filter(({ id }) => id.startsWith("button-sample-"));
}
function named(surface, tag) {
  if (surface.hidden || surface.inert) return [];
  return surface.children.flatMap((child) => [
    ...(child.tagName === tag && !child.hidden && !child.inert ? [child] : []),
    ...named(child, tag),
  ]);
}
const paintedRect = (screen, id) =>
  screen.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((item) => item.id === id);
const center = (bounds) => ({
  clientX: bounds.x + bounds.width / 2,
  clientY: bounds.y + bounds.height / 2,
});
function pressAndRelease(surface, point, pointerType = "mouse", pointerId = 2) {
  for (const type of ["pointerdown", "pointerup"])
    surface.dispatchEvent(
      event(type, {
        ...point,
        isPrimary: true,
        pointerId,
        button: 0,
        buttons: type === "pointerdown" ? 1 : 0,
        pointerType,
      }),
    );
}

test("the default matrix exposes a semantic table of static medium buttons with the matching painted states", (t) => {
  const { screen, surface } = setup(t);
  const comboboxes = named(surface, "button").filter(
    (item) =>
      item.id?.startsWith("button-axis-") &&
      item.getAttribute("role") === "combobox",
  );
  assert.deepEqual(
    comboboxes.map((select) => [
      select.getAttribute("aria-label"),
      select.value,
    ]),
    [
      ["Columns", "variant"],
      ["Rows", "state"],
    ],
  );
  for (const trigger of comboboxes) {
    assert.equal(trigger.getAttribute("aria-haspopup"), "listbox");
    const listbox = descendants(surface).find(
      (element) => element.id === trigger.getAttribute("aria-controls"),
    );
    assert.equal(listbox.getAttribute("role"), "listbox");
    assert.deepEqual(
      listbox.children.map((option) => option.textContent),
      ["Variant", "State", "Size"],
    );
    assert.ok(listbox.hidden);
  }
  assert.equal(named(surface, "td").length, 18);
  assert.deepEqual(
    named(surface, "th")
      .filter((item) => item.scope === "row")
      .map((item) => item.textContent),
    ["Default", "Hover", "Pressed", "Selected", "Focus", "Disabled"],
  );
  assert.ok(
    named(surface, "caption")[0].textContent.includes("Size is Medium"),
  );
  assert.ok(
    named(surface, "button").every(
      (item) => !item.id?.startsWith("component-button-"),
    ),
  );
  const samples = specimens(screen);
  assert.equal(samples.length, 18);
  const sample = (state) =>
    samples.find(({ id }) => id === "button-sample-icon-" + state + "-medium");
  assert.equal(sample("default").height, 32);
  for (const [state, token] of [
    ["default", "surface"],
    ["hover", "hover"],
    ["pressed", "pressed"],
    ["selected", "accent"],
  ]) {
    assert.deepEqual(sample(state).fill.color, themeColor(token));
  }
  assert.equal(sample("focus").shadow, "focus");
});

test("choosing the opposite axis transposes the table and every distinct axis pair is reachable", (t) => {
  const { screen, surface, find, axis } = setup(t);
  axis("columns", "state");
  assert.equal(find("button-axis-rows").value, "variant");
  const axisValues = { state: 6, size: 3, variant: 3 };
  for (const columns of Object.keys(axisValues)) {
    axis("columns", columns);
    for (const rows of Object.keys(axisValues).filter(
      (value) => value !== columns,
    )) {
      axis("rows", rows);
      assert.equal(find("button-axis-columns").value, columns);
      assert.equal(
        named(surface, "th").filter((item) => item.scope === "row").length,
        axisValues[rows],
      );
      const sampleIds = specimens(screen).map((rect) => rect.id);
      assert.equal(
        new Set(sampleIds).size,
        axisValues[rows] * axisValues[columns],
      );
      assert.equal(named(surface, "td").length, sampleIds.length);
    }
  }
});

test("a scrolled axis field and its painted menu accept pointer and wheel input within the preview", (t) => {
  const { screen, surface, find } = setup(t);
  surface.clientWidth = 390;
  surface.clientHeight = 640;
  const scroller = find("button-matrix-scroll");
  scroller.scrollTop = 22;
  const rect = (id) => paintedRect(screen, id);
  pressAndRelease(surface, center(rect("button-axis-columns")));
  const trigger = find("button-axis-columns");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(document.activeElement, trigger);
  const popup = rect("button-axis-columns-select-popup"),
    clip = screen.overlay.clip;
  assert.ok(
    popup.x >= clip.x &&
      popup.y >= clip.y &&
      popup.x + popup.width <= clip.x + clip.width &&
      popup.y + popup.height <= clip.y + clip.height,
  );
  const wheel = event("wheel", { ...center(popup), deltaY: 20, deltaMode: 0 });
  surface.dispatchEvent(wheel);
  assert.ok(wheel.defaultPrevented);
  assert.equal(scroller.scrollTop, 22);
  pressAndRelease(surface, center(rect("button-axis-columns-row-1")));
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(trigger.value, "state");
  assert.equal(find("button-axis-rows").value, "variant");
  assert.equal(document.activeElement, trigger);
  assert.equal(surface.captures.size, 0);
});

test("a touch selecting an option above a stepper changes only the axis", (t) => {
  const { screen, surface, find } = setup(t);
  surface.clientWidth = 390;
  surface.clientHeight = 720;
  const select = find("button-axis-columns"),
    next = find("button-fixed-next");
  const point = center(paintedRect(screen, next.id));
  const selectState = () => {
    pressAndRelease(
      surface,
      center(paintedRect(screen, select.id)),
      "touch",
      2,
    );
    const state = paintedRect(screen, "button-axis-columns-row-1");
    assert.ok(
      point.clientX >= state.x &&
        point.clientX < state.x + state.width &&
        point.clientY >= state.y &&
        point.clientY < state.y + state.height,
      "State covers the next-size arrow",
    );
    pressAndRelease(surface, point, "touch", 3);
    assert.equal(select.value, "state");
    assert.equal(select.getAttribute("aria-expanded"), "false");
  };
  // Node's EventTarget has no ancestors. Deliver the captured click to its target only if it proceeds.
  const clickNext = (detail, pointerId) => {
    const click = event("click", {
      ...point,
      pointerType: detail ? "touch" : "",
      pointerId,
      detail,
    });
    if (surface.dispatchEvent(click)) next.dispatchEvent(click);
  };
  const hasSize = (size) =>
    assert.ok(
      specimens(screen).every((sample) => sample.id.endsWith("-" + size)),
    );
  selectState();
  clickNext(1, 3);
  hasSize("medium");
  pressAndRelease(surface, point, "touch", 4);
  clickNext(1, 4);
  hasSize("large");
  selectState();
  clickNext(0, -1);
  hasSize("small");
});

test("keyboard use reveals the scrolled field, cancels a pending choice, and closes it when leaving the page", (t) => {
  const { screen, surface, find } = setup(t);
  surface.clientWidth = 390;
  surface.clientHeight = 460;
  const scroller = find("button-matrix-scroll");
  scroller.scrollTop = 120;
  void screen.overlay;
  const trigger = find("button-axis-columns");
  trigger.focus();
  assert.ok(scroller.scrollTop < 120);
  key("ArrowDown");
  key("End");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(
    find(trigger.getAttribute("aria-activedescendant")).textContent,
    "Size",
  );
  key("Escape");
  assert.equal(trigger.value, "variant");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  key("Enter");
  screen.setPage("typography");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(trigger.disabled, true);
  assert.equal(find("button-axis-columns-listbox").hidden, true);
  assert.equal(document.activeElement, surface);
  screen.setPage("button");
  assert.equal(trigger.value, "variant");
  assert.equal(trigger.disabled, false);
});

test("the remaining dimension can be varied, and its value is remembered as the axes change", (t) => {
  const { screen, surface, find, axis } = setup(t);
  const step = (direction) =>
    find("button-fixed-" + direction).dispatchEvent(event("click"));
  step("next");
  assert.ok(specimens(screen).every((sample) => sample.id.endsWith("-large")));
  axis("columns", "size");
  assert.ok(
    specimens(screen).every(({ id }) =>
      id.startsWith("button-sample-icon-text-"),
    ),
  );
  step("next");
  assert.ok(
    specimens(screen).every(({ id }) => id.startsWith("button-sample-icon-")),
  );
  axis("rows", "variant");
  step("previous");
  assert.ok(specimens(screen).every(({ id }) => id.includes("-disabled-")));
  axis("rows", "state");
  axis("columns", "variant");
  assert.ok(named(surface, "caption")[0].textContent.includes("Size is Large"));
});

test("all sizes remeasure with live typography and padding and retain the theme colors", (t) => {
  const { screen, axis } = setup(t);
  axis("rows", "size");
  const heights = () =>
    specimens(screen)
      .filter((rect) => rect.width === rect.height)
      .map((rect) => rect.height);
  const original = heights();
  assert.deepEqual(original, [29, 32, 37]);
  updateTypography({ baseSize: 28 });
  updateMetric("controlPaddingYEm", 1);
  const large = heights();
  assert.equal(large.length, 3);
  assert.ok(
    large.every(
      (height, i) => height > original[i] && (!i || height > large[i - 1]),
    ),
  );
  updateThemeColor("surface", { r: 1, g: 0, b: 0, a: 1 });
  assert.ok(
    specimens(screen).every(
      (rect) => rect.fill.color.r === 1 && rect.fill.color.g === 0,
    ),
  );
});

test("page switches restore the comparison, its scroll offsets and sensible focus", (t) => {
  const changes = [];
  const { screen, surface, find, axis } = setup(t, (page) =>
    changes.push(page),
  );
  surface.clientWidth = 390;
  surface.clientHeight = 365;
  axis("columns", "state");
  const scroll = find("button-matrix-scroll");
  scroll.scrollTop = 75;
  scroll.scrollLeft = 80;
  const before = specimens(screen)[0];
  scroll.focus();
  screen.setPage("typography");
  assert.equal(document.activeElement, surface);
  assert.equal(scroll.hidden, true);
  assert.equal(find("button-axis-columns").disabled, true);
  find("component-page-picker").focus();
  key("Home");
  key("ArrowDown");
  key("Enter");
  assert.deepEqual(changes, ["button"]);
  assert.equal(scroll.hidden, false);
  assert.equal(find("button-axis-columns").value, "state");
  assert.equal(specimens(screen)[0].x, before.x);
  assert.equal(surface.dataset.scrollOffset, "75");
  surface.clientWidth = 0;
  void screen.overlay;
  assert.equal(find("button-axis-columns").disabled, true);
});

test("the compact component picker floats above previews and owns its popup interactions", (t) => {
  const changes = [];
  const { screen, surface, find } = setup(t, (page) => changes.push(page));
  surface.clientWidth = 390;
  surface.clientHeight = 640;
  const grid = find("button-matrix-scroll");
  grid.scrollTop = 23;
  const picker = find("component-page-picker");
  pressAndRelease(surface, center(paintedRect(screen, picker.id)));
  assert.equal(picker.getAttribute("aria-expanded"), "true");
  const overlay = screen.overlay;
  const popupIndex = overlay.layers.findIndex((layer) =>
    layer.rectangles.some(
      (rect) => rect.id === "component-page-picker-select-popup",
    ),
  );
  const previewIndex = overlay.layers.findIndex((layer) =>
    layer.rectangles.some((rect) => rect.id === "button-axis-columns"),
  );
  assert.ok(
    popupIndex > previewIndex,
    "the navigation popup paints above preview controls",
  );
  const popup = paintedRect(screen, "component-page-picker-select-popup");
  assert.ok(
    popup.y + popup.height > overlay.clip.y,
    "the menu opens over the preview",
  );
  const wheel = event("wheel", { ...center(popup), deltaY: 45, deltaMode: 0 });
  surface.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented, true);
  assert.equal(grid.scrollTop, 23);
  const currentPagePoint = center(
    paintedRect(screen, "component-page-picker-row-1"),
  );
  pressAndRelease(surface, currentPagePoint, "touch", 4);
  assert.equal(picker.getAttribute("aria-expanded"), "false");
  assert.deepEqual(
    changes,
    [],
    "choosing the current page just closes the picker",
  );
  assert.equal(document.activeElement, picker);
  assert.equal(surface.captures.size, 0);
  const trailing = event("click", {
    ...currentPagePoint,
    pointerType: "touch",
    pointerId: 4,
    detail: 1,
  });
  surface.dispatchEvent(trailing);
  assert.equal(trailing.defaultPrevented, true);
  assert.equal(
    find("button-axis-columns").getAttribute("aria-expanded"),
    "false",
  );
  assert.equal(find("button-axis-rows").getAttribute("aria-expanded"), "false");
  assert.equal(grid.scrollTop, 23);
  pressAndRelease(surface, center(paintedRect(screen, picker.id)));
  pressAndRelease(
    surface,
    center(paintedRect(screen, "component-page-picker-row-0")),
    "touch",
    5,
  );
  assert.deepEqual(changes, ["typography"]);
  assert.equal(surface.dataset.componentPage, "typography");
  assert.equal(picker.getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement, picker);
  picker.focus();
  key("Enter");
  key("Escape");
  assert.equal(picker.getAttribute("aria-expanded"), "false");
  key("Enter");
  screen.setActive(false);
  assert.equal(picker.getAttribute("aria-expanded"), "false");
  assert.equal(picker.disabled, true);
  assert.equal(
    paintedRect(screen, "component-page-picker-select-popup"),
    undefined,
  );
});

test("compact component menus clear theme actions in short windows and scroll to every destination", (t) => {
  const { screen, surface, find } = setup(t);
  const picker = find("component-page-picker");
  for (const [width, height] of [
    [600, 250],
    [390, 320],
    [320, 200],
    [100, 120],
    [40, 40],
    [0, 0],
  ]) {
    surface.clientWidth = width;
    surface.clientHeight = height;
    screen.setPage("button");
    void screen.overlay;
    if (picker.disabled) {
      assert.equal(
        paintedRect(screen, "component-page-picker-select-popup"),
        undefined,
      );
      continue;
    }
    picker.focus();
    key("Enter");
    const toolbar = layoutThemeToolbar(width, height).panel;
    const popup = paintedRect(screen, "component-page-picker-select-popup");
    assert.ok(popup);
    assert.ok(
      [popup.x, popup.y, popup.width, popup.height].every(Number.isFinite),
    );
    assert.ok(popup.width >= 0 && popup.height >= 0);
    assert.ok(popup.x >= 0 && popup.x + popup.width <= width);
    assert.ok(popup.y >= 0 && popup.y + popup.height <= height);
    if (popup.height > 0)
      assert.ok(
        popup.y + popup.height <= toolbar.y,
        `${width}×${height}: the menu cannot cover the theme action toolbar`,
      );
    key("End");
    assert.equal(
      picker.getAttribute("aria-activedescendant"),
      "component-page-picker-option-5",
    );
    if (width >= 320 && height >= 250) {
      const last = screen.overlay.layers.find((layer) =>
        layer.rectangles.some(
          (rect) => rect.id === "component-page-picker-row-5",
        ),
      );
      const row = last.rectangles.find(
        (rect) => rect.id === "component-page-picker-row-5",
      );
      assert.ok(
        row.y >= last.clip.y &&
          row.y + row.height <= last.clip.y + last.clip.height,
        "keyboard navigation scrolls the final destination fully into the shortened menu",
      );
    }
    key("Enter");
    assert.equal(surface.dataset.componentPage, "numeric-field");
    assert.equal(picker.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, picker);
  }
});

test("typography still accepts wheel and touch scrolling only in the preview", (t) => {
  const { screen, surface } = setup(t);
  surface.clientWidth = 390;
  surface.clientHeight = 600;
  screen.setPage("typography");
  const viewport = screen.overlay.clip;
  const wheel = (x) => {
    const e = event("wheel", {
      clientX: x,
      clientY: viewport.y + 30,
      deltaY: 45,
      deltaMode: 0,
    });
    surface.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(wheel(viewport.x - 1), false);
  assert.equal(wheel(viewport.x + 20), true);
  assert.equal(surface.dataset.scrollOffset, "45");
  const touch = (type, y) =>
    surface.dispatchEvent(
      event(type, {
        clientX: viewport.x + 20,
        clientY: viewport.y + y,
        button: 0,
        isPrimary: true,
        pointerType: "touch",
        pointerId: 7,
      }),
    );
  touch("pointerdown", 100);
  touch("pointermove", 50);
  assert.equal(surface.dataset.scrollOffset, "95");
  screen.setPage("button");
  assert.equal(surface.hasPointerCapture(7), false);
});

test("Select configures one mounted field and keeps its committed selection across pages", (t) => {
  const { screen, surface, find } = setup(t);
  screen.setPage("select");
  const preview = find("select-preview-scroll");
  const field = find("select-sample");
  const icons = find("select-preview-icons");
  const disabled = find("select-preview-disabled");
  const paint = () =>
    screen.overlay.layers.find((layer) => layer.rectangles[0]?.id === field.id);
  const popup = () => paintedRect(screen, field.id + "-select-popup");
  const change = (input, checked) => {
    input.checked = checked;
    input.dispatchEvent(event("change"));
  };

  assert.deepEqual(
    named(preview, "button").filter(
      (item) => item.getAttribute("role") === "combobox",
    ),
    [field],
  );
  assert.equal(field.value, "rectangle");
  assert.equal(icons.checked, true);
  assert.equal(disabled.checked, false);
  assert.equal(paint().icons.length, 2);

  field.focus();
  key("f");
  assert.equal(field.getAttribute("aria-expanded"), "true");
  assert.equal(
    find(field.getAttribute("aria-activedescendant")).textContent,
    "Frame",
  );
  assert.equal(field.value, "rectangle");
  key("Escape");
  assert.equal(popup(), undefined);
  key("Enter");
  key("ArrowDown");
  key("Enter");
  assert.equal(field.value, "frame");
  field.blur();

  const initial = paint().rectangles[0];
  change(icons, false);
  assert.equal(find(field.id), field);
  assert.equal(field.value, "frame");
  assert.equal(paint().icons.length, 1);
  assert.ok(paint().rectangles[0].width < initial.width);

  pressAndRelease(surface, center(paint().rectangles[0]));
  assert.ok(popup());
  change(disabled, true);
  assert.equal(field.disabled, true);
  assert.equal(popup(), undefined);
  pressAndRelease(surface, center(paint().rectangles[0]));
  assert.equal(popup(), undefined);

  change(disabled, false);
  pressAndRelease(surface, center(paint().rectangles[0]));
  pressAndRelease(surface, center(paintedRect(screen, field.id + "-row-2")));
  assert.equal(field.value, "text");
  field.focus();
  key("f");
  assert.equal(field.getAttribute("aria-expanded"), "true");
  screen.setPage("button");
  assert.equal(document.activeElement, surface);
  assert.equal(field.getAttribute("aria-expanded"), "false");
  screen.setPage("select");
  assert.equal(field.value, "text");
  assert.equal(icons.checked, false);
  field.focus();
  key("Enter");
  assert.equal(
    find(field.getAttribute("aria-activedescendant")).textContent,
    "Text",
  );
});

test("Select reveals the sample when keyboard focus reaches it in a short viewport", (t) => {
  const { screen, surface, find } = setup(t);
  surface.clientWidth = 320;
  surface.clientHeight = 220;
  screen.setPage("select");
  const scroller = find("select-preview-scroll");
  const field = find("select-sample");
  field.focus();
  key("Enter");
  assert.ok(scroller.scrollTop > 0);
  const menu = paintedRect(screen, field.id + "-select-popup");
  const viewport = screen.overlay.clip;
  assert.ok(
    menu.x >= viewport.x && menu.x + menu.width <= viewport.x + viewport.width,
  );
  assert.ok(
    menu.y >= viewport.y &&
      menu.y + menu.height <= viewport.y + viewport.height,
  );
});

test("Numeric Field compares three value formats across five states without focusing an editor", (t) => {
  const changes = [];
  const { screen, surface, find } = setup(t, (page) => changes.push(page));
  surface.clientWidth = 1600;
  find("component-page-picker").focus();
  key("End");
  key("Enter");
  assert.deepEqual(changes, ["numeric-field"]);
  const grid = find("numeric-field-matrix-scroll");
  const formats = ["Number", "Pixels", "Em"],
    states = ["Default", "Hover", "Focus", "Invalid", "Disabled"];
  const headers = (scope) =>
    named(grid, "th")
      .filter((th) => th.scope === scope)
      .map((th) => th.textContent);
  const columns = find("numeric-field-axis-columns"),
    rows = find("numeric-field-axis-rows");
  assert.deepEqual([columns.value, rows.value], ["state", "format"]);
  assert.deepEqual(headers("col"), ["Format", ...states]);
  assert.deepEqual(headers("row"), formats);
  assert.match(
    named(grid, "caption")[0].textContent,
    /Columns by State, rows by Format/i,
  );
  const dataRows = named(grid, "tbody")[0].children;
  const values = (column) =>
    dataRows.map((row) => named(row, "td")[column].textContent);
  assert.deepEqual(values(0), ["20", "20 px", "1.4 em"]);
  assert.deepEqual(values(3), ["-", "- px", "- em"]);
  assert.equal(named(grid, "input").length, 0);

  const sample = (format, state) =>
    paintedRect(screen, "numeric-field-sample-" + format + "-" + state);
  const field = sample("number", "default");
  assert.equal(field.fill.color, themeColor("field-background"));
  assert.equal(sample("number", "hover").fill.color, themeColor("hover"));
  const focused = sample("number", "focus"),
    invalid = sample("number", "invalid");
  assert.equal(focused.shadow, "focus");
  assert.equal(focused.stroke, undefined);
  assert.equal(invalid.shadow, "invalid");
  assert.equal(invalid.stroke, undefined);
  const glow = UI_SHADOWS[invalid.shadow];
  assert.ok(
    glow.blur > 0 &&
      glow.color.a > 0 &&
      glow.color.r > glow.color.g &&
      glow.color.r > glow.color.b,
  );
  assert.equal(sample("number", "disabled").shadow, undefined);
  const focusClip = screen.overlay.layers.find((layer) =>
    layer.rectangles.some(({ id }) => id === focused.id),
  ).clip;
  const invalidClip = screen.overlay.layers.find((layer) =>
    layer.rectangles.some(({ id }) => id === invalid.id),
  ).clip;
  assert.deepEqual(invalidClip, focusClip);
  assert.ok(
    focusClip.x < focused.x &&
      focusClip.x + focusClip.width > focused.x + focused.width,
  );
  assert.ok(paintedRect(screen, focused.id + "-caret"));
  assert.ok(paintedRect(screen, invalid.id + "-caret"));
  assert.ok(sample("number", "disabled").x > field.x);
  assert.ok(sample("em", "default").y > sample("px", "default").y);
  const labels = screen.overlay.layers.flatMap((layer) => layer.labels);
  const fieldLabels = (rect) =>
    labels.filter(
      ({ x, y }) =>
        x >= rect.x &&
        x < rect.x + rect.width &&
        y >= rect.y &&
        y < rect.y + rect.height,
    );
  for (const [format, value, unit] of [
    ["number", "20", ""],
    ["px", "20", "px"],
    ["em", "1.4", "em"],
  ]) {
    const contents = fieldLabels(sample(format, "default")).map(
      ({ text }) => text,
    );
    assert.ok(contents.includes(value));
    if (unit) assert.ok(contents.includes(unit));
  }
  const valueColor = (state) =>
    fieldLabels(sample("number", state)).find(({ text }) => text === "20")
      .color;
  assert.ok(valueColor("disabled").a < valueColor("default").a);
  assert.equal(document.activeElement, find("component-page-picker"));

  columns.focus();
  key("f");
  key("Enter");
  assert.deepEqual([columns.value, rows.value], ["format", "state"]);
  assert.deepEqual(headers("col"), ["State", ...formats]);
  assert.deepEqual(headers("row"), states);
  assert.equal(named(grid, "td").length, 15);
  assert.ok(sample("number", "disabled").y > sample("number", "default").y);
  assert.ok(sample("em", "default").x > sample("px", "default").x);
  assert.equal(document.activeElement, columns);
  screen.setPage("accordion");
  assert.ok(grid.hidden && columns.disabled && rows.disabled);
  screen.setPage("numeric-field");
  assert.deepEqual([columns.value, rows.value], ["format", "state"]);
});

test("dragging the horizontal scrollbar reveals the last state in a narrow Numeric Field grid", (t) => {
  const { screen, surface, find } = setup(t);
  surface.clientWidth = 390;
  surface.clientHeight = 300;
  screen.setPage("numeric-field");
  const grid = find("numeric-field-matrix-scroll");
  const viewport = screen.overlay.clip;
  const extent = parseFloat(grid.children[0].style.width);
  assert.ok(extent > viewport.width);
  assert.equal(grid.style.scrollbarWidth, "none");
  const thumb = paintedRect(
    screen,
    "numeric-field-matrix-scroll-scrollbar-horizontal",
  );
  const track = find("numeric-field-matrix-scroll-scrollbar-horizontal-hit");
  const vertical = find("numeric-field-matrix-scroll-scrollbar-hit");
  assert.equal(
    track.getBoundingClientRect().right,
    vertical.getBoundingClientRect().left,
  );
  assert.equal(
    vertical.getBoundingClientRect().bottom,
    track.getBoundingClientRect().top,
  );
  const start = {
    ...center(thumb),
    pointerId: 7,
    isPrimary: true,
    button: 0,
    buttons: 1,
  };
  track.dispatchEvent(event("pointerdown", start));
  assert.equal(track.hasPointerCapture(7), true);
  const end = { ...start, clientX: start.clientX + extent };
  track.dispatchEvent(event("pointermove", end));
  track.dispatchEvent(event("pointerup", { ...end, buttons: 0 }));
  assert.equal(track.hasPointerCapture(7), false);
  assert.equal(grid.scrollLeft, extent - viewport.width);
  assert.equal(grid.scrollTop, 0);
  const last = paintedRect(screen, "numeric-field-sample-number-disabled");
  assert.ok(
    last.x >= viewport.x && last.x + last.width <= viewport.x + viewport.width,
  );
});

test("the Accordion preview exposes independent sections and retains their state across catalog pages", (t) => {
  const { screen, surface, find } = setup(t);
  find("component-page-picker").focus();
  key("End");
  key("ArrowUp");
  key("Enter");
  const typography = find("accordion-sample-typography"),
    padding = find("accordion-sample-padding");
  const content = (button) => find(button.getAttribute("aria-controls"));
  assert.equal(typography.getAttribute("aria-expanded"), "true");
  assert.equal(content(padding).hidden, true);
  padding.focus();
  padding.dispatchEvent(event("click"));
  assert.ok(
    screen.overlay.layers
      .flatMap(({ labels }) => labels)
      .some(({ text }) => text === "Horizontal · 0.83em"),
  );
  assert.equal(content(typography).hidden, false);
  screen.setPage("button");
  assert.equal(document.activeElement, surface);
  screen.setPage("accordion");
  assert.equal(content(padding).hidden, false);
  assert.equal(typography.getAttribute("aria-expanded"), "true");
});

test("accordion height moves the next trigger and clips its body throughout a reversal", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { screen, find } = setup(t, undefined, motion);
  screen.setPage("accordion");
  const first = find("accordion-sample-typography"),
    second = find("accordion-sample-padding");
  function layout() {
    const { layers } = screen.overlay;
    const header = layers
      .flatMap((layer) => layer.rectangles)
      .find(({ id }) => id === `${second.id}-header`);
    assert.equal(second.getBoundingClientRect().top, header.y);
    const body = layers.find((layer) =>
      layer.labels.some(({ text }) => text.startsWith("Base font size")),
    );
    const background = layers.find((layer) =>
      layer.rectangles.some(({ id }) => id === first.id),
    );
    const panel = background.rectangles.find(({ id }) => id === first.id);
    assert.equal(panel.y + panel.height + 6 + 2, header.y);
    assert.equal(
      layers
        .flatMap(({ rectangles }) => rectangles)
        .filter(({ id, fill }) => id === first.id && fill).length,
      1,
    );
    if (body)
      assert.ok(
        layers.indexOf(body) > layers.indexOf(background),
        "the revealed text paints over the unified panel",
      );
    return { y: header.y, body };
  }
  const openY = layout().y;
  first.dispatchEvent(event("click"));
  assert.equal(first.getAttribute("aria-expanded"), "false");
  assert.equal(layout().y, openY);
  motion.sample((now = 35));
  const closing = layout();
  assert.ok(closing.y < openY);
  assert.ok(closing.body.clip.height > 0);
  assert.equal(
    closing.body.clip.y + closing.body.clip.height + 2 + 6 + 2,
    closing.y,
  );
  first.dispatchEvent(event("click"));
  assert.equal(layout().y, closing.y);
  motion.sample((now += 35));
  const opening = layout();
  assert.ok(opening.y > closing.y && opening.y < openY);
  assert.ok(opening.body.clip.height > closing.body.clip.height);
  motion.sample((now += 140));
  assert.equal(layout().y, openY);
  motion.setReducedMotion(true);
  first.dispatchEvent(event("click"));
  assert.ok(layout().y < closing.y);
  assert.equal(layout().body, undefined);
});

test("compact Accordion specimens keep their hit bounds and show content beside the rail", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { screen, surface, find } = setup(t, undefined, motion);
  surface.clientWidth = 390;
  screen.setPage("accordion");
  const id = "accordion-sample-typography",
    trigger = find(id);
  const closed = paintedRect(screen, id);
  assert.equal(closed.width, closed.height);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  const padding = paintedRect(screen, "accordion-sample-padding");
  assert.equal(padding.x, closed.x);
  assert.equal(padding.width, closed.width);
  trigger.dispatchEvent(event("click"));
  motion.sample((now = 40));
  const middle = paintedRect(screen, id);
  assert.deepEqual(middle, closed);
  assert.deepEqual(paintedRect(screen, "accordion-sample-padding"), padding);
  const header = paintedRect(screen, id + "-header");
  const hit = trigger.getBoundingClientRect();
  assert.deepEqual(
    [hit.left, hit.top, hit.width, hit.height],
    [header.x, header.y, header.width, header.height],
  );
  const popover = paintedRect(screen, id + "-popover");
  assert.ok(popover.x >= closed.x + closed.width + 8);
  const content = screen.overlay.layers.find((layer) =>
    layer.labels.some(({ text }) => text.startsWith("Base font size")),
  );
  assert.equal(content.clip.x, popover.x + 2);
  assert.equal(content.clip.width, popover.width - 4);
  find("accordion-sample-padding").dispatchEvent(event("click"));
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(paintedRect(screen, id + "-popover"), undefined);
  assert.ok(paintedRect(screen, "accordion-sample-padding-popover"));
});

test("expanded and collapsed Accordions use the same rounded panel surface", (t) => {
  const { screen } = setup(t);
  screen.setPage("accordion");
  updateMetric("controlRadius", 20);
  for (const radius of [2, 0, 6]) {
    updateMetric("listItemRadius", radius);
    assert.equal(
      paintedRect(screen, "accordion-sample-typography").cornerRadius,
      10,
    );
    assert.equal(
      paintedRect(screen, "accordion-sample-padding").cornerRadius,
      10,
    );
  }
});

test("Accordion preview headers and text share the panel inset as padding, font size and width change", (t) => {
  const { screen, surface, find } = setup(t);
  screen.setPage("accordion");
  function checkContent() {
    const { layers } = screen.overlay;
    const header = layers.find(
      (layer) => layer.rectangles[0]?.id === "accordion-sample-typography",
    );
    const [triggerLabel] = header.labels,
      [panel] = header.rectangles;
    const bounds = header.rectangles.find(
      ({ id }) => id === "accordion-sample-typography-header",
    );
    const leading = header.icons.find(
      (icon) => icon.source === iconCatalog["case-sensitive"],
    );
    const chevron = header.icons.find(
      (icon) => icon.source === iconCatalog["chevron-down"],
    );
    assert.equal(bounds.x, panel.x + 2);
    assert.equal(bounds.y, panel.y + 2);
    assert.equal(bounds.width, panel.width - 4);
    const content = layers[layers.indexOf(header) + 1].labels;
    assert.equal(content.length, 2);
    for (const line of content) {
      assert.equal(line.x, bounds.x);
      assert.ok(
        line.x + measureText(line.text, line.font) <= bounds.x + bounds.width,
      );
    }
    assert.ok(leading.x + leading.width <= triggerLabel.x);
    assert.ok(
      triggerLabel.x + measureText(triggerLabel.text, triggerLabel.font) <=
        (chevron?.x ?? bounds.x + bounds.width),
    );
    return leading.x - bounds.x;
  }
  assert.equal(checkContent(), 10);
  updateMetric("controlPaddingXEm", 1.4);
  assert.equal(checkContent(), 17);
  updateTypography({ baseSize: 28 });
  assert.equal(checkContent(), 35);
  surface.clientWidth = 72;
  find("accordion-sample-typography").dispatchEvent(event("click"));
  const compact = paintedRect(screen, "accordion-sample-typography");
  const popup = paintedRect(screen, "accordion-sample-typography-popover");
  assert.ok(popup.width <= surface.clientWidth - compact.width);
  assert.ok(popup.x >= 0 && popup.x + popup.width <= surface.clientWidth);
});

test("the live Select preview remeasures its padding and icon gaps and matches the medium icon button height", (t) => {
  const { screen, surface } = setup(t);
  surface.clientWidth = 1440; // Keep both specimen columns visible at the largest type size.
  const field = () => paintedRect(screen, "select-sample");
  screen.setPage("select");
  const initial = field();
  updateMetric("controlPaddingXEm", 1.5);
  assert.equal(field().width - initial.width, 2 * (18 - 10));
  assert.equal(field().height, initial.height);
  const paddedWidth = field().width;
  updateMetric("contentGapEm", 0.75);
  assert.equal(field().width - paddedWidth, 2 * (9 - 6));
  updateMetric("controlPaddingYEm", 1);
  updateMetric("controlRadius", 9);
  assert.equal(field().height, 16 + 2 * 12);
  assert.equal(field().cornerRadius, 9);
  updateTypography({ baseSize: 28 });
  const larger = field();
  assert.ok(larger.width > initial.width);
  assert.equal(larger.height, 33 + 2 * 25);
  screen.setPage("button");
  assert.equal(
    paintedRect(screen, "button-sample-icon-default-medium").height,
    larger.height,
  );
  assert.equal(paintedRect(screen, "button-axis-columns").height, 16 + 2 * 12);
});

test("Select V2 expands around the selected label and shows it once in list order", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { screen, find, surface } = setup(t, undefined, motion);
  screen.setPage("select-v2");
  const trigger = find("select-v2-sample");
  const backgroundHit = find("select-v2-sample-background-hit");
  const list = find(trigger.getAttribute("aria-controls"));
  const panel = () => paintedRect(screen, `${trigger.id}-panel`);
  const highlight = () => paintedRect(screen, "select-v2-sample-highlight");
  const labels = () =>
    screen.overlay.layers
      .flatMap((layer) => layer.labels)
      .filter(({ text }) => text !== "Select V2");
  const optionLabels = list.children
    .filter((child) => child.getAttribute("role") === "option")
    .map((child) => child.textContent);
  const fittedWidth = (text) => {
    const { font, paddingX } = resolveListRowSize();
    return Math.ceil(measureText(text, font) + 2 * paddingX);
  };
  const closed = highlight();
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(list.hidden, true);
  assert.equal(backgroundHit.hidden, true);
  assert.equal(panel(), undefined);
  assert.equal(closed.fill.type, "liquid-glass");
  assert.equal(closed.fill.lens.rim, 0.4);
  assert.deepEqual(screen.overlay.layers[0].icons, []);
  assert.deepEqual(
    labels().map(({ text }) => text),
    ["Regular"],
  );
  assert.equal(closed.width, fittedWidth("Regular"));
  assert.equal(closed.cornerRadius, closed.height / 2);
  assert.equal(trigger.getBoundingClientRect().width, closed.width);
  const labelY = labels()[0].y;

  trigger.dispatchEvent(event("click"));
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(panel(), undefined);
  assert.deepEqual(highlight(), closed);
  motion.sample((now = 40));
  const part = panel();
  const partialHighlight = highlight();
  const choices = screen.overlay.layers.find(({ labels }) =>
    labels.some(({ text }) => text === "Medium"),
  );
  const padding = closed.x - part.x;
  assert.ok(padding > 0 && padding < 4);
  assert.ok(
    part.y < closed.y && part.y + part.height > closed.y + closed.height,
  );
  assert.equal(choices.clip.y, part.y + padding);
  assert.equal(
    choices.clip.y + choices.clip.height + padding,
    part.y + part.height,
  );
  assert.equal(highlight().y + highlight().height / 2, labelY);
  assert.equal(part.fill.type, "solid");
  assert.ok(
    part.fill.color.a > 0 && part.fill.color.a < themeColor("surface").a,
  );
  assert.equal(part.dropShadow, UI_SHADOWS.glass);
  assert.equal(partialHighlight.fill.type, "liquid-glass");
  assert.ok(
    partialHighlight.fill.color.b > closed.fill.color.b &&
      partialHighlight.fill.color.b < themeColor("accent").b,
  );
  assert.equal(part.cornerRadius, closed.cornerRadius + padding);
  assert.deepEqual(
    [
      highlight().x,
      highlight().y,
      highlight().width,
      highlight().height,
      highlight().cornerRadius,
    ],
    [
      closed.x,
      closed.y,
      part.width - 2 * padding,
      closed.height,
      closed.cornerRadius,
    ],
  );
  assert.ok(
    Math.abs(parseFloat(list.style.height) - choices.clip.height) < 0.001,
  );
  motion.sample((now = 160));
  assert.ok(panel().height > part.height && part.height > closed.height);
  const expanded = panel();
  assert.ok(expanded.width > part.width && part.width > closed.width);
  assert.equal(expanded.cornerRadius, closed.cornerRadius + 4);
  assert.equal(highlight().cornerRadius, closed.cornerRadius);
  const listWidth = fittedWidth("Extra Light") + scrollTrackWidth;
  assert.equal(highlight().width, listWidth);
  assert.deepEqual(highlight().fill.color, themeColor("accent"));
  assert.equal(highlight().dropShadow, undefined);
  assert.equal(expanded.width, listWidth + 8);
  assert.equal(highlight().x - expanded.x, 4);
  assert.equal(backgroundHit.getBoundingClientRect().width, expanded.width);
  window.dispatchEvent(
    event("pointerdown", { composedPath: () => [backgroundHit] }),
  );
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.deepEqual(
    labels().map(({ text }) => text),
    optionLabels,
  );
  assert.equal(labels().find(({ text }) => text === "Regular").y, labelY);
  assert.equal(
    find("select-v2-sample-option-3").getAttribute("aria-selected"),
    "true",
  );

  find("select-v2-sample-option-4").dispatchEvent(event("click"));
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  motion.sample((now = 200));
  assert.ok(
    panel().width < expanded.width && panel().width > fittedWidth("Medium"),
  );
  assert.ok(
    panel().cornerRadius < expanded.cornerRadius &&
      panel().cornerRadius > closed.cornerRadius,
  );
  assert.equal(highlight().cornerRadius, closed.cornerRadius);
  assert.equal(
    panel().cornerRadius,
    highlight().cornerRadius + (panel().width - highlight().width) / 2,
  );
  assert.ok(
    panel().width - highlight().width > 0 &&
      panel().width - highlight().width < 8,
  );
  motion.sample((now = 320));
  const collapsed = highlight();
  assert.equal(panel(), undefined);
  assert.deepEqual(
    [collapsed.x, collapsed.y, collapsed.height],
    [closed.x, closed.y, closed.height],
  );
  assert.equal(collapsed.cornerRadius, closed.cornerRadius);
  assert.equal(collapsed.width, fittedWidth("Medium"));
  assert.ok(collapsed.width < closed.width);
  assert.equal(trigger.getBoundingClientRect().width, collapsed.width);
  assert.deepEqual(
    labels().map(({ text }) => text),
    ["Medium"],
  );

  motion.setReducedMotion(true);
  trigger.dispatchEvent(event("click"));
  assert.deepEqual(
    labels().map(({ text }) => text),
    optionLabels,
  );
  assert.equal(labels().find(({ text }) => text === "Medium").y, labelY);
  assert.equal(highlight().y + highlight().height / 2, labelY);
  assert.equal(highlight().width, listWidth);
  assert.equal(panel().cornerRadius, expanded.cornerRadius);
  assert.equal(highlight().cornerRadius, closed.cornerRadius);
  assert.equal(
    trigger.getAttribute("aria-activedescendant"),
    "select-v2-sample-option-4",
  );
  window.dispatchEvent(event("pointerdown"));
  assert.equal(list.hidden, true);
  trigger.dispatchEvent(event("click"));
  screen.setPage("select");
  assert.equal(document.activeElement, surface);
  assert.ok(paintedRect(screen, "select-sample"));
  screen.setPage("select-v2");
  assert.equal(highlight().height, closed.height);
  assert.equal(trigger.textContent, "Medium");
  updateMetric("controlPaddingXEm", 1.5);
  assert.equal(highlight().width, fittedWidth("Medium"));
  assert.ok(highlight().width > collapsed.width);
});

test("Select V2 paints the tinted glass pill behind uniformly styled labels", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { screen, find } = setup(t, undefined, motion);
  screen.setPage("select-v2");
  const trigger = find("select-v2-sample");
  const list = find(trigger.getAttribute("aria-controls"));
  const highlightId = "select-v2-sample-highlight";
  const highlight = () => paintedRect(screen, highlightId);
  const hover = (index) =>
    list.children[index].dispatchEvent(
      event("pointermove", { pointerType: "mouse" }),
    );
  const pill = highlight();
  trigger.dispatchEvent(event("click"));
  motion.sample((now = 160));
  const menu = paintedRect(screen, `${trigger.id}-panel`);

  const items = screen.overlay.layers.find(({ labels }) =>
    labels.some(({ text }) => text === "Regular"),
  );
  const row = (text) => items.labels.find((label) => label.text === text);
  assert.ok(
    items.labels.every(({ font }) => font === resolveListRowSize().font),
  );
  assert.equal(highlight().y + highlight().height / 2, row("Regular").y);

  hover(2);
  motion.sample((now += 150));
  const first = highlight();
  assert.equal(first.y + first.height / 2, row("Light").y);
  assert.deepEqual(
    [first.x, first.width, first.height, first.cornerRadius],
    [menu.x + 4, menu.width - 8, pill.height, menu.cornerRadius - 4],
  );
  assert.equal(first.fill.type, "liquid-glass");
  assert.deepEqual(first.fill.lens, pill.fill.lens);
  const accent = themeColor("accent");
  assert.deepEqual(first.fill.color, accent);
  const { layers } = screen.overlay;
  const labelLayer = layers.find(({ labels }) =>
    labels.some(({ text }) => text === "Regular"),
  );
  const [tint, glass] = labelLayer.rectangles;
  assert.equal(tint.id, `${highlightId}-tint`);
  assert.deepEqual(tint.fill.color, { ...accent, a: accent.a * 0.44 });
  assert.deepEqual(
    glass,
    first,
    "the highlight samples the tint and paints before the text",
  );
  assert.ok(
    layers.findIndex(({ rectangles }) =>
      rectangles.some(({ id }) => id === menu.id),
    ) < layers.indexOf(labelLayer),
  );

  hover(6);
  assert.equal(highlight().y, first.y);
  motion.sample((now += 50));
  const between = highlight();
  assert.ok(
    between.y > first.y && between.y + between.height / 2 < row("Bold").y,
  );
  hover(0);
  assert.equal(highlight().y, between.y);
  motion.sample((now += 150));
  assert.equal(highlight().y + highlight().height / 2, row("Thin").y);
  assert.equal(list.children[3].getAttribute("aria-selected"), "true");

  list.dispatchEvent(event("pointerleave"));
  assert.equal(highlight().y + highlight().height / 2, row("Thin").y);
  motion.setReducedMotion(true);
  trigger.dispatchEvent(event("keydown", { key: "ArrowDown" }));
  const moved = screen.overlay.layers.find(({ labels }) =>
    labels.some(({ text }) => text === "Extra Light"),
  );
  assert.equal(
    highlight().y + highlight().height / 2,
    moved.labels.find(({ text }) => text === "Extra Light").y,
  );
  assert.equal(highlight().y + highlight().height / 2, row("Regular").y);
  assert.equal(list.children[3].getAttribute("aria-selected"), "true");
});

test("Select V2 slides keyboard choices through a fixed highlight and hands off to pointer hover", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { screen, find } = setup(t, undefined, motion);
  screen.setPage("select-v2");
  const trigger = find("select-v2-sample");
  const list = find(trigger.getAttribute("aria-controls"));
  const highlight = () => paintedRect(screen, "select-v2-sample-highlight");
  const panel = () => paintedRect(screen, `${trigger.id}-panel`);
  const thumb = () => paintedRect(screen, "select-v2-sample-scroll-thumb");
  const highlightY = () => highlight().y + highlight().height / 2;
  const labelY = (text) =>
    screen.overlay.layers
      .flatMap((layer) => layer.labels)
      .find((label) => label.text === text)?.y;
  const press = (key) => trigger.dispatchEvent(event("keydown", { key }));
  trigger.dispatchEvent(event("click"));
  motion.sample((now = 160));
  const anchor = labelY("Regular");
  const mediumStart = labelY("Medium");
  const fullPanel = panel();

  press("ArrowDown");
  assert.equal(labelY("Medium"), mediumStart);
  motion.sample((now += 50));
  assert.equal(highlightY(), anchor);
  assert.equal(thumb(), undefined);
  assert.ok(labelY("Medium") < mediumStart && labelY("Medium") > anchor);
  assert.equal(panel().y - fullPanel.y, labelY("Medium") - mediumStart);
  assert.equal(panel().height, fullPanel.height);

  const midSlide = labelY("Medium");
  press("ArrowUp");
  assert.equal(labelY("Medium"), midSlide);
  motion.sample((now += 150));
  assert.equal(highlightY(), anchor);
  assert.equal(labelY("Regular"), anchor);

  press("Home");
  motion.sample((now += 50));
  const padding = highlight().x - fullPanel.x;
  assert.ok(panel().y > fullPanel.y && panel().y < highlight().y - padding);
  motion.sample((now += 100));
  assert.equal(highlightY(), anchor);
  assert.equal(labelY("Thin"), anchor);
  assert.equal(panel().y + padding, highlight().y);
  assert.equal(panel().height, fullPanel.height);
  assert.ok(labelY("Black") > anchor);
  const viewport = list.getBoundingClientRect();
  assert.ok(
    parseFloat(list.children.at(-1).style.height) > viewport.height,
    "keyboard alignment still has space at the ends",
  );
  assert.equal(thumb(), undefined);
  assert.equal(find("select-v2-sample-scroll-track").hidden, true);
  assert.equal(
    list.style.clipPath,
    `inset(${panel().y + padding - viewport.top}px 0 0px)`,
  );
  press("End");
  motion.sample((now += 150));
  assert.equal(highlightY(), anchor);
  assert.equal(labelY("Black"), anchor);
  assert.equal(list.children[3].getAttribute("aria-selected"), "true");
  assert.equal(thumb(), undefined);
  const endPanel = panel();
  assert.equal(endPanel.height, fullPanel.height);
  assert.ok(labelY("Thin") < anchor);
  assert.equal(
    endPanel.y + endPanel.height,
    highlight().y + highlight().height + padding,
  );
  assert.equal(
    list.style.clipPath,
    `inset(0px 0 ${viewport.bottom - endPanel.y - endPanel.height + padding}px)`,
  );

  const scrollTop = list.scrollTop;
  list.children[7].dispatchEvent(
    event("pointermove", { pointerType: "mouse" }),
  );
  assert.equal(highlightY(), anchor);
  motion.sample((now += 150));
  assert.equal(labelY("Black"), anchor);
  assert.equal(list.scrollTop, scrollTop);
  assert.equal(highlightY(), labelY("Extra Bold"));

  list.scrollTop -= highlight().height;
  assert.equal(panel().height, endPanel.height);
  assert.equal(panel().y, endPanel.y + highlight().height);
});

test("Select V2 fits as many whole rows as the compact pane allows on either side of the highlight", (t) => {
  let toolbarTop;
  const { screen, find, surface } = setup(
    t,
    undefined,
    undefined,
    () => toolbarTop,
  );
  surface.clientWidth = 390;
  surface.clientHeight = 320;
  screen.setPage("select-v2");
  const trigger = find("select-v2-sample");
  const list = find(trigger.getAttribute("aria-controls"));
  const panel = () => paintedRect(screen, `${trigger.id}-panel`);
  const highlight = () => paintedRect(screen, "select-v2-sample-highlight");
  const scrollTrack = find("select-v2-sample-scroll-track");
  const thumb = () => paintedRect(screen, "select-v2-sample-scroll-thumb");
  const optionLabels = list.children
    .filter((child) => child.getAttribute("role") === "option")
    .map((child) => child.textContent);
  const labels = () =>
    screen.overlay.layers
      .flatMap((layer) => layer.labels)
      .map(({ text }) => text)
      .filter((text) => optionLabels.includes(text));
  const closedHeight = highlight().height;
  trigger.dispatchEvent(event("click"));
  const openPanel = panel();
  const contentHeight = optionLabels.length * closedHeight;
  assert.ok(openPanel.height < contentHeight);
  assert.ok(
    openPanel.y >= screen.overlay.clip.y &&
      openPanel.y + openPanel.height <=
        screen.overlay.clip.y + screen.overlay.clip.height,
  );
  assert.equal(list.style.overflowY, "auto");
  assert.equal(list.style.scrollbarWidth, "none");
  assert.ok(
    labels().includes("Light") &&
      labels().includes("Regular") &&
      labels().includes("Medium"),
  );
  assert.ok(!labels().includes("Black"));
  assert.equal(scrollTrack.hidden, false);
  const trackBounds = scrollTrack.getBoundingClientRect();
  const start = center(thumb());
  scrollTrack.dispatchEvent(
    event("pointerdown", { ...start, button: 0, pointerId: 2 }),
  );
  assert.equal(scrollTrack.hasPointerCapture(2), true);
  scrollTrack.dispatchEvent(
    event("pointermove", { clientY: trackBounds.bottom, pointerId: 2 }),
  );
  scrollTrack.dispatchEvent(event("pointerup", { pointerId: 2 }));
  assert.equal(scrollTrack.hasPointerCapture(2), false);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");

  assert.ok(labels().includes("Black"));
  assert.equal(list.scrollTop, contentHeight - parseFloat(list.style.height));
  const active = find(trigger.getAttribute("aria-activedescendant"));
  assert.ok(labels().includes(active.textContent));
  assert.ok(paintedRect(screen, "select-v2-sample-highlight"));
  assert.deepEqual(panel(), openPanel);
  trigger.dispatchEvent(event("keydown", { key: "Home" }));
  assert.ok(labels().includes("Thin"));
  assert.equal(list.scrollTop, 0);
  assert.ok(thumb());
  trigger.dispatchEvent(event("keydown", { key: "End" }));
  assert.equal(
    trigger.getAttribute("aria-activedescendant"),
    "select-v2-sample-option-8",
  );
  assert.ok(labels().includes("Black"));
  trigger.dispatchEvent(event("keydown", { key: "Escape" }));
  assert.equal(highlight().height, closedHeight);
  assert.equal(trigger.textContent, "Regular");
  trigger.dispatchEvent(event("keydown", { key: "Home" }));
  trigger.dispatchEvent(event("keydown", { key: "Enter" }));
  assert.equal(trigger.textContent, "Thin");
  trigger.dispatchEvent(event("click"));
  const anchor = highlight();
  const { clip } = screen.overlay;
  const belowCount = Math.floor(
    (clip.y + clip.height - anchor.y - anchor.height - 4) / closedHeight,
  );
  assert.deepEqual(labels(), optionLabels.slice(0, 1 + belowCount));
  trigger.dispatchEvent(event("keydown", { key: "End" }));
  const aboveCount = Math.floor((anchor.y - clip.y - 4) / closedHeight);
  assert.equal(highlight().y, anchor.y);
  assert.deepEqual(labels(), optionLabels.slice(-1 - aboveCount));
  trigger.dispatchEvent(event("keydown", { key: "Enter" }));
  assert.equal(trigger.textContent, "Black");
  assert.equal(list.children[8].getAttribute("aria-selected"), "true");

  toolbarTop = screen.overlay.clip.y + 2 * closedHeight + 8;
  trigger.dispatchEvent(event("keydown", { key: "Home" }));
  assert.deepEqual(
    labels(),
    optionLabels.slice(0, 2),
    "two rows fit even when the available height divides unevenly around the trigger",
  );
  assert.equal(panel().height, 2 * closedHeight + 8);
  assert.equal(panel().y + panel().height, toolbarTop);
});

test("the last specimen can scroll clear of visible history actions and reclaim the space when they hide", (t) => {
  let toolbarTop;
  const { screen, surface } = setup(t, undefined, undefined, () => toolbarTop);
  surface.clientWidth = 390;
  surface.clientHeight = 568;
  screen.setPage("typography");
  const previewBottom = () => {
    const { y, height } = screen.overlay.clip;
    return y + height;
  };
  assert.equal(previewBottom(), 568);
  toolbarTop = 514;
  assert.equal(previewBottom(), 514);
  surface.dispatchEvent(event("keydown", { key: "End" }));
  const lastCard = screen.overlay.rectangles.find(
    (rect) => rect.id === "typography-code",
  );
  assert.ok(lastCard.y + lastCard.height <= toolbarTop);
  toolbarTop = undefined;
  assert.equal(previewBottom(), 568);
});
