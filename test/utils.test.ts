import assert from "node:assert/strict";
import test from "node:test";
import { formatPercent, formatSeconds, truncate } from "../src/utils/format.ts";

test("formatSeconds", () => {
  assert.equal(formatSeconds(0), "LIVE");
  assert.equal(formatSeconds(45), "0:45");
  assert.equal(formatSeconds(225), "3:45");
  assert.equal(formatSeconds(3723), "1:02:03");
});

test("truncate", () => {
  assert.equal(truncate("abcdef", 10), "abcdef");
  assert.equal(truncate("abcdefgh", 5), "abcd…");
});

test("formatPercent", () => {
  assert.equal(formatPercent(0.6), "60%");
  assert.equal(formatPercent(1.5), "150%");
});
