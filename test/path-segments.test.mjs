import assert from "node:assert/strict";
import test from "node:test";
import {
  pathEditorSegments,
  splitPathSegment,
} from "../src/core/path-segments.ts";
import { pathEditorPoints } from "../src/core/path-edit.ts";
import { isValidVectorGraphic } from "../src/core/path.ts";
import {
  circle,
  close,
  cubic,
  line,
  move,
  strokeIcon,
} from "../src/icons/path-helpers.ts";

const ref = (commandIndex, shapeIndex = 0) => ({ shapeIndex, commandIndex });
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function sample(from, command, t) {
  const u = 1 - t;
  return command.type === "cubic"
    ? {
        x:
          u ** 3 * from.x +
          3 * u ** 2 * t * command.control1.x +
          3 * u * t ** 2 * command.control2.x +
          t ** 3 * command.to.x,
        y:
          u ** 3 * from.y +
          3 * u ** 2 * t * command.control1.y +
          3 * u * t ** 2 * command.control2.y +
          t ** 3 * command.to.y,
      }
    : { x: from.x * u + command.to.x * t, y: from.y * u + command.to.y * t };
}
function near(actual, expected) {
  assert.ok(
    Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-10,
    `${JSON.stringify(actual)} matches ${JSON.stringify(expected)}`,
  );
}

test("segments include explicit and closing edges without joining independent contours or shapes", () => {
  const original = freeze(
    strokeIcon(
      [
        move(1, 2),
        line(4, 2),
        cubic(7, 3, 6, 8, 4, 8),
        close(),
        move(10, 10),
        line(12, 12),
        move(16, 16),
      ],
      [move(20, 20), line(22, 22)],
    ),
  );
  const segments = pathEditorSegments(original);
  assert.deepEqual(
    segments.map(({ ref }) => ref),
    [ref(1), ref(2), ref(3), ref(5), ref(1, 1)],
  );
  assert.deepEqual(segments[2], {
    ref: ref(3),
    kind: "line",
    from: { x: 4, y: 8 },
    to: { x: 1, y: 2 },
  });
  assert.deepEqual(segments[3].from, { x: 10, y: 10 });
  assert.deepEqual(segments[4].from, { x: 20, y: 20 });
});

