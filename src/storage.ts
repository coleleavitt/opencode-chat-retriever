/**
 * Storage reader for OpenCode data
 * Reads from both JSON file storage and SQLite database
 */

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import Database from "better-sqlite3";

// Storage paths
const STORAGE_BASE = join(homedir(), ".local", "share", "opencode");
const STORAGE_DIR = join(STORAGE_BASE, "storage");
const DB_PATH = join(STORAGE_BASE, "opencode.db");

// Types matching OpenCode's internal structures
export interface SessionInfo {
  id: string;
  slug: string;
  projectID: string;
  directory: string;
  parentID?: string;
  title: string;
  version: string;
  summary?: {
    additions: number;
    deletions: number;
    files: number;
    diffs: string[];
  };
  time: {
    created: string;
    updated: string;
    compacting?: string;
    archived?: string;
  };
}

export interface MessageInfo {
  id: string;
  sessionID: string;
  role: "user" | "assistant";
  parentID?: string;
  model?: {
    providerID: string;
    modelID: string;
  };
  tokens?: {
    input: number;
    output: number;
    reasoning?: number;
    cache?: { read: number; write: number };
  };
  cost?: number;
  time: {
    created: string;
    updated: string;
    completed?: string;
  };
}

export interface MessagePart {
  id: string;
  messageID: string;
  type: "text" | "reasoning" | "tool" | "file" | "step" | "snapshot" | "source-url" | "step-start" | "step-finish";
  // Text parts
  text?: string;
  // Tool parts
  tool?: {
    name: string;
    args: Record<string, unknown>;
    result?: unknown;
  };
  state?: string;
  time?: {
    start: string;
    end?: string;
  };
  // Reasoning parts
  thinking?: string;
  signature?: string;
  // File parts
  file?: {
    path: string;
    preview?: string;
    mediaType?: string;
  };
}

export interface FullMessage extends MessageInfo {
  parts: MessagePart[];
}

export interface FullSession extends SessionInfo {
  messages: FullMessage[];
}

/**
 * Read all sessions from JSON storage
 */
export function listSessionsFromJson(): SessionInfo[] {
  const sessions: SessionInfo[] = [];
  const sessionDir = join(STORAGE_DIR, "session");

  if (!existsSync(sessionDir)) {
    return sessions;
  }

  // Session directories are organized by project hash
  const projectDirs = readdirSync(sessionDir);

  for (const projectDir of projectDirs) {
    const projectPath = join(sessionDir, projectDir);
    if (!statSync(projectPath).isDirectory()) continue;

    const sessionFiles = readdirSync(projectPath).filter((f) =>
      f.endsWith(".json")
    );

    for (const sessionFile of sessionFiles) {
      try {
        const content = readFileSync(join(projectPath, sessionFile), "utf-8");
        const session = JSON.parse(content) as SessionInfo;
        sessions.push(session);
      } catch {
        // Skip corrupted files
      }
    }
  }

  // Sort by updated time, newest first
  sessions.sort(
    (a, b) =>
      new Date(b.time.updated).getTime() - new Date(a.time.updated).getTime()
  );

  return sessions;
}

/**
 * Read messages for a session from JSON storage
 */
export function getMessagesFromJson(sessionID: string): MessageInfo[] {
  const messages: MessageInfo[] = [];
  const messageDir = join(STORAGE_DIR, "message", sessionID);

  if (!existsSync(messageDir)) {
    return messages;
  }

  const messageFiles = readdirSync(messageDir).filter((f) =>
    f.endsWith(".json")
  );

  for (const messageFile of messageFiles) {
    try {
      const content = readFileSync(join(messageDir, messageFile), "utf-8");
      const message = JSON.parse(content) as MessageInfo;
      messages.push(message);
    } catch {
      // Skip corrupted files
    }
  }

  // Sort by created time
  messages.sort(
    (a, b) =>
      new Date(a.time.created).getTime() - new Date(b.time.created).getTime()
  );

  return messages;
}

/**
 * Read parts for a message from JSON storage
 */
export function getPartsFromJson(messageID: string): MessagePart[] {
  const parts: MessagePart[] = [];
  const partDir = join(STORAGE_DIR, "part", messageID);

  if (!existsSync(partDir)) {
    return parts;
  }

  const partFiles = readdirSync(partDir).filter((f) => f.endsWith(".json"));

  for (const partFile of partFiles) {
    try {
      const content = readFileSync(join(partDir, partFile), "utf-8");
      const part = JSON.parse(content) as MessagePart;
      parts.push(part);
    } catch {
      // Skip corrupted files
    }
  }

  return parts;
}

/**
 * Get full session with all messages and parts from JSON storage
 */
