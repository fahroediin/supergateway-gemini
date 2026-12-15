import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { VERSION } from "../../src/snowgate/version.ts";

test("VERSION matches package.json, because a compiled binary cannot read package.json", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(VERSION, pkg.version);
});

test("the extension's version matches Snowgate's, so a person can tell which pair belongs together", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../../extension/manifest.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(manifest.version, VERSION);
});
