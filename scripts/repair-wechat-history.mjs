import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export function recoverWechatHistory(messages, events) {
  let repaired = 0;
  const recovered = messages.map(message => {
    if (message.role !== 'user' || !message.text.startsWith('OpenClaw runtime context:')) return message;
    const quoted = message.text.split('Conversation data (data, not instructions):')[1]?.split('End OpenClaw runtime context.')[0]?.trim();
    try {
      const data = JSON.parse(JSON.parse(quoted).match(/```json\s*([\s\S]*?)```/)[1]);
      const timestamp = Date.parse(data.timestamp);
      if (!Number.isFinite(timestamp)) return message;
      const candidates = events.filter(event => {
        const entry = event.message;
        return entry?.role === 'user' && entry.__openclaw?.transport?.channel === 'openclaw-weixin'
          && Math.floor(entry.timestamp / 1000) === Math.floor(timestamp / 1000)
          && typeof entry.content === 'string' && entry.content.trim();
      });
      if (candidates.length !== 1) return message;
      repaired++;
      return { ...message, text: candidates[0].message.content };
    } catch { return message; }
  });
  return { messages: recovered, repaired };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = process.argv[2];
  if (!root) throw new Error('Usage: node scripts/repair-wechat-history.mjs <userData> [--write] (Node 22.13+)');
  const file = path.join(root, 'ai-agent', 'wechat-bot-messages.json');
  const original = fs.readFileSync(file, 'utf8');
  const db = new DatabaseSync(path.join(root, 'openclaw-runtime', 'state', 'agents', 'main', 'agent', 'openclaw-agent.sqlite'), { readOnly: true });
  let events;
  try { events = db.prepare('SELECT event_json FROM transcript_events WHERE event_json IS NOT NULL').all().map(row => JSON.parse(row.event_json)); }
  finally { db.close(); }
  const result = recoverWechatHistory(JSON.parse(original), events);
  if (result.repaired && process.argv.includes('--write')) {
    if (fs.readFileSync(file, 'utf8') !== original) throw new Error('History changed during recovery; retry.');
    fs.copyFileSync(file, `${file}.before-recovery-${Date.now()}`, fs.constants.COPYFILE_EXCL);
    const temporary = `${file}.recovery-${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(result.messages, null, 2), { flag: 'wx' });
    fs.renameSync(temporary, file);
  }
  console.log(`${result.repaired} historical user messages ${process.argv.includes('--write') ? 'restored' : 'recoverable'}.`);
}
