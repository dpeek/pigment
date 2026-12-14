import assert from "node:assert/strict";
import test from "node:test";
import {
  ResourceCache,
  RESOURCE_CACHE_ENTRY_OVERHEAD_BYTES,
} from "../src/core/resource-cache.ts";

const charge = (key, payload) =>
  RESOURCE_CACHE_ENTRY_OVERHEAD_BYTES + key.length * 2 + payload;
const keys = (cache) => [...cache.entries()].map(([key]) => key);

test("a thousand small resources stay resident without a count cliff or warm-frame churn", () => {
  const released = [];
  const cache = new ResourceCache(1024 * 1024, (resource, key) =>
    released.push([resource, key]),
  );
  const resources = Array.from({ length: 1000 }, (_, i) => ({
    key: `path:${i}`,
    value: { id: i },
    bytes: 64,
  }));
  cache.setProtected(resources.map(({ key }) => key));
  for (const { key, value, bytes } of resources)
    assert.equal(cache.retain(key, value, bytes), true);
  for (let frame = 0; frame < 12; frame++) {
    cache.setProtected(resources.map(({ key }) => key));
    for (let i = resources.length - 1; i >= 0; i--)
      assert.equal(cache.get(resources[i].key), resources[i].value);
  }
  assert.equal(cache.size, 1000);
  assert.equal(cache.payloadBytes, 64_000);
  assert.equal(
    cache.accountedBytes,
    resources.reduce((sum, { key, bytes }) => sum + charge(key, bytes), 0),
  );
  assert.ok(cache.accountedBytes <= cache.budgetBytes);
  assert.equal(cache.evictions, 0);
  assert.deepEqual(released, []);
});

test("payload, key strings and per-entry overhead all count against the same budget", () => {
  assert.ok(RESOURCE_CACHE_ENTRY_OVERHEAD_BYTES >= 256);
  const released = [];
  const key = "💠".repeat(100); // UTF-16 code units, not code points.
  const budget = charge(key, 100);
  const cache = new ResourceCache(budget, (value) => released.push(value));
  const resource = {};
  assert.equal(cache.retain(key, resource, 100), true);
  assert.equal(cache.payloadBytes, 100);
  assert.equal(cache.accountedBytes, budget);
  cache.setProtected([key, "tiny"]);
  assert.equal(cache.retain("tiny", {}, 0), false);
  assert.equal(cache.size, 1);
  assert.deepEqual(released, []);

  const empty = new ResourceCache(
    RESOURCE_CACHE_ENTRY_OVERHEAD_BYTES,
    () => {},
  );
  assert.equal(empty.retain("", null, 0), true);
  assert.equal(empty.accountedBytes, RESOURCE_CACHE_ENTRY_OVERHEAD_BYTES);
  empty.setProtected(["", "a"]);
  assert.equal(empty.retain("a", {}, 0), false);
});

test("pressure removes inactive entries in LRU order while peek and entries leave order intact", () => {
  const released = [];
  const cache = new ResourceCache(charge("a", 42) * 3, (value, key) =>
    released.push([value, key]),
  );
  const a = {},
    b = {},
    c = {},
    d = {},
    e = {};
  cache.retain("a", a, 42);
  cache.retain("b", b, 42);
  cache.retain("c", c, 42);
  assert.equal(cache.get("a"), a);
  assert.equal(cache.peek("b"), b);
  assert.deepEqual(keys(cache), ["b", "c", "a"]);
  assert.equal(cache.get("missing"), undefined);
  assert.deepEqual(keys(cache), ["b", "c", "a"]);
  assert.equal(cache.retain("d", d, 42), true);
  assert.deepEqual(released, [[b, "b"]]);
  cache.get("c");
  assert.equal(cache.retain("e", e, 42), true);
  assert.deepEqual(released, [
    [b, "b"],
    [a, "a"],
  ]);
  assert.deepEqual(keys(cache), ["d", "c", "e"]);
  assert.equal(cache.evictions, 2);
  assert.equal(cache.accountedBytes, cache.budgetBytes);
});

test("publishing the whole working set protects older and newly admitted resources", () => {
  const released = [];
  const cache = new ResourceCache(charge("a", 42) * 3, (_, key) =>
    released.push(key),
  );
  cache.retain("a", {}, 42);
  cache.retain("b", {}, 42);
  cache.retain("c", {}, 42);
  const workingSet = new Set(["a", "b", "c", "d"]);
  cache.setProtected(workingSet);
  workingSet.clear(); // The cache owns a snapshot of the published working set.
  assert.equal(cache.retain("d", {}, 42), false);
  assert.deepEqual(keys(cache), ["a", "b", "c"]);
  assert.deepEqual(released, []);

  cache.setProtected(["a", "d", "e"]);
  assert.equal(cache.retain("d", {}, 42), true);
  assert.equal(cache.retain("e", {}, 42), true);
  assert.deepEqual(keys(cache), ["a", "d", "e"]);
  assert.deepEqual(released, ["b", "c"]);
  assert.equal(cache.retain("f", {}, 42), false);
  assert.deepEqual(released, ["b", "c"]);
});

