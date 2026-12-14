import assert from "node:assert/strict";
import test from "node:test";
import { createMotion } from "../src/core/motion.ts";
import { themeColor } from "../src/theme.ts";
import {
  createTooltipController,
  placeTooltip,
  renderTooltip,
} from "../src/ui/tooltip.ts";

function setup() {
  const events = new EventTarget();
  const tooltips = createTooltipController(
    events,
    new AbortController().signal,
  );
  const send = (type, extra = {}) =>
    events.dispatchEvent(
      Object.assign(new Event(type), {
        isPrimary: true,
        pointerType: "mouse",
        buttons: type === "pointerdown" ? 1 : 0,
        ...extra,
      }),
    );
  const targets = ["select", "rectangle", "icons"].map((id) => ({
    id,
    label: id,
    anchor: { x: 360, y: 100, width: 32, height: 32 },
  }));
  function at(time, hovered, focused, available = targets) {
    return tooltips.resolve(
      available.map((item) => ({
        ...item,
        hovered: item.id === hovered,
        focused: item.id === focused,
      })),
      time,
    )?.id;
  }
  return { send, at, targets, tooltips };
}

test("hover waits once, follows adjacent buttons through gaps, then cools down on exit", () => {
  const { send, at } = setup();
  send("pointermove");
  assert.equal(at(0, "select"), undefined);
  assert.equal(at(399, "select"), undefined);
  assert.equal(at(400, "select"), "select");
  assert.equal(at(401, "rectangle"), "rectangle");
  assert.equal(at(420), "rectangle");
  assert.equal(at(550), "rectangle");
  assert.equal(at(555, "icons"), "icons");
  assert.equal(at(600), "icons");
  assert.equal(at(750), undefined);
  assert.equal(at(755, "select"), undefined);
  assert.equal(at(1155, "select"), "select");
});

test("a quick cold pass never opens a tooltip and a scrolled-away target can hand over an open one", () => {
  const { send, at, targets } = setup();
  send("pointermove");
  assert.equal(at(0, "select"), undefined);
  assert.equal(at(300, "rectangle"), undefined);
  assert.equal(at(420, "rectangle"), undefined);
  assert.equal(at(700, "rectangle"), "rectangle");
  assert.equal(at(701, "icons", undefined, [targets[2]]), "icons");
  assert.equal(at(702, undefined, undefined, []), undefined);
  assert.equal(at(703, "select"), undefined);
});

test("a stationary tooltip requests only its next open or close deadline", () => {
  const { at, send, tooltips } = setup();
  send("pointermove");
  at(0, "select");
  assert.equal(tooltips.nextDeadline, 400);
  at(12, "select");
  assert.equal(tooltips.nextDeadline, 400);
  at(85, "rectangle");
  assert.equal(tooltips.nextDeadline, 485);
  assert.equal(at(485, "rectangle"), "rectangle");
  assert.equal(tooltips.nextDeadline, undefined);
  at(500);
  assert.equal(tooltips.nextDeadline, 650);
  assert.equal(at(650), undefined);
  assert.equal(tooltips.nextDeadline, undefined);
  at(1000, "select");
  tooltips.reset();
  assert.equal(tooltips.nextDeadline, undefined);
});

test("the most recent input chooses one tooltip when keyboard focus and hover disagree", () => {
  const { send, at } = setup();
  assert.equal(at(0, "select", "icons"), "icons");
  send("pointermove");
  assert.equal(at(10, "rectangle", "icons"), "rectangle");
  send("keydown", { key: "Tab" });
  assert.equal(at(20, "rectangle", "select"), "select");
  assert.equal(at(21, "rectangle"), undefined);
  assert.equal(at(22, "rectangle", "icons"), "icons");
  send("keydown", { key: "Escape" });
  assert.equal(at(23, "rectangle", "icons"), undefined);
  assert.equal(at(900, "rectangle", "icons"), undefined);
  send("keydown", { key: "ArrowUp" });
  assert.equal(at(901, "rectangle", "select"), "select");
});

