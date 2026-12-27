import assert from "node:assert/strict";
import { test } from "node:test";
import { lens } from "../src/lib/glass.ts";

const at = (map: Uint8ClampedArray, width: number, x: number, y: number) => [...map.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];

test("the middle of the glass is flat and its rim looks inwards from every side", () => {
  const [w, h] = [200, 100];
  const map = lens(w, h, 28);
  assert.deepEqual(at(map, w, 100, 50), [128, 128, 128, 255]);
  const [left, right, top, bottom] = [at(map, w, 0, 50), at(map, w, 199, 50), at(map, w, 100, 0), at(map, w, 100, 99)];
  assert.ok(left[0]! > 230 && right[0]! < 25 && left[1] === 128 && right[1] === 128);
  assert.ok(top[1]! > 230 && bottom[1]! < 25 && top[0] === 128 && bottom[0] === 128);
});

test("a small pill has no hole in its lens", () => {
  const map = lens(40, 24, 99);
  for (let i = 3; i < map.length; i += 4) assert.equal(map[i], 255);
});
