#!/usr/bin/env node
/* One command takes every real app screenshot the website shows.
 *
 *   node tools/web_shots.js                      every scene a page shows, into shots/app/
 *   node tools/web_shots.js --only=home,rituals  just these
 *   node tools/web_shots.js --out=/some/folder   somewhere else, to look before replacing
 *   node tools/web_shots.js --approve            also write the new hashes into tools/brand-images.json
 *                                                (the brand-images gate refuses an unapproved picture)
 *
 * It starts THIS tree's own tools/serve.js on a free port and proves the bytes served are the bytes
 * on disk, so a picture is never taken of another checkout. A scene that is the wrong screen, has a
 * banner on it, hides one of its own words under the app's chrome, or throws, is NOT written, and
 * the run exits 1. After a run, open every picture and read it: no gate can see "ugly" or "odd".
 *
 * Scenes: tools/web_shot_scenes.js. Pages are held to these files by tools/web_shots_check.js.
 */
process.env.TZ = 'Europe/London';
const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const W = require('./web_shot_scenes.js');
const dl = require('./gate_downloads');      // a scene that saves a file must not reach ~/Downloads
const { closeServer } = require('./close_server');   // every server here closes through the one helper

const ROOT = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ARGS = process.argv.slice(2);
const opt = (n) => (ARGS.find((a) => a.startsWith('--' + n + '=')) || '').slice(n.length + 3);
const ONLY = opt('only').split(',').filter(Boolean);
const OUT = opt('out') ? path.resolve(opt('out')) : path.join(ROOT, 'shots', 'app');
const APPROVE = ARGS.includes('--approve');
const QUALITY = 80;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.on('error', rej);
  s.listen(0, () => { const p = s.address().port; closeServer(s).then(() => res(p)); });
});
const get = (url) => new Promise((res, rej) => http.get(url, (r) => {
  const chunks = [];
  r.on('data', (d) => chunks.push(d));
  r.on('end', () => res({ status: r.statusCode, body: Buffer.concat(chunks) }));
}).on('error', rej));

async function serveThisTree() {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'tools', 'serve.js')], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  const base = 'http://127.0.0.1:' + port;
  const probes = ['app/index.html', 'app/sw.js'];
  for (let i = 0; i < 60; i++) { try { await get(base + '/app/sw.js'); break; } catch (e) { await sleep(100); } }
  for (const p of probes) {
    const served = await get(base + '/' + p);
    if (served.status !== 200 || sha(served.body) !== sha(fs.readFileSync(path.join(ROOT, p)))) {
      child.kill();
      throw new Error('the server on port ' + port + ' is not serving this tree (' + p + ' differs). Nothing captured.');
    }
  }
  return { base, child };
}

