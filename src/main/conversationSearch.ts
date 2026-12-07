import { listConversations, loadConversation } from './storage';

export type ConversationSearchHit = {
  conversationId: string;
  messageId: string | null;
  title: string;
  projectId: string | null;
  role: 'user' | 'assistant' | null;
  snippet: string;
  updatedAt: number;
};

export async function searchConversations(query: string, cancelled = () => false): Promise<{ results: ConversationSearchHit[]; hasMore: boolean }> {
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
  let scanned = 0;
  for (const conversation of listConversations()) {
    if (cancelled()) return { results: [], hasMore: false };
    // Only index ordinary conversation filenames, never paths supplied by a damaged index.
    if (!/^[\w-]+$/.test(conversation.id)) continue;
    let found = false;
    const messages = loadConversation(conversation.id);
    if (!Array.isArray(messages)) continue;
    for (const message of messages) {
      if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string') continue;
      const content = message.content.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
      if (!content || !matches(content)) continue;
      if (results.length === 100) return { results, hasMore: true };
      results.push({ conversationId: conversation.id, messageId: message.id, title: conversation.title, projectId: conversation.projectId ?? null, role: message.role, snippet: excerpt(content), updatedAt: conversation.updatedAt });
      found = true;
    }
    if (!found && matches(conversation.title)) {
      if (results.length === 100) return { results, hasMore: true };
      results.push({ conversationId: conversation.id, messageId: null, title: conversation.title, projectId: conversation.projectId ?? null, role: null, snippet: '对话标题匹配', updatedAt: conversation.updatedAt });
    }
    // Yield between small batches so typing and cancellation remain responsive.
    if (++scanned % 8 === 0) await new Promise<void>(resolve => setImmediate(resolve));
  }
  return { results, hasMore: false };
}
