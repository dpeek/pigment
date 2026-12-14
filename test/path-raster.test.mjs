import test from "node:test";
import assert from "node:assert/strict";
import { paintVectorGraphic } from "../src/path-raster.ts";

class RecordingPath {
  commands = [];
  moveTo(x, y) {
    this.commands.push(["move", x, y]);
  }
  lineTo(x, y) {
    this.commands.push(["line", x, y]);
  }
  bezierCurveTo(...points) {
    this.commands.push(["cubic", ...points]);
  }
  closePath() {
    this.commands.push(["close"]);
  }
}

const point = (matrix, x, y) => [
  matrix[0] * x + matrix[2] * y + matrix[4],
  matrix[1] * x + matrix[3] * y + matrix[5],
];
function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

class RecordingContext {
  matrix = [1, 0, 0, 1, 0, 0];
  fillStyle = "red";
  strokeStyle = "green";
  lineWidth = 7;
  lineCap = "square";
  lineJoin = "bevel";
  miterLimit = 4;
  currentPath = [];
  clipBounds = undefined;
  stack = [];
  paints = [];
  clips = [];
  throwOnPaint = false;
  snapshot() {
    return {
      matrix: [...this.matrix],
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      lineCap: this.lineCap,
      lineJoin: this.lineJoin,
      miterLimit: this.miterLimit,
      clipBounds: this.clipBounds,
    };
  }
  save() {
    this.stack.push(this.snapshot());
  }
  restore() {
    Object.assign(this, this.stack.pop());
  }
  setTransform(...values) {
    this.matrix = values;
  }
  transform(...values) {
    this.matrix = multiply(this.matrix, values);
  }
  translate(x, y) {
    this.transform(1, 0, 0, 1, x, y);
  }
  scale(x, y) {
    this.transform(x, 0, 0, y, 0, 0);
  }
  beginPath() {
    this.currentPath = [];
  }
  rect(x, y, width, height) {
    this.currentPath.push([
      point(this.matrix, x, y),
      point(this.matrix, x + width, y),
      point(this.matrix, x + width, y + height),
      point(this.matrix, x, y + height),
    ]);
  }
  clip() {
    this.clipBounds = structuredClone(this.currentPath);
    this.clips.push(this.clipBounds);
  }
  record(kind, path, rule) {
    if (this.throwOnPaint) throw new Error("paint failed");
    const commands = path.commands.map(([type, ...values]) => [
      type,
      ...Array.from({ length: values.length / 2 }, (_, index) =>
        point(this.matrix, values[index * 2], values[index * 2 + 1]),
      ).flat(),
    ]);
    this.paints.push({ kind, rule, commands, ...this.snapshot() });
  }
  fill(path, rule = "nonzero") {
    this.record("fill", path, rule);
  }
  stroke(path) {
    this.record("stroke", path);
  }
}

function fixture(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
  Object.defineProperty(globalThis, "Path2D", {
    value: RecordingPath,
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Path2D", previous);
    else delete globalThis.Path2D;
  });
  return new RecordingContext();
}

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

const white = (value) =>
  assert.ok(
    ["white", "#fff", "#ffffff", "rgb(255, 255, 255)"].includes(value),
    `expected white coverage, got ${value}`,
  );

test("path coverage maps nonzero viewBox origins into the viewport and clips overflowing geometry", (t) => {
  const context = fixture(t);
  const graphic = freeze({
    viewBox: { x: 10, y: 20, width: 40, height: 20 },
    shapes: [
      {
        path: [
          { type: "move", to: { x: 10, y: 20 } },
          { type: "line", to: { x: 50, y: 40 } },
          {
            type: "cubic",
            control1: { x: 60, y: 40 },
            control2: { x: 10, y: 10 },
            to: { x: 20, y: 30 },
          },
        ],
        stroke: { width: 2, cap: "round", join: "round" },
      },
    ],
  });
  paintVectorGraphic(context, graphic, { x: 4, y: 6, width: 80, height: 60 });
  assert.equal(context.paints.length, 1);
  assert.equal(context.paints[0].kind, "stroke");
  assert.deepEqual(context.paints[0].commands, [
    ["move", 4, 6],
    ["line", 84, 66],
    ["cubic", 104, 66, 4, -24, 24, 36],
  ]);
  assert.deepEqual(context.paints[0].clipBounds, [
    [
      [4, 6],
      [84, 6],
      [84, 66],
      [4, 66],
    ],
  ]);
  assert.equal(context.paints[0].lineWidth, 2);
  assert.equal(context.paints[0].lineCap, "round");
  assert.equal(context.paints[0].lineJoin, "round");
  assert.equal(context.paints[0].miterLimit, 10);
  white(context.paints[0].strokeStyle);
});