test("presses, window blur and changing screens end a hover session", () => {
  const { send, at, tooltips } = setup();
  send("pointermove");
  at(0, "select");
  assert.equal(at(400, "select"), "select");
  send("pointerdown");
  assert.equal(at(410, "select"), undefined);
  assert.equal(at(900, "select"), undefined);
  send("pointerup");
  assert.equal(at(901, "select"), undefined);
  assert.equal(at(1301, "select"), "select");
  send("blur");
  assert.equal(at(1302, "select", "icons"), undefined);
  send("pointermove");
  assert.equal(at(1310, "select"), undefined);
  assert.equal(at(1710, "select"), "select");
  tooltips.reset();
  assert.equal(at(1712, "icons"), undefined);
});

test("placement flips off each edge and keeps the surface inside short and narrow canvases", () => {
  const viewport = { x: 48, y: 0, width: 240, height: 180 };
  const size = { width: 96, height: 32 };
  const rect = (x, y, width = 32, height = 32) => ({ x, y, width, height });
  assert.equal(placeTooltip(viewport, rect(100, 8), size, "top").y, 48);
  assert.equal(placeTooltip(viewport, rect(100, 140), size, "bottom").y, 100);
  assert.equal(placeTooltip(viewport, rect(248, 80), size, "right").x, 144);
  assert.equal(placeTooltip(viewport, rect(56, 80), size, "left").x, 96);
  const sideways = placeTooltip(viewport, rect(56, 35, 20, 116), size, "top");
  assert.equal(sideways.x, 84);
  for (const area of [
    viewport,
    rect(48, 0, 27, 22),
    rect(48, 0, 10, 5),
    rect(0, 0, 0, 0),
  ]) {
    const tip = placeTooltip(
      area,
      rect(282, 178),
      { width: 320, height: 200 },
      "right",
    );
    const dx = Math.min(8, area.width / 2),
      dy = Math.min(8, area.height / 2);
    assert.ok(tip.width >= 0 && tip.height >= 0);
    assert.ok(
      tip.x >= area.x + dx && tip.x + tip.width <= area.x + area.width - dx,
    );
    assert.ok(
      tip.y >= area.y + dy && tip.y + tip.height <= area.y + area.height - dy,
    );
  }
});

test("shortcuts use dimmer inline text and preserve tooltip height at wide and constrained widths", () => {
  const target = {
    anchor: { x: 64, y: 80, width: 32, height: 32 },
    label: "Delete anchors",
  };
  const measure = (text) => text.length * 7;
  for (const width of [320, 112, 56]) {
    const plain = renderTooltip(target, width, 120, measure, 8.5);
    const tip = renderTooltip(
      { ...target, shortcut: "Del" },
      width,
      120,
      measure,
      8.5,
    );
    assert.equal(tip.rectangles[0].height, plain.rectangles[0].height);
    const { labels, rectangles } = tip.layers[0];
    assert.deepEqual(rectangles, []);
    assert.ok(labels[0].text.length > 0);
    if (width === 56) {
      assert.equal(
        labels.length,
        1,
        "preserve the label if there is too little room for both",
      );
    } else {
      const [label, shortcut] = labels;
      assert.equal(shortcut.text, "Del");
      assert.equal(shortcut.color, themeColor("text-muted"));
      assert.equal(shortcut.y, label.y);
      assert.equal(shortcut.x, label.x + measure(label.text) + 6);
      assert.ok(
        shortcut.x + measure(shortcut.text) <=
          tip.rectangles[0].x + tip.rectangles[0].width - 12,
      );
      assert.equal(label.text.endsWith("…"), width === 112);
    }
  }
});

test("a longer hint uses the full second line while the shortcut stays beside the action", () => {
  const target = {
    anchor: { x: 64, y: 80, width: 32, height: 32 },
    label: "Edit",
    hint: "Open the selected item",
  };
  const measure = (text) => text.length * 7;
  const plain = renderTooltip(target, 256, 120, measure, 8.5);
  const tip = renderTooltip(
    { ...target, shortcut: "E" },
    256,
    120,
    measure,
    8.5,
  );
  assert.deepEqual(tip.rectangles[0], plain.rectangles[0]);
  const [label, shortcut, hint] = tip.layers[0].labels;
  assert.equal(hint.text, target.hint);
  assert.ok(label.y < hint.y);
  assert.equal(shortcut.y, label.y);
  assert.equal(shortcut.x, label.x + measure(label.text) + 6);
});

