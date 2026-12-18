import type Database from 'better-sqlite3'
import type { StoredMessage } from '../storage'

function visibleText(payload: unknown) {
  const message: StoredMessage = JSON.parse(String(payload))
  if (message.role !== 'assistant' && message.role !== 'user') return ''
  return message.content.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim()
}

export function registerSearch(db: Database.Database) {
  db.function('visible_text', visibleText)
  db.function('fold_case', (text: unknown) => String(text).toLowerCase())
}

// Keep a stable INTEGER PRIMARY KEY for FTS rowids across VACUUM. Cascades remove
// index entries on truncation, regeneration and whole-conversation deletion.
export function installSearch(db: Database.Database) {
  db.exec(`
    CREATE TABLE search_docs (
      key INTEGER PRIMARY KEY, chat TEXT NOT NULL, id TEXT NOT NULL,
      UNIQUE(chat,id), FOREIGN KEY(chat,id) REFERENCES messages(chat,id) ON DELETE CASCADE
    );
    CREATE VIRTUAL TABLE message_fts USING fts5(body, tokenize='trigram case_sensitive 1');
    CREATE TRIGGER remove_search AFTER DELETE ON search_docs BEGIN
      DELETE FROM message_fts WHERE rowid=old.key;
    END;
    CREATE TRIGGER add_search AFTER INSERT ON messages BEGIN
      INSERT INTO search_docs(chat,id) VALUES(new.chat,new.id);
      INSERT INTO message_fts(rowid,body) VALUES(last_insert_rowid(),fold_case(visible_text(new.payload)));
    END;
    CREATE TRIGGER edit_search AFTER UPDATE OF payload ON messages BEGIN
      UPDATE message_fts SET body=fold_case(visible_text(new.payload))
        WHERE rowid=(SELECT key FROM search_docs WHERE chat=new.chat AND id=new.id);
    END;
    INSERT INTO search_docs(chat,id) SELECT chat,id FROM messages;
    INSERT INTO message_fts(rowid,body)
      SELECT d.key,fold_case(visible_text(m.payload)) FROM search_docs d JOIN messages m USING(chat,id);
    PRAGMA user_version=2;
  `)
}

export type Match = { chat: string; id: string; content: string; role: StoredMessage['role'] }

export function findMessages(db: Database.Database, terms: string[]) {
  // FTS syntax never comes from the user. Short Chinese words and punctuation
  // remain literal substrings, including when combined with a longer phrase.
  const phrases = terms.filter(term => Array.from(term).length >= 3 && !term.includes('\0'))
  const query = phrases.map(term => '"' + term.replaceAll('"', '""') + '"').join(' AND ')
  const filters = terms.map(() => 'instr(f.body, ?) > 0')
  if (query) filters.unshift('message_fts MATCH ?')
  return db.prepare(`
    SELECT m.chat,m.id,visible_text(m.payload) AS content,json_extract(m.payload,'$.role') AS role
    FROM message_fts f JOIN search_docs d ON d.key=f.rowid
    JOIN messages m ON m.chat=d.chat AND m.id=d.id JOIN conversations c ON c.id=m.chat
    WHERE ${filters.join(' AND ')}
    ORDER BY c.updated DESC,c.rowid DESC,m.seq LIMIT 101
  `).all(...(query ? [query, ...terms] : terms)) as Match[]
}
