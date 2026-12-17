import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { createMcpHandler } from "../../src/snowgate/server.ts";
import { findRg, globToRegExp, listProjectFiles, partialNote } from "../../src/snowgate/tools/search.ts";
import { startTestApp, type TestApp } from "../helpers/testApp.ts";
import { makeDeps } from "../helpers/deps.ts";
import { connectMcp, textOf, type ToolResult } from "../helpers/mcpClient.ts";

test("globToRegExp handles *, **, ? and {a,b}", () => {
  const m = (glob: string, p: string) => globToRegExp(glob).test(p);
  assert.ok(m("**/*.ts", "src/a.ts"));
  assert.ok(m("**/*.ts", "a.ts"));
  assert.ok(!m("*.ts", "src/a.ts"));
  assert.ok(m("src/*.{ts,js}", "src/b.js"));
  assert.ok(m("src/?.ts", "src/a.ts"));
  assert.ok(!m("src/?.ts", "src/ab.ts"));
  assert.ok(m("src/**", "src/x/y.ts"));
  assert.ok(!m("**/*.ts", "src/a.tsx"));
});

function makeRepo(): string {
  const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sgw-search-")));
  fs.mkdirSync(path.join(folder, "src"));
  fs.mkdirSync(path.join(folder, "dist"));
  fs.mkdirSync(path.join(folder, "node_modules", "m"), { recursive: true });
  fs.writeFileSync(path.join(folder, "src", "b.ts"), "export const y = 2;\n");
  fs.writeFileSync(path.join(folder, "src", "a.ts"), "// before\nconst x = 1\n// after\nconst X = 9\n");
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(folder, "src", "a.ts"), later, later);
  fs.writeFileSync(path.join(folder, "dist", "c.ts"), "const x = 1\n");
  fs.writeFileSync(path.join(folder, "node_modules", "m", "i.ts"), "const x = 1\n");
  fs.writeFileSync(path.join(folder, ".gitignore"), "dist\nnode_modules\n");
  execFileSync("git", ["init", "-q"], { cwd: folder });
  return folder;
}

for (const engine of ["js", "rg"] as const) {
  const rg = engine === "rg" ? findRg() : undefined;
  describe(`search with ${engine}`, { skip: engine === "rg" && !rg ? "rg is not installed" : false }, () => {
    let folder: string;
    let app: TestApp;
    let client: Client;
    const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;

    before(async () => {
      folder = makeRepo();
      app = await startTestApp({
        mcpHandler: createMcpHandler({ deps: makeDeps(folder, rg ? { rg } : {}).deps }),
      });
      client = (await connectMcp(app)).client;
    });
    after(async () => {
      await client?.close();
      await app?.close();
    });

    test("glob returns project files newest first, without ignored ones", async () => {
      const text = textOf(await call("glob", { pattern: "**/*.ts" }));
      assert.deepEqual(text.split("\n"), ["src/a.ts", "src/b.ts"]);
    });

    test("grep finds a regex match as path:line: text", async () => {
      const text = textOf(await call("grep", { pattern: "x = \\d" }));
      assert.deepEqual(text.split("\n"), ["src/a.ts:2: const x = 1"]);
    });

    test("grep with context shows the neighbor lines", async () => {
      const text = textOf(await call("grep", { pattern: "x = \\d", context: 1 }));
      assert.match(text, /src\/a\.ts-1- \/\/ before/);
      assert.match(text, /src\/a\.ts:2: const x = 1/);
      assert.match(text, /src\/a\.ts-3- \/\/ after/);
    });

    test("grep with ignore_case and max_results says how many more", async () => {
      const text = textOf(await call("grep", { pattern: "const x", ignore_case: true, max_results: 1 }));
      assert.equal(text.split("\n")[0], "src/a.ts:2: const x = 1");
      assert.match(text, /1 more; narrow with path or glob/);
    });

    test("grep with glob limits the files", async () => {
      const text = textOf(await call("grep", { pattern: "const", glob: "src/b.*" }));
      assert.deepEqual(text.split("\n"), ["src/b.ts:1: export const y = 2;"]);
    });

    test("grep searches dotfiles but never follows a link out of the folder", async () => {
      fs.mkdirSync(path.join(folder, ".github"), { recursive: true });
      fs.writeFileSync(path.join(folder, ".github", "ci.yml"), "run: deploy step\n");
      const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sgw-out-")), "secret.txt");
      fs.writeFileSync(outside, "TOPSECRET\n");
      let linked = true;
      try {
        fs.symlinkSync(outside, path.join(folder, "leak.txt"));
      } catch {
        linked = false; // Windows without Developer Mode
      }
      assert.match(textOf(await call("grep", { pattern: "deploy step" })), /\.github\/ci\.yml:1: run: deploy step/);
      if (linked) assert.doesNotMatch(textOf(await call("grep", { pattern: "TOPSECRET" })), /leak\.txt/);
    });

    test("grep outside the folder is refused", async () => {
      const result = await call("grep", { pattern: "x", path: "../" });
      assert.equal(result.isError, true);
      assert.ok(textOf(result).includes(folder));
    });
  });
}

test("the walk outside git stops at its time limit and says so, inside git too", async () => {
  const plain = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sgw-walk-")));
  for (const d of ["a", "b"]) {
    fs.mkdirSync(path.join(plain, d));
    fs.writeFileSync(path.join(plain, d, "f.txt"), "x");
  }
  assert.deepEqual(await listProjectFiles(plain, plain), { kind: "complete", files: ["a/f.txt", "b/f.txt"] });
  // No time at all: the walk stops before it reads a folder.
  assert.deepEqual(await listProjectFiles(plain, plain, 0), { kind: "partial", files: [], stoppedBy: "time" });
  assert.match(partialNote({ kind: "partial", files: ["a"], stoppedBy: "time" }), /stopped after 1 file, because the folder is too large to list in time/);
  assert.equal(partialNote({ kind: "complete", files: [] }), "");

  execFileSync("git", ["init", "-q"], { cwd: plain });
  assert.deepEqual(await listProjectFiles(plain, plain), { kind: "complete", files: ["a/f.txt", "b/f.txt"] });
});

test("grep without ripgrep stops reading files at its time limit and says so", async () => {
  const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sgw-grepjs-")));
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(folder, `f${String(i).padStart(2, "0")}.txt`), "needle\n");
  // Each reading of the clock is one second later, so the 20-second limit runs out partway.
  let clock = 0;
  const app = await startTestApp({ mcpHandler: createMcpHandler({ deps: makeDeps(folder, { now: () => (clock += 1000) }).deps }) });
  const { client } = await connectMcp(app);
  try {
    const out = textOf((await client.callTool({ name: "grep", arguments: { pattern: "needle", max_results: 100 } })) as ToolResult);
    const found = out.match(/^f\d+\.txt:1: needle$/gm)?.length ?? 0;
    assert.ok(found > 0 && found < 40, `${found} files searched`);
    assert.match(out, new RegExp(`The search stopped after ${found} of 40 files, because the folder is too large to search in time`));
  } finally {
    await client.close();
    await app.close();
  }
});
