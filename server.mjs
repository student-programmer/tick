import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const path = process.env.DB_PATH || 'data/week.sqlite';
const password = process.env.APP_PASSWORD;
const host = process.env.HOST || '127.0.0.1';
if (host !== '127.0.0.1' && !password) throw Error('APP_PASSWORD is required');
mkdirSync(dirname(path), { recursive: true });
const db = new DatabaseSync(path);
db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY, day TEXT NOT NULL, title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS tasks_day ON tasks(day);`);
if (!db.prepare("PRAGMA table_info(tasks)").all().some(column => column.name === "color")) {
  db.exec("ALTER TABLE tasks ADD COLUMN color TEXT NOT NULL DEFAULT 'none'");
}
for (const column of ['start_min', 'end_min']) {
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(field => field.name === column)) {
    db.exec('ALTER TABLE tasks ADD COLUMN ' + column + ' INTEGER');
  }
}
const colors = new Set(["none", "blue", "green", "purple", "orange", "red"]);

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': [process.env.APP_BUNDLE || 'app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8']
};
const hash = value => createHash('sha256').update(value).digest();
const credential = password && hash('Basic ' + Buffer.from('planner:' + password).toString('base64'));
const sessionAge = 30 * 24 * 60 * 60;
const cookieName = '__Host-planner_session';
let sessionKey;
if (password) {
  db.exec('CREATE TABLE IF NOT EXISTS auth_settings (id INTEGER PRIMARY KEY CHECK(id=1), secret TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO auth_settings (id,secret) VALUES (1,?)').run(randomBytes(32).toString('hex'));
  const { secret } = db.prepare('SELECT secret FROM auth_settings WHERE id=1').get();
  sessionKey = createHmac('sha256', Buffer.from(secret, 'hex')).update(password).digest();
}

function signature(payload) {
  return createHmac('sha256', sessionKey).update(payload).digest('base64url');
}

function hasSession(cookies = '') {
  const match = /(?:^|;\s*)__Host-planner_session=(\d+)\.([\w-]{43})\.([\w-]{43})(?:;|$)/.exec(cookies);
  if (!match) return false;
  const [, expires, nonce, proof] = match;
  return Number(expires) > Math.floor(Date.now() / 1000) &&
    timingSafeEqual(Buffer.from(proof), Buffer.from(signature(expires + '.' + nonce)));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 8192) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
}

http.createServer(async (req, res) => {
  const reply = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  const redirect = location => { res.writeHead(303, { Location: location }); res.end(); };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/login' && req.method === 'GET') {
      if (!credential || hasSession(req.headers.cookie)) return redirect('/');
      const page = readFileSync(new URL('public/login.html', import.meta.url), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page.replace('<!-- login error -->',
        url.searchParams.has('error') ? '<p class="login-error" role="alert">Проверьте логин и пароль.</p>' : ''));
    }
    if (url.pathname === '/login' && req.method === 'POST' && credential) {
      if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) return reply(415, {});
      if (req.headers['sec-fetch-site'] === 'cross-site') return reply(403, {});
      const body = await readBody(req);
      if (body === null) {
        res.setHeader('Connection', 'close');
        return reply(413, { error: 'Запрос слишком большой' });
      }
      const fields = new URLSearchParams(body);
      const supplied = Buffer.from((fields.get('username') ?? '') + ':' + (fields.get('password') ?? '')).toString('base64');
      if (!timingSafeEqual(hash('Basic ' + supplied), credential)) return redirect('/login?error=1');
      const payload = (Math.floor(Date.now() / 1000) + sessionAge) + '.' + randomBytes(32).toString('base64url');
      res.setHeader('Set-Cookie', cookieName + '=' + payload + '.' + signature(payload) +
        '; Path=/; Max-Age=' + sessionAge + '; HttpOnly; Secure; SameSite=Lax');
      return redirect('/');
    }
    const publicAsset = req.method === 'GET' && ['/style.css', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/sw.js'].includes(url.pathname);
    if (credential && !publicAsset && !hasSession(req.headers.cookie) &&
        !timingSafeEqual(hash(req.headers.authorization || ''), credential)) {
      if (req.method === 'GET' && url.pathname === '/') return redirect('/login');
      return reply(401, { error: 'Требуется вход' });
    }
    if (req.method === 'GET' && Object.hasOwn(assets, url.pathname)) {
      const [file, type] = assets[url.pathname];
      const bytes = readFileSync(new URL('public/' + file, import.meta.url));
      res.writeHead(200, { 'Content-Type': type });
      return res.end(bytes);
    }
    if (req.method === 'GET' && url.pathname === '/api/tasks') {
      const start = url.searchParams.get('start');
      const end = url.searchParams.get('end');
      if (!validDay(start) || !validDay(end) || end < start || new Date(end) - new Date(start) > 518400000) {
        return reply(400, { error: 'Некорректный диапазон дат' });
      }
      return reply(200, db.prepare("SELECT * FROM tasks WHERE day = '' OR day BETWEEN ? AND ? ORDER BY id").all(start, end));
    }
    const match = /^\/api\/tasks\/([1-9]\d*)$/.exec(url.pathname);
    if (match && req.method === 'DELETE') {
      const result = db.prepare('DELETE FROM tasks WHERE id=?').run(Number(match[1]));
      return reply(result.changes ? 200 : 404, result.changes ? {} : { error: 'Задача не найдена' });
    }
    const create = url.pathname === '/api/tasks' && req.method === 'POST';
    if (create || (match && req.method === 'PUT')) {
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return reply(415, { error: 'Ожидается JSON' });
      }
      const body = await readBody(req);
      if (body === null) {
        res.setHeader('Connection', 'close');
        return reply(413, { error: 'Запрос слишком большой' });
      }
      let data;
      try { data = JSON.parse(body); } catch {}
      const title = typeof data?.title === 'string' ? data.title.trim() : '';
      const color = data?.color ?? 'none';
      if (!title || title.length > 200 || (data.day !== '' && !validDay(data.day)) || typeof data.done !== 'boolean' || !colors.has(color)) {
        return reply(400, { error: 'Проверьте название и дату задачи' });
      }
      const previous = create ? null : db.prepare('SELECT start_min,end_min FROM tasks WHERE id=?').get(Number(match[1]));
      const start = data.day ? (Object.hasOwn(data, 'start_min') ? data.start_min : previous?.start_min ?? null) : null;
      const end = data.day ? (Object.hasOwn(data, 'end_min') ? data.end_min : previous?.end_min ?? null) : null;
      if (!(start === null && end === null) &&
          !(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= 1440 && end - start >= 15)) {
        return reply(400, { error: 'Укажите интервал не короче 15 минут в пределах одного дня' });
      }
      if (create) {
        const result = db.prepare('INSERT INTO tasks(day,title,done,color,start_min,end_min) VALUES (?,?,?,?,?,?)').run(data.day, title, +data.done, color, start, end);
        return reply(201, { id: result.lastInsertRowid });
      }
      const result = db.prepare('UPDATE tasks SET day=?,title=?,done=?,color=?,start_min=?,end_min=? WHERE id=?').run(data.day, title, +data.done, color, start, end, Number(match[1]));
      return reply(result.changes ? 200 : 404, result.changes ? {} : { error: 'Задача не найдена' });
    }
    reply(404, { error: 'Страница не найдена' });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) reply(500, { error: 'Ошибка сервера' });
  }
}).listen(Number(process.env.PORT || 3000), host, () => console.log('Planner listening on ' + host + ':' + (process.env.PORT || 3000)));






