import { createHash } from "node:crypto";
import { getModelSettings } from "./storage";

export function configuredEmbeddings() {
  const settings = getModelSettings();
  const config = settings.retrieval;
  const model = config?.model?.trim();
  if (!model || !config || config.provider === "keyword") return null;
  const local = config.provider === "ollama";
  const profile = settings.onlineProfiles?.find(p => p.id === config.profileId);
  if (local) {
    if (settings.localEnabled === false || settings.localDisabledModels?.some(
      name => name.replace(/:latest$/, "") === model.replace(/:latest$/, ""),
    )) return null;
  } else if (config.provider !== "online" || !profile?.apiKey?.trim() ||
    profile.enabled === false || profile.disabledModels?.includes(model)) return null;

  const base = local ? "http://localhost:11434" : profile?.baseUrl?.trim().replace(/\/+$/, "");
  if (!base || !/^https?:\/\//i.test(base)) return null;
  const key = createHash("sha256").update(JSON.stringify([base, model, local ? null : config.profileId])).digest("hex");
  return {
    key,
    async embed(input: string[]): Promise<number[][]> {
      const response = await fetch(base + (local ? "/api/embed" : "/embeddings"), {
        method: "POST", redirect: "error",
        headers: {
          "Content-Type": "application/json",
          ...(!local && { Authorization: "Bearer " + profile?.apiKey.trim() }),
        },
        body: JSON.stringify({ model, input }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error("向量服务返回 HTTP " + response.status);
      const body = await response.json() as {
        embeddings?: number[][];
        data?: { index?: number; embedding: number[] }[];
      };
      const vectors = local ? body.embeddings : body.data
        ?.sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        .map((row, i) => {
          if (row.index !== undefined && row.index !== i) throw new Error("向量顺序无效");
          return row.embedding;
        });
      if (!Array.isArray(vectors) || vectors.length !== input.length ||
        vectors.some(v => !Array.isArray(v) || !v.length || v.length !== vectors[0].length ||
          !v.every(Number.isFinite) || !v.some(n => n !== 0))) throw new Error("向量数据无效");
      return vectors;
    },
  };
}
