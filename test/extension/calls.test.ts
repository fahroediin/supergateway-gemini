import { test } from "node:test";
import assert from "node:assert/strict";

type CallsApi = {
  next(state: string | undefined, event: string): string;
  parseArgs(text: string): { ok: true; args: Record<string, unknown> } | { ok: false; error: string };
  isOpen(box: { hasSend: boolean; value: string }): boolean;
  deniedResponse(command: string): { error: string };
  deniedCall(name: string): { error: string };
};

// calls.js is a plain browser script that sets globalThis.SnowgateCalls.
await import(new URL("../../extension/calls.js", import.meta.url).href);
const calls = (globalThis as unknown as { SnowgateCalls: CallsApi }).SnowgateCalls;

test("a call follows the state machine, and any other step is refused", () => {
  assert.equal(calls.next(undefined, "seen_new"), "running");
  assert.equal(calls.next(undefined, "seen_existing"), "waiting_click");
  assert.equal(calls.next("waiting_click", "click_run"), "running");
  assert.equal(calls.next("waiting_click", "deny"), "answered");
  assert.equal(calls.next("running", "got_answer"), "answered");
  assert.equal(calls.next("running", "got_approval"), "waiting_approval");
  assert.equal(calls.next("running", "failed"), "waiting_click");
  assert.equal(calls.next("waiting_approval", "allow"), "running");
  assert.equal(calls.next("waiting_approval", "deny"), "answered");

  // The ones that would run a command without the person.
  assert.throws(() => calls.next("waiting_click", "got_answer"), /cannot go from waiting_click/);
  assert.throws(() => calls.next("waiting_approval", "got_answer"), /cannot go from waiting_approval/);
  assert.throws(() => calls.next("answered", "seen_new"), /cannot go from answered/);
  assert.throws(() => calls.next(undefined, "allow"), /cannot go from new/);
});

test("arguments: a JSON object, empty means none, anything else is an error", () => {
  assert.deepEqual(calls.parseArgs('{ "depth": 1 }'), { ok: true, args: { depth: 1 } });
  assert.deepEqual(calls.parseArgs("  "), { ok: true, args: {} });
  assert.equal(calls.parseArgs("[1]").ok, false);
  assert.equal(calls.parseArgs("{ depth: 1 }").ok, false);
});

test("a box is open only with its Send button and an empty field", () => {
  assert.equal(calls.isOpen({ hasSend: true, value: "" }), true);
  // Answered: AI Studio keeps the filled field but removes Send.
  assert.equal(calls.isOpen({ hasSend: false, value: '{"output":"x"}' }), false);
  // Being filled right now.
  assert.equal(calls.isOpen({ hasSend: true, value: '{"output":"x"}' }), false);
});

test("a denied command or call tells the model it did not run", () => {
  assert.match(calls.deniedResponse("rm -rf build").error, /did not allow .* rm -rf build/);
  assert.match(calls.deniedCall("write_file").error, /did not allow this call to write_file, so it did not run/);
});
