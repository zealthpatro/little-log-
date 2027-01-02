#!/usr/bin/env node
/* Which simulator tools/ios_launch_smoke.sh launches the app on: the NEWEST installed iOS runtime, always.
 *
 * TestFlight 2026.46.1 crashed at launch on every iPhone because iOS 27 enforced a rule iOS 26 did not, and
 * nothing had opened the build on iOS 27. The smoke used to take "the first iPhone on the newest runtime that
 * HAS one", so a Mac with iOS 27 installed but no iPhone created on it would quietly launch on iOS 26 and pass.
 * Now the newest available iOS runtime is the one graded; if it has no iPhone yet, the smoke creates one.
 *
 *   xcrun simctl list -j | node tools/ios_sim_pick.js [--udid=<udid>]
 *     prints  use <udid> <runtime name>                  an iPhone on the newest runtime (or the one asked for)
 *     or      create <device type id> <runtime id> <runtime name>   no iPhone on the newest runtime yet
 *     exit 1  no available iOS runtime at all
 *   --udid=<udid> (CUBBY_SIM_UDID) is honoured, with a warning on stderr when it is not on the newest runtime.
 *   node tools/ios_sim_pick.js --self-test
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ver = (r) => String(r.version || (/iOS-(\d+(?:-\d+)*)/.exec(r.identifier || '') || [, '0'])[1].replace(/-/g, '.')).split('.').map(Number);
const newer = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
const isIos = (r) => r.platform === 'iOS' || /\.SimRuntime\.iOS-/.test(r.identifier || '');
/* A stock-named iPhone. A device someone renamed ("Cubby widgets mockup") is somebody's desk: the smoke
   uninstalls and reinstalls the app, so it never takes one of those. */
const stockIphone = (d) => d.isAvailable !== false && /^iPhone\b/.test(d.name || '')
  && (!d.deviceTypeIdentifier || /\.SimDeviceType\.iPhone-/.test(d.deviceTypeIdentifier));

function pick(list, udid) {
  const runtimes = (list.runtimes || []).filter((r) => isIos(r) && r.isAvailable !== false).sort((a, b) => newer(b, a));
  if (!runtimes.length) return { error: 'No available iOS simulator runtime (Xcode > Settings > Components).' };
  const newest = runtimes[0];
  const devs = list.devices || {};
  if (udid) {
    const key = Object.keys(devs).find((k) => (devs[k] || []).some((d) => d.udid === udid));
    if (!key) return { error: 'No simulator ' + udid + '.' };
    const rt = runtimes.find((r) => r.identifier === key);
    const warn = key === newest.identifier ? '' : 'CUBBY_SIM_UDID is on ' + (rt ? rt.name : key) + ', not the newest installed (' + newest.name + '): this run does not prove the newest iOS.';
    return { action: 'use', udid, runtime: rt ? rt.name : key, warn };
  }
  const phone = (devs[newest.identifier] || []).find(stockIphone);
  if (phone) return { action: 'use', udid: phone.udid, runtime: newest.name };
  const types = (newest.supportedDeviceTypes || []).filter((t) => t.productFamily === 'iPhone' || /\.SimDeviceType\.iPhone-/.test(t.identifier || ''));
  const fallback = (list.devicetypes || []).filter((t) => /\.SimDeviceType\.iPhone-/.test(t.identifier || ''));
  const type = types[0] || fallback[fallback.length - 1];
  if (!type) return { error: newest.name + ' has no iPhone device type to create.' };
  return { action: 'create', type: type.identifier, runtimeId: newest.identifier, runtime: newest.name };
}

function format(r) {
  if (r.action === 'use') return 'use ' + r.udid + ' ' + r.runtime;
  return 'create ' + r.type + ' ' + r.runtimeId + ' ' + r.runtime;
}

