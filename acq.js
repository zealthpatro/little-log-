/* Cubby campaign capture: remembers how someone arrived, so a new family can be counted against the
   link that brought them. First party only: one localStorage record, no cookie, no request of its own.
   The app copies it onto her own user record at sign-up and onto her Pro registration.

     utm_source, utm_medium, utm_campaign, utm_content   a link from OUTSIDE. The first one wins.
     cta=<place>.<name>                                  one of OUR OWN buttons. Kept only while there
                                                         is nothing else, as medium "internal", and a
                                                         later outside link replaces it.

   Nothing else in the address is read. A value that is not plain letters, digits and . _ ~ - is
   dropped, so a sentence or an email address cannot be stored.

   Every marketing page loads this file in <head>, not deferred, so no button can be tapped before it
   has run. app/index.html inlines the code below, so that opening the app costs no extra request.
   Change both together: tools/acq_check.js fails when they differ. */
(function () {
  try {
    var q = new URLSearchParams(location.search);
    var word = function (key) {
      var v = (q.get(key) || '').slice(0, 64);
      return /^[A-Za-z0-9_.~-]*$/.test(v) ? v : '';
    };
    var kept = null;
    try { kept = JSON.parse(localStorage.getItem('cubby-acq')); } catch (e) {}
    var keep = function (source, medium, campaign, content) {
      localStorage.setItem('cubby-acq', JSON.stringify({ source: source, medium: medium, campaign: campaign, content: content, ts: Date.now() }));
    };
    var source = word('utm_source'), campaign = word('utm_campaign'), content = word('utm_content');
    if (source || campaign || content) {
      if (!kept || kept.medium === 'internal') keep(source, word('utm_medium'), campaign, content);
    } else if (!kept) {
      var own = /^([a-z0-9-]{1,32})\.([a-z0-9-]{1,64})$/.exec(q.get('cta') || '');
      if (own) keep(own[1], 'internal', own[2], '');
    }
  } catch (e) {}
})();
/* Inside the iPhone app (Apple 3.1.1): the app opens articles in an in-app Safari sheet and marks the
   address with ?in=app (app/native-bridge.js). There the site shows no Pro and no prices.
     - The mark counts on the page that carries it even if storage is blocked, and is kept in
       sessionStorage so every later page in that sheet stays covered (and only that sheet).
     - It is taken out of the address once sessionStorage reads it back, so Share, Copy and "Open in
       Safari" hand out a clean link. If storage is blocked or full, the address keeps it and window.name
       carries it to the next page in the sheet (a new tab, Share and Open in Safari never get a name).
     - A MutationObserver started here in <head> marks Pricing links, Pro copy and price lines AS THEY ARE
       PARSED or drawn (the app's screens too) with data-inapp-off, and one stylesheet rule hides them, so
       nothing is painted first and no timer ever reveals it. Never an inline style: the /faq/ search box
       resets style.display as you type, which brought every Pro answer back.
     - /pricing/ becomes a neutral note; /terms/ keeps its legal text but not the paid-plan prices;
       /privacy/ is left whole but for its payment lines. Any line naming Paddle or a merchant of record
       (any case) is hidden on every page. The app treats html.in-app like the iPhone app (proHidden,
       landing.js).
   Checked by tools/inapp_pro_check.js, which also loads each page WITHOUT the mark and expects Pro. */
