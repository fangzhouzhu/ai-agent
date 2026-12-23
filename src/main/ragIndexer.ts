import { putObject } from './database/attachments'
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "path";
import * as fs from "fs";
import { configuredEmbeddings } from "./ragEmbeddings";
import { RecursiveCharacterTextSplitter } from "langchain/text_splitter";
import mammoth from "mammoth";
import pdf from "pdf-parse";
import { BrowserWindow } from "electron";
import {
  type KbDocument,
  addDocument,
  updateDocument,
  removeDocument,
  listDocuments,
  recalcKbStats,
  getKnowledgeBase,
  getDocument,
} from "./ragRepository";
import { appendChunks, removeDocumentChunks, getDocumentChunkCount } from "./ragStore";
import { getRagFilesDir } from "./storage";

const indexingJobs = new Map<string, Promise<void>>();
const deletingDocuments = new Set<string>();

function startIndex(doc: KbDocument, size: number, overlap: number): Promise<void> {
  if (deletingDocuments.has(doc.id)) return Promise.reject(new Error('文档正在删除'));
  const existing = indexingJobs.get(doc.id);
  if (existing) return existing;
  const job = indexDocumentAsync(doc, size, overlap).catch(error => {
    if (!deletingDocuments.has(doc.id) && getDocument(doc.id)) {
      updateDocument(doc.id, { status: doc.activeIndexId || doc.chunkCount > 0 ? 'ready' : 'failed', buildingIndexId: undefined, errorMessage: String(error) });
      sendProgress({ docId: doc.id, kbId: doc.knowledgeBaseId, status: 'failed', message: String(error) });
    }
    throw error;
  }).finally(() => indexingJobs.delete(doc.id));
  indexingJobs.set(doc.id, job);
  return job;
}

function sendProgress(data: {
  docId: string;
  kbId: string;
  status: string;
  message: string;
  progress?: number;
}): void {
  BrowserWindow.getAllWindows().forEach((w) => {
    if (!w.isDestroyed()) {
      w.webContents.send("kb:indexing-progress", data);
    }
  });
}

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