function selfTest() {
  let fails = 0;
  const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x).slice(0, 240) : '')); if (!c) fails++; };
  const rt = (v, extra = {}) => ({ platform: 'iOS', version: v, name: 'iOS ' + v, identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-' + v.replace(/\./g, '-'), isAvailable: true,
    supportedDeviceTypes: [{ productFamily: 'iPhone', name: 'iPhone X' + v, identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-X' + v.replace(/\./g, '-') }], ...extra });
  const dev = (name, udid, extra = {}) => ({ name, udid, isAvailable: true, deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.' + name.replace(/ /g, '-'), ...extra });
  const id = (v) => 'com.apple.CoreSimulator.SimRuntime.iOS-' + v.replace(/\./g, '-');
  console.log('\nios-sim-pick self-test: the smoke must grade the NEWEST iOS, and never quietly an older one\n');

  let r = pick({ runtimes: [rt('26.5'), rt('27.0')], devices: { [id('26.5')]: [dev('iPhone 17', 'A')], [id('27.0')]: [dev('iPhone 18 Pro', 'B')] } });
  ok(r.action === 'use' && r.udid === 'B' && r.runtime === 'iOS 27.0', 'the iPhone on iOS 27.0 is chosen over the one on 26.5', r);
  r = pick({ runtimes: [rt('27.0'), rt('26.5')], devices: { [id('26.5')]: [dev('iPhone 17', 'A')], [id('27.0')]: [] } });
  ok(r.action === 'create' && r.runtimeId === id('27.0'), 'newest runtime with no iPhone: create one on it, never fall back to 26.5', r);
  r = pick({ runtimes: [rt('26.9'), rt('26.10')], devices: { [id('26.9')]: [dev('iPhone 17', 'A')], [id('26.10')]: [dev('iPhone 17', 'C')] } });
  ok(r.udid === 'C', '26.10 is newer than 26.9 (numbers, not strings)', r);
  r = pick({ runtimes: [rt('27.0'), rt('28.0', { isAvailable: false })], devices: { [id('27.0')]: [dev('iPhone 18', 'B')], [id('28.0')]: [dev('iPhone 19', 'D')] } });
  ok(r.udid === 'B', 'an unavailable runtime (not downloaded) is skipped', r);
  r = pick({ runtimes: [rt('27.0'), { platform: 'watchOS', version: '30.0', name: 'watchOS 30.0', identifier: 'com.apple.CoreSimulator.SimRuntime.watchOS-30-0', isAvailable: true }], devices: { [id('27.0')]: [dev('iPhone 18', 'B')] } });
  ok(r.udid === 'B', 'a newer watchOS runtime is not iOS', r);
  r = pick({ runtimes: [rt('27.0')], devices: { [id('27.0')]: [dev('iPad Pro 13-inch', 'P'), dev('Cubby widgets mockup', 'M', { deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro' })] } });
  ok(r.action === 'create', 'neither an iPad nor somebody\'s renamed iPhone is taken: one is created', r);
  r = pick({ runtimes: [rt('26.5'), rt('27.0')], devices: { [id('26.5')]: [dev('iPhone 17', 'A')], [id('27.0')]: [dev('iPhone 18', 'B')] } }, 'A');
  ok(r.udid === 'A' && /not the newest installed \(iOS 27\.0\)/.test(r.warn), 'CUBBY_SIM_UDID on an older iOS is honoured, with a warning', r);
  r = pick({ runtimes: [rt('26.5')], devices: { [id('26.5')]: [dev('iPhone 17', 'A')] } }, 'A');
  ok(r.udid === 'A' && !r.warn, '...and with no warning when it is on the newest', r);
  r = pick({ runtimes: [], devices: {} });
  ok(!!r.error, 'no iOS runtime at all is an error, not a pick', r);
  ok(format({ action: 'create', type: 'T', runtimeId: 'R', runtime: 'iOS 27.0' }) === 'create T R iOS 27.0', 'the line the shell reads');

  const sh = fs.readFileSync(path.join(__dirname, 'ios_launch_smoke.sh'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, 'ios_launch_smoke_loop.sh'), 'utf8'); /* the pass is in the sourced loop file */
  ok(/node "\$ROOT\/tools\/ios_sim_pick\.js"/.test(sh), 'tools/ios_launch_smoke.sh asks this picker');
  ok(!/def ver\(k\)/.test(sh), 'and no longer carries its own picker');
  ok(/simctl create/.test(sh), 'it creates the iPhone when the newest runtime has none');
  ok(/launch_smoke_record\.js" record/.test(sh), 'a pass is recorded against the tree it built (the pre-push launch gate reads it)');
  /* The record asks the simulator that the app is RUNNING, so it must come before the smoke stops it. */
  const PASS_AT = 'if [ -z "$DEAD" ] && [ -z "$CRASH" ]';
  const pass = sh.slice(sh.indexOf(PASS_AT), sh.indexOf('exit 0', sh.indexOf(PASS_AT)));
  ok(pass.indexOf('launch_smoke_record.js" record --udid="$UDID"') > -1 && pass.indexOf('launch_smoke_record.js" record') < pass.indexOf('simctl terminate'),
    'the pass is recorded while the launch is still up, on the simulator it ran on (record before terminate)', pass);
  console.log(fails ? 'IOS-SIM-PICK: FAIL (' + fails + ')' : 'IOS-SIM-PICK: PASS');
  return fails;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--self-test')) process.exit(selfTest() ? 1 : 0);
  const udid = (a.find((x) => x.startsWith('--udid=')) || '').slice(7) || process.env.CUBBY_SIM_UDID || '';
  let list;
  try { list = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (e) { console.error('✖ could not read `xcrun simctl list -j` on stdin: ' + e.message); process.exit(1); }
  const r = pick(list, udid);
  if (r.error) { console.error('✖ ' + r.error); process.exit(1); }
  if (r.warn) console.error('⚠ ' + r.warn);
  console.log(format(r));
}
module.exports = { pick, format };
