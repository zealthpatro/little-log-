/* The opening screen's quotes (app/index.html, #cubbySplash). Loaded after the first real screen, never on the way
 * to it. It keeps the next few on this phone, so the next open has its line before any file has arrived.
 *
 * Kept on the phone, and about nobody:
 *   cubby-quotes      the ring: [quote, writer] pairs, first the line-up of the next few, then spare short ones
 *                     (marked 2) for a phone held sideways, which has room for short lines only. The splash shows one
 *                     and, after the first paint, moves it to the back marked as shown (1). So if this file never
 *                     runs, they go round: never the same within the last few.
 *   cubby-quote-deck  { u: used in this pass, l: the last 20 shown }, one number for each line, made from its words,
 *                     so both still mean something after the list changes.
 * Here: shown ones are swapped for fresh ones. Every line once before any comes back, the last 20 shown stay out,
 * and a line no longer in the list leaves the ring.
 *
 * Every line is checked word for word against its book before it goes in. Add only what is safe to read on a hard
 * day: the screen shows before Cubby knows what kind of day it is. At most 110 characters, a third of them (and at
 * least 40) 60 or fewer, a writer's name at most 26: test/splash-unit.test.js holds the list to that. */
(function () {
  var QUOTES = [
    ["The little things are infinitely the most important.", "Arthur Conan Doyle"],
    ["The tiny little things that happened every day.", "Jean Webster"],
    ["There is nothing in the world so irresistibly contagious as laughter and good-humour.", "Charles Dickens"],
    ["I would always rather be happy than dignified.", "Charlotte Brontë"],
    ["It is a very little thing, perhaps, but it is the best thing of all.", "Frances Hodgson Burnett"],
    ["Nobody can be cheerful in the dark except owls and dormice.", "E. Nesbit"],
    ["A smile is the same as sunshine.", "Victor Hugo"],
    ["There is nothing like staying at home for real comfort.", "Jane Austen"],
    ["We can’t help laughing nearly all the time when we are together.", "Frances Hodgson Burnett"],
    ["To be with those I like is enough.", "Walt Whitman"],
    ["I do think that families are the most beautiful things in all the world!", "Louisa May Alcott"],
    ["It isn’t the great big pleasures that count the most; it’s making a great deal out of the little ones.", "Jean Webster"],
    ["I’m going to be good and sweet and kind to everybody because I’m so happy.", "Jean Webster"],
    ["The happy people are the ones who are bubbling over with kindliness.", "Jean Webster"],
    ["There is no place like home.", "L. Frank Baum"],
    ["Happiness is the best thing in the world.", "L. Frank Baum"],
    ["The homeliest tasks get beautified if loving hands do them.", "Louisa May Alcott"],
    ["It is so beautiful to be loved.", "Louisa May Alcott"],
    ["Love is a flower that grows in any soil.", "Louisa May Alcott"],
    ["Always to try to be a little kinder than is necessary.", "J. M. Barrie"],
    ["Those who bring sunshine to the lives of others cannot keep it from themselves.", "J. M. Barrie"],
    ["Simple little pleasures, following one another softly, like pearls slipping off a string.", "L. M. Montgomery"],
    ["I’d like to add some beauty to life.", "L. M. Montgomery"],
    ["I’m so happy I want every one else to be happy, too.", "L. M. Montgomery"],
    ["Even when I’m alone I have real good company.", "L. M. Montgomery"],
    ["The more we love the richer life is.", "L. M. Montgomery"],
    ["I always say good night to the things I love, just as I would to people.", "L. M. Montgomery"],
    ["Isn’t it nice to think that tomorrow is a new day?", "L. M. Montgomery"],
    ["Isn’t it splendid to think of all the things there are to find out about?", "L. M. Montgomery"],
    ["Kindred spirits are not so scarce as I used to think.", "L. M. Montgomery"],
    ["The old world is very lovely and very wonderful.", "L. M. Montgomery"],
    ["Folks can’t get along together in this world without a little bit of love.", "L. M. Montgomery"],
    ["There is so much in the world for us all if we only have the eyes to see it.", "L. M. Montgomery"],
    ["To be kind is worth a great deal to other people.", "Frances Hodgson Burnett"],
    ["Nothing in the world is so strong as a kind heart.", "Frances Hodgson Burnett"],
    ["How much nicer a person looked when he smiled.", "Frances Hodgson Burnett"],
    ["Slow but steady wins the race.", "Aesop"],
    ["Little friends may prove great friends.", "Aesop"],
    ["Something attempted, something done, has earned a night’s repose.", "Henry Wadsworth Longfellow"],
    ["The best thing one can do when it is raining, is to let it rain.", "Henry Wadsworth Longfellow"],
    ["My heart is like a singing bird.", "Christina Rossetti"],
    ["There is no charm equal to tenderness of heart.", "Jane Austen"],
    ["It is such a happiness when good people get together.", "Jane Austen"],
    ["There is nothing I would not do for those who are really my friends.", "Jane Austen"],
    ["I exist as I am, that is enough.", "Walt Whitman"],
    ["Begin at the beginning.", "Lewis Carroll"],
    ["Curiouser and curiouser!", "Lewis Carroll"],
    ["It’s always tea-time.", "Lewis Carroll"],
    ["Oh my ears and whiskers, how late it’s getting!", "Lewis Carroll"],
    ["The only way to have a friend is to be one.", "Ralph Waldo Emerson"],
    ["Happy is the house that shelters a friend!", "Ralph Waldo Emerson"],
    ["We have a great deal more kindness than is ever spoken.", "Ralph Waldo Emerson"],
    ["Love, and you shall be loved.", "Ralph Waldo Emerson"],
    ["Every morning was a cheerful invitation.", "Henry David Thoreau"],
    ["They cherish each other’s hopes. They are kind to each other’s dreams.", "Henry David Thoreau"],
    ["Make haste to be kind.", "Henri-Frédéric Amiel"],
    ["A happy man or woman is a better thing to find than a five-pound note.", "Robert Louis Stevenson"],
    ["I will make you brooches and toys for your delight.", "Robert Louis Stevenson"],
    ["In winter I get up at night and dress by yellow candle-light.", "Robert Louis Stevenson"],
    ["The moon has a face like the clock in the hall.", "Robert Louis Stevenson"],
    ["The friendly cow all red and white, I love with all my heart.", "Robert Louis Stevenson"],
    ["The Owl and the Pussy-Cat went to sea in a beautiful pea-green boat.", "Edward Lear"],
    ["They danced by the light of the moon.", "Edward Lear"],
    ["I can no other answer make but thanks, and thanks, and ever thanks.", "William Shakespeare"],
    ["A merry heart goes all the day.", "William Shakespeare"],
    ["O sleep, O gentle sleep!", "William Shakespeare"],
    ["My heart leaps up when I behold a rainbow in the sky.", "William Wordsworth"],
    ["A thing of beauty is a joy for ever.", "John Keats"],
    ["In the sweetness of friendship let there be laughter, and sharing of pleasures.", "Kahlil Gibran"],
    ["There is no perfect joy without love.", "Henry van Dyke"],
    ["We’ll all do our best to make you feel at home.", "Kenneth Grahame"],
    ["Hang spring-cleaning!", "Kenneth Grahame"],
    ["People are almost always better than their neighbors think they are.", "George Eliot"],
    ["I like this place, and willingly could waste my time in it.", "William Shakespeare"],
    ["Have you ever noticed what cheerful things brooks are? They’re always laughing.", "L. M. Montgomery"],
    ["You know you always remember people who are kind to you.", "Frances Hodgson Burnett"],
    ["What a cozy room this is!", "Louisa May Alcott"],
    ["Why, sometimes I’ve believed as many as six impossible things before breakfast.", "Lewis Carroll"],
    ["How kind you all are!", "Louisa May Alcott"],
    ["Red is a wonderfully kind and comfortable color.", "Frances Hodgson Burnett"]
  ];
  window.cubbyQuotes = QUOTES;
  var RING = 'cubby-quotes', DECK = 'cubby-quote-deck', KEEP = 8, SHORT = 60, APART = 20;

  function read(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function id(pair) {
    var s = pair[0] + '|' + pair[1], h = 0;
    for (var c = 0; c < s.length; c++) h = (h * 31 + s.charCodeAt(c)) | 0;
    return h;
  }
  function has(a, x) { return a.indexOf(x) >= 0; }
  function moveToEnd(a, x) { if (has(a, x)) a.splice(a.indexOf(x), 1); a.push(x); }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }

  try {
    var byId = {};
    var all = QUOTES.map(function (q) { var h = id(q); byId[h] = q; return h; });
    var listed = function (h) { return Object.prototype.hasOwnProperty.call(byId, h); };
    var short = function (h) { return byId[h][0].length <= SHORT; };
    var kept = read(DECK) || {};
    var used = Array.isArray(kept.u) ? kept.u.filter(listed) : [], last = Array.isArray(kept.l) ? kept.l.filter(listed) : [];
    var ring = read(RING);
    ring = (Array.isArray(ring) ? ring : []).filter(function (p) { return p && listed(id(p)); });

    // What was shown since the last time, the one on this open last, has had its turn.
    var open = window.__cubbySplash && window.__cubbySplash.quote, now = open && listed(id(open)) ? id(open) : null;
    var seen = ring.filter(function (p) { return p[2] === 1; }).map(id);
    if (now !== null) seen.push(now);
    seen.forEach(function (h) { moveToEnd(used, h); moveToEnd(last, h); });
    last = last.slice(-APART);

    var line = [], spare = [];
    ring.forEach(function (p) { if (p[2] !== 1 && id(p) !== now) (p[2] === 2 ? spare : line).push(id(p)); });

    var free = function (h) { return !has(line, h) && !has(last, h); };
    while (line.length < KEEP) {
      var from = all.filter(function (h) { return free(h) && !has(used, h); });
      if (!from.length) { used = []; from = all.filter(free); }          // every line has had its turn
      if (!from.length) from = all.filter(function (h) { return !has(line, h); }); // a very short list
      if (!from.length) break;
      var next = pick(from);
      line.push(next); used.push(next);
      if (has(spare, next)) spare.splice(spare.indexOf(next), 1);
    }
    // Enough short ones that a phone held sideways does not repeat itself either. Spares have not had their turn.
    while (line.filter(short).length + spare.length < KEEP) {
      var shorts = all.filter(function (h) { return short(h) && !has(line, h) && !has(spare, h); });
      var fresh = shorts.filter(function (h) { return !has(last, h); });
      var unused = fresh.filter(function (h) { return !has(used, h); });
      if (!shorts.length) break;
      spare.push(pick(unused.length ? unused : fresh.length ? fresh : shorts));
    }

    localStorage.setItem(DECK, JSON.stringify({ u: used, l: last }));
    localStorage.setItem(RING, JSON.stringify(line.map(function (h) { return byId[h]; })
      .concat(spare.map(function (h) { return byId[h].concat(2); }))));
  } catch (e) { /* storage blocked or full: the splash keeps what it has */ }
})();
