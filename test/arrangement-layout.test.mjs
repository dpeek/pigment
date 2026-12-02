import test from 'node:test';
import assert from 'node:assert/strict';
import { ARRANGEMENT_ACTIONS, layoutArrangementPanel, pickArrangementButton } from '../src/editor/arrangement-layout.ts';
import { renderTooltip } from '../src/ui/tooltip.ts';
import { fieldFitsClip } from '../src/ui/numeric-field-layout.ts';
import { layoutToolbar } from '../src/editor/toolbar-layout.ts';
import { APP_DOCK_WIDTH } from '../src/app-layout.ts';

test('arrangement controls share measured rows with separate hit areas across viewport widths', () => {
  for (const width of [180, 320, 420, 556, 1280]) {
    const current = layoutArrangementPanel(width, 720);
    assert.deepEqual(current.buttons.map((button) => button.action), ARRANGEMENT_ACTIONS);
    assert.equal(current.buttons.length, 8);
    assert.equal(current.scroll.maximum, 0);
    assert.ok(current.panel.x + current.panel.width <= width - 8);
    assert.ok(current.panel.y + current.panel.height < layoutToolbar(width, 720, true).panel.y);
    for (const button of current.buttons) {
      assert.equal(fieldFitsClip(button, current.clip), true);
      assert.ok(button.width > 0);
      assert.equal(pickArrangementButton(current, { x: button.x + button.width / 2, y: button.y + button.height / 2 })?.action, button.action);
    }
    const [left, center, right, top, middle, bottom, horizontal, vertical] = current.buttons;
    assert.equal(left.y, center.y);
    assert.equal(center.y, right.y);
    assert.equal(top.y, middle.y);
    assert.equal(middle.y, bottom.y);
    assert.equal(horizontal.y, vertical.y);
    assert.equal(left.width, center.width);
    assert.ok(Math.abs(center.x - left.x - left.width - 4) < 1e-9);
    assert.equal(pickArrangementButton(current, { x: left.x + left.width + 2, y: left.y + 16 }), undefined);
    assert.equal(pickArrangementButton(current, { x: current.heading.x + 8, y: current.heading.y + 8 }), undefined);
  }
});

test('short arrangement panels scroll to every action without moving the heading or intercepting clipped controls', () => {
  const top = layoutArrangementPanel(320, 200);
  const bottom = layoutArrangementPanel(320, 200, 1e6);
  assert.ok(top.scroll.track);
  assert.deepEqual(top.panel, bottom.panel);
  assert.deepEqual(top.clip, bottom.clip);
  assert.ok(bottom.scroll.offset > 0);
  assert.equal(fieldFitsClip(top.buttons[0], top.clip), true);
  assert.equal(fieldFitsClip(bottom.buttons.at(-1), bottom.clip), true);
  assert.equal(fieldFitsClip(bottom.buttons[0], bottom.clip), false);
  assert.equal(pickArrangementButton(bottom, { x: bottom.buttons[0].x + 10, y: bottom.buttons[0].y + 16 }), undefined);
  assert.ok(bottom.clip.x + bottom.clip.width <= bottom.scroll.track.x);
});

test('arrangement tooltips keep action labels and disabled hints within the viewport', () => {
  for (const width of [180, 320, 556, 1280]) {
    for (const button of layoutArrangementPanel(width, 720).buttons) {
      for (const hint of [false, true]) {
        const tooltip = renderTooltip({ anchor: button, label: 'Distribute', hint: hint ? 'Select at least 3 shapes' : undefined },
          width, 720, () => 200, 8.5).rectangles[0];
        assert.ok(tooltip.x >= APP_DOCK_WIDTH + 8);
        assert.ok(tooltip.x + tooltip.width <= width - 8);
        assert.ok(tooltip.y >= 8);
        assert.ok(tooltip.y + tooltip.height <= 712);
        assert.equal(tooltip.height, hint ? 37 : 21);
      }
    }
  }
});
