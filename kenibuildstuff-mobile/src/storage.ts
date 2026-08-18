import * as SQLite from 'expo-sqlite';

const db = SQLite.openDatabaseSync('kenibuildstuff-mail.db');

export type StoredMessage = {
  uid: number;
  folder: string;
  subject: string;
  sender: string;
  date: string;
  seen: boolean;
  flagged: boolean;
  preview: string;
  attachmentsJson?: string;
};

export function initializeStorage() {
  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS messages (
      uid INTEGER NOT NULL,
      folder TEXT NOT NULL,
      subject TEXT NOT NULL,
      sender TEXT NOT NULL,
      date TEXT NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0,
      flagged INTEGER NOT NULL DEFAULT 0,
      preview TEXT NOT NULL DEFAULT '',
      attachments_json TEXT,
      PRIMARY KEY (uid, folder)
    );
    CREATE TABLE IF NOT EXISTS folders (
      raw TEXT PRIMARY KEY NOT NULL,
      label TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contacts (
      email TEXT PRIMARY KEY NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS drafts (
      id INTEGER PRIMARY KEY NOT NULL,
      recipient TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY NOT NULL,
      uid INTEGER NOT NULL,
      title TEXT NOT NULL,
      due_at TEXT,
      completed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sync_state (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
}

export function saveMessages(folder: string, messages: StoredMessage[]) {
  initializeStorage();
  const insert = db.prepareSync(`INSERT OR REPLACE INTO messages (uid, folder, subject, sender, date, seen, flagged, preview, attachments_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  try {
    for (const message of messages) insert.executeSync([message.uid, folder, message.subject, message.sender, message.date, message.seen ? 1 : 0, message.flagged ? 1 : 0, message.preview, message.attachmentsJson || null]);
  } finally {
    insert.finalizeSync();
  }
}

export function loadMessages(folder: string): StoredMessage[] {
  initializeStorage();
  return db.getAllSync<StoredMessage>('SELECT uid, folder, subject, sender, date, seen, flagged, preview, attachments_json AS attachmentsJson FROM messages WHERE folder = ? ORDER BY date DESC', folder);
}

export function setSyncState(key: string, value: string) {
  initializeStorage();
  db.runSync('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)', key, value);
}

export function getSyncState(key: string): string | null {
  initializeStorage();
  return db.getFirstSync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', key)?.value || null;
}
