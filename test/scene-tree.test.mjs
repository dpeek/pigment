import test from "node:test";
import assert from "node:assert/strict";
import {
  IDENTITY,
  compose,
  rotation,
  scaling,
  translation,
} from "../src/core/geometry.ts";
import {
  getRectCorners,
  hitTestNode,
  resizeNode,
  resizeNodeEdge,
  resizeNodeGeometry,
  rotateNode,
  translateNode,
} from "../src/editor/geometry.ts";
import {
  canFrameSelection,
  canMoveSceneNodes,
  canUnframeSelection,
  findNode,
  frameSelection,
  mapNodes,
  moveSceneNodes,
  removeNodes,
  replaceWorldNodes,
  resolveScene,
  selectionRoots,
  setChildren,
  siblingSelection,
  unframeSelection,
} from "../src/editor/scene-tree.ts";

const background = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } };
const rect = (id, x = 10, y = 20) => ({
  type: "rect",
  id,
  x,
  y,
  width: 30,
  height: 40,
});
const frame = (id, children, transform = translation(100, 80)) => ({
  type: "frame",
  id,
  x: 0,
  y: 0,
  width: 150,
  height: 120,
  transform,
  children,
});
const scene = (...children) => ({ background, children });
const ids = (nodes) => nodes.map((node) => node.id);
const worlds = (scene) =>
  new Map(resolveScene(scene).map(({ node, world }) => [node.id, world]));

function close(actual, expected) {
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(
      Math.abs(actual[key] - value) < 1e-9,
      `${key}: ${actual[key]} should equal ${value}`,
    );
  }
}

function sameGeometry(actual, expected) {
  const a = getRectCorners(actual),
    b = getRectCorners(expected);
  for (const corner of Object.keys(a)) close(a[corner], b[corner]);
}

test("scene resolution composes nested transforms in painter preorder without translating frame bounds", () => {
  const leaf = {
    ...rect("leaf"),
    transform: { a: -2, b: 1, c: 0.5, d: 3, tx: 5, ty: -7 },
  };
  const inner = {
    ...frame("inner", [leaf], rotation(Math.PI / 3)),
    x: -20,
    y: 30,
  };
  const outer = frame("outer", [inner, rect("sibling")]);
  const input = scene(rect("back"), outer, rect("front"));
  const resolved = resolveScene(input);
  assert.deepEqual(ids(resolved.map(({ node }) => node)), [
    "back",
    "outer",
    "inner",
    "leaf",
    "sibling",
    "front",
  ]);
  assert.deepEqual(
    resolved.map(({ depth }) => depth),
    [0, 0, 1, 2, 1, 0],
  );
  assert.deepEqual(
    resolved.map(({ parentId }) => parentId),
    [null, null, "outer", "inner", "outer", null],
  );
  assert.equal(resolved[3].node, leaf);
  assert.equal(findNode(input, "leaf"), leaf);
  assert.equal(findNode(input, "absent"), undefined);
  const parent = compose(outer.transform, inner.transform);
  close(resolved[3].parentTransform, parent);
  close(resolved[3].world.transform, compose(parent, leaf.transform));
  assert.equal(
    resolved[0].world,
    input.children[0],
    "root nodes retain their original flat representation",
  );
  assert.equal(
    leaf.transform.tx,
    5,
    "resolution leaves the original document untouched",
  );
});

test("recursive maps and removals preserve unchanged branches and delete complete subtrees", () => {
  const untouched = rect("untouched");
  const nested = frame("nested", [rect("a"), rect("b")]);
  const input = scene(frame("outer", [nested]), untouched);
  assert.equal(
    mapNodes(input.children, (node) => node),
    input.children,
  );
  const mapped = mapNodes(input.children, (node) =>
    node.id === "a" ? { ...node, width: 70 } : node,
  );
  assert.equal(mapped[1], untouched);
  assert.equal(mapped[0].children[0].children[0].width, 70);
  assert.equal(findNode(input, "a").width, 30);
  assert.equal(removeNodes(input, ["absent"]), input);
  const removedLeaf = removeNodes(input, ["a"]);
  assert.equal(findNode(removedLeaf, "a"), undefined);
  assert.deepEqual(ids(findNode(removedLeaf, "nested").children), ["b"]);
  const removedFrame = removeNodes(input, ["nested", "a"]);
  assert.deepEqual(findNode(removedFrame, "outer").children, []);
  assert.equal(findNode(removedFrame, "b"), undefined);
  assert.equal(removedFrame.children[1], untouched);
  assert.equal(setChildren(input, "missing", []), input);
  assert.equal(setChildren(input, "outer", input.children[0].children), input);
  assert.equal(setChildren(input, null, input.children), input);
  assert.deepEqual(
    ids(
      setChildren(input, "nested", [rect("new")]).children[0].children[0]
        .children,
    ),
    ["new"],
  );
});

