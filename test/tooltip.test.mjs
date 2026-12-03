import assert from 'node:assert/strict';
import test from 'node:test';
import { themeColor } from '../src/theme.ts';
import { createTooltipController, placeTooltip, renderTooltip } from '../src/ui/tooltip.ts';

function setup() {
  const events = new EventTarget();
  const tooltips = createTooltipController(events, new AbortController().signal);
  const send = (type, extra = {}) => events.dispatchEvent(Object.assign(new Event(type),
    { isPrimary: true, pointerType: 'mouse', buttons: type === 'pointerdown' ? 1 : 0, ...extra }));
  const targets = ['select', 'rectangle', 'icons'].map((id) => ({
    id, label: id, anchor: { x: 360, y: 100, width: 32, height: 32 },
  }));
  function at(time, hovered, focused, available = targets) {
    return tooltips.resolve(available.map((item) => ({
      ...item, hovered: item.id === hovered, focused: item.id === focused,
    })), time)?.id;
  }
  return { send, at, targets, tooltips };
}

test('hover waits once, follows adjacent buttons through gaps, then cools down on exit', () => {
  const { send, at } = setup();
  send('pointermove');
  assert.equal(at(0, 'select'), undefined);
  assert.equal(at(399, 'select'), undefined);
  assert.equal(at(400, 'select'), 'select');
  assert.equal(at(401, 'rectangle'), 'rectangle');
  assert.equal(at(420), 'rectangle');
  assert.equal(at(550), 'rectangle');
  assert.equal(at(555, 'icons'), 'icons');
  assert.equal(at(600), 'icons');
  assert.equal(at(750), undefined);
  assert.equal(at(755, 'select'), undefined);
  assert.equal(at(1155, 'select'), 'select');
});

test('a quick cold pass never opens a tooltip and a scrolled-away target can hand over an open one', () => {
  const { send, at, targets } = setup();
  send('pointermove');
  assert.equal(at(0, 'select'), undefined);
  assert.equal(at(300, 'rectangle'), undefined);
  assert.equal(at(420, 'rectangle'), undefined);
  assert.equal(at(700, 'rectangle'), 'rectangle');
  assert.equal(at(701, 'icons', undefined, [targets[2]]), 'icons');
  assert.equal(at(702, undefined, undefined, []), undefined);
  assert.equal(at(703, 'select'), undefined);
});

test('a stationary tooltip requests only its next open or close deadline', () => {
  const { at, send, tooltips } = setup();
  send('pointermove');
  at(0, 'select');
  assert.equal(tooltips.nextDeadline, 400);
  at(12, 'select');
  assert.equal(tooltips.nextDeadline, 400);
  at(85, 'rectangle');
  assert.equal(tooltips.nextDeadline, 485);
  assert.equal(at(485, 'rectangle'), 'rectangle');
  assert.equal(tooltips.nextDeadline, undefined);
  at(500);
  assert.equal(tooltips.nextDeadline, 650);
  assert.equal(at(650), undefined);
  assert.equal(tooltips.nextDeadline, undefined);
  at(1000, 'select');
  tooltips.reset();
  assert.equal(tooltips.nextDeadline, undefined);
});

test('the most recent input chooses one tooltip when keyboard focus and hover disagree', () => {
  const { send, at } = setup();
  assert.equal(at(0, 'select', 'icons'), 'icons');
  send('pointermove');
  assert.equal(at(10, 'rectangle', 'icons'), 'rectangle');
  send('keydown', { key: 'Tab' });
  assert.equal(at(20, 'rectangle', 'select'), 'select');
  assert.equal(at(21, 'rectangle'), undefined);
  assert.equal(at(22, 'rectangle', 'icons'), 'icons');
  send('keydown', { key: 'Escape' });
  assert.equal(at(23, 'rectangle', 'icons'), undefined);
  assert.equal(at(900, 'rectangle', 'icons'), undefined);
  send('keydown', { key: 'ArrowUp' });
  assert.equal(at(901, 'rectangle', 'select'), 'select');
});

test('presses, window blur and changing screens end a hover session', () => {
  const { send, at, tooltips } = setup();
  send('pointermove');
  at(0, 'select');
  assert.equal(at(400, 'select'), 'select');
  send('pointerdown');
  assert.equal(at(410, 'select'), undefined);
  assert.equal(at(900, 'select'), undefined);
  send('pointerup');
  assert.equal(at(901, 'select'), undefined);
  assert.equal(at(1301, 'select'), 'select');
  send('blur');
  assert.equal(at(1302, 'select', 'icons'), undefined);
  send('pointermove');
  assert.equal(at(1310, 'select'), undefined);
  assert.equal(at(1710, 'select'), 'select');
  tooltips.reset();
  assert.equal(at(1712, 'icons'), undefined);
});

