import assert from "node:assert/strict";
import test from "node:test";
import { prepareSlugGraphic, prepareSlugPath } from "../src/core/slug-path.ts";
import { circle, close, cubic, line, move } from "../src/icons/path-helpers.ts";

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function sample(q, t) {
  const u = 1 - t;
  return {
    x: u * u * q[0] + 2 * u * t * q[2] + t * t * q[4],
    y: u * u * q[1] + 2 * u * t * q[3] + t * t * q[5],
  };
}

function sampleCubic(a, b, c, d, t) {
  const u = 1 - t;
  return {
    x: u ** 3 * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t ** 3 * d.x,
    y: u ** 3 * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t ** 3 * d.y,
  };
}

/** Independent, finely sampled winding oracle; fixtures stay away from the boundary. */
function contains(prepared, point) {
  if (!prepared) return false;
  let winding = 0;
  const edge = (a, b) => {
    if (
      (a.y <= point.y && b.y > point.y) ||
      (a.y > point.y && b.y <= point.y)
    ) {
      const x = a.x + ((point.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (x > point.x) winding += b.y > a.y ? 1 : -1;
    }
  };
  for (const q of prepared.curves) {
    let previous = sample(q, 0);
    for (let i = 1; i <= 32; i++) {
      const next = sample(q, i / 32);
      edge(previous, next);
      previous = next;
    }
  }
  return prepared.fillRule === "evenodd"
    ? Math.abs(winding) % 2 === 1
    : winding !== 0;
}

function stroke(path, overrides = {}, tolerance = 0.001) {
  return (
    prepareSlugGraphic(
      {
        viewBox: { x: -30, y: -30, width: 60, height: 60 },
        shapes: [
          {
            path,
            stroke: { width: 2, cap: "butt", join: "miter", ...overrides },
          },
        ],
      },
      tolerance,
    )[0] ?? null
  );
}

function near(actual, expected, epsilon = 1e-10) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${actual} differs from ${expected}`,
  );
}

test("filled contours retain winding, fill rules, implicit closure and original geometry", () => {
  const outer = [move(0, 0), line(10, 0), line(10, 10), line(0, 10), close()];
  const inner = [move(3, 3), line(7, 3), line(7, 7), line(3, 7)];
  const path = freeze([...outer, ...inner]);
  const before = structuredClone(path);
  const nonzero = prepareSlugPath(path);
  const evenodd = prepareSlugPath(path, "evenodd");
  assert.equal(contains(nonzero, { x: 5, y: 5 }), true);
  assert.equal(contains(evenodd, { x: 5, y: 5 }), false);
  assert.equal(contains(evenodd, { x: 1, y: 1 }), true);
  assert.equal(contains(evenodd, { x: 11, y: 1 }), false);
  const reversedInner = [
    move(3, 3),
    line(3, 7),
    line(7, 7),
    line(7, 3),
    close(),
  ];
  assert.equal(
    contains(prepareSlugPath([...outer, ...reversedInner]), { x: 5, y: 5 }),
    false,
  );
  assert.deepEqual(nonzero.bounds, { x: 0, y: 0, width: 10, height: 10 });
  assert.deepEqual(path, before);
});

test("adaptive degree reduction stays within its requested parametric error", () => {
  const a = { x: 0, y: 0 },
    b = { x: 80, y: 120 },
    c = { x: -80, y: 120 },
    d = { x: 1, y: 0 };
  const path = [move(a.x, a.y), cubic(b.x, b.y, c.x, c.y, d.x, d.y)];
  let previousCount = 0;
  for (const tolerance of [0.5, 0.05, 0.005, 0.0005]) {
    const prepared = prepareSlugPath(path, "nonzero", tolerance);
    // The final segment is the implicit closing line. Subdivision is uniform for
    // this cubic because each half has exactly one eighth of the third difference.
    const pieces = prepared.curves.slice(0, -1);
    assert.ok(pieces.length >= previousCount);
    previousCount = pieces.length;
    for (let i = 0; i < pieces.length; i++)
      for (let j = 0; j <= 40; j++) {
        const t = j / 40;
        const expected = sampleCubic(a, b, c, d, (i + t) / pieces.length);
        const actual = sample(pieces[i], t);
        assert.ok(
          Math.hypot(actual.x - expected.x, actual.y - expected.y) <=
            tolerance + 1e-10,
        );
        assert.ok(
          actual.x >= prepared.bounds.x - 1e-10 &&
            actual.x <= prepared.bounds.x + prepared.bounds.width + 1e-10,
        );
        assert.ok(
          actual.y >= prepared.bounds.y - 1e-10 &&
            actual.y <= prepared.bounds.y + prepared.bounds.height + 1e-10,
        );
      }
  }
});

test("tiny line geometry is preserved exactly without diagonal bowing", () => {
  const path = [move(0, 0), line(0.00001, 0.00002), line(0.00003, 0), close()];
  const prepared = prepareSlugPath(path);
  assert.equal(prepared.curves.length, 3);
  assert.deepEqual(
    prepared.curves[0],
    [0, 0, 0.00001, 0.00002, 0.00001, 0.00002],
  );
  assert.equal(contains(prepared, { x: 0.00001, y: 0.000005 }), true);
  assert.equal(prepareSlugPath([move(1, 1), line(1, 1), close()]), null);
  assert.equal(prepareSlugPath([move(1, 1)]), null);
  assert.equal(stroke([move(1, 1), line(1, 1)], { cap: "round" }), null);
});

test("butt, square and round caps have distinct correct end geometry", () => {
  const path = [move(0, 0), line(10, 0)];
  const butt = stroke(path),
    square = stroke(path, { cap: "square" }),
    round = stroke(path, { cap: "round" });
  assert.deepEqual(butt.bounds, { x: 0, y: -1, width: 10, height: 2 });
  assert.deepEqual(square.bounds, { x: -1, y: -1, width: 12, height: 2 });
  near(round.bounds.x, -1);
  near(round.bounds.y, -1);
  near(round.bounds.width, 12);
  near(round.bounds.height, 2);
  assert.equal(contains(butt, { x: -0.5, y: 0 }), false);
  assert.equal(contains(square, { x: -0.8, y: 0.8 }), true);
  assert.equal(contains(round, { x: -0.8, y: 0.8 }), false);
  assert.equal(contains(round, { x: -0.6, y: 0.6 }), true);
});

test("bevel, round and miter joins differ only in their outside corner", () => {
  const path = [move(0, 0), line(10, 0), line(10, 10)];
  const bevel = stroke(path, { join: "bevel" });
  const round = stroke(path, { join: "round" });
  const miter = stroke(path, { join: "miter" });
  assert.equal(contains(bevel, { x: 10.7, y: -0.7 }), false);
  assert.equal(contains(round, { x: 10.7, y: -0.7 }), true);
  assert.equal(contains(round, { x: 10.9, y: -0.9 }), false);
  assert.equal(contains(miter, { x: 10.9, y: -0.9 }), true);
  const limited = stroke(path, { join: "miter", miterLimit: 1 });
  assert.equal(contains(limited, { x: 10.7, y: -0.7 }), false);
  for (const prepared of [bevel, round, miter]) {
    assert.equal(contains(prepared, { x: 9.8, y: 0.2 }), true);
    assert.equal(contains(prepared, { x: 8.8, y: 1.2 }), false);
  }
  // Reflection must preserve stroke semantics rather than subtract its joins.
  const mirrored = stroke([move(0, 0), line(10, 0), line(10, -10)], {
    join: "round",
  });
  assert.equal(contains(mirrored, { x: 10.7, y: 0.7 }), true);
});

test("closed strokes keep their interior empty and crossing/retraced strokes union", () => {
  const box = stroke([
    move(0, 0),
    line(10, 0),
    line(10, 10),
    line(0, 10),
    close(),
  ]);
  assert.equal(contains(box, { x: 5, y: 5 }), false);
  assert.equal(contains(box, { x: 0.5, y: 5 }), true);
  assert.equal(contains(box, { x: -0.9, y: -0.9 }), true);
  const crossed = stroke([move(0, 0), line(10, 10), move(0, 10), line(10, 0)]);
  assert.equal(contains(crossed, { x: 5, y: 5.1 }), true);
  assert.equal(contains(crossed, { x: 1, y: 5 }), false);
  const retraced = stroke([move(0, 0), line(10, 0), line(0, 0)], {
    join: "round",
  });
  assert.equal(contains(retraced, { x: 10.5, y: 0 }), true);
  assert.equal(contains(retraced, { x: 5, y: 0 }), true);
});

test("curved round strokes stay close to their requested thickness", () => {
  const prepared = stroke(
    circle(0, 0, 10),
    { join: "round", cap: "round" },
    0.002,
  );
  for (let i = 0; i < 80; i++) {
    const angle = ((i + 0.17) * Math.PI * 2) / 80;
    const at = (r) => ({ x: Math.cos(angle) * r, y: Math.sin(angle) * r });
    assert.equal(contains(prepared, at(9.01)), true);
    assert.equal(contains(prepared, at(10.99)), true);
    assert.equal(contains(prepared, at(8.99)), false);
    assert.equal(contains(prepared, at(11.01)), false);
  }
});

test("round stroke coverage matches distance to the centreline through folds, crossings and reversed winding", () => {
  const fixtures = [
    {
      name: "bow tie",
      points: [
        [0, 0],
        [10, 10],
        [0, 10],
        [10, 0],
      ],
      closed: true,
      radius: 1,
    },
    {
      name: "retraced line",
      points: [
        [0, 0],
        [10, 0],
        [0, 0],
        [10, 0],
      ],
      radius: 2,
    },
    {
      name: "two-segment closed retrace",
      points: [
        [0, 0],
        [4, 0],
      ],
      closed: true,
      radius: 5,
    },
    {
      name: "collapsed inner box",
      points: [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ],
      closed: true,
      radius: 5,
    },
    {
      name: "short zigzag",
      points: [
        [0, 0],
        [8, 0],
        [8.02, 0.02],
        [7.9, 0.03],
        [3, 8],
      ],
      radius: 2,
    },
    {
      name: "near reversal",
      points: [
        [0, 0],
        [10, 0],
        [0.001, 0.001],
        [4, 5],
      ],
      radius: 1,
    },
    {
      name: "reversed overlapping loops",
      points: [
        [0, 0],
        [6, 0],
        [6, 6],
        [0, 6],
        [0, 0],
        [0, 6],
        [6, 6],
        [6, 0],
        [0, 0],
      ],
      radius: 1,
    },
  ];
  const distance = (p, a, b) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const t = Math.max(
      0,
      Math.min(
        1,
        ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (dx * dx + dy * dy),
      ),
    );
    return Math.hypot(p.x - a[0] - t * dx, p.y - a[1] - t * dy);
  };
  for (const fixture of fixtures)
    for (const reverse of [false, true]) {
      const points = reverse ? [...fixture.points].reverse() : fixture.points;
      const path = points.map(([x, y], index) =>
        index ? line(x, y) : move(x, y),
      );
      if (fixture.closed) path.push(close());
      const prepared = stroke(
        path,
        { width: fixture.radius * 2, cap: "round", join: "round" },
        0.002,
      );
      const segments = points.slice(1).map((p, index) => [points[index], p]);
      if (fixture.closed) segments.push([points.at(-1), points[0]]);
      // A round stroke is precisely the set of points within radius of its polyline.
      // This oracle is independent of outline construction and contour winding.
      const low = -fixture.radius - 1,
        high = 11 + fixture.radius;
      for (let y = low + 0.17; y < high; y += 0.73)
        for (let x = low + 0.31; x < high; x += 0.71) {
          const point = { x, y };
          const nearest = Math.min(
            ...segments.map(([a, b]) => distance(point, a, b)),
          );
          if (Math.abs(nearest - fixture.radius) < 0.01) continue;
          assert.equal(
            contains(prepared, point),
            nearest < fixture.radius,
            `${fixture.name}, reverse=${reverse}, point=${x},${y}, distance=${nearest}`,
          );
        }
    }
});

test("a circular stroke wider than its diameter fills its collapsed interior", () => {
  const path = circle(0, 0, 1);
  // Reflection reverses winding while keeping the circular locus unchanged.
  const reflected = path.map((command) =>
    command.type === "close"
      ? command
      : {
          ...command,
          to: { x: -command.to.x, y: command.to.y },
          ...(command.type === "cubic" && {
            control1: { x: -command.control1.x, y: command.control1.y },
            control2: { x: -command.control2.x, y: command.control2.y },
          }),
        },
  );
  for (const source of [path, reflected]) {
    const prepared = stroke(
      source,
      { width: 4, cap: "round", join: "round" },
      0.002,
    );
    assert.equal(contains(prepared, { x: 0, y: 0 }), true);
    for (let i = 0; i < 36; i++) {
      const angle = ((i + 0.3) * Math.PI) / 18;
      assert.equal(
        contains(prepared, {
          x: 2.99 * Math.cos(angle),
          y: 2.99 * Math.sin(angle),
        }),
        true,
      );
      assert.equal(
        contains(prepared, {
          x: 3.01 * Math.cos(angle),
          y: 3.01 * Math.sin(angle),
        }),
        false,
      );
    }
  }
});

test("curved round strokes track the cubic centreline through tight turns and zero endpoint derivatives", () => {
  const fixtures = [
    {
      a: { x: 2, y: 18 },
      b: { x: 24, y: -3 },
      c: { x: 0, y: -3 },
      d: { x: 22, y: 18 },
      radius: 2.5,
    },
    {
      a: { x: 3, y: 3 },
      b: { x: 3, y: 3 },
      c: { x: 22, y: 2 },
      d: { x: 19, y: 20 },
      radius: 2,
    },
    {
      a: { x: 3, y: 3 },
      b: { x: 25, y: 25 },
      c: { x: -1, y: 25 },
      d: { x: 3, y: 3 },
      radius: 1,
    },
  ];
  for (const { a, b, c, d, radius } of fixtures) {
    const prepared = stroke(
      [move(a.x, a.y), cubic(b.x, b.y, c.x, c.y, d.x, d.y)],
      { width: radius * 2, cap: "round", join: "round" },
      0.002,
    );
    const samples = Array.from({ length: 4097 }, (_, index) =>
      sampleCubic(a, b, c, d, index / 4096),
    );
    for (let y = -1.13; y < 24; y += 1.13)
      for (let x = -1.27; x < 25; x += 1.17) {
        let nearest = Infinity;
        for (const point of samples)
          nearest = Math.min(nearest, Math.hypot(point.x - x, point.y - y));
        // This dense, independent sampling resolves much less than this exclusion band.
        if (Math.abs(nearest - radius) < 0.02) continue;
        assert.equal(
          contains(prepared, { x, y }),
          nearest < radius,
          `cubic radius=${radius}, point=${x},${y}, distance=${nearest}`,
        );
      }
  }
});

test("fixed-size curved stroke preparation stays within a compact geometry budget", () => {
  let curves = 0;
  for (let index = 0; index < 100; index++) {
    const amount = (index / 99) * 12 - 6;
    const prepared = stroke(
      [move(2, 20), cubic(2, 1 + amount, 22, 1 - amount, 22, 20), close()],
      { width: 0.7, cap: "round", join: "round" },
      1 / 64,
    );
    curves += prepared.curves.length;
  }
  // The former component expansion needed 86,510 curves for these same inputs.
  // Leave headroom for numerical refinements without permitting that regression.
  assert.ok(
    curves <= 45_000,
    `Fixed stroke corpus exceeded 45,000 curves: ${curves}`,
  );
});

test("fill and stroke draws preserve graphic order and disabled styles stay dormant", () => {
  const path = [move(0, 0), line(10, 0), line(10, 10), close()];
  const prepared = prepareSlugGraphic({
    viewBox: { x: 0, y: 0, width: 10, height: 10 },
    shapes: [
      {
        path,
        fill: "evenodd",
        stroke: { width: 2, cap: "round", join: "round" },
      },
      { path, fill: "nonzero" },
      {
        path,
        disabledFill: "nonzero",
        disabledStroke: { width: 4, cap: "square", join: "bevel" },
      },
    ],
  });
  assert.equal(prepared.length, 3);
  assert.deepEqual(
    prepared.map((p) => p.fillRule),
    ["evenodd", "nonzero", "nonzero"],
  );
  assert.ok(prepared[1].bounds.width > prepared[0].bounds.width);
});

test("invalid inputs and unreasonable refinement fail explicitly", () => {
  assert.throws(() => prepareSlugPath([move(NaN, 0)]), RangeError);
  assert.throws(() => prepareSlugPath([line(1, 1)]), RangeError);
  assert.throws(() => prepareSlugPath([move(0, 0)], "invalid"), RangeError);
  for (const tolerance of [0, -1, NaN, Infinity])
    assert.throws(() => prepareSlugPath([], "nonzero", tolerance), RangeError);
  assert.throws(
    () =>
      prepareSlugPath(
        [move(0, 0), cubic(1, 2, -1, 2, 1, 0)],
        "nonzero",
        Number.MIN_VALUE,
      ),
    RangeError,
  );
  assert.throws(
    () => stroke([move(0, 0), line(1, 1)], { width: Infinity }),
    RangeError,
  );
});