test("selection roots suppress descendants and structural selections require a common parent", () => {
  const input = scene(
    frame("outer", [rect("a"), frame("inner", [rect("b")]), rect("c")]),
    rect("root"),
  );
  assert.deepEqual(
    ids(
      selectionRoots(input, ["b", "outer", "a", "root", "missing", "root"]).map(
        ({ node }) => node,
      ),
    ),
    ["outer", "root"],
  );
  const selection = siblingSelection(input, ["c", "a", "a", "missing"]);
  assert.equal(selection.parentId, "outer");
  assert.equal(selection.nodes, findNode(input, "outer").children);
  assert.deepEqual(ids(selection.selected.map(({ node }) => node)), ["a", "c"]);
  assert.equal(siblingSelection(input, []), undefined);
  assert.equal(siblingSelection(input, ["missing"]), undefined);
  assert.equal(siblingSelection(input, ["a", "b"]), undefined);
  assert.equal(siblingSelection(input, ["a", "root"]), undefined);
});

test("framing disjoint siblings retains world geometry and occupies their frontmost selected slot", () => {
  const a = {
    ...rect("a"),
    transform: compose(translation(70, 20), rotation(Math.PI / 5)),
  };
  const b = frame("b", [rect("child")], {
    a: -1,
    b: 0.3,
    c: 0.5,
    d: 2,
    tx: 230,
    ty: 60,
  });
  const input = scene(rect("back"), a, rect("between"), b, rect("front"));
  const before = structuredClone(input);
  const result = frameSelection(input, ["b", "a"], "new-frame");
  assert.ok(result);
  assert.equal(canFrameSelection(input, ["b", "a"]), true);
  assert.deepEqual(ids(result.scene.children), [
    "back",
    "between",
    "new-frame",
    "front",
  ]);
  assert.deepEqual(ids(result.frame.children), ["a", "b"]);
  assert.equal(result.frame.x, 0);
  assert.equal(result.frame.y, 0);
  assert.ok(result.frame.width > 0 && result.frame.height > 0);
  const next = worlds(result.scene);
  for (const [id, original] of worlds(input))
    sameGeometry(next.get(id), original);
  assert.deepEqual(input, before);
  assert.equal(result.scene.children[0], input.children[0]);
  assert.equal(result.scene.children[1], input.children[2]);
});

test("framing within a transformed ancestor preserves nested geometry and normalized selection", () => {
  const input = scene(
    frame(
      "ancestor",
      [
        rect("a", -30, 20),
        frame("selected-frame", [rect("child")], rotation(Math.PI / 4)),
        rect("c", 150, 80),
      ],
      { a: -2, b: 0.3, c: 0.4, d: 1.5, tx: 500, ty: 200 },
    ),
  );
  const result = frameSelection(
    input,
    ["selected-frame", "child", "a"],
    "new-frame",
  );
  assert.ok(result);
  assert.deepEqual(ids(result.scene.children), ["ancestor"]);
  assert.deepEqual(ids(findNode(result.scene, "ancestor").children), [
    "new-frame",
    "c",
  ]);
  assert.deepEqual(ids(result.frame.children), ["a", "selected-frame"]);
  for (const [id, original] of worlds(input))
    sameGeometry(worlds(result.scene).get(id), original);
  assert.ok(
    frameSelection(input, ["c"], "single-frame"),
    "one selected layer can be framed",
  );
});