test('placement flips off each edge and keeps the surface inside short and narrow canvases', () => {
  const viewport = { x: 48, y: 0, width: 240, height: 180 };
  const size = { width: 96, height: 32 };
  const rect = (x, y, width = 32, height = 32) => ({ x, y, width, height });
  assert.equal(placeTooltip(viewport, rect(100, 8), size, 'top').y, 48);
  assert.equal(placeTooltip(viewport, rect(100, 140), size, 'bottom').y, 100);
  assert.equal(placeTooltip(viewport, rect(248, 80), size, 'right').x, 144);
  assert.equal(placeTooltip(viewport, rect(56, 80), size, 'left').x, 96);
  const sideways = placeTooltip(viewport, rect(56, 35, 20, 116), size, 'top');
  assert.equal(sideways.x, 84);
  for (const area of [viewport, rect(48, 0, 27, 22), rect(48, 0, 10, 5), rect(0, 0, 0, 0)]) {
    const tip = placeTooltip(area, rect(282, 178), { width: 320, height: 200 }, 'right');
    const dx = Math.min(8, area.width / 2), dy = Math.min(8, area.height / 2);
    assert.ok(tip.width >= 0 && tip.height >= 0);
    assert.ok(tip.x >= area.x + dx && tip.x + tip.width <= area.x + area.width - dx);
    assert.ok(tip.y >= area.y + dy && tip.y + tip.height <= area.y + area.height - dy);
  }
});

test('shortcuts use dimmer inline text and preserve tooltip height at wide and constrained widths', () => {
  const target = { anchor: { x: 64, y: 80, width: 32, height: 32 }, label: 'Delete anchors' };
  const measure = (text) => text.length * 7;
  for (const width of [320, 160, 104]) {
    const plain = renderTooltip(target, width, 120, measure, 8.5);
    const tip = renderTooltip({ ...target, shortcut: 'Del' }, width, 120, measure, 8.5);
    assert.equal(tip.rectangles[0].height, plain.rectangles[0].height);
    const { labels, rectangles } = tip.layers[0];
    assert.deepEqual(rectangles, []);
    assert.ok(labels[0].text.length > 0);
    if (width === 104) {
      assert.equal(labels.length, 1, 'preserve the label if there is too little room for both');
    } else {
      const [label, shortcut] = labels;
      assert.equal(shortcut.text, 'Del');
      assert.equal(shortcut.color, themeColor('text-muted'));
      assert.equal(shortcut.y, label.y);
      assert.equal(shortcut.x, label.x + measure(label.text) + 6);
      assert.ok(shortcut.x + measure(shortcut.text) <= tip.rectangles[0].x + tip.rectangles[0].width - 8);
      assert.equal(label.text.endsWith('…'), width === 160);
    }
  }
});

test('a longer hint uses the full second line while the shortcut stays beside the action', () => {
  const target = { anchor: { x: 64, y: 80, width: 32, height: 32 }, label: 'Edit', hint: 'Open the selected item' };
  const measure = (text) => text.length * 7;
  const plain = renderTooltip(target, 256, 120, measure, 8.5);
  const tip = renderTooltip({ ...target, shortcut: 'E' }, 256, 120, measure, 8.5);
  assert.deepEqual(tip.rectangles[0], plain.rectangles[0]);
  const [label, shortcut, hint] = tip.layers[0].labels;
  assert.equal(hint.text, target.hint);
  assert.ok(label.y < hint.y);
  assert.equal(shortcut.y, label.y);
  assert.equal(shortcut.x, label.x + measure(label.text) + 6);
});

test('a dock tooltip can use the canvas above its button to keep the full label visible', () => {
  const anchor = { x: 0, y: 80, width: 48, height: 32 };
  const tip = renderTooltip({ anchor, side: 'right', label: 'Components' }, 145, 110, (s) => s.length * 7, 8.5);
  const panel = tip.rectangles[0];
  assert.ok(panel.y + panel.height <= anchor.y - 8);
  assert.ok(panel.x >= 8 && panel.x + panel.width <= 137);
  assert.equal(tip.layers[0].labels[0].text, 'Components');
});
