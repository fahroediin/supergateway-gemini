// @ts-check
// The rules for one function call in AI Studio, without the page or Chrome,
// so tests can load this file too. The content script loads it as a plain
// script, so it puts its functions on globalThis instead of exporting them.
//
// State machine for one call (one AI Studio turn, keyed by its turn-<uuid> id):
//   (new)            → running           seen_new       the box appeared after the person pressed Run in this tab
//   (new)            → waiting_click     seen_existing  any other box: a reloaded tab, an old prompt, Snowgate not
//                                                       reachable, or a tool that changes things while "Ask before changes" is on
//   waiting_click    → running           click_run      the person clicked "Run … with Snowgate"
//   waiting_click    → answered          deny           the person clicked Deny; the model learns the call did not run
//   running          → answered          got_answer     Snowgate answered; the extension pastes it and clicks Send
//   running          → waiting_approval  got_approval   the command needs the person's OK
//   running          → waiting_click     failed         Snowgate could not be reached; the person can try again
//   waiting_approval → running           allow          the person clicked Allow
//   waiting_approval → answered          deny           the person clicked Deny
// answered is terminal. Any other pair is refused.
(() => {
  /** @typedef {"waiting_click" | "running" | "waiting_approval" | "answered"} CallState */
  /** @typedef {"seen_new" | "seen_existing" | "click_run" | "got_answer" | "got_approval" | "failed" | "allow" | "deny"} CallEvent */

  /** @type {Record<string, CallState>} */
  const TRANSITIONS = {
    "new:seen_new": "running",
    "new:seen_existing": "waiting_click",
    "waiting_click:click_run": "running",
    "waiting_click:deny": "answered",
    "running:got_answer": "answered",
    "running:got_approval": "waiting_approval",
    "running:failed": "waiting_click",
    "waiting_approval:allow": "running",
    "waiting_approval:deny": "answered",
  };

  /**
   * @param {CallState | undefined} state undefined for a call not seen before
   * @param {CallEvent} event
   * @returns {CallState}
   */
  function next(state, event) {
    const to = TRANSITIONS[`${state ?? "new"}:${event}`];
    if (!to) throw new Error(`A call cannot go from ${state ?? "new"} on ${event}`);
    return to;
  }

  /**
   * The arguments AI Studio shows in the box, as JSON text.
   * @param {string} text
   * @returns {{ ok: true, args: Record<string, unknown> } | { ok: false, error: string }}
   */
  function parseArgs(text) {
    const trimmed = text.trim();
    if (trimmed === "") return { ok: true, args: {} };
    try {
      const value = JSON.parse(trimmed);
      if (value !== null && typeof value === "object" && !Array.isArray(value)) return { ok: true, args: value };
      return { ok: false, error: "The arguments must be a JSON object." };
    } catch {
      return { ok: false, error: "The arguments are not valid JSON." };
    }
  }

  /**
   * An open box: it still has its Send button and an empty response field.
   * An answered box keeps its field, filled, but loses Send.
   * @param {{ hasSend: boolean, value: string }} box
   */
  function isOpen(box) {
    return box.hasSend && box.value === "";
  }

  /** @param {string} command */
  function deniedResponse(command) {
    return { error: `The user did not allow this command, so it did not run: ${command}` };
  }

  /** @param {string} name */
  function deniedCall(name) {
    return { error: `The user did not allow this call to ${name}, so it did not run.` };
  }

  globalThis.SnowgateCalls = { next, parseArgs, isOpen, deniedResponse, deniedCall };
})();
