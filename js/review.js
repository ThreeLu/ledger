// 财务复盘与账本规则。网络和模型调用由页面负责。
import { addDays, balance, budgetAt, category, claimStatus, closedPeriods, cny,
  isLump, isUsd, partial, periodFor, periodStats, savingsMap, specialSpent, upcoming, wishFunds } from './money.js';
import { monthForecast } from './forecast.js';
import { weekOf } from './summary.js';

const round = n => Math.round(n * 100) / 100;
const sum = xs => round(xs.reduce((a,b) => a+b, 0));
export const activeProjects = d => d.goals.filter(g => !g.status && g.earmarked && g.topUpAccount);
export function projects(d, day, rate) {
  return activeProjects(d).map(g => {
    const acc = g.topUpAccount;
    const fx = isUsd(d, acc) ? rate : 1;
    const platform = balance(d, acc, day);
    const spent = specialSpent(d, g.id, day);
    const left = Math.max(0, round(g.target - spent));
    const consumed = sum(d.tx.filter(t => t.special === g.id && t.type === 'expense' && t.date <= day).map(cny));
    const prior = sum(d.tx.filter(t=>t.special===g.id && t.type==='advance' && t.date<=day).map(cny));
    const pending = sum(d.claims.filter(c => c.topUpGoal === g.id && c.status !== 'settled')
      .map(c => Math.max(0, claimStatus(d,c.id).pending)));
    const charges = upcoming(d, day, 31).filter(x => x.r.account === acc && x.r.prepaidGoal === g.id);
    const need = round(Math.max(0, sum(charges.map(x => Number(x.r.amount))) - platform) * fx);
    return { id:g.id, name:g.name, platform, currency:isUsd(d,acc)?'USD':'CNY', left, spent, consumed,
      pending, prior, next:charges[0]?.date, need, gap:round(Math.max(0, need-left)) };
  });
}

// 只关联已存在的入账。未结清垫付要先用「报销到账」归还，余款才能作为下一批。
export function renewProject(d, goal, income, day) {
  const g = activeProjects(d).find(x => x.id === goal);
  const t = d.tx.find(x => x.id === income);
  if (!g || !t || t.incomeSource || t.type !== 'income' || !(cny(t)>0) || t.date > day || t.date <= g.createdAt ||
      t.date <= (g.lastFunding || '') || t.fundingGoal || t.category === 'i-job' || t.category === 'i-med')
    throw new Error('请选择上一批之后、尚未关联的经费入账');
  if (projects(d,day,d.settings.usdRate).find(x=>x.id===goal).pending)
    throw new Error('先到垫付报销结清项目垫付，再关联余款');
  const used = specialSpent(d,goal,t.date);
  const released = Math.max(0,round(g.target-used));
  (g.batches ||= []).push({date:t.date, income, released, previous:g.target, amount:cny(t), oneOff:!!t.oneOff});
  g.target = round(used+cny(t));
  g.lastFunding = t.date;
  t.oneOff = true;
  t.fundingGoal = g.id;
  return released;
}

export function unlinkLatest(d,goal) {
  const g=activeProjects(d).find(x=>x.id===goal);
  const batch=g?.batches?.at(-1);
  if(!batch)throw new Error('没有可解除的批次');
  if(d.tx.some(t=>t.date>batch.date && (t.topUp?.goal===goal || (t.special===goal&&!t.prepaid))))
    throw new Error('此批次后已有资金使用，请先核对相关流水。');
  const t=d.tx.find(x=>x.id===batch.income);
  if(!t)throw new Error('关联入账不存在');
  delete t.fundingGoal;
  t.oneOff=batch.oneOff;
  g.target=batch.previous;
  g.batches.pop();
  g.lastFunding=g.batches.at(-1)?.date||'';
}

