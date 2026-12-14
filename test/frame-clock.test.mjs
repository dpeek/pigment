import test from "node:test";
import assert from "node:assert/strict";
import { createFrameClock } from "../src/core/frame-clock.ts";

function fakeDisplay() {
  let handle = 0;
  let time = 0;
  const frames = new Map();
  const timers = new Map();
  return {
    frames,
    timers,
    platform: {
      now: () => time,
      requestFrame(callback) {
        frames.set(++handle, callback);
        return handle;
      },
      cancelFrame(key) {
        frames.delete(key);
      },
      setTimer(callback, delay) {
        timers.set(++handle, { at: time + delay, callback });
        return handle;
      },
      clearTimer(key) {
        timers.delete(key);
      },
    },
    advance(timestamp) {
      time = timestamp;
      for (const [key, timer] of timers) {
        if (timer.at <= time) {
          timers.delete(key);
          timer.callback();
        }
      }
    },
    paint(timestamp) {
      time = timestamp;
      const ready = [...frames.values()];
      frames.clear();
      for (const callback of ready) callback(timestamp);
    },
  };
}

test("invalidations coalesce and paint can request the following frame", () => {
  const display = fakeDisplay();
  const samples = [];
  const clock = createFrameClock((time) => {
    samples.push(time);
    if (samples.length === 1) {
      clock.invalidate();
      clock.invalidate();
    }
  }, display.platform);
  clock.invalidate();
  clock.invalidate();
  assert.equal(display.frames.size, 1);
  display.paint(16);
  assert.equal(display.frames.size, 1);
  display.paint(32);
  assert.deepEqual(samples, [16, 32]);
  assert.equal(display.frames.size + display.timers.size, 0);
});

test("a future deadline survives an earlier paint, sleeps, and wakes on the display clock", () => {
  const display = fakeDisplay();
  const samples = [];
  const clock = createFrameClock((time) => {
    samples.push(time);
    if (time === 16) clock.wakeAt(400);
  }, display.platform);
  clock.invalidate();
  display.paint(16);
  clock.invalidate();
  display.paint(32);
  display.advance(399);
  assert.equal(display.frames.size, 0);
  display.advance(400);
  assert.equal(display.frames.size, 1);
  assert.deepEqual(samples, [16, 32]);
  display.paint(401);
  assert.deepEqual(samples, [16, 32, 401]);
  assert.equal(display.frames.size + display.timers.size, 0);
});

test("autoscroll advances before paint on the same tick and can cancel the next step", () => {
  const display = fakeDisplay();
  const events = [];
  const clock = createFrameClock(
    (time) => events.push(["paint", time]),
    display.platform,
  );
  let cancel;
  const scroll = (time) => {
    events.push(["scroll", time]);
    cancel = clock.beforePaint(scroll);
  };
  clock.beforePaint(scroll);
  clock.invalidate();
  display.paint(16);
  display.paint(32);
  cancel();
  display.paint(48);
  assert.deepEqual(events, [
    ["scroll", 16],
    ["paint", 16],
    ["scroll", 32],
    ["paint", 32],
    ["paint", 48],
  ]);
  assert.equal(display.frames.size, 0);
});

test("deadlines can be replaced and cancelled, and a late callback uses its display timestamp", () => {
  const display = fakeDisplay();
  const samples = [];
  const clock = createFrameClock(
    (time) => samples.push(time),
    display.platform,
  );
  clock.wakeAt(20);
  assert.throws(() => clock.wakeAt(NaN), RangeError);
  clock.wakeAt(40);
  display.advance(20);
  assert.equal(display.frames.size, 0);
  clock.wakeAt(undefined);
  display.advance(90);
  assert.equal(display.frames.size + display.timers.size, 0);
  clock.wakeAt(80);
  display.paint(1000);
  assert.deepEqual(samples, [1000]);
  assert.equal(display.frames.size + display.timers.size, 0);
});

test("destruction cancels the pending frame and timer and prevents future work", () => {
  const display = fakeDisplay();
  const clock = createFrameClock(
    () => assert.fail("destroyed clock painted"),
    display.platform,
  );
  clock.wakeAt(400);
  clock.invalidate();
  clock.destroy();
  clock.destroy();
  clock.wakeAt(20);
  clock.invalidate();
  assert.equal(display.frames.size + display.timers.size, 0);
});
