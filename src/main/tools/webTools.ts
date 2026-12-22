import { tool, type DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import { currentToolSignal, fetchWithToolSignal as fetch } from '../runtime/toolContext';
import { extractReportImages } from '../runtime/reportImages';
import { requestReportImage } from '../runtime/reportImageRequest';

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function stripHtml(text: string): string {
  return normalizeText(
    text
      .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, " ")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">"),
  );
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function stripCdata(text: string): string {
  return text.replace(/^<!\[CDATA\[|\]\]>$/g, "");
}

function enhanceSearchQuery(query: string): string {
  const normalized = query.trim();
  if (/(今年|最近|最新|目前|当前|现在)/.test(normalized) && !/20\d{2}/.test(normalized)) return `${normalized} ${new Date().getFullYear()}年`;
  return normalized;
}
/** Reject wholly unrelated provider results without hard-coding industries or source sites. */
export function filterRelevantSearchResults(result: string, query: string): string {
  const terms = new Set<string>();
  for (const word of query.toLowerCase().match(/[a-z]{3,}/g) ?? []) if (!['the', 'and', 'for', 'site', 'com', 'www', 'http', 'https'].includes(word)) terms.add(word);
  const topic = query.replace(/\d{4}年?|\d{1,2}[月日号]|近[一二两三四五六七八九十\d]+个?月|中国|国内|全国|最近|近期|最新|目前|当前|现在|今年|信息|查询|情况|相关|什么|怎么|发布|新品|整理|收集|参数和图片/g, ' ');
  for (const word of topic.match(/[\u4e00-\u9fff]{2,}/g) ?? []) for (let index = 0; index < word.length - 1; index++) {
    const term = word.slice(index, index + 2);
    terms.add(term);
  }
  const blocks = result.split(/\n\n(?=\d+\.)/);
  const entries = blocks.slice(1).filter(block => {
    const [title, , ...snippet] = block.split('\n');
    const lower = [title, ...snippet].join(' ').toLowerCase();
    return !terms.size || [...terms].some(term => lower.includes(term));
  });
  if (!entries.length) throw new Error('搜索结果与关键词不符，未作为事实依据返回');
  return [blocks[0], ...entries].join('\n\n');
}

