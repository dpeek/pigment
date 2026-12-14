import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fontFamilies } from "../src/font.ts";
import { clearFontMetrics } from "../src/text-metrics.ts";
import {
  resetTypography,
  resolveRoleFamily,
  resolveTextStyle,
  updateTypography,
} from "../src/ui/typography.ts";
import {
  describeTypographySpecimen,
  renderTypographyPreview,
  typographySpecimens,
} from "../src/screens/typography-preview.ts";

let measurements = 0;
globalThis.OffscreenCanvas = class {
  getContext() {
    return {
      measureText(text) {
        measurements++;
        const size = Number(this.font.match(/([\d.]+)px/)[1]);
        return {
          width: text.length * size * 0.5,
          actualBoundingBoxAscent: size * 0.7,
        };
      },
    };
  }
};
afterEach(resetTypography);

const viewport = { x: 48, y: 56, width: 720, height: 720 };

test("the five specimens expose matching visual and accessible families and metrics", () => {
  assert.deepEqual(
    typographySpecimens.map(({ role }) => role),
    ["title", "body", "label", "caption", "code"],
  );
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    const { overlay } = renderTypographyPreview(viewport, 0);
    for (const specimen of typographySpecimens) {
      const { font, fontSize, lineHeight, weight } = resolveTextStyle(
        specimen.role,
      );
      const samples = specimen.sample.split("\n");
      const drawn = samples.map((text) =>
        overlay.labels.find((label) => label.text === text),
      );
      for (const label of drawn) assert.equal(label.font, font);
      if (drawn.length === 2) assert.equal(drawn[1].y - drawn[0].y, lineHeight);
      const family = fontFamilies[resolveRoleFamily(specimen.role)].label;
      assert.ok(
        overlay.labels.some(
          (label) =>
            label.text ===
            `${family} · Size ${fontSize} px · Weight ${weight} · Line height ${lineHeight} px`,
        ),
      );
      assert.ok(
        describeTypographySpecimen(specimen).includes(
          `${family}, Size ${fontSize} px, Weight ${weight}, Line height ${lineHeight} px`,
        ),
      );
    }
  }
});

test("changing base size reflows mixed specimens with the default faces", () => {
  const small = { ...viewport, width: 300 };
  const before = renderTypographyPreview(small, 0).overlay;
  updateTypography({ baseSize: 28 });
  const after = renderTypographyPreview(small, 0).overlay;
  const body = (overlay) =>
    overlay.rectangles.find(({ id }) => id === "typography-body");
  assert.ok(body(after).height > body(before).height);
  for (const [role, face] of [
    ["title", "Katagami Sans"],
    ["body", "Katagami Sans"],
    ["code", "Katagami Mono"],
  ]) {
    const specimen = typographySpecimens.find((entry) => entry.role === role);
    assert.ok(describeTypographySpecimen(specimen).includes(face));
    assert.ok(
      after.labels.some(
        (label) =>
          label.font === resolveTextStyle(role).font &&
          specimen.sample.includes(label.text),
      ),
    );
  }
});

test("narrow scrolling keeps text in bounds and reuses measurements until font metrics change", () => {
  updateTypography({ baseSize: 28 });
  const small = { ...viewport, width: 140, height: 180 };
  const first = renderTypographyPreview(small, 0);
  const measured = measurements;
  const last = renderTypographyPreview(small, 1e6);
  assert.equal(measurements, measured);
  assert.equal(last.scroll.offset, last.scroll.maximum);
  assert.ok(last.scroll.thumb);
  assert.deepEqual(last.overlay.clip, small);
  assert.equal(
    first.overlay.labels[0].y - last.overlay.labels[0].y,
    last.scroll.offset,
  );
  const code = last.overlay.rectangles.find(
    (rect) => rect.id === "typography-code",
  );
  assert.ok(code.y + code.height <= small.y + small.height);
  for (const label of last.overlay.labels) {
    const size = Number(label.font.match(/([\d.]+)px/)[1]);
    assert.ok(
      label.x >= small.x &&
        label.x + label.text.length * size * 0.5 <= small.x + small.width,
    );
  }
  clearFontMetrics();
  renderTypographyPreview(small, last.scroll.offset);
  assert.ok(measurements > measured);
  for (const empty of [
    { ...small, width: 0 },
    { ...small, height: 0 },
  ]) {
    const { scroll, overlay } = renderTypographyPreview(empty, 500);
    assert.deepEqual(overlay.labels, []);
    assert.equal(scroll.offset, 0);
  }
});
