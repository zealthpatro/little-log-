#!/usr/bin/env node
/* woff2 -> ttf, with no dependency but node's own zlib (brotli). The widget extension cannot load a web font: UIAppFonts
 * takes .ttf or .otf only, and Cubby's fonts ship as the app's self-hosted woff2 (app/fonts). This reverses the WOFF2
 * glyf, loca and hmtx transforms (W3C WOFF2, section 5) and writes a plain sfnt, so the widget draws in the SAME font
 * files the app does, nothing downloaded and nothing redrawn.
 *
 *   node tools/woff2_to_ttf.js <in.woff2> <out.ttf>
 *   node tools/woff2_to_ttf.js --self-test       the transform's own checks (a round trip on every app/fonts latin file)
 *
 * Output: every glyph is written long-form (no flag or coordinate packing), loca is the long format, checksums are real.
 * Variable-font tables (fvar, gvar, avar, HVAR, STAT...) are copied untouched, so a variable woff2 stays variable. */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG',
  'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar',
  'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];

class Reader {
  constructor(buf, pos = 0) { this.b = buf; this.p = pos; }
  u8() { return this.b[this.p++]; }
  u16() { const v = this.b.readUInt16BE(this.p); this.p += 2; return v; }
  i16() { const v = this.b.readInt16BE(this.p); this.p += 2; return v; }
  u32() { const v = this.b.readUInt32BE(this.p); this.p += 4; return v; }
  tag() { const s = this.b.toString('latin1', this.p, this.p + 4); this.p += 4; return s; }
  bytes(n) { const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
  base128() {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const c = this.u8();
      if (i === 0 && c === 0x80) throw new Error('UIntBase128 has a leading zero');
      if (v > 0x01ffffff) throw new Error('UIntBase128 overflows');
      v = v * 128 + (c & 0x7f);
      if (!(c & 0x80)) return v;
    }
    throw new Error('UIntBase128 is longer than 5 bytes');
  }
  u255() {
    const c = this.u8();
    if (c === 253) return this.u16();
    if (c === 255) return this.u8() + 253;
    if (c === 254) return this.u8() + 506;
    return c;
  }
}

function checksum(buf) {
  let sum = 0;
  const n = buf.length & ~3;
  for (let i = 0; i < n; i += 4) sum = (sum + buf.readUInt32BE(i)) >>> 0;
  if (buf.length & 3) { const t = Buffer.alloc(4); buf.copy(t, 0, n); sum = (sum + t.readUInt32BE(0)) >>> 0; }
  return sum;
}

function withSign(flag, base) { return (flag & 1) ? base : -base; }

function triplet(flag, r) {
  const f = flag & 0x7f;
  let dx, dy;
  if (f < 10) { dx = 0; dy = withSign(f, ((f & 14) << 7) + r.u8()); }
  else if (f < 20) { dx = withSign(f, (((f - 10) & 14) << 7) + r.u8()); dy = 0; }
  else if (f < 84) { const b = f - 20, b0 = r.u8(); dx = withSign(f, 1 + (b & 0x30) + (b0 >> 4)); dy = withSign(f >> 1, 1 + ((b & 0x0c) << 2) + (b0 & 0x0f)); }
  else if (f < 120) { const b = f - 84, b0 = r.u8(), b1 = r.u8(); dx = withSign(f, 1 + (Math.floor(b / 12) << 8) + b0); dy = withSign(f >> 1, 1 + ((Math.floor((b % 12) / 4)) << 8) + b1); }
  else if (f < 124) { const b0 = r.u8(), b1 = r.u8(), b2 = r.u8(); dx = withSign(f, (b0 << 4) + (b1 >> 4)); dy = withSign(f >> 1, ((b1 & 0x0f) << 8) + b2); }
  else { const b0 = r.u8(), b1 = r.u8(), b2 = r.u8(), b3 = r.u8(); dx = withSign(f, (b0 << 8) + b1); dy = withSign(f >> 1, (b2 << 8) + b3); }
  return [dx, dy];
}