test("invalid frame selections leave the document untouched", () => {
  const input = scene(frame("frame", [rect("child")]), rect("root"));
  for (const [selection, id] of [
    [[], "new"],
    [["missing"], "new"],
    [["root", "child"], "new"],
    [["root"], "frame"],
    [["root"], ""],
  ]) {
    assert.equal(frameSelection(input, selection, id), undefined);
  }
  for (const invalid of [
    { ...rect("bad"), width: 0 },
    { ...rect("bad"), x: Infinity },
    { ...rect("bad"), transform: scaling(0, 1) },
  ])
    assert.equal(
      frameSelection(scene(invalid, rect("valid")), ["bad", "valid"], "new"),
      undefined,
    );
  const singular = scene(frame("singular", [rect("child")], scaling(0, 1)));
  assert.equal(frameSelection(singular, ["child"], "new"), undefined);
  assert.equal(canFrameSelection(singular, ["child"]), false);
  assert.equal(canFrameSelection(input, ["root", "child"]), false);
});

test("world edits convert nested nodes to parent space and moving a frame carries children once", () => {
  const input = scene(
    frame(
      "outer",
      [frame("inner", [rect("leaf")], rotation(Math.PI / 5))],
      scaling(-2, 3),
    ),
  );
  const before = worlds(input);
  const movedLeaf = translateNode(before.get("leaf"), { x: 42, y: -13 });
  const changed = replaceWorldNodes(input, [movedLeaf]);
  sameGeometry(worlds(changed).get("leaf"), movedLeaf);
  sameGeometry(worlds(changed).get("inner"), before.get("inner"));
  assert.equal(findNode(input, "leaf").transform, undefined);
  const movedFrame = translateNode(before.get("inner"), { x: 30, y: 50 });
  const carried = replaceWorldNodes(input, [movedFrame]);
  sameGeometry(
    worlds(carried).get("leaf"),
    translateNode(before.get("leaf"), { x: 30, y: 50 }),
  );
  assert.equal(findNode(carried, "leaf"), findNode(input, "leaf"));
  const both = replaceWorldNodes(input, [movedFrame, movedLeaf]);
  sameGeometry(worlds(both).get("inner"), movedFrame);
  sameGeometry(worlds(both).get("leaf"), movedLeaf);
  assert.equal(replaceWorldNodes(input, [rect("missing")]), input);
  const flat = scene(rect("flat"));
  const flatEdit = replaceWorldNodes(flat, [
    { ...flat.children[0], width: 60 },
  ]);
  assert.equal(
    flatEdit.children[0].transform,
    undefined,
    "flat edits retain an omitted identity transform",
  );
  const singular = scene(frame("singular", [rect("child")], scaling(0, 1)));
  assert.equal(
    replaceWorldNodes(singular, [translateNode(rect("child"), { x: 1, y: 1 })]),
    singular,
  );
});

test("frame rotation and resizing preserve child offsets from its top-left", () => {
  const input = scene(
    frame(
      "outer",
      [frame("inner", [rect("leaf")], rotation(Math.PI / 5))],
      translation(200, 100),
    ),
  );
  const before = worlds(input);
  const outer = before.get("outer");
  for (const resized of [
    resizeNodeGeometry(outer, 240, 180),
    resizeNode(outer, "nw", { x: 170, y: 60 }),
    resizeNodeEdge(outer, "w", { x: 150, y: 160 }),
    resizeNodeEdge(outer, "n", { x: 275, y: 40 }),
  ]) {
    assert.notEqual(resized, outer);
    assert.equal(resized.children, outer.children);
    const changed = replaceWorldNodes(input, [resized]);
    const delta = {
      x: resized.transform.tx - outer.transform.tx,
      y: resized.transform.ty - outer.transform.ty,
    };
    sameGeometry(
      worlds(changed).get("inner"),
      translateNode(before.get("inner"), delta),
    );
    sameGeometry(
      worlds(changed).get("leaf"),
      translateNode(before.get("leaf"), delta),
    );
  }
  assert.equal(hitTestNode(outer, { x: 230, y: 130 }), true);
  assert.equal(hitTestNode(outer, { x: 199, y: 130 }), false);
  const rotated = rotateNode(outer, { x: 350, y: 160 }, { x: 275, y: 235 });
  const changed = replaceWorldNodes(input, [rotated]);
  assert.equal(findNode(changed, "inner"), findNode(input, "inner"));
  assert.notDeepEqual(
    getRectCorners(worlds(changed).get("leaf")),
    getRectCorners(before.get("leaf")),
  );
});

