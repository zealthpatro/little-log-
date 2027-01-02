/* Today: Home answers one question ("how is Bo, and what happened last?") and logging opens on the likelier answer.
 *
 * Two switches (ROLLOUT in index.html), each turned with config/app, no release needed:
 *   homeAnswer     Today AND the bar (Today, Moments, Health) together, never one without the other. On for everyone;
 *                  'off' in config/app draws the Home and the bar from before
 *   logRemembers   the other side, the shorter feed choice, the one-tap nap. Off in code. oneTapNap: 'off' takes the nap out alone
 * Off means off: apart from the two switches, nothing in this file may run (test/new-home.test.js, section off).
 *
 * The answer, the hand-off line and the other babies' lines are built from feeds, sleeps and nappies only, the same
 * three kinds as the Hand over note. No health, no mood, no pregnancy, no medicine. After a loss none of it is drawn.
 */
function todayOn(){ return rolloutOn('homeAnswer'); }
function logRemembersOn(){ return rolloutOn('logRemembers'); }

const TODAY_TYPES={feed:1,sleep:1,diaper:1};
const TODAY_AWAKE_MAX=12*3600000;      // past this the record has a gap in it, so the sentence does not count on
const TODAY_CHILD_ROW_MAX=48*3600000;  // a toddler's feeds and nappies show only while somebody still logs them
const TODAY_DAY_ROWS=5;
var _todayAllRows=false;
/* When she arrived on Today. What stands above the quick logs and goes by the hour (the greeting's words, the painted
   scene, the 3am line, how far back the hand-off line looks) is read at this time and not again, so a repaint never
   moves the tiles under her thumb. Arriving does: from another tab, or back after twenty minutes away (go and the
   visibility listener in index.html). What the answer says of the baby is not held: it is true by the clock or it goes.
   How high the page is belongs to the same reading (_todayHigh, for the painted scene). */
var _todayAt=0, _todayHigh=0;
function todayAt(){ if(!_todayAt){ _todayAt=now(); _todayHigh=window.innerHeight||0; } return _todayAt; }
/* Someone has left the page (app/index.html cubbyEmptyPage): her day opens on its first rows again for whoever is next. */
window.CubbyToday = { forget: function () { _todayAllRows = false; _todayAt = 0; _todayHigh = 0; }, land: function () { _todayAt = 0; } };

