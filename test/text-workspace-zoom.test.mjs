import assert from "node:assert/strict";
import test from "node:test";
import { createTextWorkspace } from "../src/screens/text-workspace.ts";
import { layoutTextWorkspace } from "../src/screens/text-workspace-layout.ts";
import { ElementStub, installWorkspaceDom } from "./workspace-dom.mjs";

test("the specimen zoom buttons expose the painted percent and preserve native input and focus at zoom limits", (t) => {
  const restoreDom = installWorkspaceDom();
  const events = new AbortController();
  t.after(() => {
    events.abort();
    restoreDom();
  });
  const surface = new ElementStub();
  for (const [id, tag] of [
    ["specimen-input", "textarea"],
    ["specimen-handle", "button"],
    ["specimen-status", "output"],
  ]) {
    const element = document.createElement(tag);
    element.id = id;
    surface.append(element);
  }
  surface.querySelector("#specimen-input").setSelectionRange = function (
    start,
    end,
    direction,
  ) {
    Object.assign(this, {
      selectionStart: start,
      selectionEnd: end,
      selectionDirection: direction,
    });
  };
  const workspace = createTextWorkspace(
    surface,
    { faces: {}, failed: new Set(), load() {} },
    () => {},
    events.signal,
  );
  workspace.activate();
  const group = surface.querySelector("#specimen-zoom-toolbar");
  const button = (action) => surface.querySelector(`#specimen-zoom-${action}`);
  function expectZoom(percent) {
    const drawing = workspace.overlay.layers.find((layer) =>
      layer.rectangles.some((item) => item.id === "specimen-zoom-toolbar"),
    );
    assert.deepEqual(
      drawing.labels.map((label) => label.text),
      [percent],
    );
    assert.equal(
      button("reset").getAttribute("aria-label"),
      `Reset zoom to 100% (current: ${percent})`,
    );
  }
  expectZoom("100%");
  const panel = layoutTextWorkspace(
    surface.clientWidth,
    surface.clientHeight,
  ).zoomBounds;
  assert.ok(parseFloat(button("out").style.left) >= panel.x);
  assert.equal(
    parseFloat(button("in").style.left) + parseFloat(button("in").style.width),
    panel.x + panel.width,
  );
  const wheel = new Event("wheel", { cancelable: true });
  group.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented, true);
  button("in").focus();
  button("in").dispatchEvent(Object.assign(new Event("click"), { detail: 1 }));
  expectZoom("125%");
  assert.equal(document.activeElement, surface);
  button("in").focus();
  for (let i = 0; i < 20 && !button("in").hidden; i++) {
    button("in").dispatchEvent(
      Object.assign(new Event("click"), { detail: 0 }),
    );
    void workspace.overlay;
  }
  expectZoom("800%");
  assert.equal(button("in").hidden, true);
  assert.equal(document.activeElement, button("reset"));
  button("reset").dispatchEvent(
    Object.assign(new Event("click"), { detail: 0 }),
  );
  expectZoom("100%");
  assert.equal(document.activeElement, button("reset"));
  assert.equal(button("in").disabled, false);
});
