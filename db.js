// db.js
const Database = require('better-sqlite3');
const db = new Database('linguaflow.db');

// Ускоряет работу
db.pragma('journal_mode = WAL');

// Создаём таблицу пользователей
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    telegram_id TEXT UNIQUE,
    username TEXT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    level TEXT DEFAULT 'A1',
    goal INTEGER DEFAULT 20,
    avatar TEXT DEFAULT '🧑',
    xp INTEGER DEFAULT 0,
    streak INTEGER DEFAULT 0,
    last_active TEXT,
    data TEXT DEFAULT '{}',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    last_seen TEXT
  );
`);

// Миграция: добавить колонки, если их ещё нет (JS-код — ВНЕ SQL-строки)
const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);

if (!cols.includes('telegram_id')) {
  db.exec('ALTER TABLE users ADD COLUMN telegram_id TEXT');
}
if (!cols.includes('username')) {
  db.exec('ALTER TABLE users ADD COLUMN username TEXT');
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_id ON users(telegram_id)');

module.exports = db;