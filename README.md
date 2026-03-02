# OpenCode Chat Retriever

MCP server for improved OpenCode chat history retrieval. Lists sessions, reads full chat histories, and searches across conversations.

## Features

- **session_list** - Browse all chat sessions with titles, dates, and metadata
- **session_read** - Read full chat history with messages, tool calls, and reasoning
- **session_search** - Search session titles and content
- **session_info** - Get detailed session statistics (tokens, cost, tools used)
- **session_semantic_search** - Semantic search using MiniMax embeddings

## Installation

```bash
npm install
npm run build
```

## Usage with OpenCode

Add to your `opencode.jsonc` or `.opencode/opencode.jsonc`:

```jsonc
{
  "mcp": {
    "chat-retriever": {
      "type": "local",
      "command": "node",
      "args": ["/path/to/opencode-chat-retriever/dist/mcp-server.js"]
    }
  }
}
```

Then restart OpenCode. The tools will be available as:
- `session_list`
- `session_read`
- `session_search`
- `session_info`
- `session_semantic_search`

## Tools

### session_list

List sessions with optional filtering:

```json
{
  "limit": 50,
  "offset": 0,
  "filter": {
    "titleContains": "bug fix",
    "fromDate": "2024-01-01",
    "toDate": "2024-12-31"
  }
}
```

### session_read

Read a full session with all messages:

```json
{
  "sessionID": "ses_abc123",
  "format": "full",        // "full" | "text-only" | "summary"
  "includeToolCalls": true,
  "includeReasoning": false,
  "maxMessages": 100
}
```

### session_search

Search across sessions:

```json
{
  "query": "authentication",
  "searchIn": "both",      // "titles" | "content" | "both"
  "limit": 20
}
```

### session_info

Get session statistics:

```json
{
  "sessionID": "ses_abc123"
}
```

Returns: message counts, token usage, cost, tools used, models.

### session_semantic_search

Semantic search using Ollama embeddings (finds conceptually similar content):

```json
{
  "query": "how to handle errors gracefully",
  "limit": 10,
  "minSimilarity": 0.5,
  "indexIfNeeded": true,
  "sessionsToIndex": 20
}
```

**Setup (choose one model):**
```bash
# Best quality/speed balance (recommended)
ollama pull qwen3-embedding:0.6b
export EMBEDDING_MODEL=qwen3-embedding:0.6b

# Google's efficient 300M model
ollama pull embeddinggemma
export EMBEDDING_MODEL=embeddinggemma

# Multilingual support
ollama pull snowflake-arctic-embed2
export EMBEDDING_MODEL=snowflake-arctic-embed2

# Fast English-only (default if not set)
ollama pull nomic-embed-text

# Optional: Custom Ollama URL
export OLLAMA_URL=http://localhost:11434
```

## Storage

Reads from:
- **SQLite**: `~/.local/share/opencode/opencode.db` (newer OpenCode versions)
- **JSON**: `~/.local/share/opencode/storage/` (legacy/fallback)

## Development

```bash
npm run dev    # Watch mode
npm run build  # Build
npm run start  # Run MCP server
```

## License

MIT
