import test from "node:test";
import assert from "node:assert/strict";
import { createMotion } from "../src/core/motion.ts";

test("all active values advance on the supplied timestamp and settle exactly", () => {
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 5,
  );
  const a = motion.scalar(0),
    b = motion.scalar(0);
  assert.throws(() => a.to(2, Infinity), RangeError);
  a.to(10, 100);
  b.to(20, 100);
  motion.sample(4);
  assert.equal(a.value, 0);
  motion.sample(55);
  assert.ok(a.value > 0 && a.value < 10);
  assert.equal(b.value, 2 * a.value);
  const beforeEnd = requests;
  motion.sample(5005);
  assert.deepEqual([a.value, b.value], [10, 20]);
  motion.sample(5010);
  assert.equal(requests, beforeEnd);
});

test("rapid reversals start from the displayed sample and repeated targets do not restart the tween", () => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const angle = motion.scalar(-90);
  angle.to(0, 100);
  motion.sample(40);
  const displayed = angle.value;
  now = 48;
  angle.to(-90, 100);
  assert.equal(angle.value, displayed);
  motion.sample(48);
  assert.equal(angle.value, displayed);
  motion.sample(64);
  assert.ok(angle.value < displayed && angle.value > -90);
  now = 95;
  angle.to(-90, 100);
  motion.sample(148);
  assert.equal(angle.value, -90);
});

test("reduced motion settles running transitions and applies future targets immediately", () => {
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 0,
  );
  const a = motion.scalar(0),
    b = motion.scalar(0);
  a.to(1, 100);
  b.to(1, 100);
  motion.sample(20);
  motion.setReducedMotion(true);
  assert.deepEqual([a.value, b.value], [1, 1]);
  a.to(0, 100);
  assert.equal(a.value, 0);
  const beforeIdle = requests;
  motion.sample(60);
  assert.equal(requests, beforeIdle);
  motion.setReducedMotion(false);
  a.to(1, 100);
  motion.sample(50);
  assert.ok(a.value > 0 && a.value < 1);
});

test("an owner can snap a running transition, dispose a track, or tear down the whole driver", () => {
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 0,
  );
  const a = motion.scalar(0),
    b = motion.scalar(0);
  a.to(1, 100);
  a.to(1, 0);
  assert.equal(a.value, 1);
  a.to(4, 100);
  b.to(3, 100);
  a.destroy();
  a.to(5, 0);
  motion.sample(50);
  assert.equal(a.value, 1);
  const displayed = b.value;
  const beforeDestroy = requests;
  motion.destroy();
  b.to(4, 0);
  motion.sample(200);
  assert.equal(b.value, displayed);
  assert.equal(requests, beforeDestroy);
});

test("color samples interpolate premultiplied channels and expose straight paint colors", () => {
  const motion = createMotion(
    () => {},
    () => 0,
  );
  const transparentGreen = { r: 0, g: 1, b: 0, a: 0 };
  const red = { r: 1, g: 0, b: 0, a: 1 };
  const tint = motion.color(transparentGreen);
  tint.to(red, 100);
  motion.sample(0);
  assert.deepEqual(tint.value, transparentGreen);
  motion.sample(50);
  assert.deepEqual(tint.value, { r: 1, g: 0, b: 0, a: 0.875 });
  motion.sample(100);
  assert.deepEqual(tint.value, red);
  tint.to(transparentGreen, 0);
  const transparentBlue = { r: 0, g: 0, b: 1, a: 0 };
  tint.to(transparentBlue, 100);
  motion.sample(50);
  assert.deepEqual(tint.value, { r: 0, g: 0, b: 0, a: 0 });
  motion.sample(100);
  assert.deepEqual(tint.value, transparentBlue);
});

test("color tracks snapshot live tokens and retarget from the displayed sample only on channel changes", () => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const token = { r: 0, g: 0, b: 0, a: 1 };
  const tint = motion.color(token);
  token.r = 1;
  assert.equal(tint.value.r, 0);
  tint.to(token, 100);
  token.r = 0;
  token.b = 1;
  motion.sample(50);
  const displayed = tint.value;
  assert.deepEqual(displayed, { r: 0.875, g: 0, b: 0, a: 1 });
  now = 55;
  tint.to(token, 100);
  motion.sample(55);
  assert.strictEqual(tint.value, displayed);
  motion.sample(105);
  const midway = tint.value;
  assert.ok(midway.r < displayed.r && midway.b > 0 && midway.b < 1);
  now = 125;
  const before = requests;
  tint.to({ ...token }, 100);
  assert.equal(requests, before);
  motion.sample(155);
  assert.deepEqual(tint.value, token);
  assert.deepEqual(displayed, { r: 0.875, g: 0, b: 0, a: 1 });
});

test("color and scalar share reduced motion and disposing a color releases its frame work", () => {
  let requests = 0;
  const motion = createMotion(
    () => requests++,
    () => 0,
  );
  const light = { r: 1, g: 1, b: 1, a: 0.6 },
    dark = { r: 0, g: 0, b: 0, a: 1 };
  const tint = motion.color(dark),
    angle = motion.scalar(0);
  tint.to(light, 90);
  angle.to(1, 90);
  motion.sample(30);
  motion.setReducedMotion(true);
  assert.deepEqual(tint.value, light);
  assert.equal(angle.value, 1);
  tint.to(dark, 90);
  assert.deepEqual(tint.value, dark);
  motion.setReducedMotion(false);
  tint.to(light, 90);
  tint.destroy();
  const before = requests;
  motion.sample(100);
  tint.to(light, 0);
  assert.deepEqual(tint.value, dark);
  assert.equal(requests, before);
});