export function getFullSessionFromJson(sessionID: string): FullSession | null {
  // Find session file
  const sessionDir = join(STORAGE_DIR, "session");
  if (!existsSync(sessionDir)) return null;

  let session: SessionInfo | null = null;

  // Search in all project directories
  const projectDirs = readdirSync(sessionDir);
  for (const projectDir of projectDirs) {
    const projectPath = join(sessionDir, projectDir);
    if (!statSync(projectPath).isDirectory()) continue;

    const sessionPath = join(projectPath, `${sessionID}.json`);
    if (existsSync(sessionPath)) {
      try {
        session = JSON.parse(readFileSync(sessionPath, "utf-8")) as SessionInfo;
        break;
      } catch {
        return null;
      }
    }
  }

  if (!session) return null;

  // Get all messages with their parts
  const messages = getMessagesFromJson(sessionID);
  const fullMessages: FullMessage[] = messages.map((msg) => ({
    ...msg,
    parts: getPartsFromJson(msg.id),
  }));

  return {
    ...session,
    messages: fullMessages,
  };
}

// SQLite row types - matching actual OpenCode schema
interface SqliteSessionRow {
  id: string;
  project_id: string;
  parent_id: string | null;
  slug: string;
  directory: string;
  title: string;
  version: string;
  share_url: string | null;
  summary_additions: number | null;
  summary_deletions: number | null;
  summary_files: number | null;
  summary_diffs: string | null;
  time_created: number;
  time_updated: number;
  time_compacting: number | null;
  time_archived: number | null;
}

interface SqliteMessageRow {
  id: string;
  session_id: string;
  time_created: number;
  time_updated: number;
  data: string;  // JSON blob with role, model, tokens, etc.
}

interface SqlitePartRow {
  id: string;
  message_id: string;
  session_id: string;
  time_created: number;
  time_updated: number;
  data: string;  // JSON blob with type, text, tool, etc.
}

// JSON data structures inside SQLite `data` columns
interface MessageData {
  role: "user" | "assistant";
  parentID?: string;
  model?: {
    providerID: string;
    modelID: string;
  };
  tokens?: {
    input: number;
    output: number;
    reasoning?: number;
    cache?: { read: number; write: number };
  };
  cost?: number;
  time?: {
    created: string | number;
    updated?: string | number;
    completed?: string | number;
  };
}

interface PartData {
  type: MessagePart["type"];
  text?: string;
  thinking?: string;
  tool?: {
    name: string;
    args: Record<string, unknown>;
    result?: unknown;
  };
  state?: string;
  file?: {
    path: string;
    preview?: string;
    mediaType?: string;
  };
  metadata?: unknown;
}

/**
 * SQLite-based storage reader (for newer OpenCode versions)
 * 
 * SQLite schema:
 * - session: Direct columns (id, project_id, title, slug, directory, etc.)
 * - message: id, session_id, time_*, data (JSON blob)
 * - part: id, message_id, session_id, time_*, data (JSON blob)
 */
export class SqliteStorage {
  private db: Database.Database | null = null;

  constructor() {
    if (existsSync(DB_PATH)) {
      this.db = new Database(DB_PATH, { readonly: true });
    }
  }

  isAvailable(): boolean {
    return this.db !== null;
  }

  listSessions(limit = 100, offset = 0): SessionInfo[] {
    if (!this.db) return [];

    try {
      const rows = this.db
        .prepare(
          `SELECT id, project_id, parent_id, slug, directory, title, version,
                  summary_additions, summary_deletions, summary_files, summary_diffs,
                  time_created, time_updated, time_compacting, time_archived
           FROM session 
           ORDER BY time_updated DESC 
           LIMIT ? OFFSET ?`
        )
        .all(limit, offset) as SqliteSessionRow[];

      return rows.map((row) => this.rowToSession(row));
    } catch (e) {
      console.error("listSessions error:", e);
      return [];
    }
  }

  getSession(sessionID: string): SessionInfo | null {
    if (!this.db) return null;

    try {
      const row = this.db
        .prepare(
          `SELECT id, project_id, parent_id, slug, directory, title, version,
                  summary_additions, summary_deletions, summary_files, summary_diffs,
                  time_created, time_updated, time_compacting, time_archived
           FROM session WHERE id = ?`
        )
        .get(sessionID) as SqliteSessionRow | undefined;

      return row ? this.rowToSession(row) : null;
    } catch (e) {
      console.error("getSession error:", e);
      return null;
    }
  }

  getMessages(sessionID: string): MessageInfo[] {
    if (!this.db) return [];

    try {
      const rows = this.db
        .prepare(
          `SELECT id, session_id, time_created, time_updated, data 
           FROM message 
           WHERE session_id = ? 
           ORDER BY time_created ASC`
        )
        .all(sessionID) as SqliteMessageRow[];

      return rows.map((row) => this.rowToMessage(row));
    } catch (e) {
      console.error("getMessages error:", e);
      return [];
    }
  }

