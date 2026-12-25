import assert from 'node:assert/strict';
import {impact,health,lines} from '../workers/funnel/prelaunch.mjs';
const D=86400000, now=Date.UTC(2026,11,24,12);
function home(age=11) {
 const createdAt=now-age*D;
 return {createdAt,ownerId:'PRIVATE_OWNER',id:'PRIVATE_HOME',babyCount:1,
 entries:[0,0.1,1,7].map((d,i)=>({authorId:i===1?'PRIVATE_TWO':'PRIVATE_OWNER',time:createdAt+d*D,type:'PRIVATE_TYPE'}))};
}
const run=(...households)=>impact({now,households},true);
const good=run(home(),home(5),home(8),{...home(),isInternal:true},{...home(),babyCount:0},{...home(),preg:{stage:'expecting'}});
assert.deepEqual(good,{version:1,filterConfigured:true,eligible:2,activated:2,shared:2,followup:1,returned:1,pending:1,invalid:0});
assert(!JSON.stringify(good).includes('PRIVATE'));
let h=home(); h.entries[1].authorId=h.ownerId;
assert.equal(run(h).shared,0);
h.entries[2].time=h.createdAt+7*D;
assert.equal(run(h).activated,0);
h.entries[2].time=h.createdAt-1;
assert.equal(run(h).activated,0);
h.entries[2].time=h.createdAt+D;
h.entries[3].time=h.createdAt+10*D;
assert.equal(run(h).returned,0);
assert.equal(run(home(9.99)).followup,0);
assert.equal(run(home(10)).returned,1);
assert.equal(run(home(7)).eligible,1);
assert.equal(run(home(6.99)).eligible,0);
assert.equal(run({...home(),createdAt:0}).invalid,1);
assert.equal(run({...home(),entries:[]}).eligible,1);
assert.equal(run({...home(),entries:[]}).returned,0);
assert.match(lines(run()).join(' '),/pending|no eligible/i);
const rows=Array.from({length:7},(_,i)=>({day:new Date(now-i*D).toISOString().slice(0,10),ok:1,reads:100,body:{impact:good}}));
const check=r=>health(r,rows[0].day);
assert.deepEqual(check(rows),[]);
assert(check([]).length);
assert(check(rows.slice(1)).length);
assert(check(rows.filter((_,i)=>i!==2)).length);
for (const change of [{ok:0},{reads:12000},{body:{}},{body:'bad'},{body:{impact:{...good,filterConfigured:false}}},{body:{impact:{...good,activated:3}}}])
 assert(check([{...rows[0],...change},...rows.slice(1)]).length);
// One rule at a time: in each row only that rule is broken, so dropping the rule turns the row red.
const at=(age,...days)=>{const x=home(age);x.entries=days.map(d=>({authorId:'A',time:x.createdAt+d*D}));return x;};
assert.equal(run(at(11,0,1)).activated,0);            // two dates, only two entries
assert.equal(run(at(11,0,0.01,0.02)).activated,0);    // three entries, only one date
assert.equal(run(at(11,0,1,2)).activated,1);
assert.equal(run(at(11,8)).returned,0);               // days 7 to 9 without a first week is not a return
assert.equal(run(at(11,0,8)).returned,1);
assert.equal(run(at(8,0,1,8.5)).activated,0);
assert.equal(run(at(10,0,1,9.9)).returned,1);
assert.deepEqual([run(home(30)).eligible,run(home(30.01)).eligible],[1,0]);
console.log('Prelaunch cohort boundaries, exclusions, privacy and health checks passed');
