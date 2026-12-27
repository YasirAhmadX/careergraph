/** Which drawing of the graph a visitor gets. */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { firstView, remember } from "../src/lib/views/view.ts";

const store = (storage: Partial<Storage>) => Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
let kept: Map<string, string>;
beforeEach(() => {
  kept = new Map();
  store({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } });
});

test("a new visitor starts with the owner's choice and keeps it when that changes", () => {
  assert.equal(firstView("city"), "city");
  assert.equal(firstView("sky"), "city");
});

test("the visitor's own choice wins over the owner's", () => {
  firstView("city");
  remember("sky");
  assert.equal(firstView("city"), "sky");
});

test("a remembered view that no longer exists counts as none", () => {
  kept.set("graph-view", "town");
  assert.equal(firstView("sky"), "sky");
  assert.equal(firstView("city"), "sky", "the new one took its place");
});

test("a browser that blocks storage still gets a view", () => {
  const blocked = () => { throw new Error("blocked"); };
  store({ getItem: blocked, setItem: blocked });
  assert.equal(firstView("city"), "city");
  assert.doesNotThrow(() => remember("sky"));
});
