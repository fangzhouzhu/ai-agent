import { tool, type DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import { currentToolSignal, fetchWithToolSignal as fetch } from '../runtime/toolContext';
import { extractReportImages } from '../runtime/reportImages';
import { requestReportImage } from '../runtime/reportImageRequest';

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function normalizeWeatherLocation(raw: string): string {
  return raw
    .trim()
    .replace(/^(查|看|问|帮我查|帮我看|请查一下|请问一下)/, "")
    .replace(/(今天|明天|后天|现在|当前|此刻|实时)+$/g, "")
    .replace(/(天气|气温|温度|下雨|下雪|阴晴|风力|怎么样|如何|多少)+$/g, "")
    .replace(/(的|地区)+$/g, "")
    .trim();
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

const OPEN_METEO_WEATHER_CODES: Record<number, string> = {
  0: "晴天",
  1: "晴间多云",
  2: "部分多云",
  3: "阴天",
  45: "雾",
  48: "冻雾",
  51: "小毛毛雨",
  53: "中毛毛雨",
  55: "大毛毛雨",
  61: "小雨",
  63: "中雨",
  65: "大雨",
  71: "小雪",
  73: "中雪",
  75: "大雪",
  77: "雪粒",
  80: "阵雨",
  81: "中阵雨",
  82: "强阵雨",
  85: "阵雪",
  86: "强阵雪",
  95: "雷暴",
  96: "雷暴伴小冰雹",
  99: "雷暴伴大冰雹",
};

async function fetchWeatherFromWttr(location: string): Promise<string> {
  const url = `https://wttr.in/${encodeURIComponent(location)}?format=j1&lang=zh`;
  const res = await fetch(url, {
    headers: { "user-agent": "curl/8.0" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`wttr.in HTTP ${res.status}`);

  const data = (await res.json()) as {
    current_condition?: Array<{
      temp_C?: string;
      FeelsLikeC?: string;
      humidity?: string;
      windspeedKmph?: string;
      winddir16Point?: string;
      weatherDesc?: Array<{ value?: string }>;
    }>;
    weather?: Array<{
      maxtempC?: string;
      mintempC?: string;
      date?: string;
    }>;
    nearest_area?: Array<{
      areaName?: Array<{ value?: string }>;
    }>;
  };

  const cur = data.current_condition?.[0];
  if (!cur) throw new Error("wttr.in 未返回天气数据");

  const today = data.weather?.[0];
  const lines = [
    `位置: ${location}`,
    `天气: ${cur.weatherDesc?.[0]?.value || "未知"}`,
    `温度: ${cur.temp_C ?? "?"}°C（体感 ${cur.FeelsLikeC ?? "?"}°C）`,
  ];
  if (today?.maxtempC !== undefined && today?.mintempC !== undefined) {
    lines.push(`今日: 最高 ${today.maxtempC}°C / 最低 ${today.mintempC}°C`);
  }
  lines.push(
    `湿度: ${cur.humidity ?? "?"}%`,
    `风速: ${cur.windspeedKmph ?? "?"} km/h ${cur.winddir16Point ?? ""}`,
  );
  return lines.join("\n");
}

async function fetchWeatherFromOpenMeteo(location: string): Promise<string> {
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=zh&format=json`;
  const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(8000) });
  if (!geoRes.ok) throw new Error(`Geocoding HTTP ${geoRes.status}`);

  const geoData = (await geoRes.json()) as {
    results?: Array<{
      latitude: number;
      longitude: number;
      name: string;
      country: string;
    }>;
  };
  const place = geoData.results?.[0];
  if (!place) throw new Error(`未找到城市: ${location}`);

  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code` +
    `&daily=temperature_2m_max,temperature_2m_min` +
    `&timezone=auto&wind_speed_unit=kmh&forecast_days=1`;
  const weatherRes = await fetch(weatherUrl, {
    signal: AbortSignal.timeout(8000),
  });
  if (!weatherRes.ok) throw new Error(`Open-Meteo HTTP ${weatherRes.status}`);

  const weatherData = (await weatherRes.json()) as {
    current?: {
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
      weather_code?: number;
    };
    daily?: {
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
    };
  };
  const cur = weatherData.current;
  if (!cur) throw new Error("未获取到天气数据");

  const desc = OPEN_METEO_WEATHER_CODES[cur.weather_code ?? -1] ?? "未知";
  const maxT = weatherData.daily?.temperature_2m_max?.[0];
  const minT = weatherData.daily?.temperature_2m_min?.[0];
  const lines = [
    `位置: ${place.name}，${place.country}（数值预报模型）`,
    `天气: ${desc}`,
    `温度: ${cur.temperature_2m ?? "?"}°C（体感 ${cur.apparent_temperature ?? "?"}°C）`,
  ];
  if (maxT !== undefined && minT !== undefined) {
    lines.push(`今日: 最高 ${maxT}°C / 最低 ${minT}°C`);
  }
  lines.push(
    `湿度: ${cur.relative_humidity_2m ?? "?"}%`,
    `风速: ${cur.wind_speed_10m ?? "?"} km/h`,
  );
  return lines.join("\n");
}

async function fetchWeatherFallback(location: string): Promise<string> {
  const query = `${location} 今日天气 气温`;
  const result = await searchWithDuckDuckGo(query, 3).catch(() =>
    searchWithBing(query, 3),
  );
  return `[天气 API 不可达，已改用搜索结果]\n${result}`;
}

export const currentWeatherTool = tool(
  async ({ location }) => {
    const normalizedLocation = normalizeWeatherLocation(location) || location;
    // 优先 wttr.in（真实气象站数据）
    try {
      return await fetchWeatherFromWttr(normalizedLocation);
    } catch {
      // 备用 Open-Meteo（数值预报模型，精度稍低）
      try {
        return await fetchWeatherFromOpenMeteo(normalizedLocation);
      } catch {
        // 最终兜底：搜索引擎
        try {
          return await fetchWeatherFallback(normalizedLocation);
        } catch (e: any) {
          return `天气查询失败: ${e.message}`;
        }
      }
    }
  },
  {
    name: "get_weather_current",
    description: "查询指定地点的当前天气情况。",
    schema: z.object({
      location: z.string().describe("地点名称，例如 北京、Shanghai、New York"),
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

export const currencyConvertTool = tool(
  async ({ amount, fromCurrency, toCurrency }) => {
    try {
      const from = fromCurrency.toUpperCase();
      const to = toCurrency.toUpperCase();
      const url = `https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`;
      const res = await fetch(url, {
        headers: {
          "user-agent": "Mozilla/5.0",
        },
      });

      if (!res.ok) {
        return `汇率换算失败: HTTP ${res.status}`;
      }

      const data = (await res.json()) as {
        result?: string;
        base_code?: string;
        time_last_update_utc?: string;
        rates?: Record<string, number>;
      };

      if (data.result !== "success" || !data.rates) {
        return "汇率换算失败: 汇率服务未返回有效数据";
      }

      const rate = data.rates[to];
      if (typeof rate !== "number") {
        return `汇率换算失败: 不支持 ${to} 货币代码`;
      }

      const converted = amount * rate;
      return [
        `金额: ${amount} ${from}`,
        `目标货币: ${to}`,
        `汇率: 1 ${from} = ${rate} ${to}`,
        `结果: ${converted} ${to}`,
        `更新时间: ${data.time_last_update_utc || "未知"}`,
      ].join("\n");
    } catch (e: any) {
      return `汇率换算失败: ${e.message}`;
    }
  },
  {
    name: "currency_convert",
    description: "货币汇率换算工具，支持常见国际货币代码。",
    schema: z.object({
      amount: z.number().describe("要换算的金额"),
      fromCurrency: z.string().describe("原始货币代码，例如 CNY、USD、EUR"),
      toCurrency: z.string().describe("目标货币代码，例如 USD、JPY、HKD"),
    }),
  },
);

export const webTools: DynamicStructuredTool[] = [
  webSearchTool,
  currentWeatherTool,
  fetchUrlTool,
  currencyConvertTool,
];