(async () => {
  const list = ONLY.length ? W.SCENES.filter((s) => ONLY.includes(s.name)) : W.SCENES.filter((s) => !s.pending);
  const unknown = ONLY.filter((n) => !W.SCENES.some((s) => s.name === n));
  if (unknown.length) throw new Error('no such scene: ' + unknown.join(', ') + '. Scenes: ' + W.SCENES.map((s) => s.name).join(', '));
  fs.mkdirSync(OUT, { recursive: true });
  const version = (/little-log-v\d+/.exec(fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8')) || ['?'])[0];
  const { base, child } = await serveThisTree();
  console.log('serving this tree (' + version + ') on ' + base + '\n');
  let browser;
  const made = [], failed = [];
  try {
    browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--lang=' + W.LOCALE], downloadBehavior: dl.downloadBehavior() });
    for (const s of list) {
      /* A fresh context per scene: no storage, service worker or cache carried from the last one. */
      const context = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
      const problems = [];
      try {
        const cdp = await page.createCDPSession();
        await cdp.send('Emulation.setLocaleOverride', { locale: W.LOCALE });
        await page.emulateTimezone(W.TZ);
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
        await page.evaluateOnNewDocument(W.pinClock, (s.pin || W.PIN) - Date.now());
        await page.setViewport(W.VIEWPORT);
        await W.stage(page, base, s, sleep);
        await page.evaluate(() => document.fonts && document.fonts.ready);
        await sleep(250);

        const seen = (await W.onScreenText(page)).replace(/\s+/g, ' ').toLowerCase();
        const must = s.must || [];
        if (must.length < 2) problems.push('a scene needs at least two must-show phrases');
        const missing = must.filter((m) => seen.indexOf(m.toLowerCase()) < 0);
        if (missing.length) problems.push('missing: ' + missing.join(' | '));
        const banned = W.ALWAYS_BANNED.concat(s.mustNot || []).filter((m) => seen.indexOf(m.toLowerCase()) >= 0);
        if (banned.length) problems.push('should not be here: ' + banned.join(' | '));
        for (const m of must.filter((x) => !missing.includes(x))) {
          const bad = await W.occludedText(page, m);
          if (bad.length) problems.push('covered: "' + m + '" (' + bad[0] + ')');
        }
        for (const sel of s.clear || []) {
          const bad = await W.occluded(page, sel);
          if (bad.length) problems.push('covered: ' + sel + ' (' + bad[0] + ')');
        }
        const half = await W.halfHidden(page);
        if (half.length) console.log('  note ' + s.name + ': partly under the app\'s own buttons: ' + half.join(' | '));
        const broken = await page.evaluate(() => [...document.images]
          .filter((i) => { const r = i.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < innerHeight && i.complete && !i.naturalWidth; })
          .map((i) => i.getAttribute('src')));
        if (broken.length) problems.push('broken picture on screen: ' + broken.join(' '));
        if (errors.length) problems.push('page error: ' + errors[0]);
        if (opt('dump') || ARGS.includes('--dump')) console.log('--- ' + s.name + ' on screen: ' + seen + '\n');

        if (!problems.length || ARGS.includes('--keep-failed')) {
          const file = path.join(OUT, s.name + (problems.length ? '.FAILED' : '') + '.webp');
          const buf = await page.screenshot({ type: 'webp', quality: QUALITY });
          fs.writeFileSync(file, buf);
          if (!problems.length) made.push({ name: s.name, file, kb: Math.round(buf.length / 1024), sha: sha(buf) });
        }
      } catch (e) {
        problems.push('threw: ' + (e && e.message ? e.message.slice(0, 200) : e));
      }
      if (problems.length) { failed.push(s.name); console.log('  FAIL ' + s.name + '\n         ' + problems.join('\n         ')); }
      else console.log('  ok   ' + s.name.padEnd(26) + made[made.length - 1].kb + ' KB');
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    child.kill();
  }

  if (APPROVE && made.length) approve(made, version);
  console.log('\n' + made.length + ' written to ' + path.relative(ROOT, OUT) + ' (' + (W.VIEWPORT.width * W.VIEWPORT.deviceScaleFactor) + 'x' + (W.VIEWPORT.height * W.VIEWPORT.deviceScaleFactor) + ' webp)'
    + (failed.length ? ', ' + failed.length + ' REFUSED: ' + failed.join(', ') : ''));
  console.log('Open and read every new picture before committing it.');
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e.message || e); process.exit(2); });

/* tools/brand-images.json lists every picture the site may serve, with its hash. */
function approve(made, version) {
  if (path.resolve(OUT) !== path.join(ROOT, 'shots', 'app')) { console.log('--approve ignored: pictures were written outside shots/app'); return; }
  const file = path.join(ROOT, 'tools', 'brand-images.json');
  const reg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const NAME = 'Real app screenshots on the website';
  let fam = reg.families.find((f) => f.name === NAME);
  if (!fam) { fam = { name: NAME, provenance: '', files: {} }; reg.families.push(fam); }
  fam.provenance = 'Captures of the running app (' + version + ') with an invented family, taken by tools/web_shots.js from the scenes in tools/web_shot_scenes.js. Nothing is drawn or edited.';
  const files = Object.assign({}, fam.files);
  made.forEach((m) => { files['shots/app/' + m.name + '.webp'] = m.sha; });
  const known = new Set(W.SCENES.map((s) => 'shots/app/' + s.name + '.webp'));
  fam.files = Object.fromEntries(Object.keys(files).sort().filter((k) => known.has(k) && fs.existsSync(path.join(ROOT, k))).map((k) => [k, files[k]]));
  fs.writeFileSync(file, JSON.stringify(reg, null, 1) + '\n');   // the layout tools/brand.py writes
  console.log('approved ' + made.length + ' hash(es) in tools/brand-images.json');
}
