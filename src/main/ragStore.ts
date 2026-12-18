import * as lancedb from "@lancedb/lancedb";
import { getRagVectorsDir } from "./storage";

export interface StoredChunk {
  id: string;
  documentId: string;
  knowledgeBaseId: string;
  chunkIndex: number;
  text: string;
  embedding: number[];
  keywords: string[];
}

// LanceDB table row shape (vector field required for ANN search)
interface LanceRow {
  id: string;
  documentId: string;
  knowledgeBaseId: string;
  chunkIndex: number;
  text: string;
  vector?: number[];
  keywords: string; // JSON-serialized string[]
}

// Singleton connection, lazily initialized
let _db: lancedb.Connection | null = null;

async function getDb(): Promise<lancedb.Connection> {
  if (!_db) {
    _db = await lancedb.connect(getRagVectorsDir());
  }
  return _db;
}

function toRow(chunk: StoredChunk): LanceRow {
  return {
    id: chunk.id,
    documentId: chunk.documentId,
    knowledgeBaseId: chunk.knowledgeBaseId,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
    ...(chunk.embedding.length && { vector: chunk.embedding }),
    keywords: JSON.stringify(chunk.keywords),
  };
}

function fromRow(row: LanceRow): StoredChunk {
  return {
    id: row.id,
    documentId: row.documentId,
    knowledgeBaseId: row.knowledgeBaseId,
    chunkIndex: row.chunkIndex,
    text: row.text,
    embedding: Array.from(row.vector ?? []),
    keywords: (() => {
      try {
        return JSON.parse(row.keywords) as string[];
      } catch {
        return [];
      }
    })(),
  };
}

export async function appendChunks(
  kbId: string,
  newChunks: StoredChunk[],
): Promise<void> {
  if (newChunks.length === 0) return;
  const db = await getDb();
  const rows = newChunks.map(toRow) as unknown as Record<string, unknown>[];
  const names = await db.tableNames();
  if (names.includes(kbId)) {
    const tbl = await db.openTable(kbId);
    await tbl.add(rows);
  } else {
    try {
      await db.createTable(kbId, rows);
    } catch (error) {
      // Concurrent uploads may both try to create the first table.
      if (!(await db.tableNames()).includes(kbId)) throw error;
      await (await db.openTable(kbId)).add(rows);
    }
  }
}

async function kbTables(kbId: string) {
  const db = await getDb();
  return (await db.tableNames()).filter(name => name === kbId || name.startsWith(kbId + "__"));
}

export async function removeDocumentChunks(kbId: string, documentId: string): Promise<void> {
  const db = await getDb();
  for (const name of await kbTables(kbId)) {
    const table = await db.openTable(name);
    await table.delete("`documentId` = '" + documentId.replace(/'/g, "''") + "'");
  }
}

export async function deleteKbVectors(kbId: string): Promise<void> {
  const db = await getDb();
  for (const name of await kbTables(kbId)) await db.dropTable(name);
}

export async function getKbChunkCount(kbId: string): Promise<number> {
  const db = await getDb();
  let count = 0;
  for (const name of await kbTables(kbId)) count += await (await db.openTable(name)).countRows();
  return count;
}

export async function* textChunks(name: string, ids: string[]) {
  const db = await getDb();
  if (!ids.length || !(await db.tableNames()).includes(name)) return;
  const table = await db.openTable(name);
  const rows = table.query().select(["id", "documentId", "text"])
    .where("`documentId` IN (" + ids.map(id => "'" + id.replace(/'/g, "''") + "'").join(",") + ")");
  for await (const batch of rows) {
    for (const row of batch) yield { id: String(row.id), documentId: String(row.documentId), text: String(row.text) };
  }
}

export async function getDocumentChunkCount(kbId: string, indexId: string): Promise<number> {
  const db = await getDb();
  const table = await db.openTable(kbId);
  return table.countRows("`documentId` = '" + indexId.replace(/'/g, "''") + "'");
}

export async function similaritySearch(
  kbId: string,
  queryEmbedding: number[],
  topK = 6,
  filterDocIds?: string[],
): Promise<Array<StoredChunk & { score: number }>> {
  const db = await getDb();
  const names = await db.tableNames();
  if (!names.includes(kbId)) return [];

  const tbl = await db.openTable(kbId);
  const totalRows = await tbl.countRows();
  if (totalRows === 0) return [];

  let query = tbl
    .vectorSearch(queryEmbedding)
    .distanceType("cosine")
    .limit(topK);

  if (filterDocIds) {
    if (!filterDocIds.length) return [];
    query = query.where("`documentId` IN (" + filterDocIds.map(id => `'${id.replace(/'/g, "''")}'`).join(',') + ")");
  }

  const results = await query.toArray();

  let chunks = results.map((row) => {
    const chunk = fromRow(row as unknown as LanceRow);
    // _distance is cosine distance (0 = identical, 2 = opposite); convert to similarity [0, 1]
    const dist: number = (row as Record<string, number>)["_distance"] ?? 1;
    const score = Math.max(0, 1 - dist);
    return { ...chunk, score };
  });

  if (filterDocIds) {
    const allowed = new Set(filterDocIds);
    chunks = chunks.filter((chunk) => allowed.has(chunk.documentId));
    return chunks.slice(0, topK);
  }

  return chunks;
}