/* The transformed glyf table -> { glyf, loca, xMin[] } (glyf padded to 4, loca long format). */
function untransformGlyf(data) {
  const h = new Reader(data);
  h.u16(); const optionFlags = h.u16(); const numGlyphs = h.u16(); h.u16();
  const sizes = [h.u32(), h.u32(), h.u32(), h.u32(), h.u32(), h.u32(), h.u32()];
  let pos = h.p;
  const slice = (n) => { const s = new Reader(data, pos); pos += n; return s; };
  const nContour = slice(sizes[0]), nPoints = slice(sizes[1]), flagsS = slice(sizes[2]), glyphS = slice(sizes[3]);
  const compS = slice(sizes[4]), bboxS = slice(sizes[5]), instrS = slice(sizes[6]);
  const bmLen = ((numGlyphs + 31) >> 5) << 2;
  const bitmap = bboxS.bytes(bmLen);
  const hasBox = (g) => (bitmap[g >> 3] & (0x80 >> (g & 7))) !== 0;
  void optionFlags;
  const glyphs = [], xMin = [];
  for (let g = 0; g < numGlyphs; g++) {
    const nc = nContour.i16();
    if (nc === 0) { glyphs.push(Buffer.alloc(0)); xMin.push(0); continue; }
    if (nc === -1) {
      const start = compS.p;
      let more = true, instr = false;
      while (more) {
        const fl = compS.u16(); compS.u16();
        compS.p += (fl & 1) ? 4 : 2;
        if (fl & 0x08) compS.p += 2; else if (fl & 0x40) compS.p += 4; else if (fl & 0x80) compS.p += 8;
        more = !!(fl & 0x20); if (fl & 0x100) instr = true;
      }
      const comp = compS.b.subarray(start, compS.p);
      let instrBytes = Buffer.alloc(0);
      if (instr) { const n = glyphS.u255(); instrBytes = instrS.bytes(n); }
      if (!hasBox(g)) throw new Error('composite glyph ' + g + ' has no bbox');
      const box = [bboxS.i16(), bboxS.i16(), bboxS.i16(), bboxS.i16()];
      const head = Buffer.alloc(10); head.writeInt16BE(-1, 0); box.forEach((v, i) => head.writeInt16BE(v, 2 + i * 2));
      const parts = [head, comp];
      if (instr) { const il = Buffer.alloc(2); il.writeUInt16BE(instrBytes.length, 0); parts.push(il, instrBytes); }
      glyphs.push(Buffer.concat(parts)); xMin.push(box[0]);
      continue;
    }
    const ends = []; let total = 0;
    for (let c = 0; c < nc; c++) { total += nPoints.u255(); ends.push(total - 1); }
    const pts = [];
    const fl = []; for (let i = 0; i < total; i++) fl.push(flagsS.u8());
    let x = 0, y = 0;
    for (let i = 0; i < total; i++) { const [dx, dy] = triplet(fl[i], glyphS); x += dx; y += dy; pts.push({ x, y, on: !(fl[i] >> 7) }); }
    const il = glyphS.u255(); const instrBytes = instrS.bytes(il);
    let box;
    if (hasBox(g)) box = [bboxS.i16(), bboxS.i16(), bboxS.i16(), bboxS.i16()];
    else box = [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))];
    const out = [];
    const hd = Buffer.alloc(10 + 2 * nc + 2); let o = 0;
    hd.writeInt16BE(nc, o); o += 2; box.forEach((v) => { hd.writeInt16BE(v, o); o += 2; });
    ends.forEach((e) => { hd.writeUInt16BE(e, o); o += 2; });
    hd.writeUInt16BE(instrBytes.length, o);
    out.push(hd, instrBytes);
    out.push(Buffer.from(pts.map((p) => (p.on ? 1 : 0))));   // long-form flags: no short vectors, no repeats, no same bits
    const xs = Buffer.alloc(total * 2), ys = Buffer.alloc(total * 2);
    let px = 0, py = 0;
    pts.forEach((p, i) => { xs.writeInt16BE(p.x - px, i * 2); ys.writeInt16BE(p.y - py, i * 2); px = p.x; py = p.y; });
    out.push(xs, ys);
    glyphs.push(Buffer.concat(out)); xMin.push(box[0]);
  }
  const padded = glyphs.map((g) => (g.length & 3 ? Buffer.concat([g, Buffer.alloc(4 - (g.length & 3))]) : g));
  const loca = Buffer.alloc((numGlyphs + 1) * 4); let off = 0;
  padded.forEach((g, i) => { loca.writeUInt32BE(off, i * 4); off += g.length; });
  loca.writeUInt32BE(off, numGlyphs * 4);
  return { glyf: Buffer.concat(padded), loca, xMin, numGlyphs };
}

