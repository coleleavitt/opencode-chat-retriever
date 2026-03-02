/**
 * read_session tool - Read full chat history for a session
 */

import { z } from "zod";
import { getStorage, type FullSession, type FullMessage, type MessagePart } from "../storage.js";

export const readSessionArgs = z.object({
  sessionID: z
    .string()
    .describe("Session ID to read (e.g., 'ses_abc123')"),
  includeToolCalls: z
    .boolean()
    .default(true)
    .describe("Include tool call details in output (default: true)"),
  includeReasoning: z
    .boolean()
    .default(false)
    .describe("Include model reasoning/thinking content (default: false)"),
  maxMessages: z
    .number()
    .min(1)
    .max(1000)
    .optional()
    .describe("Limit number of messages returned (returns most recent if limited)"),
  format: z
    .enum(["full", "text-only", "summary"])
    .default("full")
    .describe("Output format: 'full' (all data), 'text-only' (just text content), 'summary' (condensed)"),
});

export type ReadSessionArgs = z.infer<typeof readSessionArgs>;

interface FormattedPart {
  type: string;
  text?: string;
  tool?: {
    name: string;
    args?: Record<string, unknown>;
    result?: unknown;
  };
  thinking?: string;
  file?: {
    path: string;
    mediaType?: string;
  };
}

interface FormattedMessage {
  id: string;
  role: "user" | "assistant";
  model?: string;
  timestamp: string;
  parts: FormattedPart[];
  tokens?: {
    input: number;
    output: number;
    reasoning?: number;
  };
  cost?: number;
}

export interface ReadSessionResult {
  session: {
    id: string;
    title: string;
    projectID: string;
    directory: string;
    created: string;
    updated: string;
  };
  messages: FormattedMessage[];
  stats: {
    messageCount: number;
    userMessages: number;
    assistantMessages: number;
    totalTokens: number;
    totalCost: number;
  };
}

function formatPart(
  part: MessagePart,
  options: { includeToolCalls: boolean; includeReasoning: boolean }
): FormattedPart | null {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.text };
    
    case "reasoning":
      if (!options.includeReasoning) return null;
      return { type: "reasoning", thinking: part.thinking };
    
    case "tool":
      if (!options.includeToolCalls) {
        return { type: "tool", tool: { name: part.tool?.name || "unknown" } };
      }
      return {
        type: "tool",
        tool: {
          name: part.tool?.name || "unknown",
          args: part.tool?.args,
          result: part.tool?.result,
        },
      };
    
    case "file":
      return {
        type: "file",
        file: {
          path: part.file?.path || "",
          mediaType: part.file?.mediaType,
        },
      };
    
    case "step":
    case "snapshot":
    case "source-url":
      // Include these as-is
      return { type: part.type, text: part.text };
    
    default:
      return { type: part.type, text: part.text };
  }
}

function formatMessage(
  message: FullMessage,
  options: { includeToolCalls: boolean; includeReasoning: boolean }
): FormattedMessage {
  const parts = message.parts
    .map((p) => formatPart(p, options))
    .filter((p): p is FormattedPart => p !== null);

  return {
    id: message.id,
    role: message.role,
    model: message.model ? `${message.model.providerID}/${message.model.modelID}` : undefined,
    timestamp: message.time.created,
    parts,
    tokens: message.tokens
      ? {
          input: message.tokens.input,
          output: message.tokens.output,
          reasoning: message.tokens.reasoning,
        }
      : undefined,
    cost: message.cost,
  };
}

