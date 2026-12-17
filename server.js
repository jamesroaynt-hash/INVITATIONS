// Invitations: guests RSVP on a public form; an admin views the guest list.
// Records are stored in Postgres. See README.md for setup.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TZ = process.env.TZ_DISPLAY || 'Asia/Manila';
const EVENT = {
  title: process.env.EVENT_TITLE || "Geng Geng: The YNT Takeover",
  details: process.env.EVENT_DETAILS || '',
  closesAt: process.env.RSVP_CLOSES_AT || '2026-12-21T23:59:59+08:00', // e.g. 2026-12-21T23:59:59+08:00
};
const closedNow = () => /^(1|true|yes)$/i.test(process.env.RSVP_CLOSED || '') ||
  (EVENT.closesAt && Date.now() > new Date(EVENT.closesAt).getTime());
const FIELD_SPEC = (process.env.FIELDS ||
  'Full Name*,Department*,Attending [Yes|No]*,Plus One [Yes|No],Plus One Name,Food Restrictions,Talent Number [Yes|No|Not sure],Message (long)')
  .split(',').map(s => s.trim()).filter(Boolean);

if (!ADMIN_PASSWORD) console.warn('ADMIN_PASSWORD is not set: admin login is disabled until it is.');
if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET is not set: admins are logged out on every restart.');

// ---------- fields ----------
// "Name*" required, "Guests (number)", "Message (long)", "Attend [Yes|No]"
function parseField(spec) {
  let label = spec.trim();
  let type = 'text', options = null, required = false;
  if (/\*\s*$/.test(label)) { required = true; label = label.replace(/\*\s*$/, '').trim(); }
  const opt = label.match(/\[([^\]]*)\]\s*$/);
  if (opt) { options = opt[1].split('|').map(s => s.trim()).filter(Boolean); type = 'select'; label = label.slice(0, opt.index).trim(); }
  const t = label.match(/\((text|long|number|date|time|email|tel|phone|url|checkbox)\)\s*$/i);
  if (t) { type = t[1].toLowerCase() === 'phone' ? 'tel' : t[1].toLowerCase(); label = label.slice(0, t.index).trim(); }
  if (/\*\s*$/.test(label)) { required = true; label = label.replace(/\*\s*$/, '').trim(); }
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'field';
  return { key, label, type, options, required };
}
const FIELDS = FIELD_SPEC.map(parseField);

function clean(input, partial) {
  const data = {};
  const errors = [];
  for (const f of FIELDS) {
    let v = input[f.key];
    if (partial && v === undefined) continue;
    if (f.type === 'checkbox') { data[f.key] = v === true || v === 'true' || v === 'on'; continue; }
    v = v === undefined || v === null ? '' : String(v).trim().slice(0, f.type === 'long' ? 2000 : 200);
    if (f.required && v === '') errors.push(`${f.label} is required`);
    else if (v !== '' && f.type === 'number' && !Number.isFinite(Number(v))) errors.push(`${f.label} must be a number`);
    else if (v !== '' && f.type === 'select' && !f.options.includes(v)) errors.push(`${f.label} must be one of: ${f.options.join(', ')}`);
    else if (v !== '' && f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors.push(`${f.label} is not a valid email`);
    data[f.key] = f.type === 'number' && v !== '' ? Number(v) : v;
  }
  if (errors.length) { const e = new Error(errors.join('. ')); e.status = 400; throw e; }
  return data;
}

// ---------- database ----------
function poolConfig() {
  const url = process.env.DATABASE_URL;
  if (!url) return {};
  const local = /@(localhost|127\.0\.0\.1|[^/]*\.railway\.internal)[:/]/.test(url);
  const ssl = /^(0|false|disable)$/i.test(process.env.PGSSL || '') ? false
    : (local && !process.env.PGSSL) ? false : { rejectUnauthorized: false };
  return { connectionString: url, ssl };
}
const pool = new Pool({ ...poolConfig(), max: 5 });

let ready;
const db = () => (ready ||= pool.query(`
  CREATE TABLE IF NOT EXISTS guests (
    id BIGSERIAL PRIMARY KEY,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ
  )`).then(() => pool).catch(e => { ready = null; throw e; }));

// ---------- admin session (signed cookie) ----------
const sign = s => crypto.createHmac('sha256', SESSION_SECRET).update(s).digest('base64url');
function makeSession(user) {
  const payload = Buffer.from(JSON.stringify({ u: user, exp: Date.now() + 12 * 3600e3 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}
function readSession(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sid=([^;]+)/);
  if (!m) return null;
  const [payload, sig] = m[1].split('.');
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const s = JSON.parse(Buffer.from(payload, 'base64url').toString()); return s.exp > Date.now() ? s : null; }
  catch { return null; }
}
const same = (x, y) => { const a = crypto.createHash('sha256').update(String(x)).digest(); const b = crypto.createHash('sha256').update(String(y)).digest(); return crypto.timingSafeEqual(a, b); };

const failures = new Map(); // ip -> { n, until }
function tooMany(ip) { const f = failures.get(ip); return f && f.n >= 8 && f.until > Date.now(); }
function failed(ip) {
  const f = failures.get(ip);
  if (!f || f.until < Date.now()) failures.set(ip, { n: 1, until: Date.now() + 15 * 60e3 });
  else f.n++;
}

// ---------- app ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

const wrap = fn => (req, res) => fn(req, res).catch(err => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error. Please try again.' });
});

app.get('/health', (req, res) => res.json({ ok: true }));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

app.get('/api/config', (req, res) => res.json({ event: { ...EVENT, closed: !!closedNow() }, fields: FIELDS }));

// A guest may change their own RSVP with the token they got when they sent it.
const editToken = id => sign('rsvp:' + id);
const tokenOk = (id, t) => typeof t === 'string' && t.length > 0 && same(t, editToken(id));

// One RSVP per full name (ignoring capitals and extra spaces).
const NAME_KEY = FIELDS[0].key;
const normName = v => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
async function nameTaken(name, exceptId) {
  const n = normName(name);
  if (!n) return false;
  const { rows } = await (await db()).query('SELECT id, data FROM guests');
  return rows.some(r => Number(r.id) !== exceptId && normName(r.data[NAME_KEY]) === n);
}
const ALREADY = "You're already included in the guest list. Thank you! 💜";

app.post('/api/rsvp', wrap(async (req, res) => {
  if (closedNow()) return res.status(403).json({ error: 'RSVP is closed.' });
  const body = req.body || {};
  if (body.website) return res.status(201).json({ ok: true }); // bot trap
  const data = clean(body);
  if (await nameTaken(data[NAME_KEY])) return res.status(409).json({ error: ALREADY, duplicate: true });
  const { rows } = await (await db()).query('INSERT INTO guests (data) VALUES ($1) RETURNING id', [data]);
  const id = Number(rows[0].id);
  res.status(201).json({ ok: true, id, token: editToken(id) });
}));

app.put('/api/rsvp/:id', wrap(async (req, res) => {
  if (closedNow()) return res.status(403).json({ error: 'RSVP is closed.' });
  const id = Number(req.params.id), body = req.body || {};
  if (!Number.isSafeInteger(id) || !tokenOk(id, body.token)) return res.status(403).json({ error: 'Cannot edit this RSVP.' });
  const data = clean(body);
  if (await nameTaken(data[NAME_KEY], id)) return res.status(409).json({ error: ALREADY, duplicate: true });
  const r = await (await db()).query('UPDATE guests SET data = $1, updated_at = now() WHERE id = $2', [data, id]);
  if (!r.rowCount) return res.status(404).json({ error: 'RSVP not found. Please send it again.' });
  res.json({ ok: true, id, token: editToken(id) });
}));

// admin auth
app.post('/api/admin/login', wrap(async (req, res) => {
  const ip = req.ip;
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const { username = '', password = '' } = req.body || {};
  if (!ADMIN_PASSWORD || !same(username, ADMIN_USERNAME) || !same(password, ADMIN_PASSWORD)) {
    failed(ip);
    return res.status(401).json({ error: ADMIN_PASSWORD ? 'Wrong username or password.' : 'Admin login is not set up (ADMIN_PASSWORD missing).' });
  }
  failures.delete(ip);
  res.cookie('sid', makeSession(username), { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: 12 * 3600e3, path: '/' });
  res.json({ ok: true, user: username });
}));
app.post('/api/admin/logout', (req, res) => { res.clearCookie('sid', { path: '/' }); res.json({ ok: true }); });

function requireAdmin(req, res, next) {
  const s = readSession(req);
  if (!s) return res.status(401).json({ error: 'Please log in.' });
  // Changes must come as JSON, which other sites cannot send to this one.
  if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'JSON required' });
  req.admin = s.u; next();
}
app.use('/api/admin', requireAdmin);

