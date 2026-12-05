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
