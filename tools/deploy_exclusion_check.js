/* Does production serve only what a parent should see? The repo IS the deploy.
 *
 *   node tools/deploy_exclusion_check.js                 static: .assetsignore names every internal path
 *   node tools/deploy_exclusion_check.js https://little-cubby.com   also ask production for each one
 *   node tools/deploy_exclusion_check.js --self-test     prove the static half can go red
 *
 * WHY. wrangler.toml deploys [assets] directory="./", the whole repository, and .assetsignore is the
 * only thing standing between a tracked file and a public URL. On 2026-09-07 production was serving
 * .githooks/pre-push, .github/workflows/gates.yml, test/rules-test.js and firebase.json. None held a
 * secret. That is luck: the next test fixture or workflow that embeds a key would be live the moment
 * it was pushed. So this holds two things: the deny-list NAMES each internal path (static, every run),
 * and production ANSWERS 404 for each of them (live, with a 200 control so it cannot pass on a dead
 * host). A 404 from a host that is down looks the same as a 404 from an exclusion; the control is
 * what tells them apart.
 *
 * A named list only covers what someone remembered. So it also walks the tree for KEY-SHAPED files
 * (*.p8, *.key, *.pem, service-account JSON, keystores, .env, provisioning profiles, and any small text
 * file holding a private key) and asks git, with real gitignore semantics, whether .assetsignore keeps
 * each one off the site. The next secret dir goes red the day it appears, not the day someone audits.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');
const BASE = (process.argv.slice(2).find((a) => /^https?:\/\//.test(a)) || '').replace(/\/$/, '');

/* Internal and never a parent's business. Each must appear in .assetsignore as a bare name. ios and
   android are gitignored (never tracked, so never deployed); they are listed so the intent is explicit
   if that ever changes, not because they were exposed. The five that WERE exposed on 2026-09-07 were
   .githooks, .github, test and firebase.json. */
const INTERNAL = ['.git', '.claude', '.githooks', '.github', 'tools', 'test', 'workers', 'worker.js',
  'wrangler.toml', 'firestore.rules', 'firestore.indexes.json', 'firebase.json', '.assetsignore', '.gitignore', '.nvmrc', 'package.json',
  'package-lock.json', 'node_modules', 'serviceAccountKey.json', 'articles-drafts', 'ios', 'android',
  // The widgets' native source (plan 1 Task 6): Swift, Kotlin and Android strings, none of it a public page.
  'native-ios', 'native-android',
  // Internal material that was publicly served until 2026-10-22, including a security dashboard.
  'design', 'docs', 'schema', 'social', 'storage.rules',
  /* Gitignored, so a git-based deploy never sees them, and that is the only reason they were safe. The
     README documents a manual `npx wrangler deploy`, which uploads the FOLDER and reads .assetsignore,
     never .gitignore. On the founder's Mac, credentials/ holds the App Store .p8 keys and a Firebase
     admin service-account JSON, art-src/ holds image-API keys, native-build/ the TestFlight export
     config, and _local/ is scratch that must never ship. Nothing was exposed as of 2026-09-24 (live
     404s checked; every inspectable deploy was git-based), but that was the deploy path, not the list. */
  'credentials', 'art-src', 'native-build', '_local',
  /* The admin Worker (Cubby Ops). Already inside `workers`; named on its own as well so that removing
     the broad line one day cannot put the admin's code on the public site (admin spec §4.1, S35). */
  'workers/admin',
  /* The Paddle billing Worker, on its own line for the same reason (Paddle plan PR1). */
  'workers/pro-billing',
  /* Local working folders (WORK_DIRS below): wrangler's cache and state, and screenshot proof sets. */
  '.wrangler', 'proof'];
/* One concrete public URL per excluded class, asked of production. */
const MUST_404 = ['.githooks/pre-push', '.githooks/pre-commit', '.github/workflows/gates.yml', 'test/rules-test.js',
  'firebase.json', 'firestore.indexes.json', 'tools/gates.js', 'wrangler.toml', 'worker.js', 'firestore.rules', '.assetsignore', 'CLAUDE.md',
  'ios/App/App/capacitor.config.json', 'android/app/build.gradle', '.claude/settings.json',
  // Was 200 until 2026-10-22: an internal security dashboard, the published rules, and the storage rules.
  'design/audit', 'design/firestore.published.rules', 'storage.rules',
  // The admin Worker's entry file and config (admin spec S35): production must 404 both.
  'workers/admin/src/index.mjs', 'workers/admin/wrangler.toml',
  // The Paddle billing Worker's rules module (Paddle plan PR1), its router and its pages (PR1b), its store and its
  // Paddle client (PR2).
  'workers/pro-billing/paddle-core.js', 'workers/pro-billing/worker-paddle.js', 'workers/pro-billing/pay-page.js',
  'workers/pro-billing/billing-store.js', 'workers/pro-billing/paddle-api.js',
  // The widgets' generated native files (plan 1 Task 6): committed, so a deploy of the folder would serve them.
  'native-ios/CubbyWidget/Generated.swift', 'native-android/app/src/main/res/values/widget_strings.xml'];
const MUST_200 = ['/', '/app/'];

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 220) : '')); } };

