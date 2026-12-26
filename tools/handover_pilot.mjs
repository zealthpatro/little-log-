// Read anonymous, paired task scores from stdin only. No network, output or storage of raw rows.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const median=a=>{
  const b=a.slice().sort((x,y)=>x-y), n=b.length;
  return n?(b[Math.floor((n-1)/2)]+b[Math.floor(n/2)])/2:null;
};
function score(csv){
  const rows=csv.trim().split(/\r?\n/).map(line=>{
    if(!/^[AB],\d{1,3},[01],\d{1,3},[01],\d{1,3},[01]$/.test(line))throw Error('Invalid task format');
    const [order,t0,p0,t1,p1,sync,lost]=line.split(',');
    if([t0,t1,sync].some(x=>+x>120)||+t0===0||+t1===0)throw Error('Invalid duration');
    return {order,t0:+t0,p0:+p0,t1:+t1,p1:+p1,sync:+sync,lost:+lost};
  });
  const n=rows.length, passed=rows.filter(r=>r.p0&&r.p1);
  const gain=median(passed.map(r=>100*(1-r.t1/r.t0)));
  const a=rows.filter(r=>r.order==='A').length;
  const baseline=rows.filter(r=>r.p0).length, cubby=rows.filter(r=>r.p1).length;
  const slow=rows.filter(r=>r.sync>10).length, lost=rows.filter(r=>r.lost).length;
  return {pairs:n,usualFirst:a,cubbyFirst:n-a,baselineCorrect:baseline,cubbyCorrect:cubby,
    bothCorrect:passed.length,medianTimeReductionPct:gain==null?null:Math.round(gain*10)/10,
    syncOver10s:slow,lostOrWrong:lost,
    decision:lost?'STOP AND INVESTIGATE':n>=20&&Math.abs(n-2*a)<=1&&passed.length>=15&&
    cubby>=baseline&&cubby/n>=0.9&&gain>=30&&slow===0?'EXPAND PRIVATE PILOT':'HOLD'};
}
if(process.argv.includes('--self-test')){
  const rows=Array.from({length:20},(_,i)=>(i%2?'A':'B')+',60,1,30,1,2,0').join('\n');
  assert.equal(score(rows).decision,'EXPAND PRIVATE PILOT');
  assert.equal(score(rows).medianTimeReductionPct,50);
  assert.equal(score(rows.replaceAll('30,1','30,0')).decision,'HOLD');
  assert.equal(score(rows.replaceAll('A','B')).decision,'HOLD');
  assert.equal(score(rows.replace('2,0','2,1')).decision,'STOP AND INVESTIGATE');
  assert.equal(score(rows.replace('2,0','12,0')).decision,'HOLD');
  assert.throws(()=>score('email,60,1,30,1,2,0'));
  // One rule at a time: each set would pass but for the rule named.
  const set=(n,row)=>Array.from({length:n},(_,i)=>(i%2?'A':'B')+','+row(i)).join('\n');
  const verdict=(n,row)=>score(set(n,row)).decision;
  assert.equal(verdict(18,()=>'60,1,30,1,2,0'),'HOLD');                          // fewer than 20 pairs
  assert.equal(verdict(20,()=>'60,1,43,1,2,0'),'HOLD');                          // under 30% faster
  assert.equal(verdict(20,()=>'60,1,42,1,2,0'),'EXPAND PRIVATE PILOT');          // exactly 30%
  assert.equal(verdict(20,i=>'60,'+(i<14?1:0)+',30,1,2,0'),'HOLD');              // 14 both right
  assert.equal(verdict(20,i=>'60,'+(i<15?1:0)+',30,1,2,0'),'EXPAND PRIVATE PILOT');
  assert.equal(verdict(20,i=>'60,1,30,'+(i<19?1:0)+',2,0'),'HOLD');              // less accurate than usual
  assert.equal(verdict(20,i=>'60,'+(i<17?1:0)+',30,'+(i<17?1:0)+',2,0'),'HOLD'); // under 90% right
  console.log('Handover scoring checks passed');
}else console.log(JSON.stringify(score(readFileSync(0,'utf8')),null,2));