test("reparenting roots and subtrees preserves full affine geometry through transformed ancestors", () => {
  const painted = {
    ...rect("painted"),
    fill: { type: "solid", color: { r: 1, g: 0.2, b: 0, a: 0.6 } },
    transform: { a: -2, b: 0.6, c: 0.4, d: 1.5, tx: 75, ty: -40 },
  };
  const subtree = frame(
    "subtree",
    [rect("leaf")],
    compose(translation(20, 30), rotation(Math.PI / 5)),
  );
  const destination = frame("destination", [rect("existing")], {
    a: 1,
    b: 0.3,
    c: 0.6,
    d: -2,
    tx: 30,
    ty: 50,
  });
  const input = scene(
    painted,
    subtree,
    frame(
      "outer",
      [destination],
      compose(translation(300, 150), rotation(-Math.PI / 3)),
    ),
    rect("unrelated"),
  );
  const before = structuredClone(input);
  assert.equal(
    canMoveSceneNodes(input, ["subtree", "painted"], "destination", 1),
    true,
  );
  const output = moveSceneNodes(
    input,
    ["subtree", "painted"],
    "destination",
    1,
  );
  assert.deepEqual(ids(output.children), ["outer", "unrelated"]);
  assert.deepEqual(ids(findNode(output, "destination").children), [
    "existing",
    "painted",
    "subtree",
  ]);
  for (const [id, original] of worlds(input))
    sameGeometry(worlds(output).get(id), original);
  assert.equal(findNode(output, "leaf"), findNode(input, "leaf"));
  assert.equal(findNode(output, "painted").fill, painted.fill);
  assert.equal(findNode(output, "subtree").children, subtree.children);
  assert.equal(findNode(output, "unrelated"), findNode(input, "unrelated"));
  assert.deepEqual(
    input,
    before,
    "planning and moving never mutate the input tree",
  );
});

test("moving children out to root retains empty source frames and preserves canvas geometry", () => {
  const input = scene(
    rect("back"),
    frame("source", [frame("inner", [rect("child")], rotation(Math.PI / 4))], {
      a: 2,
      b: 0.1,
      c: 0.5,
      d: -1,
      tx: 240,
      ty: 120,
    }),
    rect("front"),
  );
  const output = moveSceneNodes(input, ["child"], null, 2);
  assert.deepEqual(ids(output.children), ["back", "source", "child", "front"]);
  assert.deepEqual(findNode(output, "inner").children, []);
  for (const [id, original] of worlds(input))
    sameGeometry(worlds(output).get(id), original);
  const restored = moveSceneNodes(output, ["child"], "inner", 0);
  sameGeometry(worlds(restored).get("child"), worlds(input).get("child"));
  assert.deepEqual(ids(restored.children), ids(input.children));
});

test("mixed-parent moves use global painter order and adjust the original destination boundary", () => {
  const input = scene(
    frame("source", [rect("a"), rect("stay")], rotation(Math.PI / 5)),
    frame("destination", [rect("b0"), rect("b1"), rect("b2"), rect("b3")]),
    rect("outside"),
  );
  const output = moveSceneNodes(
    input,
    ["outside", "b1", "a", "b1"],
    "destination",
    2,
  );
  assert.deepEqual(ids(findNode(output, "source").children), ["stay"]);
  assert.deepEqual(ids(findNode(output, "destination").children), [
    "b0",
    "a",
    "b1",
    "outside",
    "b2",
    "b3",
  ]);
  assert.equal(
    findNode(output, "b1"),
    findNode(input, "b1"),
    "a same-parent source keeps its exact local representation",
  );
  assert.equal(findNode(output, "stay"), findNode(input, "stay"));
  for (const [id, original] of worlds(input))
    sameGeometry(worlds(output).get(id), original);
});