function checkStatic(text, label) {
  const names = new Set(text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
  console.log('\n' + label);
  ok('*.md is excluded, so no doc in this repo deploys', names.has('*.md'));
  const missing = INTERNAL.filter((p) => !names.has(p));
  ok('every internal path is named in .assetsignore', missing.length === 0, 'missing: ' + missing.join(', '));
  return missing.length === 0;
}

/* Key-shaped by name. .p12 and .jks (Apple certificates, Android keystores) and .dev.vars (wrangler's
   local secrets file) are here because they are the same thing under another extension. */
const KEY_NAME = [/\.p8$/i, /\.key$/i, /\.pem$/i, /serviceaccount/i, /service-account/i, /adminsdk/i,
  /\.keystore$/i, /^\.env/i, /\.mobileprovision$/i, /\.p12$/i, /\.jks$/i, /^\.dev\.vars$/];
/* Key-shaped by content, for the service-account JSON somebody renamed. Small text files only. */
const KEY_BYTES = /-----BEGIN [A-Z ]*PRIVATE KEY-----|"private_key"\s*:/;
const TEXTY = new Set(['', '.json', '.txt', '.pem', '.key', '.p8', '.env', '.vars', '.plist', '.xml',
  '.yml', '.yaml', '.ini', '.cfg', '.conf', '.properties', '.toml', '.js', '.mjs', '.cjs', '.ts', '.html', '.py', '.sh']);
/* Not walked, for speed (node_modules alone is 40,000 entries). Each one is itself asked of
   .assetsignore below, so skipping one can never hide an uncovered key. */
const SKIP_NAME = new Set(['.git', 'node_modules']);
const SKIP_PATH = new Set(['.claude/worktrees']);
/* Local working folders that hold this machine's data, not the site's: wrangler's cache and state
   (.wrangler/cache/cf.json records this machine's location and network; `wrangler dev` writes one next to
   whichever wrangler file it ran, workers/admin/ included) and screenshot proof sets (proof/, every admin
   screen with sample data). Neither is key-shaped, so the key walk alone passed them. Each, at any depth,
   must be kept off the site (a manual `npx wrangler deploy` uploads the folder) AND out of git (a
   `git add -A` publishes to the public repo). */
const WORK_DIRS = new Set(['.wrangler', 'proof']);
const WORK_PROBES = ['.wrangler/', 'proof/', 'workers/admin/.wrangler/', 'app/.wrangler/'];

function walk(root) {
  const hits = [], skipped = [], work = [], stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_NAME.has(e.name) || SKIP_PATH.has(r)) skipped.push(r + '/');
        else { if (WORK_DIRS.has(e.name)) work.push(r + '/'); stack.push(r); }
        continue;
      }
      // Files, and symlinks by their own name (never followed).
      if (KEY_NAME.some((re) => re.test(e.name))) { hits.push({ rel: r, why: 'name' }); continue; }
      if (!e.isFile() || !TEXTY.has(path.extname(e.name).toLowerCase())) continue;
      try {
        const abs = path.join(root, r);
        if (fs.statSync(abs).size <= 512 * 1024 && KEY_BYTES.test(fs.readFileSync(abs, 'utf8'))) hits.push({ rel: r, why: 'a private key inside' });
      } catch (err) {}
    }
  }
  return { hits, skipped, work };
}

/* git with nothing of this machine's in it. Inside a hook git exports GIT_DIR and friends, which
   would point check-ignore at the REAL repo and its .gitignore (which ignores *.p8): a false pass. */
function cleanGitEnv() {
  const env = {};
  for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) env[k] = process.env[k];
  return Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull });
}
/* Which of `rels` would .assetsignore keep off the site? Asked of `git check-ignore --no-index` in a
   throwaway repo whose ONLY ignore file is a copy of .assetsignore: no .gitignore, an empty
   info/exclude, no global excludes. Wrangler reads .assetsignore with gitignore rules, so this is
   the same question wrangler asks. Returns path -> the pattern that covers it, or null. */
function coverage(ignoreText, rels) {
  const out = new Map(rels.map((r) => [r, null]));
  if (!rels.length) return out;
  const env = cleanGitEnv();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-assetsignore-'));
  const init = spawnSync('git', ['init', '-q', tmp], { env });
  if (init.status !== 0) throw new Error('git init failed: ' + init.stderr);
  fs.writeFileSync(path.join(tmp, '.gitignore'), ignoreText);
  fs.writeFileSync(path.join(tmp, '.git', 'info', 'exclude'), '');
  const r = spawnSync('git', ['-c', 'core.excludesFile=' + os.devNull, 'check-ignore', '--no-index', '--stdin', '-z', '-v'],
    { cwd: tmp, env, input: rels.join('\0') + '\0' });
  // 0: some matched, 1: none matched, anything else: git itself failed, and that must not read as "none".
  if (r.status !== 0 && r.status !== 1) throw new Error('git check-ignore failed (' + r.status + '): ' + r.stderr);
  const f = r.stdout.toString().split('\0');
  for (let i = 0; i + 3 < f.length; i += 4) if (!f[i + 2].startsWith('!')) out.set(f[i + 3], f[i + 2]);
  return out;
}

