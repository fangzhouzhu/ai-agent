import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { buildQueryTokens, keywordScore } from "./ragKeywords";
import { RecursiveCharacterTextSplitter } from "langchain/text_splitter";
import mammoth from "mammoth";
import pdf from "pdf-parse";

export interface RagFileMeta {
  id: string;
  name: string;
  path: string;
  chunks: number;
  uploadedAt: number;
}

type RagEntry = RagFileMeta & {
  digest: string;
  docs: Array<{
    pageContent: string;
    metadata: Record<string, unknown>;
  }>;
};

const ragEntries = new Map<string, RagEntry>();

function normalizeText(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
}

async function extractTextFromFile(filePath: string): Promise<string> {
  const ext = extname(filePath).toLowerCase();

  if (ext === ".pdf") {
    const buffer = await readFile(filePath);
    const result = await pdf(buffer);
    return normalizeText(result.text || "");
  }

  if (ext === ".docx") {
    const result = await mammoth.extractRawText({ path: filePath });
    return normalizeText(result.value || "");
  }

  const content = await readFile(filePath, "utf-8");
  return normalizeText(content);
}

function toMeta(entry: RagEntry): RagFileMeta {
  return {
    id: entry.id,
    name: entry.name,
    path: entry.path,
    chunks: entry.chunks,
    uploadedAt: entry.uploadedAt,
  };
}

export async function ingestFile(filePath: string): Promise<RagFileMeta> {
  const text = await extractTextFromFile(filePath);
  const digest = createHash("sha256").update(text).digest("hex");
  const existing = [...ragEntries.values()].find(
    (item) => item.path === filePath && item.digest === digest,
  );
  if (existing) {
    return toMeta(existing);
  }

  if (!text) {
    throw new Error("未能提取文字，请检查文档内容");
  }

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 900,
    chunkOverlap: 0,
  });

  const docs = await splitter.createDocuments(
    [text],
    [
      {
        source: filePath,
        sourceName: basename(filePath),
      },
    ],
  );

  const documentId = randomUUID();
  docs.forEach((doc, index) => { doc.metadata.documentId = documentId; doc.metadata.chunkId = `${documentId}:${index}`; doc.metadata.version = documentId; });

  const entry: RagEntry = {
    id: documentId,
    digest,
    name: basename(filePath),
    path: filePath,
    chunks: docs.length,
    uploadedAt: Date.now(),
    docs: docs.map((doc) => ({
      pageContent: doc.pageContent,
      metadata: doc.metadata as Record<string, unknown>,
    })),
  };

  ragEntries.set(entry.id, entry);
  return toMeta(entry);
}

async function resolveFileIds(filePaths: string[]): Promise<string[]> {
  const ids: string[] = [];

  for (const filePath of filePaths) {
    const meta = await ingestFile(filePath);
    ids.push(meta.id);
  }

  return ids;
}

export async function ingestFiles(filePaths: string[]): Promise<RagFileMeta[]> {
  const results: RagFileMeta[] = [];

  for (const filePath of filePaths) {
    results.push(await ingestFile(filePath));
  }

  return results;
}

export function listRagFiles(): RagFileMeta[] {
  return [...ragEntries.values()]
    .sort((a, b) => b.uploadedAt - a.uploadedAt)
    .map(toMeta);
}

export function removeRagFile(id: string): boolean {
  return ragEntries.delete(id);
}

export async function retrieveRelevantChunks(fileIds: string[], query: string) {
  const entries = [...new Set(fileIds)].map(id => ragEntries.get(id)).filter(entry => !!entry);
  const tokens = buildQueryTokens(query);
  // Include complete attachments when possible. Share the remaining context across large files.
  let remaining = 48000;
  const selected: RagEntry["docs"] = [];
  const size = (entry: RagEntry) => entry.docs.reduce((n, d) => n + d.pageContent.length, 0);
  const ordered = [...entries].sort((a, b) => size(a) - size(b));
  for (const [i, entry] of ordered.entries()) {
    const budget = Math.floor(remaining / (ordered.length - i));
    if (size(entry) <= budget) {
      selected.push(...entry.docs);
      remaining -= size(entry);
      continue;
    }
    const ranked = entry.docs.map((doc, index) => ({
      doc, index, score: keywordScore(doc.pageContent, tokens),
    })).sort((a, b) => b.score - a.score);
    const count = Math.max(1, Math.floor(budget / 900));
    const excerpts = ranked[0].score
      ? ranked.slice(0, count).sort((a, b) => a.index - b.index)
      : Array.from({ length: count }, (_, j) => ranked[Math.round(j * (ranked.length - 1) / Math.max(1, count - 1))]);
    for (const { doc } of excerpts) {
      const text = doc.pageContent.slice(0, budget);
      selected.push({ ...doc, pageContent: "（长文档节选）" + text });
      remaining -= text.length;
    }
  }
  return selected.map((doc, index) => ({
    index: index + 1,
    source: String(
      doc.metadata.sourceName || doc.metadata.source || "未知来源",
    ),
    content: doc.pageContent,
    documentId: String(doc.metadata.documentId),
    chunkId: String(doc.metadata.chunkId),
    version: String(doc.metadata.version),
  }));
}

export async function retrieveRelevantChunksByPaths(
  filePaths: string[],
  query: string,
) {
  const uniquePaths = Array.from(
    new Set(filePaths.map((item) => item.trim()).filter(Boolean)),
  );
  if (uniquePaths.length === 0) return [];

  const fileIds = await resolveFileIds(uniquePaths);
  return retrieveRelevantChunks(fileIds, query);
}