// 按当时已经存下的预测核对，旧账用截断历史单独回放，不混在实测中。
export function forecastPoint(d, day) {
  const p = periodFor(d, day);
  const copy = {...d, budget:budgetAt(d,day), tx:d.tx.filter(t => t.date <= day &&
    (typeof t.createdAt!=="string" || t.createdAt.slice(0,10) <= day))};
  const {median,lo,hi,pOver,budget} = monthForecast(copy,day,{paths:800});
  return {day,start:p.start,end:p.end,median,lo,hi,pOver,budget};
}
export function backtest(d, day) {
  const rows = closedPeriods(d,day).filter(p=>!partial(d,p).isPartial).slice(-12).reverse().map(p=>{
    const saved = d.forecastPoints?.[p.start];
    const f = saved || forecastPoint(d,addDays(p.start,13));
    const actual = round(periodStats(d,p).living);
    return {...f,actual,live:!!saved,error:round(Math.abs(actual-f.median)),hit:actual>=f.lo&&actual<=f.hi,
      brier:(f.pOver-Number(actual>f.budget+0.005))**2};
  });
  return rows;
}

export function reviewFacts(d,day,rate) {
  const m = savingsMap(d,day,rate);
  const funds = projects(d,day,rate);
  const earmarked = sum(m.specials.filter(x=>x.earmarked).map(x=>x.target));
  const liquid = sum(d.accounts.filter(a=>a.currency==='CNY'&&!d.cashExcluded?.includes(a.id)&&!a.restricted&&!funds.some(f=>d.goals.find(g=>g.id===f.id).topUpAccount===a.id))
    .map(a=>balance(d,a.id,day)));
  const cash = round(liquid-earmarked-m.iOwe);
  const periods = [...closedPeriods(d,day).slice(-12),periodFor(d,day)].map(p=>{
    const end = p.end < day ? p.end : day;
    const st = periodStats(d,{...p,end});
    return {start:p.start,end,partial:partial(d,p).isPartial||end<p.end,income:round(st.income),
      oneOff:sum(st.tx.filter(t=>isLump(d,t)).map(cny)),living:round(st.living),spent:round(st.total),
      planSaved:st.planSaved,food:round(st.spent.food)};
  });
  const weeks = [0,1].map(i=>{
    const end = addDays(day,-1-7*i), start=addDays(end,-6);
    const st=periodStats(d,{start,end});
    return {start,end,food:round(st.spent.food),living:round(st.living),days:new Set(st.tx.filter(t=>t.type==='expense').map(t=>t.date)).size};
  });
  const alerts = funds.filter(x=>x.gap>0||x.pending>0).map(x=>x.name+'有待补充值或未收回垫付');
  if (weeks.every(x=>x.days>=5)&&weeks[1].food>0&&weeks[0].food<weeks[1].food*0.65)
    alerts.push('近七天吃饭支出比前七天低至少 35%，先核对漏记、出行或就餐变化');
  if (m.emergency.have<m.emergency.target || cash<m.emergency.target)
    alerts.push('应急保障需要核对');
  return {day,cash,earmarked,emergency:m.emergency,medical:m.medical,receivable:m.toMe,debt:m.iOwe,wallet:m.wish.total,periods,weeks,funds,alerts,
    goals:m.specials.map(x=>({name:x.name,due:x.by,target:x.target,allocated:x.have,planned:x.planned})),
    insurance:d.safety || null};
}

export function reviewKey(d,day,rate) {
  const facts=reviewFacts(d,day,rate);
  return [weekOf(day).start,periodFor(d,day).start,...facts.alerts].join('|');
}

export function safetyCases(facts,inputs) {
  return (inputs?.cities || []).filter(c=>c.monthly>0).map(c=>{
    const required=round(c.monthly*12+inputs.annual+inputs.shock);
    return {name:c.name,required,margin:round(facts.cash-required),
      months:Math.max(0,Math.floor((facts.cash-inputs.annual-inputs.shock)/c.monthly))};
  });
}