function todayName(b){ return escapeHtml((b&&b.name)||'Your baby'); }
function todayEvents(babyId){
  const t=now();
  return state.events.filter(e=>e.babyId===babyId && !e.deleted && TODAY_TYPES[e.type] && e.time<=t).sort((a,b)=>b.time-a.time);
}
/* What is true of this baby now. One reading for the big answer and for a twin's single line, so they cannot differ. */
function todayFacts(b){
  const evs=todayEvents(b.id), t=now(), run=timersFor(b.id);
  const recent=e=>e && (stageOf(b)!=='child' || t-e.time<TODAY_CHILD_ROW_MAX) ? e : null;
  const slept=evs.filter(e=>e.type==='sleep'&&e.end&&e.end<=t).sort((x,y)=>y.end-x.end)[0]||null;
  return {
    asleepSince: run.sleep&&run.sleep.start||0,
    feeding: !!(run.feed&&run.feed.start),
    slept: slept,
    sleptRow: recent(slept),
    awakeSince: slept && t-slept.end<=TODAY_AWAKE_MAX ? slept.end : 0,
    feed: recent(evs.find(e=>e.type==='feed')),
    nappy: recent(evs.find(e=>e.type==='diaper')),
    breast: evs.find(e=>e.type==='feed'&&e.method==='breast'&&e.side)||null
  };
}
function todayWho(e){
  if(e.imported || !e.authorId) return '';
  if(Object.keys((window.LL&&window.LL.members)||{}).length<2) return '';   // nobody else could have
  return e.authorId===quickUid() ? 'you' : (loggerName(e.authorId)||'');
}
// One short line: "Bottle, 110 ml", "Nursed, left, 16m", "Nappy, wet". What was in the bottle is in the day below.
function todaySays(e){
  const long=ms=>fmtDur(ms).replace(/ /g,'\u00a0');   // "1h 25m" and "110 ml" never break over two lines
  const amt=e.amount?`${e.amount}\u00a0${e.unit||'ml'}`:'';
  const bits = e.type==='feed' ? (e.method==='breast' ? ['Nursed', e.side, e.dur?long(e.dur):''] : [eventTitle({type:'feed',method:e.method}), amt])
    : e.type==='diaper' ? ['Nappy', e.kind] : ['Slept', long(netSleepMs(e))];
  return bits.filter(Boolean).join(', ');
}
function todayRow(e){
  const m=TYPE_META[e.type], at=sinceAnchor(e.type,e), who=todayWho(e);
  return `<button class="td-row" type="button" onclick="openEdit('${hArg(e.id)}')">
    <span class="td-ico" style="background:var(--${m.c}-soft);color:var(--${m.c})">${m.icon}</span>
    <span class="td-what">${escapeHtml(todaySays(e))}</span>
    <span class="td-when"><b data-since="${at}">${fmtSince(at)}</b><span>${fmtClock(at)}${who?' · '+escapeHtml(who):''}</span></span>
  </button>`;
}
function todayAnswer(b){
  const f=todayFacts(b), nm=todayName(b), child=stageOf(b)==='child';
  // The last three. While a nap runs, the sleep before it is no news: the timer and the sentence are about this one.
  const rows=[f.feed, f.nappy, f.asleepSince?null:f.sleptRow].filter(Boolean).sort((x,y)=>sinceAnchor(y.type,y)-sinceAnchor(x.type,x));
  const say = f.asleepSince ? `${nm} is asleep.`
    : f.feeding ? `${nm} is feeding.`
    : f.awakeSince ? `${nm} has been awake since ${fmtClock(f.awakeSince)}.`
    : rows.length ? `The last things logged for ${nm}.`
    : child ? `Nothing new for ${nm} today.`
    : 'Nothing logged yet.';
  const start = (say==='Nothing logged yet.') ? '<p>Start with whatever just happened.</p>' : '';
  /* When she came off, not when she began (sinceAnchor): the time this feed's own row gave while it was the last one, and
     the one the feed sheet counts from. A day on from then, the line is no help with the next feed. */
  const nursedAt=f.breast?sinceAnchor('feed',f.breast):0;
  const side=f.breast && f.feed && f.breast!==f.feed && !(now()-nursedAt>86400000)
    ? `<div class="td-side">Last nursed ${f.breast.side==='both'?'on both sides':'on the '+escapeHtml(f.breast.side)}, ${fmtClock(nursedAt)}</div>` : '';
  const others=(state.babies||[]).filter(x=>x&&x.id!==b.id).map(todayOther).join('');
  return `<section class="td-answer" aria-label="How ${nm} is"><h2>${say}</h2>${start}${rows.map(todayRow).join('')}${side}${others}</section>`;
}
function todayOther(b){
  const f=todayFacts(b), bits=[], at=t=>fmtClock(t).replace(/ /g,'\u00a0');   // a time never breaks over two lines
  if(f.feed) bits.push('fed '+at(sinceAnchor('feed',f.feed)));
  if(f.asleepSince) bits.push('asleep since '+at(f.asleepSince));
  else if(f.awakeSince) bits.push('awake since '+at(f.awakeSince));
  return `<button class="td-other" type="button" onclick="switchBaby('${hArg(b.id)}')"><b>${todayName(b)}</b><span>${bits.join(', ')||'nothing logged yet'}</span><span class="chev">${I.chev}</span></button>`;
}

/* What came IN while she was not looking: somebody else's feeds, sleeps and nappies, for every baby at home. The
   window is the one the "While you were away" card uses (awaySince), so both homes agree on "since you last looked". */