test("line splitting preserves geometry, styling and unaffected object references", () => {
  const original = freeze(
    strokeIcon(
      [move(1, 2), line(13, 10), line(20, 20)],
      [move(0, 0), line(2, 2)],
    ),
  );
  const before = structuredClone(original);
  const result = splitPathSegment(original, ref(1), 0.25);
  const path = result.graphic.shapes[0].path;
  assert.deepEqual(path, [move(1, 2), line(4, 4), line(13, 10), line(20, 20)]);
  assert.deepEqual(result.inserted, { ...ref(1), part: "to" });
  assert.equal(path[0], original.shapes[0].path[0]);
  assert.equal(path[2], original.shapes[0].path[1]);
  assert.equal(path[3], original.shapes[0].path[2]);
  assert.equal(result.graphic.shapes[1], original.shapes[1]);
  assert.equal(result.graphic.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(result.graphic.viewBox, original.viewBox);
  assert.deepEqual(original, before);
});

test("splitting cubic curves at arbitrary parameters preserves every sampled point and tangent direction", () => {
  for (const command of [
    cubic(20, -8, -5, 26, 18, 12),
    cubic(20, 25, -20, 25, 2, 3),
  ]) {
    const original = freeze(strokeIcon([move(2, 3), command, line(22, 22)]));
    for (const t of [0.01, 0.13, 0.5, 0.81, 0.99]) {
      const result = splitPathSegment(original, ref(1), t);
      const path = result.graphic.shapes[0].path;
      assert.equal(path[1].type, "cubic");
      assert.equal(path[1].handleMode, "aligned");
      assert.equal(path[2].type, "cubic");
      assert.equal(path[2].to, command.to);
      assert.equal(path[3], original.shapes[0].path[2]);
      for (let i = 0; i <= 100; i++) {
        const u = i / 100;
        near(
          sample(path[0].to, path[1], u),
          sample(path[0].to, command, t * u),
        );
        near(
          sample(path[1].to, path[2], u),
          sample(path[0].to, command, t + (1 - t) * u),
        );
      }
      const incoming = {
        x: path[1].to.x - path[1].control2.x,
        y: path[1].to.y - path[1].control2.y,
      };
      const outgoing = {
        x: path[2].control1.x - path[1].to.x,
        y: path[2].control1.y - path[1].to.y,
      };
      assert.ok(
        Math.abs(incoming.x * outgoing.y - incoming.y * outgoing.x) < 1e-10,
      );
      assert.ok(incoming.x * outgoing.x + incoming.y * outgoing.y >= 0);
      assert.equal(isValidVectorGraphic(result.graphic), true);
    }
  }
});

test("insertion into an implicit closing edge retains closure and keeps later contours separate", () => {
  const original = freeze(
    strokeIcon([
      move(0, 0),
      line(8, 0),
      line(8, 8),
      close(),
      move(12, 12),
      line(18, 18),
    ]),
  );
  const result = splitPathSegment(original, ref(3), 0.5);
  assert.deepEqual(result.graphic.shapes[0].path, [
    move(0, 0),
    line(8, 0),
    line(8, 8),
    line(4, 4),
    close(),
    move(12, 12),
    line(18, 18),
  ]);
  assert.deepEqual(result.inserted, { ...ref(3), part: "to" });
  assert.equal(result.graphic.shapes[0].path[4], original.shapes[0].path[3]);
  assert.equal(
    pathEditorPoints(result.graphic).filter(({ kind }) => kind === "anchor")
      .length,
    6,
  );
});

test("splitting a closed cubic seam creates one new anchor and preserves its shared endpoint", () => {
  const original = freeze(strokeIcon(circle(12, 12, 5)));
  const result = splitPathSegment(original, ref(4), 0.37);
  const path = result.graphic.shapes[0].path;
  assert.deepEqual(path[5].to, path[0].to);
  assert.equal(path[6].type, "close");
  assert.equal(
    pathEditorPoints(result.graphic).filter(({ kind }) => kind === "anchor")
      .length,
    5,
  );
  assert.equal(
    splitPathSegment(original, ref(5), 0.5),
    undefined,
    "the explicit return leaves a zero-length closing edge",
  );
});

test("invalid references, endpoint splits, invalid geometry and pointlike segments are safe no-ops", () => {
  const original = freeze(strokeIcon([move(0, 0), line(8, 8)]));
  for (const invalid of [
    ref(-1),
    ref(0),
    ref(2),
    ref(1, 8),
    ref(0.5),
    ref(NaN),
  ]) {
    assert.equal(splitPathSegment(original, invalid, 0.5), undefined);
  }
  for (const t of [-1, 0, 1, 2, NaN, Infinity])
    assert.equal(splitPathSegment(original, ref(1), t), undefined);
  for (const command of [line(0, 0), cubic(0, 0, 0, 0, 0, 0)]) {
    assert.equal(
      splitPathSegment(strokeIcon([move(0, 0), command]), ref(1), 0.5),
      undefined,
    );
  }
  const invalid = { ...original, shapes: [{ path: [line(1, 1)] }] };
  assert.deepEqual(pathEditorSegments(invalid), []);
  assert.equal(splitPathSegment(invalid, ref(0), 0.5), undefined);
});

test("large opposite coordinates can be split without overflowing interpolation", () => {
  const original = freeze(
    strokeIcon([move(-Number.MAX_VALUE, 0), line(Number.MAX_VALUE, 0)]),
  );
  const result = splitPathSegment(original, ref(1), 0.5);
  assert.deepEqual(result.graphic.shapes[0].path[1].to, { x: 0, y: 0 });
  assert.equal(isValidVectorGraphic(result.graphic), true);
});

test("subdivision preserves endpoint modes and relaxes mirrored neighbors without changing the curve", () => {
  const original = freeze(
    strokeIcon([
      { ...move(0, 0), handleMode: "mirrored" },
      { ...cubic(2, 0, 4, 0, 6, 0), handleMode: "mirrored" },
      { ...cubic(8, 0, 10, 0, 12, 0), handleMode: "mirrored" },
      { ...cubic(14, 0, 16, 0, 18, 0), handleMode: "free" },
    ]),
  );
  const result = splitPathSegment(original, ref(2), 0.25);
  const path = result.graphic.shapes[0].path;
  assert.equal(
    path[0],
    original.shapes[0].path[0],
    "an unrelated endpoint retains its metadata",
  );
  assert.equal(
    path[1].handleMode,
    "aligned",
    "shortening the outgoing handle relaxes the earlier pair",
  );
  assert.equal(
    path[2].handleMode,
    "aligned",
    "the inserted smooth join starts aligned",
  );
  assert.equal(
    path[3].handleMode,
    "aligned",
    "shortening the incoming handle relaxes the later pair",
  );
  assert.equal(path[4], original.shapes[0].path[3]);
  assert.equal(original.shapes[0].path[1].handleMode, "mirrored");
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    near(
      sample(path[1].to, path[2], t),
      sample(
        original.shapes[0].path[1].to,
        original.shapes[0].path[2],
        t * 0.25,
      ),
    );
    near(
      sample(path[2].to, path[3], t),
      sample(
        original.shapes[0].path[1].to,
        original.shapes[0].path[2],
        0.25 + t * 0.75,
      ),
    );
  }
  const endpoint = freeze(
    strokeIcon([
      move(0, 0),
      { ...cubic(2, 1, 4, 1, 6, 0), handleMode: "free" },
    ]),
  );
  assert.equal(
    splitPathSegment(endpoint, ref(1), 0.4).graphic.shapes[0].path[2]
      .handleMode,
    "free",
  );
});

test("subdivision updates a canonical closed seam mode without duplicating it on the return command", () => {
  const commands = circle(12, 12, 6);
  commands[0] = { ...commands[0], handleMode: "mirrored" };
  const original = freeze(strokeIcon(commands));
  const path = splitPathSegment(original, ref(4), 0.37).graphic.shapes[0].path;
  assert.equal(path[0].handleMode, "aligned");
  assert.equal(path[4].handleMode, "aligned");
  assert.equal(
    path[5].handleMode,
    undefined,
    "the duplicate seam endpoint is not the mode owner",
  );
  assert.equal(path[1], original.shapes[0].path[1]);
  assert.equal(
    pathEditorPoints({
      ...original,
      shapes: [{ ...original.shapes[0], path }],
    }).filter(({ kind }) => kind === "anchor").length,
    5,
  );

  const loop = strokeIcon([
    { ...move(0, 0), handleMode: "mirrored" },
    cubic(3, 4, -3, -4, 0, 0),
    close(),
  ]);
  assert.equal(
    splitPathSegment(loop, ref(1), 0.5).graphic.shapes[0].path[0].handleMode,
    "mirrored",
    "equally shortened handles retain the mirrored constraint",
  );
  assert.equal(
    splitPathSegment(loop, ref(1), 0.25).graphic.shapes[0].path[0].handleMode,
    "aligned",
  );
});
