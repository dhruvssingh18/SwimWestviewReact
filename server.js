const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'db.json');
// Memory photos live here, outside public/, so a photo is never reachable until a coach approves it.
const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Coach credentials now live on the server (override with COACH_USER / COACH_PASS env vars).
const COACH_USER = process.env.COACH_USER || 'westviewCoach';
const COACH_PASS = process.env.COACH_PASS || 'swim26west';
const sessions = new Set(); // active coach tokens (cleared on server restart)

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── DB helpers ───────────────────────────────────────────
function readDB() {
  let db;
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    db = getDefaultDB();
  }
  if (!Array.isArray(db.meets)) db.meets = [];       // older db.json files have no meets yet
  if (!Array.isArray(db.memories)) db.memories = []; // ...or memories
  return db;
}

// Public view of the DB: never expose the coach's Google Sheet links.
function publicMeets(db) {
  return (db.meets || []).map(({ sheetUrl, ...m }) => ({ ...m, hasSheet: !!sheetUrl }));
}

// Memories: only approved ones are public. Internal file names and status are never sent out.
// Read a JPEG's pixel size from its header (cached), so the gallery can keep every photo's shape
const _dims = {};
function jpegSize(buf) {
  let p = 2;
  while (p + 9 < buf.length) {
    if (buf[p] !== 0xFF) { p++; continue; }
    const mk = buf[p + 1];
    if (mk === 0xFF) { p++; continue; }
    if (mk >= 0xC0 && mk <= 0xCF && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) {
      return { h: buf.readUInt16BE(p + 5), w: buf.readUInt16BE(p + 7) };
    }
    p += 2 + buf.readUInt16BE(p + 2);
  }
  return null;
}
function photoDims(file) {
  if (_dims[file] !== undefined) return _dims[file];
  let d = null;
  try { d = jpegSize(fs.readFileSync(path.join(UPLOAD_DIR, file))); } catch (e) {}
  if (d && d.w > 0 && d.h > 0) _dims[file] = d;
  return d;
}
const memoryView = ({ file, status, ...m }) => {
  const d = photoDims(file);
  return d ? { ...m, w: d.w, h: d.h } : m;
};
function publicMemories(db) {
  return (db.memories || []).filter(m => m.status === 'approved')
    .sort((a, b) => String(b.created).localeCompare(String(a.created))).map(memoryView);
}
function pendingMemories(db) {
  return (db.memories || []).filter(m => m.status === 'pending')
    .sort((a, b) => String(a.created).localeCompare(String(b.created))).map(memoryView);
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

function getDefaultDB() {
  return {
    events: [
      { id: 1, name: 'vs Jesuit HS — Girls', type: 'meet', date: '2026-01-15', time: '16:00', location: 'Beaverton Aquatic Center' },
      { id: 2, name: 'vs Jesuit HS — Boys', type: 'meet', date: '2026-01-15', time: '16:00', location: 'Beaverton Aquatic Center' },
      { id: 3, name: 'Regional Qualifiers', type: 'meet', date: '2026-07-05', time: '08:00', location: 'Metro Swim Complex' },
    ],
    times: [
      { id: 1, name: 'Jami Lee', gender: 'girls', stroke: 'Butterfly', dist: '100m', time: '64.16', date: '2026-01-15', pb: true },
      { id: 2, name: 'Helen Jeong', gender: 'girls', stroke: 'Freestyle', dist: '100m', time: '62.96', date: '2026-01-15', pb: true },
      { id: 3, name: 'Ethan Xu', gender: 'boys', stroke: 'Freestyle', dist: '50m', time: '25.49', date: '2026-01-15', pb: true },
      { id: 4, name: 'Aidan Chang', gender: 'boys', stroke: 'Freestyle', dist: '200m', time: '122.95', date: '2026-01-15', pb: true },
    ],
    team: [
      { id: 1, name: 'Jami Lee', gender: 'girls', grade: '11th', spec: 'Butterfly', status: 'active', best: '1:04.16', note: '' },
      { id: 2, name: 'Helen Jeong', gender: 'girls', grade: '12th', spec: 'Freestyle', status: 'active', best: '1:02.96', note: '' },
      { id: 3, name: 'Naomi Lin', gender: 'girls', grade: '11th', spec: 'Breaststroke', status: 'active', best: '1:12.95', note: '' },
      { id: 4, name: 'Ethan Xu', gender: 'boys', grade: '11th', spec: 'Freestyle', status: 'active', best: '25.49s', note: '' },
      { id: 5, name: 'Aidan Chang', gender: 'boys', grade: '9th', spec: 'Freestyle', status: 'active', best: '2:02.95', note: '' },
    ],
    announcements: [
      { id: 1, title: 'Welcome to the 2026 Season!', text: 'Practice begins Monday at 7:00 AM. Bring your registration forms.', from: 'Coach Williams', date: 'Jan 10, 2026' },
      { id: 2, title: 'Jesuit Meet Results', text: 'Westview Girls 81 pts, Boys 50 pts. Great work everyone!', from: 'Coach Williams', date: 'Jan 15, 2026' },
    ],
    calEvents: [
      { id: 1, name: 'Practice', type: 'practice', date: '2026-06-16', note: 'Sprint focus' },
      { id: 2, name: 'Practice', type: 'practice', date: '2026-06-18', note: 'Endurance' },
      { id: 3, name: 'Lap-a-thon', type: 'lapathon', date: '2026-06-21', note: 'Fundraiser' },
      { id: 4, name: 'vs Jefferson', type: 'meet', date: '2026-06-27', note: 'Dual meet' },
    ],
    meets: [],
    memories: [],
    nextId: 200
  };
}

// Seed DB if it doesn't exist
if (!fs.existsSync(DB_FILE)) writeDB(getDefaultDB());

// ── Coach auth ───────────────────────────────────────────
function sameText(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const hb = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const userOk = sameText(username, COACH_USER);
  const passOk = sameText(password, COACH_PASS);
  if (!(userOk && passOk)) return res.status(401).json({ error: 'Incorrect username or password.' });
  const token = crypto.randomBytes(24).toString('hex');
  sessions.add(token);
  res.json({ token });
});

