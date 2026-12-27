/** The star chart's drawings: each one stays in its box and has a star, and a node without a drawing still gets one. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ART, drawingOf, trace } from "../src/lib/views/art.ts";

test("every drawing is made of lines inside its box", () => {
  for (const [name, { eye, d }] of Object.entries(ART)) {
    const lines = trace(d);
    assert.ok(lines.length > 0 && lines.every((line) => line.length > 1), `${name} has an empty line`);
    for (const [x, y] of [eye, ...lines.flat()]) assert.ok(x >= 0 && x <= 100 && y >= 0 && y <= 100, `${name} leaves its box at ${x} ${y}`);
  }
});

test("a node gets the drawing it asks for, or one that fits its type", () => {
  assert.equal(drawingOf("Project", "whale", 1), ART["whale"]);
  for (const type of ["Project", "Job", "Education", "Something new"]) {
    for (const seed of [0, 1, 2, 3, 4, 5]) assert.ok(Object.values(ART).includes(drawingOf(type, "no such drawing", seed)), type);
  }
});