function todayJoin(a){ return a.length<2 ? (a[0]||'') : a.slice(0,-1).join(', ')+' and '+a[a.length-1]; }
function todayCounted(evs){
  const n=t=>evs.filter(e=>e.type===t).length, f=n('feed'), s=n('sleep'), d=n('diaper'), out=[];
  if(f) out.push(f===1?'a feed':f+' feeds');
  if(s) out.push(s===1?'a sleep':s+' sleeps');
  if(d) out.push(d===1?'a nappy':d+' nappies');
  return todayJoin(out);
}
function handoffLine(){
  const me=quickUid(), seen=awaySince(), t=now(), at=todayAt(), from=seen?Math.max(seen,at-86400000):dayStartMs(at);
  const theirs=state.babies.map(b=>({b:b, evs:todayEvents(b.id).filter(e=>e.time>=from && e.authorId && e.authorId!==me && !e.imported && (e.type!=='sleep'||e.end))})).filter(x=>x.evs.length);
  if(!theirs.length){   // something else was logged (a temperature, a walk, a dose): that it was, never what
    const other=state.babies.map(b=>({b:b, evs:state.events.filter(e=>e && !e.deleted && e.babyId===b.id && e.time>=from && e.time<=t && e.authorId && e.authorId!==me && !e.imported && !TODAY_TYPES[e.type])})).filter(x=>x.evs.length);
    if(!other.length) return '';
    const who=[...new Set([].concat(...other.map(x=>x.evs.map(e=>loggerName(e.authorId)||'your circle'))))];
    return handoffRow(seen, todayJoin(who)+' logged something for '+todayJoin(other.map(x=>x.b.name||'your baby')));
  }
  const names=[...new Set([].concat(...theirs.map(x=>x.evs.map(e=>loggerName(e.authorId)||'your circle'))))];
  const name=x=>x.b.name||'your baby', said=theirs.map(x=>todayCounted(x.evs)), even=said.length>1 && said.every(s=>s===said[0]);
  const what=state.babies.length<2 ? said[0] : even ? said[0]+' each for '+todayJoin(theirs.map(name)) : theirs.map((x,i)=>said[i]+' for '+name(x)).join(', and ');
  return handoffRow(seen, todayJoin(names)+' logged '+what);
}
function handoffRow(seen, said){ return `<button class="td-handoff" type="button" onclick="openDayRecap()">${I.heart}<span>${seen?'While you were away':'Today'}, ${escapeHtml(said)}.</span></button>`; }

/* Today's entries with the rows the Log page has, then the three doors to the Log page itself. Medicines and
   vaccines are not on Home; the line says where the rest is, so nobody takes a missing row for a missing entry. */
