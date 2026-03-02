/**
 * Embeddings Integration for Semantic Search
 * 
 * Uses Ollama for local embeddings. Recommended models (2026):
 * - qwen3-embedding:0.6b (best quality/speed balance)
 * - embeddinggemma (Google's 300M, very efficient)
 * - snowflake-arctic-embed2 (multilingual)
 * - nomic-embed-text (fast, good for English)
 * 
 * Setup: ollama pull qwen3-embedding:0.6b
 */

import { join } from "node:path";
import { homedir } from "node:os";
import Database from "better-sqlite3";

// Embedding storage path
const EMBEDDING_DB_PATH = join(
  homedir(),
  ".local",
  "share",
  "opencode",
  "chat-retriever-embeddings.db"
);

// Ollama configuration
const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL || "nomic-embed-text"; // or qwen3-embedding:0.6b, embeddinggemma

export interface EmbeddingResult {
  sessionID: string;
  messageID: string;
  partID: string;
  text: string;
  similarity: number;
}

interface OllamaEmbeddingResponse {
  embedding: number[];
}

/**
 * Generate embedding using Ollama
 */
async function generateEmbedding(text: string): Promise<number[] | null> {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        prompt: text,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Ollama API error: ${response.status} - ${errorText}`);
      return null;
    }

    const data = await response.json() as OllamaEmbeddingResponse;
    return data.embedding;
  } catch (error) {
    console.error("Failed to generate embedding:", error);
    return null;
  }
}

/**
 * Calculate cosine similarity between two vectors
 */
function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  
  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  
  const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
  return magnitude === 0 ? 0 : dotProduct / magnitude;
}

/**
 * Check if Ollama is available
 */
export async function isOllamaAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`, {
      method: "GET",
      signal: AbortSignal.timeout(2000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Check if embedding model is available in Ollama
 */
export async function isModelAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`);
    if (!response.ok) return false;
    
    const data = await response.json() as { models: Array<{ name: string }> };
    return data.models?.some(m => 
      m.name === EMBEDDING_MODEL || 
      m.name.startsWith(`${EMBEDDING_MODEL}:`)
    ) || false;
  } catch {
    return false;
  }
}

/**
 * Embedding storage and search manager
 */
export class EmbeddingStore {
  private db: Database.Database;

  constructor() {
    this.db = new Database(EMBEDDING_DB_PATH);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS embeddings (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        part_id TEXT NOT NULL,
        text TEXT NOT NULL,
        embedding BLOB NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );
      
      CREATE INDEX IF NOT EXISTS idx_embeddings_session ON embeddings(session_id);
      CREATE INDEX IF NOT EXISTS idx_embeddings_message ON embeddings(message_id);
    `);
  }

  /**
   * Check if an embedding exists for a part
   */
  hasEmbedding(partID: string): boolean {
    const row = this.db
      .prepare("SELECT 1 FROM embeddings WHERE part_id = ?")
      .get(partID);
    return row !== undefined;
  }

  /**
   * Store an embedding
   */
  storeEmbedding(
    sessionID: string,
    messageID: string,
    partID: string,
    text: string,
    embedding: number[]
  ): void {
    // Store embedding as binary blob (Float32Array)
    const buffer = Buffer.from(new Float32Array(embedding).buffer);
    
    this.db
      .prepare(
        `INSERT OR REPLACE INTO embeddings (id, session_id, message_id, part_id, text, embedding)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(partID, sessionID, messageID, partID, text.slice(0, 1000), buffer);
  }

  /**
   * Get all embeddings (for similarity search)
   */
  getAllEmbeddings(): Array<{
    sessionID: string;
    messageID: string;
    partID: string;
    text: string;
    embedding: number[];
  }> {
    const rows = this.db
      .prepare("SELECT session_id, message_id, part_id, text, embedding FROM embeddings")
      .all() as Array<{
        session_id: string;
        message_id: string;
        part_id: string;
        text: string;
        embedding: Buffer;
      }>;

    return rows.map((row) => ({
      sessionID: row.session_id,
      messageID: row.message_id,
      partID: row.part_id,
      text: row.text,
      embedding: Array.from(new Float32Array(row.embedding.buffer, row.embedding.byteOffset, row.embedding.length / 4)),
    }));
  }

  /**
   * Search for similar content using embeddings
   */
  async searchSimilar(query: string, limit = 10): Promise<EmbeddingResult[]> {
    // Generate embedding for query
    const queryEmbedding = await generateEmbedding(query);
    if (!queryEmbedding) {
      return [];
    }

    const allEmbeddings = this.getAllEmbeddings();

    // Calculate similarities
    const results = allEmbeddings.map((item) => ({
      sessionID: item.sessionID,
      messageID: item.messageID,
      partID: item.partID,
      text: item.text,
      similarity: cosineSimilarity(queryEmbedding, item.embedding),
    }));

    // Sort by similarity (descending) and return top results
    results.sort((a, b) => b.similarity - a.similarity);
    return results.slice(0, limit);
  }

  /**
   * Get embedding count
   */
  getCount(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) as count FROM embeddings")
      .get() as { count: number };
    return row.count;
  }

  /**
   * Delete embeddings for a session
   */
  deleteSession(sessionID: string): void {
    this.db
      .prepare("DELETE FROM embeddings WHERE session_id = ?")
      .run(sessionID);
  }

  close(): void {
    this.db.close();
  }
}

/**
 * Index session content for semantic search
 */
export async function indexSessionContent(
  store: EmbeddingStore,
  sessionID: string,
  content: Array<{ messageID: string; partID: string; text: string }>
): Promise<{ indexed: number; skipped: number; failed: number }> {
  let indexed = 0;
  let skipped = 0;
  let failed = 0;

  // Filter out already indexed content and very short texts
  const toIndex = content.filter((item) => {
    if (store.hasEmbedding(item.partID)) {
      skipped++;
      return false;
    }
    return item.text.length > 20;
  });

  if (toIndex.length === 0) {
    return { indexed, skipped, failed };
  }

  // Process sequentially (Ollama handles one at a time)
  for (const item of toIndex) {
    const text = item.text.slice(0, 500); // Limit text length
    const embedding = await generateEmbedding(text);
    
    if (embedding) {
      store.storeEmbedding(sessionID, item.messageID, item.partID, item.text, embedding);
      indexed++;
    } else {
      failed++;
    }
  }

  return { indexed, skipped, failed };
}

/**
 * Check if embeddings are configured and available
 */
export async function isEmbeddingsConfigured(): Promise<boolean> {
  return await isOllamaAvailable() && await isModelAvailable();
}

/**
 * Get the embedding model being used
 */
export function getEmbeddingModel(): string {
  return EMBEDDING_MODEL;
}

/**
 * Get Ollama URL
 */
export function getOllamaUrl(): string {
  return OLLAMA_URL;
}

// Singleton instance
let embeddingStoreInstance: EmbeddingStore | null = null;

export function getEmbeddingStore(): EmbeddingStore {
  if (!embeddingStoreInstance) {
    embeddingStoreInstance = new EmbeddingStore();
  }
  return embeddingStoreInstance;
}