test("same-parent reorder keeps node identities and valid no-op drops retain scene identity", () => {
  const input = scene(
    frame("parent", [rect("a"), rect("b"), rect("c"), rect("d")]),
    rect("outside"),
  );
  for (const boundary of [1, 2, 3]) {
    assert.equal(
      canMoveSceneNodes(input, ["b", "c"], "parent", boundary),
      true,
    );
    assert.equal(moveSceneNodes(input, ["b", "c"], "parent", boundary), input);
  }
  const output = moveSceneNodes(input, ["c", "b"], "parent", 0);
  assert.deepEqual(ids(findNode(output, "parent").children), [
    "b",
    "c",
    "a",
    "d",
  ]);
  for (const id of ["a", "b", "c", "d", "outside"])
    assert.equal(findNode(output, id), findNode(input, id));
  assert.equal(moveSceneNodes(input, ["parent", "outside"], null, 1), input);
});

test("selected descendants travel once with their ancestor and cannot become its destination", () => {
  const input = scene(
    frame("moving", [frame("inner", [rect("leaf")])]),
    frame("destination", []),
  );
  const output = moveSceneNodes(
    input,
    ["leaf", "moving", "inner"],
    "destination",
    0,
  );
  assert.deepEqual(ids(output.children), ["destination"]);
  assert.deepEqual(ids(findNode(output, "destination").children), ["moving"]);
  assert.equal(resolveScene(output).length, resolveScene(input).length);
  assert.equal(findNode(output, "inner"), findNode(input, "inner"));
  for (const parentId of ["moving", "inner"]) {
    assert.equal(canMoveSceneNodes(input, ["moving"], parentId, 0), false);
    assert.equal(moveSceneNodes(input, ["moving"], parentId, 0), input);
  }
});

test("children may move into an ancestor while other branches remain untouched", () => {
  const untouched = frame("untouched", [rect("unchanged")]);
  const input = scene(
    frame("outer", [
      rect("first"),
      frame("inner", [rect("leaf")], rotation(0.7)),
      rect("last"),
    ]),
    untouched,
  );
  const output = moveSceneNodes(input, ["leaf"], "outer", 1);
  assert.deepEqual(ids(findNode(output, "outer").children), [
    "first",
    "leaf",
    "inner",
    "last",
  ]);
  assert.equal(output.children[1], untouched);
  assert.deepEqual(findNode(output, "inner").children, []);
  sameGeometry(worlds(output).get("leaf"), worlds(input).get("leaf"));
});

test("invalid parent, index, stale source IDs, and cycles reject an entire move", () => {
  const input = scene(
    rect("root"),
    frame("parent", [rect("child"), frame("inner", [])]),
  );
  for (const [selection, parentId, index] of [
    [[], null, 0],
    [["missing"], null, 0],
    [["root", "missing"], "parent", 0],
    [["root"], "missing", 0],
    [["root"], "child", 0],
    [["parent", "root"], "inner", 0],
    ...[-1, 3, 0.5, NaN, Infinity].map((index) => [["root"], "parent", index]),
  ]) {
    assert.equal(canMoveSceneNodes(input, selection, parentId, index), false);
    assert.equal(moveSceneNodes(input, selection, parentId, index), input);
  }
});

test("singular destination rejects reparenting but still permits local sibling ordering", () => {
  const input = scene(
    rect("root"),
    frame("singular", [rect("a"), rect("b")], scaling(0, 1)),
  );
  assert.equal(canMoveSceneNodes(input, ["root"], "singular", 0), false);
  assert.equal(moveSceneNodes(input, ["root"], "singular", 0), input);
  assert.equal(canMoveSceneNodes(input, ["a"], "singular", 2), true);
  const ordered = moveSceneNodes(input, ["a"], "singular", 2);
  assert.deepEqual(ids(findNode(ordered, "singular").children), ["b", "a"]);
  assert.equal(findNode(ordered, "a"), findNode(input, "a"));
  const extracted = moveSceneNodes(input, ["a"], null, 0);
  sameGeometry(worlds(extracted).get("a"), worlds(input).get("a"));
});

