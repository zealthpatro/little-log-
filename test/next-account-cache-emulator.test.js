/* What one person left on a phone never reaches the next account that signs in there (T101).
 *
 * The REAL app/store-firebase.js client against the Firestore + Auth emulators and the real rules.
 * Before Firebase the app kept everything in the phone's own record, little-log-v1 (photo bytes in
 * little-log-photos-v1). Later builds kept writing it whenever no family was attached and gave it to the first
 * new family made on the phone, so the next account was given the first person's babies, entries and photos
 * (docs/postmortems/2026-11-19-pre-sign-in-data-reaches-next-account.md, 2026-12-14-...). This build never writes
 * it, never gives it to anyone, lets go of it only by what a SERVER read shows a family holds, and deletes it whole
 * with an account. Every record here is staged as an older build left it: written into localStorage before the page
 * boots (seedRecord), never by the app.
 *
 *   R  Ann's record (an older build's: her baby, entry and photo) on a phone where nobody has signed in on this
 *      build. Ann's family is on another phone (another jar: Safari, the home-screen app and the native app each
 *      keep their own). Bea, a new account, signs in first on that phone: Bea's family and screen get none of it,
 *      and the record stays on the phone, untouched (quarantined, not wiped)
 *   C  cost: the record (megabytes of photo data URLs, kept for good) is parsed only when it may have changed: a
 *      cold start with it as tidied does not parse it, household and photos snapshots after a pass that found
 *      nothing do not, and a change from another tab gets one pass again
 *   Z  signed in with no family attached (a join link no invite matches): another account signing in over her, and
 *      a sign-out, each leave nothing of her in memory or in the next account's family
 *   A  an emulator boot's saves never write the record: signed out, with memory changed, persist() and Store.save
 *      leave it byte for byte
 *   B  a returning boot (her loss archive and her reminder choices read from the server, before her family opens)
 *      writes nothing into the record; and a record a later build wrote (a loss archive, timers, a per-device
 *      setting) keeps only what an older build could have held: her entries, babies and the blob parts
 *   P  Kim's family holds the record's baby, entry and one blob part. With the server unreachable her boot reads the
 *      cache, and nothing leaves the record. Back online, her baby, her entry and the part that is word for word the
 *      family's leave it; the entry no family holds and the part that differs stay
 *   Q  a phone full to the quota when Gwen, who has a family, signs in; then 256 KB are freed and Hal, a new
 *      account, signs in: Hal's family gets nothing of Gwen's record
 *   F  Fern deletes her account: the record, its photo bytes, her pending marker, her outbox for a former family
 *      and her seen and teaching marks leave the phone; another account's outbox stays
 *   T  Cleo logs signed in, signs out; Dana signs in in that tab, no reload: nothing of Cleo's reaches Dana
 *   V  Ivy is signed out from elsewhere 350 ms after logging, before her push: Jo, signing in in that tab, gets
 *      nothing of hers, and Ivy's unsent entry still reaches Ivy's own family when she signs back in
 *   W  Yara signs in over Wren with no sign-out between: Yara's new family and memory get nothing of Wren's, her
 *      family's name and taste included, and Yara's own unsent entries for a family on this phone stay (the switch
 *      drops only the leaving account's outbox)
 *   D  Mia deletes her account with an entry still unsent: no outbox of hers is left on the phone
 *   H  Nora signs out while her family's full history read (hydrateFullHistory) is still out, and it lands after:
 *      none of her older entries comes back into memory, and Pam, who signs in next in that tab, gets none of them
 *   H2 the same read FAILS after Rosa signed out and Sue's family is attached: Sue's family is still told its
 *      history is loading (window.cubbyHistoryPending), because that failure was about Rosa's family
 *   H3 Olive signs out with that read still out, Quinn (who has older entries of her own) signs in and her family
 *      attaches, and only THEN does Olive's read land: none of Olive's entries comes into memory under Quinn or
 *      into any family Quinn owns, Quinn's own history state is untouched, and Quinn's own read still does its work
 *
 * H, H2 and H3 hold the read in the SDK, not in the app: the server answers it as usual and the test decides when
 * the answer reaches the app.
 *
 * Every "none of X" assertion uses the same matcher that first finds X in X's owner's own family.
 *
 * --self-test then runs each of MUTANTS (below): one guard out of the store the browser is served, only its
 * sections, and the rows written for it must go red.
 *
 *   node test/next-account-cache-emulator.test.js [--self-test [--part=k/n]]
 *
 * --part=k/n runs every n-th mutant from the k-th, so a CI shard need not carry all of them (one pass took 36
 * minutes and its 45-minute shard was cancelled). No part runs the plain suite: next-account-cache-emu, in the
 * same gates run, is that suite. --self-test alone runs it first.
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8787;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9787;
const WEB_PORT = Number(process.env.WEB_PORT) || 8788;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-nextaccount';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-nextaccount';

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 700) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
/* MUTANTS (--self-test, T101). Each takes one guard out of the store the browser is served (the checkout's own file
   stays as it is) and runs only the sections written for it; each row named in `red` must FAIL. A mutation that no
   longer applies fails too: it would prove nothing. The plain suite runs first, unmutated. */
const MUTANTS = [
  { id: 'M1', what: 'a save with no family attached writes the record again', sections: ['A'], red: ['A persist() signed out leaves the record'],
    edits: [['  if (!localE2E) Store.save = async function () {};\n', ''], ['    if (!hhRef && localE2E) {', '    if (!hhRef) {']] },
  { id: 'M2', what: 'a new family is given the record', sections: ['R'], red: ['R no family Bea owns holds Ann\'s baby'],
    edits: [['    var m = newFamilyPayload();', '    var m = recordPayload();']] },
  { id: 'M3', what: 'the record is let go of by a read from the cache', sections: ['P'], red: ['P offline: her entry stays in the record'],
    edits: [['  function letGoOfHeldHere(snap) {\n    if (!snap || !snap.metadata || snap.metadata.fromCache) return;', '  function letGoOfHeldHere(snap) {\n    if (!snap) return;']] },
  { id: 'M4', what: 'a blob part goes whatever it holds', sections: ['P'], red: ['P the part that differs from her family\'s stays'],
    edits: [['if (held.blob && held.blob[k] !== undefined && stableStringify(app[k]) === held.blob[k]) delete s[k];', 'if (held.blob && held.blob[k] !== undefined) delete s[k];']] },
  { id: 'M5', what: 'the record is never tidied', sections: ['B'], red: ['B an older record keeps only an older build\'s parts'],
    edits: [['  scrubRecord();   // T101: before anyone signs in on this page\n', '']] },
  { id: 'M6', what: 'deleting her account leaves her pending marker', sections: ['F'], red: ['F her pending marker'],
    edits: [['[LOCAL_RECORD, LOCAL_PHOTOS, FAMILY_COPY, pendingKey(u.uid), DECLINED', '[LOCAL_RECORD, LOCAL_PHOTOS, FAMILY_COPY, DECLINED']] },
  { id: 'M7', what: 'another account over this one keeps the account before in memory', sections: ['W'], red: ['W and nothing of Wren\'s is in Yara\'s memory'],
    edits: [[' if (switched) { if (syncUid) releaseDevicePushNoWrite(); teardown(); }', '']] },
  { id: 'M9', what: 'the tidy parses the record on every cold start', sections: ['C'], red: ['C a cold start, the record as it was tidied: not parsed'],
    edits: [["if (raw === null || String(raw.length) === localStorage.getItem(TIDY)) return;", "if (raw === null) return;"]] },
  { id: 'M10', what: 'every household and photos snapshot parses the record', sections: ['C'], red: ['C five household saves later'],
    edits: [["    if (recordQuiet('app')) return;\n", ''], ["    if (recordQuiet('photos')) return;\n", '']] },
  { id: 'M11', what: 'a deletion leaves her outbox for a former family', sections: ['F'], red: ['F her outbox for a former family goes'],
    edits: [["if (k.indexOf('cubby-outbox:' + u.uid + ':') === 0 || ", "if ("]] },
  { id: 'M12', what: 'a switch with no family attached keeps the account before in memory', sections: ['Z'], red: ['Z switched with no family attached'],
    edits: [["var switched = (signedInAs && signedInAs !== user.uid) || (syncUid && syncUid !== user.uid);", "var switched = (syncUid && syncUid !== user.uid);"]] },
  { id: 'M13', what: 'a sign-out with no family attached keeps her in memory', sections: ['Z'], red: ['Z signed out with no family attached'],
    edits: [["    else if (signedInAs) { try { dropFamilyFromMemory(); } catch (e) {} }\n", '']] },
  /* B's "writes nothing of her loss archive" is an absence: a build that writes the record on every save (as builds
     before T101 did, family attached or not) must turn it red. */
  { id: 'M14', what: 'every save writes the record, family attached or not', sections: ['B'], red: ['B her returning boot writes nothing of her loss archive'],
    edits: [['  if (!localE2E) Store.save = async function () {};\n', ''], ['    if (!hhRef && localE2E) {', '    if (true) {']] },
  { id: 'M15', what: 'the record is added without asking', sections: ['G'], red: ['G Bea is asked before anything is added'],
    edits: [['      if (o && o.fresh) askAboutRecord(user, hid, o);\n', '      if (o && o.fresh) adoptRecord(user, hid, o);\n']] },
  { id: 'M16', what: '"Not mine" is not remembered', sections: ['G'], red: ['G Bea, having said Not mine, is not asked again'],
    edits: [['      try { localStorage.setItem(DECLINED + user.uid, JSON.stringify(d)); } catch (e) {}\n', '']] },
  { id: 'M17', what: 'the sheet names the baby', sections: ['G'], red: ['G the sheet shows counts only'],
    edits: [["esc(offerLine(o.counts))", "esc(offerLine(o.counts) + (o.babies[0] ? ' ' + o.babies[0].name : ''))"]] },
  /* #92 review, cause 1: both ways a record is found to be a family's copy (the server's word in the prune, and what her
     family holds in memory) go together; either alone keeps G1 green. */
  { id: 'M18', what: 'a record sharing an id with her family is offered (the id net alone: K\'s copy has no content marker)', sections: ['K'],
    red: ['K nor once it has: the photo is her family\'s'],
    edits: [["function markFamilyCopy() { familyCopyHere = true; try { localStorage.setItem(FAMILY_COPY, '1'); } catch (e) {} }", 'function markFamilyCopy() {}'],
      ['if (have[id]) { copy = true; return false; }', 'if (have[id]) return false;']] },
  { id: 'M19', what: 'Add replaces her family\'s babies instead of adding to them', sections: ['G'], red: ['G Cy\'s own baby is still in his family'],
    edits: [["if (fresh.length) { upd['app.' + k] = cur.concat(fresh); n++; }", "if (fresh.length) { upd['app.' + k] = fresh; n++; }"]] },
  { id: 'M20', what: 'an unfinished answer is asked again on every start', sections: ['G'], red: ['G the same day, he is not asked again'],
    edits: [['return !!at && Date.now() - at < 864e5; }', 'return false; }']] },
  { id: 'M21', what: 'a deletion leaves her answers to the offer, her Add and the family-copy mark', sections: ['F'], red: ['F her answers to the offer'],
    edits: [['[LOCAL_RECORD, LOCAL_PHOTOS, FAMILY_COPY, pendingKey(u.uid), DECLINED + u.uid, ASKED + u.uid, ADOPT + u.uid]', '[LOCAL_RECORD, LOCAL_PHOTOS, pendingKey(u.uid)]']] },
  { id: 'M22', what: 'what another account is still adding is offered', sections: ['G'], red: ['G while Cy\'s Add is still sending, the next account is not asked about it'],
    // The offer's own skip only: the content check still leaves what is being sent alone (else it is caught as an orphan).
    edits: [['var take = function (id) { if (skip[id]) return false; if (have[id])', 'var take = function (id) { if (have[id])']] },
  { id: 'M23', what: 'the sheet comes up over a read opened from a link', sections: ['O'], red: ['O a read opened from a link holds the sheet back'],
    edits: [[" || !!document.getElementById('readCarousel')", '']] },
  { id: 'M24', what: 'the sheet comes up in a loss', sections: ['O'], red: ['O in a loss, she is not asked'],
    edits: [["\n      && !(typeof window.myLossHolding === 'function' && window.myLossHolding());", ';']] },
  { id: 'M25', what: 'the sheet comes up offline', sections: ['O'], red: ['O offline, she is not asked'],
    edits: [['!!window.LL.live && navigator.onLine !== false', '!!window.LL.live']] },
  { id: 'M26', what: 'a phone too full to keep the day\'s ask shows the sheet anyway', sections: ['O'], red: ['O a phone too full to keep the day\'s ask shows no sheet'],
    edits: [['try { localStorage.setItem(ASKED + user.uid, at); if (localStorage.getItem(ASKED + user.uid) !== at) return; } catch (e) { return; }', 'try { localStorage.setItem(ASKED + user.uid, at); } catch (e) {}']] },
  /* The offer's cost has two guards (it reads the record only once it may ask, and a parse is reused until the record
     changes); either alone keeps H green, so the old shape takes both out. */
  { id: 'M27', what: 'the record is parsed every 1.5 s while the sheet waits its turn', sections: ['O'], red: ['O while it waits its turn (9 s), the record is not parsed again and again'],
    edits: [['if (offerParsed.gen !== recordGen) {', 'if (true) {'],
      ['      if (!offerPremise(user, hid) || offerBusy()) { if (tries < 200) offerRecordLater(user, hid, tries + 1); return; }\n      var o = recordOffer(user.uid);\n',
        '      var o = recordOffer(user.uid);\n      if (!offerPremise(user, hid) || offerBusy()) { if (tries < 200) offerRecordLater(user, hid, tries + 1); return; }\n']] },
  { id: 'M28', what: 'an Add\'s claim is never let go of as it lands', sections: ['G'], red: ['G and nothing of it is left claimed on the phone'],
    edits: [['[].concat(gone).forEach(function (id) { delete a.ids[id]; });', '[].concat(gone).forEach(function (id) { });']] },
  { id: 'M29', what: 'photos are counted before the server has said which the family has', sections: ['K'], red: ['K while the server has not said which photos her family has'],
    edits: [['&& photosServerFor === hid ', '']] },
  { id: 'M30', what: 'a vaccine plan whose baby the record does not hold is not a family\'s copy', sections: ['N'], red: ['N4b a vaccine plan whose baby the record does not hold'],
    edits: [["Object.keys(s.vaccines).some(function (b) { return !babies[b] && !skip['vaccines:' + b]; })", 'false']] },
  { id: 'M31', what: 'the sheet comes up over a baby\'s arrival', sections: ['O'], red: ['O a baby\'s arrival holds the sheet back'],
    edits: [[" || !!document.getElementById('cb-birth-arrival')", '']] },
  { id: 'M32', what: 'the sheet comes up over the loader', sections: ['O'], red: ['O the loader holds the sheet back'],
    edits: [[" || !!document.getElementById('loaderOv')", '']] },
  { id: 'M33', what: 'the sheet comes up over a picker', sections: ['O'], red: ['O a picker holds the sheet back'],
    edits: [[" || !!document.querySelector('.picker-ov')", '']] },
  /* #92 delta review: the strict rule (N), one marker at a time, and the Add settled by the server (J). */
  { id: 'M34', what: 'a uid in the record is not a family\'s mark', sections: ['N'], red: ['N1 a family\'s copy pruned to what her family deleted'],
    edits: [["if (UID_KEYS[k] && typeof x === 'string' && x !== '' && x !== 'local') return true;", '']] },
  { id: 'M35', what: 'a baby\'s sex, country or routines are not a family\'s mark', sections: ['N'], red: ['N3 a baby with a sex'],
    edits: [["if ('sex' in b || 'country' in b || 'routines' in b) bad = 'baby';\n      else if", 'if']] },
  { id: 'M36', what: 'an item whose baby the record does not hold is not a family\'s mark', sections: ['N'], red: ['N4 a milestone whose baby the record does not hold'],
    edits: [["        else if (it.babyId != null && !babies[it.babyId]) bad = 'orphan';\n", '']] },
  { id: 'M37', what: 'an edit trail is not a family\'s mark', sections: ['N'], red: ['N5 an entry with an edit trail'],
    edits: [["else if (Object.keys(it).some(function (k) { return SIGNED_IN_KEYS[k]; })) bad = 'trail';", '']] },
  { id: 'M38', what: 'a family\'s settings are not a family\'s mark', sections: ['N'], red: ['N6 a family\'s name in its settings'],
    edits: [["if (st.householdName != null || st.proTaste != null || st.hcUnit != null) return 'settings';", '']] },
  { id: 'M39', what: '\'local\' is read as a signed-in author', sections: ['N'], red: ['N7 a record saved before anyone signed in'],
    edits: [["typeof x === 'string' && x !== '' && x !== 'local') return true;", "typeof x === 'string' && x !== '') return true;"]] },
  { id: 'M40', what: 'the record\'s content is not looked at (ids only)', sections: ['N'], red: ['N2 another family\'s copy is never offered'],
    edits: [["    if (signedInWrote(s, skip, r.byteIds)) { markFamilyCopy(); return null; }   // written by a signed-in build: a family's copy\n", '']] },
  { id: 'M41', what: 'a rejected Add is read as nothing given', sections: ['J'], red: ['J1 an Add whose commit landed though its answer was lost still finishes'],
    edits: [[".catch(function (e) { console.warn('adding from this phone', e && e.code); })   // its answer proves nothing either way", ".catch(function (e) { try { localStorage.removeItem(ADOPT + uid); } catch (x) {} throw e; })"]] },
  { id: 'M42', what: 'a claim is settled without asking the server about its household part', sections: ['J'], red: ['J2a an Add closed before its commit landed sends no entry without its baby', 'J2b and his baby leaves the record'],
    edits: [['    if (!hh.length) return sendAdopted(user, at, false);', '    return sendAdopted(user, at, false);']] },
  { id: 'M43', what: 'an Add does not wait for her own writes', sections: ['J'], red: ['J3a an Add while her own write is on its way'],
    edits: [['if (!blobOut) resolve(true); else if', 'if (true) resolve(true); else if']] },
  { id: 'M44', what: 'a push does not wait for an Add that is out', sections: ['J'], red: ['J3b a milestone logged while the Add is out'],
    edits: [['function pushSoon() { if (adoptBusy) {', 'function pushSoon() { if (false) {']] },
  { id: 'M45', what: 'a sign-out reads as the answer to her Add', sections: ['J'], red: ['J4 and her next boot here finishes her Add'],
    edits: [["    if (!sameAccount(user) || !hhRef) return Promise.resolve('later');\n    var hid = c.hid, hh = hhIdsOf(c.ids);", "    var hid = c.hid, hh = hhIdsOf(c.ids);"],
      ["      if (!sameAccount(user)) return 'later';\n      if (!ownClaim(uid, at)) return elsewhere(uid, at);\n      var landed", "      if (!ownClaim(uid, at)) return elsewhere(uid, at);\n      var landed"],
      ["if (e && e.code === 'permission-denied' && sameAccount(user) && keepAsFamilyCopy(uid, at)) return 'kept';", "if (e && e.code === 'permission-denied' && keepAsFamilyCopy(uid, at)) return 'kept';"]] },
  { id: 'M46', what: 'what landed is not put into memory (only a snapshot would)', sections: ['J'], red: ['J5 with the family\'s snapshots held back'],
    edits: [['      if (landed.length && hhRef && hhRef.id === hid) landedIntoMemory(landed);\n', '']] },
  /* #92 second delta review (B). */
  { id: 'M52', what: 'a send whose read was never answered is taken as sent', sections: ['G'], red: ['G his Add finishes'],
    edits: [['            if (!r && !seen.went && c2 && c2.sent) {', '            if (false) {']] },
  { id: 'M51', what: 'an old copy of a family is offered (what is left of it: what the family deleted; neither net)', sections: ['G'],
    red: ['G an old copy of Ann\'s family, less two things her family deleted, is never offered', 'G nor to anyone else on the phone'],
    edits: [["function markFamilyCopy() { familyCopyHere = true; try { localStorage.setItem(FAMILY_COPY, '1'); } catch (e) {} }", 'function markFamilyCopy() {}'],
      ['if (have[id]) { copy = true; return false; }', 'if (have[id]) return false;'],
      ["    if (signedInWrote(s, skip, r.byteIds)) { markFamilyCopy(); return null; }   // written by a signed-in build: a family's copy\n", '']] },
  { id: 'M47', what: 'another tab settles a claim whose beat is fresh', sections: ['L'], red: ['J8 a second tab opened while her Add is out'],
    edits: [['    if (c.tab !== TAB && claimFresh(c)) {', '    if (false) {']] },
  { id: 'M53', what: 'the settling read is the listener\'s last snapshot, not the server', sections: ['L'], red: ['(with no read possible she is told it will be checked next time)'],
    edits: [["    return serverRead(db.collection('households').doc(hid)).then(function (d) {", "    return db.collection('households').doc(hid).get({ source: 'server' }).then(function (d) {"]] },
  { id: 'M48', what: 'an entry already sent is sent again', sections: ['L'], red: ['J6 an entry her family deleted after an unanswered send is never sent again'],
    edits: [["var back = mine.filter(function (id) { return inRecord(id) && sent[id]; });\n      var go = mine.filter(function (id) { return inRecord(id) && !sent[id]; });",
      "var back = [];\n      var go = mine.filter(function (id) { return inRecord(id); });"]] },
  { id: 'M49', what: 'what the server read lacks is offered again', sections: ['L'], red: ['J7 a baby profile his family deleted after an unanswered Add is never offered again'],
    edits: [["if (landed.length < hh.length) { keepAsFamilyCopy(uid, at); return landed.length ? 'some' : 'kept'; }", "if (!landed.length) { try { localStorage.removeItem(ADOPT + uid); } catch (e) {} return 'later'; }"]] },
  { id: 'M54', what: 'an Add tab settles from its own copy of a claim another tab has settled', sections: ['M'],
    red: ['J10 an Add tab that wakes after another tab settled its claim sends nothing more'],
    edits: [["function ownClaim(uid, at) { var c = readAdopt(uid); return c && c.at === at && c.tab === TAB && !familyCopy() ? c : null; }", "function ownClaim(uid, at) { var c = readAdopt(uid); return c && c.at === at ? c : null; }"],
      ["        .then(function () { return settleOwned(user, a.at); });", "        .then(function () { if (!readAdopt(uid)) writeClaim(uid, a); return settleOwned(user, a.at); });"]] },
  { id: 'M55', what: 'a boot that takes a claim over does not hold it', sections: ['U'], red: ['J12 and the record is never taken for a family\'s copy'],
    edits: [["    c.tab = TAB; c.beat = Date.now();\n    if (!writeClaim(uid, c)) return Promise.resolve('later');\n    beatClaim(uid, at);", "    adoptOwn = at;"],
      ["function ownClaim(uid, at) { var c = readAdopt(uid); return c && c.at === at && c.tab === TAB && !familyCopy() ? c : null; }", "function ownClaim(uid, at) { var c = readAdopt(uid); return c && c.at === at && !familyCopy() ? c : null; }"]] },
  { id: 'M56', what: 'an Add of which only some landed is told "Added"', sections: ['S'], red: ['J11 an Add of which only some landed says so'],
    edits: [["return landed.length ? 'some' : 'kept'; }   // final", "return landed.length ? 'added' : 'kept'; }   // final"]] },
  { id: 'M57', what: 'an Add\'s answer is said after she signed out', sections: ['J'], red: ['J4 and once she has signed out, nothing about her Add is said on this phone'],
    edits: [["        if (!sameAccount(user) || !hhRef || hhRef.id !== hid || r === 'elsewhere') return;", "        if (r === 'elsewhere') return;"]] },
  { id: 'M50', what: 'photo bytes nothing points at are offered', sections: ['N'], red: ['N8 photo bytes nothing in the record points at'],
    edits: [["if ((byteIds || []).some(function (p) { return !shown[p] && !skip['f:' + p]; })) return 'bytes';", '']] },
  { id: 'M8', what: 'a switch drops the arriving account\'s outbox', sections: ['W'], red: ['W Yara\'s own unsent entries for that family are still on the phone'],
    edits: [['if (auth.currentUser && hhRef && auth.currentUser.uid === leftUid) dropOutbox(leftUid, hhRef.id);', 'if (auth.currentUser && hhRef) dropOutbox(auth.currentUser.uid, hhRef.id);']] },
];
function mutantStore(id) {
  const m = MUTANTS.find((x) => x.id === id);
  let src = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  if (!m) return null;
  const plain = src;
  for (const [a, b] of m.edits) { if (src.split(a).length !== 2) return null; src = src.split(a).join(b); }
  // A mutant that calls what the store no longer defines throws where it means to act, and proves nothing (M41 called
  // clearAdopt after the rework removed it, and stayed green on CI). Every function it calls must be one the store has.
  const lost = unknownCalls(m, plain);
  if (lost.length) { console.log('  (' + id + ' calls what the store does not define: ' + lost.join(', ') + ')'); return null; }
  return src;
}
const BUILTIN = new Set(['function', 'if', 'return', 'try', 'catch', 'setTimeout', 'Promise', 'Object', 'JSON', 'String', 'Array',
  'console', 'throw', 'typeof', 'delete', 'new', 'while', 'for', 'switch']);
