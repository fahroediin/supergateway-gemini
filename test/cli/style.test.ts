import { test } from "node:test";
import assert from "node:assert/strict";
import { important } from "../../src/cli/style.ts";

test("an important value gets an Indonesian pointer, and no colour when output is not a terminal", () => {
  // node --test pipes stdout, as a log file or CI would.
  assert.equal(important("https://x.example/mcp", "salin URL ini ke Gemini"), "https://x.example/mcp  ← salin URL ini ke Gemini");
});