function requireCoach(req, res, next) {
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || !sessions.has(token)) return res.status(401).json({ error: 'Coach login required.' });
  next();
}

// ── Meet lineup import (CSV / Google Sheet) ──────────────
class ImportError extends Error {}

// Minimal RFC-4180 CSV parser (quotes, escaped quotes, commas/newlines inside quotes)
function parseCSV(text) {
  text = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(v => String(v).trim() !== ''));
}

// Header names a coach might use -> our field names
const HEADER_ALIASES = {
  meet: ['meet', 'meetname', 'opponent', 'vs', 'competition'],
  date: ['date', 'meetdate'],
  location: ['location', 'venue', 'pool', 'site'],
  eventNo: ['eventno', 'eventnumber', 'event#', 'evt', 'evtno', 'eventnum'],
  event: ['event', 'eventname', 'race'],
  swimmer: ['swimmer', 'swimmers', 'name', 'swimmername', 'athlete'],
  lane: ['lane']
};

// Relays (e.g. "200 MR", "200 FR", "JV 200 FR", "400 Free Relay") are shown as just the relay: no lane.
// Uppercase MR/FR only, so an individual "200 Fr" (freestyle) is not mistaken for a relay.
const isRelayEvent = name => /relay/i.test(name) || /\b(MR|FR)\b/.test(name);