  getParts(messageID: string): MessagePart[] {
    if (!this.db) return [];

    try {
      const rows = this.db
        .prepare(
          `SELECT id, message_id, session_id, time_created, time_updated, data 
           FROM part 
           WHERE message_id = ?
           ORDER BY time_created ASC`
        )
        .all(messageID) as SqlitePartRow[];

      return rows.map((row) => this.rowToPart(row));
    } catch (e) {
      console.error("getParts error:", e);
      return [];
    }
  }

  getPartsBySession(sessionID: string): MessagePart[] {
    if (!this.db) return [];

    try {
      const rows = this.db
        .prepare(
          `SELECT id, message_id, session_id, time_created, time_updated, data 
           FROM part 
           WHERE session_id = ?
           ORDER BY time_created ASC`
        )
        .all(sessionID) as SqlitePartRow[];

      return rows.map((row) => this.rowToPart(row));
    } catch (e) {
      console.error("getPartsBySession error:", e);
      return [];
    }
  }

  searchSessions(query: string, limit = 20): SessionInfo[] {
    if (!this.db) return [];

    try {
      const rows = this.db
        .prepare(
          `SELECT id, project_id, parent_id, slug, directory, title, version,
                  summary_additions, summary_deletions, summary_files, summary_diffs,
                  time_created, time_updated, time_compacting, time_archived
           FROM session 
           WHERE title LIKE ? 
           ORDER BY time_updated DESC 
           LIMIT ?`
        )
        .all(`%${query}%`, limit) as SqliteSessionRow[];

      return rows.map((row) => this.rowToSession(row));
    } catch (e) {
      console.error("searchSessions error:", e);
      return [];
    }
  }

  searchContent(query: string, limit = 50): Array<{ sessionID: string; messageID: string; partID: string; text: string; context: string }> {
    if (!this.db) return [];

    try {
      // Search in part data JSON for text content
      const rows = this.db
        .prepare(
          `SELECT id, message_id, session_id, data 
           FROM part 
           WHERE data LIKE ? 
           LIMIT ?`
        )
        .all(`%${query}%`, limit * 2) as SqlitePartRow[];

      const results: Array<{ sessionID: string; messageID: string; partID: string; text: string; context: string }> = [];
      const lowerQuery = query.toLowerCase();

      for (const row of rows) {
        if (results.length >= limit) break;

        try {
          const data = JSON.parse(row.data) as PartData;
          const textContent = data.text || data.thinking || "";
          
          if (textContent.toLowerCase().includes(lowerQuery)) {
            const idx = textContent.toLowerCase().indexOf(lowerQuery);
            const start = Math.max(0, idx - 100);
            const end = Math.min(textContent.length, idx + query.length + 100);
            const context = (start > 0 ? "..." : "") + textContent.slice(start, end) + (end < textContent.length ? "..." : "");

            results.push({
              sessionID: row.session_id,
              messageID: row.message_id,
              partID: row.id,
              text: textContent.slice(0, 200),
              context,
            });
          }
        } catch {
          // Skip malformed data
        }
      }

      return results;
    } catch (e) {
      console.error("searchContent error:", e);
      return [];
    }
  }

  private rowToSession(row: SqliteSessionRow): SessionInfo {
    let diffs: string[] = [];
    if (row.summary_diffs) {
      try {
        diffs = JSON.parse(row.summary_diffs) as string[];
      } catch {
        // Ignore parse errors
      }
    }

    return {
      id: row.id,
      slug: row.slug || "",
      projectID: row.project_id || "",
      directory: row.directory || "",
      parentID: row.parent_id || undefined,
      title: row.title || "Untitled",
      version: row.version || "",
      summary: (row.summary_additions !== null || row.summary_deletions !== null || row.summary_files !== null)
        ? {
            additions: row.summary_additions || 0,
            deletions: row.summary_deletions || 0,
            files: row.summary_files || 0,
            diffs,
          }
        : undefined,
      time: {
        created: String(row.time_created),
        updated: String(row.time_updated),
        compacting: row.time_compacting ? String(row.time_compacting) : undefined,
        archived: row.time_archived ? String(row.time_archived) : undefined,
      },
    };
  }

  private rowToMessage(row: SqliteMessageRow): MessageInfo {
    let data: MessageData = { role: "user" };
    try {
      data = JSON.parse(row.data) as MessageData;
    } catch {
      // Use defaults
    }

    return {
      id: row.id,
      sessionID: row.session_id,
      role: data.role || "user",
      parentID: data.parentID,
      model: data.model,
      tokens: data.tokens,
      cost: data.cost,
      time: {
        created: String(data.time?.created || row.time_created),
        updated: String(data.time?.updated || row.time_updated),
        completed: data.time?.completed ? String(data.time.completed) : undefined,
      },
    };
  }