test("a navigation tooltip can use the canvas above its button to keep the full label visible", () => {
  const anchor = { x: 0, y: 80, width: 48, height: 32 };
  const tip = renderTooltip(
    { anchor, side: "right", label: "Components" },
    145,
    110,
    (s) => s.length * 7,
    8.5,
  );
  const panel = tip.rectangles[0];
  assert.ok(panel.y + panel.height <= anchor.y - 8);
  assert.ok(panel.x >= 8 && panel.x + panel.width <= 137);
  assert.equal(tip.layers[0].labels[0].text, "Components");
});

function animatedTooltips() {
  let now = 0,
    invalidations = 0;
  const events = new EventTarget(),
    abort = new AbortController();
  const motion = createMotion(
    () => invalidations++,
    () => now,
  );
  const tooltips = createTooltipController(events, abort.signal, motion);
  const targets = [
    {
      id: "first",
      label: "First action",
      anchor: { x: 160, y: 440, width: 32, height: 32 },
    },
    {
      id: "second",
      label: "Second action",
      shortcut: "B",
      anchor: { x: 650, y: 330, width: 32, height: 32 },
    },
    {
      id: "third",
      label: "Third action",
      anchor: { x: 350, y: 500, width: 32, height: 32 },
    },
  ].map((target) => ({ ...target, hovered: false, focused: true }));
  const measure = (text) => text.length * 7;
  const send = (type, extra = {}) =>
    events.dispatchEvent(
      Object.assign(new Event(type), {
        isPrimary: true,
        pointerType: "mouse",
        buttons: type === "pointerdown" ? 1 : 0,
        ...extra,
      }),
    );
  const sample = (time) => {
    now = time;
    motion.sample(now);
  };
  const render = (time, target, width = 1024, height = 720) => {
    sample(time);
    const visible = tooltips.resolve([target], now);
    return visible && tooltips.render(visible, width, height, measure, 8.5);
  };
  const destination = (target, width = 1024, height = 720) =>
    renderTooltip(target, width, height, measure, 8.5);
  return {
    tooltips,
    motion,
    abort,
    targets,
    send,
    sample,
    render,
    destination,
    requests: () => invalidations,
    clearRequests: () => {
      invalidations = 0;
    },
  };
}

const origin = (drawing) => ({
  x: drawing.rectangles[0].x,
  y: drawing.rectangles[0].y,
});
const rectBounds = ({ x, y, width, height }) => ({ x, y, width, height });

test("an open tooltip moves smoothly between buttons with its labels and clip attached", () => {
  const {
    targets: [first, second],
    render,
    destination,
    requests,
    clearRequests,
    sample,
  } = animatedTooltips();
  const start = render(0, first);
  assert.deepEqual(
    start,
    destination(first),
    "the first tooltip appears directly at its target",
  );
  const next = render(10, second);
  assert.deepEqual(
    origin(next),
    origin(start),
    "changing buttons starts from the last displayed position",
  );
  const end = destination(second);
  const moving = render(80, second);
  assert.ok(
    moving.rectangles[0].x > start.rectangles[0].x &&
      moving.rectangles[0].x < end.rectangles[0].x,
  );
  assert.ok(
    moving.rectangles[0].y < start.rectangles[0].y &&
      moving.rectangles[0].y > end.rectangles[0].y,
  );
  assert.deepEqual(
    rectBounds(moving.layers[0].clip),
    rectBounds(moving.rectangles[0]),
  );
  for (let index = 0; index < moving.layers[0].labels.length; index++) {
    const actual = moving.layers[0].labels[index],
      expected = end.layers[0].labels[index];
    assert.equal(
      actual.text,
      expected.text,
      "content changes immediately while the surface moves",
    );
    assert.ok(
      Math.abs(
        actual.x - moving.rectangles[0].x - expected.x + end.rectangles[0].x,
      ) < 1e-9,
    );
    assert.ok(
      Math.abs(
        actual.y - moving.rectangles[0].y - expected.y + end.rectangles[0].y,
      ) < 1e-9,
    );
  }
  assert.deepEqual(render(150, second), end);
  clearRequests();
  sample(1000);
  assert.equal(
    requests(),
    0,
    "a settled tooltip does not keep the frame clock awake",
  );
});