function normHeader(h) {
  return String(h || '').toLowerCase().replace(/[^a-z0-9#]/g, '');
}

function normDate(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const pad = n => String(n).padStart(2, '0');
  // build YYYY-MM-DD only if it is a real calendar date
  const ymd = (y, mo, d) => {
    y = +y; mo = +mo; d = +d;
    const dt = new Date(y, mo - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : '';
  };
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return ymd(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) return ymd(m[3].length === 2 ? '20' + m[3] : m[3], m[1], m[2]);
  const d = new Date(s);
  if (!isNaN(d)) return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  return '';
}

// rows (array of arrays, first = header) + optional overrides -> { meets: [...], skipped: [...] }
function buildMeetsFromRows(rows, defaults = {}) {
  if (rows.length < 2) throw new ImportError('The sheet has no rows to import.');
  const headers = rows[0].map(normHeader);
  const col = {};
  for (const [field, names] of Object.entries(HEADER_ALIASES)) {
    const i = headers.findIndex(h => names.includes(h));
    if (i >= 0) col[field] = i;
  }
  if (col.swimmer === undefined || col.event === undefined) {
    throw new ImportError(
      'Could not find the “Swimmer” and “Event” columns. Columns found: ' +
      rows[0].map(h => String(h).trim()).filter(Boolean).join(', ') +
      '. Use the template headers: Meet, Date, Location, Event #, Event, Swimmer, Lane.'
    );
  }
  const get = (r, f) => (col[f] === undefined ? '' : String(r[col[f]] ?? '').trim());

  const meets = new Map();
  const skipped = [];
  // meet-level cells can be filled only on the first row of a block; carry them down
  let cur = {
    name: (defaults.meet || '').trim(),
    date: normDate(defaults.date),
    location: (defaults.location || '').trim()
  };

  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const name = get(r, 'meet'), dateRaw = get(r, 'date');
    if (name) cur = { ...cur, name };
    if (dateRaw) {
      const d = normDate(dateRaw);
      if (!d) { skipped.push(`Row ${line}: could not read the date “${dateRaw}”.`); return; }
      cur = { ...cur, date: d };
    }
    if (get(r, 'location')) cur = { ...cur, location: get(r, 'location') };

    let swimmer = get(r, 'swimmer'), event = get(r, 'event'), eventNo = get(r, 'eventNo');
    if (!swimmer && !event) return; // blank-ish row
    if (!swimmer || !event) { skipped.push(`Row ${line}: needs both a swimmer and an event.`); return; }
    if (!cur.name) { skipped.push(`Row ${line}: no meet name (add a Meet column or fill in the meet name when importing).`); return; }
    if (!cur.date) { skipped.push(`Row ${line}: no date (add a Date column or fill in the date when importing).`); return; }

    // allow "Event 5: 200 IM" or "5 - 200 IM" in a single Event cell
    const combo = event.match(/^(?:event\s*)?(\d+)\s*[:\-–.]\s*(.+)$/i);
    if (combo && !eventNo) { eventNo = combo[1]; event = combo[2].trim(); }

    const key = cur.name.toLowerCase() + '|' + cur.date;
    if (!meets.has(key)) meets.set(key, { name: cur.name, date: cur.date, location: cur.location, entries: [] });
    const m = meets.get(key);
    if (cur.location && !m.location) m.location = cur.location;
    const laneNum = parseInt(get(r, 'lane'), 10);
    const relay = isRelayEvent(event);
    m.entries.push({
      swimmer,
      event,
      eventNo: eventNo && !isNaN(parseInt(eventNo, 10)) ? parseInt(eventNo, 10) : null,
      relay,
      lane: relay || isNaN(laneNum) ? null : laneNum
    });
  });

  const list = [...meets.values()];
  if (!list.length) {
    throw new ImportError('No valid lineup rows found.' + (skipped.length ? ' ' + skipped.slice(0, 3).join(' ') : ''));
  }
  return { meets: list, skipped };
}

// Turn a Google Sheets link into a CSV export link. Only docs.google.com is allowed.
function sheetCsvUrl(input) {
  let u;
  try { u = new URL(String(input || '').trim()); } catch { throw new ImportError('That doesn’t look like a link. Paste the Google Sheet’s URL.'); }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') {
    throw new ImportError('Only Google Sheets links (docs.google.com/spreadsheets/…) can be imported.');
  }
  // “Publish to web” links
  if (/^\/spreadsheets\/d\/e\/[\w-]+\/pub/.test(u.pathname)) {
    const gid = u.searchParams.get('gid');
    return `https://docs.google.com${u.pathname}?output=csv${gid ? '&gid=' + encodeURIComponent(gid) : ''}`;
  }
  const m = u.pathname.match(/^\/spreadsheets\/d\/([\w-]+)/);
  if (!m) throw new ImportError('Only Google Sheets links (docs.google.com/spreadsheets/…) can be imported.');
  const gid = u.searchParams.get('gid') || (u.hash.match(/gid=(\d+)/) || [])[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? '&gid=' + encodeURIComponent(gid) : ''}`;
}

async function fetchSheetCSV(url) {
  if (typeof fetch !== 'function') throw new ImportError('The server needs Node 18+ to read Google Sheets.');
  const csvUrl = sheetCsvUrl(url);
  let r;
  try {
    r = await fetch(csvUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
  } catch {
    throw new ImportError('Could not reach Google Sheets from the server. Try again, or upload the sheet as a CSV.');
  }
  const body = await r.text();
  const isHtml = /text\/html/i.test(r.headers.get('content-type') || '') || /^\s*<(!doctype|html)/i.test(body);
  if (!r.ok || isHtml) {
    throw new ImportError('Google wouldn’t share that sheet. Open it → Share → General access → “Anyone with the link” (Viewer), then try again.');
  }
  if (body.length > 2_000_000) throw new ImportError('That sheet is too large to import.');
  return body;
}

// Insert or replace meets (same name + date = same meet; re-importing replaces its lineup)
function saveMeets(db, parsed, sheetUrl) {
  const now = new Date().toISOString();
  const touched = [];
  for (const m of parsed) {
    let existing = db.meets.find(x => x.name.toLowerCase() === m.name.toLowerCase() && x.date === m.date);
    const created = !existing;
    if (!existing) {
      existing = { id: db.nextId++ };
      db.meets.push(existing);
    }
    Object.assign(existing, {
      name: m.name, date: m.date, location: m.location || existing.location || '',
      entries: m.entries, updated: now
    });
    if (sheetUrl) existing.sheetUrl = sheetUrl;
    touched.push({ id: existing.id, name: existing.name, date: existing.date, created, entries: m.entries.length, swimmers: new Set(m.entries.map(e => e.swimmer.toLowerCase())).size });
  }
  return touched;
}

function importResponse(db, touched, skipped) {
  return { ok: true, meets: publicMeets(db), imported: touched, skipped: skipped.slice(0, 10), skippedCount: skipped.length };
}

const overrides = b => ({ meet: b.meet, date: b.date, location: b.location });

// ── Meets API ────────────────────────────────────────────
app.get('/api/meets', (req, res) => res.json(publicMeets(readDB())));

// Coach-only: import from a Google Sheet link
app.post('/api/meets/import-sheet', requireCoach, async (req, res) => {
  try {
    const url = String(req.body.url || '').trim();
    const csv = await fetchSheetCSV(url);
    const { meets, skipped } = buildMeetsFromRows(parseCSV(csv), overrides(req.body));
    const db = readDB();
    const touched = saveMeets(db, meets, url);
    writeDB(db);
    res.json(importResponse(db, touched, skipped));
  } catch (e) {
    if (e instanceof ImportError) return res.status(400).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong importing that sheet.' });
  }
});

// Coach-only: import from an uploaded CSV (fallback when the sheet can’t be shared)
app.post('/api/meets/import-csv', requireCoach, (req, res) => {
  try {
    const { meets, skipped } = buildMeetsFromRows(parseCSV(req.body.csv), overrides(req.body));
    const db = readDB();
    const touched = saveMeets(db, meets, null);
    writeDB(db);
    res.json(importResponse(db, touched, skipped));
  } catch (e) {
    if (e instanceof ImportError) return res.status(400).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong importing that file.' });
  }
});

// Coach-only: import a lineup the browser already read out of a line-up PDF.
// body: { meet, date, location, entries: [{ eventNo, event, swimmer, lane }] }
app.post('/api/meets/import-entries', requireCoach, (req, res) => {
  try {
    const list = Array.isArray(req.body.entries) ? req.body.entries : [];
    if (!list.length) throw new ImportError('No swimmers were found in that file.');
    if (list.length > 5000) throw new ImportError('That lineup is too large to import.');
    const clip = (v, n) => String(v ?? '').trim().slice(0, n);
    const rows = [['Meet', 'Date', 'Location', 'Event #', 'Event', 'Swimmer', 'Lane']];
    for (const e of list) rows.push(['', '', '', clip(e.eventNo, 6), clip(e.event, 80), clip(e.swimmer, 80), clip(e.lane, 3)]);
    const { meets, skipped } = buildMeetsFromRows(rows, { meet: clip(req.body.meet, 120), date: req.body.date, location: clip(req.body.location, 120) });
    const db = readDB();
    const touched = saveMeets(db, meets, null);
    writeDB(db);
    res.json(importResponse(db, touched, skipped));
  } catch (e) {
    if (e instanceof ImportError) return res.status(400).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong importing that lineup.' });
  }
});

// Coach-only: re-read a meet’s saved Google Sheet
app.post('/api/meets/:id/resync', requireCoach, async (req, res) => {
  try {
    const db = readDB();
    const meet = db.meets.find(m => m.id === parseInt(req.params.id));
    if (!meet) return res.status(404).json({ error: 'Meet not found.' });
    if (!meet.sheetUrl) return res.status(400).json({ error: 'This meet was not imported from a Google Sheet.' });
    const csv = await fetchSheetCSV(meet.sheetUrl);
    const { meets, skipped } = buildMeetsFromRows(parseCSV(csv), { meet: meet.name, date: meet.date, location: meet.location });
    // keep only the rows for this meet if the sheet holds several
    const mine = meets.filter(m => m.name.toLowerCase() === meet.name.toLowerCase() && m.date === meet.date);
    if (!mine.length) throw new ImportError('That meet was not found in the sheet anymore (check the Meet and Date columns).');
    const touched = saveMeets(db, mine, meet.sheetUrl);
    writeDB(db);
    res.json(importResponse(db, touched, skipped));
  } catch (e) {
    if (e instanceof ImportError) return res.status(400).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong re-syncing that sheet.' });
  }
});

app.delete('/api/meets/:id', requireCoach, (req, res) => {
  const db = readDB();
  db.meets = db.meets.filter(m => m.id !== parseInt(req.params.id));
  writeDB(db);
  res.json({ ok: true, meets: publicMeets(db) });
});

// ── Memories (photos) ────────────────────────────────────
// Anyone can submit a photo; it stays "pending" until a coach approves it.
const memoryHits = new Map(); // ip -> recent submission times (simple spam guard)
const clipText = (v, n) => String(v ?? '').trim().slice(0, n);
const memoryPayload = db => ({ ok: true, memories: publicMemories(db), pending: pendingMemories(db) });

app.post('/api/memories', (req, res) => {
  const now = Date.now();
  const hits = (memoryHits.get(req.ip) || []).filter(t => now - t < 10 * 60 * 1000);
  if (hits.length >= 10) return res.status(429).json({ error: 'That’s a lot of photos! Please try again in a few minutes.' });

  // The page shrinks every photo to a JPEG first; double-check that here.
  const prefix = 'data:image/jpeg;base64,';
  const image = String(req.body.image || '');
  if (!image.startsWith(prefix)) return res.status(400).json({ error: 'Please choose a JPG or PNG photo.' });
  const buf = Buffer.from(image.slice(prefix.length), 'base64');
  if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'That photo is too large.' });
  if (buf.length < 1000 || !(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) {
    return res.status(400).json({ error: 'That file doesn’t look like a photo.' });
  }

  const db = readDB();
  if (db.memories.filter(m => m.status === 'pending').length >= 60) {
    return res.status(429).json({ error: 'Lots of photos are waiting for review right now. Please try again later.' });
  }
  const id = db.nextId++;
  const file = id + '.jpg';
  fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
  db.memories.push({
    id, file, status: 'pending',
    caption: clipText(req.body.caption, 200),
    name: clipText(req.body.name, 60),
    created: new Date().toISOString()
  });
  writeDB(db);
  hits.push(now);
  memoryHits.set(req.ip, hits);
  res.json({ ok: true });
});

// Coach-only: photos waiting for approval
app.get('/api/memories/pending', requireCoach, (req, res) => res.json({ pending: pendingMemories(readDB()) }));

app.post('/api/memories/:id/approve', requireCoach, (req, res) => {
  const db = readDB();
  const m = db.memories.find(x => x.id === parseInt(req.params.id));
  if (!m) return res.status(404).json({ error: 'Photo not found.' });
  m.status = 'approved';
  m.approved = new Date().toISOString();
  writeDB(db);
  res.json(memoryPayload(db));
});

// Coach-only: reject a pending photo or remove an approved one (deletes the file)
app.delete('/api/memories/:id', requireCoach, (req, res) => {
  const db = readDB();
  const m = db.memories.find(x => x.id === parseInt(req.params.id));
  if (m) {
    fs.unlink(path.join(UPLOAD_DIR, m.file), () => {});
    db.memories = db.memories.filter(x => x !== m);
    writeDB(db);
  }
  res.json(memoryPayload(db));
});

// The photo itself: public once approved; pending photos only for a logged-in coach
app.get('/api/memories/:id/photo', (req, res) => {
  const m = readDB().memories.find(x => x.id === parseInt(req.params.id));
  if (!m) return res.status(404).end();
  if (m.status !== 'approved') {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!sessions.has(token)) return res.status(404).end();
  }
  res.set('Cache-Control', m.status === 'approved' ? 'public, max-age=86400' : 'private, no-store');
  res.type('image/jpeg').sendFile(path.join(UPLOAD_DIR, m.file));
});

// ── API Routes ───────────────────────────────────────────

// Get all data at once (initial load)
app.get('/api/all', (req, res) => {
  const db = readDB();
  res.json({ ...db, meets: publicMeets(db), memories: publicMemories(db) });
});

// Save entire DB at once (simple sync from client)
app.post('/api/sync', (req, res) => {
  const db = readDB();
  const incoming = req.body;
  // Merge each collection
  ['events', 'times', 'team', 'announcements', 'calEvents'].forEach(key => {
    if (Array.isArray(incoming[key])) db[key] = incoming[key];
  });
  if (incoming.nextId) db.nextId = incoming.nextId;
  writeDB(db);
  res.json({ ok: true, nextId: db.nextId });
});

// Individual collection endpoints for granular updates
// EVENTS
app.get('/api/events', (req, res) => res.json(readDB().events));
app.post('/api/events', (req, res) => {
  const db = readDB();
  const item = { ...req.body, id: db.nextId++ };
  db.events.unshift(item);
  writeDB(db);
  res.json(item);
});
app.delete('/api/events/:id', (req, res) => {
  const db = readDB();
  db.events = db.events.filter(e => e.id !== parseInt(req.params.id));
  writeDB(db);
  res.json({ ok: true });
});

// TIMES
app.get('/api/times', (req, res) => res.json(readDB().times));
app.post('/api/times', (req, res) => {
  const db = readDB();
  const item = { ...req.body, id: db.nextId++ };
  db.times.unshift(item);
  writeDB(db);
  res.json(item);
});
app.delete('/api/times/:id', (req, res) => {
  const db = readDB();
  db.times = db.times.filter(t => t.id !== parseInt(req.params.id));
  writeDB(db);
  res.json({ ok: true });
});

// TEAM
app.get('/api/team', (req, res) => res.json(readDB().team));
app.post('/api/team', (req, res) => {
  const db = readDB();
  const item = { ...req.body, id: db.nextId++ };
  db.team.push(item);
  writeDB(db);
  res.json(item);
});
app.patch('/api/team/:id', (req, res) => {
  const db = readDB();
  const s = db.team.find(t => t.id === parseInt(req.params.id));
  if (s) Object.assign(s, req.body);
  writeDB(db);
  res.json(s || {});
});

// ANNOUNCEMENTS
app.get('/api/announcements', (req, res) => res.json(readDB().announcements));
app.post('/api/announcements', (req, res) => {
  const db = readDB();
  const item = { ...req.body, id: db.nextId++ };
  db.announcements.unshift(item);
  writeDB(db);
  res.json(item);
});
app.delete('/api/announcements/:id', (req, res) => {
  const db = readDB();
  db.announcements = db.announcements.filter(a => a.id !== parseInt(req.params.id));
  writeDB(db);
  res.json({ ok: true });
});

// CALENDAR
app.get('/api/cal', (req, res) => res.json(readDB().calEvents));
app.post('/api/cal', (req, res) => {
  const db = readDB();
  const item = { ...req.body, id: db.nextId++ };
  db.calEvents.push(item);
  writeDB(db);
  res.json(item);
});
app.delete('/api/cal/:id', (req, res) => {
  const db = readDB();
  db.calEvents = db.calEvents.filter(e => e.id !== parseInt(req.params.id));
  writeDB(db);
  res.json({ ok: true });
});

// Quick check that the NEW server is the one answering: open http://localhost:3000/api/health
app.get('/api/health', (req, res) => res.json({ ok: true, features: ['meets', 'memories'] }));

// Serve frontend for all other routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Always answer API errors (e.g. a request body that is too big) in JSON so the page can show a real message
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That photo is too large. Try a smaller one.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request could not be read.' });
  next(err);
});

const server = app.listen(PORT, () => console.log(`Westview Swim Team running on port ${PORT}  (meets + memories enabled)`));
server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `\nPort ${PORT} is already in use: an OLD copy of the server is still running, and the browser is talking to that one.\n` +
      `Stop it first (Ctrl+C in the terminal where it is running, or run:  lsof -ti :${PORT} | xargs kill ),\n` +
      `then start this one again.\n`
    );
    process.exit(1);
  }
  throw err;
});
