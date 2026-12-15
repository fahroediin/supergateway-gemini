// The key the browser extension sends to Snowgate's AI Studio endpoint. It is
// made once and kept, so the extension needs it pasted only one time.
import crypto from "node:crypto";
import fs from "node:fs";
import { writePrivateFile } from "../privateFile.ts";

const KEY_FORMAT = /^[A-Za-z0-9_-]{32,}$/;

export function loadOrCreateKey(filePath: string): string {
  if (fs.existsSync(filePath)) {
    const saved = fs.readFileSync(filePath, "utf8").trim();
    if (KEY_FORMAT.test(saved)) return saved;
    throw new Error(`${filePath} does not hold a Snowgate key. Delete it, and Snowgate makes a new key at the next start.`);
  }
  const key = crypto.randomBytes(24).toString("base64url");
  writePrivateFile(filePath, `${key}\n`);
  return key;
}
