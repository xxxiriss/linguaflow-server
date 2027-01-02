// server.js
require('dotenv').config();
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const JWT_SECRET = process.env.JWT_SECRET || 'change-me';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static('public'));

// ===== Проверка токена =====
function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Нет токена' });
  try {
    // в токене может быть { id } (старые) или { userId } (telegram) — приводим к одному
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = { id: payload.id || payload.userId };
    next();
  } catch {
    res.status(401).json({ error: 'Токен недействителен' });
  }
}

// ===== Регистрация =====
app.post('/api/register', async (req, res) => {
  const { name, email, password, level, goal } = req.body;
  if (!name || !email || !password)
    return res.status(400).json({ error: 'Заполните все поля' });
  if (password.length < 4)
    return res.status(400).json({ error: 'Пароль слишком короткий' });

  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) return res.status(400).json({ error: 'Email уже занят' });

  const hash = await bcrypt.hash(password, 10);
  const id = crypto.randomUUID();

  db.prepare(`
    INSERT INTO users (id, name, email, password_hash, level, goal, last_seen)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, name, email, hash, level || 'A1', goal || 20, new Date().toISOString());

  const token = jwt.sign({ id }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: { id, name, email, level, goal } });
});

// ===== Вход по email/паролю (оставлен на всякий случай) =====
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user) return res.status(401).json({ error: 'Неверный email или пароль' });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Неверный email или пароль' });

  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?')
    .run(new Date().toISOString(), user.id);

  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '30d' });
  res.json({
    token,
    user: {
      id: user.id, name: user.name, email: user.email,
      level: user.level, goal: user.goal, avatar: user.avatar,
      xp: user.xp, streak: user.streak
    }
  });
});

// ===== Получить свой профиль =====
app.get('/api/me', auth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'Не найден' });
  delete user.password_hash;
  user.data = JSON.parse(user.data || '{}');
  res.json(user);
});

// ===== Telegram Login =====
function verifyTelegramAuth(data) {
  const { hash, ...rest } = data;
  if (!hash || !BOT_TOKEN) return false;

  const checkString = Object.keys(rest)
    .sort()
    .map(k => `${k}=${rest[k]}`)
    .join('\n');

  const secretKey = crypto.createHash('sha256').update(BOT_TOKEN).digest();
  const hmac = crypto.createHmac('sha256', secretKey).update(checkString).digest('hex');

  const age = Date.now() / 1000 - Number(rest.auth_date || 0);
  if (age > 86400) return false;

  return hmac === hash;
}

app.post('/api/telegram/login', async (req, res) => {
  try {
    const tg = req.body;
    if (!verifyTelegramAuth(tg)) {
      return res.status(401).json({ error: 'Неверная подпись Telegram' });
    }

    const tgId = String(tg.id);
    let user = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(tgId);

    if (!user) {
      const id = crypto.randomUUID();
      const name = [tg.first_name, tg.last_name].filter(Boolean).join(' ') || tg.username || 'User';
      // email в таблице NOT NULL UNIQUE — кладём заглушку
      const email = `tg_${tgId}@telegram.local`;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO users (id, name, email, password_hash, level, goal, avatar,
                           xp, streak, telegram_id, username, last_seen)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, name, email, '', 'A1', 20, tg.photo_url || null,
             0, 0, tgId, tg.username || null, now);

      user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    } else {
      db.prepare(`
        UPDATE users SET name = COALESCE(?, name), avatar = COALESCE(?, avatar),
                         username = COALESCE(?, username), last_seen = ?
        WHERE id = ?
      `).run(
        [tg.first_name, tg.last_name].filter(Boolean).join(' ') || null,
        tg.photo_url || null,
        tg.username || null,
        new Date().toISOString(),
        user.id
      );
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    }

    const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '30d' });
    delete user.password_hash;
    user.data = JSON.parse(user.data || '{}');
    res.json({ token, user });
  } catch (e) {
    console.error('Telegram login error:', e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ===== Сохранить прогресс =====
app.post('/api/me', auth, (req, res) => {
  const { name, level, goal, avatar, xp, streak, data } = req.body;
  db.prepare(`
    UPDATE users SET
      name = COALESCE(?, name),
      level = COALESCE(?, level),
      goal = COALESCE(?, goal),
      avatar = COALESCE(?, avatar),
      xp = COALESCE(?, xp),
      streak = COALESCE(?, streak),
      data = COALESCE(?, data),
      last_seen = ?
    WHERE id = ?
  `).run(
    name, level, goal, avatar, xp, streak,
    data ? JSON.stringify(data) : null,
    new Date().toISOString(),
    req.user.id
  );
  res.json({ ok: true });
});

// ===== Админка =====
app.get('/api/admin/users', (req, res) => {
  if (req.headers['x-admin-key'] !== process.env.ADMIN_KEY)
    return res.status(403).json({ error: 'Доступ запрещён' });
  const users = db.prepare(`
    SELECT id, name, email, level, goal, xp, streak, created_at, last_seen
    FROM users ORDER BY created_at DESC
  `).all();
  res.json(users);
});

app.get('/api/admin/stats', (req, res) => {
  if (req.headers['x-admin-key'] !== process.env.ADMIN_KEY)
    return res.status(403).json({ error: 'Доступ запрещён' });
  const total = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const active7 = db.prepare(`
    SELECT COUNT(*) as c FROM users
    WHERE last_seen >= datetime('now', '-7 days')
  `).get().c;
  const active1 = db.prepare(`
    SELECT COUNT(*) as c FROM users
    WHERE last_seen >= datetime('now', '-1 day')
  `).get().c;
  const newToday = db.prepare(`
    SELECT COUNT(*) as c FROM users
    WHERE created_at >= datetime('now', '-1 day')
  `).get().c;
  res.json({ total, active7, active1, newToday });
});

// ===== Удалить аккаунт =====
app.delete('/api/me', auth, (req, res) => {
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id);
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`✅ Сервер: http://localhost:${PORT}`));