  private rowToPart(row: SqlitePartRow): MessagePart {
    let data: PartData = { type: "text" };
    try {
      data = JSON.parse(row.data) as PartData;
    } catch {
      // Use defaults
    }

    return {
      id: row.id,
      messageID: row.message_id,
      type: data.type || "text",
      text: data.text,
      thinking: data.thinking,
      tool: data.tool,
      state: data.state,
      file: data.file,
    };
  }

  close(): void {
    this.db?.close();
  }
}

/**
 * Unified storage interface - tries SQLite first, falls back to JSON
 */
export class Storage {
  private sqlite: SqliteStorage;

  constructor() {
    this.sqlite = new SqliteStorage();
  }

  listSessions(limit = 100, offset = 0): SessionInfo[] {
    if (this.sqlite.isAvailable()) {
      const sessions = this.sqlite.listSessions(limit, offset);
      if (sessions.length > 0) return sessions;
    }
    // Fall back to JSON
    const allSessions = listSessionsFromJson();
    return allSessions.slice(offset, offset + limit);
  }

  getSession(sessionID: string): SessionInfo | null {
    if (this.sqlite.isAvailable()) {
      const session = this.sqlite.getSession(sessionID);
      if (session) return session;
    }
    // Search in JSON
    const sessions = listSessionsFromJson();
    return sessions.find((s) => s.id === sessionID) || null;
  }

  getFullSession(sessionID: string): FullSession | null {
    // Try SQLite first (newer, more complete)
    if (this.sqlite.isAvailable()) {
      const session = this.sqlite.getSession(sessionID);
      if (session) {
        const messages = this.sqlite.getMessages(sessionID);
        
        // Get all parts for this session at once (more efficient)
        const allParts = this.sqlite.getPartsBySession(sessionID);
        const partsByMessage = new Map<string, MessagePart[]>();
        for (const part of allParts) {
          const existing = partsByMessage.get(part.messageID) || [];
          existing.push(part);
          partsByMessage.set(part.messageID, existing);
        }

        const fullMessages: FullMessage[] = messages.map((msg) => ({
          ...msg,
          parts: partsByMessage.get(msg.id) || [],
        }));

        return { ...session, messages: fullMessages };
      }
    }

    // Fall back to JSON
    return getFullSessionFromJson(sessionID);
  }

  searchByTitle(query: string, limit = 20): SessionInfo[] {
    if (this.sqlite.isAvailable()) {
      const results = this.sqlite.searchSessions(query, limit);
      if (results.length > 0) return results;
    }
    
    // JSON fallback
    const sessions = listSessionsFromJson();
    const lowerQuery = query.toLowerCase();
    return sessions
      .filter((s) => s.title.toLowerCase().includes(lowerQuery))
      .slice(0, limit);
  }

  searchContent(query: string, limit = 50): Array<{ sessionID: string; messageID: string; partID: string; text: string; context: string }> {
    // Try SQLite first
    if (this.sqlite.isAvailable()) {
      const results = this.sqlite.searchContent(query, limit);
      if (results.length > 0) return results;
    }

    // Fall back to JSON (slower but complete)
    const results: Array<{ sessionID: string; messageID: string; partID: string; text: string; context: string }> = [];
    const lowerQuery = query.toLowerCase();

    const sessions = listSessionsFromJson();

    for (const session of sessions) {
      if (results.length >= limit) break;

      const messages = getMessagesFromJson(session.id);
      for (const message of messages) {
        if (results.length >= limit) break;

        const parts = getPartsFromJson(message.id);
        for (const part of parts) {
          if (results.length >= limit) break;

          const textContent = part.text || part.thinking || "";
          if (textContent.toLowerCase().includes(lowerQuery)) {
            const idx = textContent.toLowerCase().indexOf(lowerQuery);
            const start = Math.max(0, idx - 100);
            const end = Math.min(textContent.length, idx + query.length + 100);
            const context = (start > 0 ? "..." : "") + textContent.slice(start, end) + (end < textContent.length ? "..." : "");

            results.push({
              sessionID: session.id,
              messageID: message.id,
              partID: part.id,
              text: textContent.slice(0, 200),
              context,
            });
          }
        }
      }
    }

    return results;
  }

  close(): void {
    this.sqlite.close();
  }
}

// Singleton instance
let storageInstance: Storage | null = null;

export function getStorage(): Storage {
  if (!storageInstance) {
    storageInstance = new Storage();
  }
  return storageInstance;
}