function unknownCalls(m, store) {
  const out = [];
  for (const [, b] of m.edits) {
    for (const id of new Set(b.match(/\b[A-Za-z_$][\w$]*(?=\s*\()/g) || [])) {
      if (BUILTIN.has(id)) continue;
      if (!new RegExp('function ' + id + '\\b|\\b' + id + '\\s*=\\s*function|\\.' + id + '\\b|var ' + id + '\\b').test(store)) out.push(id);
    }
  }
  return out;
}

if (!process.env.NEXT_ACCOUNT_INNER) {
  const runOnce = (extra, capture) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-nextaccount-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, extra, { NEXT_ACCOUNT_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  const r = spawnSync(firebaseBin, [
    'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
    '--config', path.join(scratch, 'firebase.json'),
    `node ${JSON.stringify(__filename)}`
  ], { cwd: scratch, env, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return { code: r.error ? 1 : (r.status || 0), out: (r.stdout || '') + (r.stderr || '') };
  };
  const part = /^--part=(\d+)\/(\d+)$/.exec(process.argv.find((a) => a.startsWith('--part=')) || '');
  const [k, n] = part ? [+part[1], +part[2]] : [1, 1];
  if (part && !(n >= 1 && k >= 1 && k <= n)) { console.log('--part=k/n needs 1 <= k <= n'); process.exitCode = 1; return; }
  /* The plain suite first, so no mutant is graded against a store already red. A part (--part=k/n) is a CI
     slice: there next-account-cache-emu, a required gate of the same run, is that plain suite, and running it
     again here cost part 1 about 13 of its 45 CI minutes. */
  let code = !part ? runOnce({}, false).code : 0;
  if (process.argv.includes('--self-test')) {
    console.log('\nmutants: one guard out of the served store each; the rows written for it must go red\n');
    let bad = 0;
    const pick = (process.env.NEXT_ACCOUNT_MUTANTS || '').split(',').filter(Boolean);   // a few by id, while working on them
    let ran = 0;
    for (const [i, m] of MUTANTS.entries()) {
      if (pick.length && !pick.includes(m.id)) continue;
      if (i % n !== k - 1) continue;
      ran++;
      if (!mutantStore(m.id)) { bad++; console.log('  FAIL ' + m.id + ' no longer applies to this store-firebase.js: it would prove nothing'); continue; }
      const r = runOnce({ NEXT_ACCOUNT_MUTANT: m.id, NEXT_ACCOUNT_SECTIONS: m.sections.join(',') }, true);
      const served = r.out.indexOf('ok   (' + m.id + ' is what the browser is served)') >= 0;
      const missed = m.red.filter((row) => r.out.indexOf('FAIL ' + row) < 0);
      if (served && !missed.length) console.log('  ok   ' + m.id + ' with ' + m.what + ', ' + m.red.length + ' row(s) go red');
      else {
        bad++;
        console.log('  FAIL ' + m.id + ' with ' + m.what + ': ' + (served ? 'still green: ' + JSON.stringify(missed) : 'the mutant was not served'));
        console.log(r.out.split('\n').filter((l) => /^\s+(ok|FAIL) /.test(l)).map((l) => '     |' + l).join('\n'));
      }
    }
    if (!ran) { bad++; console.log('  FAIL no mutant ran: a pass that tries none proves nothing'); }
    console.log('\nNEXT-ACCOUNT-CACHE MUTANTS' + (part ? ' part ' + k + '/' + n : '') + ': ' + (bad ? bad + ' FAIL' : 'PASS (' + ran + ' red)'));
    if (bad) code = 1;
  }
  process.exitCode = code;
  return;
}
const MUTANT = process.env.NEXT_ACCOUNT_MUTANT || '';
const ONLY = (process.env.NEXT_ACCOUNT_SECTIONS || '').split(',').filter(Boolean);
const want = (id) => !ONLY.length || ONLY.includes(id);

/* ---------- emulator admin access (bypasses the rules; reads back) ---------- */
const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
function fromValue(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return new Date(v.timestampValue).getTime();
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromValue);
  if ('mapValue' in v) { const o = {}; const f = (v.mapValue && v.mapValue.fields) || {}; Object.keys(f).forEach((k) => { o[k] = fromValue(f[k]); }); return o; }
  return v;
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
/* Every document in a collection, as { id, data }. */
async function adminList(p) {
  const out = [];
  let tok = '';
  for (let i = 0; i < 20; i++) {
    const r = await fetch(FS_DOCS + p + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { headers: ADMIN });
    if (!r.ok) break;
    const j = await r.json();
    (j.documents || []).forEach((d) => out.push({ id: d.name.split('/').pop(), data: fromValue({ mapValue: { fields: d.fields || {} } }) }));
    if (!j.nextPageToken) break;
    tok = j.nextPageToken;
  }
  return out;
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(100); }
  return v;
}

/* What of one person's a household holds: her babies (by id or name), her entries (by id or note) and
   her photos (by id). The SAME matcher is first pointed at her own family, where it must find all of
   it, so an empty answer for the next account's family means something. */
async function marksIn(hid, mk) {
  const hh = (await adminGet('households/' + hid)) || {};
  const babies = ((hh.app || {}).babies || []).filter((b) => mk.babyIds.includes(b.id) || mk.babyNames.includes(b.name));
  const events = (await adminList('households/' + hid + '/events')).filter((d) => mk.eventIds.includes(d.id) || mk.notes.includes(d.data.notes));
  const photos = (await adminList('households/' + hid + '/photos')).filter((d) => mk.photoIds.includes(d.id));
  return { babies: babies.map((b) => b.name), events: events.map((d) => d.data.notes || d.id), photos: photos.map((d) => d.id) };
}
const countOf = (m) => m.babies.length + m.events.length + m.photos.length;
/* The same question of EVERY household an account owns, the one her users doc names or not: a sign-in
   that failed half way leaves a household behind that nobody points at, and what it holds still left
   the phone. */
async function ownedBy(uid) { return (await adminList('households')).filter((d) => d.data.ownerId === uid).map((d) => d.id); }
async function marksInOwned(uid, mk) {
  const out = { households: [], babies: [], events: [], photos: [] };
  for (const hid of await ownedBy(uid)) {
    const m = await marksIn(hid, mk);
    out.households.push(hid); out.babies.push(...m.babies); out.events.push(...m.events); out.photos.push(...m.photos);
  }
  return out;
}
/* The same question of what a phone has in memory (what the next account sees on screen). */
const marksOnScreen = (page, mk) => page.evaluate((k) => ({
  babies: (state.babies || []).filter((b) => k.babyIds.includes(b.id) || k.babyNames.includes(b.name)).map((b) => b.name),
  events: (state.events || []).filter((e) => k.eventIds.includes(String(e.id)) || k.notes.includes(e.notes)).map((e) => e.notes || e.id),
  photos: []
}), mk);

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nwhat one person logged before signing in never reaches the next account on that phone, real client, real rules (' + (process.env.RULES_FILE ? 'RULES_FILE=' + RULES_FILE : 'firestore.rules') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const servedStore = await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s store-firebase.js, byte for byte', servedStore === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'));
  const servedIndex = await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
  ok('and THIS checkout\'s index.html', servedIndex === fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'));

  /* NEXT_ACCOUNT_STORE_FILE serves another store-firebase.js whole (main's, say), to watch a section go red on it. */
  const ALT = process.env.NEXT_ACCOUNT_STORE_FILE || '';
  const MUT_STORE = ALT ? fs.readFileSync(ALT, 'utf8') : (MUTANT ? mutantStore(MUTANT) : null);
  if (MUTANT && !ALT) ok('the mutation ' + MUTANT + ' applies', !!MUT_STORE);
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [], offHostAnswered = [], consoleErrs = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const ready = (page) => page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
  /* One browser context per phone: its own localStorage and IndexedDB, like a separate device. Two
     people on ONE phone share that context, which is the whole point here. */
  const openPhone = async (opts) => {
    opts = opts || {};
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    if (MUT_STORE || opts.blockable) {
      // The app's service worker would serve the real store first: every request goes to the network here.
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = rq.url();
        if (MUT_STORE && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: MUT_STORE });
        else if (page.__fsBlocked && u.indexOf(':' + FS_PORT + '/') >= 0) rq.abort('internetdisconnected');   // the server out of reach
        // One document's create-only read (and so its commit) refused as unreachable (G: an "Add" whose entry is still on its way).
        else if (page.__hold && rq.method() === 'POST' && /:(commit|batchGet)/.test(u) && page.__hold.test(rq.postData() || '')) rq.respond({ status: 503, contentType: 'application/json', body: '{"error":{"code":503,"status":"UNAVAILABLE","message":"held by the test"}}' });
        /* A: an Add's transaction, staged. Its first commit (`left`) is taken here; if its body matches `re` it reaches
           the server from here. What the PAGE is told: 'lost' a 503, and for 15 s after it every commit and every
           transactional read (batchGet) is a 503 too, so each retry fails; 'late' the server's own answer `ms` later;
           'slow' the commit is held `ms` before it is sent on, then answered; 'never' nothing (the page closes first). */
        else if (page.__tx && rq.method() === 'POST' && ((page.__tx.left > 0 && /:commit/.test(u) && (!page.__tx.only || page.__tx.re.test(rq.postData() || ''))) || (page.__tx.until > Date.now() && /:(commit|batchGet)/.test(u)))) {
          const t = page.__tx, body = rq.postData() || '', first = t.left > 0 && /:commit/.test(u), hit = first && t.re.test(body);
          if (first) t.left--;
          const hdr = Object.assign({}, rq.headers()); ['host', 'connection', 'content-length'].forEach((h) => delete hdr[h]);
          const fwd = () => fetch(u, { method: 'POST', headers: hdr, body }).then((r) => r.text().then((b) => { if (r.ok) t.landed = (t.landed || 0) + 1; return { status: r.status, b }; }));
          const lost = () => rq.respond({ status: 503, contentType: 'application/json', body: '{"error":{"code":503,"status":"UNAVAILABLE","message":"answer lost (staged by the test)"}}' }).catch(() => {});
          // t.cors: the answer reaches the page as the server's own (without the header the page reads a network error,
          // and Firestore retries the transaction).
          const answer = (r) => rq.respond(Object.assign({ status: r.status, contentType: 'application/json', body: r.b },
            t.cors ? { headers: { 'Access-Control-Allow-Origin': rq.headers().origin || '*', 'Access-Control-Allow-Credentials': 'true' } } : {})).catch(() => {});
          if (!first) lost();
          else if (t.mode === 'lost') { t.until = Date.now() + 15000; (hit ? fwd() : Promise.resolve()).then(lost, lost); }
          else if (t.mode === 'late') fwd().then((r) => sleep(t.ms).then(() => answer(r)), lost);
          else if (t.mode === 'slow') sleep(t.ms).then(fwd).then(answer, lost);
          else if (hit && t.forward) fwd().catch(() => {});   // 'never': forwarded or not, never answered
        }
        else rq.continue();
      });
    }
    if (opts.seed) await seedOnNextLoad(page, opts.seed);
    if (opts.before) await opts.before(page);
    page.on('pageerror', (e) => { errs.push(e.message); if (process.env.NAC_DEBUG) console.log('    [pageerror] ' + (e.stack || e.message).slice(0, 600)); });
    page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); else if (process.env.NAC_DEBUG && /^warn/.test(m.type())) console.log('    [warn] ' + m.text().slice(0, 300)); });
    page.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await ready(page);
    return page;
  };
  if (MUT_STORE) {
    const probe = await openPhone();
    const got = await probe.evaluate(() => fetch('/app/store-firebase.js', { cache: 'no-store' }).then((r) => r.text()));
    ok('(' + (ALT || MUTANT) + ' is what the browser is served)', got === MUT_STORE);
    await probe.browserContext().close();
  }
  /* Booted AS this account: signed in as her, the door gone, and the family on screen is the one her own
     users/{uid} doc names on the server. window.LL.householdId alone was not enough: sign-out used to leave the
     last account's id there, so a phone still on its way in read as booted into the previous family. Teardown
     clears it now (test/stale-family-memory-emulator.test.js); the server check stays, as the stronger proof. */
  const booted = async (page, uid, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') }));
      if (on.uid === uid && on.hid && !on.door) {
        const u = await adminGet('users/' + uid);
        if (u && u.householdId === on.hid) return true;
      }
      await sleep(200);
    }
    const why = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: ((document.getElementById('llAuthOv') || {}).innerText || '').slice(0, 200) }));
    console.log('    (not booted as ' + uid + ': ' + JSON.stringify(why) + ', server users doc: ' + JSON.stringify(await adminGet('users/' + uid)) + ')');
    return false;
  };
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  /* Sign out the way the app's "Log out" does (doLogout -> window.LL.signOut), then wait for the door. */
  const signOut = async (page) => {
    await page.evaluate(() => window.LL.signOut());
    try {
      await page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 });
      return true;
    } catch (e) { return false; }
  };
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null; // the server's word, never the page's
  const cacheOf = (page) => page.evaluate(() => {
    let s = null, p = null;
    try { s = JSON.parse(localStorage.getItem('little-log-v1') || 'null'); } catch (e) {}
    try { p = JSON.parse(localStorage.getItem('little-log-photos-v1') || 'null'); } catch (e) {}
    return { events: ((s && s.events) || []).map((e) => ({ id: String(e.id), notes: e.notes, authorId: e.authorId })), babies: ((s && s.babies) || []).map((b) => ({ id: b.id, name: b.name })), photos: Object.keys(p || {}) };
  });
  /* What an older build left on a phone, staged before the page boots: written into localStorage by the next
     document's first script, once per tag, never by the app. */
  const seedOnNextLoad = (page, seed) => page.evaluateOnNewDocument((t, r, p) => {
    if (!/^http/.test(location.protocol)) return;   // about:blank and the like have no storage of their own
    if (localStorage.getItem('zz-seeded:' + t)) return;
    localStorage.setItem('zz-seeded:' + t, '1');
    localStorage.setItem('little-log-v1', r);
    if (p) localStorage.setItem('little-log-photos-v1', p);
  }, seed.tag + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), JSON.stringify(seed.rec), seed.photos ? JSON.stringify(seed.photos) : null);
  const rawOf = (page) => page.evaluate(() => ({ record: localStorage.getItem('little-log-v1'), photos: localStorage.getItem('little-log-photos-v1') }));
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  /* A record as the pre-Firebase build wrote it (b55127ed, the state shape before 320f617a): a baby
     ({id, name, color, birth} and its care fields), an entry with no author, unit settings, a milestone, and the photo
     bytes beside it. Nothing a signed-in build alone wrote (#92: such a record is a family's copy, never offered).
     family: true stages what an older SIGNED-IN build left instead: the family's name, a baby's sex and routines, and
     an entry its author wrote (uid). */
  const legacyRecord = (t, opt) => {
    const k = t.toLowerCase(), at = Date.now(), fam = !!(opt && opt.family);
    const b = Object.assign({ id: 'b' + k, name: 'Baby-of-' + t, color: '#C97FA0', birth: at - 20 * 86400000, doctors: [], allergies: [] }, fam ? { sex: 'F', routines: [] } : {});
    const e = Object.assign({ id: 'e' + k + at.toString(36), type: 'diaper', kind: 'wet', time: at - 3600000, babyId: b.id, notes: t + '-older-build' }, fam ? { authorId: (opt && opt.uid) || 'u' + k + 'signedin' } : {});
    const rec = { babies: [b], activeBabyId: b.id, events: [e], settings: Object.assign({ unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C' }, fam ? { householdName: t + '-den' } : {}),
      milestones: [{ id: 'm' + k, babyId: b.id, key: 'smile', title: 'First smile', cat: 'Social', achievedAt: at - 86400000, note: '' }],
      photos: [{ id: 'ph' + k, babyId: b.id, photoId: 'p' + k, caption: '', createdAt: at - 7200000 }] };
    return { tag: t, rec, photos: { ['p' + k]: PNG }, mk: { babyIds: [b.id], babyNames: [b.name], eventIds: [e.id], notes: [e.notes], photoIds: ['p' + k] } };
  };
  /* Her family holds what the record holds (an older build gave it to her family): the same baby, entry, milestones
     and photo, written through the app while she is signed in. */
  const familyHolding = (page, seed) => page.evaluate(async (r, ph) => {
    state.babies = r.babies.slice(); state.activeBabyId = r.babies[0].id;
    r.events.forEach((e) => state.events.push(Object.assign({}, e)));
    if (r.milestones) state.milestones = r.milestones.slice();
    await persist();
    for (const k of Object.keys(ph || {})) await PhotoStore.set(k, ph[k]);
    return true;
  }, seed.rec, seed.photos || {});
  /* What the next account's family must not get of a record, by the same matcher that finds it in its owner's. */
  const marksOf = (seed) => seed.mk;
  /* An admin write to a document's fields (the rules do not apply): Firestore REST values from plain JSON. */
  const toValue = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
    const f = {}; Object.keys(v).forEach((k) => { f[k] = toValue(v[k]); }); return { mapValue: { fields: f } };
  };
  const adminPatch = async (p, obj) => {
    const mask = Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
    const r = await fetch(FS_DOCS + p + '?' + mask, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(obj).mapValue.fields }) });
    return r.ok;
  };
  const holdHistoryReads = (page) => page.evaluateOnNewDocument(() => {
    window.__heldReads = [];
    window.__releaseRead = (n, how) => { const r = window.__heldReads[n]; if (!r || r.state !== 'held') return false; r.go(how); return true; };
    const t = setInterval(() => {
      const f = window.firebase && window.firebase.firestore;
      if (!f || !f.Query || !f.CollectionReference) return;
      clearInterval(t);
      const orig = f.Query.prototype.get;
      f.Query.prototype.get = function () {
        const p = orig.apply(this, arguments);
        if (!(this instanceof f.CollectionReference) || !/\/events$/.test(this.path || '')) return p;
        const rec = { path: this.path, state: 'held' };
        window.__heldReads.push(rec);
        return new Promise((res, rej) => {
          rec.go = (how) => p.then((v) => {
            if (how === 'fail') rej(Object.assign(new Error('the held history read failed (staged by the test)'), { code: 'unavailable' }));
            else res(v);
            setTimeout(() => { rec.state = how === 'fail' ? 'failed' : 'landed'; }, 0);
          }, (e) => { rej(e); setTimeout(() => { rec.state = 'failed'; }, 0); });
        });
      };
    }, 2);
  });
  /* Her own writes answered before she reopens. The server holding an entry does not mean this page has heard its
     answer: a reload before it does keeps the entry in the quick-close outbox, and boot puts it back in memory
     (rightly: to this page it is still owed). H and H3 need memory to start without the older entries. */
  const writesConfirmed = (page) => page.evaluate(() => window.firebase.firestore().waitForPendingWrites().then(() => new Promise((r) => setTimeout(r, 500))));
  const heldReads = (page) => page.evaluate(() => ({ reads: (window.__heldReads || []).map((r) => ({ path: r.path, state: r.state })), pending: window.cubbyHistoryPending }));
  const heldRead = async (page, n, how) => {
    const went = await page.evaluate((i, h) => window.__releaseRead(i, h), n, how);
    const want = how === 'fail' ? 'failed' : 'landed';
    return went && !!(await until(async () => ((await heldReads(page)).reads[n] || {}).state === want, 10000));
  };


  /* ================================================================================================ */
  if (want('R')) {
  console.log('R. Ann\'s record from an older build; her family is on another phone; Bea signs in first on this one');
    // Ann's family, on her other phone (or the other jar on this one: Safari, the home-screen app, the native app).
    const Q = await openPhone();
    const annUid = await makeAccount('ann@nextaccount.test');
    const ann = legacyRecord('Ann', { family: true, uid: annUid }), mk = marksOf(ann);   // her entry, by her: the rules take it
    await signIn(Q, 'ann@nextaccount.test');
    ok('Ann signs in on her other phone and boots into a family of her own', await booted(Q, annUid));
    const hidA = await hidOf(annUid);
    await familyHolding(Q, ann);
    const inA = await until(async () => { const m = await marksIn(hidA, mk); return countOf(m) === 3 ? m : null; }, 12000);
    ok('(the matcher finds Ann\'s baby, entry and photo in Ann\'s own family)', !!inA, await marksIn(hidA, mk));
    await Q.browserContext().close();
    const P = await openPhone({ seed: ann });
    const r0 = await rawOf(P);
    ok('(Ann\'s record and photo bytes are on this phone, and nobody has signed in here)',
      !!r0.record && r0.record.includes(mk.eventIds[0]) && !!r0.photos && r0.photos.includes(mk.photoIds[0]) && !(await P.evaluate(() => localStorage.getItem('cubby-member'))), r0);
    const beaUid = await makeAccount('bea@nextaccount.test');
    await signIn(P, 'bea@nextaccount.test');
    ok('Bea, a new account, signs in first on this phone and boots into a family of her own', await booted(P, beaUid));
    const hidB = await hidOf(beaUid);
    ok('(Bea\'s family is not Ann\'s)', hidB && hidB !== hidA, { hidA, hidB });
    await sleep(1500); // anything the boot would write has landed
    const inB = await marksInOwned(beaUid, mk);
    ok('R no family Bea owns holds Ann\'s baby', inB.babies.length === 0, inB);
    ok('R none of Ann\'s entries', inB.events.length === 0, inB);
    ok('R none of Ann\'s photos', inB.photos.length === 0, inB);
    const stB = ((((await adminGet('households/' + hidB)) || {}).app) || {}).settings || {};
    ok('R nor her family\'s name', stB.householdName !== 'Ann-den', stB);
    const scrB = await marksOnScreen(P, mk);
    ok('R and Bea\'s screen shows none of Ann\'s', countOf(scrB) === 0, scrB);
    const r1 = await rawOf(P);
    ok('R and the record stays on the phone as it was: kept apart, not wiped', r1.record === r0.record && r1.photos === r0.photos, { r0, r1 });
    await P.browserContext().close();
  }


  /* The sheet, as G and J read and answer it. */
  const sheet = (page) => page.evaluate(() => { const m = document.querySelector('#llModalOv .ll-modal'); return m && document.getElementById('llAdoptYes') ? m.innerText : null; });
  /* A new family first says "Welcome to Cubby" and asks her name; the sheet waits its turn behind it, so she answers
     it, as she would. */
  const answerWelcome = (page) => page.evaluate(() => {
    const save = document.getElementById('llFrSave'); if (!save) return false;
    document.getElementById('llFrName').value = 'Tester';
    const rel = document.getElementById('llFrRel'); if (rel) { rel.value = 'Caregiver'; rel.dispatchEvent(new Event('change')); }
    save.click(); return true;
  });
  const dayLater = (page, uid) => page.evaluate((u) => { const k = 'cubby-record-asked:' + u, at = Number(localStorage.getItem(k)); if (at) localStorage.setItem(k, String(at - 864e5 - 60000)); }, uid);
  const askedWithin = (page, ms) => until(async () => { await answerWelcome(page); return sheet(page); }, ms);
  const tap = (page, id) => page.evaluate((i) => { const b = document.getElementById(i); if (b) b.click(); return !!b; }, id);
  /* The record as it was, but for its settings: settings word for word the family's leave the record (T101's prune; they
     are never offered), and a record saved before anyone signed in holds only units, which a new family has too. */
  const sameButSettings = (a, b) => { const p = (r) => { try { const o = JSON.parse(r.record || 'null'); if (o) delete o.settings; return JSON.stringify(o); } catch (e) { return r.record; } };
    return p(a) === p(b) && a.photos === b.photos; };
  const recOf = async (page) => { try { return JSON.parse((await rawOf(page)).record || 'null'); } catch (e) { return null; } };

  /* ================================================================================================ */
  if (want('G')) {
  console.log('\nG. "Saved on this phone": an old copy of a family is offered to nobody; what was saved here before anyone signed in is offered to each account, counts only');

    /* G1 (#92 review, cause 1): an old copy of Ann's family. An older build wrote her whole family into this phone's record
       on a sign-out; since then her family DELETED her entry and her milestone. The prune lets go of what her family
       still holds (her baby, her photo) and the two deleted things are what is left: offered, they would come back. */
    const ann = legacyRecord('Ann'), mk = marksOf(ann);
    const Q = await openPhone();
    const annUid = await makeAccount('ann.g@nextaccount.test');
    await signIn(Q, 'ann.g@nextaccount.test');
    ok('Ann signs in on her other phone and boots into a family of her own', await booted(Q, annUid));
    const hidA = await hidOf(annUid);
    await familyHolding(Q, ann);
    ok('(the matcher finds Ann\'s baby, entry and photo in Ann\'s own family)', !!(await until(async () => countOf(await marksIn(hidA, mk)) === 3, 12000)), await marksIn(hidA, mk));
    await Q.evaluate((id) => { state.events = state.events.filter((e) => String(e.id) !== id); state.milestones = []; return persist(); }, mk.eventIds[0]);
    const deleted = await until(async () => { const m = await marksIn(hidA, mk), app = (((await adminGet('households/' + hidA)) || {}).app) || {};
      return m.events.length === 0 && m.babies.length === 1 && !(app.milestones || []).length ? m : null; }, 12000);
    ok('(her family deleted the entry and the milestone, and keeps her baby and photo)', !!deleted, await marksIn(hidA, mk));
    await Q.browserContext().close();
    const P = await openPhone({ seed: ann });
    await signIn(P, 'ann.g@nextaccount.test');
    ok('Ann signs in on the shared phone', await booted(P, annUid));
    ok('G an old copy of Ann\'s family, less two things her family deleted, is never offered', !(await askedWithin(P, 12000)), await sheet(P));
    const recA = await recOf(P);
    ok('(the two deleted things are still in the record: there was something to offer)', !!recA && (recA.events || []).some((e) => e.id === mk.eventIds[0]) && (recA.milestones || []).length === 1, recA);
    ok('(and the phone knows the record is a family\'s copy)', (await P.evaluate(() => localStorage.getItem('cubby-record-family'))) === '1');
    await signOut(P);
    const boUid = await makeAccount('bo.g@nextaccount.test');
    await signIn(P, 'bo.g@nextaccount.test');
    ok('Bo signs in on the shared phone and boots into a family of his own', await booted(P, boUid));
    ok('G nor to anyone else on the phone', !(await askedWithin(P, 12000)), await sheet(P));
    ok('G and Bo\'s family holds none of it', countOf(await marksInOwned(boUid, mk)) === 0, await marksInOwned(boUid, mk));
    await P.browserContext().close();

    /* G2 onwards: Gus's record, saved on a new phone before anyone signed in. No family holds any of it. */
    const gus = legacyRecord('Gus'), mg = marksOf(gus);
    // His baby's vaccine plan goes with the baby. (A plan whose baby is not in the record makes it a family's copy: N4b.)
    const dose = (id) => ({ id, name: 'HepB', group: 'Birth', dueMonths: 0, given: true, givenAt: Date.now() - 10 * 86400000, note: '' });
    gus.rec.vaccines = { [mg.babyIds[0]]: [dose('vgus1')] };
    const LINE = 'We found 2 entries, 1 baby profile and 1 photo saved on this phone before you signed in. Add them to your Cubby?';
    const S = await openPhone({ seed: gus, blockable: true });
    const r0 = await rawOf(S);
    const beaUid = await makeAccount('bea.g@nextaccount.test');
    await signIn(S, 'bea.g@nextaccount.test');
    ok('Bea signs in and boots into a family of her own', await booted(S, beaUid));
    const t1 = await askedWithin(S, 15000);
    const inB0 = await marksInOwned(beaUid, mg);
    ok('G Bea is asked before anything is added', !!t1 && countOf(inB0) === 0, { t1, inB0 });
    ok('G the sheet says what was found, in counts: "' + LINE + '"', !!t1 && t1.includes(LINE), t1);
    ok('G the sheet shows counts only', !!t1 && !['Baby-of-Gus', 'Gus-older-build', 'Gus-den', 'First smile'].some((w) => t1.includes(w)), t1);
    // "Not mine" cannot be remembered (a full phone): nothing is added, and she is asked again.
    await S.evaluate(() => { const set = Storage.prototype.setItem; window.__fullFor = /^cubby-record-declined:/; Storage.prototype.setItem = function (k, v) { if (window.__fullFor && window.__fullFor.test(k)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; });
    await tap(S, 'llAdoptNo');
    await sleep(1500);
    ok('G "Not mine" closes the sheet and adds nothing', !(await sheet(S)) && countOf(await marksInOwned(beaUid, mg)) === 0, await marksInOwned(beaUid, mg));
    const r1 = await rawOf(S);
    ok('G and leaves the record as it was', sameButSettings(r1, r0), { r0, r1 });
    await dayLater(S, beaUid);
    await S.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(S);
    ok('(Bea opens Cubby again, a day later)', await booted(S, beaUid));
    ok('G when "Not mine" could not be remembered, she is asked again', !!(await askedWithin(S, 15000)));
    await tap(S, 'llAdoptNo');
    await sleep(800);
    await dayLater(S, beaUid);   // so only her answer, not the once-a-day cap, can keep the sheet away
    await S.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(S);
    ok('(Bea opens Cubby once more, a day later)', await booted(S, beaUid));
    ok('G Bea, having said Not mine, is not asked again', !(await askedWithin(S, 9000)), await sheet(S));
    ok('(her answer is kept for her account only)', !!(await S.evaluate((u) => localStorage.getItem('cubby-record-declined:' + u), beaUid)));
    await signOut(S);
    // Cy: asked too. Offline, Add writes nothing; online, Add gives it all to his family.
    const cyUid = await makeAccount('cy.g@nextaccount.test');
    await signIn(S, 'cy.g@nextaccount.test');
    ok('Cy signs in and boots into a family of his own', await booted(S, cyUid));
    const hidC = await hidOf(cyUid);
    ok('G Cy, another account, is asked', !!(await askedWithin(S, 15000)));
    await S.evaluate(() => { state.babies = (state.babies || []).concat([{ id: 'bcyg', name: 'Baby-of-Cy', birth: Date.now() - 40 * 86400000, sex: 'M', routines: [] }]); return persist(); });
    ok('(Cy\'s own baby is on the server)', !!(await until(async () => (((((await adminGet('households/' + hidC)) || {}).app) || {}).babies || []).some((b) => b.id === 'bcyg'), 10000)));
    await S.setOfflineMode(true);
    await tap(S, 'llAdoptYes');
    await sleep(2000);
    await S.setOfflineMode(false);
    await sleep(2000);
    ok('G offline, "Add to my Cubby" adds nothing', countOf(await marksInOwned(cyUid, mg)) === 0, await marksInOwned(cyUid, mg));
    const r2 = await rawOf(S);
    ok('G and the record is untouched', sameButSettings(r2, r0), { r0, r2 });
    await S.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(S);
    ok('(Cy opens Cubby again, online, the same day)', await booted(S, cyUid));
    ok('G the same day, he is not asked again (at most one ask a day)', !(await askedWithin(S, 9000)), await sheet(S));
    await dayLater(S, cyUid);
    await S.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(S);
    ok('(Cy opens Cubby again, a day later)', await booted(S, cyUid));
    ok('G a day later, he is asked again', !!(await askedWithin(S, 15000)));
    /* His entry and photo are held on their way (their create-only reads are refused as unreachable, so their writes
       never leave: B sends them once later), so Dee signs in below with them still in the record: "items left". */
    S.__hold = new RegExp('/(events/' + mg.eventIds[0] + '|photos/' + mg.photoIds[0] + ')"');
    const settingsC0 = ((((await adminGet('households/' + hidC)) || {}).app) || {}).settings || null;
    await tap(S, 'llAdoptYes');
    const half = await until(async () => { const app = (((await adminGet('households/' + hidC)) || {}).app) || {};
      return (app.babies || []).some((b) => b.id === mg.babyIds[0]) && (app.milestones || []).some((m) => m.id === gus.rec.milestones[0].id) ? app : null; }, 15000);
    ok('G "Add to my Cubby": Gus\'s baby and milestone are in Cy\'s family, in one write', !!half, (((await adminGet('households/' + hidC)) || {}).app) || {});
    const appC = (((await adminGet('households/' + hidC)) || {}).app) || {};
    ok('G Cy\'s own baby is still in his family', (appC.babies || []).some((b) => b.id === 'bcyg'), (appC.babies || []).map((b) => b.name));
    ok('G his family\'s settings are untouched by the Add', JSON.stringify(appC.settings || null) === JSON.stringify(settingsC0), { before: settingsC0, after: appC.settings });
    ok('G the vaccine plan of the baby he added comes with it', !!((appC.vaccines || {})[mg.babyIds[0]] || []).some((d) => d.id === 'vgus1'), appC.vaccines);
    await sleep(2500);
    const claim = await S.evaluate((u) => JSON.parse(localStorage.getItem('cubby-adopt:' + u) || 'null'), cyUid);
    const recHeld = await recOf(S);
    ok('(his entry and photo are still on their way, named by his claim and still in the record)',
      !!claim && claim.ids['e:' + mg.eventIds[0]] && claim.ids['f:' + mg.photoIds[0]] && !!recHeld && (recHeld.events || []).some((e) => e.id === mg.eventIds[0])
      && !(await adminGet('households/' + hidC + '/events/' + mg.eventIds[0])), { claim, rec: recHeld && (recHeld.events || []).map((e) => e.id) });
    ok('(and what his family was given has left the record)', !!recHeld && !(recHeld.babies || []).length && !(recHeld.milestones || []).length, recHeld);
    await signOut(S);
    const deeUid = await makeAccount('dee.g@nextaccount.test');
    await signIn(S, 'dee.g@nextaccount.test');
    ok('Dee signs in and boots into a family of her own', await booted(S, deeUid));
    ok('G while Cy\'s Add is still sending, the next account is not asked about it', !(await askedWithin(S, 12000)), await sheet(S));
    ok('G and her family holds none of it', countOf(await marksInOwned(deeUid, mg)) === 0, await marksInOwned(deeUid, mg));
    await signOut(S);
    S.__hold = null;
    await signIn(S, 'cy.g@nextaccount.test');
    ok('(Cy opens Cubby again, and nothing holds his entry back now)', await booted(S, cyUid));
    const inC = await until(async () => { const m = await marksIn(hidC, mg); return countOf(m) === 3 ? m : null; }, 25000);
    ok('G his Add finishes: Gus\'s baby, entry and photo are in Cy\'s family', !!inC, await marksIn(hidC, mg));
    const evC = await adminGet('households/' + hidC + '/events/' + mg.eventIds[0]);
    ok('G the entry is his (authored by him)', !!evC && evC.authorId === cyUid, evC);
    const emptied = await until(async () => { const c = await cacheOf(S), rec = await recOf(S);
      return (!c.events.length && !c.babies.length && !c.photos.length && !(rec && (rec.milestones || []).length)) ? c : null; }, 20000);
    ok('G once the server has it, it leaves the phone\'s record', !!emptied, { cache: await cacheOf(S), raw: await rawOf(S) });
    ok('G and nothing of it is left claimed on the phone', !!(await until(() => S.evaluate((u) => !localStorage.getItem('cubby-adopt:' + u), cyUid), 10000)),
      await S.evaluate((u) => localStorage.getItem('cubby-adopt:' + u), cyUid));
    await S.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('O')) {
  console.log('\nO. the sheet waits its turn: never over a read from a link, in a loss, offline, or on a phone too full to keep the day\'s ask');
    const hal = legacyRecord('Hal');
    const countParses = (page) => page.evaluateOnNewDocument(() => {
      if (!/^http/.test(location.protocol)) return;
      const orig = JSON.parse; window.__recParses = 0;
      JSON.parse = function (t) {
        try { if (typeof t === 'string' && t.length > 40 && t.charAt(0) === '{' && t === localStorage.getItem('little-log-v1')) window.__recParses++; } catch (e) {}
        return orig.apply(this, arguments);
      };
    });
    const before = async (page) => { await holdHistoryReads(page); await countParses(page); };
    const sheet = (page) => page.evaluate(() => !!document.getElementById('llAdoptYes'));
    const welcome = (page) => page.evaluate(() => {
      const save = document.getElementById('llFrSave'); if (!save) return false;
      document.getElementById('llFrName').value = 'Tester';
      const rel = document.getElementById('llFrRel'); if (rel) { rel.value = 'Caregiver'; rel.dispatchEvent(new Event('change')); }
      save.click(); return true;
    });
    const askedWithin = (page, ms) => until(async () => { await welcome(page); return (await sheet(page)) || null; }, ms);
    const P = await openPhone({ seed: hal, before });
    const halUid = await makeAccount('hana@nextaccount.test');
    await signIn(P, 'hana@nextaccount.test');
    ok('Hana signs in and boots into a family of her own (her history read held back)', await booted(P, halUid));
    /* Each turn: the condition is set while her history read is held (the offer is looked at only once it lands), the
       read lands, the sheet must stay away; the condition clears, and the sheet comes (so it waited, never dropped).
       Then a day passes and the page opens again for the next condition. */
    const turn = async (tag, what, set, clear, still) => {
      await set();
      ok('(' + tag + ': her history read lands)', await heldRead(P, 0, 'land'));
      const p0 = await P.evaluate(() => window.__recParses || 0);
      ok(tag + ' ' + what, !(await askedWithin(P, 9000)), await sheet(P));
      if (still) ok('(' + tag + ': and it was up the whole time)', !!(await still()));
      const p1 = await P.evaluate(() => window.__recParses || 0);
      await clear();
      ok(tag + ' and once it is over, she is asked', !!(await askedWithin(P, 15000)));
      await P.evaluate((u) => { const k = 'cubby-record-asked:' + u, at = Number(localStorage.getItem(k)); if (at) localStorage.setItem(k, String(at - 864e5 - 60000)); }, halUid);
      await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
      await booted(P, halUid);
      return p1 - p0;
    };
    const parsedWaiting = await turn('O', 'a read opened from a link holds the sheet back',
      () => P.evaluate(() => { const o = document.createElement('div'); o.id = 'readCarousel'; document.body.appendChild(o); }),
      () => P.evaluate(() => { const o = document.getElementById('readCarousel'); if (o) o.remove(); }));
    ok('O while it waits its turn (9 s), the record is not parsed again and again', parsedWaiting <= 1, parsedWaiting);
    // A baby's arrival (the screen a parent sees hours after a birth), the loader and a picker: the real screens.
    await turn('O', 'a baby\'s arrival holds the sheet back',
      () => P.evaluate(() => showBirthArrival({ id: 'barrival', name: 'Rae', birth: Date.now() - 3600000, sex: 'F' })),
      () => P.evaluate(() => { const b = document.getElementById('cb-birth-go'); if (b) b.click(); }),
      () => P.evaluate(() => !!document.getElementById('cb-birth-arrival')));
    await turn('O', 'the loader holds the sheet back',
      () => P.evaluate(() => showLoader(['One moment'])),
      () => P.evaluate(() => hideLoader()),
      () => P.evaluate(() => !!document.getElementById('loaderOv')));
    // Its search field is let go of: the picker alone, not a focused field, must hold it.
    await turn('O', 'a picker holds the sheet back',
      () => P.evaluate(() => new Promise((r) => { const w = document.createElement('div'); w.id = 'zzPickWrap'; w.innerHTML = searchPickerHtml('zzPick', [['a', 'Apple'], ['b', 'Pear']], 'a', 'Search'); document.body.appendChild(w);
        openPickerOverlay('zzPick'); setTimeout(() => { if (document.activeElement) document.activeElement.blur(); r(); }, 200); })),
      () => P.evaluate(() => { closePickerOverlay('zzPick'); const w = document.getElementById('zzPickWrap'); if (w) w.remove(); }),
      () => P.evaluate(() => !!document.querySelector('.picker-ov') && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')));
    await turn('O', 'in a loss, she is not asked',
      () => P.evaluate((u) => { state.lossHolding = { [u]: { at: Date.now() } }; }, halUid),
      () => P.evaluate(() => { state.lossHolding = null; }));
    await turn('O', 'offline, she is not asked',
      () => P.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })),
      () => P.evaluate(() => { delete navigator.onLine; }));
    // A phone too full to keep the day's ask: no sheet at all (never one on every start).
    await P.evaluate(() => { const set = Storage.prototype.setItem; window.__askTries = 0; Storage.prototype.setItem = function (k, v) { if (/^cubby-record-asked:/.test(k)) { window.__askTries++; throw new DOMException('full', 'QuotaExceededError'); } return set.call(this, k, v); }; });
    ok('(O full: her history read lands)', await heldRead(P, 0, 'land'));
    ok('O a phone too full to keep the day\'s ask shows no sheet', !(await askedWithin(P, 9000)), await sheet(P));
    ok('(it was about to ask: the day\'s ask was tried)', (await P.evaluate(() => window.__askTries)) >= 1, await P.evaluate(() => window.__askTries));
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('K')) {
  console.log('\nK. a photo her family already has: never offered, however late the server says which photos the family has');
    const kit = { tag: 'Kit', rec: { photos: [{ id: 'phkit', photoId: 'pkit', caption: '', createdAt: Date.now() }] }, photos: { pkit: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' } };
    // Kit's family holds the photo (an older build gave it to her family, on her other phone).
    const Q = await openPhone();
    const kitUid = await makeAccount('kit@nextaccount.test');
    await signIn(Q, 'kit@nextaccount.test');
    ok('Kit signs in on her other phone and boots into a family of her own', await booted(Q, kitUid));
    const hidK = await hidOf(kitUid);
    await Q.evaluate((ph) => PhotoStore.set('pkit', ph), kit.photos.pkit);
    ok('(her family holds the photo)', !!(await until(() => adminGet('households/' + hidK + '/photos/pkit'), 12000)));
    await Q.browserContext().close();
    // On the shared phone the server's photos snapshots are held back; what the cache says goes through.
    const holdPhotos = (page) => page.evaluateOnNewDocument(() => {
      window.__photoHeld = 0; window.__photoQueue = [];
      window.__releasePhotos = () => { const q = window.__photoQueue; window.__photoQueue = null; (q || []).forEach((f) => f()); };
      const t = setInterval(() => {
        const f = window.firebase && window.firebase.firestore;
        if (!f || !f.Query) return;
        clearInterval(t);
        const orig = f.Query.prototype.onSnapshot;
        f.Query.prototype.onSnapshot = function () {
          const args = [].slice.call(arguments);
          if (!/^households\/[^/]+\/photos$/.test(this.path || '')) return orig.apply(this, args);
          const i = args.findIndex((a) => typeof a === 'function');
          if (i >= 0) { const cb = args[i]; args[i] = function (snap) {
            if (window.__photoQueue && snap && snap.metadata && !snap.metadata.fromCache) { window.__photoHeld++; window.__photoQueue.push(() => cb(snap)); return; }
            return cb(snap);
          }; }
          return orig.apply(this, args);
        };
      }, 2);
    });
    const P = await openPhone({ seed: kit, before: holdPhotos });
    await signIn(P, 'kit@nextaccount.test');
    ok('Kit signs in on the shared phone', await booted(P, kitUid));
    await P.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.LL.live && window.cubbyHistoryPending === false) { clearInterval(t); r(); } }, 100); }));
    const asked = await until(() => P.evaluate(() => !!document.getElementById('llAdoptYes') || null), 9000);
    ok('K while the server has not said which photos her family has, the photo is not offered', !asked);
    ok('(the server\'s word on her photos was held back meanwhile, and her history is in)', (await P.evaluate(() => window.__photoHeld)) >= 1, await P.evaluate(() => window.__photoHeld));
    await P.evaluate(() => window.__releasePhotos());
    const askedAfter = await until(() => P.evaluate(() => !!document.getElementById('llAdoptYes') || null), 9000);
    ok('K nor once it has: the photo is her family\'s', !askedAfter);
    ok('(and the record is marked a family\'s copy)', (await P.evaluate(() => localStorage.getItem('cubby-record-family'))) === '1');
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('J') || want('L') || want('M') || want('S') || want('U')) {
  console.log('\nJ. an "Add" is settled by what the server holds, whatever its own answer said (#92 delta review; L: the second review\'s rows, J6 to J9)');
    const famApp = async (hid) => (((await adminGet('households/' + hid)) || {}).app) || {};
    const has = (app, k, id) => (app[k] || []).some((x) => x && x.id === id);
    const claimOf = (page, uid) => page.evaluate((u) => JSON.parse(localStorage.getItem('cubby-adopt:' + u) || 'null'), uid);
    const familyMark = (page) => page.evaluate(() => localStorage.getItem('cubby-record-family'));
    const reopen = async (page, uid) => { await page.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(page); return booted(page, uid); };
    // A new phone with this person's record, signed in to a family of their own, asked.
    const asked = async (tag, email, before) => {
      const seed = legacyRecord(tag), P = await openPhone({ seed, blockable: true, before }), uid = await makeAccount(email);
      await signIn(P, email);
      ok(tag + ' signs in and boots into a family of their own', await booted(P, uid));
      const hid = await hidOf(uid);
      ok('(' + tag + ' is asked about what is on the phone)', !!(await askedWithin(P, 15000)));
      return { P, uid, hid, seed, mk: marksOf(seed), msId: seed.rec.milestones[0].id };
    };
    const householdCommit = (hid) => new RegExp('households/' + hid + '"[\\s\\S]*app\\.babies');
    // What the page says, kept for reading (window.toast wrapped; a sign-out does not reload, so it outlives one).
    const toasts = (page) => page.evaluate(() => { window.__toasts = []; const t = window.toast; window.toast = (m) => { window.__toasts.push(m); return t && t(m); }; });
    const ADD_LINES = /Added to your Cubby|We added some|We couldn.t add|check on/;

    /* J1 (finding a): the transaction's commit LANDS, and every answer the page gets is a 503, so the promise rejects.
       Read as "nothing was given", the claim went, the prune then read the record as a family's copy, and her entry
       and photo were stranded for good. */
    if (want('J')) {
      const { P, uid, hid, mk, msId } = await asked('Ivy', 'ivy.a@nextaccount.test');
      await P.evaluate(() => { window.__toasts = []; const t = window.toast; window.toast = (m) => { window.__toasts.push(m); return t && t(m); }; });
      P.__tx = { re: householdCommit(hid), mode: 'lost', left: 1 };
      await tap(P, 'llAdoptYes');
      ok('(the commit reached the server, and the page was told it failed)', !!(await until(async () => P.__tx.landed && has(await famApp(hid), 'babies', mk.babyIds[0]), 15000)), P.__tx);
      /* Every retry fails too; she reopens only once the Add has given its answer. A fixed sleep raced the settle's own
         retries on a slow runner: the page reloaded while it was still sending her entry, and an entry sent with no
         answer is a family's copy by design (J6), which is not what J1 is about. */
      ok('(the Add has given its answer)', !!(await until(() => P.evaluate(() => window.__toasts.length ? window.__toasts : null), 90000)), await P.evaluate(() => window.__toasts));
      P.__tx = null;
      ok('(Ivy opens Cubby again)', await reopen(P, uid));
      const inI = await until(async () => { const m = await marksIn(hid, mk); return countOf(m) === 3 ? m : null; }, 25000);
      ok('J1 an Add whose commit landed though its answer was lost still finishes: her entry and photo reach her family', !!inI, await marksIn(hid, mk));
      ok('J1 and her milestone is there too', has(await famApp(hid), 'milestones', msId));
      ok('J1 and the record is never taken for a family\'s copy', (await familyMark(P)) !== '1', await familyMark(P));
      ok('J1 and nothing of it is left on the phone or claimed', !!(await until(async () => { const c = await cacheOf(P), r = await recOf(P);
        return !c.events.length && !c.babies.length && !c.photos.length && !(r && (r.milestones || []).length) && !(await claimOf(P, uid)); }, 20000)), { cache: await cacheOf(P), claim: await claimOf(P, uid) });
      await P.browserContext().close();
    }

    /* J2 (finding b): the page is closed while the transaction is out. J2a: its commit never reached the server. Read
       as landed, her entries went in without their baby. J2b: it did. Read as nothing, her baby stayed in the record. */
    if (want('J')) {
      const { P, uid, hid, mk } = await asked('Jo', 'jo.a@nextaccount.test');
      P.__tx = { re: householdCommit(hid), mode: 'never', left: 1, forward: false };
      await tap(P, 'llAdoptYes');
      ok('(the commit is out, and has not reached the server)', !!(await until(() => P.__tx.left === 0, 10000)) && !has(await famApp(hid), 'babies', mk.babyIds[0]));
      P.__tx = null;
      ok('(the page is closed and Jo opens Cubby again)', await reopen(P, uid));
      await sleep(40000);   // past the claim's beat going stale, and the settle that follows
      const inJ = await marksIn(hid, mk);
      ok('J2a an Add closed before its commit landed sends no entry without its baby', !inJ.events.length && !inJ.photos.length, inJ);
      ok('J2a nor anything else of it', !inJ.babies.length, inJ);
      const rJ = await recOf(P);
      ok('J2a and what it cannot prove stays on the phone, a family\'s copy, never offered again', (await familyMark(P)) === '1', await familyMark(P));
      const bJ = await P.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('little-log-photos-v1') || '{}')));
      ok('J2a and its photo bytes are still on the phone', bJ.includes(mk.photoIds[0]), bJ);
      ok('J2a the record still holds all of it, and nothing is left claimed', !!rJ && (rJ.babies || []).length === 1 && (rJ.events || []).length === 1 && !(await claimOf(P, uid)), { rec: rJ, claim: await claimOf(P, uid) });
      await P.browserContext().close();
    }
    if (want('J')) {
      const { P, uid, hid, mk } = await asked('Kai', 'kai.a@nextaccount.test');
      P.__tx = { re: householdCommit(hid), mode: 'never', left: 1, forward: true };
      await tap(P, 'llAdoptYes');
      ok('(the commit reached the server, and the page never heard)', !!(await until(async () => has(await famApp(hid), 'babies', mk.babyIds[0]), 10000)));
      P.__tx = null;
      ok('(the page is closed and Kai opens Cubby again)', await reopen(P, uid));
      const inK = await until(async () => { const m = await marksIn(hid, mk); return countOf(m) === 3 ? m : null; }, 60000);
      ok('J2b an Add closed after its commit landed finishes: his entry and photo reach his family', !!inK, await marksIn(hid, mk));
      ok('J2b and his baby leaves the record, nothing left claimed', !!(await until(async () => { const r = await recOf(P);
        return !(r && (r.babies || []).length) && !(await claimOf(P, uid)); }, 20000)), { rec: await recOf(P), claim: await claimOf(P, uid) });
      await P.browserContext().close();
    }

    /* J3 (finding c): her own write of the same list crosses the Add. J3a: a milestone she just logged is still on its
       way when she taps Add. J3b: she logs one while the Add is out, and that push lands after the Add's commit. Each time her family must keep BOTH
       milestones: the one she logged, and the one she added. */
    const delayUpdates = (page, ms) => page.evaluate((d) => {
      const R = window.firebase.firestore.DocumentReference.prototype;
      if (!R.__orig) R.__orig = R.update;
      window.__delayUpd = d;
      R.update = function () {
        const a = arguments, me = this;
        if (!window.__delayUpd || !/^households\/[^/]+$/.test(me.path)) return R.__orig.apply(me, a);
        const wait = window.__delayUpd; window.__delayUpd = 0;   // the next household write only
        return new Promise((r) => setTimeout(r, wait)).then(() => R.__orig.apply(me, a));
      };
    }, ms);
    const logMilestone = (page, id) => page.evaluate((i) => { state.milestones = (state.milestones || []).concat([{ id: i, babyId: (state.babies[0] || {}).id || 'none', key: 'roll', title: 'Rolled over', date: Date.now() }]); return persist(); }, id);
    if (want('J')) {
      const { P, hid, msId } = await asked('Lu', 'lu.a@nextaccount.test');
      await delayUpdates(P, 5000);
      await logMilestone(P, 'mlu-new');
      await sleep(500);   // her push is out (the debounce is 350 ms) and not yet answered
      await tap(P, 'llAdoptYes');
      const both = await until(async () => { const a = await famApp(hid); return has(a, 'milestones', 'mlu-new') && has(a, 'milestones', msId) ? a : null; }, 20000);
      await sleep(3000);
      const appL = await famApp(hid);
      ok('J3a an Add while her own write is on its way: her family keeps the milestone she logged and the one she added', !!both && has(appL, 'milestones', 'mlu-new') && has(appL, 'milestones', msId), (appL.milestones || []).map((m) => m.id));
      await P.browserContext().close();
    }
    if (want('J')) {
      const { P, uid, hid, msId } = await asked('Mo', 'mo.a@nextaccount.test');
      P.__tx = { re: householdCommit(hid), mode: 'slow', ms: 3000, left: 1 };
      await tap(P, 'llAdoptYes');
      await sleep(400);
      await delayUpdates(P, 5000);   // what her push would write is taken now, while the Add is out, and sent after it lands
      await logMilestone(P, 'mmo-new');
      ok('(she logged it while the Add was out)', !(has(await famApp(hid), 'milestones', msId)));
      await sleep(14000);
      P.__tx = null;
      const appM = await famApp(hid);
      ok('J3b a milestone logged while the Add is out, its push landing after the Add: her family keeps both', has(appM, 'milestones', 'mmo-new') && has(appM, 'milestones', msId), (appM.milestones || []).map((m) => m.id));
      await P.browserContext().close();
    }


    /* J5: the family's snapshots after the Add are held back (they lose the race), so memory has only the server READ the
       settle made (landedIntoMemory). She logs a milestone while the Add is out; the push that waited for it must carry
       the one she added too. */
    const holdHousehold = (page) => page.evaluateOnNewDocument(() => {
      window.__hhHold = false; window.__hhQ = [];
      window.__hhRelease = () => { window.__hhHold = false; const q = window.__hhQ; window.__hhQ = []; q.forEach((f) => f()); };
      const t = setInterval(() => {
        const f = window.firebase && window.firebase.firestore;
        if (!f || !f.DocumentReference) return;
        clearInterval(t);
        const orig = f.DocumentReference.prototype.onSnapshot;
        f.DocumentReference.prototype.onSnapshot = function () {
          const args = [].slice.call(arguments);
          if (!/^households\/[^/]+$/.test(this.path || '')) return orig.apply(this, args);
          const i = args.findIndex((a) => typeof a === 'function');
          if (i >= 0) { const cb = args[i]; args[i] = function (snap) { if (window.__hhHold) { window.__hhQ.push(() => cb(snap)); return; } return cb(snap); }; }
          return orig.apply(this, args);
        };
      }, 2);
    });
    if (want('J')) {
      const { P, hid, msId } = await asked('Pia', 'pia.a@nextaccount.test', holdHousehold);
      await P.evaluate(() => { window.__hhHold = true; });
      await tap(P, 'llAdoptYes');
      await sleep(300);
      await logMilestone(P, 'mpia-new');
      const both = await until(async () => { const a = await famApp(hid); return has(a, 'milestones', 'mpia-new') && has(a, 'milestones', msId) ? a : null; }, 20000);
      ok('(the family\'s snapshots were held back all the while)', (await P.evaluate(() => window.__hhQ.length)) >= 1, await P.evaluate(() => window.__hhQ.length));
      await sleep(2000);
      const appP = await famApp(hid);
      ok('J5 with the family\'s snapshots held back, the push after the Add carries what it added: her family keeps both', !!both && has(appP, 'milestones', 'mpia-new') && has(appP, 'milestones', msId), (appP.milestones || []).map((m) => m.id));
      await P.evaluate(() => window.__hhRelease());
      await P.browserContext().close();
    }

    /* Second review (B: one server read decides, nothing is sent twice): section L, so a mutant runs only the half it breaks. */
    const adminDelete = async (p) => (await fetch(FS_DOCS + p, { method: 'DELETE', headers: ADMIN })).ok;
    // Quarantine never deletes: what it keeps is still on the phone (only account deletion clears it).
    const bytesOf = (page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('little-log-photos-v1') || '{}')));
    const nextDay = (page, uid) => page.evaluate((u) => localStorage.removeItem('cubby-record-asked:' + u), uid);
    // A second tab of Cubby; `refuse`: the commits whose body matches it are refused there (403), as rules would.
    const secondTab = async (P, refuse) => {
      const page = await P.browserContext().newPage();
      if (MUT_STORE || refuse) {
        await page.setBypassServiceWorker(true); await page.setRequestInterception(true);
        page.on('request', (rq) => {
          if (MUT_STORE && /\/app\/store-firebase\.js(\?|$)/.test(rq.url())) rq.respond({ status: 200, contentType: 'application/javascript', body: MUT_STORE });
          else if (refuse && rq.method() === 'POST' && /:commit/.test(rq.url()) && refuse.test(rq.postData() || '')) rq.respond({ status: 403, contentType: 'application/json',   // with CORS, or the page reads a network error, not a refusal
            headers: { 'Access-Control-Allow-Origin': rq.headers().origin || '*', 'Access-Control-Allow-Credentials': 'true' },
            body: '{"error":{"code":403,"status":"PERMISSION_DENIED","message":"refused by the test"}}' });
          else rq.continue();
        });
      }
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
      await ready(page);
      return page;
    };
    /* J6 (cause 1): her entry's create-only write reaches the server and the page never hears; the page is closed, and
       her co-parent deletes the entry. Her next boot must not send it again. */
    if (want('L')) {
      const { P, uid, hid, mk } = await asked('Rae', 'rae.a@nextaccount.test');
      const eid = mk.eventIds[0];
      P.__tx = { re: new RegExp('households/' + hid + '/events/' + eid + '"'), mode: 'never', left: 1, forward: true, only: true };
      await tap(P, 'llAdoptYes');
      ok('(her entry reached her family, and the page never heard)', !!(await until(() => adminGet('households/' + hid + '/events/' + eid), 20000)));
      ok('(her co-parent deletes it)', await adminDelete('households/' + hid + '/events/' + eid));
      P.__tx = null;
      ok('(the page is closed and Rae opens Cubby again)', await reopen(P, uid));
      await sleep(30000);   // past the claim's beat going stale, and the settle that follows
      ok('J6 an entry her family deleted after an unanswered send is never sent again', !(await adminGet('households/' + hid + '/events/' + eid)));
      const rR = await recOf(P);
      ok('J6 and it stays on the phone, a family\'s copy, nothing left claimed', !!rR && (rR.events || []).some((e) => e.id === eid) && (await familyMark(P)) === '1' && !(await claimOf(P, uid)),
        { rec: rR && rR.events, mark: await familyMark(P), claim: await claimOf(P, uid) });
      await P.browserContext().close();
    }
    /* J7 (cause 2): the Add's commit lands and the page never hears; it is closed, and his co-parent deletes the baby
       profile it brought. The next day he must not be offered it again. (A baby, not a milestone: a milestone left
       without its baby is already caught as an orphan.) */
    if (want('L')) {
      const { P, uid, hid, mk, msId } = await asked('Sol', 'sol.a@nextaccount.test');
      const bId = mk.babyIds[0];
      P.__tx = { re: householdCommit(hid), mode: 'never', left: 1, forward: true };
      await tap(P, 'llAdoptYes');
      ok('(the commit reached the server, and the page never heard)', !!(await until(async () => has(await famApp(hid), 'milestones', msId), 10000)));
      P.__tx = null;
      const app0 = await famApp(hid);
      ok('(his co-parent deletes the baby profile)', await adminPatch('households/' + hid, { app: Object.assign({}, app0, { babies: (app0.babies || []).filter((b) => b.id !== bId) }) }));
      await nextDay(P, uid);
      ok('(the page is closed and Sol opens Cubby again, the next day)', await reopen(P, uid));
      ok('J7 a baby profile his family deleted after an unanswered Add is never offered again', !(await askedWithin(P, 60000)), await sheet(P));
      ok('J7 nor put back in his family', !has(await famApp(hid), 'babies', bId));
      const rS = await recOf(P);
      ok('J7 and it stays on the phone, a family\'s copy', !!rS && (rS.babies || []).some((b) => b.id === bId) && (await familyMark(P)) === '1', { rec: rS && rS.babies, mark: await familyMark(P) });
      ok('J7 and what was never sent (his entry, his photo bytes) is still on the phone', (rS.events || []).length === 1 && (await bytesOf(P)).length === 1, { events: rS.events, bytes: await bytesOf(P) });
      await P.browserContext().close();
    }
    /* J8 (cause 3): a second tab opens while her Add is out longer than the old 30 s window. It must leave the claim to
       the tab whose Add it is, which finishes it: her entry and photo reach her family, and it says so. */
    if (want('L')) {
      const { P, uid, hid, mk } = await asked('Tam', 'tam.a@nextaccount.test');
      await P.evaluate(() => { window.__toasts = []; const t = window.toast; window.toast = (m) => { window.__toasts.push(m); return t && t(m); }; });
      P.__tx = { re: householdCommit(hid), mode: 'slow', ms: 36000, left: 1 };
      await tap(P, 'llAdoptYes');
      await sleep(1000);
      const T = await secondTab(P);
      ok('(a second tab of Cubby opens on the same phone, signed in as her)', await booted(T, uid));
      const inT = await until(async () => { const m = await marksIn(hid, mk); return countOf(m) === 3 ? m : null; }, 75000);
      ok('J8 a second tab opened while her Add is out leaves it to the tab whose Add it is: her entry and photo reach her family', !!inT, await marksIn(hid, mk));
      const said = await P.evaluate(() => window.__toasts);
      ok('J8 and that tab tells her it was added', said.includes('Added to your Cubby.'), said);
      ok('J8 and the record is never taken for a family\'s copy', (await familyMark(P)) !== '1', await familyMark(P));
      P.__tx = null;
      await P.browserContext().close();
    }

    /* J9: her line to the server drops as she taps Add, so no read can be made: she is told it will finish next time.
       Her next boot, back online, makes the one read, and it is final: nothing reached her family, so nothing is sent,
       and it is never offered again. All of it is still on the phone. */
    if (want('L')) {
      const { P, uid, hid, mk } = await asked('Uma', 'uma.a@nextaccount.test');
      await P.evaluate(() => { window.__toasts = []; const t = window.toast; window.toast = (m) => { window.__toasts.push(m); return t && t(m); }; });
      P.__fsBlocked = true;
      await tap(P, 'llAdoptYes');
      const said = await until(() => P.evaluate(() => window.__toasts.length ? window.__toasts : null), 120000);
      ok('(with no read possible she is told it will be checked next time)', !!said && /check on/.test(said[0]), said);
      ok('(her claim is kept for her next boot)', !!(await claimOf(P, uid)));
      P.__fsBlocked = false;
      await nextDay(P, uid);
      ok('(Uma opens Cubby again, back online, the next day)', await reopen(P, uid));
      ok('J9 the one read her next boot makes is final: nothing of it is offered again', !(await askedWithin(P, 60000)), await sheet(P));
      ok('J9 and nothing of it is sent to her family', countOf(await marksIn(hid, mk)) === 0, await marksIn(hid, mk));
      const rU = await recOf(P), bU = await bytesOf(P);
      ok('J9 and all of it is still on the phone, a family\'s copy, nothing left claimed', !!rU && (rU.babies || []).length === 1 && (rU.events || []).length === 1 && bU.length === 1
        && (await familyMark(P)) === '1' && !(await claimOf(P, uid)), { babies: rU && rU.babies, bytes: bU, mark: await familyMark(P), claim: await claimOf(P, uid) });
      await P.browserContext().close();
    }

    /* Third review (a settle acts only on the claim it holds; she is told what happened): sections M (J10), S (J11)
       and U (J12), one row each, so each mutant of them reruns only its own row. */
    const lifecycle = async (page, state) => { const c = await page.target().createCDPSession(); await c.send('Page.setWebLifecycleState', { state }); await c.detach(); };
    /* J10 (finding 1): an Add tab that wakes after another tab settled its claim. Her record is one entry with no baby,
       so the Add is entries only. Her Add's page is frozen while its transaction is out (its beat stops); a second tab
       takes the stale claim over, its send of her entry is refused, and the record becomes a family's copy. When the
       first tab wakes it must send nothing: it no longer holds the claim. */
    if (want('M')) {
      const k = 'yara', at0 = Date.now(), eid = 'e' + k + at0.toString(36);
      const seed = { tag: 'Yara', rec: { events: [{ id: eid, type: 'diaper', kind: 'wet', time: at0 - 3600000, notes: 'Yara-older-build' }],
        settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C' } }, photos: {} };
      const P = await openPhone({ seed, blockable: true }), uid = await makeAccount('yara.a@nextaccount.test');
      await signIn(P, 'yara.a@nextaccount.test');
      ok('Yara signs in and boots into a family of her own', await booted(P, uid));
      const hid = await hidOf(uid);
      ok('(Yara is asked about the one entry on the phone)', !!(await askedWithin(P, 15000)));
      // Its transaction's read is answered a moment late, so the answer waits in the frozen page until it wakes.
      P.__tx = { re: new RegExp('households/' + hid + '"'), mode: 'slow', ms: 3000, left: 1, only: true, cors: true };
      await tap(P, 'llAdoptYes');
      ok('(her Add has claimed the entry)', !!(await until(() => claimOf(P, uid), 5000)));
      const claimP = await claimOf(P, uid);
      await lifecycle(P, 'frozen');
      // Its boot settles only after a server read of the family's history, and while another Cubby tab is frozen that
      // read takes about 60 s (measured 59.8 to 60.1 s, three runs, the frozen tab never woken); the settle then takes
      // under a second. So it does finish without the frozen tab; 120 s is the test's margin, not a wait of the app's.
      const T = await secondTab(P, new RegExp('/events/' + eid + '"'));
      ok('(a second tab takes the stale claim over, its send is refused, and the record is a family\'s copy)',
        !!(await until(async () => (await familyMark(T)) === '1' && !(await claimOf(T, uid)), 120000)), { mark: await familyMark(T), claim: await claimOf(T, uid) });
      if (process.env.NAC_DEBUG) console.log('    (J10 claims, for reading: the Add tab\'s ' + JSON.stringify(claimP) + ', then ' + JSON.stringify(await claimOf(T, uid)) + ')');
      await lifecycle(P, 'active');
      const sentA = []; P.on('request', (rq) => { if (rq.method() === 'POST' && /:commit/.test(rq.url())) sentA.push((rq.postData() || '').slice(0, 160)); });
      await sleep(10000);   // awake, its transaction's answer is read and it settles what it no longer holds
      if (process.env.NAC_DEBUG) console.log('    [J10 the woken tab\'s commits] ' + JSON.stringify(sentA));
      P.__tx = null;
      ok('J10 an Add tab that wakes after another tab settled its claim sends nothing more: her entry is not in her family',
        !(await adminGet('households/' + hid + '/events/' + eid)), await adminGet('households/' + hid + '/events/' + eid));
      const rY = await recOf(T);
      ok('J10 and it stays on the phone, a family\'s copy, nothing claimed', !!rY && (rY.events || []).length === 1 && (await familyMark(T)) === '1' && !(await claimOf(T, uid)),
        { rec: rY && rY.events, mark: await familyMark(T), claim: await claimOf(T, uid) });
      await P.browserContext().close();
    }
    /* J11 (finding 3): she is told what happened. Her Add's commit lands; before its answer comes her co-parent deletes
       the milestone it brought. The one read finds her baby but not the milestone: some of it was added, the rest stays
       on the phone, and that is what she is told, never "Added". Her page's family snapshots are held back (J5), or her
       page, holding the milestone from the snapshot of her own commit, writes it back before the read. */
    if (want('S')) {
      const { P, hid, mk, msId } = await asked('Vi', 'vi.a@nextaccount.test', holdHousehold);
      await toasts(P);
      await P.evaluate(() => { window.__hhHold = true; });
      P.__tx = { re: householdCommit(hid), mode: 'late', ms: 8000, left: 1, cors: true };
      await tap(P, 'llAdoptYes');
      ok('(the commit reached the server, its answer held back)', !!(await until(async () => has(await famApp(hid), 'milestones', msId), 7000)));
      const app0 = await famApp(hid);
      ok('(her co-parent deletes the milestone)', await adminPatch('households/' + hid, { app: Object.assign({}, app0, { milestones: (app0.milestones || []).filter((m) => m.id !== msId) }) }));
      const said = await until(() => P.evaluate(() => window.__toasts.length ? window.__toasts : null), 60000);
      P.__tx = null;
      ok('J11 an Add of which only some landed says so, never "Added"', !!said && said[0] === 'We added some of these. The rest are still safe on this phone.', said);
      ok('J11 and her baby is in her family', has(await famApp(hid), 'babies', mk.babyIds[0]));
      ok('J11 and the rest stays on the phone, a family\'s copy', (await familyMark(P)) === '1' && (((await recOf(P)) || {}).events || []).length === 1, { mark: await familyMark(P), rec: await recOf(P) });
      await P.evaluate(() => window.__hhRelease());
      await P.browserContext().close();
    }
    /* J12 (finding 2): a boot that takes a claim over holds it. His Add's page closed after its commit landed (J2b); his
       next boot settles it, its entry and photo writes slow on the line. A second tab opened meanwhile must leave the
       claim to that boot: never read them back before they land and keep the record as a family's copy. */
    if (want('U')) {
      const { P, uid, hid, mk } = await asked('Wren', 'wren.a@nextaccount.test');
      P.__tx = { re: householdCommit(hid), mode: 'never', left: 1, forward: true };
      await tap(P, 'llAdoptYes');
      ok('(the commit reached the server, and the page never heard)', !!(await until(async () => has(await famApp(hid), 'babies', mk.babyIds[0]), 10000)));
      P.__tx = { re: new RegExp('households/' + hid + '/(events|photos)/'), mode: 'slow', ms: 30000, left: 2, only: true };
      ok('(the page is closed and Wren opens Cubby again)', await reopen(P, uid));
      ok('(his boot is sending his entry and photo, slowly)', !!(await until(() => P.__tx.left === 0 || null, 60000)), P.__tx);
      const T = await secondTab(P);
      ok('(a second tab of Cubby opens on the same phone, signed in as him)', await booted(T, uid));
      const inW = await until(async () => { const m = await marksIn(hid, mk); return countOf(m) === 3 ? m : null; }, 90000);
      P.__tx = null;
      ok('J12 a second tab leaves a boot\'s settle to it: his entry and photo reach his family', !!inW, await marksIn(hid, mk));
      await sleep(3000);
      ok('J12 and the record is never taken for a family\'s copy', (await familyMark(T)) !== '1', await familyMark(T));
      await P.browserContext().close();
    }

    /* J4 (finding d): she signs out while the Add's answer is on its way. Her yes is kept: the next account is not
       offered what she chose to add, and her next boot here finishes it. */
    if (want('J')) {
      const { P, uid, hid, mk } = await asked('Nia', 'nia.a@nextaccount.test');
      await toasts(P);
      P.__tx = { re: householdCommit(hid), mode: 'late', ms: 5000, left: 1 };
      await tap(P, 'llAdoptYes');
      await sleep(300);
      ok('(Nia signs out with her Add still out)', await signOut(P));
      await sleep(8000);   // its answer has come, to a page with nobody signed in
      P.__tx = null;
      ok('(her baby reached her family)', has(await famApp(hid), 'babies', mk.babyIds[0]));
      ok('(her claim is still on the phone)', !!(await claimOf(P, uid)), await claimOf(P, uid));
      const saidOut = await P.evaluate(() => window.__toasts);
      ok('J4 and once she has signed out, nothing about her Add is said on this phone', !saidOut.some((m) => ADD_LINES.test(m)), saidOut);
      const omUid = await makeAccount('om.a@nextaccount.test');
      await signIn(P, 'om.a@nextaccount.test');
      ok('Om signs in and boots into a family of his own', await booted(P, omUid));
      ok('J4 the next account is not offered what she chose to add', !(await askedWithin(P, 12000)), await sheet(P));
      await signOut(P);
      await signIn(P, 'nia.a@nextaccount.test');
      ok('(Nia opens Cubby again)', await booted(P, uid));
      const inN = await until(async () => { const m = await marksIn(hid, mk); return countOf(m) === 3 ? m : null; }, 60000);
      ok('J4 and her next boot here finishes her Add: her entry and photo reach her family', !!inN, await marksIn(hid, mk));
      ok('J4 and Om\'s family holds none of it', countOf(await marksInOwned(omUid, mk)) === 0, await marksInOwned(omUid, mk));
      await P.browserContext().close();
    }
  }


  /* ================================================================================================ */
  if (want('N')) {
  console.log('\nN. a record any of which a signed-in build wrote is a family\'s copy: offered to nobody (#92, the founder\'s strict rule)');
    // A new phone with this record, a new account signed in: is it asked, and is the record marked a family's copy?
    const probe = async (tag, rec, email, photos) => {
      const P = await openPhone({ seed: { tag, rec, photos } }), uid = await makeAccount(email);
      await signIn(P, email);
      ok('(' + tag + ' signs in and boots into a family of their own)', await booted(P, uid));
      const t = await askedWithin(P, 12000), mark = await P.evaluate(() => localStorage.getItem('cubby-record-family'));
      if (mark === '1') {
        const raw = await rawOf(P), r = raw.record ? JSON.parse(raw.record) : null, n = (v) => (Array.isArray(v) ? v.length : 0);
        const parts = ['babies', 'events', 'milestones', 'photos'];
        ok('(' + tag + ': a family\'s copy, kept: the record and its bytes are still on the phone)', !!r && parts.every((k) => n(r[k]) === n(rec[k]))
          && JSON.stringify(Object.keys(JSON.parse(raw.photos || '{}')).sort()) === JSON.stringify(Object.keys(photos || {}).sort()), { rec: r, bytes: raw.photos && Object.keys(JSON.parse(raw.photos)) });
      }
      await P.browserContext().close();
      return { asked: t, mark };
    };
    const at = Date.now(), ev = (id, extra) => Object.assign({ id, type: 'feed', kind: 'bottle', amount: 90, time: at - 7200000, notes: id + '-note' }, extra || {});
    // N1: Ann's family copy, already pruned by an older build down to the one entry her family deleted. Ann signs in.
    const annUid = await makeAccount('ann.n@nextaccount.test');
    {
      const Q = await openPhone();
      await signIn(Q, 'ann.n@nextaccount.test');
      ok('(Ann has a family, on her other phone, that no longer holds that entry)', await booted(Q, annUid));
      await Q.browserContext().close();
      const P = await openPhone({ seed: { tag: 'ann-n', rec: { events: [ev('en7', { authorId: annUid })], settings: { unit: 'ml' } } } });
      await signIn(P, 'ann.n@nextaccount.test');
      ok('(Ann signs in on the shared phone)', await booted(P, annUid));
      ok('N1 a family\'s copy pruned to what her family deleted (her own entry, by her uid) is never offered to her', !(await askedWithin(P, 12000)), await sheet(P));
      ok('N1 and the phone knows it is a family\'s copy', (await P.evaluate(() => localStorage.getItem('cubby-record-family'))) === '1');
      const rawN1 = await rawOf(P);
      ok('(N1: a family\'s copy, kept: her entry is still on the phone)', /"en7"/.test(rawN1.record || ''), rawN1.record);
      await P.browserContext().close();
    }
    // N2: Fay's family's copy (an older signed-in build's), and Bo, of another family, signs in.
    const fay = legacyRecord('Fayn', { family: true, uid: 'ufaynfamily' });
    const n2 = await probe('n2', fay.rec, 'bo.n@nextaccount.test');
    ok('N2 another family\'s copy is never offered to the next account', !n2.asked && n2.mark === '1', n2);
    // One marker at a time, each on its own (each mutant below takes one out).
    const base = () => legacyRecord('Nel').rec;
    const r3 = base(); r3.babies[0].sex = 'M';
    const n3 = await probe('n3', r3, 'n3.n@nextaccount.test');
    ok('N3 a baby with a sex (a signed-in build\'s field) makes it a family\'s copy', !n3.asked && n3.mark === '1', n3);
    const r4 = base(); r4.milestones.push({ id: 'mgone', babyId: 'bgone', key: 'roll', title: 'Rolled over', cat: 'Motor', achievedAt: at - 86400000, note: '' });
    const n4 = await probe('n4', r4, 'n4.n@nextaccount.test');
    ok('N4 a milestone whose baby the record does not hold (a pruned copy) makes it a family\'s copy', !n4.asked && n4.mark === '1', n4);
    const r4b = base(); r4b.vaccines = { [r4b.babies[0].id]: [], bgoneb: [{ id: 'vg1', name: 'HepB', group: 'Birth', dueMonths: 0, given: true, givenAt: at, note: '' }] };
    const n4b = await probe('n4b', r4b, 'n4b.n@nextaccount.test');
    ok('N4b a vaccine plan whose baby the record does not hold makes it a family\'s copy', !n4b.asked && n4b.mark === '1', n4b);
    const r5 = base(); r5.events.push(ev('en5', { editedAt: at - 3600000 }));
    const n5 = await probe('n5', r5, 'n5.n@nextaccount.test');
    ok('N5 an entry with an edit trail makes it a family\'s copy', !n5.asked && n5.mark === '1', n5);
    const r6 = base(); r6.settings.householdName = 'Nel-den';
    const n6 = await probe('n6', r6, 'n6.n@nextaccount.test');
    ok('N6 a family\'s name in its settings makes it a family\'s copy', !n6.asked && n6.mark === '1', n6);
    // N7: what a parent saved here before anyone signed in, its entry stamped 'local' (nobody signed in): asked.
    const r7 = base(); r7.events[0].authorId = 'local';
    const n7 = await probe('n7', r7, 'n7.n@nextaccount.test');
    ok('N7 a record saved before anyone signed in (\'local\' author) is still offered', !!n7.asked && n7.mark !== '1', n7);
    // N8: photo bytes nothing in the record points at (what a prune left of a family's photos). N8b: the record's own.
    const n8 = await probe('n8', base(), 'n8.n@nextaccount.test', { pgone: PNG });
    ok('N8 photo bytes nothing in the record points at make it a family\'s copy', !n8.asked && n8.mark === '1', n8);
    const n8b = await probe('n8b', base(), 'n8b.n@nextaccount.test', { pnel: PNG });
    ok('N8b the bytes of a photo the record holds are still offered with it', !!n8b.asked && n8b.mark !== '1', n8b);
  }

  /* ================================================================================================ */
  if (want('C')) {
  console.log('\nC. cost: the record is parsed only when it may have changed (it can hold megabytes of photos, for good)');
    const cal = legacyRecord('Cal');
    const countParses = (page) => page.evaluateOnNewDocument(() => {
      if (!/^http/.test(location.protocol)) return;
      const orig = JSON.parse; window.__recParses = 0;
      JSON.parse = function (t) {
        try { if (typeof t === 'string' && t.length > 40 && t.charAt(0) === '{' && t === localStorage.getItem('little-log-v1')) window.__recParses++; } catch (e) {}
        return orig.apply(this, arguments);
      };
    });
    const parses = (page) => page.evaluate(() => window.__recParses || 0);
    const P = await openPhone({ seed: cal, before: countParses });
    ok('(the first start parses the record once, to tidy it)', (await parses(P)) >= 1, await parses(P));
    ok('(and marks what it left)', !!(await P.evaluate(() => localStorage.getItem('cubby-record-tidy'))));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('C a cold start, the record as it was tidied: not parsed', (await parses(P)) === 0, await parses(P));
    const calUid = await makeAccount('cal@nextaccount.test');
    await signIn(P, 'cal@nextaccount.test');
    ok('Cal signs in and boots into a family of her own', await booted(P, calUid));
    await P.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.LL.live && window.cubbyHistoryPending === false) { clearInterval(t); r(); } }, 100); }));
    await sleep(3000);   // the first server snapshots have had their pass
    const r0 = await rawOf(P);
    ok('(none of the record is her family\'s, so it all stays)', !!r0.record && r0.record.includes(cal.mk.eventIds[0]), (r0.record || '').slice(0, 120));
    const before = await parses(P);
    for (let i = 0; i < 5; i++) { await P.evaluate((n) => { state.settings.householdName = 'Cal-den-' + n; return persist(); }, i); await sleep(700); }
    await sleep(2500);
    ok('C five household saves later (each a snapshot, and its server echo), the record is not parsed again', (await parses(P)) === before, { before, after: await parses(P) });
    // Another tab changes the record (an older build open in it): the next snapshot has one pass again.
    const tab = await P.browserContext().newPage();
    await tab.setBypassServiceWorker(true);
    await tab.goto(`http://localhost:${WEB_PORT}/app/sw.js`, { waitUntil: 'domcontentloaded' });   // same origin, no app: just its storage
    await tab.evaluate(() => { const r = JSON.parse(localStorage.getItem('little-log-v1')); r.events.push({ id: 'ecal-other-tab', type: 'feed', time: Date.now() - 60000, notes: 'Other-tab' }); localStorage.setItem('little-log-v1', JSON.stringify(r)); });
    await sleep(500);
    const mid = await parses(P);
    await P.evaluate(() => { state.settings.householdName = 'Cal-den-after'; return persist(); });
    await sleep(3000);
    ok('C a change to the record from another tab gets one pass again', (await parses(P)) > mid, { mid, after: await parses(P) });
    await tab.close();
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('Z')) {
  console.log('\nZ. signed in with no family attached (an invite link that matches nobody): a switch, then a sign-out, forget her');
    const P = await openPhone();
    const preFamily = async (email, tag) => {
      const uid = await makeAccount(email);
      await P.evaluate(() => sessionStorage.setItem('cubby-join', '1'));   // she came by a join link; no invite names her address
      await signIn(P, email);
      const held = await until(() => P.evaluate((u) => !!(window.LL.auth.currentUser && window.LL.auth.currentUser.uid === u) && !window.LL.householdId, uid), 15000);
      await sleep(1500);
      const stuck = await P.evaluate(() => !window.LL.householdId);
      // What memory holds of her while no family is attached (what she named and logged on the way in).
      await P.evaluate((t) => { state.settings.householdName = t + '-den'; (state.events = state.events || []).push({ id: 'e' + t.toLowerCase() + '-pre', type: 'feed', time: Date.now() - 60000, notes: t + '-pre-family' }); }, tag);
      await P.evaluate(() => sessionStorage.removeItem('cubby-join'));
      return { uid, ok: !!held && stuck };
    };
    const zoe = await preFamily('zoe@nextaccount.test', 'Zoe');
    ok('(Zoe is signed in and no family is attached: the invite matches nobody)', zoe.ok);
    const yaraUid = await makeAccount('yara.z@nextaccount.test');
    await signIn(P, 'yara.z@nextaccount.test');   // over Zoe's, no sign-out between
    ok('Yara signs in over her and boots into a family of her own', await booted(P, yaraUid));
    await sleep(1500);
    const memY = await P.evaluate(() => ({ name: (state.settings || {}).householdName || '', events: (state.events || []).map((e) => e.notes) }));
    ok('Z switched with no family attached: nothing of Zoe\'s is in Yara\'s memory', memY.name !== 'Zoe-den' && !memY.events.includes('Zoe-pre-family'), memY);
    const appY = (((await adminGet('households/' + (await hidOf(yaraUid)))) || {}).app) || {};
    const evY = (await adminList('households/' + (await hidOf(yaraUid)) + '/events')).map((d) => d.data.notes);
    ok('Z nor in Yara\'s family', (appY.settings || {}).householdName !== 'Zoe-den' && !evY.includes('Zoe-pre-family'), { settings: appY.settings, evY });
    await signOut(P);
    const una = await preFamily('una@nextaccount.test', 'Una');
    ok('(Una is signed in and no family is attached)', una.ok);
    ok('(signed out)', await signOut(P));
    const memU = await P.evaluate(() => ({ name: (state.settings || {}).householdName || '', events: (state.events || []).map((e) => e.notes) }));
    ok('Z signed out with no family attached: nothing of Una\'s is left in memory', memU.name !== 'Una-den' && !memU.events.includes('Una-pre-family'), memU);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('A')) {
  console.log('\nA. signed out on an emulator boot, memory changes, and every save leaves the record as it was');
    const abe = legacyRecord('Abe');
    const P = await openPhone({ seed: abe });
    const r0 = await rawOf(P);
    ok('(Abe\'s record is on the phone)', !!r0.record && r0.record.includes(abe.mk.eventIds[0]), r0);
    await P.evaluate(() => {
      state.babies = [{ id: 'bmemory', name: 'Baby-in-memory', birth: Date.now() - 86400000, sex: 'M', routines: [], doctors: [], allergies: [] }];
      state.events.push({ id: 'ememory', type: 'diaper', kind: 'wet', time: Date.now(), notes: 'only-in-memory' });
      return persist();
    });
    await sleep(800);
    const r1 = await rawOf(P);
    ok('A persist() signed out leaves the record, byte for byte', r1.record === r0.record, { before: (r0.record || '').slice(0, 160), after: (r1.record || '').slice(0, 160) });
    await P.evaluate(() => Store.save(state));
    const r2 = await rawOf(P);
    ok('A and so does Store.save, the one way index.html writes it', r2.record === r0.record, (r2.record || '').slice(0, 160));
    ok('A nor are the photo bytes touched', r2.photos === r0.photos);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('B')) {
  console.log('\nB. Kim\'s returning boot reads her loss archive and her reminder choices; an older record holds what a later build wrote');
    const P = await openPhone();
    const kimUid = await makeAccount('kim@nextaccount.test');
    await signIn(P, 'kim@nextaccount.test');
    ok('Kim signs in and boots into a family of her own', await booted(P, kimUid));
    // Her account's answers, as the server holds them: a kept-after-loss archive and a reminder choice this phone lacks.
    ok('(her loss archive and reminder choice are on the server)', await adminPatch('users/' + kimUid, {
      pregnancyArchive: [{ id: 'archkim', note: 'Kim-archive', endedAt: Date.now() - 86400000 }], pregnancyArchiveAt: Date.now(), push: { allow: { critical: false } } }));
    // This phone's copy of her users doc learns them too, so the next boot reads them before her family opens.
    await P.evaluate((u) => firebase.firestore().collection('users').doc(u).get({ source: 'server' }).then(() => true), kimUid);
    const later = { tag: 'later', rec: {
      events: [{ id: 'ekimold', type: 'feed', method: 'bottle', amount: 60, time: Date.now() - 7200000, notes: 'Kim-in-a-later-record' }],
      pregnancyArchive: [{ id: 'archstale', note: 'Stale-archive' }], timers: { bx: { feed: { start: Date.now() } } }, activeBabyId: 'bx',
      settings: { unit: 'oz', push: { enabled: true }, seen: { tip: 1 }, theme: 'dark' }, notes: [{ id: 'nx', text: 'Later-note' }] } };
    await seedOnNextLoad(P, later);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Kim opens Cubby again, still signed in', await booted(P, kimUid));
    await sleep(2500);
    const adopted = await P.evaluate(() => { const c = (state.settings && state.settings.push) || {}; return c.allow ? c.allow.critical : null; });
    console.log('    (her reminder choice on this phone now, for reading: critical ' + JSON.stringify(adopted) + ')');
    const rec = await rawOf(P);
    let parsed = null; try { parsed = JSON.parse(rec.record || 'null'); } catch (e) {}
    ok('B her returning boot writes nothing of her loss archive into the record', !(rec.record || '').includes('Kim-archive'), (rec.record || '').slice(0, 300));
    ok('B an older record keeps only an older build\'s parts: her entry and her units, no archive, timers, active baby, notes or per-device settings',
      !!parsed && Array.isArray(parsed.events) && parsed.events.some((e) => e.id === 'ekimold')
      && !('pregnancyArchive' in parsed) && !('timers' in parsed) && !('activeBabyId' in parsed) && !('notes' in parsed)
      && !!parsed.settings && parsed.settings.unit === 'oz' && !('push' in parsed.settings) && !('seen' in parsed.settings) && !('theme' in parsed.settings), parsed);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('P')) {
  console.log('\nP. Kip\'s family holds what an older build left in her record; her boot reads the cache, then the server');
    const P = await openPhone({ blockable: true });
    const kipUid = await makeAccount('kip@nextaccount.test');
    await signIn(P, 'kip@nextaccount.test');
    ok('Kip signs in and boots into a family of her own', await booted(P, kipUid));
    const hidK = await hidOf(kipUid);
    const kip = legacyRecord('Kip'), mk = marksOf(kip);
    await familyHolding(P, kip);
    const inK = await until(async () => { const m = await marksIn(hidK, mk); return countOf(m) === 3 ? m : null; }, 12000);
    ok('(the matcher finds Kip\'s baby, entry and photo in her own family)', !!inK, await marksIn(hidK, mk));
    const app = await until(async () => { const a = (((await adminGet('households/' + hidK)) || {}).app) || {}; return (Array.isArray(a.milestones) && a.milestones.length) ? a : null; }, 8000);
    ok('(her family holds a milestone)', !!app, app);
    const stranger = { id: 'strangerk' + Date.now().toString(36), type: 'diaper', kind: 'dirty', time: Date.now() - 900000, notes: 'Nobody-yet' };
    const staged = { tag: 'kip', photos: kip.photos, rec: {
      babies: kip.rec.babies, events: kip.rec.events.concat([stranger]),
      milestones: (app && app.milestones) || [],                                              // word for word her family's
      illnesses: [{ id: 'illkip', babyId: kip.rec.babies[0].id, name: 'Cold', start: Date.now() - 86400000 }] } };   // her family has none
    await seedOnNextLoad(P, staged);
    // With the server out of reach: every boot read comes from this phone's copy.
    P.__fsBlocked = true;
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const offDone = await until(() => P.evaluate(() => window.cubbyHistoryPending === false && !!window.LL.householdId), 40000);
    ok('(offline, her boot read its history from the phone\'s copy)', !!offDone, await P.evaluate(() => ({ pending: window.cubbyHistoryPending, hid: window.LL.householdId || null })));
    await sleep(2000);
    const off = await cacheOf(P);
    ok('P offline: her entry stays in the record', off.events.some((e) => e.id === mk.eventIds[0]), off);
    ok('P offline: and her baby and her photo', off.babies.some((b) => b.id === mk.babyIds[0]) && off.photos.includes(mk.photoIds[0]), off);
    P.__fsBlocked = false;
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Kip opens Cubby again online, still signed in', await booted(P, kipUid));
    const gone = await until(async () => { const c = await cacheOf(P); return (!c.events.some((e) => e.id === mk.eventIds[0]) && !c.babies.some((b) => b.id === mk.babyIds[0]) && !c.photos.includes(mk.photoIds[0])) ? c : null; }, 15000);
    ok('P online: her baby, her entry and her photo leave the record', !!gone, await cacheOf(P));
    let rec = null; try { rec = JSON.parse((await rawOf(P)).record || 'null'); } catch (e) {}
    ok('P the entry no family holds stays', !!rec && (rec.events || []).some((e) => e.id === stranger.id), rec);
    ok('P the part word for word her family\'s leaves', !!rec && !('milestones' in rec), rec);
    ok('P the part that differs from her family\'s stays', !!rec && Array.isArray(rec.illnesses) && rec.illnesses.length === 1, rec);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('Q')) {
  console.log('\nQ. Gwen\'s record on a phone filled to the quota; Gwen signs in there; space is freed; Hal signs in');
    const gwen = legacyRecord('Gwen'), mk = marksOf(gwen);
    const G = await openPhone();
    const gwenUid = await makeAccount('gwen@nextaccount.test');
    await signIn(G, 'gwen@nextaccount.test');
    ok('Gwen has a family of her own, made on another phone', await booted(G, gwenUid));
    const hidG = await hidOf(gwenUid);
    await familyHolding(G, gwen);
    ok('(the matcher finds Gwen\'s baby, entry and photo in her own family)', !!(await until(async () => { const m = await marksIn(hidG, mk); return countOf(m) === 3 ? m : null; }, 12000)), await marksIn(hidG, mk));
    await G.browserContext().close();
    const P = await openPhone({ seed: gwen });
    const filled = await P.evaluate(() => {
      const keys = []; let n = 512 * 1024, i = 0;
      while (n >= 8) { try { for (;;) { const k = 'zz-fill-' + (i++); localStorage.setItem(k, 'x'.repeat(n)); keys.push([k, n]); } } catch (e) { n = Math.floor(n / 2); } }
      let full = false; try { localStorage.setItem('zz-probe', 'xxxxxxxxxxxxxxxx'); localStorage.removeItem('zz-probe'); } catch (e) { full = true; }
      window.__fill = keys; return { keys: keys.length, full };
    });
    ok('(this phone\'s storage is full to the quota)', filled.full, filled);
    /* At the quota nothing on this phone can be written: not cubby-member, not the SDK's own keys, so the app itself
       throws while it is full. Those throws are the full phone's, not this build's: they are kept apart and shown. */
    const errsAt = errs.length;
    await signIn(P, 'gwen@nextaccount.test');
    const gwenIn = await booted(P, gwenUid, 15000);
    console.log('    (Gwen on the full phone, for reading: ' + (gwenIn ? 'booted' : 'did not boot') + '; cubby-member ' + JSON.stringify(await P.evaluate(() => localStorage.getItem('cubby-member'))) + ')');
    await P.evaluate(() => window.LL.auth.signOut());
    ok('(Gwen is signed out)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    // Space again: enough for the next sign-in to work (64 bytes, enough only for a marker, cannot boot anyone).
    const freed = await P.evaluate(() => { let f = 0; const ks = window.__fill || []; while (f < 256 * 1024 && ks.length) { const [k, n] = ks.pop(); localStorage.removeItem(k); f += n + k.length; } return f; });
    ok('(space is free again)', freed >= 256 * 1024, freed);
    // A fresh page, as after the app is reopened: the one that ran full has its SDK in a failed state.
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    await sleep(500);
    const fullErrs = errs.splice(errsAt);   // up to here: the full phone's, and the reload of the page it broke
    if (fullErrs.length) console.log('    (page errors while the phone was full, for reading: ' + JSON.stringify([...new Set(fullErrs)].slice(0, 4)) + ')');
    const halUid = await makeAccount('hal@nextaccount.test');
    await signIn(P, 'hal@nextaccount.test');
    ok('Hal, a new account, signs in there and boots into a family of his own', await booted(P, halUid));
    await sleep(1500);
    const inH = await marksInOwned(halUid, mk);
    ok('Q no family Hal owns holds Gwen\'s baby, entries or photos', countOf(inH) === 0, inH);
    await P.evaluate(() => Object.keys(localStorage).filter((k) => k.indexOf('zz-fill-') === 0).forEach((k) => localStorage.removeItem(k)));
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('F')) {
  console.log('\nF. Fern deletes her account: the record, its photo bytes and her pending marker leave the phone');
    const fern = legacyRecord('Fern');
    const P = await openPhone({ seed: fern });
    const fernUid = await makeAccount('fern@nextaccount.test');
    await signIn(P, 'fern@nextaccount.test');
    ok('Fern signs in and boots into a family of her own', await booted(P, fernUid));
    await P.evaluate((u) => localStorage.setItem('cubby-pending:' + u, JSON.stringify({ kind: 'join', hid: 'staged-by-the-test' })), fernUid);
    /* Keys naming her uid that the deletion promise covers too (2026-11-19 action 8): an outbox for a FORMER family
       of hers (a switch saves what she still owed there, saveOwedFor), and her seen and teaching marks. Another
       account's outbox stays. */
    const fernKeys = (u) => ['cubby-outbox:' + u + ':former-family', 'cubby-seen-' + u, 'cubby-teach:' + u, 'cubby-teach-since-' + u];
    await P.evaluate((ks) => ks.forEach((k) => localStorage.setItem(k, k.indexOf('cubby-outbox:') === 0 ? JSON.stringify({ ev: { efern: { id: 'efern', notes: 'Fern-owed' } } }) : '1')), fernKeys(fernUid));
    await P.evaluate(() => localStorage.setItem('cubby-outbox:someone-else:their-family', JSON.stringify({ ev: { x: { id: 'x' } } })));
    // The offer's keys (#92): her answers, an "Add" of hers still sending, and the record's family-copy mark. Staged once
    // her history read is in (that read finishes an Add, and would take the staged one first).
    await P.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.cubbyHistoryPending === false) { clearInterval(t); r(); } }, 100); }));
    await sleep(1500);
    const offerKeys = (u) => ['cubby-record-declined:' + u, 'cubby-record-asked:' + u, 'cubby-adopt:' + u, 'cubby-record-family'];
    await P.evaluate((ks) => ks.forEach((k) => localStorage.setItem(k, k.indexOf('cubby-adopt:') === 0 ? JSON.stringify({ hid: 'staged-by-the-test', ids: { 'e:x': true } }) : k.indexOf('cubby-record-family') === 0 ? '1' : '{}')), offerKeys(fernUid));
    await P.evaluate(() => localStorage.setItem('cubby-record-declined:someone-else', '{}'));
    const r0 = await rawOf(P);
    ok('(the offer\'s keys are on the phone)', !(await P.evaluate((ks) => ks.filter((k) => localStorage.getItem(k) === null), offerKeys(fernUid))).length);
    ok('(the record, its photo bytes and her pending marker are on the phone)', !!r0.record && !!r0.photos && !!(await P.evaluate((u) => localStorage.getItem('cubby-pending:' + u), fernUid)), r0);
    const res = await P.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => String((e && (e.code || e.message)) || e)));
    ok('(her deletion finished)', res === 'resolved', res);
    ok('(and she is signed out)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    await sleep(800);
    const r1 = await rawOf(P);
    ok('F the record goes', r1.record === null, (r1.record || '').slice(0, 160));
    ok('F its photo bytes go', r1.photos === null);
    ok('F her pending marker goes', !(await P.evaluate((u) => localStorage.getItem('cubby-pending:' + u), fernUid)));
    const left = await P.evaluate((ks) => ks.filter((k) => localStorage.getItem(k) !== null), fernKeys(fernUid));
    ok('F her outbox for a former family goes', !left.includes('cubby-outbox:' + fernUid + ':former-family'), left);
    ok('F and her seen and teaching marks', !left.some((k) => k.indexOf('cubby-outbox:') !== 0), left);
    ok('F another account\'s outbox stays', !!(await P.evaluate(() => localStorage.getItem('cubby-outbox:someone-else:their-family'))));
    const offerLeft = await P.evaluate((ks) => ks.filter((k) => localStorage.getItem(k) !== null), offerKeys(fernUid));
    ok('F her answers to the offer, an Add of hers still sending, and the record\'s family-copy mark go', !offerLeft.length, offerLeft);
    ok('F another account\'s answer stays', (await P.evaluate(() => localStorage.getItem('cubby-record-declined:someone-else'))) === '{}');
    await P.browserContext().close();
  }
  if (want('T')) {
  console.log('\nT. one tab: Cleo signs in, logs, signs out; Dana signs in, no reload');
    const P = await openPhone();
    const cleoUid = await makeAccount('cleo@nextaccount.test');
    await signIn(P, 'cleo@nextaccount.test');
    ok('Cleo signs in and boots into a family of her own', await booted(P, cleoUid));
    const hidC = await hidOf(cleoUid);
    const cleo = legacyRecord('Cleo');
    await familyHolding(P, cleo);
    const signedInId = String(await P.evaluate(() => addEvent({ type: 'feed', method: 'bottle', amount: 90, time: Date.now() - 600000, notes: 'Cleo-signed-in' })));
    const mk = Object.assign({}, cleo.mk, { eventIds: cleo.mk.eventIds.concat([signedInId]), notes: cleo.mk.notes.concat(['Cleo-signed-in']), photoIds: [] });
    const inC = await until(async () => { const m = await marksIn(hidC, mk); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000);
    ok('(the matcher finds Cleo\'s baby and both her entries in Cleo\'s own family)', !!inC, await marksIn(hidC, mk));
    ok('Cleo signs out', await signOut(P));
    const danaUid = await makeAccount('dana@nextaccount.test');
    await signIn(P, 'dana@nextaccount.test');
    ok('Dana signs in in the same tab and boots into a family of her own', await booted(P, danaUid));
    const hidD = await hidOf(danaUid);
    ok('(Dana\'s family is not Cleo\'s)', hidD && hidD !== hidC, { hidC, hidD });
    await sleep(1500);
    const inD = await marksInOwned(danaUid, mk);
    ok('T no family Dana owns holds any of Cleo\'s babies', inD.babies.length === 0, inD);
    ok('T none of Cleo\'s entries', inD.events.length === 0, inD);
    const scrD = await marksOnScreen(P, mk);
    ok('T and Dana\'s screen shows none of Cleo\'s', countOf(scrD) === 0, scrD);
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('V')) {
  console.log('\nV. Ivy is signed out from elsewhere a moment after logging; Jo signs in in that tab; Ivy comes back');
    const P = await openPhone();
    const ivyUid = await makeAccount('ivy@nextaccount.test');
    await signIn(P, 'ivy@nextaccount.test');
    ok('Ivy signs in and boots into a family of her own', await booted(P, ivyUid));
    const hidI = await hidOf(ivyUid);
    const bIvy = { id: 'bivy', name: 'Baby-of-Ivy', birth: Date.now() - 30 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] };
    await P.evaluate((b) => { state.babies = [b]; state.activeBabyId = b.id; persist(); }, bIvy);
    ok('(her baby reached her family)', !!(await until(async () => ((((await adminGet('households/' + hidI)) || {}).app || {}).babies || []).some((b) => b.id === 'bivy'), 8000)));
    /* Logged, then signed out from elsewhere before the 350 ms push: auth.signOut() straight away, the way
       another tab's sign-out or a revoked session reaches this one (no LL.signOut, so no flush). */
    const ivyId = String(await P.evaluate(() => { const id = addEvent({ type: 'feed', method: 'bottle', amount: 50, time: Date.now() - 300000, notes: 'Ivy-unsent' }); window.LL.auth.signOut(); return id; }));
    ok('(signed out, the door is up)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 10000)));
    await sleep(800);
    ok('(her entry had not reached her family when auth went)', !(await adminGet('households/' + hidI + '/events/' + ivyId)));
    const mkI = { babyIds: ['bivy'], babyNames: ['Baby-of-Ivy'], eventIds: [ivyId], notes: ['Ivy-unsent'], photoIds: [] };
    const scrI = await marksOnScreen(P, mkI);
    ok('V nothing of Ivy\'s is left in memory after the sign-out', countOf(scrI) === 0, scrI);
    const joUid = await makeAccount('jo@nextaccount.test');
    await signIn(P, 'jo@nextaccount.test');
    ok('Jo signs in in the same tab and boots into a family of her own', await booted(P, joUid));
    await P.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Jo-own' })); // her own first entry: a push
    await sleep(2000);
    const inJ = await marksInOwned(joUid, mkI);
    ok('V no family Jo owns holds any of Ivy\'s babies or entries', inJ.babies.length + inJ.events.length === 0, inJ);
    const scrJ = await marksOnScreen(P, mkI);
    ok('V and Jo\'s screen shows none of Ivy\'s', countOf(scrJ) === 0, scrJ);
    ok('Jo signs out', await signOut(P));
    await signIn(P, 'ivy@nextaccount.test');
    ok('Ivy signs back in', await booted(P, ivyUid));
    const landed = await until(async () => adminGet('households/' + hidI + '/events/' + ivyId), 12000);
    ok('V the entry she logged before she was signed out reaches her own family', !!landed && landed.notes === 'Ivy-unsent', landed);
    ok('V authored by her', !!landed && landed.authorId === ivyUid, landed && landed.authorId);
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('W')) {
  console.log('\nW. Wren is signed in to her family; Yara signs in over her on that page, with no sign-out between');
  {
    /* Another account over this one never passed through a sign-out, so nothing of Wren's left memory: Yara's new
       family was born with Wren's family name and taste, and Wren's entries sat in Yara's memory (CEO review of #86,
       cause 3; on main before T101 too). */
    const P = await openPhone();
    const wrenUid = await makeAccount('wren@nextaccount.test');
    await signIn(P, 'wren@nextaccount.test');
    ok('Wren signs in and boots into a family of her own', await booted(P, wrenUid));
    const hidW = await hidOf(wrenUid), wren = legacyRecord('Wren'), mkW = Object.assign({}, wren.mk, { photoIds: [] });
    await familyHolding(P, Object.assign({}, wren, { photos: {} }));
    await P.evaluate(() => { state.settings.householdName = 'Wren-den'; state.settings.proTaste = 'wren-taste'; persist(); });
    const named = await until(async () => { const h = await adminGet('households/' + hidW); return (h && h.app && h.app.settings && h.app.settings.householdName === 'Wren-den') ? h : null; }, 10000);
    ok('(her family\'s name and taste reach the server)', !!named);
    const onScr = await until(async () => { const m = await marksOnScreen(P, mkW); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000);
    ok('(her baby and entry are in memory)', !!onScr, await marksOnScreen(P, mkW));
    const yaraUid = await makeAccount('yara@nextaccount.test');
    /* Unsent entries Yara owes that same family, from an earlier visit here: the switch drops only the leaving
       account's outbox, never the arriving one's (CEO round-2 review of #86, finding 1). */
    const yaraOutbox = 'cubby-outbox:' + yaraUid + ':' + hidW;
    await P.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 1, at: Date.now(), events: { 'yara-unsent': { baseSer: null, evData: null } }, blob: {} })), yaraOutbox);
    await signIn(P, 'yara@nextaccount.test');
    ok('Yara signs in over her and boots into a family of her own', await booted(P, yaraUid));
    const hidY = await hidOf(yaraUid);
    ok('(Yara\'s family is not Wren\'s)', !!hidY && hidY !== hidW, { hidW, hidY });
    await sleep(1500);
    const st = ((((await adminGet('households/' + hidY)) || {}).app) || {}).settings || {};
    ok('W Yara\'s new family has neither Wren\'s family name nor her taste', st.householdName !== 'Wren-den' && st.proTaste !== 'wren-taste', st);
    const scr = await marksOnScreen(P, mkW);
    const mem = await P.evaluate(() => ({ name: (state.settings || {}).householdName || null, taste: (state.settings || {}).proTaste || null }));
    ok('W and nothing of Wren\'s is in Yara\'s memory', countOf(scr) === 0 && mem.name !== 'Wren-den' && mem.taste !== 'wren-taste', { scr, mem });
    const inY = await marksInOwned(yaraUid, mkW);
    ok('W no family Yara owns holds Wren\'s baby or entry', inY.babies.length + inY.events.length === 0, inY);
    const back = await marksIn(hidW, mkW);
    ok('W everything of Wren\'s is still in her family', back.babies.length === 1 && back.events.length === 1, back);
    ok('W Yara\'s own unsent entries for that family are still on the phone', !!(await P.evaluate((k) => localStorage.getItem(k), yaraOutbox)));
    await P.browserContext().close();
  }
  }


  /* ================================================================================================ */
  if (want('D')) {
  console.log('\nD. Mia deletes her account with an entry still unsent');
    const P = await openPhone();
    const miaUid = await makeAccount('mia@nextaccount.test');
    await signIn(P, 'mia@nextaccount.test');
    ok('Mia signs in and boots into a family of her own', await booted(P, miaUid));
    await sleep(1500);
    // An entry in memory that no push has sent: exactly what the outbox for a sign-out from elsewhere would carry.
    await P.evaluate(() => { state.events.push({ id: 'miaunsent' + Date.now().toString(36), type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Mia-unsent' }); });
    const res = await P.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => String((e && (e.code || e.message)) || e)));
    ok('(her deletion finished)', res === 'resolved', res);
    ok('(and she is signed out)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    await sleep(800);
    const keys = await P.evaluate((u) => Object.keys(localStorage).filter((k) => k.indexOf(u) >= 0), miaUid);
    ok('D no outbox of the deleted account is left on the phone', !keys.some((k) => k.indexOf('cubby-outbox:') === 0), keys);
    if (keys.length) console.log('    (other keys naming her uid, for reading: ' + JSON.stringify(keys) + ')');
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('H')) {
  console.log('\nH. Nora signs out while her family\'s full history read is still out; it lands after; Pam signs in in that tab');
    const P = await openPhone();
    const noraUid = await makeAccount('nora@nextaccount.test');
    await signIn(P, 'nora@nextaccount.test');
    ok('Nora signs in and boots into a family of her own', await booted(P, noraUid));
    const hidN = await hidOf(noraUid);
    /* Two entries older than the four-month boot window: only the full history read brings them into memory. */
    const bN = { id: 'bnora', name: 'Baby-of-Nora', birth: Date.now() - 300 * 86400000, sex: 'F', routines: [], doctors: [], allergies: [] };
    const oldIds = (await P.evaluate((b) => {
      state.babies = [b]; state.activeBabyId = b.id;
      const ids = [addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 200 * 86400000, notes: 'Nora-old-1' }),
        addEvent({ type: 'feed', method: 'bottle', amount: 60, time: Date.now() - 210 * 86400000, notes: 'Nora-old-2' })];
      persist(); return ids;
    }, bN)).map(String);
    const mk = { babyIds: ['bnora'], babyNames: ['Baby-of-Nora'], eventIds: oldIds, notes: ['Nora-old-1', 'Nora-old-2'], photoIds: [] };
    ok('(the matcher finds her baby and both older entries in Nora\'s own family)',
      !!(await until(async () => { const m = await marksIn(hidN, mk); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000)), await marksIn(hidN, mk));
    await writesConfirmed(P);
    await holdHistoryReads(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Nora opens Cubby again, still signed in', await booted(P, noraUid));
    const out = await until(async () => { const h = await heldReads(P); return h.reads.length ? h : null; }, 10000);
    const scr0 = await marksOnScreen(P, mk);
    ok('(her family\'s full history read is out, held, when she signs out: her older entries are not in memory yet)',
      !!out && out.reads.length === 1 && out.reads[0].state === 'held' && /\/events$/.test(out.reads[0].path) && out.pending === true && scr0.events.length === 0 && scr0.babies.length === 1, { out, scr0 });
    ok('Nora taps Log out', await signOut(P));
    ok('(memory is empty right after Log out)', countOf(await marksOnScreen(P, mk)) === 0, await marksOnScreen(P, mk));
    ok('(the read lands after she signed out, and the app has taken its answer)', await heldRead(P, 0, 'land'), await heldReads(P));
    const late = await marksOnScreen(P, mk);
    ok('H none of Nora\'s entries comes back into memory when that read lands', countOf(late) === 0, late);
    const rec = await cacheOf(P);
    ok('H the phone\'s record holds none of Nora\'s entries', !rec.events.some((e) => oldIds.includes(e.id)), rec);
    const pamUid = await makeAccount('pam@nextaccount.test');
    await signIn(P, 'pam@nextaccount.test');
    const hidP = await until(() => hidOf(pamUid), 20000);
    ok('H Pam\'s sign-in finishes: the server names a family of her own', !!hidP && hidP !== hidN && (((await adminGet('households/' + hidP)) || {}).ownerId === pamUid), { hidP, hidN, users: await adminGet('users/' + pamUid) });
    // Pam logs, so a push runs with whatever memory now holds.
    const pamId = hidP ? String(await until(() => P.evaluate(() => (window.LL.householdId && !document.getElementById('llAuthOv')) ? addEvent({ type: 'diaper', kind: 'dirty', time: Date.now() - 120000, notes: 'Pam-own' }) : null), 20000)) : '';
    const pamIn = pamId ? await until(async () => (await adminGet('households/' + hidP + '/events/' + pamId)), 10000) : null;
    console.log('    (Pam\'s own entry in her family, for reading: ' + JSON.stringify(pamIn && pamIn.notes) + ')');
    await sleep(1500); // anything the sign-in would write has landed
    const inP = await marksInOwned(pamUid, mk);
    ok('H no family Pam owns holds any of Nora\'s entries or her baby', inP.events.length + inP.babies.length === 0, inP);
    const scrP = await marksOnScreen(P, mk);
    ok('H and none of Nora\'s is in memory under Pam', countOf(scrP) === 0, scrP);
    const pamScreen = await P.evaluate(() => ({ householdId: window.LL.householdId || null, door: ((document.getElementById('llAuthOv') || {}).innerText || '').slice(0, 60) }));
    console.log('    (Pam\'s screen, for reading and not asserted: ' + JSON.stringify(pamScreen) + ')');
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('H2')) {
  console.log('\nH2. the same read fails after Rosa signed out and Sue\'s family is attached in that tab');
    const P = await openPhone();
    const rosaUid = await makeAccount('rosa@nextaccount.test');
    await signIn(P, 'rosa@nextaccount.test');
    ok('Rosa signs in and boots into a family of her own', await booted(P, rosaUid));
    ok('(once a family\'s whole history is read, the page says so: cubbyHistoryPending is false)',
      !!(await until(() => P.evaluate(() => window.cubbyHistoryPending === false), 10000)), await heldReads(P));
    await holdHistoryReads(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Rosa opens Cubby again, still signed in', await booted(P, rosaUid));
    const out = await until(async () => { const h = await heldReads(P); return h.reads.length ? h : null; }, 10000);
    ok('(her family\'s full history read is out, held, and the page says history is still loading)',
      !!out && out.reads.length === 1 && out.reads[0].state === 'held' && out.pending === true, out);
    ok('Rosa taps Log out', await signOut(P));
    const sueUid = await makeAccount('sue@nextaccount.test');
    await signIn(P, 'sue@nextaccount.test');
    const hidS = await until(async () => { const h = await hidOf(sueUid); return (h && await P.evaluate((x) => window.LL.householdId === x, h)) ? h : null; }, 20000);
    ok('(Sue\'s own family is attached in that tab)', !!hidS, { hidS, page: await P.evaluate(() => window.LL.householdId || null) });
    const before = await heldReads(P);
    ok('(the read Rosa left behind fails now, and the app has taken that failure)', await heldRead(P, 0, 'fail'), await heldReads(P));
    const after = await heldReads(P);
    ok('H2 Sue\'s family is still told its history is loading: that failure was about Rosa\'s family', after.pending === true, { before, after });
    // Let anything still held go, so nothing waits on this test after it.
    await P.evaluate(() => (window.__heldReads || []).forEach((r, i) => { if (r.state === 'held') window.__releaseRead(i, 'land'); }));
    await sleep(300);
    await P.browserContext().close();
  }


  /* ================================================================================================ */
  if (want('H3')) {
  console.log('\nH3. Olive signs out with her family\'s full history read still out; Quinn signs in and her family attaches; THEN that read lands');
    /* Quinn already has a family with two older entries of her own, logged on another phone: her own full
       history read then has something to bring, and her history state has something to be disturbed. */
    const quinnUid = await makeAccount('quinn@nextaccount.test');
    const Q = await openPhone();
    await signIn(Q, 'quinn@nextaccount.test');
    ok('Quinn signs in on her own phone and boots into a family of her own', await booted(Q, quinnUid));
    const hidQ = await hidOf(quinnUid);
    const bQ = { id: 'bquinn', name: 'Baby-of-Quinn', birth: Date.now() - 300 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] };
    const qOldIds = (await Q.evaluate((b) => {
      state.babies = [b]; state.activeBabyId = b.id;
      const ids = [addEvent({ type: 'diaper', kind: 'dirty', time: Date.now() - 190 * 86400000, notes: 'Quinn-old-1' }),
        addEvent({ type: 'feed', method: 'bottle', amount: 70, time: Date.now() - 220 * 86400000, notes: 'Quinn-old-2' })];
      persist(); return ids;
    }, bQ)).map(String);
    const mkQ = { babyIds: ['bquinn'], babyNames: ['Baby-of-Quinn'], eventIds: qOldIds, notes: ['Quinn-old-1', 'Quinn-old-2'], photoIds: [] };
    ok('(the matcher finds her baby and both older entries in Quinn\'s own family)',
      !!(await until(async () => { const m = await marksIn(hidQ, mkQ); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000)), await marksIn(hidQ, mkQ));
    await Q.browserContext().close();

    const P = await openPhone();
    const oliveUid = await makeAccount('olive@nextaccount.test');
    await signIn(P, 'olive@nextaccount.test');
    ok('Olive signs in and boots into a family of her own', await booted(P, oliveUid));
    const hidO = await hidOf(oliveUid);
    const bO = { id: 'bolive', name: 'Baby-of-Olive', birth: Date.now() - 300 * 86400000, sex: 'F', routines: [], doctors: [], allergies: [] };
    const oOldIds = (await P.evaluate((b) => {
      state.babies = [b]; state.activeBabyId = b.id;
      const ids = [addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 200 * 86400000, notes: 'Olive-old-1' }),
        addEvent({ type: 'feed', method: 'bottle', amount: 60, time: Date.now() - 210 * 86400000, notes: 'Olive-old-2' })];
      persist(); return ids;
    }, bO)).map(String);
    const mkO = { babyIds: ['bolive'], babyNames: ['Baby-of-Olive'], eventIds: oOldIds, notes: ['Olive-old-1', 'Olive-old-2'], photoIds: [] };
    ok('(the matcher finds her baby and both older entries in Olive\'s own family)',
      !!(await until(async () => { const m = await marksIn(hidO, mkO); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000)), await marksIn(hidO, mkO));
    await writesConfirmed(P);
    await holdHistoryReads(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Olive opens Cubby again, still signed in', await booted(P, oliveUid));
    const readOf = (h, hid) => h.reads.findIndex((r) => r.path === 'households/' + hid + '/events');
    const out = await until(async () => { const h = await heldReads(P); return readOf(h, hidO) >= 0 ? h : null; }, 10000);
    const scr0 = await marksOnScreen(P, mkO);
    ok('(her family\'s full history read is out, held, when she signs out: her older entries are not in memory yet)',
      !!out && out.reads.length === 1 && out.reads[0].state === 'held' && out.pending === true && scr0.events.length === 0 && scr0.babies.length === 1, { out, scr0 });
    ok('Olive taps Log out', await signOut(P));
    await signIn(P, 'quinn@nextaccount.test');
    /* Quinn's family is attached when ITS full history read is out: startSync made eventsRef for her events
       and her first events snapshot asked for the rest. Hers is held too, so her history state can be read
       before and after Olive's read lands. */
    const both = await until(async () => { const h = await heldReads(P); return readOf(h, hidQ) >= 0 ? h : null; }, 20000);
    const nQ = both ? readOf(both, hidQ) : -1, nO = both ? readOf(both, hidO) : -1;
    ok('(Quinn\'s family is attached in that tab: her own full history read is out, held, and Olive\'s is still held)',
      !!both && nQ >= 0 && both.reads[nQ].state === 'held' && both.reads[nO].state === 'held' && (await P.evaluate((x) => window.LL.householdId === x, hidQ)), both);
    const quinnBefore = await P.evaluate(() => ({ pending: window.cubbyHistoryPending, ids: (state.events || []).map((e) => String(e.id)).sort() }));
    const qScr0 = await marksOnScreen(P, mkQ);
    ok('(Quinn\'s history is still loading: her older entries are not in memory yet)', quinnBefore.pending === true && qScr0.events.length === 0, { quinnBefore, qScr0 });
    ok('(the read Olive left behind lands now, with Quinn\'s family attached, and the app has taken its answer)', await heldRead(P, nO, 'land'), await heldReads(P));
    const late = await marksOnScreen(P, mkO);
    ok('H3 none of Olive\'s entries comes into memory under Quinn when that read lands', countOf(late) === 0, late);
    const quinnAfter = await P.evaluate(() => ({ pending: window.cubbyHistoryPending, ids: (state.events || []).map((e) => String(e.id)).sort() }));
    ok('H3 Quinn\'s own history state is undisturbed: still loading, and memory holds exactly what it held',
      quinnAfter.pending === true && JSON.stringify(quinnAfter.ids) === JSON.stringify(quinnBefore.ids), { quinnBefore, quinnAfter });
    // Quinn logs, so a push runs with whatever memory now holds.
    const qNewId = String(await P.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Quinn-after-the-late-read' })));
    const qNew = await until(async () => (await adminGet('households/' + hidQ + '/events/' + qNewId)), 10000);
    ok('(Quinn\'s new entry reaches her family)', !!qNew && qNew.notes === 'Quinn-after-the-late-read', qNew);
    await sleep(1500); // anything that push would carry has landed
    const inQ = await marksInOwned(quinnUid, mkO);
    ok('H3 no family Quinn owns holds any of Olive\'s entries or her baby', inQ.events.length + inQ.babies.length === 0, inQ);
    ok('(Quinn\'s own history read lands now)', await heldRead(P, nQ, 'land'), await heldReads(P));
    const qDone = await until(async () => { const m = await marksOnScreen(P, mkQ); return m.events.length === 2 ? m : null; }, 8000);
    const pendingDone = await P.evaluate(() => window.cubbyHistoryPending);
    ok('H3 and it still does its work: Quinn\'s two older entries come into memory and her family is told its history is in',
      !!qDone && pendingDone === false, { qDone: qDone || await marksOnScreen(P, mkQ), pendingDone });
    const end = await marksOnScreen(P, mkO);
    ok('H3 and still none of Olive\'s is in memory under Quinn', countOf(end) === 0, end);
    await P.evaluate(() => (window.__heldReads || []).forEach((r, i) => { if (r.state === 'held') window.__releaseRead(i, 'land'); }));
    await sleep(300);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (consoleErrs.length) console.log('\n  (console errors seen, for reading: ' + JSON.stringify([...new Set(consoleErrs)].slice(0, 8)) + ')');
  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  ok('nothing off localhost was ever answered', offHostAnswered.length === 0, [...new Set(offHostAnswered)]);

  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('NEXT-ACCOUNT-CACHE: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
