// @ts-check
// The only part of the extension that talks to Snowgate. A page cannot reach
// 127.0.0.1 (CORS and local-network rules); this service worker can, through
// the manifest's host permission.
//
// It runs each call at most once: results are kept per AI Studio turn id in
// chrome.storage.session, which outlives this worker when Chrome stops it.
// A turn asked again gets the kept result, and the tool does not run again.

importScripts("calls.js");

const SNOWGATE = "http://127.0.0.1:8001";

/** @typedef {import("./types").Outcome} Outcome */

/** @type {Map<string, Promise<Outcome>>} */
const inFlight = new Map();

async function key() {
  const { snowgateKey } = await chrome.storage.local.get("snowgateKey");
  return typeof snowgateKey === "string" ? snowgateKey : "";
}

/**
 * @param {string} path
 * @param {unknown} [body]
 */
async function snowgate(path, body) {
  let res;
  try {
    res = await fetch(`${SNOWGATE}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${await key()}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Snowgate is not running. Start it with: snowgate <folder> --aistudio");
  }
  if (res.status === 401) throw new Error("The key is wrong. Paste the key that Snowgate printed when it started.");
  if (!res.ok) throw new Error(`Snowgate answered ${res.status}. Its terminal shows why.`);
  return res.json();
}

/** @param {string} turnId */
async function kept(turnId) {
  const entry = `turn:${turnId}`;
  const found = await chrome.storage.session.get(entry);
  return /** @type {Outcome | undefined} */ (found[entry]);
}

/**
 * @param {string} turnId
 * @param {Outcome} outcome
 */
async function keep(turnId, outcome) {
  await chrome.storage.session.set({ [`turn:${turnId}`]: outcome });
}

/**
 * @param {string} turnId
 * @param {() => Promise<Outcome>} run
 */
async function once(turnId, run) {
  const saved = await kept(turnId);
  if (saved) return saved;
  const running = inFlight.get(turnId);
  if (running) return running;
  const promise = run().then(async (outcome) => {
    await keep(turnId, outcome);
    return outcome;
  });
  inFlight.set(turnId, promise);
  try {
    return await promise;
  } finally {
    inFlight.delete(turnId);
  }
}

/**
 * @param {any} msg
 * @returns {Promise<unknown>}
 */
async function handle(msg) {
  switch (msg?.type) {
    case "status": {
      const r = await snowgate("/aistudio/declarations");
      return { folder: r.folder, tools: r.declarations.length };
    }
    case "declarations":
      return (await snowgate("/aistudio/declarations")).declarations;
    case "call":
      return once(msg.turnId, () => snowgate("/aistudio/call", { name: msg.name, args: msg.args }));
    case "approve": {
      // Replaces the kept needs_approval with the command's result.
      const outcome = /** @type {Outcome} */ (await snowgate("/aistudio/approve", { command: msg.command }));
      await keep(msg.turnId, outcome);
      return outcome;
    }
    case "deny": {
      /** @type {Outcome} */
      const outcome = { kind: "answer", response: SnowgateCalls.deniedResponse(msg.command) };
      await keep(msg.turnId, outcome);
      return outcome;
    }
    default:
      throw new Error(`Unknown message ${String(msg?.type)}`);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  handle(msg).then(
    (value) => reply({ ok: true, value }),
    (err) => reply({ ok: false, error: err instanceof Error ? err.message : String(err) }),
  );
  return true; // answers asynchronously
});
