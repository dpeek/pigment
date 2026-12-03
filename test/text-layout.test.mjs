import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutText, refreshTextBounds, sizeTextNode } from '../src/text-layout.ts';
import { clearFontMetrics } from '../src/text-metrics.ts';

test('scene text layout resolves family and weight for each node and refreshes only automatic dimensions', () => {
  const originalCanvas = globalThis.OffscreenCanvas;
  let loaded = false;
  globalThis.OffscreenCanvas = class {
    getContext() {
      return { measureText(text) {
        const cap = loaded ? 16 : 12;
        const weight = Number.parseFloat(this.font);
        const advance = (this.font.includes('Pigment Mono') ? 10 : 8) + weight / 1000 + Number(loaded);
        const width = text.length * advance;
        return { width, actualBoundingBoxAscent: cap, actualBoundingBoxDescent: 0,
          actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, fontBoundingBoxAscent: cap, fontBoundingBoxDescent: 4 };
      } };
    }
  };
  try {
    const node = { type: 'text', id: 'sample', x: 0, y: 0, text: 'Pigment', fontSize: 20 };
    const legacy = layoutText(node);
    assert.equal(legacy.font, '400 20px "Pigment Sans", system-ui, sans-serif');
    assert.equal(layoutText({ ...node, fontFamily: 'katagami-sans', fontWeight: 400 }), legacy);
    node.fontWeight = 425.5;
    const medium = layoutText(node);
    assert.match(medium.font, /^425\.5 /);
    assert.ok(medium.width > legacy.width);
    node.fontFamily = 'katagami-mono';
    assert.ok(layoutText(node).width > medium.width);
    node.fontWeight = 900;
    assert.equal(layoutText(node).font, '700 20px "Pigment Mono", ui-monospace, monospace');
    assert.equal(layoutText({ ...node, fontFamily: 'constructor', fontWeight: NaN }).font, legacy.font);
    assert.match(layoutText({ ...node, fontWeight: 0 }).font, /^100 /);

    const point = sizeTextNode(node);
    const wrapped = sizeTextNode({ ...node, sizing: 'auto-height', width: 300 });
    const fixed = sizeTextNode({ ...node, sizing: 'fixed', width: 150, height: 35 });
    assert.equal(refreshTextBounds(point), point);
    loaded = true;
    clearFontMetrics();
    const reflowed = refreshTextBounds(point);
    assert.ok(reflowed.width > point.width && reflowed.height > point.height);
    const taller = refreshTextBounds(wrapped);
    assert.equal(taller.width, wrapped.width);
    assert.ok(taller.height > wrapped.height);
    assert.equal(refreshTextBounds(fixed), fixed);
  } finally {
    if (originalCanvas === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = originalCanvas;
    clearFontMetrics();
  }
});