/* Where a manual deploy could run from: this checkout, and the primary one when this is a worktree.
   The keys live only in the primary (they are gitignored, so no worktree has them), and a gate that
   only looked here would never see them from the worktrees every push comes from. */
function roots() {
  const out = [path.resolve(ROOT)];
  const r = spawnSync('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { env: cleanGitEnv() });
  if (r.status === 0) {
    const main = path.dirname(r.stdout.toString().trim());
    try { if (fs.realpathSync(main) !== fs.realpathSync(ROOT) && fs.existsSync(path.join(main, '.assetsignore'))) out.push(main); } catch (e) {}
  }
  return out;
}

function checkKeys(ignoreText, root, label) {
  const { hits, skipped } = walk(root);
  const cov = coverage(ignoreText, hits.map((h) => h.rel).concat(skipped));
  console.log('\n' + label);
  const bare = skipped.filter((s) => !cov.get(s));
  ok('every directory this walk skips is itself kept off the site', bare.length === 0, 'skipped but NOT in .assetsignore: ' + bare.join(', '));
  const open = hits.filter((h) => !cov.get(h.rel));
  open.forEach((h) => ok('kept off the site: ' + h.rel + ' (key-shaped by ' + h.why + ')', false,
    'add its directory to .assetsignore (and INTERNAL above), or move it out of the repo'));
  if (!open.length) {
    const by = {};
    hits.forEach((h) => { const p = cov.get(h.rel); by[p] = (by[p] || 0) + 1; });
    const how = Object.keys(by).map((p) => p + ': ' + by[p]).join(', ');
    ok(hits.length ? hits.length + ' key-shaped files, every one kept off the site (' + how + ')' : 'no key-shaped files here', true);
  }
  return open.map((h) => h.rel);
}

/* Working folders (WORK_DIRS): the rule exists whether or not one is on disk today (the probes), and
   every one the walk finds is covered, by .assetsignore for the site and by .gitignore for the repo. */
function checkWork(assetsText, gitText, root, label) {
  const { work } = walk(root);
  const asks = WORK_PROBES.concat(work.filter((w) => !WORK_PROBES.includes(w)));
  const site = coverage(assetsText, asks), repo = coverage(gitText, asks);
  const served = asks.filter((w) => !site.get(w)), tracked = asks.filter((w) => !repo.get(w));
  console.log('\n' + label);
  ok('every working folder (' + [...WORK_DIRS].join(', ') + ') is kept off the site, ' + (work.length ? work.length + ' found here' : 'none on disk here') + ' plus ' + WORK_PROBES.length + ' probes',
    served.length === 0, 'NOT in .assetsignore: ' + served.join(', '));
  ok('and out of git, so a `git add -A` cannot publish one to the public repo', tracked.length === 0, 'NOT in .gitignore: ' + tracked.join(', '));
  return served.length + tracked.length;
}

/* A Worker of its own under workers/ (the admin Worker: admin spec §4.1, S5, S35; the Paddle billing Worker:
   Paddle plan PR1, held to the same bar). Three things, each able to go red:
   1. every TRACKED file under its directory is kept off the main site by .assetsignore, as git's
      check-ignore reads it (the same rules wrangler applies), and still is with the broad `workers`
      line removed, so its own explicit line carries it;
   2. no key-shaped file exists under its directory AT ALL, fenced or not: its secrets live only in
      Worker secrets (wrangler secret put);
   3. its wrangler file has no second front door: workers_dev = false, preview_urls = false, and no
      [assets] directory unless run_worker_first = true; no secret name is assigned anywhere in it; and
      the route is its own host. The billing Worker's file is held to more (billingConfig, below). */
const ADMIN_SECRETS = ['ACCESS_AUD', 'ACCESS_TEAM_DOMAIN', 'ADMIN_PEOPLE', 'FIREBASE_READER_SA', 'INTERNAL_UIDS'];
const BILLING_SECRETS = ['PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET', 'FIREBASE_SA_KEY', 'BILLING_BIND_SECRET',
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'LEMONSQUEEZY_API_KEY', 'LS_WEBHOOK_SECRET'];
const ADMIN_W = { name: 'the admin Worker', dir: 'workers/admin', secrets: ADMIN_SECRETS,
  route: { re: /^\s*routes\s*=.*admin\.little-cubby\.com/m, says: 'the route is not admin.little-cubby.com' } };
/* The billing Worker's file as this step ships it (Paddle plan PR1b). Its one door is the pay.little-cubby.com
   Custom Domain, nothing else (no zone route, no second pattern); it runs the Paddle router, not the Stripe
   worker.js still kept beside it; the pay page's policy is strict and both switches are off. Go-live A changes
   BILLING_STEP in the same PR that changes the values. Each rate-limit namespace id it declares is its own,
   never one the main or admin Worker uses (plan decision 13: the billing limiters get their own ids). */
const BILLING_STEP = { main: 'worker-paddle.js', host: 'pay.little-cubby.com', vars: { CSP_MODE: 'strict', PAY_PAGE: 'off', SELLING: 'off' } };
/* A commented-out limiter starts with # and is not matched. */
function namespaceIds(text) {
  return [...String(text).matchAll(/^\s*namespace_id\s*=\s*"?(\d+)"?/gm)].map((m) => m[1]);
}
function billingConfig(code, root) {
  const bad = [];
  const main = (/^\s*main\s*=\s*"([^"]*)"\s*$/m.exec(code) || [])[1];
  if (main !== BILLING_STEP.main) bad.push('main is ' + JSON.stringify(main || null) + ', not "' + BILLING_STEP.main + '"');
  const routes = /^\s*routes\s*=\s*\[([^\]]*)\]/m.exec(code);
  const entries = routes ? [...routes[1].matchAll(/\{([^}]*)\}/g)].map((m) => m[1]) : [];
  const own = entries.length === 1 && /\bpattern\s*=\s*"([^"]*)"/.exec(entries[0]) && /\bpattern\s*=\s*"([^"]*)"/.exec(entries[0])[1] === BILLING_STEP.host
    && /\bcustom_domain\s*=\s*true\b/.test(entries[0]);
  if (!own) bad.push('the routes are not exactly one Custom Domain, ' + BILLING_STEP.host);
  if (/^\s*route\s*=/m.test(code) || /^\s*\[\[\s*routes\s*\]\]/m.test(code)) bad.push('a second way to declare a route (route = or [[routes]])');
  /* One file, one Worker: an [env.*] table is a second set of doors, routes and switches for `wrangler deploy --env`. */
  const envs = [...code.matchAll(/^\s*\[\[?\s*(env\.[^\]\s]*)/gm)].map((m) => m[1]);
  if (envs.length) bad.push('an [env] table (' + [...new Set(envs)].join(', ') + '), a second Worker in this file');
  /* Each door line once, so the one checkDoors finds is the only one (a second could say true). */
  for (const k of ['routes', 'workers_dev', 'preview_urls']) {
    const n = (code.match(new RegExp('^\\s*' + k + '\\s*=', 'gm')) || []).length;
    if (n > 1) bad.push(k + ' is set ' + n + ' times');
  }
  const vars = /^\s*\[vars\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(code);
  for (const [k, want] of Object.entries(BILLING_STEP.vars)) {
    const got = vars ? (new RegExp('^\\s*' + k + '\\s*=\\s*"([^"]*)"\\s*$', 'm').exec(vars[1]) || [])[1] : undefined;
    if (got !== want) bad.push(k + ' is ' + JSON.stringify(got === undefined ? null : got) + ', not "' + want + '" for this step');
  }
  const theirs = new Set();
  for (const f of ['wrangler.toml', 'workers/admin/wrangler.toml']) {
    try { namespaceIds(fs.readFileSync(path.join(root, ...f.split('/')), 'utf8')).forEach((id) => theirs.add(id)); } catch (e) { /* not in this tree */ }
  }
  const mine = namespaceIds(code);
  const clash = mine.filter((id) => theirs.has(id));
  if (clash.length) bad.push('rate-limit namespace id ' + clash.join(', ') + ' is also the main or admin Worker\'s');
  if (new Set(mine).size !== mine.length) bad.push('a rate-limit namespace id is declared twice');
  return bad;
}
const BILLING_W = { name: 'the Paddle billing Worker', dir: 'workers/pro-billing', secrets: BILLING_SECRETS, route: null, config: billingConfig };
function trackedUnder(root, dir) {
  const r = spawnSync('git', ['-C', root, 'ls-files', '-z', dir], { env: cleanGitEnv() });
  return r.status === 0 ? r.stdout.toString().split('\0').filter(Boolean) : [];
}
function adminFiles(root) { return trackedUnder(root, ADMIN_W.dir); }
function checkDoors(text, label, w, root) {
  const code = text.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');
  const bad = [];
  if (!/^\s*workers_dev\s*=\s*false\s*$/m.test(code)) bad.push('workers_dev = false is missing');
  if (!/^\s*preview_urls\s*=\s*false\s*$/m.test(code)) bad.push('preview_urls = false is missing');
  const assets = /^\s*\[assets\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(code);
  if (assets && !/^\s*run_worker_first\s*=\s*true\s*$/m.test(assets[1])) bad.push('[assets] without run_worker_first = true');
  for (const n of w.secrets) if (new RegExp('^\\s*' + n + '\\s*=', 'm').test(code)) bad.push(n + ' is written into the file');
  if (w.route && !w.route.re.test(code)) bad.push(w.route.says);
  if (w.config) bad.push(...w.config(code, root || ROOT));
  ok(label + ': no second front door, no [assets] before the check, no secret in the file' + (w.config ? ', and this step\'s door, router, policy and switches' : ''), bad.length === 0, bad.join('; '));
  return bad;
}
function checkAdminWrangler(text, label) { return checkDoors(text, label, ADMIN_W); }
function checkWorkerDir(ignoreText, root, label, files, w) {
  console.log('\n' + label);
  files = files || trackedUnder(root, w.dir);
  ok(w.name + ' has tracked files to check (' + files.length + ')', files.length > 0);
  const cov = coverage(ignoreText, files);
  const open = files.filter((f) => !cov.get(f));
  ok('every tracked file under ' + w.dir + '/ is kept off the main site', open.length === 0, 'served: ' + open.slice(0, 5).join(', '));
  const narrow = ignoreText.split('\n').filter((l) => l.trim() !== 'workers').join('\n');
  const cov2 = coverage(narrow, files);
  const open2 = files.filter((f) => !cov2.get(f));
  ok('and still is with the broad `workers` line gone (the explicit ' + w.dir + ' line holds)', open2.length === 0, 'served: ' + open2.slice(0, 5).join(', '));
  const { hits } = walk(path.join(root, ...w.dir.split('/')));
  ok('no key-shaped file exists under ' + w.dir + '/ at all', hits.length === 0, hits.map((h) => h.rel + ' (' + h.why + ')').join(', '));
  let toml = '';
  try { toml = fs.readFileSync(path.join(root, ...w.dir.split('/'), 'wrangler.toml'), 'utf8'); } catch (e) {}
  ok(w.dir + '/wrangler.toml exists', !!toml);
  checkDoors(toml, w.dir + '/wrangler.toml', w, root);
  return open.length + open2.length + hits.length;
}
function checkAdmin(ignoreText, root, label, files) { return checkWorkerDir(ignoreText, root, label, files, ADMIN_W); }
function checkBilling(ignoreText, root, label, files) { return checkWorkerDir(ignoreText, root, label, files, BILLING_W); }

(async () => {
  console.log('\ndeploy exclusion: the repo is the deploy, so what is the deny-list missing?');
  const real = fs.readFileSync(path.join(ROOT, '.assetsignore'), 'utf8');
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  checkStatic(real, 'static, this checkout');
  for (const r of roots()) {
    try { checkKeys(real, r, 'key-shaped files, ' + r + (r === path.resolve(ROOT) ? '' : ' (the primary checkout, where the gitignored keys actually live)')); }
    catch (e) { ok('the key-shape walk ran in ' + r, false, e.message); }
    try { checkWork(real, gitignore, r, 'working folders, ' + r); }
    catch (e) { ok('the working-folder walk ran in ' + r, false, e.message); }
  }

  try { checkAdmin(real, path.resolve(ROOT), 'the admin Worker, workers/admin/'); }
  catch (e) { ok('the admin check ran', false, e.message); }
  try { checkBilling(real, path.resolve(ROOT), 'the Paddle billing Worker, workers/pro-billing/'); }
  catch (e) { ok('the billing check ran', false, e.message); }

  if (BASE) {
    console.log('\nlive, ' + BASE);
    const status = async (u) => { try { const r = await fetch(BASE + (u.startsWith('/') ? u : '/' + u), { redirect: 'manual' }); return r.status; } catch (e) { return 0; } };
    const ctrl = await Promise.all(MUST_200.map(status));
    ok('the host is up and serving the app (control, so 404s below mean something)', ctrl.every((s) => s === 200), MUST_200.map((u, i) => u + '=' + ctrl[i]).join(' '));
    for (const u of MUST_404) {
      const s = await status(u);
      /* The HOST goes in the label, not the word "production". This gate was wired to the local
         server for months and every line still read "production does NOT serve ...", which is how a
         localhost result got reported as a production exposure. Name what you actually asked. */
      ok(BASE + ' does NOT serve ' + u + ' (' + s + ')', s === 404 || s === 403, 'got ' + s);
    }
  } else {
    console.log('\n(pass a base URL to also ask production; the pre-push suite runs the static half)');
  }

  if (SELF_TEST) {
    console.log('\nself-test');
    const before = fail; const quiet = console.log; console.log = () => {};
    const stripped = real.split('\n').filter((l) => l.trim() !== '.githooks' && l.trim() !== 'test').join('\n');
    checkStatic(stripped, 'scratch');
    console.log = quiet;
    const staged = fail - before; fail = before;
    ok('a deny-list missing .githooks and test goes RED', staged >= 1, staged);

    /* Plant keys where .assetsignore has never looked, in a scratch tree carrying the real
       .assetsignore. Three decoys would each ignore them if git were allowed to ask: the scratch
       tree's own .gitignore, a global excludes file (via XDG_CONFIG_HOME), and a GIT_DIR like the
       one a hook exports. Only .assetsignore may answer, so this must still go red. */
    const scratch = (files) => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-keyshape-'));
      for (const [rel, body] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
        fs.writeFileSync(path.join(d, rel), body);
      }
      return d;
    };
    const PK = '-----BEGIN ' + 'PRIVATE KEY-----\\nnot a key\\n-----END ' + 'PRIVATE KEY-----\\n';
    const tree = scratch({
      '.assetsignore': real,
      '.gitignore': 'unlisted-secrets/\n*.p8\n*.json\n',
      'unlisted-secrets/AuthKey_SELFTEST.p8': 'not a key',
      'unlisted-secrets/renamed.json': '{"type": "service_account", "private' + '_key": "' + PK + '"}',
      'credentials/AuthKey_SELFTEST.p8': 'not a key',
      'app/notes.txt': 'nothing here',
    });
    const xdg = scratch({ 'git/ignore': 'unlisted-secrets/\n*.p8\n*.json\n' });
    const decoy = scratch({});
    spawnSync('git', ['init', '-q', decoy], { env: cleanGitEnv() });
    fs.writeFileSync(path.join(decoy, '.git', 'info', 'exclude'), 'unlisted-secrets/\n*.p8\n*.json\n');
    const saved = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, GIT_DIR: process.env.GIT_DIR };
    process.env.XDG_CONFIG_HOME = xdg; process.env.GIT_DIR = path.join(decoy, '.git');
    let open = null, err = null;
    console.log = () => {};
    const before2 = fail;
    try { open = checkKeys(real, tree, 'scratch'); } catch (e) { err = e.message; }
    fail = before2; console.log = quiet;
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    open = open || [];
    ok('a .p8 planted in an unlisted dir goes RED, though three decoy ignore files cover it', open.includes('unlisted-secrets/AuthKey_SELFTEST.p8'), err || open);
    ok('so does a renamed service-account JSON, found by what is inside it', open.includes('unlisted-secrets/renamed.json'), err || open);
    ok('the same .p8 under credentials/ is kept off the site', !open.includes('credentials/AuthKey_SELFTEST.p8') && !err, err || open);
    ok('and nothing else is flagged', open.length === 2, err || open);

    /* The walk skips node_modules for speed. That is only safe while .assetsignore covers it. */
    const deps = scratch({ 'node_modules/pkg/index.js': '' });
    const noDeps = real.split('\n').filter((l) => l.trim() !== 'node_modules').join('\n');
    console.log = () => {};
    const before3 = fail; checkKeys(noDeps, deps, 'scratch'); const staged3 = fail - before3;
    const before4 = fail; checkKeys(real, deps, 'scratch'); const staged4 = fail - before4;
    fail = before3; console.log = quiet;
    ok('a skipped node_modules that .assetsignore stops covering goes RED', staged3 >= 1, staged3);
    ok('and is fine while it does', staged4 === 0, staged4);

    /* Working folders (N10): wrangler's cache with this machine's location, and a proof set of screenshots,
       planted at the root and under workers/admin/. Covered by the real files; RED when either line goes. */
    const workTree = scratch({ '.wrangler/cache/cf.json': '{"colo":"SELFTEST"}', 'proof/admin-overview-390.png': 'png',
      'workers/admin/.wrangler/tmp/bundle/index.js': '', 'app/index.html': '<p>public</p>' });
    const drop = (text, names) => text.split('\n').filter((l) => !names.includes(l.trim())).join('\n');
    const reds2 = (fn) => { const b = fail; console.log = () => {}; let n; try { fn(); } catch (e) { n = -1; } console.log = quiet; n = n === -1 ? -1 : fail - b; fail = b; return n; };
    ok('working folders planted at the root and under workers/admin/: covered by the real .assetsignore and .gitignore', reds2(() => checkWork(real, gitignore, workTree, 'scratch')) === 0);
    ok('.wrangler missing from .assetsignore goes RED', reds2(() => checkWork(drop(real, ['.wrangler']), gitignore, workTree, 'scratch')) >= 1);
    ok('proof missing from .assetsignore goes RED', reds2(() => checkWork(drop(real, ['proof']), gitignore, workTree, 'scratch')) >= 1);
    ok('.wrangler missing from .gitignore goes RED', reds2(() => checkWork(real, drop(gitignore, ['.wrangler/']), workTree, 'scratch')) >= 1);
    ok('proof missing from .gitignore goes RED', reds2(() => checkWork(real, drop(gitignore, ['proof/']), workTree, 'scratch')) >= 1);
    ok('and with neither line in either file, even an empty tree goes RED (the probes)', reds2(() => checkWork(drop(real, ['.wrangler', 'proof']), drop(gitignore, ['.wrangler/', 'proof/']), scratch({}), 'scratch')) >= 2);
    const deep = scratch({ 'articles/some-guide/proof/shot.png': 'png' });
    ok('a proof folder deep in the tree is found and judged too', reds2(() => checkWork(drop(real, ['proof']), gitignore, deep, 'scratch')) >= 1);

    /* The admin Worker, staged in scratch trees. */
    const adminTree = (extra, toml) => {
      const files = Object.assign({ '.assetsignore': real, 'workers/admin/src/index.mjs': 'export default {}', 'workers/admin/wrangler.toml': toml }, extra || {});
      const d = scratch(files);
      return { d, files: Object.keys(files).filter((f) => f.startsWith('workers/admin/')) };
    };
    const goodToml = fs.readFileSync(path.join(ROOT, 'workers', 'admin', 'wrangler.toml'), 'utf8');
    const reds = (fn) => { const b = fail; console.log = () => {}; try { fn(); } catch (e) {} console.log = quiet; const n = fail - b; fail = b; return n; };
    let t = adminTree({}, goodToml);
    ok('the real admin wrangler file, staged, is clean', reds(() => checkAdmin(real, t.d, 'scratch', t.files)) === 0);
    const noBoth = real.split('\n').filter((l) => l.trim() !== 'workers' && l.trim() !== 'workers/admin').join('\n');
    t = adminTree({}, goodToml);
    ok('with both `workers` and `workers/admin` gone from .assetsignore, the admin files go RED', reds(() => checkAdmin(noBoth, t.d, 'scratch', t.files)) >= 2);
    const onlyBroad = real.split('\n').filter((l) => l.trim() !== 'workers/admin').join('\n');
    ok('with only the broad line left, the "explicit line holds" check goes RED', reds(() => checkAdmin(onlyBroad, t.d, 'scratch', t.files)) >= 1);
    t = adminTree({ 'workers/admin/keys/reader.json': '{"type": "service_account", "private' + '_key": "' + PK + '"}' }, goodToml);
    ok('a service-account key planted under workers/admin/ goes RED, though .assetsignore fences it', reds(() => checkAdmin(real, t.d, 'scratch', t.files)) >= 1);
    for (const [label, toml] of [
      ['workers_dev = true', goodToml.replace(/^workers_dev = false$/m, 'workers_dev = true')],
      ['no preview_urls line', goodToml.replace(/^preview_urls = false$/m, '')],
      ['an [assets] directory with no run_worker_first', goodToml + '\n[assets]\ndirectory = "./public"\n'],
      ['ADMIN_PEOPLE written into [vars]', goodToml.replace('[vars]\n', '[vars]\nADMIN_PEOPLE = "[]"\n')],
    ]) {
      t = adminTree({}, toml);
      ok('an admin wrangler file with ' + label + ' goes RED', reds(() => checkAdmin(real, t.d, 'scratch', t.files)) >= 1);
    }
    t = adminTree({}, goodToml + '\n[assets]\ndirectory = "./public"\nrun_worker_first = true\n');
    ok('[assets] WITH run_worker_first = true is allowed (spec §4.1, builder\'s call)', reds(() => checkAdmin(real, t.d, 'scratch', t.files)) === 0);

    /* The Paddle billing Worker, staged the same way (Paddle plan PR1). Secret names are built by
       concatenation here, so this file assigns none. */
    const billingTree = (extra, toml) => {
      const files = Object.assign({ '.assetsignore': real, 'workers/pro-billing/paddle-core.js': 'export const x = 1;', 'workers/pro-billing/wrangler.toml': toml }, extra || {});
      return { d: scratch(files), files: Object.keys(files).filter((f) => f.startsWith('workers/pro-billing/')) };
    };
    const billToml = fs.readFileSync(path.join(ROOT, 'workers', 'pro-billing', 'wrangler.toml'), 'utf8');
    let b = billingTree({}, billToml);
    ok('billing: the real wrangler file and .assetsignore, staged, are clean', reds(() => checkBilling(real, b.d, 'scratch', b.files)) === 0);
    const noBill = real.split('\n').filter((l) => l.trim() !== 'workers' && l.trim() !== 'workers/pro-billing').join('\n');
    ok('billing: with both `workers` and `workers/pro-billing` gone from .assetsignore, its files go RED', reds(() => checkBilling(noBill, b.d, 'scratch', b.files)) >= 2);
    const billBroadOnly = real.split('\n').filter((l) => l.trim() !== 'workers/pro-billing').join('\n');
    ok('billing: with only the broad line left, the "explicit line holds" check goes RED', reds(() => checkBilling(billBroadOnly, b.d, 'scratch', b.files)) >= 1);
    const billNoLine = real.split('\n').filter((l) => l.trim() !== 'workers/pro-billing').join('\n');
    const stagedStatic = (() => { const bf = fail; console.log = () => {}; checkStatic(billNoLine, 'scratch'); console.log = quiet; const n = fail - bf; fail = bf; return n; })();
    ok('billing: a deny-list without the workers/pro-billing line goes RED in the static half too', stagedStatic >= 1, stagedStatic);
    b = billingTree({ 'workers/pro-billing/keys/billing.json': '{"type": "service_account", "private' + '_key": "' + PK + '"}' }, billToml);
    ok('billing: a service-account key planted under workers/pro-billing/ goes RED, though .assetsignore fences it', reds(() => checkBilling(real, b.d, 'scratch', b.files)) >= 1);
    const SECRET_LINE = (n) => '\n' + n + ' = "x"\n';
    for (const [label, toml] of [
      ['workers_dev = true', billToml.replace(/^workers_dev = false$/m, 'workers_dev = true')],
      ['no preview_urls line', billToml.replace(/^preview_urls = false$/m, '')],
      ['an [assets] directory with no run_worker_first', billToml + '\n[assets]\ndirectory = "./public"\n'],
      ['the Paddle API key name assigned in [vars]', billToml.replace('[vars]\n', '[vars]' + SECRET_LINE('PADDLE_' + 'API_KEY'))],
      ['the webhook secret name assigned', billToml + SECRET_LINE('PADDLE_' + 'WEBHOOK_SECRET')],
      ['the service-account name assigned', billToml + SECRET_LINE('FIREBASE_' + 'SA_KEY')],
      ['the retired bind secret assigned', billToml + SECRET_LINE('BILLING_' + 'BIND_SECRET')],
    ]) {
      b = billingTree({}, toml);
      ok('billing: a wrangler file with ' + label + ' goes RED', reds(() => checkBilling(real, b.d, 'scratch', b.files)) >= 1);
    }
    b = billingTree({}, billToml + '\n[assets]\ndirectory = "./public"\nrun_worker_first = true\n');
    ok('billing: [assets] WITH run_worker_first = true is allowed', reds(() => checkBilling(real, b.d, 'scratch', b.files)) === 0);
    b = billingTree({}, billToml.replace(/^(#.*)$/m, '$1\n# PADDLE_' + 'API_KEY = "a comment names it, which is fine"'));
    ok('billing: a secret name inside a comment is not an assignment', reds(() => checkBilling(real, b.d, 'scratch', b.files)) === 0);

    /* This step's door, router, policy and switches (Paddle plan PR1b), each staged wrong on its own. */
    const ROUTE = 'routes = [ { pattern = "pay.little-cubby.com", custom_domain = true } ]';
    const setVar = (toml, k, line) => toml.replace(new RegExp('^' + k + ' = .*$', 'm'), line);
    ok('billing: the real file has the one route and the three values this step expects', billToml.includes(ROUTE) && /^main = "worker-paddle\.js"$/m.test(billToml) &&
      /^CSP_MODE = "strict"$/m.test(billToml) && /^PAY_PAGE = "off"$/m.test(billToml) && /^SELLING = "off"$/m.test(billToml));
    for (const [label, toml] of [
      ['no route at all', billToml.replace(ROUTE, '')],
      ['the route on another host', billToml.replace(ROUTE, ROUTE.replace('pay.little-cubby.com', 'pay.little-cubby.com.evil.example'))],
      ['a zone route instead of the Custom Domain', billToml.replace(ROUTE, 'routes = [ { pattern = "pay.little-cubby.com/*", zone_name = "little-cubby.com" } ]')],
      ['custom_domain = false', billToml.replace(ROUTE, ROUTE.replace('true', 'false'))],
      ['a second route beside it', billToml.replace(ROUTE, ROUTE.replace(' ]', ', { pattern = "little-cubby.com/pay/*", zone_name = "little-cubby.com" } ]'))],
      ['a [[routes]] table as well', billToml + '\n[[routes]]\npattern = "pay2.little-cubby.com"\ncustom_domain = true\n'],
      ['main back on the Stripe worker.js', billToml.replace(/^main = .*$/m, 'main = "worker.js"')],
      ['CSP_MODE golive-a before go-live', setVar(billToml, 'CSP_MODE', 'CSP_MODE = "golive-a"')],
      ['PAY_PAGE on before go-live', setVar(billToml, 'PAY_PAGE', 'PAY_PAGE = "on"')],
      ['SELLING on before go-live', setVar(billToml, 'SELLING', 'SELLING = "on"')],
      ['SELLING missing', setVar(billToml, 'SELLING', '')],
      ['PAY_PAGE set only in a comment', setVar(billToml, 'PAY_PAGE', '# PAY_PAGE = "off"')],
      ['an [env.staging] table with a zone route, workers.dev and both switches on', billToml + '\n[env.staging]\nroutes = [ { pattern = "little-cubby.com/pay/*", zone_name = "little-cubby.com" } ]\nworkers_dev = true\n[env.staging.vars]\nPAY_PAGE = "on"\nSELLING = "on"\n'],
      ['an [env.dev] table with only its own vars', billToml + '\n[env.dev.vars]\nCSP_MODE = "strict"\n'],
      ['a second workers_dev line, true, under [vars]', billToml.replace('[vars]\n', '[vars]\nworkers_dev = true\n')],
    ]) {
      b = billingTree({}, toml);
      ok('billing: a wrangler file with ' + label + ' goes RED', reds(() => checkBilling(real, b.d, 'scratch', b.files)) >= 1);
    }
    const ROOT_TOML = '[[unsafe.bindings]]\nname = "SIGNIN_RATE_LIMITER"\ntype = "ratelimit"\nnamespace_id = "1001"\nsimple = { limit = 5, period = 60 }\n';
    const LIMITER = (id) => '\n[[unsafe.bindings]]\nname = "PAY_NET_LIMITER"\ntype = "ratelimit"\nnamespace_id = "' + id + '"\nsimple = { limit = 5, period = 60 }\n';
    b = billingTree({ 'wrangler.toml': ROOT_TOML }, billToml + LIMITER('1001'));
    ok('billing: a rate limiter on the main Worker\'s namespace id goes RED', reds(() => checkBilling(real, b.d, 'scratch', b.files)) >= 1);
    b = billingTree({ 'wrangler.toml': ROOT_TOML }, billToml + LIMITER('2101') + LIMITER('2101').replace('PAY_NET', 'PAY_ACCT'));
    ok('billing: one namespace id declared twice in the billing file goes RED', reds(() => checkBilling(real, b.d, 'scratch', b.files)) >= 1);
    b = billingTree({ 'wrangler.toml': ROOT_TOML }, billToml + LIMITER('2101'));
    ok('billing: companion, a limiter with its own namespace id is clean', reds(() => checkBilling(real, b.d, 'scratch', b.files)) === 0);
    ok('billing: the real main and admin files share no namespace id with the real billing file', (() => {
      const theirs = new Set(namespaceIds(fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8')).concat(namespaceIds(goodToml)));
      return namespaceIds(billToml).every((id) => !theirs.has(id)) && theirs.size >= 5;
    })());
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('DEPLOY-EXCLUSION: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})();