async function searchWithDuckDuckGo(
  query: string,
  limit: number,
): Promise<string> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      "user-agent": "Mozilla/5.0",
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`DuckDuckGo HTTP ${res.status}`);
  }

  const html = await res.text();
  const matches = [
    ...html.matchAll(
      /<a\b(?=[^>]*\sclass=["'][^"']*\bresult__a\b)[^>]*\shref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    ),
  ];

  if (matches.length === 0) {
    throw new Error("DuckDuckGo 未返回可解析结果");
  }

  const results = matches.slice(0, limit).map((match, index) => {
    const rawUrl = decodeHtmlEntities(match[1]);
    const title = stripHtml(match[2]);
    const decodedUrl = (() => {
      try {
        const parsed = new URL(rawUrl, "https://html.duckduckgo.com");
        return parsed.searchParams.get("uddg") || parsed.href;
      } catch {
        return rawUrl;
      }
    })();

    return `${index + 1}. ${title}\n${decodedUrl}`;
  });

  return `搜索关键词: ${query}\n\n${results.join("\n\n")}`;
}

async function searchWithBing(query: string, limit: number): Promise<string> {
  const url = `https://www.bing.com/search?format=rss&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      "user-agent": "Mozilla/5.0",
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`Bing HTTP ${res.status}`);
  }

  const xml = await res.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .slice(0, limit)
    .map((match, index) => {
      const item = match[1];
      const title = normalizeText(
        decodeHtmlEntities(
          stripCdata(
            (item.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "").trim(),
          ),
        ),
      );
      const link = decodeHtmlEntities(
        (item.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "").trim(),
      );
      const description = normalizeText(
        decodeHtmlEntities(
          stripHtml(
            stripCdata(
              (
                item.match(/<description>([\s\S]*?)<\/description>/)?.[1] || ""
              ).trim(),
            ),
          ),
        ),
      );

      return title
        ? `${index + 1}. ${title}\n${link}${description ? `\n${description}` : ""}`
        : null;
    })
    .filter((entry): entry is string => Boolean(entry));

  if (items.length === 0) {
    throw new Error("Bing 未返回可解析结果");
  }

  return `搜索关键词: ${query}\n\n${items.join("\n\n")}`;
}

async function searchWith360(query: string, limit: number): Promise<string> {
  const response = await fetch(`https://www.so.com/s?q=${encodeURIComponent(query)}`, {
    headers: { 'user-agent': 'Mozilla/5.0', 'accept-language': 'zh-CN,zh;q=0.9' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`360 搜索 HTTP ${response.status}`);
  const html = await response.text();
  const results = new Map<string, string>();
  for (const [, heading] of html.matchAll(/<h3\b[^>]*\sclass=["'][^"']*\bres-title\b[^"']*["'][^>]*>([\s\S]*?)<\/h3>/gi)) {
    // The direct result URL avoids encrypted search redirects and search-generated summaries.
    const anchor = heading.match(/<a\b[^>]*\sdata-mdurl=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const url = decodeHtmlEntities(anchor[1]);
    const title = stripHtml(anchor[2].replace(/<\/?em\b[^>]*>/gi, ''));
    if (!/^https?:\/\/[^\s]+$/i.test(url) || !title || results.has(url)) continue;
    results.set(url, title);
    if (results.size === limit) break;
  }
  if (!results.size) throw new Error('360 搜索未返回可解析的原文链接');
  return `搜索关键词: ${query}\n\n${[...results].map(([url, title], index) => `${index + 1}. ${title}\n${url}`).join('\n\n')}`;
}

export const webSearchTool = tool(
  async ({ query, maxResults }) => {
    const limit = Math.min(Math.max(maxResults ?? 5, 1), 10);
    const originalQuery = query.trim();
    const effectiveQuery = enhanceSearchQuery(originalQuery);

    const failures: string[] = [];
    const providers = [['DuckDuckGo', searchWithDuckDuckGo], ['Bing', searchWithBing]] as const;
    const searches = /[\u4e00-\u9fff]/.test(originalQuery) ? [['360 搜索', searchWith360] as const, ...providers] : providers;
    for (const [name, search] of searches) {
      try { return filterRelevantSearchResults(await search(effectiveQuery, 20), originalQuery).split(/\n\n(?=\d+\.)/).slice(0, limit + 1).join('\n\n'); }
      catch (error) { failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    return `联网搜索失败: ${failures.join('；')}。请调整关键词或提供可访问的原文来源，不要将失败结果当作资料。`;
  },
  {
    name: "web_search",
    description: "联网搜索公开网页信息，返回若干条搜索结果标题和链接。",
    schema: z.object({
      query: z.string().describe("搜索关键词"),
      maxResults: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .describe("返回结果条数，默认 5"),
    }),
  },
);

async function fetchPublicPage(url: string, headers: Record<string, string>, signal: AbortSignal) {
  for (let redirect = 0; redirect <= 3; redirect++) {
    const response = await requestReportImage(url, headers, signal);
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || redirect === 3) throw new Error('网页重定向过多');
    url = new URL(location, url).href;
  }
  throw new Error('网页重定向过多');
}

export const fetchUrlTool = tool(
  async ({ url, maxLength, publicOnly }) => {
    const limit = Math.min(Math.max(maxLength ?? 4000, 500), 12000);
    try {
      const headers = { 'user-agent': 'Mozilla/5.0' };
      const deadline = AbortSignal.timeout(30000);
      const toolSignal = publicOnly ? currentToolSignal() : undefined;
      const page = publicOnly ? await fetchPublicPage(url, headers, toolSignal ? AbortSignal.any([deadline, toolSignal]) : deadline) : undefined;
      const res = page?.response ?? await fetch(url, { headers, signal: deadline });
      const sourceUrl = page?.url || res.url || url;

      if (!res.ok) {
        return `网页抓取失败: HTTP ${res.status}`;
      }

      const html = await res.text();
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch
        ? normalizeText(decodeHtmlEntities(stripHtml(titleMatch[1])))
        : "无标题";

      const articleMatch = html.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/i);
      const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      const bodyText = normalizeText(decodeHtmlEntities(stripHtml(articleMatch?.[2] || bodyMatch?.[1] || html)));

      if (!bodyText) {
        return `网页标题: ${title}\n链接: ${sourceUrl}\n\n未提取到正文内容`;
      }

      const excerpt = bodyText.slice(0, limit);
      const truncated =
        bodyText.length > excerpt.length ? "\n\n[内容已截断]" : "";

      const images = extractReportImages(html, sourceUrl);
      const imageInfo = images.length ? `\n图片候选: ${JSON.stringify(images)}\n图片候选仅供核对图意，不能仅凭所在页面认定其与某个对象对应。` : '';
      return `网页标题: ${title}\n链接: ${sourceUrl}${imageInfo}\n\n正文:\n${excerpt}${truncated}`;
    } catch (e: any) {
      return `网页抓取失败: ${e.message}`;
    }
  },
  {
    name: "fetch_url",
    description: "抓取指定网页，返回标题、正文摘要及带来源页面的图片候选；图片需核对图意后选用。",
    schema: z.object({
      url: z.string().url().describe("要抓取的网页链接"),
      publicOnly: z.boolean().optional(),
      maxLength: z
        .number()
        .int()
        .min(500)
        .max(12000)
        .optional()
        .describe("返回正文最大长度，默认 4000"),
    }),
  },
);

export const webTools: DynamicStructuredTool[] = [
  webSearchTool,
  fetchUrlTool,
];
