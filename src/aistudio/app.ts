// The local endpoint the Snowgate browser extension calls from Google AI
// Studio. It listens on 127.0.0.1 only, never behind a tunnel, and every
// request must carry the key that Snowgate printed at start.
//
// Three checks, each for a different attacker on this computer:
//   Host    a web page that uses DNS rebinding to reach 127.0.0.1
//   Origin  a web page in the browser (pages send their origin; the extension sends chrome-extension://)
//   key     any other program that can reach the port
import crypto from "node:crypto";
import express from "express";
import { z } from "zod";
import type { SnowgateDeps } from "../snowgate/deps.ts";
import { OnceByTurn } from "./onceByTurn.ts";
import { approve, callTool, listDeclarations, systemInstructions, type CallOutcome } from "./tools.ts";

const MAX_BODY = "20mb";
const BEARER = /^Bearer (\S+)$/;
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-z]+$/;

// turnId is AI Studio's id for the call's chat turn, such as turn-14DC916F-….
const TurnId = z.string().min(1).max(100);
const CallBody = z.object({ turnId: TurnId, name: z.string().min(1), args: z.record(z.string(), z.unknown()) });
const ApproveBody = z.object({ turnId: TurnId, command: z.string().min(1) });

function sameKey(given: string, key: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createAiStudioApp(opts: { deps: SnowgateDeps; key: string; port: number; log: (line: string) => void }): express.Express {
  const { deps, key } = opts;
  const calls = new OnceByTurn<CallOutcome>();
  const approvals = new OnceByTurn<CallOutcome>();
  const app = express();
  app.disable("x-powered-by");
  const host = `127.0.0.1:${opts.port}`;

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (req.headers.host !== host) {
      res.status(403).json({ error: "wrong_host" });
      return;
    }
    if (origin !== undefined && !EXTENSION_ORIGIN.test(origin)) {
      opts.log(`AI Studio endpoint: refused a request from ${origin}`);
      res.status(403).json({ error: "wrong_origin" });
      return;
    }
    const given = BEARER.exec(req.headers.authorization ?? "")?.[1];
    if (given === undefined || !sameKey(given, key)) {
      opts.log("AI Studio endpoint: refused a request with a wrong key");
      res.status(401).json({ error: "wrong_key" });
      return;
    }
    next();
  });

  app.get("/aistudio/declarations", async (_req, res, next) => {
    try {
      const [{ declarations, changes }, instructions] = await Promise.all([listDeclarations(deps), systemInstructions(deps)]);
      res.json({ folder: deps.folder, declarations, changes, instructions });
    } catch (err) {
      next(err);
    }
  });

  app.post("/aistudio/call", express.json({ limit: MAX_BODY }), async (req, res, next) => {
    const body = CallBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    try {
      const { turnId, name, args } = body.data;
      res.json(await calls.run(turnId, () => callTool(deps, name, args)));
    } catch (err) {
      next(err);
    }
  });

  app.post("/aistudio/approve", express.json(), async (req, res, next) => {
    const body = ApproveBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    try {
      const { turnId, command } = body.data;
      res.json(await approvals.run(turnId, async () => ({ kind: "answer", response: await approve(deps, command) })));
    } catch (err) {
      next(err);
    }
  });

  const onError: express.ErrorRequestHandler = (err: { status?: number; statusCode?: number; message?: string }, req, res, _next) => {
    const status = err.status ?? err.statusCode ?? 500;
    opts.log(`AI Studio endpoint: ${req.method} ${req.path} error ${status}: ${err.message ?? "unknown error"}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(status).json({ error: status >= 500 ? "server_error" : "invalid_request" });
  };
  app.use(onError);
  return app;
}
