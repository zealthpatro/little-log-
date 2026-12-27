/* The three functions as app/store-firebase.js had them in v553 (068be171), word for word. test/kept-list.test.js runs them on
   what today's app saved: a phone that has not been opened for a while still runs them, and so would a release taken back.
   A record of what was, so never edited. Read as text; nothing here is loaded by the app. */
  function savePregArchiveCache(uidNow) {
    if (!uidNow) return;
    try {
      var arr = state.pregnancyArchive || [];
      var sig = stableStringify(arr);
      if (sig !== pregArchCacheSig) { pregArchCacheSig = sig; pregArchiveStamp = Date.now(); }
      localStorage.setItem(pregArchCacheKey(uidNow), JSON.stringify({ at: pregArchiveStamp, arr: arr }));
    } catch (e) {}
  }
  function applyPregArchive(uidNow, d) {
    var cloudArr = (d && Array.isArray(d.pregnancyArchive)) ? d.pregnancyArchive : null;
    var cloudAt = (d && typeof d.pregnancyArchiveAt === 'number') ? d.pregnancyArchiveAt : 0;
    var cache = null;
    try {
      var raw = localStorage.getItem(pregArchCacheKey(uidNow));
      if (raw) { cache = JSON.parse(raw); if (Array.isArray(cache)) cache = { at: 0, arr: cache }; }
    } catch (e) { cache = null; }
    if (cache && Array.isArray(cache.arr) && (cache.at || 0) > cloudAt) {
      // The cache is fresher: a crash (or a failed push) beat the cloud. Restore, and push up.
      state.pregnancyArchive = cache.arr;
      pregArchiveStamp = cache.at || 0;
      knownPregArchive = null;
    } else {
      state.pregnancyArchive = cloudArr || [];
      pregArchiveStamp = cloudAt;
      knownPregArchive = stableStringify(state.pregnancyArchive);
    }
    pregArchCacheSig = stableStringify(state.pregnancyArchive);
    pregArchiveLoaded = true;
    savePregArchiveCache(uidNow);
  }
  async function syncPregArchive(uidNow) {
    if (!uidNow || !pregArchiveLoaded) return; // never push (especially not []) before the boot read landed
    var arr = state.pregnancyArchive || [];
    var sig = stableStringify(arr);
    if (sig !== pregArchCacheSig) { pregArchCacheSig = sig; pregArchiveStamp = Date.now(); } // changed outside persist()
    if (knownPregArchive === sig) return;
    knownPregArchive = sig;
    try {
      await db.collection('users').doc(uidNow).set({ pregnancyArchive: arr, pregnancyArchiveAt: pregArchiveStamp || Date.now() }, { merge: true });
    } catch (e) {
      if (knownPregArchive === sig) knownPregArchive = null;
      console.warn('pregnancy archive push', e);
    }
  }
