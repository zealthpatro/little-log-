/* Web crash reports: the rules both ends share, in one place.
 *
 * app/crash.js (the page) scrubs a report before it leaves the phone, and worker.js scrubs it AGAIN with
 * the functions below before anything is stored, so a build of the page that forgot to scrub, or a client
 * that never ran it, still cannot land a family's id in D1. tools/web_crash_report.js and the admin's
 * Crashes section read the stored rows through summarize(), so the laptop and the dashboard cannot
 * disagree about what is spiking. test/web-crash.test.js holds the page's scrubber to this one, case by case.
 *
 * WHAT A REPORT MAY CARRY, AND NOTHING ELSE. The error's name, its message and the top frames of its stack
 * (function name, file path, line, column), all scrubbed; the build (the service worker cache, vNNN); the
 * platform (web, pwa, ios, android); the screen it happened on, from the app's fixed list of screen names.
 * Never a uid, a household, an entry, an email address, a URL query or fragment, or anything a family typed.
 *
 * THE SCRUB, in this order, on every string:
 *   1. URLs: the path alone, if the host is the page's own; any other host is <url>; a blob: URL is <blob>.
 *      Query and fragment always go, so an invite token or ?go= deep link never travels.
 *   2. Email addresses (and %40-encoded ones): <email>.
 *   3. Quoted text: "..." and `...` are always <str> (a JSON.parse error quotes the input it choked on).
 *      '...' stays only when it is a short code-like name, as in (reading 'babies'); otherwise <str>.
 *      Then a JSON web token (eyJ...): <token>.
 *   4. Id-like tokens, runs of [A-Za-z0-9_-] of 16 or more: <id> when the run has a digit, two capitals in
 *      a row, four capitals or more, or is 24 or longer, or follows a '/' (a path segment, as in
 *      households/<id>): unless it is lowercase words joined by hyphens, a file name such as
 *      firebase-firestore-compat. Firestore ids are 20, Firebase uids 28. A bare random 20 drawn from 62
 *      characters escapes all of these about once in 35,000; one in a path never does. A code name such as
 *      renderPregMoments (two capitals) or onAuthStateChanged (three) stays.
 *   5. Digits: any run of 6 or more, separators allowed between them (a phone number, a date): <n>.
 */

export const KINDS = ['error', 'rejection', 'resource', 'boot'];
export const PLATFORMS = ['web', 'pwa', 'ios', 'android'];
export const LIMITS = {
  BODY_BYTES: 4096,        // the whole report as sent
  MESSAGE: 300,            // characters of message kept
  FRAMES: 6,               // stack frames kept
  FN: 60, FILE: 120,       // per frame
  PER_LOAD: 5,             // reports a page load may send (the page enforces it)
  DAILY_CAP: 1000,         // reports stored per UTC day across everyone (ERR_DAILY_CAP overrides)
  RETAIN_DAYS: 30,
};

const URL_RE = /\b(?:https?|capacitor|file|blob|ionic|chrome-extension|moz-extension|safari-web-extension|webkit-masked-url):\/\/[^\s'"`()<>]*/gi;
const EMAIL_RE = /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*/gi;
const TOKEN_RE = /[A-Za-z0-9_-]{16,}/g;
const BLOB_RE = /\bblob:[^\s'"`()<>]*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g;
/* A single-quoted run opens after a space, a bracket or punctuation, never inside a word ("can't"). */
const SQUOTE_RE = /(^|[\s(\[{,:=])'([^'\n]{0,400})'(?=$|[\s)\]},.:;!?])/g;
const DIGITS_RE = /\d(?:[\s().+\/:-]?\d){5,}/g;

const WORDS_RE = /^[a-z]+(?:-[a-z]+)+$/;   // lowercase words joined by hyphens: a file name
export function idLike(t, afterSlash) {
  return /\d/.test(t) || /[A-Z]{2}/.test(t) || (t.match(/[A-Z]/g) || []).length >= 4
    || ((t.length >= 24 || afterSlash) && !WORDS_RE.test(t));
}

/* A URL as the page's own path, or <url>. ownHost is the host the page was served from. */
export function urlPart(u, ownHost) {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/i.exec(String(u));
  if (!m) return '<url>';
  const scheme = m[1].toLowerCase();
  if (scheme === 'blob') return '<blob>';
  const host = m[2].toLowerCase();
  if (!ownHost || host !== String(ownHost).toLowerCase()) return '<url>';
  return m[3] || '/';
}

export function scrubText(s, ownHost, max) {
  let t = String(s == null ? '' : s).slice(0, 4000);
  t = t.replace(BLOB_RE, '<blob>');
  t = t.replace(URL_RE, (u) => urlPart(u, ownHost));
  t = t.replace(EMAIL_RE, '<email>');
  t = t.replace(/"[^"\n]{0,400}"|“[^”\n]{0,400}”|`[^`\n]{0,400}`/g, '"<str>"');
  t = t.replace(SQUOTE_RE, (all, pre, inner) => (/^[A-Za-z_$][\w$.-]{0,39}$/.test(inner) ? all : pre + "'<str>'"));
  t = t.replace(JWT_RE, '<token>');
  t = t.replace(TOKEN_RE, (tok, at, all) => (idLike(tok, all.charAt(at - 1) === '/') ? '<id>' : tok));
  t = t.replace(DIGITS_RE, '<n>');
  t = t.replace(/\s+/g, ' ').trim();
  return t.slice(0, max || LIMITS.MESSAGE).trim();
}

/* A stack frame's file: the page's own path (scrubbed like any text), <other> for anywhere else. */
export function fileOf(u, ownHost) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^<(other|native|blob|url)>$/.test(s)) return s.replace('<url>', '<other>');
  if (/^\[?native code\]?$/i.test(s)) return '<native>';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s.charAt(0) === '/' ? scrubText(s, ownHost, LIMITS.FILE) : '<other>';
  const p = urlPart(s, ownHost);
  return p === '<url>' ? '<other>' : scrubText(p, ownHost, LIMITS.FILE);
}

const intIn = (v, lo, hi) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : 0; };