const TODAY_NOT_HERE={medicine:1,vaccine:1};
// The totals of today, counted as today's strip counts them; the sleep ticks on while a nap runs.
function todayTotals(p){
  const nap=p.napNow?` data-sum="${p.sleepMs-p.napNow}|${p.napStart}"`:'';
  return `<span class="day-sum">${p.feeds} feed${p.feeds===1?'':'s'} · <span${nap}>${p.sleepMs?fmtDur(p.sleepMs):'0m'}</span> sleep · ${p.nappies} ${p.nappies===1?'nappy':'nappies'}</span>`;
}
function bosDay(b, p){
  const k=dayKey(now()), all=babyEvents().filter(e=>dayKey(e.time)===k), evs=all.filter(e=>!TODAY_NOT_HERE[e.type]);
  const shown=_todayAllRows?evs:evs.slice(0,TODAY_DAY_ROWS);
  const more=evs.length-shown.length;
  return `<div class="td-day"><div class="sec-title">${todayName(b)}'s day</div>${p.feeds||p.sleepMs||p.nappies?todayTotals(p):''}</div>
    ${shown.length?shown.map(tlItem).join(''):`<div class="td-none">Today's entries will gather here.</div>`}
    ${more>0?`<button class="btn-ghost td-more" type="button" onclick="todayMore()">Show ${more} more from today</button>`:''}
    ${all.length>evs.length?`<div class="td-none">The rest of today is in All days.</div>`:''}
    ${todayDoors()}`;
}
function todayMore(){ _todayAllRows=true; render(); }
function todayDoors(){
  return `<div class="td-doors">${[['log','All days',I.list],['rituals','Rituals',I.sun],['stats','Stats',I.pulse]].map(d=>`<button type="button" onclick="openAllDays('${d[0]}')">${d[2]}<span>${d[1]}</span></button>`).join('')}</div>`;
}
function openAllDays(tab){ go('log'); setLogTab(tab); }
function allDaysBack(){ return `<button class="td-back" type="button" onclick="go('home')">‹ Today</button>`; }

/* Same pieces as today's home, in the new order. p holds the strings renderHome already built, so no widget is built
   twice and none spends its one showing on a screen that does not draw it. */
/* The small painted scene, at the day's two turns only: a window from 5 to 10, the moon from 6 in the evening until the
   night home. Not while something runs (the timer comes first), never on the quiet home, and no words on the picture.
   A picture that does not load leaves no gap. The files are the welcome screens' own. */
const SCENE_MORNING=[5,10], SCENE_EVENING_FROM=18;
/* On a short page there is none. Under 720 high the picture would push the first row of quick logs behind the bar: that
   row ends about 620 down the page, and the bar begins 98 above its bottom. By the page's height and not its width, so
   a phone held on its side and the outer screen of one that folds are short as well. The height is the one she arrived
   with (todayAt), so the picture never comes or goes under her hand. 0 here draws it on every screen again. */
const SCENE_MIN_HIGH=720;
function todayShort(){ todayAt(); return _todayHigh>0 && _todayHigh<SCENE_MIN_HIGH; }
function todayScene(busy){
  if(busy || isNightHome(todayAt()) || todayShort()) return '';
  const h=new Date(todayAt()).getHours();
  const pic=(h>=SCENE_MORNING[0] && h<SCENE_MORNING[1]) ? 'morning' : (h>=SCENE_EVENING_FROM ? 'night' : '');
  return pic ? `<img class="td-scene td-scene-${pic}" src="/app/onboard-art/bg-${pic}.webp" alt="" width="780" height="1688" decoding="async" onerror="this.remove()">` : '';
}
/* The pills (a dose that is due, a fever, a visit) stand in a place of their own on Today, directly under the quick logs,
   and that place is marked as the top and the feed are (app/index.html renderHome, "Markers"): one pair of comments,
   always printed, so a reader can tell a day with no pill from a page that lost their place. Comments are not
   elements: nothing she sees, and no selector, reads them. */
function todayHome(p){
  const b=activeBaby();
  return `<div class="fade-in home-today home-answer">
    <div class="td-top"><div class="td-greet">${isNightHome(todayAt())?`${p.greet} · the 3am club`:p.greet}</div>${todayScene(p.timers)}</div>
    ${p.timers}
    ${p.handoff}
    ${todayAnswer(b)}
    ${p.firstLine}
    ${p.surfaceUp?p.surfaceCard:''}
    ${p.top}
    ${p.quick}
    <!--a:alerts-->
    ${p.alerts}
    <!--/a:alerts-->
    ${p.wake}${movedLine(p.firstLine || p.wake)}${p.changed}${p.rhythm}${p.handover}
    ${bosDay(b, p)}
    ${p.feed}
    ${p.surfaceUp?'':p.surfaceCard}
  </div>`;
}

/* The gear went behind the picture, except on the two pages this change leaves as they were: expecting, and the quiet
   home after a loss. Said once, to somebody who has logged something, and gone the first time she opens the door by
   herself. Its "Got it" stands at the left, where the round + button never is, and where the wake-window line's × is not.
   It stands under the quick logs, in the wake-window line's place, so it costs the tiles nothing. Above them it did: at
   night the fifth tile went behind the bar on a 390 x 844 phone, and more than half of Feed and Sleep on a 375 x 667
   one. Under them she meets it on her first scroll.
   One note on a home at a time: while the first-entry line or the wake-window line is up, this one is not drawn. Nothing
   is kept of that. When the line goes the note is back, in the same place, until she answers it. */
function movedLine(busy){
  if(busy || hasSeen('tip_picturedoor') || !babyEvents().length) return '';
  return `<div class="ww-line" data-tip="picturedoor"><div class="ww-t">Settings and your circle now open from ${todayName(activeBaby())}'s picture, at the top.</div><button class="sec-act" type="button" onclick="dismissTip('picturedoor')">Got it</button></div>`;
}
function openPictureDoor(){
  if(!hasSeen('tip_picturedoor')){ markSeen('tip_picturedoor'); render(); }
  const b=activeBaby(), p=state.pregnancy, born=!!(p&&p.bornBabyId);
  const row=(on,open,pic,title,sub)=>`<button class="baby-item td-kid" type="button" onclick="${open}">${pic}<span class="td-kt"><b>${title}</b><span>${sub}</span></span>${on?'<span class="td-on">Showing</span>':''}</button>`;
  const orb=g=>`<span class="td-orb">${g}</span>`;
  const inPreg=!!p && (viewingPreg || (!born && !state.babies.length));
  const kids=state.babies.map(x=>row(!inPreg&&x.id===state.activeBabyId, `switchBaby('${hArg(x.id)}')`, babyAvatarBox(x,'avatar','width:38px;height:38px;font-size:16px'), escapeHtml(x.name||'Baby'), ageString(x.birth))).join('');
  const preg=p?row(inPreg, 'viewingPreg=true;closeSheet();render()', orb(born?'🤍':'🤰'), 'Your pregnancy', born?'Looking back':'Week by week'):'';
  openSheet(`<h2>${b?todayName(b)+' and family':'You and your family'}</h2><div class="sub">Everyone here, and how Cubby is set up.</div>
    ${preg}${kids}
    ${b?setItem({act:'openBabyProfile', tint:'star', icon:'star', title:`${b.name||'Baby'}'s profile`, sub:'Birth details, food & allergies', chev:true}):''}
    ${setItem({act:'openFamily', tint:'feed', icon:'heart', title:'Your circle', sub:'Who is here, and inviting someone', chev:true})}
    ${setItem({act:'openAddEntry', tint:'diaper', icon:'plus', title:'Add to Cubby', sub:'Another child, or a pregnancy', chev:true})}
    ${pregArchiveList().length?setItem({act:'openPregArchive', tint:'preg', glyph:'🤍', title:pregArchiveList().length>1?'Your earlier pregnancies':'Your earlier pregnancy', sub:'Kept, and still yours', chev:true}):''}
    ${FEATURES.den?setItem({act:'openDen', tint:'star', glyph:'🏡', title:'Our Den', sub:'Chores, shopping, meals, staff, expenses', chev:true}):''}
    ${setItem({act:'openTrash', tint:'sleep', icon:'trash', title:'Recently deleted', sub:trashCount()?trashCount()+' waiting':'Deleted things wait here for 30 days', chev:true})}
    ${setItem({act:'openSettings', tint:'note', icon:'settings', title:'Settings', sub:'Night, reminders, your data, log out', chev:true})}`,'diaper');
}

/* ---- logging that remembers ---- */
/* The side belongs to the baby, so it is worked out again when the sheet turns to a twin. With more than one baby
   chosen there is no one last side: the sheet keeps what it has and says nothing. */
function rememberSide(d){
  const ids=targetsResolved(), key=ids.join(',');
  if(d.sideFor===key) return d.sideWhy||'';
  d.sideFor=key; d.sideWhy='';
  if(ids.length!==1) return '';
  const last=todayEvents(ids[0]).find(e=>e.type==='feed'&&e.method==='breast'&&e.side);
  if(!last){ d.side='left'; return ''; }
  d.side=last.side==='left'?'right':last.side==='right'?'left':'both';
  const was=last.side==='both'?'Both sides':last.side==='left'?'Left':'Right';
  /* When she came off, not when she began: the one time Today gives this feed (its own row, and "Last nursed" in
     todayAnswer). The day word goes by that time too. */
  const at=sinceAnchor('feed', last);
  const day=dayKey(at)===dayKey(now())?'':', '+dayLabel(at).toLowerCase();
  return d.sideWhy=`${was} last time${day}, ${fmtClock(at)}`;
}
// Before solids, water and solids wait behind one button, unless that is what this sheet opened on.
function feedChoices(order, solidsStage, d){
  if(solidsStage || d.more || d.method==='water' || d.method==='solids') return {order:order, more:''};
  return {order:order.filter(m=>m==='breast'||m==='bottle'), more:`<button class="td-else" type="button" onclick="feedDraft.more=true;renderFeedSheet()">${I.plus}Something else</button>`};
}
/* One tap, one baby. A link from a widget or a shortcut still opens the sheet: only a finger on this tile starts it. */
function tapSleep(){
  if(!rolloutOn('oneTapNap') || state.babies.length!==1 || runningNap()) return openSleep();
  const b=activeBaby(), at=now();
  timersFor(b.id).sleep={start:at}; persist(); closeSheet(); go('home');
  toast(`${b.name||'Your baby'} is asleep since ${fmtClock(at)}`, {action:{label:'Undo', fn:()=>undoNap(b.id, at)}});
}
// Takes back only the nap it was offered for: stopped, moved or started again since, it is a different one.
function undoNap(babyId, at){
  const tt=timersFor(babyId);
  if(!tt.sleep || tt.sleep.start!==at){ toast('That nap has already changed'); return; }
  delete tt.sleep; persist(); render(); toast('Undone', {silent:true});
}
// The two answers the old question asked for, on the running nap while it is new.
function napCorrections(bid, t){
  if(!rolloutOn('oneTapNap') || state.babies.length!==1 || !t || napRunFor(t)>600000) return '';
  return `<div class="td-nap"><button type="button" onclick="openTimerControl('sleep','${hArg(bid)}')">Fell asleep earlier</button><button type="button" onclick="napAlreadyOver('${hArg(bid)}')">Already finished</button></div>`;
}
// The running nap goes only when the finished one is saved (savePastSleep reads logTimes.over), so closing the sheet loses nothing.
// By baby AND start: while the sheet is open somebody else may have stopped that nap and started the next one.
function napAlreadyOver(bid){ const t=timersFor(bid).sleep; openPastSleep(true); logTimes.over=t?{baby:bid, start:t.start}:null; }
function endNapSaid(o){ const tt=timersFor(o.baby); if(tt.sleep && tt.sleep.start===o.start) delete tt.sleep; }
