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
   address with ?in=app (app/native-bridge.js). There the site shows no Pro and no prices: Pricing links,
   Pro copy and price lines are hidden, and /pricing/ itself becomes a neutral note. The mark is kept in
   sessionStorage, so every page opened inside that sheet stays covered, and nowhere else. Checked by
   tools/inapp_pro_check.js, which also loads the same page WITHOUT the mark and expects Pro to show. */
(function () {
  try {
    var ss = window.sessionStorage, d = document.documentElement;
    if (/(?:^|[?&])in=app(?:&|$)/.test(location.search)) ss.setItem('cubby-in-app', '1');
    if (ss.getItem('cubby-in-app') !== '1') return;
    d.classList.add('in-app');
    (document.head || d).insertAdjacentHTML('beforeend', '<style>html.in-app a[href^="/pricing"],html.in-app a[href*="little-cubby.com/pricing"],' +
      'html.in-app [data-pro]{display:none!important}html.in-app:not(.in-app-ready) body{visibility:hidden}</style>');
    var ready = function () { d.classList.add('in-app-ready'); };
    setTimeout(ready, 1500);
    var PRO = /\bPro\b|Register for Pro|\$\s?90?(?![\d,.])/;
    var BLOCK = 'details,li,tr,p,h1,h2,h3,h4,h5,h6,dt,dd,figure,blockquote';
    var tidy = function () {
      try {
        var path = location.pathname;
        if (/^\/pricing(\/|$)/.test(path)) {
          var main = document.querySelector('main') || document.body;
          main.innerHTML = '<section style="max-width:36rem;margin:4rem auto;padding:0 1.25rem;text-align:center">' +
            '<h1>Open this on the web</h1><p>This page is available at little-cubby.com in your browser.</p></section>';
          document.title = 'Cubby';
        } else if (!/^\/(privacy|terms)(\/|$)/.test(path)) {
          var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null), n, hit = [];
          while ((n = w.nextNode())) {
            if (!PRO.test(n.nodeValue)) continue;
            var p = n.parentElement;
            if (!p || p.closest('script,style,noscript')) continue;
            var sm = p.closest('summary'), b = (sm && sm.closest('details')) || p.closest(BLOCK) || p;
            hit.push(b);
            if (b.tagName === 'DT' && b.nextElementSibling && b.nextElementSibling.tagName === 'DD') hit.push(b.nextElementSibling);
          }
          for (var i = 0; i < hit.length; i++) hit[i].style.setProperty('display', 'none', 'important');
        }
      } catch (e) {}
      ready();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tidy);
    else tidy();
  } catch (e) {}
})();
