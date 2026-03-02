/**
 * list_sessions tool - List all OpenCode sessions with titles, dates, and metadata
 */

import { z } from "zod";
import { getStorage, type SessionInfo } from "../storage.js";

export const listSessionsArgs = z.object({
  limit: z
    .number()
    .min(1)
    .max(500)
    .default(50)
    .describe("Maximum number of sessions to return (default: 50, max: 500)"),
  offset: z
    .number()
    .min(0)
    .default(0)
    .describe("Number of sessions to skip for pagination"),
  filter: z
    .object({
      projectID: z
        .string()
        .optional()
        .describe("Filter by project ID"),
      titleContains: z
        .string()
        .optional()
        .describe("Filter sessions whose title contains this string"),
      fromDate: z
        .string()
        .optional()
        .describe("Filter sessions created after this date (ISO 8601)"),
      toDate: z
        .string()
        .optional()
        .describe("Filter sessions created before this date (ISO 8601)"),
    })
    .optional()
    .describe("Optional filters to narrow results"),
});

export type ListSessionsArgs = z.infer<typeof listSessionsArgs>;

export interface ListSessionsResult {
  sessions: Array<{
    id: string;
    title: string;
    projectID: string;
    directory: string;
    messageCount?: number;
    time: {
      created: string;
      updated: string;
    };
    summary?: {
      additions: number;
      deletions: number;
      files: number;
    };
  }>;
  total: number;
  hasMore: boolean;
}

export async function listSessions(
  rawArgs: ListSessionsArgs
): Promise<ListSessionsResult> {
  // Parse args through Zod to apply defaults
  const args = listSessionsArgs.parse(rawArgs);
  const storage = getStorage();
  const { limit, offset, filter } = args;

  // Get all sessions first (for filtering and counting)
  let sessions = storage.listSessions(1000, 0);

  // Apply filters
  if (filter) {
    if (filter.projectID) {
      sessions = sessions.filter((s) => s.projectID === filter.projectID);
    }
    if (filter.titleContains) {
      const search = filter.titleContains.toLowerCase();
      sessions = sessions.filter((s) =>
        s.title.toLowerCase().includes(search)
      );
    }
    if (filter.fromDate) {
      const fromTime = new Date(filter.fromDate).getTime();
      sessions = sessions.filter(
        (s) => new Date(s.time.created).getTime() >= fromTime
      );
    }
    if (filter.toDate) {
      const toTime = new Date(filter.toDate).getTime();
      sessions = sessions.filter(
        (s) => new Date(s.time.created).getTime() <= toTime
      );
    }
  }

  const total = sessions.length;
  const paginatedSessions = sessions.slice(offset, offset + limit);

  return {
    sessions: paginatedSessions.map((s) => ({
      id: s.id,
      title: s.title || "Untitled",
      projectID: s.projectID,
      directory: s.directory,
      time: {
        created: s.time.created,
        updated: s.time.updated,
      },
      summary: s.summary
        ? {
            additions: s.summary.additions,
            deletions: s.summary.deletions,
            files: s.summary.files,
          }
        : undefined,
    })),
    total,
    hasMore: offset + limit < total,
  };
}

export const listSessionsTool = {
  name: "session_list",
  description: `List OpenCode chat sessions with their titles, dates, and metadata.

Returns paginated list of sessions sorted by most recently updated.

Use this to:
- Browse chat history
- Find sessions by title or date
- Get session IDs for reading full chat content

Filters available:
- projectID: Filter by specific project
- titleContains: Search in session titles
- fromDate/toDate: Filter by date range`,
  parameters: listSessionsArgs,
  execute: listSessions,
};
