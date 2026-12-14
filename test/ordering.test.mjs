import test from "node:test";
import assert from "node:assert/strict";
import {
  ORDERING_ACTIONS,
  canOrderNodes,
  getOrderingAvailability,
  moveNodes,
  orderNodes,
} from "../src/editor/ordering.ts";

const nodes = [..."abcdef"].map((id, index) => ({
  type: "rect",
  id,
  x: index * 10,
  y: 20,
  width: 30,
  height: 40,
}));
const ids = (nodes) => nodes.map((node) => node.id).join("");

test("single layers move one sibling or to an extreme in painter order", () => {
  for (const [action, expected] of [
    ["bring-forward", "abdcef"],
    ["send-backward", "acbdef"],
    ["bring-to-front", "abdefc"],
    ["send-to-back", "cabdef"],
  ]) {
    assert.equal(ids(orderNodes(nodes, ["c"], action)), expected);
    assert.equal(canOrderNodes(nodes, ["c"], action), true);
  }
});

test("drag moves use original list boundaries in both directions and at both ends", () => {
  for (const [selection, boundary, expected] of [
    [["b"], 5, "acdebf"],
    [["e"], 1, "aebcdf"],
    [["c"], 0, "cabdef"],
    [["c"], 6, "abdefc"],
    [["d", "b"], 0, "bdacef"],
    [["d", "b"], 6, "acefbd"],
    [["d", "b"], 2, "abdcef"],
    [["d", "b"], 5, "acebdf"],
  ])
    assert.equal(ids(moveNodes(nodes, selection, boundary)), expected);
});

test("dragging into a selected run, empty selections and invalid boundaries are no-ops", () => {
  for (const boundary of [1, 2, 3, 4]) {
    assert.deepEqual(moveNodes(nodes, ["b", "c", "d"], boundary), nodes);
  }
  for (let boundary = 0; boundary <= nodes.length; boundary++) {
    for (const selection of [[], ["missing"], nodes.map(({ id }) => id)]) {
      assert.deepEqual(moveNodes(nodes, selection, boundary), nodes);
    }
  }
  for (const boundary of [-1, 7, 2.5, NaN, Infinity, -Infinity]) {
    assert.deepEqual(moveNodes(nodes, ["b"], boundary), nodes);
  }
  assert.deepEqual(moveNodes([], ["a"], 0), []);
  assert.equal(ids(moveNodes(nodes, ["missing", "d", "b", "b"], 6)), "acefbd");
});

test("every drag boundary preserves selected and unselected relative order and node identity", () => {
  for (let mask = 0; mask < 1 << nodes.length; mask++) {
    const selected = nodes.filter((_, index) => mask & (1 << index));
    const unselected = nodes.filter((node) => !selected.includes(node));
    for (let boundary = 0; boundary <= nodes.length; boundary++) {
      const ordered = moveNodes(
        nodes,
        selected.map(({ id }) => id).reverse(),
        boundary,
      );
      assert.deepEqual(
        ordered.filter((node) => selected.includes(node)),
        selected,
      );
      assert.deepEqual(
        ordered.filter((node) => unselected.includes(node)),
        unselected,
      );
      assert.equal(ordered.length, nodes.length);
      for (const node of ordered)
        assert.equal(
          node,
          nodes.find(({ id }) => id === node.id),
        );
      if (selected.length) {
        const first = ordered.indexOf(selected[0]);
        assert.deepEqual(
          ordered.slice(first, first + selected.length),
          selected,
          "dragged layers form one block",
        );
      }
    }
  }
});

test("contiguous selected layers move together across one sibling", () => {
  assert.equal(
    ids(orderNodes(nodes, ["b", "c", "d"], "bring-forward")),
    "aebcdf",
  );
  assert.equal(
    ids(orderNodes(nodes, ["b", "c", "d"], "send-backward")),
    "bcdaef",
  );
  assert.equal(
    ids(orderNodes(nodes, ["b", "c", "d"], "bring-to-front")),
    "aefbcd",
  );
  assert.equal(
    ids(orderNodes(nodes, ["b", "c", "d"], "send-to-back")),
    "bcdaef",
  );
});