/* V8 ("    at fn (url:1:2)", "    at url:1:2") and JavaScriptCore / Gecko ("fn@url:1:2", "@url:1:2"). */
export function parseStack(stack, ownHost) {
  const out = [];
  for (const raw of String(stack || '').split('\n')) {
    if (out.length >= LIMITS.FRAMES) break;
    const line = raw.trim();
    let m = /^at\s+(?:(.*?)\s+\()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) m = /^(.*?)@(.+?):(\d+):(\d+)$/.exec(line);
    if (!m) continue;
    out.push({ fn: scrubText(m[1] || '', ownHost, LIMITS.FN), file: fileOf(m[2], ownHost), line: intIn(m[3], 0, 1e7), col: intIn(m[4], 0, 1e7) });
  }
  return out;
}

/* A report as the Worker will store it, or { ok: false, reason }. Everything is re-scrubbed here, whatever
   the page claims to have done: the page is a client, and a client is never trusted to have scrubbed. */
export function normalize(body, ownHost) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'shape' };
  if (body.v !== 1) return { ok: false, reason: 'version' };
  if (!KINDS.includes(body.kind)) return { ok: false, reason: 'kind' };
  const str = (v) => (typeof v === 'string' ? v : '');
  const name = /^[A-Za-z][\w$]{0,40}$/.test(str(body.name)) ? body.name : 'Error';
  const message = scrubText(str(body.message), ownHost, LIMITS.MESSAGE);
  const w = body.where && typeof body.where === 'object' ? body.where : {};
  const where = { file: fileOf(str(w.file), ownHost), line: intIn(w.line, 0, 1e7), col: intIn(w.col, 0, 1e7) };
  const frames = [];
  for (const f of Array.isArray(body.stack) ? body.stack.slice(0, LIMITS.FRAMES) : []) {
    if (!f || typeof f !== 'object') continue;
    frames.push({ fn: scrubText(str(f.fn), ownHost, LIMITS.FN), file: fileOf(str(f.file), ownHost), line: intIn(f.line, 0, 1e7), col: intIn(f.col, 0, 1e7) });
  }
  if (!where.file && frames.length) Object.assign(where, { file: frames[0].file, line: frames[0].line, col: frames[0].col });
  if (!message && !where.file) return { ok: false, reason: 'empty' };
  const build = /^v\d{1,5}$/.test(str(body.build)) ? body.build : 'v0';
  const platform = PLATFORMS.includes(body.platform) ? body.platform : 'web';
  const route = /^[a-z][a-z0-9_]{0,23}$/.test(str(body.route)) ? body.route : '';
  return { ok: true, report: { kind: body.kind, name, message, where, stack: frames, build, platform, route } };
}

/* What makes two reports the same crash. Not the line: index.html's lines move with every edit, and the
   same bug in the next build must stay one signature. The top frame's function name stands in for it;
   an anonymous top frame falls back to its line. */
export function signatureInput(r) {
  const top = r.stack && r.stack[0];
  const fn = top && top.fn ? top.fn : 'L' + (r.where && r.where.line);
  return [r.kind, r.name, r.message, (r.where && r.where.file) || '', fn].join('|');
}
export const frameText = (f) => (f.fn ? f.fn + ' ' : '') + '(' + (f.file || '?') + ':' + f.line + ':' + f.col + ')';

export const hourKey = (ms) => new Date(ms).toISOString().slice(0, 13);   // 2026-11-28T06
export const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const hourMs = (h) => Date.parse(h + ':00:00Z');
const buildNo = (b) => { const m = /^v(\d{1,5})$/.exec(String(b || '')); return m ? Number(m[1]) : -1; };