test("nonfinite transforms and overflowing inverse conversion reject moves atomically", () => {
  const invalid = {
    ...rect("invalid"),
    transform: { ...IDENTITY, tx: Infinity },
  };
  for (const input of [
    scene(rect("good"), invalid, frame("destination", [])),
    scene(
      rect("good"),
      frame("invalid", [{ ...invalid, id: "invalid-child" }]),
      frame("destination", []),
    ),
  ]) {
    assert.equal(
      canMoveSceneNodes(input, ["good", "invalid"], "destination", 0),
      false,
    );
    assert.equal(
      moveSceneNodes(input, ["good", "invalid"], "destination", 0),
      input,
    );
  }
  const nonfiniteParent = scene(
    rect("root"),
    frame("destination", [], { ...IDENTITY, a: NaN }),
  );
  assert.equal(
    moveSceneNodes(nonfiniteParent, ["root"], "destination", 0),
    nonfiniteParent,
  );
  const overflowing = scene(
    { ...rect("root"), transform: scaling(1e200) },
    frame("destination", [], scaling(1e-200)),
  );
  assert.equal(
    canMoveSceneNodes(overflowing, ["root"], "destination", 0),
    false,
  );
  assert.equal(
    moveSceneNodes(overflowing, ["root"], "destination", 0),
    overflowing,
  );
});

test("unframing replaces exact painter slots and preserves transformed nested canvas geometry", () => {
  const painted = {
    ...rect("painted"),
    fill: { type: "solid", color: { r: 0.5, g: 0.2, b: 0.8, a: 0.4 } },
    transform: { a: -1.5, b: 0.3, c: 0.4, d: 2, tx: 30, ty: -20 },
  };
  const inner = frame("inner", [rect("deep")], rotation(Math.PI / 5));
  const target = {
    ...frame("target", [painted, inner], {
      a: 2,
      b: 0.4,
      c: -0.6,
      d: 1,
      tx: 50,
      ty: 70,
    }),
    x: -20,
    y: 35,
  };
  const ancestor = frame(
    "ancestor",
    [rect("back"), target, rect("front")],
    compose(translation(300, 200), rotation(-Math.PI / 3)),
  );
  const untouched = frame("untouched", [rect("other")]);
  const input = scene(ancestor, untouched);
  const before = structuredClone(input);
  assert.equal(canUnframeSelection(input, ["target"]), true);
  const result = unframeSelection(input, ["target"]);
  assert.deepEqual(ids(findNode(result.scene, "ancestor").children), [
    "back",
    "painted",
    "inner",
    "front",
  ]);
  assert.deepEqual(result.selectedIds, ["painted", "inner"]);
  assert.equal(findNode(result.scene, "target"), undefined);
  for (const [id, original] of worlds(input)) {
    if (id !== "target") sameGeometry(worlds(result.scene).get(id), original);
  }
  assert.equal(findNode(result.scene, "painted").fill, painted.fill);
  assert.equal(findNode(result.scene, "inner").children, inner.children);
  assert.equal(findNode(result.scene, "deep"), findNode(input, "deep"));
  assert.equal(findNode(result.scene, "untouched"), untouched);
  assert.deepEqual(input, before);
});

test("unframing multiple frames across parents retains selected nonframes in painter order", () => {
  const input = scene(
    rect("back"),
    frame("first", [rect("a"), rect("b")]),
    rect("between"),
    frame("ancestor", [
      frame("second", [rect("c")]),
      rect("selected-leaf"),
      rect("stay"),
    ]),
    rect("front"),
  );
  const result = unframeSelection(input, [
    "selected-leaf",
    "second",
    "between",
    "first",
    "first",
  ]);
  assert.deepEqual(ids(result.scene.children), [
    "back",
    "a",
    "b",
    "between",
    "ancestor",
    "front",
  ]);
  assert.deepEqual(ids(findNode(result.scene, "ancestor").children), [
    "c",
    "selected-leaf",
    "stay",
  ]);
  assert.deepEqual(result.selectedIds, [
    "a",
    "b",
    "between",
    "c",
    "selected-leaf",
  ]);
  for (const id of ["back", "between", "selected-leaf", "stay", "front"]) {
    assert.equal(findNode(result.scene, id), findNode(input, id));
  }
  for (const [id, original] of worlds(input)) {
    if (!["first", "second"].includes(id))
      sameGeometry(worlds(result.scene).get(id), original);
  }
});