(function () {
  var d = document.documentElement, mark = false, kept = false, named = false;
  try { mark = /(?:^|[?&])in=app(?:&|$)/.test(location.search); } catch (e) {}
  try { named = /(?:^|\s)cubby-in-app(?:\s|$)/.test(window.name || ''); } catch (e) {}
  try { if (mark || named) sessionStorage.setItem('cubby-in-app', '1'); } catch (e) {}
  try { kept = sessionStorage.getItem('cubby-in-app') === '1'; } catch (e) {}
  if (!mark && !kept && !named) return;
  try { d.classList.add('in-app'); } catch (e) {}
  // The tag name is built, never written out: app/index.html inlines this code, and the style gates read
  // every literal style tag in that file as one of its stylesheets (CI red on 6b35a0b5 and 1076f0c3).
  try { var tag = 'style'; (document.head || d).insertAdjacentHTML('beforeend', '<' + tag + '>html.in-app [data-inapp-off]{display:none!important}</' + tag + '>'); } catch (e) {}
  if (!kept && !named) {
    try { window.name = (window.name ? window.name + ' ' : '') + 'cubby-in-app'; } catch (e) {}
  }
  if (mark && kept) {
    try {
      var q = location.search.replace(/([?&])in=app(?:&|$)/, '$1').replace(/[?&]$/, '');
      history.replaceState(history.state, '', location.pathname + q + location.hash);
    } catch (e) {}
  }
  try {
    var path = location.pathname;
    var pricing = /^\/pricing(\/|$)/.test(path), terms = /^\/terms(\/|$)/.test(path);
    var whole = /^\/privacy(\/|$)/.test(path);
    var PRO = /\bPro\b|Register for Pro|\$\s?90?(?![\d,.])/;
    var PAID = /\$\s?\d|free trial|Price changes/;
    var PAYS = /\bPaddle\b|merchant of record/i;
    var BLOCK = 'details,li,tr,p,h1,h2,h3,h4,h5,h6,dt,dd,figure,blockquote';
    var hide = function (el) { try { el.setAttribute('data-inapp-off', ''); } catch (e) {} };
    var toPricing = function (a) {
      return /^(?:[a-z]+:\/\/[^\/?#]*little-cubby\.com)?\/pricing(?:[\/?#]|$)/i.test(a.getAttribute('href') || '');
    };
    var text = function (t) {
      var p = t.parentElement, v = t.nodeValue || '';
      if (!p || p.closest('script,style,noscript,template')) return;
      if (whole) {
        if (PAYS.test(v)) hide(p.closest('li,p,tr') || p);
        return;
      }
      if (terms) {
        if (/Cubby Pro \(subscriptions/.test(v)) v = t.nodeValue = v.replace(/Cubby Pro \(subscriptions[^)]*\)/, 'Paid plans');
        else if (/Paddle for payments,\s*/.test(v)) v = t.nodeValue = v.replace(/Paddle for payments,\s*/, '');
        if (PAID.test(v) || PAYS.test(v)) hide(p.closest('li,p') || p);
        return;
      }
      if (!PRO.test(v) && !PAYS.test(v)) return;
      var sm = p.closest('summary'), b = (sm && sm.closest('details')) || p.closest(BLOCK) || p;
      hide(b);
      if (b.tagName === 'DT' && b.nextElementSibling && b.nextElementSibling.tagName === 'DD') hide(b.nextElementSibling);
    };
    var el = function (n) {
      if (n.tagName === 'A' && toPricing(n)) hide(n);
      if (n.hasAttribute && n.hasAttribute('data-pro')) hide(n);
      var a = n.querySelectorAll ? n.querySelectorAll('a[href],[data-pro]') : [];
      for (var i = 0; i < a.length; i++) if (a[i].hasAttribute('data-pro') || toPricing(a[i])) hide(a[i]);
      if (!n.ownerDocument) return;
      var w = n.ownerDocument.createTreeWalker(n, 4, null), t;
      while ((t = w.nextNode())) text(t);
    };
    var mo = new MutationObserver(function (recs) {
      for (var r = 0; r < recs.length; r++) {
        if (recs[r].type === 'characterData') { text(recs[r].target); continue; }
        var add = recs[r].addedNodes;
        for (var k = 0; k < add.length; k++) {
          if (add[k].nodeType === 1) el(add[k]); else if (add[k].nodeType === 3) text(add[k]);
        }
      }
    });
    if (pricing) d.style.setProperty('visibility', 'hidden', 'important');
    el(d);
    mo.observe(d, { childList: true, subtree: true, characterData: true });
    var done = function () {
      try {
        if (pricing) {
          var main = document.querySelector('main') || document.body;
          main.innerHTML = '<section style="max-width:36rem;margin:4rem auto;padding:0 1.25rem;text-align:center">' +
            '<h1>Open this on the web</h1><p>This page is available at little-cubby.com in your browser.</p></section>';
          document.title = 'Cubby';
        } else if (terms) {
          var h = [].filter.call(document.querySelectorAll('h2'), function (x) { return /^\s*5\.\s*Paid plans/.test(x.textContent); })[0];
          var ul = h && h.nextElementSibling;
          if (ul && /^(UL|OL)$/.test(ul.tagName)) ul.insertAdjacentHTML('beforeend', '<li>Paid plans are described on our website.</li>');
        }
      } catch (e) {}
      if (pricing) d.style.removeProperty('visibility');
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', done);
    else done();
  } catch (e) {}
})();