test("failed admission never evicts a partial prefix or takes ownership of the candidate", () => {
  const released = [];
  const cache = new ResourceCache(1000, (value, key) =>
    released.push([value, key]),
  );
  const a = {},
    b = {},
    c = {},
    candidate = {};
  cache.retain("a", a, 42);
  cache.retain("b", b, 42);
  cache.retain("c", c, 42);
  cache.setProtected(["b", "c", "new"]);
  const originalOrder = keys(cache),
    originalAccounted = cache.accountedBytes;
  // 300 inactive bytes could be evicted, but this candidate needs more space.
  assert.equal(cache.retain("new", candidate, 300), false);
  assert.deepEqual(keys(cache), originalOrder);
  assert.equal(cache.accountedBytes, originalAccounted);
  assert.equal(cache.payloadBytes, 126);
  assert.equal(cache.evictions, 0);
  assert.deepEqual(released, []);
  assert.equal(cache.retain("oversized", candidate, 1001), false);
  assert.deepEqual(keys(cache), originalOrder);
  cache.clear();
  assert.deepEqual(released, [
    [a, "a"],
    [b, "b"],
    [c, "c"],
  ]);
});

test("the entire eviction plan fits the candidate before any ownership changes", () => {
  const released = [];
  const cache = new ResourceCache(1200, (_, key) => released.push(key));
  for (const key of ["a", "b", "c", "d"]) cache.retain(key, {}, 42);
  cache.setProtected(["b", "new"]);
  assert.equal(cache.retain("new", {}, 438), true); // 700 accounted bytes.
  assert.deepEqual(released, ["a", "c", "d"]);
  assert.deepEqual(keys(cache), ["b", "new"]);
  assert.equal(cache.accountedBytes, 1000);
  assert.equal(cache.payloadBytes, 480);
  assert.equal(cache.evictions, 3);
});

test("idempotent retain does not double-own a resource or replace a live key", () => {
  const released = [];
  const cache = new ResourceCache(1000, (value, key) =>
    released.push([value, key]),
  );
  const a = {},
    b = {},
    replacement = {};
  cache.retain("a", a, 42);
  cache.retain("b", b, 42);
  assert.equal(cache.retain("a", a, 42), true);
  assert.deepEqual(keys(cache), ["b", "a"]);
  assert.equal(cache.accountedBytes, 600);
  assert.equal(cache.retain("a", replacement, 42), false);
  assert.equal(cache.peek("a"), a);
  assert.throws(() => cache.retain("a", a, 43), RangeError);
  assert.equal(cache.accountedBytes, 600);
  cache.clear();
  cache.clear();
  assert.deepEqual(released, [
    [b, "b"],
    [a, "a"],
  ]);
});

test("font-only invalidation preserves other resources and each removal releases exactly once", () => {
  const released = [];
  const cache = new ResourceCache(2000, (value, key) =>
    released.push([value.id, key]),
  );
  const icon = { id: 1, kind: "icon" },
    text = { id: 2, kind: "text" },
    glyph = { id: 3, kind: "text" };
  cache.retain("icon", icon, 100);
  cache.retain("text", text, 100);
  cache.retain("glyph", glyph, 100);
  cache.setProtected(["icon", "text", "glyph"]);
  cache.clear((resource) => resource.kind === "text");
  assert.deepEqual(released, [
    [2, "text"],
    [3, "glyph"],
  ]);
  assert.deepEqual(keys(cache), ["icon"]);
  assert.equal(cache.accountedBytes, charge("icon", 100));
  assert.equal(cache.delete("text"), false);
  assert.equal(cache.delete("icon"), true);
  assert.equal(cache.delete("icon"), false);
  cache.clear();
  assert.deepEqual(released, [
    [2, "text"],
    [3, "glyph"],
    [1, "icon"],
  ]);
  assert.equal(cache.size, 0);
  assert.equal(cache.payloadBytes, 0);
  assert.equal(cache.accountedBytes, 0);
  assert.equal(cache.evictions, 0);
});

test("clear predicate failure leaves ownership intact; release failures still release all victims once", () => {
  const released = [];
  const cache = new ResourceCache(600, (_, key) => {
    released.push(key);
    if (key !== "c") throw new Error(key);
  });
  cache.retain("a", {}, 42);
  cache.retain("b", {}, 42);
  assert.throws(
    () =>
      cache.clear((_, key) => {
        if (key === "b") throw new Error("predicate");
        return true;
      }),
    /predicate/,
  );
  assert.deepEqual(keys(cache), ["a", "b"]);
  assert.deepEqual(released, []);
  const candidate = {};
  assert.throws(() => cache.retain("c", candidate, 342), AggregateError);
  assert.deepEqual(released, ["a", "b"]);
  assert.equal(cache.peek("c"), candidate); // Callback failures occur after commit.
  assert.equal(cache.accountedBytes, 600);
  assert.equal(cache.evictions, 2);
  cache.clear();
  cache.clear();
  assert.deepEqual(released, ["a", "b", "c"]);
  assert.equal(cache.accountedBytes, 0);
});

test("byte counts are finite safe integers and zero budget disables retention", () => {
  for (const budget of [
    -1,
    0.5,
    NaN,
    Infinity,
    -Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(() => new ResourceCache(budget, () => {}), RangeError);
  }
  const released = [];
  const disabled = new ResourceCache(0, (value) => released.push(value));
  assert.equal(disabled.retain("", {}, 0), false);
  assert.equal(disabled.size, 0);
  assert.equal(disabled.accountedBytes, 0);
  const cache = new ResourceCache(Number.MAX_SAFE_INTEGER, (value) =>
    released.push(value),
  );
  for (const bytes of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => cache.retain("invalid", {}, bytes), RangeError);
  }
  assert.equal(
    cache.retain("too-large-once-accounted", {}, Number.MAX_SAFE_INTEGER),
    false,
  );
  assert.throws(() => cache.setProtected(["valid", 42]), TypeError);
  assert.throws(() => cache.retain(42, {}, 0), TypeError);
  assert.equal(cache.size, 0);
  assert.deepEqual(released, []);
});
