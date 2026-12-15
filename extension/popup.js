// @ts-check
// The toolbar popup: the key, Snowgate's status, and the two actions.

const statusLine = /** @type {HTMLElement} */ (document.getElementById("status"));
const message = /** @type {HTMLElement} */ (document.getElementById("message"));
const keyField = /** @type {HTMLInputElement} */ (document.getElementById("key"));
const saveButton = /** @type {HTMLButtonElement} */ (document.getElementById("save"));
const loadButton = /** @type {HTMLButtonElement} */ (document.getElementById("load"));
const toggleButton = /** @type {HTMLButtonElement} */ (document.getElementById("toggle"));

const NO_KEY = "Paste the key that Snowgate printed when you started it with snowgate <folder> --aistudio.";

/** @param {any} msg */
async function ask(msg) {
  const reply = await chrome.runtime.sendMessage(msg);
  if (!reply?.ok) throw new Error(reply?.error ?? "The extension did not answer.");
  return reply.value;
}

/** @param {unknown} err */
function show(err) {
  message.textContent = err instanceof Error ? err.message : String(err);
}

async function refreshStatus() {
  const { snowgateKey } = await chrome.storage.local.get("snowgateKey");
  if (typeof snowgateKey !== "string" || snowgateKey === "") {
    statusLine.textContent = NO_KEY;
    return false;
  }
  try {
    const { folder, tools } = await ask({ type: "status" });
    statusLine.textContent = `Snowgate shares ${folder} with ${tools} tools.`;
    return true;
  } catch (err) {
    statusLine.textContent = err instanceof Error ? err.message : String(err);
    return false;
  }
}

/** @param {boolean} on */
function showToggle(on) {
  toggleButton.textContent = on ? "Stop answering" : "Start answering";
  toggleButton.setAttribute("aria-pressed", String(on));
}

saveButton.addEventListener("click", async () => {
  message.textContent = "";
  await chrome.storage.local.set({ snowgateKey: keyField.value.trim() });
  keyField.value = "";
  await refreshStatus();
});

loadButton.addEventListener("click", async () => {
  message.textContent = "";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return show("Open a prompt in aistudio.google.com first.");
  try {
    const { tools, turnedOff } = await chrome.tabs.sendMessage(tab.id, { type: "load_tools" }).then((reply) => {
      if (!reply?.ok) throw new Error(reply?.error ?? "AI Studio did not answer.");
      return reply.value;
    });
    const off = turnedOff.length > 0 ? ` It turned off ${turnedOff.join(" and ")}, because AI Studio does not allow it with Function calling.` : "";
    message.textContent = `Snowgate loaded ${tools} tools and its instructions into this prompt.${off}`;
  } catch (err) {
    // No content script means the tab is not AI Studio, or it was open before the extension.
    show(err instanceof Error && err.message.includes("Receiving end does not exist") ? "Open a prompt in aistudio.google.com, or reload its tab, then try again." : err);
  }
});

toggleButton.addEventListener("click", async () => {
  const on = toggleButton.getAttribute("aria-pressed") !== "true";
  await chrome.storage.local.set({ snowgateOn: on });
  showToggle(on);
});

chrome.storage.local.get("snowgateOn").then(({ snowgateOn }) => showToggle(snowgateOn === true));
void refreshStatus();
