/* The opening screen's quotes (app/index.html, #cubbySplash). Loaded after the first real screen, never on the way
 * to it. It keeps the next few on this phone, so the next open has its line before any file has arrived.
 *
 * Kept on the phone, and about nobody:
 *   cubby-quotes      the ring: [quote, writer] pairs. The splash shows the front one and, after the first paint, moves
 *                     it to the back marked as shown. So if this file never runs, they go round: never the same
 *                     within the last few.
 *   cubby-quote-deck  { v: which list, d: still to come in this pass, l: the last 20 shown }, as positions in QUOTES.
 * Here: shown ones are swapped for fresh ones. Every line once before any comes back, and after a new shuffle the
 * last 20 stay away from the front. A line no longer in the list leaves the ring.
 *
 * Every line is checked word for word against its book before it goes in. Add only what is safe to read on a hard
 * day: the screen shows before Cubby knows what kind of day it is. */
(function () {
  var QUOTES = [
    ["There is nothing like staying at home for real comfort.", "Jane Austen"],
    ["There is no charm equal to tenderness of heart.", "Jane Austen"],
    ["It is such a happiness when good people get together.", "Jane Austen"],
    ["To sit in the shade on a fine day, and look upon verdure, is the most perfect refreshment.", "Jane Austen"],
    ["We have all a better guide in ourselves, if we would attend to it, than any other person can be.", "Jane Austen"],
    ["There is nothing I would not do for those who are really my friends.", "Jane Austen"],
    ["I would always rather be happy than dignified.", "Charlotte Brontë"],
    ["I am no bird; and no net ensnares me.", "Charlotte Brontë"],
    ["What do we live for, if it is not to make life less difficult to each other?", "George Eliot"],
    ["The growing good of the world is partly dependent on unhistoric acts.", "George Eliot"],
    ["Animals are such agreeable friends, they ask no questions, they pass no criticisms.", "George Eliot"],
    ["I’m not afraid of storms, for I’m learning how to sail my ship.", "Louisa May Alcott"],
    ["Love is a great beautifier.", "Louisa May Alcott"],
    ["Kindred spirits are not so scarce as I used to think.", "L. M. Montgomery"],
    ["I’m so glad I live in a world where there are Octobers.", "L. M. Montgomery"],
    ["Where you tend a rose, my lad, a thistle cannot grow.", "Frances Hodgson Burnett"],
    ["Always to try to be a little kinder than is necessary.", "J. M. Barrie"],
    ["There is nothing in the world so irresistibly contagious as laughter and good-humour.", "Charles Dickens"],
    ["The best part of a holiday is perhaps not so much to be resting yourself, as to see all the other fellows busy working.", "Kenneth Grahame"],
    ["Begin at the beginning.", "Lewis Carroll"],
    ["It takes all the running you can do, to keep in the same place.", "Lewis Carroll"],
    ["There is no place like home.", "L. Frank Baum"],
    ["True courage is in facing danger when you are afraid.", "L. Frank Baum"],
    ["A friend may well be reckoned the masterpiece of nature.", "Ralph Waldo Emerson"],
    ["The only way to have a friend is to be one.", "Ralph Waldo Emerson"],
    ["The years teach much which the days never know.", "Ralph Waldo Emerson"],
    ["To affect the quality of the day, that is the highest of arts.", "Henry David Thoreau"],
    ["Only that day dawns to which we are awake.", "Henry David Thoreau"],
    ["I had three chairs in my house; one for solitude, two for friendship, three for society.", "Henry David Thoreau"],
    ["Rise free from care before the dawn, and seek adventures.", "Henry David Thoreau"],
    ["I am large, I contain multitudes.", "Walt Whitman"],
    ["I exist as I am, that is enough.", "Walt Whitman"],
    ["A morning-glory at my window satisfies me more than the metaphysics of books.", "Walt Whitman"],
    ["To be with those I like is enough.", "Walt Whitman"],
    ["To make a prairie it takes a clover and one bee.", "Emily Dickinson"],
    ["If it is not right, do not do it: if it is not true, do not say it.", "Marcus Aurelius"],
    ["The journey of a thousand li commenced with a single step.", "Lao Tzu"],
    ["He who knows other men is discerning; he who knows himself is intelligent.", "Lao Tzu"],
    ["Is it not delightful to have friends coming from distant quarters?", "Confucius"],
    ["This above all: to thine own self be true.", "William Shakespeare"],
    ["How far that little candle throws his beams! So shines a good deed in a naughty world.", "William Shakespeare"],
    ["Come what come may, time and the hour runs through the roughest day.", "William Shakespeare"],
    ["I can no other answer make but thanks, and thanks, and ever thanks.", "William Shakespeare"],
    ["One touch of nature makes the whole world kin.", "William Shakespeare"],
    ["Love all, trust a few, do wrong to none.", "William Shakespeare"],
    ["Small cheer and great welcome makes a merry feast.", "William Shakespeare"],
    ["Rest belongs to the work as the eyelids to the eyes.", "Rabindranath Tagore"],
    ["Once we dreamt that we were strangers. We wake up to find that we were dear to each other.", "Rabindranath Tagore"],
    ["He who wants to do good knocks at the gate; he who loves finds the gate open.", "Rabindranath Tagore"],
    ["Thank the flame for its light, but do not forget the lampholder standing in the shade with constancy of patience.", "Rabindranath Tagore"],
    ["Let your life lightly dance on the edges of time like dew on the tip of a leaf.", "Rabindranath Tagore"],
    ["Work is love made visible.", "Kahlil Gibran"],
    ["Let there be spaces in your togetherness.", "Kahlil Gibran"],
    ["In the sweetness of friendship let there be laughter, and sharing of pleasures.", "Kahlil Gibran"],
    ["In the dew of little things the heart finds its morning and is refreshed.", "Kahlil Gibran"],
    ["I travel not to go anywhere, but to go.", "Robert Louis Stevenson"],
    ["The best that we find in our travels is an honest friend.", "Robert Louis Stevenson"],
    ["The supreme happiness of life consists in the conviction that one is loved.", "Victor Hugo"],
    ["A thing of beauty is a joy for ever.", "John Keats"],
    ["Little, nameless, unremembered acts of kindness and of love.", "William Wordsworth"],
    ["Come forth into the light of things, let Nature be your teacher.", "William Wordsworth"],
    ["The best thing one can do when it is raining, is to let it rain.", "Henry Wadsworth Longfellow"],
    ["I always pass on good advice. It is the only thing to do with it.", "Oscar Wilde"],
    ["To love oneself is the beginning of a lifelong romance.", "Oscar Wilde"],
    ["When we try to pick out anything by itself, we find it hitched to everything else in the universe.", "John Muir"],
    ["Old friends is always best, ’less you can catch a new one that’s fit to make an old one out of.", "Sarah Orne Jewett"],
    ["Habit is habit, and not to be flung out of the window by any man, but coaxed down-stairs a step at a time.", "Mark Twain"],
    ["Courage is resistance to fear, mastery of fear, not absence of fear.", "Mark Twain"],
    ["There is nothing, absolute nothing, half so much worth doing as simply messing about in boats.", "Kenneth Grahame"],
    ["Virtue is not left to stand alone. He who practises it will have neighbors.", "Confucius"],
    ["I count myself in nothing else so happy as in a soul rememb’ring my good friends.", "William Shakespeare"],
    ["One half of the world cannot understand the pleasures of the other.", "Jane Austen"],
    ["Curiouser and curiouser!", "Lewis Carroll"],
    ["I love a broad margin to my life.", "Henry David Thoreau"],
    ["Time is but the stream I go a-fishing in.", "Henry David Thoreau"],
    ["Goodness is the only investment that never fails.", "Henry David Thoreau"],
    ["Do I contradict myself? Very well then I contradict myself.", "Walt Whitman"],
    ["Brevity is the soul of wit.", "William Shakespeare"],
    ["To climb steep hills requires slow pace at first.", "William Shakespeare"],
    ["When in doubt, tell the truth.", "Mark Twain"],
    ["The truth is rarely pure and never simple.", "Oscar Wilde"],
    ["I like work: it fascinates me. I can sit and look at it for hours.", "Jerome K. Jerome"],
    ["The little things are infinitely the most important.", "Arthur Conan Doyle"],
    ["The stars are not afraid to appear like fireflies.", "Rabindranath Tagore"],
    ["The mist, like love, plays upon the heart of the hills and brings out surprises of beauty.", "Rabindranath Tagore"]
  ];
  window.cubbyQuotes = QUOTES;
  var RING = 'cubby-quotes', DECK = 'cubby-quote-deck', KEEP = 8, APART = 20;

  function read(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function at(pair) {
    for (var i = 0; pair && i < QUOTES.length; i++) if (QUOTES[i][0] === pair[0] && QUOTES[i][1] === pair[1]) return i;
    return -1;
  }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  try {
    // Which list this is: a changed list starts a new pass, since the old positions mean nothing in it.
    var v = 0, text = JSON.stringify(QUOTES);
    for (var c = 0; c < text.length; c++) v = (v * 31 + text.charCodeAt(c)) | 0;
    var all = QUOTES.map(function (q, i) { return i; });
    var positions = function (a) { return Array.isArray(a) ? a.filter(function (x) { return all.indexOf(x) >= 0; }) : []; };
    var kept = read(DECK), deck = kept && kept.v === v ? { d: positions(kept.d), l: positions(kept.l) } : null;

    var ring = read(RING);
    ring = (Array.isArray(ring) ? ring : []).filter(function (p) { return at(p) >= 0; });

    var seen = function (i) {
      deck.l = deck.l.filter(function (x) { return x !== i; });
      deck.l.push(i);
      if (deck.l.length > APART) deck.l.shift();
    };
    var newPass = function () {
      var order = shuffle(all.slice());
      var head = order.filter(function (i) { return deck.l.indexOf(i) < 0; }).slice(0, APART);
      deck.d = head.concat(shuffle(order.filter(function (i) { return head.indexOf(i) < 0; })));
    };
    if (!deck) { deck = { d: [], l: [] }; newPass(); }
    // What this open showed, and whatever the ring holds, has had its turn in this pass.
    var shown = window.__cubbySplash && window.__cubbySplash.quote;
    [shown].concat(ring).forEach(function (p) {
      var i = at(p), n = deck.d.indexOf(i);
      if (n >= 0) { deck.d.splice(n, 1); seen(i); }
    });

    var next = ring.filter(function (p) { return !p[2]; });
    while (next.length < KEEP && next.length < QUOTES.length) {
      if (!deck.d.length) newPass();
      var i = deck.d.shift();
      seen(i);
      if (!next.some(function (p) { return at(p) === i; })) next.push(QUOTES[i].slice());
    }

    localStorage.setItem(DECK, JSON.stringify({ v: v, d: deck.d, l: deck.l }));
    localStorage.setItem(RING, JSON.stringify(next));
  } catch (e) { /* storage blocked or full: the splash keeps what it has */ }
})();