test("a selected outer frame is dissolved once while selected descendant frames survive", () => {
  const inner = frame("inner", [rect("leaf")]);
  const input = scene(
    frame("outer", [inner, rect("sibling")]),
    rect("outside"),
  );
  const result = unframeSelection(input, ["inner", "leaf", "outer", "sibling"]);
  assert.deepEqual(ids(result.scene.children), ["inner", "sibling", "outside"]);
  assert.deepEqual(result.selectedIds, ["inner", "sibling"]);
  assert.equal(findNode(result.scene, "inner").children, inner.children);
  assert.equal(findNode(result.scene, "leaf"), inner.children[0]);
  for (const [id, original] of worlds(input)) {
    if (id !== "outer") sameGeometry(worlds(result.scene).get(id), original);
  }
});

test("empty frames disappear and identity frame promotion retains exact child representations", () => {
  const child = rect("child");
  const explicit = { ...rect("explicit"), transform: translation(30, 40) };
  const input = scene(
    rect("back"),
    frame("empty", []),
    { ...frame("identity", [child, explicit]), transform: undefined },
    rect("selected"),
  );
  const result = unframeSelection(input, ["selected", "empty", "identity"]);
  assert.deepEqual(ids(result.scene.children), [
    "back",
    "child",
    "explicit",
    "selected",
  ]);
  assert.deepEqual(result.selectedIds, ["child", "explicit", "selected"]);
  assert.equal(findNode(result.scene, "child"), child);
  assert.equal(findNode(result.scene, "child").transform, undefined);
  assert.equal(findNode(result.scene, "explicit"), explicit);
  const empty = unframeSelection(scene(frame("empty", [])), ["empty"]);
  assert.deepEqual(empty.scene.children, []);
  assert.deepEqual(empty.selectedIds, []);
});

test("unframing finite singular transforms needs no inverse and preserves collapsed geometry", () => {
  const input = scene(
    frame(
      "ancestor",
      [frame("target", [rect("child")], scaling(0, -2))],
      scaling(0, 3),
    ),
  );
  assert.equal(canUnframeSelection(input, ["target"]), true);
  const result = unframeSelection(input, ["target"]);
  assert.deepEqual(ids(findNode(result.scene, "ancestor").children), ["child"]);
  sameGeometry(worlds(result.scene).get("child"), worlds(input).get("child"));
});

test("unframing without selected frames is unavailable and leaves the scene unchanged", () => {
  const input = scene(rect("root"), frame("unselected", [rect("child")]));
  const before = structuredClone(input);
  for (const selected of [[], ["root"], ["child", "root"], ["missing"]]) {
    assert.equal(canUnframeSelection(input, selected), false);
    assert.equal(unframeSelection(input, selected), undefined);
  }
  assert.deepEqual(input, before);
});

test("unframing rejects nonfinite promoted transforms and descendant worlds atomically", () => {
  const badCases = [
    frame("bad", [
      { ...rect("child"), transform: { ...IDENTITY, tx: Infinity } },
    ]),
    frame("bad", [
      frame("nested", [
        { ...rect("child"), transform: { ...IDENTITY, a: NaN } },
      ]),
    ]),
    frame(
      "bad",
      [{ ...rect("child"), transform: scaling(1e200) }],
      scaling(1e200),
    ),
    frame(
      "ancestor",
      [
        frame(
          "bad",
          [{ ...rect("child"), transform: scaling(1e100) }],
          scaling(1e100),
        ),
      ],
      scaling(1e200),
    ),
  ];
  for (const bad of badCases) {
    const input = scene(frame("good", [rect("good-child")]), bad);
    const before = structuredClone(input);
    assert.equal(canUnframeSelection(input, ["good", "bad"]), false);
    assert.equal(unframeSelection(input, ["good", "bad"]), undefined);
    assert.deepEqual(
      input,
      before,
      "failure must not dissolve the valid sibling frame",
    );
  }
});
