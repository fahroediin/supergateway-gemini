// Marks the few terminal values a person must copy or type somewhere else:
// the MCP URL, the approval code and the extension key. The pointer is in
// Indonesian, the language of most people who start Snowgate today.
// styleText adds colour only when stdout is a terminal and NO_COLOR is unset,
// so logs and tests get plain text.
import { styleText } from "node:util";

export function important(value: string, pointer: string): string {
  return `${styleText("bold", value)}  ${styleText("yellow", `← ${pointer}`)}`;
}
