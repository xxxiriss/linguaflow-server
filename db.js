// db.js
const Database = require('better-sqlite3');
const db = new Database('linguaflow.db');

// Ускоряет работу, чтобы можно было писать параллельно
db.pragma('journal_mode = WAL');

// Создаём таблицу пользователей
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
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

module.exports = db;