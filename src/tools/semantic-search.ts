/**
 * session_semantic_search tool - Semantic search using Ollama embeddings
 */

import { z } from "zod";
import { getStorage, type MessagePart } from "../storage.js";
import {
  getEmbeddingStore,
  indexSessionContent,
  isEmbeddingsConfigured,
  getEmbeddingModel,
  getOllamaUrl,
  type EmbeddingResult,
} from "../embeddings.js";

export const semanticSearchArgs = z.object({
  query: z
    .string()
    .min(1)
    .describe("Natural language search query - finds semantically similar content"),
  limit: z
    .number()
    .min(1)
    .max(50)
    .default(10)
    .describe("Maximum number of results to return"),
  minSimilarity: z
    .number()
    .min(0)
    .max(1)
    .default(0.5)
    .describe("Minimum similarity score (0-1) to include in results"),
  indexIfNeeded: z
    .boolean()
    .default(false)
    .describe("If true, index recent sessions before searching (slow on first run)"),
  sessionsToIndex: z
    .number()
    .min(1)
    .max(100)
    .default(10)
    .describe("Number of recent sessions to index if indexIfNeeded is true"),
});

export type SemanticSearchArgs = z.infer<typeof semanticSearchArgs>;

interface SemanticMatch extends EmbeddingResult {
  sessionTitle: string;
}

export interface SemanticSearchResult {
  query: string;
  configured: boolean;
  ollamaUrl: string;
  model: string;
  indexed: number;
  results: SemanticMatch[];
  indexingStats?: {
    sessionsProcessed: number;
    partsIndexed: number;
    partsSkipped: number;
    partsFailed: number;
  };
  error?: string;
}

export async function semanticSearch(
  rawArgs: SemanticSearchArgs
): Promise<SemanticSearchResult> {
  // Parse args through Zod to apply defaults
  const args = semanticSearchArgs.parse(rawArgs);
  const { query, limit, minSimilarity, indexIfNeeded, sessionsToIndex } = args;

  // Check if embeddings are configured (async check for Ollama)
  const configured = await isEmbeddingsConfigured();
  if (!configured) {
    return {
      query,
      configured: false,
      ollamaUrl: getOllamaUrl(),
      model: getEmbeddingModel(),
      indexed: 0,
      results: [],
      error: `Ollama not available or model '${getEmbeddingModel()}' not installed. Run: ollama pull ${getEmbeddingModel()}`,
    };
  }

  const storage = getStorage();
  const embeddingStore = getEmbeddingStore();
  let indexingStats: SemanticSearchResult["indexingStats"] | undefined;

  // Index content if requested
  if (indexIfNeeded) {
    const sessions = storage.listSessions(sessionsToIndex, 0);
    let totalIndexed = 0;
    let totalSkipped = 0;
    let totalFailed = 0;

    for (const session of sessions) {
      const fullSession = storage.getFullSession(session.id);
      if (!fullSession) continue;

      // Extract text content from parts
      const content: Array<{ messageID: string; partID: string; text: string }> = [];
      for (const message of fullSession.messages) {
        for (const part of message.parts) {
          const text = extractTextFromPart(part);
          if (text && text.length > 20) {
            content.push({
              messageID: message.id,
              partID: part.id,
              text,
            });
          }
        }
      }

      if (content.length > 0) {
        const stats = await indexSessionContent(embeddingStore, session.id, content);
        totalIndexed += stats.indexed;
        totalSkipped += stats.skipped;
        totalFailed += stats.failed;
      }
    }

    indexingStats = {
      sessionsProcessed: sessions.length,
      partsIndexed: totalIndexed,
      partsSkipped: totalSkipped,
      partsFailed: totalFailed,
    };
  }

  // Search for similar content
  const searchResults = await embeddingStore.searchSimilar(query, limit * 2);
  
  // Filter by minimum similarity
  const filtered = searchResults.filter((r) => r.similarity >= minSimilarity);

  // Add session titles
  const sessionTitleCache = new Map<string, string>();
  const resultsWithTitles: SemanticMatch[] = [];

  for (const result of filtered.slice(0, limit)) {
    let sessionTitle = sessionTitleCache.get(result.sessionID);
    if (!sessionTitle) {
      const session = storage.getSession(result.sessionID);
      sessionTitle = session?.title || "Unknown";
      sessionTitleCache.set(result.sessionID, sessionTitle);
    }

    resultsWithTitles.push({
      ...result,
      sessionTitle,
    });
  }

  return {
    query,
    configured: true,
    ollamaUrl: getOllamaUrl(),
    model: getEmbeddingModel(),
    indexed: embeddingStore.getCount(),
    results: resultsWithTitles,
    indexingStats,
  };
}

/**
 * Extract searchable text from a message part
 */
function extractTextFromPart(part: MessagePart): string | null {
  if (part.type === "text" && part.text) {
    return part.text;
  }
  if (part.type === "reasoning" && part.thinking) {
    return part.thinking;
  }
  return null;
}

export const semanticSearchTool = {
  name: "session_semantic_search",
  description: `Search chat sessions using semantic similarity (powered by Ollama embeddings).

Unlike text search, this finds conceptually related content even if exact words don't match.

Examples:
- Query "how to handle errors" finds discussions about error handling, exceptions, try/catch
- Query "making things faster" finds performance optimization discussions

Requirements:
- Ollama running locally (default: http://localhost:11434)
- Embedding model installed: ollama pull all-minilm (or nomic-embed-text)
- First search with indexIfNeeded=true to build the embedding index

Environment variables (optional):
- OLLAMA_URL: Custom Ollama URL (default: http://localhost:11434)
- EMBEDDING_MODEL: Model to use (default: all-minilm)

Parameters:
- query: Natural language description of what you're looking for
- limit: Max results (default: 10)
- minSimilarity: Threshold 0-1 (default: 0.5, higher = more relevant)
- indexIfNeeded: Index recent sessions before search (default: false)
- sessionsToIndex: How many recent sessions to index (default: 10)`,
  parameters: semanticSearchArgs,
  execute: semanticSearch,
};
