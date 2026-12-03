import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { createMotion } from '../src/core/motion.ts';
import { themeColor } from '../src/theme.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createScreenNavigation } = await import('../src/screen-navigation.ts');
const { appContentBounds, layoutScreenNavigation, SCREENS } = await import('../src/app-layout.ts');
const { snapshotMetrics, restoreMetrics, updateMetric } = await import('../src/ui/metrics.ts');
const { snapshotTypography, restoreTypography, updateTypography } = await import('../src/ui/typography.ts');

class ElementStub extends EventTarget {
  constructor(tagName = 'nav') {
    super(); this.tagName = tagName; this.children = []; this.style = {}; this.attributes = new Map();
    this.clientHeight = 720;
  }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  matches() { return false; }
  focus() {
    if (document.activeElement !== this) document.activeElement?.dispatchEvent(new Event('blur'));
    document.activeElement = this; this.dispatchEvent(new Event('focus'));
  }
}

function setup(t, motion) {
  const previous = new Map(['document', 'window'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  globalThis.document = { createElement: (tag) => new ElementStub(tag), activeElement: undefined };
  globalThis.window = new EventTarget();
  const metrics = snapshotMetrics();
  const typography = snapshotTypography();
  const surface = new ElementStub();
  const changes = [];
  const navigation = createScreenNavigation(surface, (screen) => {
    changes.push(screen); navigation.setScreen(screen);
  }, motion);
  navigation.setScreen('components');
  const all = (element) => [element, ...element.children.flatMap(all)];
  const button = (id) => all(surface).find((element) => element.id === id);
  const key = (id, value) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), {
      key: value, altKey: false, metaKey: false, ctrlKey: false,
    });
    button(id).dispatchEvent(event); return event;
  };
  t.after(() => {
    navigation.destroy(); restoreMetrics(metrics); restoreTypography(typography);
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
  return { navigation, surface, changes, button, key };
}

test('navigation exposes only the three screens while inspectors remain persistent', (t) => {
  const { surface, changes, button } = setup(t);
  const tabs = surface.children.find((element) => element.getAttribute('role') === 'tablist');
  assert.deepEqual(tabs.children.map((element) => element.id), SCREENS.map((screen) => `screen-${screen}`));
  assert.equal(button('theme-toggle'), undefined);
  assert.equal(surface.children.length, 1);
  assert.equal(button('screen-components').getAttribute('aria-selected'), 'true');
  button('screen-editor').dispatchEvent(new Event('click'));
  assert.equal(button('screen-components').getAttribute('aria-selected'), 'false');
  assert.equal(button('screen-editor').getAttribute('aria-selected'), 'true');
  assert.deepEqual(changes, ['editor']);
});

test('a held dock tab keeps its press until the owning key or pointer releases', (t) => {
  let now = 0;
  const motion = createMotion(() => {}, () => now);
  const { navigation, button, key } = setup(t, motion);
  const tab = button('screen-editor');
  const fill = () => navigation.overlay.rectangles.find((rect) => rect.id === 'app-tab-editor').fill.color;
  const send = (target, type, properties) => target.dispatchEvent(Object.assign(new Event(type), properties));
  assert.deepEqual(fill(), themeColor('surface'));
  tab.focus();
  key('screen-editor', ' ');
  fill();
  send(window, 'keyup', { key: 'Shift' });
  motion.sample(now += 60);
  assert.deepEqual(fill(), themeColor('pressed'));
  send(window, 'keyup', { key: ' ' });
  fill();
  motion.sample(now += 110);
  assert.deepEqual(fill(), themeColor('surface'));
  send(tab, 'pointerenter', {});
  send(tab, 'pointerdown', { isPrimary: true, button: 0, pointerId: 1 });
  fill();
  send(window, 'pointerup', { pointerId: 2 });
  motion.sample(now += 60);
  assert.deepEqual(fill(), themeColor('pressed'));
  send(window, 'pointercancel', { pointerId: 1 });
  fill();
  motion.sample(now += 110);
  assert.deepEqual(fill(), themeColor('hover'));
});

test('navigation keys are consumed and move focus between screens', (t) => {
  const { button, key, changes } = setup(t);
  for (const [pressed, target] of [['ArrowUp', 'icons'], ['ArrowDown', 'editor'], ['Home', 'editor'], ['End', 'components']]) {
    button('screen-components').focus();
    assert.equal(key('screen-components', pressed).defaultPrevented, true);
    assert.equal(document.activeElement, button(`screen-${target}`));
    assert.equal(button(`screen-${target}`).getAttribute('aria-selected'), 'true');
  }
  const count = changes.length;
  assert.equal(key('screen-components', 'ArrowLeft').defaultPrevented, true);
  assert.equal(key('screen-components', 'ArrowRight').defaultPrevented, true);
  assert.equal(changes.length, count);
});

test('typography and padding update dock hit areas, artwork and reserved space together', (t) => {
  const { navigation, surface, button } = setup(t);
  const before = button('screen-components').style.cssText;
  assert.equal(navigation.overlay.icons[0].width, 16);
  updateTypography({ baseSize: 28 });
  assert.equal(navigation.overlay.icons[0].width, 33);
  assert.notEqual(button('screen-components').style.cssText, before);
  updateMetric('controlPaddingYEm', 1); updateMetric('toolbarGap', 10);
  const overlay = navigation.overlay;
  const layout = layoutScreenNavigation(surface.clientHeight);
  assert.equal(layout.bounds.width, appContentBounds(900, surface.clientHeight).x);
  assert.equal(surface.style.width, `${layout.bounds.width}px`);
  for (const bounds of layout.buttons) {
    assert.equal(bounds.width, 83);
    assert.equal(bounds.height, bounds.width);
    const id = `screen-${bounds.action}`;
    assert.equal(button(id).style.cssText, `left:${bounds.x}px;top:${bounds.y}px;width:${bounds.width}px;height:${bounds.height}px`);
    const drawing = overlay.rectangles.find((rect) => rect.id === `app-tab-${bounds.action}`);
    assert.deepEqual({ x: drawing.x, y: drawing.y, width: drawing.width, height: drawing.height },
      { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  }
  assert.ok(overlay.icons.every((icon) => icon.width === 33 && icon.height === 33));
  surface.clientHeight = 100;
  const compact = navigation.overlay;
  const last = compact.rectangles.at(-1);
  assert.ok(last.y + last.height <= 100 && last.width === last.height);
  assert.ok(compact.icons.every((icon) => icon.width < last.width && icon.width === icon.height));
});