/* The D1 tables. Kept here so worker.js, the tests and the docs build the same ones. WITHOUT ROWID, so an
   upsert writes one row and no separate index entry. */
export const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS web_errors (sig TEXT NOT NULL, hour TEXT NOT NULL, build TEXT NOT NULL, platform TEXT NOT NULL, '
    + 'n INTEGER NOT NULL DEFAULT 0, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, PRIMARY KEY (sig, hour, build, platform)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS web_error_sigs (sig TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, message TEXT NOT NULL, '
    + 'file TEXT NOT NULL, line INTEGER NOT NULL, col INTEGER NOT NULL, stack TEXT NOT NULL, route TEXT NOT NULL, '
    + 'first_build TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS web_errors_total (day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)',
];

/* The last 24 hours, for the CLI and the admin. rows: web_errors rows (any window, at least the last 24
   hours plus each recent build's first day); sigs: web_error_sigs rows for those signatures.
   THE SPIKE. Cubby counts no page loads (that would be usage measurement, which USAGE_MODE governs), so a
   rate here is reports an hour, not reports per visit. Each build is measured over its own first 24 hours
   (or as many as it has had): the newest build against the newest earlier build that reported anything.
   Flagged when the newest has at least SPIKE_MIN reports and more than 3 times the earlier build's rate. A
   quiet weekend after a busy week can lower a rate on its own, so the flag says look, not roll back. */
export const SPIKE_MIN = 5, SPIKE_RATIO = 3;
export function summarize(rows, sigs, now) {
  const from = hourKey(now - 23 * 3600000);
  const recent = rows.filter((r) => r.hour >= from);
  const bySig = new Map();
  for (const r of recent) {
    const s = bySig.get(r.sig) || { sig: r.sig, n: 0, builds: new Set(), platforms: new Map(), last_at: 0 };
    s.n += Number(r.n) || 0; s.builds.add(r.build);
    s.platforms.set(r.platform, (s.platforms.get(r.platform) || 0) + (Number(r.n) || 0));
    s.last_at = Math.max(s.last_at, Number(r.last_at) || 0);
    bySig.set(r.sig, s);
  }
  const info = new Map((sigs || []).map((s) => [s.sig, s]));
  const top = [...bySig.values()].sort((a, b) => b.n - a.n || b.last_at - a.last_at || (a.sig < b.sig ? -1 : 1)).map((s) => {
    const i = info.get(s.sig) || {};
    return { sig: s.sig, n: s.n, kind: i.kind || '', name: i.name || '', message: i.message || '', file: i.file || '', line: Number(i.line) || 0,
      col: Number(i.col) || 0, route: i.route || '', first_build: i.first_build || '', builds: [...s.builds].sort((a, b) => buildNo(b) - buildNo(a)),
      platforms: Object.fromEntries([...s.platforms.entries()].sort()), first_at: Number(i.first_at) || 0, last_at: s.last_at,
      isNew: !!i.first_at && Number(i.first_at) >= now - 24 * 3600000 };
  });
  const total = top.reduce((a, s) => a + s.n, 0);

  const builds = new Map();
  for (const r of rows) {
    if (buildNo(r.build) < 0) continue;
    const b = builds.get(r.build) || { build: r.build, firstHour: r.hour, rows: [] };
    if (r.hour < b.firstHour) b.firstHour = r.hour;
    b.rows.push(r); builds.set(r.build, b);
  }
  const rateOf = (b) => {
    if (!b) return null;
    const start = hourMs(b.firstHour), end = start + 24 * 3600000;
    const n = b.rows.filter((r) => hourMs(r.hour) < end).reduce((a, r) => a + (Number(r.n) || 0), 0);
    const hours = Math.min(24, Math.max(1, (now - start) / 3600000));
    return { build: b.build, n, hours: Math.round(hours * 10) / 10, rate: n / hours };
  };
  const order = [...builds.values()].sort((a, b) => buildNo(b.build) - buildNo(a.build));
  const newest = rateOf(order[0]), previous = rateOf(order[1]);
  let spike = false, why = '';
  if (!newest) why = 'no reports from any build yet';
  else if (!previous) why = 'no earlier build to compare ' + newest.build + ' with';
  else {
    spike = newest.n >= SPIKE_MIN && newest.rate > SPIKE_RATIO * previous.rate;
    why = newest.build + ' ' + newest.rate.toFixed(2) + '/h over ' + newest.hours + ' h vs ' + previous.build + ' ' + previous.rate.toFixed(2) + '/h'
      + (spike ? '' : newest.n < SPIKE_MIN ? ' (fewer than ' + SPIKE_MIN + ' reports, too few to call)' : '');
  }
  return { from, total, top, newest, previous, spike, why };
}
