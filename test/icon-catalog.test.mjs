import test from "node:test";
import assert from "node:assert/strict";
import { isValidVectorGraphic, vectorGraphicKey } from "../src/core/path.ts";
import { createMotion } from "../src/core/motion.ts";
import { themeColor } from "../src/theme.ts";
import { appNavigationContentBounds } from "../src/app-layout.ts";
import { resetMetrics, updateMetric } from "../src/ui/metrics.ts";

const {
  iconCatalog,
  iconIds,
  isIconId,
  updateIconGraphic,
  originalIconGraphic,
} = await import("../src/icons/index.ts");
const { createIconCatalog } = await import("../src/screens/icon-catalog.ts");

test("catalog tiles paint interruptible feedback and release tracks as cards scroll out of view", (t) => {
  class ElementStub extends EventTarget {
    children = [];
    dataset = {};
    style = {};
    append(child) {
      this.children.push(child);
    }
    remove() {}
    setAttribute() {}
    matches(selector) {
      return this.state === selector;
    }
  }
  const document = globalThis.document;
  globalThis.document = { createElement: () => new ElementStub() };
  const surface = Object.assign(new ElementStub(), {
    clientWidth: 260,
    clientHeight: 152,
  });
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const catalog = createIconCatalog(
    surface,
    () => {},
    ["check", "select", "frame"],
    motion,
  );
  t.after(() => {
    catalog.destroy();
    if (document) globalThis.document = document;
    else delete globalThis.document;
  });
  catalog.setActive(true);
  const list = surface.children[0].children.find(
    ({ id }) => id === "icon-catalog-list",
  );
  const [first, , last] = list.children.map((item) => item.children[0]);
  const tile = (icon) =>
    catalog.overlay.rectangles.find((rect) => rect.id === `catalog-${icon}`);
  assert.deepEqual(tile("check").fill.color, themeColor("surface"));
  first.dispatchEvent(new Event("pointerenter"));
  assert.deepEqual(tile("check").fill.color, themeColor("surface"));
  motion.sample((now = 40));
  const partial = tile("check").fill.color;
  assert.ok(
    partial.r > themeColor("surface").r && partial.r < themeColor("hover").r,
  );
  first.state = ":active";
  assert.deepEqual(tile("check").fill.color, partial);
  motion.sample((now = 100));
  assert.deepEqual(tile("check").fill.color, themeColor("pressed"));
  first.state = undefined;
  assert.deepEqual(tile("check").fill.color, themeColor("pressed"));
  last.state = ":focus-visible";
  last.dispatchEvent(new Event("focus"));
  assert.equal(tile("check"), undefined);
  assert.ok(tile("frame").stroke);
  const before = requests;
  motion.sample((now = 110));
  assert.equal(requests, before);
});

test("catalog native hit areas and paint clip move together when navigation padding changes", (t) => {
  class ElementStub extends EventTarget {
    children = [];
    dataset = {};
    style = {};
    append(child) {
      this.children.push(child);
    }
    remove() {}
    setAttribute() {}
    matches() {
      return false;
    }
  }
  const document = globalThis.document;
  globalThis.document = { createElement: () => new ElementStub() };
  const surface = Object.assign(new ElementStub(), {
    clientWidth: 720,
    clientHeight: 600,
  });
  const catalog = createIconCatalog(surface, () => {}, [
    "check",
    "select",
    "frame",
  ]);
  t.after(() => {
    catalog.destroy();
    resetMetrics();
    if (document) globalThis.document = document;
    else delete globalThis.document;
  });
  catalog.setActive(true);
  const previous = catalog.overlay.clip;
  updateMetric("toolbarPadding", 14);
  const overlay = catalog.overlay;
  const viewport = appNavigationContentBounds(
    surface.clientWidth,
    surface.clientHeight,
  );
  assert.deepEqual(overlay.clip, viewport);
  assert.ok(
    viewport.y > previous.y,
    "a taller app toolbar invalidates the cached catalog layout",
  );
  const scroller = surface.children[0];
  const list = scroller.children.find(({ id }) => id === "icon-catalog-list");
  assert.equal(scroller.style.top, `${viewport.y}px`);
  assert.equal(scroller.style.height, `${viewport.height}px`);
  const first = overlay.rectangles.find((rect) => rect.id === "catalog-check");
  assert.ok(first.y >= viewport.y);
  assert.equal(
    Number.parseFloat(list.children[0].children[0].style.top) + viewport.y,
    first.y,
  );
});

test("each lower-kebab-case catalog ID resolves to editable path geometry", () => {
  assert.equal(iconIds.length, 84);
  assert.equal(new Set(iconIds).size, iconIds.length);
  assert.deepEqual(iconIds, Object.keys(iconCatalog));
  const keys = new Set();
  for (const id of iconIds) {
    const source = iconCatalog[id];
    assert.match(id, /^[a-z]+(?:-[a-z0-9]+)*$/);
    assert.equal(source.kind, "path", `${id} still uses an SVG source`);
    assert.equal(
      isValidVectorGraphic(source.graphic),
      true,
      `${id} has invalid geometry`,
    );
    keys.add(vectorGraphicKey(source.graphic));
  }
  assert.equal(
    keys.size,
    iconIds.length,
    "distinct icons have distinct coverage keys",
  );
});

