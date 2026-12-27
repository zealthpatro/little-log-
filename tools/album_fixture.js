/* One made-up family for the Album: test/album-s2.test.js checks it and tools/album_shots.js photographs it. */
'use strict';
const at = (m, d) => new Date(2026, m - 1, d, 9, 0).getTime();
const NOW = new Date(2026, 10, 29, 10, 30).getTime();

const SEED = {
  babies: [{ id: 'b1', name: 'Bo', birth: at(4, 20), sex: 'M', routines: [], allergies: [], country: 'gb' }],
  activeBabyId: 'b1', pregnancy: null, timers: {}, meds: [], vaccines: {}, illnesses: [], notes: [],
  milestones: [{ id: 'ms1', babyId: 'b1', key: 'custom_wave', title: 'First wave', cat: 'Custom', achievedAt: at(9, 2), note: '', photoId: null }],
  events: [
    { id: 'e_feed', babyId: 'b1', type: 'feed', method: 'solid', food: 'Sweet potato', time: at(11, 25), photoId: 'ph_feed' },
    { id: 'e_act', babyId: 'b1', type: 'activity', activity: 'tummy', time: at(11, 22), photoId: 'ph_act' },
    { id: 'e_health', babyId: 'b1', type: 'symptom', symptom: 'Rash', severity: 1, time: at(11, 24), photoId: 'ph_health' }
  ],
  photos: [
    { id: 'p_studio', babyId: 'b1', photoId: 'ph_studio', caption: 'Morning', createdAt: at(11, 27) },
    { id: 'p_dupe', babyId: 'b1', photoId: 'ph_sit', caption: '', createdAt: at(10, 29) },
    { id: 'p_oct', babyId: 'b1', photoId: 'ph_oct', caption: '', createdAt: at(10, 24) },
    { id: 'p_gone', babyId: 'b1', photoId: 'ph_gone', caption: '', createdAt: at(10, 23), deleted: true },
    { id: 'p_s0', babyId: 'b1', photoId: 'ph_s0', slot: 0, caption: '', createdAt: at(4, 22) },
    { id: 'p_s2', babyId: 'b1', photoId: 'ph_s2', slot: 2, caption: '', createdAt: at(6, 25) },
    { id: 'p_s6', babyId: 'b1', photoId: 'ph_s6', slot: 6, caption: '', createdAt: at(10, 21) }
  ],
  journey: { saved: { b1: {
    c_sit: { photoId: 'ph_sit', note: '', date: '2026-10-29', custom: true, title: 'Sitting up', section: 'Firsts', at: at(10, 29) },
    c_hug: { photoId: null, note: 'Together on the sofa', date: '2026-09-12', custom: true, title: 'First cuddle with Gran', section: 'Together', at: at(9, 12) }
  } } },
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'gb' }
};
const SEEN = { home: 1, log: 1, album: 1, health: 1, welcome: 1, tip_heat: 1, tip_growth: 1, tip_bday: 1, tip_install: 1,
  tip_ticker: 1, tip_getstarted: 1, tip_leftnote: 1, tip_logguide: 1 };
const PHOTO_IDS = ['ph_feed', 'ph_act', 'ph_health', 'ph_studio', 'ph_sit', 'ph_oct', 'ph_gone', 'ph_s0', 'ph_s2', 'ph_s6'];

/* Every new Date() and Date.now() in the page reads the pinned moment, running on from there. */
const CLOCK = (fixed) => {
  const Real = Date, off = fixed - Real.now();
  class Pinned extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); }
    static now() { return Real.now() + off; }
  }
  window.Date = Pinned;
  const fill = CanvasRenderingContext2D.prototype.fillText;
  window.__drawn = [];
  CanvasRenderingContext2D.prototype.fillText = function (s, ...rest) { window.__drawn.push(String(s)); return fill.call(this, s, ...rest); };
};

module.exports = { at, NOW, SEED, SEEN, PHOTO_IDS, CLOCK };