app.get('/api/admin/me', (req, res) => res.json({ user: req.admin }));

const fmt = d => d ? new Intl.DateTimeFormat('en-CA', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(d)).replace(',', '') : '';

async function allGuests() {
  const { rows } = await (await db()).query('SELECT id, data, created_at, updated_at FROM guests ORDER BY created_at DESC, id DESC');
  return rows.map(r => ({ id: Number(r.id), ...r.data, created_at: fmt(r.created_at), updated_at: fmt(r.updated_at) }));
}

app.get('/api/admin/guests', wrap(async (req, res) => {
  res.json({ event: EVENT, fields: FIELDS, guests: await allGuests() });
}));

app.put('/api/admin/guests/:id', wrap(async (req, res) => {
  if (!Number.isSafeInteger(Number(req.params.id))) return res.status(404).json({ error: 'Guest not found' });
  const { rows } = await (await db()).query('SELECT data FROM guests WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Guest not found' });
  const data = { ...rows[0].data, ...clean({ ...rows[0].data, ...(req.body || {}) }) };
  await (await db()).query('UPDATE guests SET data = $1, updated_at = now() WHERE id = $2', [data, req.params.id]);
  res.json({ ok: true });
}));

app.delete('/api/admin/guests/:id', wrap(async (req, res) => {
  if (!Number.isSafeInteger(Number(req.params.id))) return res.status(404).json({ error: 'Guest not found' });
  const r = await (await db()).query('DELETE FROM guests WHERE id = $1', [req.params.id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Guest not found' });
  res.json({ ok: true });
}));

app.get('/api/admin/guests.csv', wrap(async (req, res) => {
  const guests = await allGuests();
  const cols = [['id', 'ID'], ...FIELDS.map(f => [f.key, f.label]), ['created_at', 'Submitted']];
  const cell = v => {
    let s = v === undefined || v === null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && isNaN(Number(s))) s = "'" + s; // keep spreadsheets from running it as a formula
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.map(c => cell(c[1])).join(','), ...guests.map(g => cols.map(c => cell(g[c[0]])).join(','))].join('\r\n');
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="guests.csv"');
  res.send('\uFEFF' + csv);
}));

if (require.main === module) {
  if (!process.env.DATABASE_URL) console.warn('DATABASE_URL is not set: saving will fail until it is.');
  db().then(() => console.log('Database ready'), e => console.error('Database not ready yet:', e.message));
  app.listen(PORT, () => console.log(`Invitations on http://localhost:${PORT} (admin: /admin)`));
}
module.exports = { app, pool, FIELDS };
