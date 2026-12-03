import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  defaultTypographySettings, fontForRole, inspectorLabelStyle, resetTypography, resolveTextStyle, restoreTypography, snapshotTypography,
  typographyBaseRange, typographyFamilyOptions, typographyRevision, typographySettings, updateTypography,
} from '../src/ui/typography.ts';

afterEach(resetTypography);

test('semantic roles resolve to a font and a matching line box', () => {
  const expected = [
    ['caption', 12, 16, 400], ['label', 12, 16, 500],
    ['body', 14, 20, 400], ['title', 16, 20, 600],
  ];
  for (const [role, fontSize, lineHeight, weight] of expected) {
    assert.deepEqual(resolveTextStyle(role), {
      font: `${weight} ${fontSize}px "Pigment Sans", system-ui, sans-serif`, fontSize, lineHeight, weight,
    });
  }
  assert.deepEqual(resolveTextStyle('code'), {
    font: '400 14px "Pigment Mono", ui-monospace, monospace', fontSize: 14, lineHeight: 20, weight: 400,
  });
  updateTypography({ interval: 'subtle' });
  assert.deepEqual(expected.map(([role]) => resolveTextStyle(role).fontSize), [13, 13, 14, 15]);
  updateTypography({ baseSize: typographyBaseRange.maximum });
  assert.deepEqual(expected.map(([role]) => resolveTextStyle(role).fontSize), [26, 26, 28, 30]);
});

test('live settings, independent snapshots and revisions support theme undo', () => {
  const live = typographySettings;
  const saved = snapshotTypography();
  const revision = typographyRevision();
  updateTypography({ baseSize: 19.6, interval: 'subtle' });
  assert.equal(typographySettings, live);
  assert.deepEqual(live, { ...defaultTypographySettings, baseSize: 20, interval: 'subtle' });
  assert.equal(typographyRevision(), revision + 1);
  updateTypography({ baseSize: 20.1 });
  assert.equal(typographyRevision(), revision + 1);
  restoreTypography(saved);
  assert.deepEqual(live, defaultTypographySettings);
  saved.baseSize = 21;
  assert.equal(live.baseSize, 14);
});

test('family choices follow their assignment across presets, fixed controls and restored snapshots', () => {
  const families = ['katagami-sans', 'katagami-serif', 'katagami-mono', 'system-sans', 'system-serif', 'system-mono'];
  assert.deepEqual(typographyFamilyOptions.bodyFamily.map(({ value }) => value), families);
  assert.deepEqual(typographyFamilyOptions.headingFamily.map(({ value }) => value), ['body', ...families]);
  assert.deepEqual(typographyFamilyOptions.monoFamily.map(({ value }) => value), ['katagami-mono', 'system-mono']);
  const revision = typographyRevision();
  updateTypography({ bodyFamily: 'katagami-serif', baseSize: 28 });
  assert.equal(typographyRevision(), revision + 1);
  for (const role of ['title', 'body', 'caption', 'label']) assert.match(resolveTextStyle(role).font, /"Pigment Serif"/);
  assert.equal(inspectorLabelStyle.font, '500 12px "Pigment Serif", ui-serif, serif');
  assert.equal(fontForRole('body', 13), '13px "Pigment Serif", ui-serif, serif');
  const inherited = snapshotTypography();
  updateTypography({ headingFamily: 'katagami-sans', monoFamily: 'system-mono' });
  updateTypography({ bodyFamily: 'system-serif' });
  assert.equal(resolveTextStyle('body').font, '400 28px ui-serif, serif');
  assert.equal(resolveTextStyle('title').font, '600 32px "Pigment Sans", system-ui, sans-serif');
  assert.equal(resolveTextStyle('code').font, '400 28px ui-monospace, monospace');
  restoreTypography(inherited);
  assert.deepEqual(snapshotTypography(), inherited);
  assert.match(resolveTextStyle('title').font, /"Pigment Serif"/);
  restoreTypography({ baseSize: 19, interval: 'subtle' });
  assert.deepEqual(snapshotTypography(), { ...defaultTypographySettings, baseSize: 19, interval: 'subtle' });
});

test('invalid settings and partial restores leave every setting and revision untouched', () => {
  const before = snapshotTypography();
  const revision = typographyRevision();
  for (const baseSize of [13, 29, Infinity, NaN]) {
    assert.throws(() => updateTypography({ baseSize, interval: 'subtle' }), RangeError);
  }
  assert.throws(() => updateTypography({ baseSize: 20, interval: 'toString' }), RangeError);
  for (const settings of [
    { bodyFamily: 'unknown' }, { bodyFamily: ['katagami-sans'] }, { bodyFamily: undefined },
    { headingFamily: 'constructor' }, { monoFamily: 'katagami-serif' },
  ]) assert.throws(() => updateTypography({ baseSize: 20, ...settings }), RangeError);
  assert.throws(() => restoreTypography({ baseSize: 20 }), RangeError);
  assert.throws(() => restoreTypography({ interval: 'standard' }), RangeError);
  assert.deepEqual(typographySettings, before);
  assert.equal(typographyRevision(), revision);
});
