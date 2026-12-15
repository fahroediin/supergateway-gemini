// Types for the extension's JavaScript, checked by `npm run check`
// (extension/tsconfig.json). Chrome's API is declared only as far as the
// extension uses it, so the project needs no @types/chrome.

export type CallState = "waiting_click" | "running" | "waiting_approval" | "answered";
export type CallEvent = "seen_new" | "seen_existing" | "click_run" | "got_answer" | "got_approval" | "failed" | "allow" | "deny";
export type FunctionResponse = { output: string } | { error: string };
export type Outcome = { kind: "answer"; response: FunctionResponse } | { kind: "needs_approval"; command: string; reason: string };

type Reply = (value: unknown) => void;
type StorageArea = {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
};

declare global {
  var SnowgateCalls: {
    next(state: CallState | undefined, event: CallEvent): CallState;
    parseArgs(text: string): { ok: true; args: Record<string, unknown> } | { ok: false; error: string };
    isOpen(box: { hasSend: boolean; value: string }): boolean;
    deniedResponse(command: string): { error: string };
    deniedCall(name: string): { error: string };
  };
  function importScripts(...urls: string[]): void;
  const chrome: {
    runtime: {
      sendMessage(msg: unknown): Promise<any>;
      getURL(path: string): string;
      onMessage: { addListener(fn: (msg: any, sender: unknown, reply: Reply) => boolean | void): void };
    };
    storage: {
      local: StorageArea;
      session: StorageArea;
      onChanged: { addListener(fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void };
    };
    action: {
      setBadgeText(details: { text: string }): Promise<void>;
      setBadgeBackgroundColor(details: { color: string }): Promise<void>;
      setBadgeTextColor(details: { color: string }): Promise<void>;
    };
    tabs: {
      query(q: { active: boolean; currentWindow: boolean }): Promise<Array<{ id?: number; url?: string }>>;
      sendMessage(tabId: number, msg: unknown): Promise<any>;
    };
  };
}