// 明确选择字段，忽略生活小记、附件、联系人、位置和凭据。
export function lifeSignals(life,day) {
  return Object.entries(life?.days || {}).filter(([k])=>k<=day&&k>=addDays(day,-27))
    .map(([date,x])=>({date,...Object.fromEntries(['mood','energy','stress'].filter(k=>Number.isFinite(x[k])).map(k=>[k,x[k]]))}))
    .filter(x=>Object.keys(x).length>1);
}
const safeText=value=>String(value||'').replace(/(?:sk-|ghp_|github_pat_|Bearer\s+)\S+|\d{11,}|[\w.+-]+@[\w.-]+/gi,'[隐去]').slice(0,80);
export function detailPacket(d,day,rate,life) {
  const facts=reviewFacts(d,day,rate);
  const tx=d.tx.filter(t=>t.date<=day&&t.date>=addDays(day,-89)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,300);
  const history=Object.values(d.forecastPoints||{}).filter(p=>p.end<day).slice(-6)
    .map(p=>({start:p.start,forecast:p.median,actual:round(periodStats(d,p).living)}));
  const budget=budgetAt(d,day);
  return JSON.stringify({facts,budget,history, scenarios:safetyCases(facts,d.safety),
    recent:tx.map(t=>[t.date,t.type,round(cny(t)),category(d,t.category)?.name||'',safeText(t.what||t.incomeSource),
      safeText(t.note),!!t.special]),
    lifestyle:life ? lifeSignals(life,day) : null,
    memory:(d.financeMemory||[]).filter(x=>!x.paused&&x.text).slice(-30).map(({day,kind,text})=>({day,kind,text})),
    decisions:(d.decisions||[]).slice(-20).map(({at,item,price,choice,review})=>({at,item,price,choice,review})),
    past:(d.financeReviews||[]).filter(x=>x.text).slice(-3).map(x=>[x.day,x.text])});
}

export function closeRates(d,day) {
  if (!d.walletFrom) return;
  const rates=d.rewardRates ||= {};
  for (const x of wishFunds(d,day).log) if(x.p.end>=d.walletFrom) rates[x.p.start] ??= x.share;
}

// 导入只接受偏好白名单，绝不从文件开启外部服务或改写余额。
export function applyPreferences(d,p,day,rate) {
  if (p?.version!==1 || !Array.isArray(p.memory) || p.memory.length>20 ||
      p.memory.some(x=>typeof x!=='string'||!x.trim()||x.length>600)) throw new Error('请检查偏好文件格式');
  if (d.preferenceImport) throw new Error('这个账本已经导入过偏好，后续可直接更正记忆。');
  const matches=p.income && d.tx.filter(t=>t.type==='income' && t.date===p.income.date && cny(t)===p.income.amount &&
      t.note===p.income.note && !t.fundingGoal && !['i-job','i-med'].includes(t.category));
  if(p.cities && (!Array.isArray(p.cities)||p.cities.length!==4||p.cities.some(x=>typeof x!=='string'||!x.trim()||x.length>24)))
    throw new Error('请检查城市列表');
  const report=["将以下偏好写入私人账本：",...p.memory,"", '合并心愿余额，启用动态分配','加入 '+p.memory.length+' 条个人偏好'];
  if(matches?.length===1) {
    matches[0].oneOff=true;
    matches[0].incomeSource=String(p.income.source||'').slice(0,60);
    report.push(matches[0].date+' 的 '+cny(matches[0])+' 元标为一次性收入，保留原用途');
  } else if(p.income)report.push('未唯一匹配入账，跳过收入调整');
  if(typeof p.excludeAccount==='string'){
    const excluded=d.accounts.filter(a=>a.name===p.excludeAccount);
    if(excluded.length===1){
      d.cashExcluded=[...new Set([...(d.cashExcluded||[]),excluded[0].id])];
      report.push(excluded[0].name+' 不计入可动用现金');
    }
  }
  const goals=p.gradualGoal && savingsMap({...d,walletFrom:d.walletFrom||day},day,rate).specials.filter(x=>x.name===p.gradualGoal &&
    x.kind==='goal' && !x.earmarked && !x.yearly && x.by>day);
  if(goals?.length===1) {
    const x=goals[0];
    (d.gradual ||= {})[x.id] ||= {from:day,base:x.have+x.spent};
    report.push(x.name+' 保留现有进度，之后逐日预留');
  } else if(p.gradualGoal)report.push('未唯一匹配专项，跳过进度调整');
  d.walletFrom ||= day;
  if(p.cities&&!d.safety)d.safety={annual:0,shock:0,cities:p.cities.map(name=>({name,monthly:0}))};
  for(const [i,text] of p.memory.entries())(d.financeMemory ||= []).push({id:'pref-'+day+'-'+i,kind:'偏好',source:'本人导入',text,day});
  d.preferenceImport=day;
  return report;
}