function untransformHmtx(data, numGlyphs, numHMetrics, xMin) {
  const r = new Reader(data);
  const flags = r.u8();
  const adv = []; for (let i = 0; i < numHMetrics; i++) adv.push(r.u16());
  const lsb = [];
  if (flags & 1) for (let i = 0; i < numHMetrics; i++) lsb.push(xMin[i]); else for (let i = 0; i < numHMetrics; i++) lsb.push(r.i16());
  const rest = [];
  if (flags & 2) for (let i = numHMetrics; i < numGlyphs; i++) rest.push(xMin[i]); else for (let i = numHMetrics; i < numGlyphs; i++) rest.push(r.i16());
  const out = Buffer.alloc(numHMetrics * 4 + rest.length * 2);
  adv.forEach((a, i) => { out.writeUInt16BE(a, i * 4); out.writeInt16BE(lsb[i], i * 4 + 2); });
  rest.forEach((v, i) => out.writeInt16BE(v, numHMetrics * 4 + i * 2));
  return out;
}

function woff2ToTtf(input) {
  const r = new Reader(input);
  if (r.tag() !== 'wOF2') throw new Error('not a WOFF2 file');
  const flavor = r.u32(); r.u32(); const numTables = r.u16(); r.u16(); r.u32(); const compSize = r.u32();
  r.p = 48;
  const tables = [];
  for (let i = 0; i < numTables; i++) {
    const fb = r.u8(); const idx = fb & 0x3f, ver = fb >> 6;
    const tag = idx === 63 ? r.tag() : KNOWN[idx];
    const origLength = r.base128();
    const isGlyfLoca = tag === 'glyf' || tag === 'loca';
    const transformed = isGlyfLoca ? ver === 0 : ver !== 0;
    const length = transformed ? r.base128() : origLength;
    tables.push({ tag, origLength, transformed, length });
  }
  const raw = zlib.brotliDecompressSync(input.subarray(r.p, r.p + compSize));
  let pos = 0;
  tables.forEach((t) => { t.data = raw.subarray(pos, pos + t.length); pos += t.length; });
  const by = Object.fromEntries(tables.map((t) => [t.tag, t]));
  if (!by.glyf) throw new Error('only TrueType-outline fonts are handled (no glyf table)');
  const rec = untransformGlyf(by.glyf.data);
  by.glyf.out = rec.glyf; by.loca.out = rec.loca;
  const hhea = by.hhea.data;
  const numHMetrics = hhea.readUInt16BE(34);
  by.hmtx.out = by.hmtx.transformed ? untransformHmtx(by.hmtx.data, rec.numGlyphs, numHMetrics, rec.xMin) : by.hmtx.data;
  const head = Buffer.from(by.head.data); head.writeInt16BE(1, 50); head.writeUInt32BE(0, 8);   // long loca; checkSumAdjustment is set below
  by.head.out = head;
  tables.forEach((t) => { if (!t.out) t.out = t.data; });
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const n = tables.length, entry = 12 + 16 * n;
  let sr = 1, es = 0; while (sr * 2 <= n) { sr *= 2; es++; }
  const dir = Buffer.alloc(entry);
  dir.writeUInt32BE(flavor, 0); dir.writeUInt16BE(n, 4); dir.writeUInt16BE(sr * 16, 6); dir.writeUInt16BE(es, 8); dir.writeUInt16BE(n * 16 - sr * 16, 10);
  let off = entry; const bodies = [];
  tables.forEach((t, i) => {
    const padded = t.out.length & 3 ? Buffer.concat([t.out, Buffer.alloc(4 - (t.out.length & 3))]) : t.out;
    dir.write(t.tag, 12 + i * 16, 'latin1');
    dir.writeUInt32BE(checksum(t.out), 16 + i * 16); dir.writeUInt32BE(off, 20 + i * 16); dir.writeUInt32BE(t.out.length, 24 + i * 16);
    off += padded.length; bodies.push(padded);
  });
  const font = Buffer.concat([dir, ...bodies]);
  const adj = (0xB1B0AFBA - checksum(font)) >>> 0;
  const ti = tables.findIndex((t) => t.tag === 'head');
  let headOff = entry; for (let i = 0; i < ti; i++) headOff += bodies[i].length;
  font.writeUInt32BE(adj, headOff + 8);
  return font;
}