test("separate closed contours retain their fill rule and open strokes remain open", (t) => {
  const context = fixture(t);
  const contours = [
    { type: "move", to: { x: 1, y: 1 } },
    { type: "line", to: { x: 9, y: 1 } },
    { type: "line", to: { x: 9, y: 9 } },
    { type: "close" },
    { type: "move", to: { x: 3, y: 3 } },
    { type: "line", to: { x: 7, y: 3 } },
    { type: "line", to: { x: 7, y: 7 } },
    { type: "close" },
  ];
  paintVectorGraphic(
    context,
    {
      viewBox: { x: 0, y: 0, width: 10, height: 10 },
      shapes: [
        {
          path: contours,
          fill: "evenodd",
          stroke: { width: 1, cap: "butt", join: "miter", miterLimit: 6 },
        },
        {
          path: [
            { type: "move", to: { x: 2, y: 8 } },
            { type: "line", to: { x: 8, y: 2 } },
          ],
          stroke: { width: 3, cap: "square", join: "bevel" },
        },
      ],
    },
    { x: 0, y: 0, width: 10, height: 10 },
  );
  assert.deepEqual(
    context.paints.map(({ kind }) => kind),
    ["fill", "stroke", "stroke"],
  );
  assert.equal(context.paints[0].rule, "evenodd");
  assert.deepEqual(
    context.paints[0].commands.filter(([type]) => type === "close"),
    [["close"], ["close"]],
  );
  assert.deepEqual(context.paints[1].commands, context.paints[0].commands);
  assert.equal(context.paints[1].miterLimit, 6);
  assert.deepEqual(context.paints[2].commands, [
    ["move", 2, 8],
    ["line", 8, 2],
  ]);
  assert.equal(context.paints[2].lineWidth, 3);
  assert.equal(context.paints[2].lineCap, "square");
  assert.equal(context.paints[2].lineJoin, "bevel");
  assert.equal(context.paints[2].miterLimit, 10);
  white(context.paints[0].fillStyle);
});

test("path painting restores the caller’s transform, clipping, and styles even if rasterization throws", (t) => {
  const context = fixture(t);
  context.translate(20, 30);
  context.scale(2, 3);
  context.clipBounds = [
    [
      [0, 0],
      [5, 0],
      [5, 5],
      [0, 5],
    ],
  ];
  const before = context.snapshot();
  const graphic = freeze({
    viewBox: { x: 0, y: 0, width: 10, height: 10 },
    shapes: [
      {
        path: [
          { type: "move", to: { x: 1, y: 1 } },
          { type: "line", to: { x: 8, y: 8 } },
        ],
        stroke: { width: 2, cap: "round", join: "round" },
      },
    ],
  });
  const original = structuredClone(graphic);
  const viewport = freeze({ x: 0, y: 0, width: 10, height: 10 });
  paintVectorGraphic(context, graphic, viewport);
  assert.deepEqual(context.snapshot(), before);
  assert.deepEqual(graphic, original);
  assert.equal(context.stack.length, 0);
  context.throwOnPaint = true;
  assert.throws(
    () => paintVectorGraphic(context, graphic, viewport),
    /paint failed/,
  );
  assert.deepEqual(context.snapshot(), before);
  assert.equal(context.stack.length, 0);
});
