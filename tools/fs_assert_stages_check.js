/* The Firestore-assertion step lines in test/blob-sync.test.js stay able to go red.
 *
 * blob-sync asserts that no Firestore internal assertion appears during the SDK sign-out, the auth-null widget wipe
 * and every time a phone leaves and reopens Cubby (29 Nov 2026: four "INTERNAL ASSERTION FAILED" lines in one run
 * that no step could place). Those lines only ever report an absence, so this checker stages one per step
 * (BLOB_SYNC_STAGE_FS_ASSERT) and requires the run to fail ON THAT STEP'S OWN LINE. A stage whose line stays green
 * means the check has gone deaf, and this exits 1.
 *
 * Four emulator runs, about ten minutes, so it is nightly only (tools/nightly.sh; ALLOW in tools/test_wiring_check.js).
 *
 *   node tools/fs_assert_stages_check.js                   every stage
 *   node tools/fs_assert_stages_check.js --stages=console  some of them
 */
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
/* stage -> the blob-sync line that must FAIL when it is staged. */
const STAGES = {
  signout: /FAIL the SDK sign-out \(B3\), on either phone: no Firestore assertion/,
  console: /FAIL the SDK sign-out \(B3\), on either phone: no Firestore assertion/,
  wipe: /FAIL the auth-null wipe and the render after it, on either phone: no Firestore assertion/,
  reload: /FAIL [a-z]+ leaving and reopening Cubby, on either phone: no Firestore assertion/,
};

const arg = process.argv.find((a) => a.startsWith('--stages='));
const want = arg ? arg.slice('--stages='.length).split(',').map((s) => s.trim()).filter(Boolean) : Object.keys(STAGES);
const unknown = want.filter((s) => !STAGES[s]);
if (unknown.length || !want.length) { console.log('FS-ASSERT-STAGES: FAIL (unknown stage: ' + unknown.join(', ') + ')'); process.exit(2); }

let missed = 0;
for (const stage of want) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'gates.js'), '--emulator', '--only=blob-sync'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000,
    env: Object.assign({}, process.env, { BLOB_SYNC_STAGE_FS_ASSERT: stage }),
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const ran = /blob-sync\s+(ok|FAIL)/.test(out);
  const caught = r.status !== 0 && STAGES[stage].test(out);
  if (caught) console.log('  ok   ' + stage + ': staged assertion caught on its own line');
  else {
    missed++;
    console.log('  FAIL ' + stage + ': NOT CAUGHT (' + (ran ? 'gates exit ' + r.status + ', its step line did not fail' : 'blob-sync did not run: exit ' + r.status + (r.error ? ' ' + r.error.message : '')) + ')');
    console.log(out.split('\n').filter((l) => /FAIL|staged|GATES|threw/.test(l)).slice(0, 12).map((l) => '       ' + l).join('\n'));
  }
}
console.log('\n' + (want.length - missed) + ' of ' + want.length + ' stages caught');
console.log('FS-ASSERT-STAGES: ' + (missed ? 'FAIL' : 'PASS'));
process.exit(missed ? 1 : 0);
