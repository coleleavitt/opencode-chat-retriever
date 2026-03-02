/**
 * session_info tool - Get detailed metadata about a specific session
 */

import { z } from "zod";
import { getStorage } from "../storage.js";

export const sessionInfoArgs = z.object({
  sessionID: z
    .string()
    .describe("Session ID to get info for (e.g., 'ses_abc123')"),
});

export type SessionInfoArgs = z.infer<typeof sessionInfoArgs>;

export interface SessionInfoResult {
  id: string;
  title: string;
  slug: string;
  projectID: string;
  directory: string;
  parentID?: string;
  version: string;
  time: {
    created: string;
    updated: string;
    archived?: string;
  };
  summary?: {
    additions: number;
    deletions: number;
    files: number;
    diffs: string[];
  };
  stats: {
    messageCount: number;
    userMessages: number;
    assistantMessages: number;
    toolCalls: number;
    uniqueTools: string[];
    totalTokens: number;
    totalCost: number;
    models: string[];
  };
}

export async function sessionInfo(
  rawArgs: SessionInfoArgs
): Promise<SessionInfoResult | { error: string }> {
  // Parse args through Zod to apply defaults
  const args = sessionInfoArgs.parse(rawArgs);
  const storage = getStorage();
  const session = storage.getFullSession(args.sessionID);

  if (!session) {
    return { error: `Session not found: ${args.sessionID}` };
  }

  // Calculate stats from messages
  const userMessages = session.messages.filter((m) => m.role === "user").length;
  const assistantMessages = session.messages.filter((m) => m.role === "assistant").length;

  const toolParts = session.messages.flatMap((m) =>
    m.parts.filter((p) => p.type === "tool")
  );
  const uniqueTools = [...new Set(toolParts.map((p) => p.tool?.name).filter(Boolean) as string[])];

  const totalTokens = session.messages.reduce((sum, m) => {
    return sum + (m.tokens?.input || 0) + (m.tokens?.output || 0);
  }, 0);

  const totalCost = session.messages.reduce((sum, m) => sum + (m.cost || 0), 0);

  const models = [...new Set(
    session.messages
      .filter((m) => m.model)
      .map((m) => `${m.model!.providerID}/${m.model!.modelID}`)
  )];

  return {
    id: session.id,
    title: session.title,
    slug: session.slug,
    projectID: session.projectID,
    directory: session.directory,
    parentID: session.parentID,
    version: session.version,
    time: {
      created: session.time.created,
      updated: session.time.updated,
      archived: session.time.archived,
    },
    summary: session.summary,
    stats: {
      messageCount: session.messages.length,
      userMessages,
      assistantMessages,
      toolCalls: toolParts.length,
      uniqueTools,
      totalTokens,
      totalCost,
      models,
    },
  };
}

export const sessionInfoTool = {
  name: "session_info",
  description: `Get detailed metadata and statistics about a specific OpenCode session.

Returns:
- Session metadata (title, project, directory, timestamps)
- Summary of changes (if available)
- Statistics (message counts, token usage, cost, tools used, models)

Use this for quick overview of a session without reading all messages.`,
  parameters: sessionInfoArgs,
  execute: sessionInfo,
};
