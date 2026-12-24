import { h } from './util.js';
import { isLump, cny, savingsMap, rewardRate } from './money.js';
import { unlinkLatest, applyPreferences, backtest, reviewFacts, safetyCases, renewProject } from './review.js';

const line = text => h('p',{class:'muted small'},text);
const btn = (name,onclick,style='secondary') => h('button',{type:'button',class:style,onclick},name);
const card = (title,...body) => h('section',{class:'card'},h('h3',{},title),...body);
const fold = (title,...body) => h('details',{class:'card'},h('summary',{},title),...body);
const field = (label,value='') => h('label',{},label,h('input',{'aria-label':label,inputmode:'decimal',value}));
const item = (label,value) => h('div',{class:'review-pair'},h('span',{},label),h('b',{},value));
const pct = n => Math.round(100*n)+'%';

export function reviewView({d,day,rate,exact,head,commit,run,busy,error,id,toast}) {
  const facts=reviewFacts(d,day,rate);
  const map=savingsMap(d,day,rate);
  const live=d.settings.deepReview;
  const reports=[...(d.financeReviews||[])].reverse();
  const records=[...(d.financeMemory||[])].reverse();
  const review=reports[0];
  const points=backtest(d,day);
  const real=points.filter(x=>x.live);
  const editor=(previous=null, idea='')=>{
    const input=h('textarea',{rows:4,maxlength:600,'aria-label':'记忆内容',value:previous?.text||idea});
    const kind=h('select',{'aria-label':'记忆类型'},['偏好','事实','决定','待验证'].map(x=>h('option',{selected:x===(previous?.kind||(idea?'待验证':'偏好'))},x)));
    return h('div',{class:'form'},kind,input,btn('保存记忆',()=>{
      if(!input.value.trim()) return toast('请先填写内容','error');
      commit('更新财务记忆',data=>{
        const entry={id:previous?.id||id('memory'),kind:kind.value,day,text:input.value.trim(),source:previous?.source||(idea?'AI 建议':'本人')};
        if(previous) Object.assign(data.financeMemory.find(x=>x.id===previous.id),entry);
        else (data.financeMemory ||= []).push(entry);
      });
    }));
  };
  const reportBox = r=>h('div',{},line(r.day+' · '+r.sources),h('p',{class:'review-text'},r.text),
    r.idea ? fold('核对并保存这条推测',editor(null,r.idea)) : null,
    btn('删除复盘',()=>commit('删除财务复盘',data=>{data.financeReviews=data.financeReviews.filter(x=>x.id!==r.id);},true),'link'));
  const upload=h('input',{type:'file',accept:'.json,application/json','aria-label':'私人偏好文件',onchange:async e=>{
    const file=e.target.files[0];
    e.target.value='';
    if(!file)return;
    try{
      if(file.size>50000)throw new Error('请选择财务偏好小文件，不要上传整本账。');
      const prefs=JSON.parse(await file.text());
      const changes=applyPreferences(structuredClone(d),prefs,day,rate);
      if(confirm([...changes,'不会自动开启 AI。确认导入到当前私人账本？'].join('\n')))
        await commit('导入财务偏好',data=>{applyPreferences(data,prefs,day,rate);},true);
    }catch(err){toast(err.message,'error');}
  }});
  const inputs = d.safety || {};
  const annual=field('未来一年额外必要支出',inputs.annual??0),shock=field('假设突发支出',inputs.shock??0);
  const cityNames=Array.from({length:4},(_,i)=>h('input',{'aria-label':'城市 '+(i+1),maxlength:24,value:inputs.cities?.[i]?.name||'城市 '+(i+1)}));
  const cities=cityNames.map((el,i)=>field(el.value+'每月必要开销',inputs.cities?.[i]?.monthly||''));
  const cases=safetyCases(facts,inputs);
  const income=d.tx.filter(t=>t.type==='income'&&t.date<=day&&!t.fundingGoal).sort((a,b)=>b.date.localeCompare(a.date));
  const incomeLabel=t=>t.date+' · '+exact(cny(t))+' '+[t.incomeSource,t.note].filter(Boolean).join(' · ');
  const share=rewardRate(d,day,map.wish.total);
  const last=map.wish.log.at(-1);
  return h('div',{class:'review-page'},head,
    !d.preferenceImport?fold('导入私人偏好',line('选择本机的财务偏好 JSON，先预览变更。个人信息只存到私人账本。'),upload):null,
    card('个人现金',h('div',{class:'review-figure'},exact(facts.cash)),
      line('人民币非受限余额扣除欠款和专款。含已预留的生活费、专项和家庭存款，不能全部用于购物。'),
      fold('哪些余额不能应急',line('外币、平台专用和受限余额已排除。点击下方普通人民币账户可切换。'),
        d.accounts.filter(a=>a.currency==='CNY'&&!a.restricted&&!d.goals.some(g=>g.earmarked&&g.topUpAccount===a.id)).map(a=>item(a.name,
          btn(d.cashExcluded?.includes(a.id)?'已排除':'已计入',()=>commit('调整可用现金范围',data=>{
            const set=new Set(data.cashExcluded||[]);
            if(set.has(a.id))set.delete(a.id);else set.add(a.id);
            data.cashExcluded=[...set];
          },true),'link')))),
      item('已扣除的专款',exact(facts.earmarked)),item('未计入的待收款',exact(facts.receivable)),
      facts.alerts.map(x=>h('p',{class:'small soon'},x))),
    card('AI 财务复盘',review ? reportBox(review) : line('比较最近两周与预算月的变化，检查过度节省、资金缺口和不合适的规则。'),
      busy ? line('分析中，可以先看其他页面。') : null,error?line(error):null,
      h('div',{class:'actions'},live&&!busy?btn('现在分析',()=>run(true),'primary'):null,
        btn(live?'关闭深度分析':'开启深度分析',async()=>{
          await commit('调整财务分析权限',data=>{data.settings.deepReview=!live;});
          if(!live)run(false);
        })),
      line('开启后，打开账本时按周、换预算月或新风险自动分析。会调用已配置的 AI 服务并产生用量。'),
      fold('使用哪些数据',line('复盘和「买不买」会向 DeepSeek 发送近 90 天最多 300 笔明细（含截短备注）、月汇总、近 28 天心情精力压力评分、物品使用、故事简介、启用的记忆和近期复盘。不读取上锁小记。关闭后恢复原有问答范围。'),
        line('复盘和记忆随私人账本同步。删除会移出当前账本，仓库历史版本仍可能保留。')),
      reports.length>1?fold('以前的复盘',reports.slice(1).map(reportBox)):null),
    fold('长期记忆 · '+records.filter(x=>!x.paused).length+' 条启用',
      line('AI 推测经你核对后才加入。最近 30 条启用的记忆参与分析。'),
      fold('添加记忆',editor()),records.map(r=>h('div',{class:'review-entry'},line([r.kind,r.day,r.source,r.paused?'已停用':''].filter(Boolean).join(' · ')),
        h('p',{},r.text),h('div',{class:'actions'},btn(r.paused?'恢复':'停用',()=>commit('切换记忆',data=>{data.financeMemory.find(x=>x.id===r.id).paused=!r.paused;})),
        btn('删除',()=>commit('删除财务记忆',data=>{data.financeMemory=data.financeMemory.filter(x=>x.id!==r.id);},true),'link')),fold('更正',editor(r))))),
    facts.funds.map(f=>{
      const g=d.goals.find(x=>x.id===f.id);
      const select=h('select',{'aria-label':'新一批入账'},h('option',{value:''},'选择已记的拨款余款'),
        income.filter(t=>!t.incomeSource&&t.date>(g.lastFunding||g.createdAt||'')&&!['i-med','i-job'].includes(t.category)).map(t=>h('option',{value:t.id},incomeLabel(t))));
      return card(f.name,item('未转出的人民币',exact(f.left)),item('平台余额',exact(f.platform,f.currency==='USD'?'$':'¥')),
        item('已记消费',exact(f.consumed)),f.prior?item('另有前期垫付记录',exact(f.prior)):null,item('个人未收回垫付',exact(f.pending)),
        f.next?line('未来 31 天首笔在 '+f.next+'，合计需补充约 '+exact(f.need)+'，专项外还差 '+exact(f.gap)+'。'):line('未来 31 天没有登记的扣费。'),
        line('平台充值只减少人民币余额，实际扣款计消费。已有未结清垫付时，先核对再继续垫付。'),
        fold('更换经费批次',line('先结清垫付，再选择剩余拨款。上一批未转出的人民币解除专用，平台余额继续专用。原入账标为一次性，不重复记收入。'),
          select,btn('关联拨款',()=>{if(select.value&&confirm('确认使用这笔入账并释放上一批当日结余？'))commit('关联新拨款',data=>{renewProject(data,f.id,select.value,day);},true);}),
          g.batches?.length?btn('解除最近一批关联',()=>commit('解除拨款关联',data=>unlinkLatest(data,g.id),true),'link'):null,
          (g.batches||[]).map(b=>line(b.date+' · 到账 '+exact(b.amount)+' · 释放 '+exact(b.released)))));
    }),
    fold('一年无收入测算',line('每座城市填写含独立租房、水电、吃饭、交通和保险的月开销。额外支出只填尚未包含的金额，如学费、搬家和设备。科研续费另算。'),
      cases.map(x=>item(x.name+' · 可维持约 '+x.months+' 个月',(x.margin<0?'差 ':'余 ')+exact(Math.abs(x.margin)))),
      item('一年保障下的每月开销上限',exact(Math.max(0,Math.floor((facts.cash-(inputs.annual||0)-(inputs.shock||0))/12)))),
      line('按个人现金扣除全部额外和突发支出后计算。毕业过渡金和家庭存款已包含在现金里，先用过渡金。未填城市不估算。'),
      h('div',{class:'form'},cities.map((c,i)=>[cityNames[i],c]),annual,shock,btn('保存测算',()=>{
        const values=[...cities,annual,shock].map(e=>Number(e.querySelector('input').value));
        if(values.some(n=>!Number.isFinite(n)||n<0))return toast('请输入非负金额','error');
        commit('保存无收入情景',data=>{data.safety={annual:values[4],shock:values[5],cities:cities.map((c,i)=>({name:cityNames[i].value.trim()||'城市 '+(i+1),monthly:values[i]}))};});
      }))),
    fold('预测回测 · '+points.length+' 个月',line('每个完整预算月第 14 天起首次打开时留存预测。历史回放截断日期后的流水，沿用现有分类，可能受补记影响。仅评估生活费模型。'),
      real.length ? line('实测平均绝对误差 '+exact(real.reduce((s,x)=>s+x.error,0)/real.length)+'，80% 区间命中 '+real.filter(x=>x.hit).length+'/'+real.length+'。超支概率 Brier 分数 '+(real.reduce((s,x)=>s+x.brier,0)/real.length).toFixed(3)+'，越低越好。'):line('目前还没有到期的实测预测。'),
      points.map(x=>h('div',{class:'review-entry'},item(x.day+' · '+(x.live?'实测':'回放'),'误差 '+exact(x.error)),line('预测 '+exact(x.median)+'，实际 '+exact(x.actual)+'，80% 区间 '+exact(x.lo)+' 至 '+exact(x.hi))))),
    fold('资金分配规则',line('统一心愿钱包，月末超支先扣钱包，不降低下月预算。应收款和专用平台余额不参与存款分配。'),
      line('扣除欠款、钱包、家庭封存、应急和医疗目标、专款及 90 天内专项后，现金不足时结余全部存下，余量不足两个月预算时分 10% 进钱包，其他情况分 20%。兼职沿用原比例。'),
      d.walletFrom?[line('已于 '+d.walletFrom+' 启用。按今天情况估计，月末结余的 '+pct(share)+' 进钱包。'),
        last&&last.p.end>=d.walletFrom?line('上月钱包净变化 '+exact(last.change)):null]:
        btn('启用统一钱包与现金分配',()=>{if(confirm('合并已攒的心愿余额并从本预算月末执行动态分配？历史月份保留。'))commit('启用统一钱包',data=>{data.walletFrom ||= day;});}),
      line('按日逐步预留的专项保留现有进度，未到期的部分以后再攒。'),
      map.specials.filter(x=>x.kind==='goal'&&!x.earmarked&&!x.yearly&&x.by>day).map(x=>item(x.name,btn(d.gradual?.[x.id]?'恢复优先存满':'逐步预留',()=>commit('调整专项进度',data=>{
        data.gradual ||= {};
        if(data.gradual[x.id])delete data.gradual[x.id];
        else data.gradual[x.id]={from:day,base:x.have+x.spent};
      }),'link')))),
    fold('区分一次性收入',line('只调整收入统计，不改余额和资金用途。再次点击可恢复。'),
      income.filter(t=>!isLump(d,{...t,oneOff:false})&&!['i-job','i-med'].includes(t.category)).slice(0,40).map(t=>
        item(incomeLabel(t),btn(t.oneOff?'恢复常规':'标为一次性',()=>commit('调整收入口径',data=>{data.tx.find(x=>x.id===t.id).oneOff=!t.oneOff;},true),'link')))));
}
