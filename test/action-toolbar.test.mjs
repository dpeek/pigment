import assert from "node:assert/strict";
import test from "node:test";
import { layoutSplitActionToolbarInFrame } from "../src/ui/action-toolbar-layout.ts";

const { createActionToolbar } = await import("../src/ui/action-toolbar.ts");

test("toolbar keyboard focus follows visual order and tooltips anchor to their own row or column", (t) => {
  const events = new EventTarget();
  const buttons = new Map();
  const surface = { clientWidth: 390 };
  let focused;
  for (const action of ["a", "b", "c", "d", "e"]) {
    const button = Object.assign(new EventTarget(), {
      id: action,
      setAttribute() {},
      removeAttribute() {},
      focus() {
        focused = action;
        this.dispatchEvent(new Event("focus"));
      },
      matches() {
        return focused === action;
      },
    });
    buttons.set(action, button);
  }
  const frame = { x: 8, y: 100, width: 374, height: 300 };
  let orientation = "vertical";
  const layout = () =>
    layoutSplitActionToolbarInFrame(
      frame,
      [{ actions: ["a", "b", "c"], gapBefore: 0 }],
      [{ actions: ["d", "e"], gapBefore: 0 }],
      { orientation },
    );
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: events,
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {},
  });
  const toolbar = createActionToolbar(surface, {
    id: "tools",
    layout,
    buttons,
    activate() {},
  });
  t.after(() => {
    toolbar.destroy();
    delete globalThis.window;
    delete globalThis.document;
  });
  toolbar.update(
    [...buttons.keys()].map((action) => ({
      action,
      label: action,
      disabled: action === "b",
    })),
  );
  buttons.get("a").focus();
  const key = (key) =>
    buttons
      .get(focused)
      .dispatchEvent(
        Object.assign(new Event("keydown", { cancelable: true }), { key }),
      );
  key("ArrowDown");
  assert.equal(focused, "c");
  key("ArrowUp");
  assert.equal(focused, "a");
  key("End");
  assert.equal(focused, "e");
  key("Home");
  assert.equal(focused, "a");
  for (const target of toolbar.overlay.tooltipTargets) {
    const button = layout().buttons.find((item) => item.action === target.id);
    assert.equal(
      target.side,
      ["d", "e"].includes(target.id) ? "left" : "right",
    );
    assert.equal(target.anchor.x, button.hitBounds.x);
    assert.equal(target.anchor.width, button.hitBounds.width);
    assert.equal(target.anchor.y, button.y);
    assert.equal(target.anchor.height, button.height);
  }
  orientation = ["horizontal", "vertical"];
  key("ArrowRight");
  assert.equal(focused, "c");
  const mixed = layout();
  for (const target of toolbar.overlay.tooltipTargets) {
    const button = mixed.buttons.find((item) => item.action === target.id);
    if (["d", "e"].includes(target.id)) {
      assert.equal(target.side, "left");
      assert.equal(target.anchor.x, mixed.panels[1].x);
    } else {
      assert.equal(target.side, undefined);
      assert.deepEqual(target.anchor, {
        x: button.x,
        width: button.width,
        y: mixed.panels[0].y,
        height: mixed.panels[0].height,
      });
    }
  }
});
