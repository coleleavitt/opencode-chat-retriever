/**
 * OpenCode Chat Retriever Plugin
 * 
 * Provides improved chat history retrieval tools:
 * - session_list: List sessions with titles and metadata
 * - session_read: Read full chat history
 * - session_search: Search across session content
 * - session_info: Get detailed session statistics
 * - session_semantic_search: Semantic search with Ollama embeddings
 */

import { listSessionsTool, listSessions, listSessionsArgs } from "./tools/list-sessions.js";
import { readSessionTool, readSession, readSessionArgs } from "./tools/read-session.js";
import { searchSessionsTool, searchSessions, searchSessionsArgs } from "./tools/search-sessions.js";
import { sessionInfoTool, sessionInfo, sessionInfoArgs } from "./tools/session-info.js";
import { semanticSearchTool, semanticSearch, semanticSearchArgs } from "./tools/semantic-search.js";

// Export individual tools for direct use
export {
  listSessions,
  listSessionsArgs,
  readSession,
  readSessionArgs,
  searchSessions,
  searchSessionsArgs,
  sessionInfo,
  sessionInfoArgs,
  semanticSearch,
  semanticSearchArgs,
};

// Export tool definitions
export const tools = {
  session_list: listSessionsTool,
  session_read: readSessionTool,
  session_search: searchSessionsTool,
  session_info: sessionInfoTool,
  session_semantic_search: semanticSearchTool,
};

// Export storage utilities
export { getStorage, Storage, SqliteStorage } from "./storage.js";
export type {
  SessionInfo,
  MessageInfo,
  MessagePart,
  FullMessage,
  FullSession,
} from "./storage.js";

// Export embeddings utilities
export { 
  getEmbeddingStore, 
  isEmbeddingsConfigured, 
  getEmbeddingModel, 
  getOllamaUrl,
  isOllamaAvailable,
  isModelAvailable,
} from "./embeddings.js";

// Default export for plugin registration
export default tools;
