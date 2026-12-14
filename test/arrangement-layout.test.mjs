import test from "node:test";
import assert from "node:assert/strict";
import {
  ARRANGEMENT_ACTIONS,
  ARRANGEMENT_LABELS,
  layoutArrangementPanel,
  pickArrangementButton,
} from "../src/editor/arrangement-layout.ts";
import { renderTooltip } from "../src/ui/tooltip.ts";
import { fieldFitsClip } from "../src/ui/numeric-field-layout.ts";
import { layoutToolbar } from "../src/editor/toolbar-layout.ts";
import { appNavigationContentBounds } from "../src/app-layout.ts";
import { resetTypography, updateTypography } from "../src/ui/typography.ts";
import { insetAccordionPanel } from "../src/ui/accordion-layout.ts";

globalThis.OffscreenCanvas = class {
  getContext() {
    return {
      measureText: (text) => ({
        width: text.length * 6,
        actualBoundingBoxAscent: 8,
      }),
    };
  }
};

test("arrangement controls share measured rows with separate hit areas across viewport widths", () => {
  for (const width of [180, 320, 420, 556, 1280]) {
    const current = layoutArrangementPanel(width, 720);
    assert.deepEqual(
      current.buttons.map((button) => button.action),
      ARRANGEMENT_ACTIONS,
    );
    assert.equal(current.buttons.length, 8);
    assert.equal(current.scroll.maximum, 0);
    assert.ok(current.panel.x + current.panel.width <= width - 8);
    assert.ok(
      current.panel.y + current.panel.height <
        layoutToolbar(width, 720, {
          hasSelection: true,
          canFrameSelection: true,
        }).panel.y,
    );
    for (const button of current.buttons) {
      assert.equal(fieldFitsClip(button, current.clip), true);
      assert.ok(button.width > 0);
      assert.equal(
        pickArrangementButton(current, {
          x: button.x + button.width / 2,
          y: button.y + button.height / 2,
        })?.action,
        button.action,
      );
    }
    const [left, center, right, top, middle, bottom, horizontal, vertical] =
      current.buttons;
    assert.equal(left.y, center.y);
    assert.equal(center.y, right.y);
    assert.equal(top.y, middle.y);
    assert.equal(middle.y, bottom.y);
    assert.equal(horizontal.y, vertical.y);
    assert.equal(left.width, center.width);
    assert.ok(Math.abs(center.x - left.x - left.width - 4) < 1e-9);
    assert.equal(
      pickArrangementButton(current, {
        x: left.x + left.width + 2,
        y: left.y + 16,
      }),
      undefined,
    );
    assert.equal(
      pickArrangementButton(current, {
        x: current.heading.x + 8,
        y: current.heading.y + 8,
      }),
      undefined,
    );
  }
});

test("short arrangement panels scroll to every action without moving the heading or intercepting clipped controls", () => {
  const height = 200 + appNavigationContentBounds(320, 720).y;
  const top = layoutArrangementPanel(320, height);
  const bottom = layoutArrangementPanel(320, height, 1e6);
  assert.ok(top.scroll.track);
  assert.deepEqual(top.panel, bottom.panel);
  assert.deepEqual(top.clip, bottom.clip);
  assert.ok(bottom.scroll.offset > 0);
  assert.equal(fieldFitsClip(top.buttons[0], top.clip), true);
  assert.equal(fieldFitsClip(bottom.buttons.at(-1), bottom.clip), true);
  assert.equal(fieldFitsClip(bottom.buttons[0], bottom.clip), false);
  assert.equal(
    pickArrangementButton(bottom, {
      x: bottom.buttons[0].x + 10,
      y: bottom.buttons[0].y + 16,
    }),
    undefined,
  );
  assert.ok(bottom.clip.x + bottom.clip.width <= bottom.scroll.track.x);
});

test("arrangement tooltips keep their action labels within the viewport", () => {
  for (const width of [180, 320, 556, 1280]) {
    for (const button of layoutArrangementPanel(width, 720).buttons) {
      const tooltip = renderTooltip(
        { anchor: button, label: ARRANGEMENT_LABELS[button.action] },
        width,
        720,
        () => 200,
        8.5,
      ).rectangles[0];
      assert.ok(tooltip.x >= 8);
      assert.ok(tooltip.x + tooltip.width <= width - 8);
      assert.ok(tooltip.y >= 8);
      assert.ok(tooltip.y + tooltip.height <= 712);
      assert.equal(tooltip.height, 25);
    }
  }
});

test("arrangement disclosure reveals its inset body without shifting controls or scroll position", (t) => {
  t.after(resetTypography);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const [width, height] of [
      [320, 720],
      [1280, 720],
      [320, 280],
    ]) {
      const open = layoutArrangementPanel(width, height, 1e6);
      const closed = layoutArrangementPanel(width, height, 1e6, false);
      assert.deepEqual(insetAccordionPanel(closed.panel), closed.header);
      assert.equal(closed.clip.height, 0);
      const content = open.popover ?? open.panel;
      assert.equal(open.clip.x, content.x + 2);
      assert.equal(open.scroll.viewport.width, content.width - 4);
      for (const expansion of [0, 0.25, 0.5, 0.75, 1]) {
        const current = layoutArrangementPanel(width, height, 1e6, expansion);
        assert.equal(
          current.panel.x + current.panel.width,
          open.panel.x + open.panel.width,
        );
        const inner = insetAccordionPanel(current.panel);
        assert.equal(current.header.x, inner.x);
        assert.equal(current.header.width, inner.width);
        if (width < 560) {
          assert.equal(closed.panel.width, closed.panel.height);
          assert.deepEqual(current.panel, closed.panel);
          assert.equal(!!current.popover, expansion > 0);
        } else assert.deepEqual(current.header, open.header);
        assert.deepEqual(current.buttons, open.buttons);
        assert.deepEqual(current.scroll, open.scroll);
        assert.equal(
          current.panel.height,
          closed.panel.height +
            (open.panel.height - closed.panel.height) * expansion,
        );
        assert.ok(current.clip.height >= 0);
        const surface = current.popover ?? current.panel;
        if (current.clip.height > 0)
          assert.ok(
            current.clip.y + current.clip.height <= surface.y + surface.height,
          );
        for (const button of current.buttons) {
          const hit = pickArrangementButton(current, {
            x: button.x + button.width / 2,
            y: button.y + button.height / 2,
          });
          assert.equal(
            hit?.action,
            fieldFitsClip(button, current.clip) ? button.action : undefined,
          );
        }
      }
    }
  }
});
