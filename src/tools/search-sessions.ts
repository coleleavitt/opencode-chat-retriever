/**
 * search_sessions tool - Search across session content
 */

import { z } from "zod";
import { getStorage } from "../storage.js";

export const searchSessionsArgs = z.object({
  query: z
    .string()
    .min(1)
    .describe("Search query - text to find in session titles or content"),
  searchIn: z
    .enum(["titles", "content", "both"])
    .default("both")
    .describe("Where to search: 'titles' (fast), 'content' (thorough), 'both' (default)"),
  limit: z
    .number()
    .min(1)
    .max(100)
    .default(20)
    .describe("Maximum number of results to return"),
  caseSensitive: z
    .boolean()
    .default(false)
    .describe("Case-sensitive search (default: false)"),
});

export type SearchSessionsArgs = z.infer<typeof searchSessionsArgs>;

interface TitleMatch {
  type: "title";
  sessionID: string;
  title: string;
  projectID: string;
  updated: string;
}

interface ContentMatch {
  type: "content";
  sessionID: string;
  sessionTitle: string;
  messageID: string;
  partID: string;
  context: string;
  role: "user" | "assistant";
}

export interface SearchSessionsResult {
  query: string;
  totalResults: number;
  titleMatches: TitleMatch[];
  contentMatches: ContentMatch[];
}

export async function searchSessions(
  rawArgs: SearchSessionsArgs
): Promise<SearchSessionsResult> {
  // Parse args through Zod to apply defaults
  const args = searchSessionsArgs.parse(rawArgs);
  const storage = getStorage();
  const { query, searchIn, limit, caseSensitive } = args;

  const titleMatches: TitleMatch[] = [];
  const contentMatches: ContentMatch[] = [];

  // Search in titles
  if (searchIn === "titles" || searchIn === "both") {
    const sessions = storage.searchByTitle(query, limit);
    for (const session of sessions) {
      titleMatches.push({
        type: "title",
        sessionID: session.id,
        title: session.title,
        projectID: session.projectID,
        updated: session.time.updated,
      });
    }
  }

  // Search in content
  if (searchIn === "content" || searchIn === "both") {
    const remainingLimit = limit - titleMatches.length;
    if (remainingLimit > 0) {
      const contentResults = storage.searchContent(query, remainingLimit);
      
      // Get session titles for context
      const sessionCache = new Map<string, string>();
      
      for (const result of contentResults) {
        let sessionTitle = sessionCache.get(result.sessionID);
        if (!sessionTitle) {
          const session = storage.getSession(result.sessionID);
          sessionTitle = session?.title || "Unknown";
          sessionCache.set(result.sessionID, sessionTitle);
        }

        contentMatches.push({
          type: "content",
          sessionID: result.sessionID,
          sessionTitle,
          messageID: result.messageID,
          partID: result.partID,
          context: result.context,
          role: "assistant", // Most content matches are from assistant
        });
      }
    }
  }

  return {
    query,
    totalResults: titleMatches.length + contentMatches.length,
    titleMatches,
    contentMatches,
  };
}

export const searchSessionsTool = {
  name: "session_search",
  description: `Search across OpenCode session titles and content.

Search modes:
- titles: Fast search through session titles only
- content: Thorough search through all message content
- both: Search both titles and content (default)

Returns matching sessions with context around the match.
Use this to find specific conversations or topics.

Examples:
- Find discussions about "authentication": query="authentication"
- Find sessions with "bug fix" in title: query="bug fix", searchIn="titles"
- Find code examples: query="async function", searchIn="content"`,
  parameters: searchSessionsArgs,
  execute: searchSessions,
};