test("session edits replace shared icon geometry while preserving the built-in reset source", () => {
  const original = originalIconGraphic("rectangle");
  const source = iconCatalog.rectangle;
  const edited = structuredClone(original);
  edited.shapes[0].path[0].to.x += 1;
  try {
    updateIconGraphic("rectangle", edited);
    assert.notEqual(iconCatalog.rectangle, source);
    assert.equal(iconCatalog.rectangle.graphic, edited);
    assert.equal(originalIconGraphic("rectangle"), original);
    assert.notEqual(vectorGraphicKey(edited), vectorGraphicKey(original));
    assert.equal(isIconId("corner-radius"), true);
    assert.equal(isIconId("cornerRadius"), false);
    assert.equal(isIconId("toString"), false);
    assert.throws(() => updateIconGraphic("missing", edited), RangeError);
    assert.throws(
      () =>
        updateIconGraphic("rectangle", {
          ...edited,
          viewBox: { ...edited.viewBox, width: 0 },
        }),
      RangeError,
    );
    assert.equal(
      iconCatalog.rectangle.graphic,
      edited,
      "invalid updates preserve current geometry",
    );
  } finally {
    updateIconGraphic("rectangle", original);
  }
});

test("catalog icons preserve their viewBox, paint grouping and fill or stroke style", () => {
  const filled = new Set([
    "solid",
    "play",
    "pause",
    "skip-back",
    "skip-forward",
  ]);
  const shapeCounts = {
    select: 1,
    rectangle: 1,
    frame: 4,
    unframe: 4,
    text: 3,
    duplicate: 2,
    delete: 5,
    undo: 2,
    redo: 2,
    reset: 2,
    rotation: 2,
    "corner-radius": 4,
    "stroke-width": 3,
    blur: 13,
    solid: 1,
    "liquid-glass": 2,
    image: 3,
    "linear-gradient": 3,
    "radial-gradient": 3,
    "angular-gradient": 2,
    "diamond-gradient": 2,
    "line-height": 4,
    "arrows-from-axis-vertical": 5,
    "square-padding-horizontal": 3,
    "square-padding-vertical": 3,
    "gap-horizontal": 6,
    "gap-vertical": 6,
    "flow-free": 2,
    "flow-horizontal": 2,
    "flow-vertical": 2,
    "stretch-horizontal": 4,
    "stretch-vertical": 4,
    check: 1,
    minus: 1,
    plus: 2,
    back: 2,
    "chevron-down": 1,
    "square-check": 2,
    "square-letter-i": 2,
    "align-left": 3,
    "align-center-x": 3,
    "align-right": 3,
    "align-top": 3,
    "align-center-y": 3,
    "align-bottom": 3,
    "distribute-x": 4,
    "distribute-y": 4,
    "bring-forward": 2,
    "send-backward": 2,
    "bring-to-front": 3,
    "send-to-back": 3,
    editor: 6,
    icons: 3,
    snap: 3,
    "handles-free": 5,
    "handles-aligned": 5,
    "handles-mirrored": 5,
    pen: 4,
    colors: 4,
    components: 4,
    "case-sensitive": 4,
    "square-mouse-pointer": 2,
    "chevrons-up-down": 2,
    "list-collapse": 5,
    hash: 4,
    play: 1,
    pause: 2,
    "skip-back": 2,
    "skip-forward": 2,
    share: 3,
    more: 3,
    home: 1,
    search: 2,
    "volume-2": 3,
    "grip-vertical": 6,
    layers: 3,
    "sliders-horizontal": 9,
    eye: 2,
    bot: 6,
    "user-round-pen": 3,
    "user-search": 4,
    shuffle: 5,
    "bookmark-minus": 2,
    clock: 2,
  };
  for (const id of iconIds) {
    const graphic = iconCatalog[id].graphic;
    assert.deepEqual(graphic.viewBox, { x: 0, y: 0, width: 24, height: 24 });
    assert.equal(
      graphic.shapes.length,
      shapeCounts[id],
      `${id} changed its paint grouping`,
    );
    for (const shape of graphic.shapes) {
      if (filled.has(id)) {
        assert.equal(shape.fill, "nonzero", id);
        assert.equal(shape.stroke, undefined, id);
        assert.equal(shape.path.at(-1).type, "close", id);
      } else {
        assert.equal(shape.fill, undefined, id);
        assert.deepEqual(
          shape.stroke,
          { width: 2, cap: "round", join: "round" },
          id,
        );
      }
    }
  }
});