test("disjoint selections retain their order regardless of selection click order", () => {
  for (const [action, expected] of [
    ["bring-forward", "acbedf"],
    ["send-backward", "badcef"],
    ["bring-to-front", "acefbd"],
    ["send-to-back", "bdacef"],
  ]) {
    assert.equal(
      ids(orderNodes(nodes, ["d", "b", "b", "missing"], action)),
      expected,
    );
  }
  assert.equal(
    ids(orderNodes(nodes, ["b", "e", "f"], "bring-forward")),
    "acbdef",
    "frontmost run stays in place",
  );
  assert.equal(
    ids(orderNodes(nodes, ["a", "b", "e"], "send-backward")),
    "abcedf",
    "backmost run stays in place",
  );
});

test("empty, missing, full and already bounded selections disable unchanged commands", () => {
  for (const action of ORDERING_ACTIONS) {
    for (const selection of [[], ["missing"], nodes.map((node) => node.id)]) {
      assert.deepEqual(orderNodes(nodes, selection, action), nodes);
      assert.equal(canOrderNodes(nodes, selection, action), false);
    }
    assert.deepEqual(orderNodes([], ["a"], action), []);
    assert.equal(canOrderNodes([], ["a"], action), false);
    assert.equal(canOrderNodes([nodes[0]], ["a"], action), false);
  }
  for (const action of ["bring-forward", "bring-to-front"]) {
    assert.equal(canOrderNodes(nodes, ["e", "f"], action), false);
    assert.equal(canOrderNodes(nodes, ["b", "f"], action), true);
  }
  for (const action of ["send-backward", "send-to-back"]) {
    assert.equal(canOrderNodes(nodes, ["a", "b"], action), false);
    assert.equal(canOrderNodes(nodes, ["a", "e"], action), true);
  }
});

test("all selections preserve selected and unselected relative order, with availability matching the result", () => {
  for (let mask = 0; mask < 1 << nodes.length; mask++) {
    const selected = nodes.filter((_, index) => mask & (1 << index));
    const unselected = nodes.filter((node) => !selected.includes(node));
    const selection = selected.map((node) => node.id);
    const availability = getOrderingAvailability(nodes, selection);
    for (const action of ORDERING_ACTIONS) {
      const ordered = orderNodes(nodes, selection, action);
      assert.deepEqual(
        ordered.filter((node) => selected.includes(node)),
        selected,
      );
      assert.deepEqual(
        ordered.filter((node) => unselected.includes(node)),
        unselected,
      );
      assert.equal(ordered.length, nodes.length);
      assert.equal(
        canOrderNodes(nodes, selection, action),
        ids(ordered) !== ids(nodes),
      );
      assert.equal(availability[action], ids(ordered) !== ids(nodes));
      if (action === "bring-to-front" || action === "send-to-back") {
        assert.equal(
          canOrderNodes(ordered, selection, action),
          false,
          "extreme commands are idempotent",
        );
      }
    }
  }
});

test("ordering preserves node references and never mutates geometry, appearance or the selection", () => {
  function freeze(value) {
    if (value && typeof value === "object") {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  const original = freeze([
    {
      ...nodes[0],
      transform: { a: 0, b: 1, c: -1, d: 0, tx: 10, ty: 20 },
      fill: { type: "solid", color: { r: 1, g: 0, b: 0, a: 0.5 } },
    },
    {
      type: "text",
      id: "text",
      x: 12,
      y: 34,
      width: 56,
      height: 78,
      text: "Layer",
      fontSize: 16,
      fill: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
    },
    {
      type: "icon",
      id: "icon",
      iconId: "check",
      x: 4,
      y: 8,
      width: 24,
      height: 24,
      fill: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
    },
  ]);
  const selection = freeze(["text"]);
  const before = structuredClone(original);
  for (const action of ORDERING_ACTIONS) {
    const ordered = orderNodes(original, selection, action);
    for (const node of ordered)
      assert.equal(
        node,
        original.find((candidate) => candidate.id === node.id),
      );
    canOrderNodes(original, selection, action);
  }
  for (let boundary = 0; boundary <= original.length; boundary++) {
    for (const node of moveNodes(original, selection, boundary)) {
      assert.equal(
        node,
        original.find((candidate) => node.id === candidate.id),
      );
    }
  }
  assert.deepEqual(original, before);
  assert.deepEqual(selection, ["text"]);
});