test("rapid tooltip retargeting continues from the displayed intermediate position", () => {
  const {
    targets: [first, second, third],
    render,
    destination,
  } = animatedTooltips();
  render(0, first);
  render(10, second);
  const intermediate = render(60, second);
  const retargeted = render(60, third);
  assert.deepEqual(
    origin(retargeted),
    origin(intermediate),
    "retargeting neither jumps ahead nor restarts at an older button",
  );
  const end = destination(third);
  const moving = render(130, third);
  for (const axis of ["x", "y"]) {
    const from = origin(intermediate)[axis],
      to = origin(end)[axis],
      actual = origin(moving)[axis];
    assert.ok(actual > Math.min(from, to) && actual < Math.max(from, to));
  }
  assert.deepEqual(render(200, third), end);
});

test("tooltip movement survives a warm hover gap and ends when the close delay expires", () => {
  const { targets, send, render, requests, clearRequests, sample } =
    animatedTooltips();
  const [first, second, third] = targets.map((target) => ({
    ...target,
    focused: false,
    hovered: true,
  }));
  send("pointermove");
  assert.equal(render(0, first), undefined);
  const start = render(400, first);
  render(410, second);
  const throughGap = render(450, { ...second, hovered: false });
  assert.ok(
    throughGap.rectangles[0].x > start.rectangles[0].x,
    "movement continues while crossing the gap between controls",
  );
  assert.deepEqual(
    origin(render(450, third)),
    origin(throughGap),
    "the next warm target inherits the displayed position",
  );
  assert.ok(render(460, { ...third, hovered: false }));
  assert.equal(render(610, { ...third, hovered: false }), undefined);
  clearRequests();
  sample(650);
  assert.equal(
    requests(),
    0,
    "closing the hover session releases its motion tracks",
  );
});

test("a moving tooltip keeps its panel and text clip inside a resized viewport", () => {
  const {
    targets: [first, second],
    render,
    destination,
  } = animatedTooltips();
  render(0, first);
  render(10, second);
  render(60, second);
  const wide = {
    ...second,
    label: "A substantially wider action name after the viewport shrinks",
  };
  for (const time of [60, 100, 200]) {
    const drawing = render(time, wide, 320, 200);
    const panel = drawing.rectangles[0];
    assert.ok(panel.x >= 8 && panel.x + panel.width <= 312);
    assert.ok(panel.y >= 8 && panel.y + panel.height <= 192);
    assert.deepEqual(rectBounds(drawing.layers[0].clip), rectBounds(panel));
  }
  assert.deepEqual(render(300, wide, 320, 200), destination(wide, 320, 200));
});

test("dismissing a moving tooltip releases its animation and the next session snaps into place", () => {
  for (const interruption of [
    "reset",
    "Escape",
    "blur",
    "pointerdown",
    "abort",
  ]) {
    const {
      tooltips,
      abort,
      targets: [first, second, third],
      send,
      render,
      destination,
      sample,
      requests,
      clearRequests,
    } = animatedTooltips();
    render(0, first);
    render(10, second);
    render(60, second);
    if (interruption === "reset") tooltips.reset();
    else if (interruption === "abort") abort.abort();
    else if (interruption === "Escape") send("keydown", { key: "Escape" });
    else send(interruption);
    clearRequests();
    sample(80);
    assert.equal(requests(), 0, `${interruption} releases the moving tracks`);
    if (interruption === "abort") continue;
    if (interruption === "pointerdown") send("pointerup");
    send("keydown", { key: "Tab" });
    assert.deepEqual(
      render(90, third),
      destination(third),
      `${interruption} does not animate from the dismissed location`,
    );
  }
});

test("reduced motion snaps tooltip movement and finishes an in-progress transition", () => {
  const {
    motion,
    targets: [first, second, third],
    render,
    destination,
    requests,
    clearRequests,
    sample,
  } = animatedTooltips();
  render(0, first);
  render(10, second);
  render(60, second);
  motion.setReducedMotion(true);
  assert.deepEqual(render(60, second), destination(second));
  assert.deepEqual(render(70, third), destination(third));
  clearRequests();
  sample(1000);
  assert.equal(requests(), 0);
});
