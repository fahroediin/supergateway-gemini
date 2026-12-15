// Snowgate's tools for Google AI Studio, through the same MCP server that
// Gemini's /mcp uses, connected in memory. AI Studio wants Gemini function
// declarations and plain JSON answers, so this file translates both ways.
//
// Approval differs from the Gemini app: AI Studio's declarations are fixed
// once loaded, and the approval tool gets a new name after every call, so it
// is never declared. The extension asks the person instead, and calls
// approve() after a real click.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { SnowgateDeps } from "../snowgate/deps.ts";
import { buildServer } from "../snowgate/server.ts";
import { VERSION } from "../snowgate/version.ts";

const APPROVAL_TOOL = /^approve_command_/;
const NEEDS_APPROVAL = /^NEEDS APPROVAL: /;
// Tools whose result can ask for approval; their command is in args.command.
const ASKS_APPROVAL = new Set(["run_command", "start_process"]);

export type Declaration = { name: string; description: string; parameters: Record<string, unknown> };

// What the extension pastes into AI Studio's "Enter a function response" field.
export type FunctionResponse = { output: string } | { error: string };

export type CallOutcome =
  | { kind: "answer"; response: FunctionResponse }
  | { kind: "needs_approval"; command: string; reason: string };

type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string }> };

async function withClient<T>(deps: SnowgateDeps, use: (client: Client) => Promise<T>): Promise<T> {
  const server = buildServer(deps);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "snowgate-aistudio", version: VERSION });
  await server.connect(serverSide);
  await client.connect(clientSide);
  try {
    return await use(client);
  } finally {
    await client.close();
    await server.close();
  }
}

function toResponse(result: ToolResult): FunctionResponse {
  const text = result.content.map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type} content left out]`)).join("\n");
  return result.isError ? { error: text } : { output: text };
}

// changes names the tools that change the folder or run commands (marked
// destructive), so the extension can ask the person first. It travels beside
// the declarations, because AI Studio's editor accepts only declaration fields.
export async function listDeclarations(deps: SnowgateDeps): Promise<{ declarations: Declaration[]; changes: string[] }> {
  return withClient(deps, async (client) => {
    const tools = (await client.listTools()).tools.filter((tool) => !APPROVAL_TOOL.test(tool.name));
    const declarations = tools.map((tool) => {
      // AI Studio refuses $schema in a declaration.
      const { $schema: _schema, ...parameters } = tool.inputSchema as Record<string, unknown>;
      return { name: tool.name, description: tool.description ?? "", parameters };
    });
    const changes = tools.filter((tool) => tool.annotations?.destructiveHint === true).map((tool) => tool.name);
    return { declarations, changes };
  });
}

// AI Studio has no channel for an MCP server's instructions, so the extension
// puts them in the prompt's System instructions. The added part replaces what
// the Gemini app does through cards and MCP.
const AI_STUDIO_NOTES = [
  "## In Google AI Studio",
  "- Snowgate's tools are the functions declared in this prompt. Use them to read and change the folder; you have access to it.",
  // Seen live: Gemini called snowgate__run_readonly_command, which AI Studio refused as a malformed call.
  "- Call each function by its exact declared name, such as get_context or read_file. Do not add a prefix such as snowgate__.",
  "- A command that needs approval waits until the user clicks Allow or Deny in the page. You then get its result, or a message that it did not run.",
].join("\n");

export async function systemInstructions(deps: SnowgateDeps): Promise<string> {
  return withClient(deps, async (client) => {
    const instructions = client.getInstructions();
    if (!instructions) throw new Error("Snowgate's MCP server gave no instructions");
    return `${instructions}\n\n${AI_STUDIO_NOTES}`;
  });
}

export async function callTool(deps: SnowgateDeps, name: string, args: Record<string, unknown>): Promise<CallOutcome> {
  if (APPROVAL_TOOL.test(name)) {
    return { kind: "answer", response: { error: `${name} is not available in AI Studio. The person allows commands in AI Studio itself.` } };
  }
  return withClient(deps, async (client) => {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    const response = toResponse(result);
    const asked = "error" in response && ASKS_APPROVAL.has(name) && NEEDS_APPROVAL.test(response.error) && typeof args.command === "string";
    if (!asked) return { kind: "answer", response };
    const command = args.command as string;
    const reason = deps.approvals.reasonFor(command);
    if (reason === undefined) throw new Error(`Snowgate asked for approval of a command it does not hold: ${command}`);
    return { kind: "needs_approval", command, reason };
  });
}

// Runs a command the person allowed with a click in AI Studio.
export async function approve(deps: SnowgateDeps, command: string): Promise<FunctionResponse> {
  return withClient(deps, async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => APPROVAL_TOOL.test(t.name));
    if (!tool) throw new Error("Snowgate has no approval tool");
    return toResponse((await client.callTool({ name: tool.name, arguments: { command } })) as ToolResult);
  });
}
