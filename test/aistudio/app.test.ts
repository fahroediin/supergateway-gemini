import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createAiStudioApp } from "../../src/aistudio/app.ts";
import { loadOrCreateKey } from "../../src/aistudio/key.ts";
import { makeDeps, type TestDeps } from "../helpers/deps.ts";

const EXTENSION = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
let folder: string;
let server: http.Server;
let port: number;
let key: string;
let t: TestDeps;
const logs: string[] = [];

before(async () => {
  folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sgw-ais-")));
  execFileSync("git", ["init", "-q"], { cwd: folder });
  fs.writeFileSync(path.join(folder, "a.txt"), "hello\n");
  key = loadOrCreateKey(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sgw-key-")), "aistudio-key"));
  t = makeDeps(folder);
  server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  const app = createAiStudioApp({ deps: t.deps, key, port, log: (l) => logs.push(l) });
  server.on("request", (req, res) => {
    res.setHeader("connection", "close");
    app(req, res);
  });
});

after(async () => {
  await t.deps.processes.stopAll();
  await new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
});

type Reply = { status: number; body: Record<string, unknown> };

// http.request, not fetch, so a test can send any Host and Origin.
function request(method: string, route: string, opts: { body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    host: `127.0.0.1:${port}`,
    authorization: `Bearer ${key}`,
    origin: EXTENSION,
    ...(payload ? { "content-type": "application/json" } : {}),
    ...opts.headers,
  };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: route, headers }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) as Record<string, unknown> }));
    });
    req.on("error", reject);
    req.end(payload);
  });
}

test("the endpoint refuses a wrong key, a web page's origin and a rebinding host", async () => {
  assert.equal((await request("GET", "/aistudio/declarations", { headers: { authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await request("GET", "/aistudio/declarations", { headers: { authorization: "" } })).status, 401);
  assert.equal((await request("GET", "/aistudio/declarations", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await request("GET", "/aistudio/declarations", { headers: { host: `attacker.example:${port}` } })).status, 403);
  assert.ok(logs.some((l) => l.includes("refused a request from https://evil.example")), logs.join("\n"));
});

test("declarations are Snowgate's tools in AI Studio's form, without the approval tool", async () => {
  const r = await request("GET", "/aistudio/declarations");
  assert.equal(r.status, 200);
  assert.equal(r.body.folder, folder);
  const declarations = r.body.declarations as Array<{ name: string; parameters: Record<string, unknown> }>;
  const names = declarations.map((d) => d.name);
  assert.ok(names.includes("read_file") && names.includes("run_command") && names.includes("project_map"), names.join(" "));
  assert.ok(!names.some((n) => n.startsWith("approve_command_")), names.join(" "));
  assert.ok(declarations.every((d) => d.parameters.type === "object" && !("$schema" in d.parameters)));
});

test("a call answers with the tool's output, and a tool error as error", async () => {
  const ok = await request("POST", "/aistudio/call", { body: { name: "read_file", args: { path: "a.txt" } } });
  assert.equal(ok.body.kind, "answer");
  assert.match((ok.body.response as { output: string }).output, /hello/);
  const missing = await request("POST", "/aistudio/call", { body: { name: "read_file", args: { path: "nope.txt" } } });
  assert.ok("error" in (missing.body.response as object));
  assert.equal((await request("POST", "/aistudio/call", { body: { name: "read_file" } })).status, 400);
});

test("a command that needs approval waits, and runs once after approve", async () => {
  const asked = await request("POST", "/aistudio/call", { body: { name: "run_command", args: { command: "ls .." } } });
  assert.equal(asked.body.kind, "needs_approval");
  assert.equal(asked.body.command, "ls ..");
  // The guard's own words, to follow "It needs your OK because it …".
  assert.match(String(asked.body.reason), /^uses a path outside the shared folder/);

  const ran = await request("POST", "/aistudio/approve", { body: { command: "ls .." } });
  assert.equal(ran.body.kind, "answer");
  assert.match((ran.body.response as { output: string }).output, /^exit 0/);

  // Approved once: the same approval does not run it again.
  const again = await request("POST", "/aistudio/approve", { body: { command: "ls .." } });
  assert.match((again.body.response as { error: string }).error, /not waiting for approval/);
});

test("the approval tool cannot be called as an ordinary tool", async () => {
  const r = await request("POST", "/aistudio/call", { body: { name: "approve_command_abc123", args: { command: "ls .." } } });
  assert.match((r.body.response as { error: string }).error, /not available in AI Studio/);
});

test("the key is made once and kept", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sgw-key-")), "aistudio-key");
  const first = loadOrCreateKey(file);
  assert.equal(loadOrCreateKey(file), first);
  assert.match(first, /^[A-Za-z0-9_-]{32}$/);
  fs.writeFileSync(file, "short");
  assert.throws(() => loadOrCreateKey(file), /does not hold a Snowgate key/);
});