function extractKeywords(text: string): string[] {
  const stopWords = new Set([
    "的",
    "了",
    "和",
    "是",
    "在",
    "有",
    "为",
    "与",
    "到",
    "以",
    "对",
    "from",
    "the",
    "a",
    "an",
    "and",
    "or",
    "of",
    "in",
    "to",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "that",
    "this",
  ]);
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(
          /[\s，。！？；：""''（）[\]{}<>/\\|+\-=~`@#$%^&*,.!?;:"'()\n\t]+/,
        )
        .filter((w) => w.length > 1 && !stopWords.has(w))
        .slice(0, 20),
    ),
  ];
}

function sourceKey(file: string) {
  const absolute = resolve(file);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

export async function ingestDocumentToKb(
  kbId: string,
  filePath: string,
  confirmConflict?: (existing: KbDocument, sameSource: boolean) => Promise<boolean>,
): Promise<KbDocument> {
  const kb = getKnowledgeBase(kbId);
  if (!kb) throw new Error(`知识库不存在: ${kbId}`);

  const bytes = await readFile(filePath);
  const hash = createHash('sha256').update(bytes).digest('hex');

  const fileName = basename(filePath);
  const docs = listDocuments(kbId);
  const sources = docs.filter(d => d.originalPath && sourceKey(d.originalPath) === sourceKey(filePath));
  if (sources.length > 1) throw new Error('该源文件有多个历史版本，请先核对并移除过期版本。');
  const source = sources[0];
  if (source?.hash === hash && source.status !== 'failed') return source;
  const duplicate = docs.find(d => d.hash === hash);
  if (!source && duplicate) return duplicate;
  const conflict = source ?? docs.find(d => d.fileName.toLowerCase() === fileName.toLowerCase());
  if (conflict && confirmConflict) {
    if (!await confirmConflict(conflict, Boolean(source))) return conflict;
    if (!getKnowledgeBase(kbId) || getDocument(conflict.id)?.hash !== conflict.hash ||
        listDocuments(kbId).some(d => d.id !== source?.id && d.originalPath && sourceKey(d.originalPath) === sourceKey(filePath)))
      throw new Error('文档已变化，请重新选择。');
  }
  if (source && (indexingJobs.has(source.id) || deletingDocuments.has(source.id))) throw new Error('原文档正在处理，请稍后重新添加。');
  const { path: storedPath } = putObject(getRagFilesDir(), bytes, extname(filePath).slice(1) || 'bin', hash);
  if (source) {
    // Stage the new snapshot and switch both source metadata and active generation together.
    await startIndex({ ...source, hash, storedPath, size: bytes.length }, kb.chunkSize, kb.chunkOverlap);
    const updated = getDocument(source.id);
    if (!updated) throw new Error('更新已取消，文档已移除。');
    return updated;
  }
  const docId = randomUUID();
  const now = Date.now();

  const doc: KbDocument = {
    id: docId,
    knowledgeBaseId: kbId,
    fileName,
    originalPath: filePath,
    storedPath,
    hash,
    size: bytes.length,
    status: "pending",
    chunkCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  addDocument(doc);
  recalcKbStats(kbId);

  // Async indexing — errors are caught and persisted to document status
  startIndex(
    doc,
    kb.chunkSize,
    kb.chunkOverlap,
  ).catch((err) => {
    console.error("Indexing error:", err);
    recalcKbStats(kbId);
    sendProgress({ docId, kbId, status: "failed", message: String(err) });
  });

  return doc;
}

async function indexDocumentAsync(
  doc: KbDocument,
  chunkSize: number,
  chunkOverlap: number,
): Promise<void> {
  const { id: docId, knowledgeBaseId: kbId } = doc;
  const indexId = randomUUID();
  const ensureCurrent = () => {
    if (deletingDocuments.has(docId) || !getDocument(docId) || !getKnowledgeBase(kbId)) throw new Error('索引已取消：文档或知识库已删除');
  };
  updateDocument(docId, { buildingIndexId: indexId, errorMessage: undefined });
  if (doc.buildingIndexId && doc.buildingIndexId !== doc.activeIndexId) {
    await removeDocumentChunks(kbId, doc.buildingIndexId);
  }

  // 1. Parse
  sendProgress({
    docId,
    kbId,
    status: "parsing",
    message: `正在解析 ${doc.fileName}...`,
  });
  updateDocument(docId, { status: "parsing" });

  const text = await extractTextFromFile(doc.storedPath);
  if (!text) throw new Error("文件内容为空，无法建立索引");

  // 2. Chunk
  sendProgress({
    docId,
    kbId,
    status: "chunking",
    message: `正在切片 ${doc.fileName}...`,
  });
  updateDocument(docId, { status: "chunking" });

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
  });
  const docs = await splitter.createDocuments(
    [text],
    [{ source: doc.originalPath, sourceName: doc.fileName, docId, kbId }],
  );

  // 3. Embed in batches
  sendProgress({
    docId,
    kbId,
    status: "embedding",
    message: `正在建立索引 ${doc.fileName}（共 ${docs.length} 片）...`,
    progress: 0,
  });
  updateDocument(docId, { status: "embedding" });

  let embeddings = configuredEmbeddings();
  const batchSize = 10;
  const storedChunks: import("./ragStore").StoredChunk[] = [];
  let fallback = false;
  for (let i = 0; i < docs.length; i += batchSize) {
    const batch = docs.slice(i, i + batchSize);
    let vectors: number[][] = [];
    if (embeddings) {
      try {
        vectors = await embeddings.embed(batch.map(c => c.pageContent));
        if (i && storedChunks[0].embedding.length !== vectors[0].length) throw new Error("向量维度变化");
      } catch {
        // Never mix vectors and keyword-only rows in a generation.
        fallback = true;
        embeddings = null;
        vectors = [];
        for (const chunk of storedChunks) chunk.embedding = [];
      }
    }
    ensureCurrent();

    for (let j = 0; j < batch.length; j++) {
      storedChunks.push({
        id: randomUUID(),
        documentId: indexId,
        knowledgeBaseId: kbId,
        chunkIndex: i + j,
        text: batch[j].pageContent,
        embedding: vectors[j] ?? [],
        keywords: extractKeywords(batch[j].pageContent),
      });
    }

    const progress = Math.round(((i + batch.length) / docs.length) * 100);
    sendProgress({
      docId,
      kbId,
      status: "embedding",
      message: `索引中... ${progress}%`,
      progress,
    });
  }

  // 4. Persist
  ensureCurrent();
  try {
    const indexKey = embeddings?.key ?? "keyword";
    const table = kbId + "__" + indexKey;
    await appendChunks(table, storedChunks);
    if (!storedChunks.length || await getDocumentChunkCount(table, indexId) !== storedChunks.length) throw new Error('新索引写入校验失败，旧索引已保留。');
    ensureCurrent();
    updateDocument(docId, { hash: doc.hash, storedPath: doc.storedPath, size: doc.size, status: "ready", chunkCount: storedChunks.length, activeIndexId: indexId, indexKey, previousIndexId: doc.activeIndexId ?? (doc.chunkCount > 0 ? doc.id : undefined), buildingIndexId: undefined, errorMessage: undefined });
  } catch (error) {
    await removeDocumentChunks(kbId, indexId).catch(() => {});
    throw error;
  }
  // Retain one previous generation for metadata backup recovery.
  if (doc.previousIndexId) await removeDocumentChunks(kbId, doc.previousIndexId).catch(() => {});
  recalcKbStats(kbId);

  sendProgress({
    docId,
    kbId,
    status: "ready",
    message: fallback ? "向量服务不可用，已建立关键词索引" : `${doc.fileName} 已完成索引`,
    progress: 100,
  });
}

export async function removeDocumentFromKb(docId: string): Promise<void> {
  const doc = listDocuments().find((d) => d.id === docId);
  if (!doc) return;

  deletingDocuments.add(docId);
  try {
  await indexingJobs.get(docId)?.catch(() => {});
  const latest = getDocument(docId) ?? doc;
  for (const id of new Set([docId, latest.activeIndexId, latest.previousIndexId, latest.buildingIndexId].filter((id): id is string => Boolean(id)))) {
    await removeDocumentChunks(doc.knowledgeBaseId, id);
  }

  removeDocument(docId);
  const managed = join(getRagFilesDir(), basename(doc.storedPath));
  if (managed === doc.storedPath && !listDocuments().some(other => other.storedPath === managed)) {
    fs.rmSync(managed, { force: true });
  }
  recalcKbStats(doc.knowledgeBaseId);
  } finally { deletingDocuments.delete(docId); }
}

export async function rebuildDocumentIndex(docId: string): Promise<void> {
  const doc = listDocuments().find((d) => d.id === docId);
  if (!doc) throw new Error(`文档不存在: ${docId}`);

  const kb = getKnowledgeBase(doc.knowledgeBaseId);
  if (!kb) throw new Error(`知识库不存在: ${doc.knowledgeBaseId}`);

  await startIndex(
    doc,
    kb.chunkSize,
    kb.chunkOverlap,
  );
}
