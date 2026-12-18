import type { SearchRows } from './runtime/maintenanceClient'
import { listConversations, searchMessages } from './storage';

export type ConversationSearchHit = {
  conversationId: string;
  messageId: string | null;
  title: string;
  projectId: string | null;
  role: 'user' | 'assistant' | null;
  snippet: string;
  updatedAt: number;
};

export async function searchConversations(query: string, cancelled = () => false,
  read?: (terms: string[], cancelled: () => boolean) => Promise<SearchRows>): Promise<{ results: ConversationSearchHit[]; hasMore: boolean }> {
  if (typeof query !== 'string' || query.length > 256) throw new Error('搜索关键词不能超过 256 个字符。');
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return { results: [], hasMore: false };
  const matches = (text: string) => { const lower = text.toLowerCase(); return terms.every(term => lower.includes(term)); };
  const excerpt = (text: string) => {
    const compact = text.replace(/\s+/g, ' ').trim();
    const first = Math.max(0, Math.min(...terms.map(term => compact.toLowerCase().indexOf(term)).filter(index => index >= 0)));
    const start = Number.isFinite(first) ? Math.max(0, first - 45) : 0;
    return `${start ? '…' : ''}${compact.slice(start, start + 180)}${compact.length > start + 180 ? '…' : ''}`;
  };
  const results: ConversationSearchHit[] = [];
  if (cancelled()) return { results, hasMore: false };
  const { hits, metas } = read ? await read(terms, cancelled) : { hits: searchMessages(terms), metas: listConversations() };
  let cursor = 0;
  for (const conversation of metas) {
    if (cancelled()) return { results: [], hasMore: false };
    let found = false;
    while (hits[cursor]?.chat === conversation.id) {
      const message = hits[cursor++];
      const content = message.content;
      if (results.length === 100) return { results, hasMore: true };
      results.push({ conversationId: conversation.id, messageId: message.id, title: conversation.title, projectId: conversation.projectId ?? null, role: message.role, snippet: excerpt(content), updatedAt: conversation.updatedAt });
      found = true;
    }
    if (!found && matches(conversation.title)) {
      if (results.length === 100) return { results, hasMore: true };
      results.push({ conversationId: conversation.id, messageId: null, title: conversation.title, projectId: conversation.projectId ?? null, role: null, snippet: '对话标题匹配', updatedAt: conversation.updatedAt });
    }
  }
  return { results, hasMore: false };
}
