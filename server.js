// Record Fill: a web form whose records live in a Google Sheet.
// The Sheet's header row defines the form. See README.md for setup.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { google } = require('googleapis');

const PORT = process.env.PORT || 3000;
const SHEET_ID = process.env.SHEET_ID;
const SHEET_TAB = process.env.SHEET_TAB || 'Records';
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const TZ = process.env.TZ_DISPLAY || 'Asia/Manila';
const DEFAULT_FIELDS = (process.env.DEFAULT_FIELDS ||
  'Name*,Phone (tel),Email (email),Date (date),Amount (number),Status [Pending|Done|Cancelled],Notes (long)')
  .split(',').map(s => s.trim()).filter(Boolean);

function loadCredentials() {
  let raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not set');
  raw = raw.trim();
  if (!raw.startsWith('{')) raw = Buffer.from(raw, 'base64').toString('utf8'); // allow base64
  const creds = JSON.parse(raw);
  if (creds.private_key) creds.private_key = creds.private_key.replace(/\\n/g, '\n');
  return creds;
}

let sheetsApi;
function sheets() {
  if (!sheetsApi) {
    const auth = new google.auth.GoogleAuth({
      credentials: loadCredentials(),
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    sheetsApi = google.sheets({ version: 'v4', auth });
  }
  return sheetsApi;
}

const q = name => `'${name.replace(/'/g, "''")}'`;
function colLetter(n) { // 1 -> A
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// Header annotations: "Name*" required, "Amount (number)", "Notes (long)", "Status [A|B|C]"
function parseHeader(header) {
  let label = header.trim();
  let type = 'text';
  let options = null;
  let required = false;
  const opt = label.match(/\[([^\]]*)\]\s*\*?\s*$/);
  if (opt) { options = opt[1].split('|').map(s => s.trim()).filter(Boolean); type = 'select'; label = label.replace(opt[0], '') + (opt[0].trim().endsWith('*') ? '*' : ''); }
  const t = label.match(/\((text|long|number|date|time|datetime|email|tel|phone|url|checkbox)\)\s*\*?\s*$/i);
  if (t) { type = t[1].toLowerCase(); if (type === 'phone') type = 'tel'; label = label.replace(t[0], '') + (t[0].trim().endsWith('*') ? '*' : ''); }
  label = label.trim();
  if (label.endsWith('*')) { required = true; label = label.slice(0, -1).trim(); }
  const lower = label.toLowerCase();
  const auto = lower === 'id' ? 'id' : (lower === 'timestamp' || lower === 'created at') ? 'timestamp' : null;
  return { header, label, type, options, required, auto };
}

async function ensureSheet() {
  const api = sheets();
  const meta = await api.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: 'sheets.properties' });
  let tab = meta.data.sheets.find(s => s.properties.title === SHEET_TAB);
  if (!tab) {
    const r = await api.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: { requests: [{ addSheet: { properties: { title: SHEET_TAB } } }] },
    });
    tab = { properties: r.data.replies[0].addSheet.properties };
    console.log(`Created tab "${SHEET_TAB}"`);
  }
  const head = await api.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${q(SHEET_TAB)}!1:1` });
  if (!head.data.values || !head.data.values[0] || !head.data.values[0].some(Boolean)) {
    const headers = ['ID', 'Timestamp', ...DEFAULT_FIELDS];
    await api.spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `${q(SHEET_TAB)}!A1`, valueInputOption: 'RAW',
      requestBody: { values: [headers] },
    });
    console.log(`Wrote header row: ${headers.join(', ')}`);
  }
  return tab.properties.sheetId;
}

let tabIdPromise;
const tabId = () => (tabIdPromise ||= ensureSheet().catch(e => { tabIdPromise = null; throw e; }));

async function readAll() {
  await tabId();
  const r = await sheets().spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: q(SHEET_TAB) });
  const rows = r.data.values || [];
  const headers = (rows[0] || []).map(h => String(h));
  const fields = headers.map(parseHeader);
  const records = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !row.some(v => String(v).trim() !== '')) continue;
    const rec = { _row: i + 1 };
    headers.forEach((h, c) => { rec[h] = row[c] ?? ''; });
    records.push(rec);
  }
  return { headers, fields, records };
}

// Stop typed text from being run as a formula in the Sheet.
function safe(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const s = String(v);
  if (/^[=+@]/.test(s) || (/^-/.test(s) && isNaN(Number(s)))) return "'" + s;
  return s;
}

function nowStamp() {
  const d = new Date();
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

function buildRow(fields, input, existing) {
  const missing = fields.filter(f => f.required && !f.auto && String(input[f.header] ?? '').trim() === '').map(f => f.label);
  if (missing.length) { const e = new Error(`Required: ${missing.join(', ')}`); e.status = 400; throw e; }
  return fields.map((f, i) => {
    if (f.auto === 'id') return existing ? existing[f.header] : crypto.randomBytes(4).toString('hex').toUpperCase();
    if (f.auto === 'timestamp') return existing ? existing[f.header] : nowStamp();
    if (f.type === 'select' && input[f.header] && f.options && !f.options.includes(input[f.header])) {
      const e = new Error(`${f.label} must be one of: ${f.options.join(', ')}`); e.status = 400; throw e;
    }
    return safe(input[f.header] ?? (existing ? existing[f.header] : ''));
  });
}

async function findRecord(rowNum, id) {
  const data = await readAll();
  const rec = data.records.find(r => r._row === rowNum);
  const idField = data.fields.find(f => f.auto === 'id');
  if (!rec || (idField && id && rec[idField.header] !== id)) {
    const e = new Error('Record moved or was changed in the Sheet. Refresh and try again.'); e.status = 409; throw e;
  }
  return { ...data, rec };
}

const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/health', (req, res) => res.json({ ok: true }));

if (APP_PASSWORD) {
  app.use((req, res, next) => {
    const [type, value] = (req.headers.authorization || '').split(' ');
    const pass = type === 'Basic' && value ? Buffer.from(value, 'base64').toString().split(':').slice(1).join(':') : '';
    const a = Buffer.from(pass), b = Buffer.from(APP_PASSWORD);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
    res.set('WWW-Authenticate', 'Basic realm="Record Fill"').status(401).send('Password required');
  });
}

app.use(express.static(path.join(__dirname, 'public')));

const wrap = fn => (req, res) => fn(req, res).catch(err => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.status ? err.message : `Server error: ${err.message}` });
});

app.get('/api/records', wrap(async (req, res) => {
  const { fields, records } = await readAll();
  res.json({ title: process.env.APP_TITLE || 'Record Fill', fields, records: records.reverse() });
}));

app.post('/api/records', wrap(async (req, res) => {
  const { fields } = await readAll();
  const row = buildRow(fields, req.body || {});
  await sheets().spreadsheets.values.append({
    spreadsheetId: SHEET_ID, range: `${q(SHEET_TAB)}!A1`, valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS', requestBody: { values: [row] },
  });
  res.status(201).json({ ok: true });
}));

app.put('/api/records/:row', wrap(async (req, res) => {
  const rowNum = Number(req.params.row);
  const { fields, rec } = await findRecord(rowNum, req.query.id);
  const row = buildRow(fields, req.body || {}, rec);
  await sheets().spreadsheets.values.update({
    spreadsheetId: SHEET_ID, range: `${q(SHEET_TAB)}!A${rowNum}:${colLetter(fields.length)}${rowNum}`,
    valueInputOption: 'USER_ENTERED', requestBody: { values: [row] },
  });
  res.json({ ok: true });
}));

app.delete('/api/records/:row', wrap(async (req, res) => {
  const rowNum = Number(req.params.row);
  await findRecord(rowNum, req.query.id);
  await sheets().spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ deleteDimension: { range: { sheetId: await tabId(), dimension: 'ROWS', startIndex: rowNum - 1, endIndex: rowNum } } }] },
  });
  res.json({ ok: true });
}));

if (!SHEET_ID) console.warn('SHEET_ID is not set: the API will fail until it is.');
app.listen(PORT, () => console.log(`Record Fill on http://localhost:${PORT}`));
