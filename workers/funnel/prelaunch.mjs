import {stageOf, dayKey, sharedLoggingAt} from './core.mjs';
const DAY=86400000;
export const READ_LIMIT=15000;

// One already-normalized record per household, one entry per Firestore document.
// Event time is editable. These are activity proxies, never verified sessions.
export function impact({now,households},filterConfigured) {
  const out={version:1,filterConfigured,eligible:0,activated:0,shared:0,followup:0,returned:0,pending:0,invalid:0};
  for(const h of households) {
    if(h.isInternal || stageOf(h)!=='baby') continue;
    const t=h.createdAt, age=now-t;
    if(!Number.isFinite(t)||t<=0||age<0){out.invalid++;continue;}
    if(age>30*DAY) continue;
    if(age<7*DAY){out.pending++;continue;}
    out.eligible++;
    const valid=(h.entries||[]).filter(e=>Number.isFinite(e?.time)&&e.time>=t&&e.time<=now);
    const week=valid.filter(e=>e.time<t+7*DAY);
    if(week.length>=3 && new Set(week.map(e=>dayKey(e.time))).size>=2) out.activated++;
    if(sharedLoggingAt({entries:week})) out.shared++;
    if(age>=10*DAY){
      out.followup++;
      if(week.length && valid.some(e=>e.time>=t+7*DAY && e.time<t+10*DAY)) out.returned++;
    }
  }
  return out;
}
export function lines(m) {
  if(!m) return ['Prelaunch measurement unavailable on this snapshot'];
  const rate=(n,d)=>d?n+'/'+d+' ('+Math.round(100*n/d)+'%)':'no eligible families';
  return ['Baby households by current stage, up to 30 days old. Activity dates, not opens.',
    'Week 1 routine: '+rate(m.activated,m.eligible)+' | Two authors on one UTC day: '+rate(m.shared,m.eligible),
    'Week 1 plus days 7 to 9: '+rate(m.returned,m.followup)+' | Pending week 1: '+m.pending,
    'Internal filter configured: '+(m.filterConfigured?'yes':'NO')+' | Invalid start dates: '+m.invalid];
}
// Evaluate after the first successful daily tick. Never backfill a missing day with zero.
export function health(rows,today){
  const issues=[];
  for(let i=0;i<7;i++){
    const day=dayKey(Date.parse(today+'T00:00:00Z')-i*DAY);
    const row=rows.find(r=>r.day===day);
    if(!row || row.ok!==1){issues.push(day+(row?' failed':' missing'));continue;}
    if(!Number.isInteger(row.reads)||row.reads<1||row.reads>=0.8*READ_LIMIT) issues.push(day+' read count missing or near limit');
  }
  const row=rows.find(r=>r.day===today&&r.ok===1);
  if(row){
    let m;
    try{m=(typeof row.body==='string'?JSON.parse(row.body):row.body)?.impact;}catch{}
    if(m?.version!==1) issues.push('Impact snapshot missing or obsolete');
    else {
      if(m.filterConfigured!==true) issues.push('Internal exclusions unset');
      if(m.invalid!==0||['eligible','activated','shared','followup','returned','pending'].some(k=>!Number.isSafeInteger(m[k])||m[k]<0)
       ||m.activated>m.eligible||m.shared>m.eligible||m.followup>m.eligible||m.returned>m.followup) issues.push('Invalid cohort counts or start dates');
    }
  }
  return issues;
}