/* A tiny reader for the checks below: tables of an sfnt by tag. */
function sfntTables(buf) {
  const n = buf.readUInt16BE(4), t = {};
  for (let i = 0; i < n; i++) { const o = 12 + i * 16; t[buf.toString('latin1', o, o + 4)] = buf.subarray(buf.readUInt32BE(o + 8), buf.readUInt32BE(o + 8) + buf.readUInt32BE(o + 12)); }
  return t;
}
function nameOf(buf, id) {
  const t = sfntTables(buf).name, cnt = t.readUInt16BE(2), so = t.readUInt16BE(4);
  for (let i = 0; i < cnt; i++) {
    const o = 6 + i * 12;
    if (t.readUInt16BE(o + 6) !== id) continue;
    const s = t.subarray(so + t.readUInt16BE(o + 10), so + t.readUInt16BE(o + 10) + t.readUInt16BE(o + 8));
    return t.readUInt16BE(o) === 3 || t.readUInt16BE(o) === 0 ? Buffer.from(s).swap16().toString('utf16le') : s.toString('latin1');
  }
  return null;
}

module.exports = { woff2ToTtf, sfntTables, nameOf, checksum };

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] === '--self-test') {
    const dir = path.join(__dirname, '..', 'app', 'fonts');
    let bad = 0;
    fs.readdirSync(dir).filter((f) => /-latin\.woff2$/.test(f)).forEach((f) => {
      try {
        const ttf = woff2ToTtf(fs.readFileSync(path.join(dir, f)));
        const t = sfntTables(ttf), numGlyphs = t.maxp.readUInt16BE(4);
        let ok = t.loca.length === (numGlyphs + 1) * 4 && t.head.readUInt32BE(12) === 0x5F0F3CF5 && checksum(ttf) === 0xB1B0AFBA;
        for (let g = 0; ok && g < numGlyphs; g++) { const s = t.loca.readUInt32BE(g * 4), e = t.loca.readUInt32BE(g * 4 + 4); if (e < s || e > t.glyf.length) ok = false; }
        console.log((ok ? 'ok   ' : 'FAIL ') + f + ' -> ' + numGlyphs + ' glyphs, ' + (nameOf(ttf, 4) || '?') + (t.fvar ? ' (variable)' : ''));
        if (!ok) bad++;
      } catch (e) { console.log('FAIL ' + f + ': ' + e.message); bad++; }
    });
    process.exit(bad ? 1 : 0);
  }
  if (a.length !== 2) { console.error('usage: node tools/woff2_to_ttf.js <in.woff2> <out.ttf>'); process.exit(2); }
  fs.writeFileSync(a[1], woff2ToTtf(fs.readFileSync(a[0])));
  console.log('wrote ' + a[1]);
}