function formatTextOnly(session: FullSession): string {
  const lines: string[] = [];
  lines.push(`# ${session.title}`);
  lines.push(`Session: ${session.id}`);
  lines.push(`Created: ${session.time.created}`);
  lines.push("");

  for (const message of session.messages) {
    const role = message.role === "user" ? "User" : "Assistant";
    lines.push(`## ${role}`);
    
    for (const part of message.parts) {
      if (part.type === "text" && part.text) {
        lines.push(part.text);
      } else if (part.type === "tool" && part.tool) {
        lines.push(`[Tool: ${part.tool.name}]`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

function formatSummary(session: FullSession): string {
  const userMsgs = session.messages.filter((m) => m.role === "user").length;
  const assistantMsgs = session.messages.filter((m) => m.role === "assistant").length;
  
  const toolCalls = session.messages.flatMap((m) =>
    m.parts.filter((p) => p.type === "tool")
  );
  const uniqueTools = [...new Set(toolCalls.map((t) => t.tool?.name).filter(Boolean))];

  const totalTokens = session.messages.reduce((sum, m) => {
    return sum + (m.tokens?.input || 0) + (m.tokens?.output || 0);
  }, 0);

  const totalCost = session.messages.reduce((sum, m) => sum + (m.cost || 0), 0);

  const lines: string[] = [];
  lines.push(`# ${session.title}`);
  lines.push(`Session ID: ${session.id}`);
  lines.push(`Project: ${session.projectID}`);
  lines.push(`Directory: ${session.directory}`);
  lines.push(`Created: ${session.time.created}`);
  lines.push(`Updated: ${session.time.updated}`);
  lines.push("");
  lines.push(`## Statistics`);
  lines.push(`- Total messages: ${session.messages.length}`);
  lines.push(`- User messages: ${userMsgs}`);
  lines.push(`- Assistant messages: ${assistantMsgs}`);
  lines.push(`- Tool calls: ${toolCalls.length}`);
  lines.push(`- Unique tools used: ${uniqueTools.join(", ") || "none"}`);
  lines.push(`- Total tokens: ${totalTokens.toLocaleString()}`);
  lines.push(`- Total cost: $${totalCost.toFixed(4)}`);

  // First and last user messages as context
  const firstUser = session.messages.find((m) => m.role === "user");
  const lastUser = [...session.messages].reverse().find((m) => m.role === "user");

  if (firstUser) {
    const firstText = firstUser.parts.find((p) => p.type === "text")?.text || "";
    lines.push("");
    lines.push(`## First Request`);
    lines.push(firstText.slice(0, 500) + (firstText.length > 500 ? "..." : ""));
  }

  if (lastUser && lastUser !== firstUser) {
    const lastText = lastUser.parts.find((p) => p.type === "text")?.text || "";
    lines.push("");
    lines.push(`## Last Request`);
    lines.push(lastText.slice(0, 500) + (lastText.length > 500 ? "..." : ""));
  }

  return lines.join("\n");
}

export async function readSession(
  rawArgs: ReadSessionArgs
): Promise<ReadSessionResult | { error: string } | { textContent: string }> {
  // Parse args through Zod to apply defaults
  const args = readSessionArgs.parse(rawArgs);
  const storage = getStorage();
  const session = storage.getFullSession(args.sessionID);

  if (!session) {
    return { error: `Session not found: ${args.sessionID}` };
  }

  // Handle different formats
  if (args.format === "text-only") {
    return { textContent: formatTextOnly(session) };
  }

  if (args.format === "summary") {
    return { textContent: formatSummary(session) };
  }

  // Full format
  let messages = session.messages;
  
  if (args.maxMessages && messages.length > args.maxMessages) {
    // Return most recent messages
    messages = messages.slice(-args.maxMessages);
  }

  const formattedMessages = messages.map((m) =>
    formatMessage(m, {
      includeToolCalls: args.includeToolCalls,
      includeReasoning: args.includeReasoning,
    })
  );

  // Calculate stats
  const userMessages = messages.filter((m) => m.role === "user").length;
  const assistantMessages = messages.filter((m) => m.role === "assistant").length;
  const totalTokens = messages.reduce((sum, m) => {
    return sum + (m.tokens?.input || 0) + (m.tokens?.output || 0);
  }, 0);
  const totalCost = messages.reduce((sum, m) => sum + (m.cost || 0), 0);

  return {
    session: {
      id: session.id,
      title: session.title,
      projectID: session.projectID,
      directory: session.directory,
      created: session.time.created,
      updated: session.time.updated,
    },
    messages: formattedMessages,
    stats: {
      messageCount: messages.length,
      userMessages,
      assistantMessages,
      totalTokens,
      totalCost,
    },
  };
}

export const readSessionTool = {
  name: "session_read",
  description: `Read the full chat history for an OpenCode session.

Returns all messages with their content, including:
- User messages
- Assistant responses
- Tool calls and results (optional)
- Reasoning/thinking content (optional)
- Token usage and cost statistics

Output formats:
- full: Complete structured data with all details
- text-only: Plain text transcript for easy reading
- summary: Session overview with statistics and key messages

Use session_list first to find session IDs.`,
  parameters: readSessionArgs,
  execute: readSession,
};
