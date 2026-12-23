import { configuredEmbeddings } from "./ragEmbeddings";
import { similaritySearch, textChunks } from "./ragStore";
import { listDocuments, getKnowledgeBase } from "./ragRepository";
import { buildQueryTokens, keywordScore } from "./ragKeywords";

export interface RetrievedChunk {
  documentId: string;
  chunkId: string;
  version: string;
  index: number;
  source: string;
  kbName: string;
  originalPath?: string;
  updatedAt?: number;
  content: string;
  score: number;
}

const MIN_RELEVANCE_SCORE = 0.6;

export async function retrieveFromKbs(
  kbIds: string[],
  query: string,
  topK = 6,
  minScore = MIN_RELEVANCE_SCORE,
): Promise<RetrievedChunk[]> {
  const queryTokens = buildQueryTokens(query);
  const wantsOverview =
    /总结|概括|概述|全文|内容|讲了什么|说了什么|主要内容|描述|介绍|分析一下|看一看|看看/i.test(
      query,
    );

  const results: Omit<RetrievedChunk, 'index'>[] = [];

  const embeddings = configuredEmbeddings();
  let queryVector: number[] | null | undefined;
  for (const kbId of kbIds) {
    const kb = getKnowledgeBase(kbId);
    if (!kb) continue;
    const docs = new Map(listDocuments(kbId)
      .filter(doc => doc.status === "ready" || doc.activeIndexId || doc.chunkCount > 0)
      .map(doc => [doc.activeIndexId ?? doc.id, doc]));
    const groups = new Map<string, string[]>();
    for (const [id, doc] of docs) {
      const key = doc.indexKey ?? "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(id);
    }
    for (const [key, ids] of groups) {
      const table = key ? kbId + "__" + key : kbId;
      const add = (hit: { documentId: string; id: string; text: string }, score: number) => {
        const doc = docs.get(hit.documentId);
        if (!doc || score < minScore || score <= 0) return;
        results.push({
          documentId: doc.id, chunkId: hit.id, version: hit.documentId,
          originalPath: doc.originalPath, updatedAt: doc.updatedAt,
          kbName: kb.name, source: doc.fileName, content: hit.text, score,
        });
      };
      if (embeddings && embeddings.key === key) {
        if (queryVector === undefined) {
          queryVector = await embeddings.embed([query]).then(rows => rows[0]).catch(() => null);
        }
        if (queryVector) {
          const hits = await similaritySearch(table, queryVector, topK * (wantsOverview ? 3 : 2), ids)
            .catch(() => null);
          if (hits?.length) {
            for (const hit of hits) add(hit, hit.score * 0.7 + keywordScore(hit.text, queryTokens) * 0.3);
            continue;
          }
        }
      }
      // Read only active text columns, including pre-upgrade indexes and offline providers.
      for await (const hit of textChunks(table, ids)) {
        const fraction = keywordScore(hit.text, queryTokens);
        // A partial term match in a long natural-language question is still useful.
        add(hit, fraction ? 0.6 + 0.4 * fraction : wantsOverview ? 0.6 : 0);
      }
    }
  }

  results.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const relevant = results.filter(item => {
    const key = item.documentId + ":" + item.content;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return relevant.slice(0, topK).map((item, index) => ({
    documentId: item.documentId,
    chunkId: item.chunkId,
    version: item.version,
    index: index + 1,
    source: item.source,
    kbName: item.kbName,
    originalPath: item.originalPath,
    updatedAt: item.updatedAt,
    content: item.content,
    score: item.score,
  }));
}
