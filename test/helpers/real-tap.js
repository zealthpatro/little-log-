/* A tap the way a finger makes one (T124, 24 Dec 2026).
 *
 * el.click() fires the handler whatever CSS says, so a button under pointer-events:none passed every
 * test while a real touch fell through to the page. These helpers find the element's own place on
 * screen and send a real touch there with page.touchscreen (the page needs a viewport with hasTouch).
 * Whatever is really on top at that point gets the tap, exactly as on a phone.
 *
 *   const { tapEl, tapAt, hitAt } = require('./helpers/real-tap.js');
 *   await tapEl(page, '#toast .toast-act')   -> { x, y, own } or null when there is no such element
 */
'use strict';

/* The element's centre, and whether a touch there would really reach it. */
function placeOf(page, selector) {
  return page.evaluate((sel) => {
    const e = document.querySelector(sel);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    return { x, y, own: !!top && (top === e || e.contains(top)) };
  }, selector);
}

function tapAt(page, x, y) { return page.touchscreen.tap(x, y); }

/* Taps the element where it is drawn. Returns its place and whether it was on top there. */
async function tapEl(page, selector) {
  const p = await placeOf(page, selector);
  if (!p) return null;
  await tapAt(page, p.x, p.y);
  return p;
}

/* What a touch at (x, y) would land on, and whether that is inside the given selector. */
function hitAt(page, x, y, inside) {
  return page.evaluate((x, y, inside) => {
    const t = document.elementFromPoint(x, y);
    const box = inside ? document.querySelector(inside) : null;
    return { id: t ? t.id : null, cls: t ? String(t.className || '') : null, inside: !!(box && t && (t === box || box.contains(t))) };
  }, x, y, inside || null);
}

module.exports = { placeOf, tapAt, tapEl, hitAt };
