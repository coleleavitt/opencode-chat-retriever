#!/usr/bin/env node
/**
 * MCP Server for OpenCode Chat Retriever
 * 
 * Run as a standalone MCP server that can be connected to OpenCode.
 * 
 * Usage in opencode.jsonc:
 * {
 *   "mcp": {
 *     "chat-retriever": {
 *       "type": "local",
 *       "command": "node",
 *       "args": ["path/to/opencode-chat-retriever/dist/mcp-server.js"]
 *     }
 *   }
 * }
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolRequest,
  type ListToolsRequest,
} from "@modelcontextprotocol/sdk/types.js";

import { listSessions, listSessionsArgs } from "./tools/list-sessions.js";
import { readSession, readSessionArgs } from "./tools/read-session.js";
import { searchSessions, searchSessionsArgs } from "./tools/search-sessions.js";
import { sessionInfo, sessionInfoArgs } from "./tools/session-info.js";
import { semanticSearch, semanticSearchArgs } from "./tools/semantic-search.js";

// Convert Zod schema to JSON Schema for MCP
function zodToJsonSchema(zodSchema: any): any {
  const shape = zodSchema._def?.shape?.();
  if (!shape) return { type: "object", properties: {} };

  const properties: Record<string, any> = {};
  const required: string[] = [];

  for (const [key, value] of Object.entries(shape) as [string, any][]) {
    const def = value._def;
    let prop: any = {};

    // Handle optionals
    const isOptional = def?.typeName === "ZodOptional" || def?.typeName === "ZodDefault";
    const innerDef = isOptional ? def.innerType?._def : def;

    // Get description
    prop.description = innerDef?.description || def?.description || "";

    // Determine type
    const typeName = innerDef?.typeName || def?.typeName;
    switch (typeName) {
      case "ZodString":
        prop.type = "string";
        break;
      case "ZodNumber":
        prop.type = "number";
        if (innerDef?.checks) {
          for (const check of innerDef.checks) {
            if (check.kind === "min") prop.minimum = check.value;
            if (check.kind === "max") prop.maximum = check.value;
          }
        }
        break;
      case "ZodBoolean":
        prop.type = "boolean";
        break;
      case "ZodEnum":
        prop.type = "string";
        prop.enum = innerDef?.values || def?.values;
        break;
      case "ZodObject":
        prop = zodToJsonSchema(isOptional ? def.innerType : value);
        break;
      default:
        prop.type = "string";
    }

    // Handle defaults
    if (def?.typeName === "ZodDefault") {
      prop.default = def.defaultValue();
    }

    properties[key] = prop;

    if (!isOptional && def?.typeName !== "ZodDefault") {
      required.push(key);
    }
  }

  return {
    type: "object",
    properties,
    required: required.length > 0 ? required : undefined,
  };
}

// Tool definitions for MCP
const toolDefinitions = [
  {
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
    inputSchema: zodToJsonSchema(listSessionsArgs),
  },
  {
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
    inputSchema: zodToJsonSchema(readSessionArgs),
  },
  {
    name: "session_search",
    description: `Search across OpenCode session titles and content.

Search modes:
- titles: Fast search through session titles only
- content: Thorough search through all message content
- both: Search both titles and content (default)

Returns matching sessions with context around the match.
Use this to find specific conversations or topics.`,
    inputSchema: zodToJsonSchema(searchSessionsArgs),
  },
  {
    name: "session_info",
    description: `Get detailed metadata and statistics about a specific OpenCode session.

Returns:
- Session metadata (title, project, directory, timestamps)
- Summary of changes (if available)
- Statistics (message counts, token usage, cost, tools used, models)

Use this for quick overview of a session without reading all messages.`,
    inputSchema: zodToJsonSchema(sessionInfoArgs),
  },
  {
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
    inputSchema: zodToJsonSchema(semanticSearchArgs),
  },
];

// Tool handlers
async function handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "session_list":
      return listSessions(args as any);
    case "session_read":
      return readSession(args as any);
    case "session_search":
      return searchSessions(args as any);
    case "session_info":
      return sessionInfo(args as any);
    case "session_semantic_search":
      return semanticSearch(args as any);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Main server
async function main() {
  const server = new Server(
    {
      name: "opencode-chat-retriever",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // List tools handler
  server.setRequestHandler(ListToolsRequestSchema, async (_request: ListToolsRequest) => {
    return { tools: toolDefinitions };
  });

  // Call tool handler
  server.setRequestHandler(CallToolRequestSchema, async (request: CallToolRequest) => {
    const { name, arguments: args } = request.params;

    try {
      const result = await handleToolCall(name, args || {});
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ error: message }),
          },
        ],
        isError: true,
      };
    }
  });

  // Start server
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error("OpenCode Chat Retriever MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
