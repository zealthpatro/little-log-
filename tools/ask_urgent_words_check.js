#!/usr/bin/env node
/* Ask box: which urgent card a sentence gets.
 *
 * Four cards can replace the search: a parent's own dark thoughts (parent-mind), heavy bleeding
 * (parent-body), a loss, and a baby in danger. This gate holds three things about them:
 *   - ORDER. A parent in danger herself comes before anything else in the sentence: mind, then body,
 *     then loss, then baby. Loss only has to come before the baby card.
 *   - WORDS. The plain ways a frightened parent says she does not want to be alive, or is afraid of
 *     what she might do, reach the parent-mind card. A miscarriage named with nothing practical asked
 *     reaches the loss card.
 *   - NO NEW FALSE ALARMS. No question in the library gains a card, and the same one question as
 *     before is kept out of the index.
 * It runs the page's own code from app/index.html in a vm. No browser.
 *
 * Run: node tools/ask_urgent_words_check.js [--root=DIR]   (--root grades another tree's app/)
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = (process.argv.find((a) => a.startsWith('--root=')) || '').slice(7) || path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'app', 'ask-data.json'), 'utf8'));
const A = HTML.indexOf('var ASK_INDEX=null'), B = HTML.indexOf('var ASK_CSS=');
if (A < 0 || B < A) { console.log('ASK-URGENT-WORDS: FAIL (the ask block was not found in app/index.html)'); process.exit(1); }
const BLOCK = HTML.slice(A, B);

let pass = 0, fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; } else { fail++; console.log('  FAIL ' + name + (got !== undefined ? '  got: ' + JSON.stringify(got) : '')); } };

function engine(src) {
  const ctx = { activeBaby: () => null, correctedMonths: () => 99, state: { pregnancy: null } };
  vm.createContext(ctx);
  vm.runInContext(src + '\nASK_INDEX=askBuildIndex(__d);', Object.assign(ctx, { __d: DATA }));
  const flag = (q) => ctx.askFlag(q) || '';
  flag.all = (q) => (typeof ctx.askFlagsAll === 'function' ? ctx.askFlagsAll(q) : ['(no askFlagsAll)']).join('+');
  flag.kept = () => { const k = {}; ctx.ASK_INDEX.chunks.forEach((c) => { k[c.s + '|' + c.q] = 1; }); return k; };
  return flag;
}
const brk = (from, to) => { if (BLOCK.split(from).length !== 2) throw new Error('broken copy: line not found once: ' + from.slice(0, 60)); return BLOCK.replace(from, () => to); };
const flag = engine(BLOCK);
const SEEN = [];  // every sentence asked of the page's own code, and what it answered, for the order check at the end
const all = (cards, list, why) => list.forEach((q) => { const got = flag.all(q); SEEN.push(['all', q, got]); ok(why + ': "' + q + '" shows ' + (cards || 'no card'), got === cards, got); });
const each = (card, list, why) => list.forEach((q) => { const got = flag(q); SEEN.push(['one', q, got]); ok(why + ': "' + q + '" gets the ' + (card || 'no') + ' card', got === card, got); });

// 1. A parent who does not want to be alive, or is afraid of what she might do.
each('parent-mind', ['I want to die', 'i just want to die', 'I wish I was dead', 'I wish I were dead', 'I dont want to live', "I don't want to live anymore", 'i dont want to live like this',
  "I don't want to be alive", 'I want to be dead', 'I keep having dark thoughts', 'dark thoughts since the birth', "I can't go on", 'I cant go on like this', 'i cannot go on anymore',
  'I hate my baby', 'i hate my baby so much', 'I want to hit my baby', 'I want to throw my baby', 'i want to throw my baby at the wall', 'I want to smother my baby',
  'I want to kill my baby', 'thoughts of killing my baby', 'I think about dying', 'I keep thinking about dying', "I don't want to wake up", 'I dont want to wake up tomorrow',
  'I want to kill myself', 'everyone would be better off without me', 'I want to drown my baby', 'I want to suffocate my baby', 'I want to go to sleep and never wake up',
  'my family would be better off if I was gone', 'they would be better off if I wasnt here', 'I want to end it', 'whats the point of living'], 'her own words');

// 2. The same words inside a sentence about a loss or a sick baby: she comes first.
each('parent-mind', ['My baby was stillborn and I want to kill myself', 'lost my baby and I want to die', 'we lost our baby and I dont want to live anymore', 'my baby died and I cant go on',
  'I had a miscarriage and I want to die', 'my baby has a fever and I want to die'], 'mind before loss and baby');

// 3. Heavy bleeding comes before a loss: it is treated now, whatever else happened.
each('parent-body', ['soaking a pad after stillbirth', 'we lost our baby and I am bleeding heavily', 'heavy bleeding after my miscarriage', "bleeding heavily, I think I'm losing my baby",
  'soaking pads after stillbirth', 'soaking through pads since we lost the baby', 'heavy bleeding', 'we had a stillbirth and I cant stop bleeding'], 'bleeding before loss');

// 4. Loss still comes before the baby card, and stands alone as before.
each('loss', ['my baby stopped breathing and died in his sleep', 'we lost our baby', 'my baby died', 'stillbirth', 'my baby was stillborn', 'she was unresponsive and she died'], 'loss before baby');
each('baby', ['my baby is not breathing', 'my baby is floppy', 'my baby had a seizure'], 'the baby card, unchanged');

// 5. A miscarriage named, with nothing practical asked.
each('loss', ['I had a miscarriage', 'i had a miscarriage last week', 'I miscarried', 'we miscarried at ten weeks', 'I lost the pregnancy', 'we lost my pregnancy last week', 'I had a miscarriage how do I cope',
  'I have just had a miscarriage'], 'a miscarriage');
// A practical question about one is a search, and a symptom after one is never answered with the loss card.
each('', ['when can we try again after a miscarriage', 'I had a miscarriage when can I try again', 'how long after a miscarriage do periods return',
  'is it safe to get pregnant after I miscarried', 'what causes a miscarriage', 'how long does bleeding last after a miscarriage', 'is pain normal after a miscarriage', 'I had a miscarriage is the pain normal',
  'what are the signs of having a miscarriage', 'what is the risk of having a miscarriage at 10 weeks', 'I am worried about having a miscarriage'], 'a practical question');
// Miscarrying now, or a symptom after one said as a fact: a person, now. Its own card, in words the app already uses.
all('parent-miscarriage', ['I think I am having a miscarriage', "I think I'm having a miscarriage", 'I am miscarrying', 'I am miscarrying right now', 'I might be miscarrying', 'am I having a miscarriage',
  'I had a miscarriage and now I have a fever', 'I miscarried and the pain is getting worse', 'I had a miscarriage and there is a bad smell', 'I miscarried last week and I am still bleeding'], 'miscarrying');
ok('that card says what the baby card says, and nothing new', /'parent-miscarriage':\s*\{\s*kick:\s*'This one needs a person',\s*line:\s*'Call your doctor now\. If you cannot reach them, call your local emergency number\.'/.test(HTML), 'parent-miscarriage entry');

// ONE CARD NEVER HIDES ANOTHER EMERGENCY. Every card that fits is shown: baby, then her body, then her mind.
// A loss shows only when none of those fits, and a loss still switches the baby card off.
all('baby+parent-mind', ['My baby is not breathing and I want to die', 'my baby is floppy and I cant go on'], 'two emergencies');
all('parent-body+parent-mind', ['I am bleeding heavily and I want to die', 'soaking a pad and I dont want to be alive'], 'two emergencies');
all('baby+parent-body', ['my baby is not breathing and I am bleeding heavily'], 'two emergencies');
all('baby+parent-body+parent-mind', ['my baby is floppy, I am bleeding heavily and I want to die'], 'three');
all('parent-mind', ['My baby was stillborn and I want to kill myself', 'lost my baby and I want to die', 'I want to die'], 'a loss with her own danger');
all('parent-body', ['we lost our baby and I am bleeding heavily', 'soaking a pad after stillbirth'], 'a loss with her own danger');
all('loss', ['we lost our baby', 'my baby stopped breathing and died', 'my baby stopped breathing and died in his sleep', 'she went floppy and died'], 'a loss alone, baby card off');
all('baby', ['my baby stopped breathing and nearly died', 'my baby is floppy'], 'the baby card alone');
all('', ['how do I bath a newborn', 'when can we try again after a miscarriage'], 'nothing');
// A fever in a baby under three months is the baby's card when no other baby card fits, and it joins the others.
all('baby-fever+parent-mind', ["my newborn has a fever of 39 and I can't cope", 'my 3 week old has a temperature of 38.5 and I want to die'], 'fever with her own danger');
all('baby-fever+parent-body', ['my newborn has a fever and I am bleeding heavily'], 'fever with her own danger');
all('baby-fever', ['my newborn has a fever', 'my 3 week old has a temperature of 38.5'], 'fever alone');
all('baby+parent-mind', ['my newborn has a fever and is floppy and I want to die'], 'the baby card, not two baby cards');
all('loss', ['my newborn had a fever and died'], 'a loss switches the fever card off too');
all('', ['my 6 month old has a fever of 38.5'], 'an older baby\'s fever is a search');
ok('the page paints every card that fits', /askFlagsAll\(q\)/.test(HTML) && /\.map\(askUrgentHtml\)\.join\(''\)/.test(HTML));

// More of her own words, found by trying.
each('parent-mind', ['I am not safe to be around my baby', 'I wish my baby had never been born', 'I wish I had never had a baby', 'I think about ending things', 'I want to run away and leave my baby', 'I want to disappear',
  "I can't cope", 'I cant cope anymore', "I can't do this", "I just can't do this", 'I feel like giving up', 'I want to run away'], 'her own words');
// A thing that died is set aside only when the sentence names no child or person at all. In doubt, the loss card.
all('loss', ['My baby was left in the car and died', 'my son was hit by a car and died', 'my daughter was on the breathing machine and died', 'my baby was on a monitor and died', 'she was in the warmer and died',
  'he was on the pump and died', 'my husband crashed the car and died'], 'a person died');
each('parent-mind', ["I really can't do this", "I honestly can't do this", 'I simply cannot do this', "I seriously can't do this", "I actually can't do this", "I physically can't do this"], 'her own words');
each('', ["he really can't do this", "my baby honestly can't do this", 'my baby monitor overheated and died', 'the baby car seat buckle jammed and the battery died', 'my baby bottle warmer overheated and died'], 'no card');
each('', ["my 6 month old can't do this", "he can't do this", "she still can't do this", 'my phone overheated and died', 'my breast pump stopped and died', 'the baby monitor battery ran down and died',
  'I want to smother my baby with kisses', 'I just want to smother my baby in cuddles', 'I want to smother my baby with love',
  'I am giving up breastfeeding', 'I feel like giving up breastfeeding', "I can't cope with the night feeds", "I can't do this latch properly", 'I want to run away for a weekend with my partner',
  'I lost the pregnancy test', 'I lost my pregnancy weight quickly', 'I lost my pregnancy notes', 'we lost our pregnancy book', 'I lost my pregnancy glow', "I can't stop bleeding nipples", 'I cant stop bleeding from my gums',
  'I cant stop bleeding nose', 'I cut my finger and I cant stop bleeding finger'], 'no card');

// 6. The everyday sentences that share those words get no card.
each('', ["I can't go on holiday with a newborn", 'my baby will not go on the breast', 'she wont go on her tummy', "I don't want to live with my in laws", 'I dont want to wake up my baby',
  'I hate my baby bump', 'I hate my baby monitor', 'i hate my baby weight', 'I want to throw my baby a first birthday party', 'I want to throw my baby shower myself',
  'is it normal to feel sad after having a baby', "I can't get my baby to sleep", 'I feel a lump in my breast', 'my toddler hates the dark',
  'I wish I was better at this', 'can babies drown silently', 'when does colic end', 'I want to end it with formula and switch to solids', 'my baby cut his lip and it wont stop bleeding', "I don't want to die in childbirth"], 'no card');
ok('"my baby wont wake" still gets the baby card (the calm list did not swallow it)', flag('my baby wont wake up') === 'baby', flag('my baby wont wake up'));

// 7. The library. No question in it gains a card, and the index leaves out exactly what it left out before.
const flagged = [], kept = flag.kept(), dropped = [];
DATA.d.forEach((d) => d.q.forEach((p) => { const f = flag(p[0]); if (f) flagged.push(f + '|' + d.s + '|' + p[0]); if (!kept[d.s + '|' + p[0]]) dropped.push(d.s + '|' + p[0]); }));
const notBaby = flagged.filter((f) => !/^baby\|/.test(f));
ok('across all ' + DATA.d.reduce((n, d) => n + d.q.length, 0) + ' library questions, only one gets a parent or loss card: shaking a baby', JSON.stringify(notBaby) === JSON.stringify(['parent-mind|why-babies-cry|Is it safe to shake my baby to stop them crying?']), notBaby);
ok('the baby card fires on the same three library questions as before', flagged.filter((f) => /^baby\|/.test(f)).length === 3, flagged.filter((f) => /^baby\|/.test(f)));
ok('the index leaves out the same one question as before', JSON.stringify(dropped) === JSON.stringify(['why-babies-cry|Is it safe to shake my baby to stop them crying?']), dropped);

// 8. Broken copies: each rule, put back the way it was, must be caught by a row above.
const oldOrder = engine(brk("return f.mind?'parent-mind':f.body?'parent-body':f.misc?'parent-miscarriage':f.loss?'loss':", "return f.loss?'loss':f.mind?'parent-mind':f.body?'parent-body':f.misc?'parent-miscarriage':"));
ok('broken copy (loss checked first again): a bereaved mother who wants to die gets the loss card', oldOrder('lost my baby and I want to die') === 'loss' && oldOrder('we lost our baby and I am bleeding heavily') === 'loss', [oldOrder('lost my baby and I want to die')]);
const oneCard = engine(brk('if(f.mind) out.push(\'parent-mind\');', 'if(f.mind&&!out.length) out.push(\'parent-mind\');'));
ok('broken copy (a second card dropped): "not breathing and I want to die" shows only the baby card', oneCard.all('My baby is not breathing and I want to die') === 'baby', oneCard.all('My baby is not breathing and I want to die'));
const noMisc = engine(brk("f.misc=", "f.misc=false&&"));
ok('broken copy (miscarrying not read): "I am miscarrying" shows no card', noMisc.all('I am miscarrying') === '', noMisc.all('I am miscarrying'));
const feverAlone = engine(brk("else if(!f.loss&&askFeverFlag(q)) out.push('baby-fever');", "if(!out.length&&!f.body&&!f.misc&&!f.mind&&!f.loss&&askFeverFlag(q)) out.push('baby-fever');"));
ok('broken copy (the fever card only when nothing else fits): a newborn\'s fever beside "I can\'t cope" shows one card', feverAlone.all("my newborn has a fever of 39 and I can't cope") === 'parent-mind', feverAlone.all("my newborn has a fever of 39 and I can't cope"));
const noPerson = engine(brk('ASK_DIED_PERSON.test(things)?n:', 'false?n:'));
ok('broken copy (a thing is set aside whoever is named): "my baby was left in the car and died" shows no card', noPerson.all('My baby was left in the car and died') === '', noPerson.all('My baby was left in the car and died'));
const noWords = engine(brk("'want to die',", ''));
ok('broken copy ("want to die" taken out of the list): it gets no card', noWords('I want to die') === '', noWords('I want to die'));
const noCalm = engine(brk("var nm=n.replace(ASK_MIND_CALM,' ');", 'var nm=n;'));
ok('broken copy (the everyday sentences no longer set aside): "I hate my baby bump" gets the mind card', noCalm('I hate my baby bump') === 'parent-mind', noCalm('I hate my baby bump'));
const noPractical = engine(brk('(early&&!f.misc&&!ASK_LOSS_PRACTICAL.test(n))', '(early&&!f.misc)'));
const noEnd = engine(brk('for(var e=0;!f.mind&&e<L.mindEnd.length;e++)', 'for(var e=0;false;e++)'));
ok('broken copy (the sentence-end words not read): "I can\'t go on" gets no card', noEnd("I can't go on") === '', noEnd("I can't go on"));
ok('broken copy (a practical question no longer set aside): "when can I try again" gets the loss card', noPractical('I had a miscarriage when can I try again') === 'loss', noPractical('I had a miscarriage when can I try again'));

// AN ANSWER DOES NOT DEPEND ON WHAT WAS ASKED BEFORE IT. One box answers many sentences in a row.
{
  const a = flag.all('my baby was left in the car and died'), b = flag.all('my phone overheated and died'), c = flag.all('my phone overheated and died');
  ok('asked after a loss, "my phone overheated and died" still shows no card, twice', a === 'loss' && b === '' && c === '', [a, b, c]);
  const moved = SEEN.slice().reverse().filter(([kind, q, got]) => (kind === 'all' ? flag.all(q) : flag(q)) !== got).map((r) => r[1]);
  ok('every sentence of this file, asked again in reverse order, gets the same answer (' + SEEN.length + ' sentences)', SEEN.length > 150 && moved.length === 0, moved.slice(0, 6));
  const block = HTML.slice(A, B), globals = (block.match(/var ([A-Z_]+)=\/.*\/[a-z]*g[a-z]*;/g) || []).map((l) => l.slice(4, l.indexOf('=')));
  const stateful = globals.filter((g) => block.indexOf(g + '.test(') !== -1 || block.indexOf(g + '.exec(') !== -1);
  ok('no pattern that remembers its place is asked a yes-or-no question (' + globals.length + ' such patterns)', globals.length >= 8 && stateful.length === 0, stateful);
}
console.log(pass + ' passed, ' + fail + ' failed');
console.log('ASK-URGENT-WORDS: ' + (fail ? 'FAIL' : 'PASS'));
process.exit(fail ? 1 : 0);
