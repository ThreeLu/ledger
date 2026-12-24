// 记账的计算：余额、预算月、预算进度、健康指标。都是纯函数，不碰网络和页面。
//
// 几条约定（和「花钱方式」页面写的一致）：
// - 转账（自己的账户之间倒钱）不算收入也不算花销，只改两边余额。
// - 美元账户（Apple ID）的金额按美元记；花销同时存一个人民币金额 cny（记账当时的汇率），统计都用人民币。
// - 预算月从每月 periodStartDay 号开始（可以和发钱的日子对齐）。
// - 「不占预算」组（手续费等）算花销、影响存钱，但不占吃饭 / 日常 / 自由钱 / 形象 / 订阅的预算。

import { holidayAround, nextHoliday, nextLunar } from './cal.js';
import { FAVOR_BIG } from './renqing.js';

export const GROUPS = [
  { id: 'food', name: '吃饭', color: 'var(--g-food)' },
  { id: 'daily', name: '日常', color: 'var(--g-daily)' },
  { id: 'free', name: '自由钱', color: 'var(--accent)' },
  { id: 'look', name: '形象', color: 'var(--g-look)' },
  { id: 'sub', name: '订阅', color: 'var(--g-sub)' },
  { id: 'med', name: '医疗', color: 'var(--g-med)' },
  { id: 'none', name: '不占预算', color: 'var(--g-none)' },
];
export const LIVING = ['food', 'daily', 'free', 'look']; // 每天都在花的几组，「花钱节奏」只看这些（订阅是固定日子扣的）

const C = (id, name, group, sub) => ({ id, name, kind: 'expense', group, ...(sub ? { sub } : {}) });
const I = (id, name) => ({ id, name, kind: 'income' });

// 支出类别：大组（管预算）→ 小组 sub（只是为了好找）→ 类别。改这里，migrate() 会把新类别补进老账本。
export const EXPENSE_CATEGORIES = [
  C('c-breakfast', '早餐', 'food'), C('c-lunch', '午餐', 'food'), C('c-dinner', '晚餐', 'food'), C('c-latenight', '夜宵', 'food'),
  C('c-snack', '零食', 'food'), C('c-drink', '饮料奶茶', 'food'), C('c-fruit', '水果', 'food'),
  C('c-takeout', '外卖', 'food'), C('c-eatout', '出去吃', 'food'),
  C('c-toiletry', '洗护用品', 'daily', '日用消耗'), C('c-tissue', '纸巾清洁', 'daily', '日用消耗'), C('c-care', '个人护理', 'daily', '日用消耗'),
  C('c-storage', '收纳整理', 'daily', '家居用品'), C('c-bedding', '床品', 'daily', '家居用品'), C('c-dorm', '宿舍小物件', 'daily', '家居用品'),
  C('c-device', '数码设备', 'daily', '数码'),
  C('c-stationery', '文具', 'daily', '耗材'), C('c-print', '打印复印', 'daily', '耗材'), C('c-gadget', '电子耗材', 'daily', '耗材'),
  C('c-books', '书籍资料', 'daily', '学习'), C('c-exam', '考试报名', 'daily', '学习'), C('c-course', '课程', 'daily', '学习'),
  C('c-bus', '公交地铁', 'daily', '交通'), C('c-taxi', '打车', 'daily', '交通'), C('c-bike', '共享单车', 'daily', '交通'), C('c-ebike', '电动车充电费', 'daily', '交通'), C('c-train', '火车飞机', 'daily', '交通'),
  C('c-clothes', '衣服', 'daily', '穿着'), C('c-shoes', '鞋子', 'daily', '穿着'), C('c-accessory', '配饰', 'daily', '穿着'),
  C('c-hair', '理发', 'daily', '生活服务'), C('c-bath', '洗澡水费', 'daily', '生活服务'), C('c-laundry', '洗衣机', 'daily', '生活服务'), C('c-express', '快递', 'daily', '生活服务'),
  C('c-social', '聚餐请客', 'daily', '人情社交'), C('c-gift', '礼物', 'daily', '人情社交'), C('c-hongbao', '红包', 'daily', '人情社交'),
  C('c-doctor', '看病', 'med'), C('c-medical', '买药', 'med'),
  C('c-other', '其他', 'daily', '其他'),
  C('c-skin', '护肤', 'look'), C('c-makeup', '化妆', 'look'), C('c-scent', '香水和打理', 'look'),
  C('c-fun', '娱乐', 'free'), C('c-hobby', '爱好', 'free'), C('c-like', '喜欢的小东西', 'free'),
  C('c-ai', 'AI 订阅', 'sub'), C('c-soft', '软件订阅', 'sub'), C('c-member', '会员', 'sub'),
  C('c-special', '专项', 'none'), C('c-fee', '手续费', 'none'), C('c-trip', '出差自付', 'none'), C('c-wish', '心愿', 'none'),
];
// 老版本的类别：以前记的账还显示原来的名字，但记新账时不再出现
const RETIRED = { 'c-meal': '三餐', 'c-daily': '日用品', 'c-transport': '交通', 'c-study': '学习' };
export const CATEGORY_VERSION = 7; // 7：增加数码设备； 6：交通里加「电动车充电费」（2026-10-25）；3：加了「形象」组（护肤、化妆、香水和打理）；4：看病、买药单独成「医疗」组（从医疗备用金出）；5：加「专项」（学费、住宿费这类从专项里交的钱）

// 第一次使用时的默认账本。这里的代码是公开的，所以只放通用的东西；
// 具体的账户名、收入、固定扣费、规则说明都写在私有仓库的 finance.json 里，在网页上改。
export function defaultData(today) {
  return {
    version: 1,
    openingDate: today,
    settings: {
      periodStartDay: 1, expectedIncome: 0, emergencyFloor: 0, floorAccount: 'a-save', usdRate: 6.8, summerMonths: [],
      sideIncomeSave: null, // 兼职收入存下的比例，比如 0.7
      payNote: '', // 记账时的提醒，比如「支付宝付的钱记在哪张卡」
    },
    accounts: [
      { id: 'a-save', name: '存钱卡', currency: 'CNY', opening: 0, note: '收入进这里，平时不动' },
      { id: 'a-live', name: '生活费卡', currency: 'CNY', opening: 0, note: '日常花销从这里出' },
      { id: 'a-wechat', name: '微信', currency: 'CNY', opening: 0, note: '' },
      { id: 'a-campus', name: '校园卡', currency: 'CNY', opening: 0, note: '' },
    ],
    categoryVersion: CATEGORY_VERSION,
    categories: [
      ...EXPENSE_CATEGORIES.map((c) => ({ ...c })),
      I('i-salary', '生活费'), I('i-job', '兼职'), I('i-tax', '个税退税'), I('i-gift', '收到的红包礼金'), I('i-med', '医保报销'), I('i-other', '其他收入'),
    ],
    budget: { food: 1500, daily: 600, free: 300, sub: 0 },
    notes: {}, // 预算每组的说明（「花钱方式」里显示）
    incomePlan: [], // 每笔固定收入：{ name, amount, when, use }
    // 记转账时的常用路线
    presets: [
      { name: '充值校园卡', from: 'a-live', to: 'a-campus' },
      { name: '存钱卡 → 生活费卡', from: 'a-save', to: 'a-live' },
    ],
    // 固定扣费：{ name, amount, account, category, day（每月几号，到日子自动记）, since } 或 { yearly: 'MM-DD', remindOnly: true }
    recurring: [],
    tx: [],
  };
}

// 旧数据补字段（以后加功能时在这里补，保证老数据能打开）
export function migrate(data) {
  data.settings ||= {};
  data.settings.periodStartDay ||= 1;
  data.settings.emergencyFloor ??= 0;
  data.settings.expectedIncome ??= 0;
  data.settings.usdRate ||= 6.8;
  data.settings.summerMonths ||= [];
  data.notes ||= {};
  data.incomePlan ||= [];
  data.presets ||= [];
  delete data.quick; // 快捷记账 2026-10-25 删了
  data.recurring ||= [];
  data.tx ||= [];
  data.claims ||= []; // 垫付报销：{ id, name, payer, createdAt, status: 'open'|'settled', settledAt, docs: [{ file, name, kind, submitted }] }
  data.people ||= []; // 人情账：{ id, name, archived? }（名单由生活网站「身边的人」管，同一个 id；archived 的不再出现在选人里）
  data.favors ||= []; // 不是钱的人情：{ id, person, dir: 'owe' 我欠他 | 'owed' 他欠我, text, date, createdAt, status: 'open'|'done', doneAt, doneTx?, doneNote?, skip?, plan?,
  //   cost?（他为我花了多少）, estimate?（预计要准备多少）, due?（有日子的，比如婚礼）, kind?: 'date', dateId?（生活网站「重要的日子」来的） }
  data.reconciled ||= {}; // 老的：每个预算月对过账没有 { 预算月开始日: 对账日 }
  // 上次对账是哪天（2026-10-14 起随时对，超过 RECONCILE_DAYS 天提醒）
  data.lastReconciled ||= Object.values(data.reconciled).sort().pop() || '';
  // 类别升级：按 EXPENSE_CATEGORIES 改名、分小组、补新的；老类别藏起来（以前的账照样显示）
  if ((data.categoryVersion || 1) < CATEGORY_VERSION) {
    for (const def of EXPENSE_CATEGORIES) {
      const have = data.categories.find((c) => c.id === def.id);
      if (have) Object.assign(have, { name: def.name, group: def.group, sub: def.sub, hidden: false });
      else data.categories.push({ ...def });
    }
    for (const [id, name] of Object.entries(RETIRED)) {
      const have = data.categories.find((c) => c.id === id);
      if (have) Object.assign(have, { name, hidden: true });
    }
    // 按默认顺序排（早餐、午餐、晚餐……），自己加的类别、收入类别放在后面，顺序不变
    const rank = (c) => { const i = EXPENSE_CATEGORIES.findIndex((x) => x.id === c.id); return i < 0 ? EXPENSE_CATEGORIES.length : i; };
    data.categories = data.categories.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
    data.categoryVersion = CATEGORY_VERSION;
  }
  for (const c of data.categories) if (!c.sub) delete c.sub;
  if (!data.categories.some((c) => c.id === 'i-tax')) {
    const at = data.categories.findIndex((c) => c.id === 'i-other');
    data.categories.splice(at < 0 ? data.categories.length : at, 0, I('i-tax', '个税退税'));
  }
  if (!data.categories.some((c) => c.id === 'i-gift')) {
    const at = data.categories.findIndex((c) => c.id === 'i-other');
    data.categories.splice(at < 0 ? data.categories.length : at, 0, I('i-gift', '收到的红包礼金'));
  }
  if (!data.categories.some((c) => c.id === 'i-med')) {
    const at = data.categories.findIndex((c) => c.id === 'i-other');
    data.categories.splice(at < 0 ? data.categories.length : at, 0, I('i-med', '医保报销'));
  }
  data.taxYears ||= {}; // 个税年度汇算：{ 年份: { done: 日期, refund: 退了多少 } }
  data.todoDone ||= {}; // 要做的事点了「做完了」：{ 指标 key: '预算月开始日|轻重', token: 令牌到期日 }
  data.subReview ||= {}; // 订阅体检：{ last: 上次体检日期, notes: { 订阅 id: 'keep'|'downgrade'|'stop' } }
  // 模拟交易（不是钱，不进任何计算）：simGames [{ id, start, cash, end?, endValue? }]、simTrades [{ id, game, at, date, sym, k, code, name, kind, side, qty, price, fee, rate, cny, reason, hold?, ask: [{ q, a }], look? }]、
  // simWatch [{ id, sym, k, code, name, kind, reason, at, price }]、simReviews [{ id, at, month, from, text }]
  data.simGames ||= [];
  data.simTrades ||= [];
  data.simWatch ||= [];
  data.simReviews ||= [];
  data.goals ||= []; // 专项存款（自己加的）：{ id, name, target, by: 'YYYY-MM-DD', note, status?: 'done'|'cancelled', doneAt? }；记账时 tx.special = id
  data.yearly ||= []; // 每年一次的专项（学费、住宿费……）：{ id, name, amount, category（办完了时先填的类别）, month, day（或 lunar: { m, d } 按农历）, skip: [不用交的年份], note }；到时候自动生成一个专项（goals 里带 yearly / yearlyYear）
  data.family ||= { sealed: 0, log: [] }; // 家庭存款：已经封存了多少（一万一万地封），log: [{ date, amount }]
  data.settings.medTarget ??= 1000; // 医疗备用金
  data.milestones ||= {}; // 里程碑：{ reached: { key: { at, text } }, seen: { key: true } }
  data.milestones.reached ||= {};
  data.letters ||= {}; // 月度小信：{ 预算月开始日: { at, text } }
  data.payday ||= {}; // 发钱日卡片：{ 预算月开始日: { later: { 收入计划序号: 再问的日期 }, noTransfer: true } }
  // 心愿单
  data.wishCart ||= []; // 预下单：[{ id: 心愿 id, price?: 改过的价格（只用来算账，买了按它记） }]
  data.wishes ||= []; // { id, name, price, want: bit|nice|want|very|most, kind: ""|need|grow|joy|feel|gift, reason, link, createdAt, status: 'open'|'bought'|'dropped', targetDate, boughtAt, boughtPrice }
  data.wishTrail ||= []; // 删掉 / 放回来的大额心愿当初攒钱的经过：[{ id, price, saveStart, droppedAt }]，没有名字，只让心愿基金的数不变
  data.settings.wishBigFrom ??= 300; // 多少钱以上算大额心愿
  data.settings.coolDays ??= 3; // 新心愿冷静几天
  return data;
}

// ---------- 日期 ----------

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
export const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate(); // m 从 0 开始

// 某天所在的预算月：从 startDay 号到下个月 startDay-1 号
export function periodOf(day, startDay = 15) {
  const d = parseYmd(day);
  let y = d.getFullYear();
  let m = d.getMonth();
  if (d.getDate() < startDay) { m -= 1; if (m < 0) { m = 11; y -= 1; } }
  const start = new Date(y, m, Math.min(startDay, lastDay(y, m)));
  const ny = m === 11 ? y + 1 : y;
  const nm = (m + 1) % 12;
  const next = new Date(ny, nm, Math.min(startDay, lastDay(ny, nm)));
  const end = new Date(next); end.setDate(end.getDate() - 1);
  const s = ymd(start);
  const e = ymd(end);
  return {
    start: s, end: e, next: ymd(next),
    days: daysBetween(s, e) + 1,
    dayIndex: Math.min(daysBetween(s, e) + 1, Math.max(1, daysBetween(s, day) + 1)), // 今天是第几天
    label: `${start.getMonth() + 1}月${start.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`,
    // 没有收入的预算月：从 7 月、8 月的发钱日开始的那两个
    summer: false,
    startMonth: start.getMonth() + 1,
  };
}
export function periodFor(data, day) {
  const p = periodOf(day, data.settings.periodStartDay);
  p.summer = (data.settings.summerMonths || []).includes(p.startMonth);
  return p;
}
export const shiftPeriod = (data, p, n) => periodFor(data, n < 0 ? addDays(p.start, -1) : p.next);

// ---------- 余额 ----------

export const account = (data, id) => data.accounts.find((a) => a.id === id);
export const category = (data, id) => data.categories.find((c) => c.id === id);
export const isUsd = (data, id) => account(data, id)?.currency === 'USD';

// 这笔账让某个账户变了多少（账户本身的币种）。
// 钱的进出和「算不算花销」是两回事：
//   advance 垫付 / 借给别人：钱出去了，但不是花销（是别人欠我的）
//   repay   报销到账 / 别人还我：钱回来了，但不是收入
//   payback 我还别人：钱出去了，不是花销（那笔花销在别人替我付的时候已经算过）
//   expense 没有 account、有 person：别人替我付的，算我的花销，但我的账户没动
//   writeoff 垫付结清时报不回的部分：算花销（出差自付），账户不动（钱早就在垫付时出去了）
export function delta(tx, accountId) {
  let d = 0;
  if (tx.account && tx.account === accountId) {
    if (tx.type === 'income' || tx.type === 'repay') d += tx.amount;
    else if (tx.type === 'expense' || tx.type === 'transfer' || tx.type === 'advance' || tx.type === 'payback') d -= tx.amount;
    else if (tx.type === 'adjust') d += tx.amount; // 校准：正负都有
  }
  if (tx.type === 'transfer' && tx.to === accountId) d += tx.toAmount ?? tx.amount;
  return d;
}

export function balance(data, accountId, upTo = null) {
  const a = account(data, accountId);
  let b = upTo && a?.openedOn > upTo ? 0 : Number(a?.opening) || 0;
  for (const t of data.tx) if (!upTo || t.date <= upTo) b += delta(t, accountId);
  return Math.round(b * 100) / 100;
}

// 总资产（人民币）：美元按当前汇率折算
export function totalAssets(data, rate = data.settings.usdRate, upTo = null) {
  return data.accounts.reduce((s, a) => s + balance(data, a.id, upTo) * (a.currency === 'USD' ? rate : 1), 0);
}

// 一笔花销 / 收入的人民币金额
export const cny = (t) => t.cny ?? t.amount;
// 一次性的钱（收入类别带 lump，比如一年发一次、不一定发的补助，2026-10-14 用户定的）：就当没有——
// 不算每个月的收入和存钱，不分给心愿基金，直接进存款（按顺序补到最需要的地方）
export const isLump = (data, t) => t.type === 'income' && (t.oneOff === true || Boolean(data.categories?.find((c) => c.id === t.category)?.lump));

// ---------- 预算月统计 ----------

// 这一笔算在哪个组：记在专项里的、还大额人情的不占预算（从专项存款出）
export const bigFavorOf = (data, t) => {
  const f = t.favor && data.favors?.find((x) => x.id === t.favor);
  return f && f.dir === 'owe' && Number(f.estimate) >= FAVOR_BIG ? f : null;
};
export function txGroup(data, t) {
  if (t.type === 'adjust') return 'none';
  if (t.type === 'expense' && (t.special || t.wishFund || bigFavorOf(data, t))) return 'none';
  return category(data, t.category)?.group || 'daily';
}
// 对账只校准余额。历史差额即使带有 spend，也不当作消费。
export function spendOf(data, t) {
  return t.type === 'expense' || t.type === 'writeoff' ? cny(t) : 0;
}
// 用以前留好的钱花的（专项、大额人情、心愿）：判断「这个月存钱达标没有」时不算（2026-10-08 用户选的）
// wishFund：记账时勾了「用心愿基金的钱」的（2026-10-14 用户要的，小东西不用先放进心愿单），类别照常，从心愿基金能随便用的出
export const isFromSaved = (data, t) => t.type === 'expense' && (Boolean(t.special) || Boolean(t.wishFund) || Boolean(bigFavorOf(data, t)) || t.category === 'c-wish');

export const savedFromIncome = (income, total, fromSaved) => r2(income - total + fromSaved);

export function periodStats(data, p) {
  const inP = data.tx.filter((t) => t.date >= p.start && t.date <= p.end);
  const spent = Object.fromEntries(GROUPS.map((g) => [g.id, 0]));
  const byCat = {};
  let income = 0;
  let fromSaved = 0;
  for (const t of inP) {
    const v = spendOf(data, t);
    if (v) {
      spent[txGroup(data, t)] += v;
      const c = t.category;
      byCat[c] = (byCat[c] || 0) + v;
      if (isFromSaved(data, t)) fromSaved += v;
    } else if (t.type === 'income' && !isLump(data, t)) income += cny(t);
  }
  const total = Object.values(spent).reduce((a, b) => a + b, 0);
  const living = LIVING.reduce((s, g) => s + spent[g], 0);
  // saved：真实存下的；planSaved：判断存钱达标用的（以前留好的钱花的不算）
  return { tx: inP, spent, byCat, income, total, living, saved: income - total, fromSaved, planSaved: savedFromIncome(income, total, fromSaved) };
}

// 不占预算的花销按来源分：心愿基金、专项、人情，其余按类别名（手续费、出差自付……），多的在前
export function noneParts(data, txs) {
  const out = {};
  for (const t of txs) {
    const v = spendOf(data, t);
    if (!v || txGroup(data, t) !== 'none') continue;
    const name = t.wishFund || t.category === 'c-wish' ? '心愿基金' : t.special ? '专项' : bigFavorOf(data, t) ? '人情'
      : t.type === 'writeoff' ? '出差自付' : category(data, t.category)?.name || '其他';
    out[name] = (out[name] || 0) + v;
  }
  return Object.entries(out).map(([name, v]) => ({ name, v })).sort((a, b) => b.v - a.v);
}
// 一句话：「另有 ¥406 是心愿基金的钱，不占预算」/「另有 ¥500 不占预算：心愿基金 ¥406、手续费 ¥94」
export function noneLine(parts) {
  const all = parts.reduce((s, x) => s + x.v, 0);
  if (all < 1) return '';
  if (parts.length === 1) return `另有 ${money(all)} 是${parts[0].name}的钱，不占预算`;
  return `另有 ${money(all)} 不占预算：${parts.map((x) => `${x.name} ${money(x.v)}`).join('、')}`;
}

// 不占预算拆成两块（2026-10-26 用户要的）：用存好的（专项、心愿基金、大额人情，以前就留好了）和预算外（手续费、出差自付……）。
// 每块按去处分组，组里是一笔一笔：{ saved: { v, groups }, outside: { v, groups } }，groups = [{ name, v, tx }]，多的在前
export function noneSplit(data, txs) {
  const out = { saved: {}, outside: {} };
  for (const t of txs) {
    const v = spendOf(data, t);
    if (!v || txGroup(data, t) !== 'none') continue;
    const saved = isFromSaved(data, t);
    const name = !saved ? (t.type === 'writeoff' ? '出差自付' : category(data, t.category)?.name || '其他')
      : t.wishFund || t.category === 'c-wish' ? '心愿基金'
      : t.special ? `专项 · ${data.goals?.find((g) => g.id === t.special)?.name || '专项'}`
      : `人情 · ${data.people?.find((x) => x.id === bigFavorOf(data, t).person)?.name || '某人'}`;
    const g = (out[saved ? 'saved' : 'outside'][name] ||= { name, v: 0, tx: [] });
    g.v += v;
    g.tx.push(t);
  }
  const block = (m) => { const groups = Object.values(m).sort((a, b) => b.v - a.v); return { v: groups.reduce((s, g) => s + g.v, 0), groups }; };
  return { saved: block(out.saved), outside: block(out.outside) };
}

export const budgetTotal = (data) => GROUPS.reduce((s, g) => s + (Number(data.budget?.[g.id]) || 0), 0);
export const livingBudget = (data) => LIVING.reduce((s, g) => s + (Number(data.budget?.[g]) || 0), 0);

// ---------- 固定扣费 ----------

// 从 from（含）到 to（含）之间，一个每月扣费该扣的日子
export function chargeDates(r, from, to) {
  const out = [];
  if (r.until && to > r.until) to = r.until;
  if (r.until && r.since && from < r.since) from = r.since;
  if (!r.day || from > to) return out;
  let d = parseYmd(from);
  d.setDate(1);
  while (ymd(d) <= to) {
    const y = d.getFullYear();
    const m = d.getMonth();
    const day = ymd(new Date(y, m, Math.min(r.day, lastDay(y, m))));
    if (day >= from && day <= to) out.push(day);
    d = new Date(y, m + 1, 1);
  }
  return out;
}

// 该自动记、还没记的扣费（since 之后、lastPosted 之后、今天及以前）
export function duePostings(data, today) {
  const out = [];
  for (const r of [...data.recurring, ...(data.prepaidPlans || [])]) {
    if (r.remindOnly || !r.day || !r.account) continue;
    const from = r.lastPosted ? addDays(r.lastPosted, 1) : r.since || today;
    for (const date of chargeDates(r, from, today)) {
      const goal = r.topUpDay ? `y-${r.id}-${date.slice(0, 4)}` : r.prepaidGoal;
      out.push({ r, date, ...(goal ? { prepaidGoal: goal } : {}) });
    }
  }
  return out;
}

// 首页「即将扣款」只看接下来 14 天（2026-10-25 用户定）
export const CHARGE_DAYS = 14;

// 接下来 days 天要扣的钱
export function upcoming(data, today, days = 35) {
  const to = addDays(today, days);
  const out = [];
  for (const r of data.recurring) {
    if (r.day) {
      for (const date of chargeDates(r, addDays(today, 1), to)) out.push({ r, date });
    } else if (r.yearly) {
      for (const y of [Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1]) {
        const date = `${y}-${r.yearly}`;
        if (date > today && date <= addDays(today, 40)) out.push({ r, date }); // 年费提前 40 天说
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- 垫付报销、人情账 ----------

// 先进先出：一串 +/- 的变动，算出还剩多少、最早没结清的那笔是哪天（用来提醒「拖了多久」）
function fifo(events) {
  const lots = [];
  for (const e of events.sort((a, b) => a.date.localeCompare(b.date))) {
    let amt = e.amount;
    while (amt !== 0 && lots.length && Math.sign(lots[0].amount) !== Math.sign(amt)) {
      const use = Math.min(Math.abs(amt), Math.abs(lots[0].amount)) * Math.sign(amt);
      lots[0].amount += use;
      amt -= use;
      if (Math.abs(lots[0].amount) < 0.005) lots.shift();
    }
    if (Math.abs(amt) >= 0.005) lots.push({ date: e.date, amount: amt });
  }
  const net = Math.round(lots.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  return { net, since: lots[0]?.date || null };
}

// 一件垫付的事：垫了多少、报回多少、还差多少
export function claimStatus(data, claimId) {
  const tx = data.tx.filter((t) => t.claim === claimId);
  const advanceOf = (t) => t.topUp?.advanced ?? (t.type === 'advance' ? cny(t) : 0);
  const advanced = tx.reduce((s, t) => s + advanceOf(t), 0);
  const repaid = tx.filter((t) => t.type === 'repay').reduce((s, t) => s + cny(t), 0);
  const writeoff = tx.filter((t) => t.type === 'writeoff').reduce((s, t) => s + t.amount, 0);
  const f = fifo(tx.map((t) => ({ date: t.date, amount: t.type === 'repay' ? -cny(t) : advanceOf(t) })).filter((x) => x.amount));
  return { tx, advanced, repaid, writeoff, pending: Math.round((advanced - repaid) * 100) / 100, since: f.net > 0 ? f.since : null };
}

// 和一个人之间：net > 0 他欠我，< 0 我欠他
export function personStatus(data, personId) {
  const tx = data.tx.filter((t) => t.person === personId);
  const events = [];
  for (const t of tx) {
    if (t.type === 'advance' || t.type === 'payback') events.push({ date: t.date, amount: cny(t) });
    else if (t.type === 'repay') events.push({ date: t.date, amount: -cny(t) });
    else if (t.type === 'expense' && !t.account) events.push({ date: t.date, amount: -cny(t) }); // 他替我付的
  }
  const f = fifo(events);
  return { tx, net: f.net, since: f.since };
}

export function receivables(data) {
  const claims = data.claims.filter((c) => c.status !== 'settled').map((c) => ({ claim: c, ...claimStatus(data, c.id) }));
  const people = data.people.map((p) => ({ person: p, ...personStatus(data, p.id) })).filter((x) => x.net !== 0);
  const toMe = claims.reduce((s, c) => s + Math.max(0, c.pending), 0) + people.reduce((s, p) => s + Math.max(0, p.net), 0);
  const iOwe = people.reduce((s, p) => s + Math.max(0, -p.net), 0);
  return { claims, people, toMe, iOwe };
}

// ---------- 人情（不是钱的） ----------

export const FAVOR_CATEGORIES = ['c-social', 'c-gift', 'c-hongbao']; // 记这几类花销时可以选「还的是哪个人情」
// 礼尚往来：送出去的（这几类支出）和收到的（红包礼金）可以记「给谁 / 谁给的」→ tx.who
export const GIFT_IN = ['i-gift'];
export const giftsWith = (data, id) => data.tx.filter((t) => t.who === id && (t.type === 'expense' || t.type === 'income'));
export const openFavors = (data, dir = null) => data.favors.filter((f) => f.status !== 'done' && (!dir || f.dir === dir));
// 法定节假日（放假前一天到假期最后一天）问一次：我欠的人情这次还不还。「这次不还」记 skip = 假期，下个假期再问
export function holidayFavors(data, today) {
  const hol = holidayAround(today);
  if (!hol) return null;
  const list = openFavors(data, 'owe').filter((f) => !f.due && f.skip !== hol.key && f.date <= today); // 有日子的（婚礼）到日子再说，节假日不问
  if (!list.length) return null;
  return { hol, ask: list.filter((f) => f.plan !== hol.key), plan: list.filter((f) => f.plan === hol.key) };
}

// 要准备的人情钱：有日子的按那天，没日子的按下一个假期；过了日子还没还的算今天。300 以上是大额（自动变成存款目标），以下从日常里出
export function favorDue(f, today) {
  const due = f.due || nextHoliday(today)?.start || today;
  return due < today ? today : due;
}
export function socialPlan(data, today) {
  const name = (id) => data.people.find((p) => p.id === id)?.name || '某人';
  return openFavors(data, 'owe').filter((f) => Number(f.estimate) > 0)
    .map((f) => ({ f, name: name(f.person), due: favorDue(f, today), amount: Number(f.estimate), big: Number(f.estimate) >= FAVOR_BIG }))
    .sort((a, b) => a.due.localeCompare(b.due));
}

export const CLAIM_REMIND_DAYS = 30; // 垫付多久没报回来提醒
export const PERSON_REMIND_DAYS = 14; // 别人欠我 / 我欠别人多久提醒

// 该不该对账：离上次对账（没对过就从开始记账算）超过 RECONCILE_DAYS 天（2026-10-14 用户定的，随时对，不再按预算月）
export const RECONCILE_DAYS = 14;
export function needsReconcile(data, today) {
  const last = data.lastReconciled || data.openingDate;
  return Boolean(last) && daysBetween(last, today) >= RECONCILE_DAYS;
}

// ---------- 心愿单 ----------
// 钱不挪地方，只是记着「这里面有多少是给心愿的」（心愿基金的钱实际在生活费卡里）。
// 心愿基金 = 每个结束的预算月生活费的结余 + 兼职收入的三成。每次进账 1/3 给正在攒的大额心愿、2/3 进「能随便用」。
// 超支（生活费、专项、医疗、报不回的垫付）先扣「能随便用」，扣到只剩 100 为止，剩下的由存款补（每月数额计算里转）。
// 大额心愿：点「开始攒」从能随便用里拿 100 放进去；一次只攒一个，其他排队；攒够了才能买；不买了，攒的退回能随便用。

const r2 = (n) => Math.round(n * 100) / 100;
export const isBigWish = (data, w) => !data.walletFrom && Number(w.price) > (data.settings.wishBigFrom ?? 300);
export const WISH_KEEP = 100; // 心愿基金被扣时至少留这么多
export const WISH_SEED = 100; // 大额心愿「开始攒」先放进去的
export const WISH_SHARE = 1 / 3; // 每次进账分给正在攒的大额心愿的比例
export const WISH_CAP = 10000; // 能随便用的最多攒到这么多，满了再进来的算存款（进自由存款，2026-10-14 用户定的）

export const RECONCILE_ALERT = 300; // 当次所有账户折成人民币相抵后，超过此数才提醒
// 旧版单账户美元校准没有保存折算金额，使用账本设置里的汇率。
export const adjustmentCny = (data, t) => t.cny ?? (isUsd(data, t.account) ? r2(t.amount * data.settings.usdRate) : t.amount);
export const adjustmentNet = (data, tx) => r2(tx.reduce((sum, t) => t.type === 'adjust' ? sum + adjustmentCny(data, t) : sum, 0));
export const wishCover = (small, amount) => r2(Math.min(amount, Math.max(0, small - WISH_KEEP)));

// 已经结束的预算月：从开始记账那个月，到上个预算月
export function closedPeriods(data, today) {
  const out = [];
  if (!data.openingDate) return out;
  const cur = periodFor(data, today);
  for (let p = periodFor(data, data.openingDate); p.start < cur.start; p = shiftPeriod(data, p, 1)) out.push(p);
  return out;
}

// 心愿基金和医疗备用金都按时间顺序一件件算出来（都是现算的，不存）
// 返回 small = 能随便用；env = 每个大额心愿攒着的；total = 两者合计；med = 医疗备用金现在的水位；parts = total 的来源（加起来等于 total）
export function budgetAt(data, day) {
  const key = Object.keys(data.budgetVersions || {}).filter(k => k <= day).sort().at(-1);
  return data.budgetVersions?.[key] || data.budget;
}

export function reviseBudget(data, day, values) {
  data.budgetVersions ||= { '0000-01-01': { ...data.budget } };
  Object.assign(data.budget, values);
  data.budgetVersions[periodFor(data, day).start] = { ...data.budget };
}

// 月末按已持有现金计算。应收款、预付余额不能用来保障近期生活。
export const walletShare = (margin,budget) => margin < 0 ? 0 : margin < budget * 2 ? 0.1 : 0.2;
export function rewardRate(data, day, reserved = 0) {
  const d = { ...data, budget: budgetAt(data, day), tx: data.tx.filter(t => t.date <= day) };
  const cash = d.accounts.reduce((sum, a) => sum + (a.restricted || d.cashExcluded?.includes(a.id) || d.goals.some(g => g.earmarked && g.topUpAccount===a.id) || a.currency !== 'CNY' ? 0 : balance(d, a.id, day)), 0);
  const upcoming = specialList(d, day).filter(x => (!x.createdAt || x.createdAt <= day) &&
    (x.earmarked || (x.by && x.by <= addDays(day, 90))));
  const horizon = upcoming.reduce((s, x) => s + x.target, 0);
  const margin = cash - receivables(d).iOwe - reserved - (d.family?.sealed || 0)
    - (d.settings.emergencyFloor || 0) - medTarget(d) - horizon;
  return walletShare(margin,budgetTotal(d));
}

export function wishFunds(data, today) {
  const ev = [];
  const push = (date, k, v, extra = {}) => ev.push({ date, k, v: r2(v), ...extra });
  for (const p of closedPeriods(data, today)) push(p.end, 'close', livingBudget({ ...data, budget: budgetAt(data, p.start) }) * partial(data, p).factor - periodStats(data, p).living, { p });
  const jobSave = data.settings.sideIncomeSave;
  const adjustments = new Map();
  for (const t of data.tx) {
    if (t.date > today) continue;
    if (t.type === 'adjust') {
      // 同一次对账先抵消账户之间的差额。老校准没有 rec，各算一次。
      // 把事件放在首次遇到的位置，保留同一天多次对账和收支的先后顺序。
      const key = t.rec || t;
      if (!adjustments.has(key)) {
        const event = { date: t.date, k: 'reconcile', v: 0 };
        adjustments.set(key, event);
        ev.push(event);
      }
      const event = adjustments.get(key);
      event.v = r2(event.v - adjustmentCny(data, t));
    } else if (t.type === 'income') {
      if (t.category === 'i-job' && !isLump(data,t) && jobSave != null) push(t.date, 'job', cny(t) * (1 - jobSave));
      if (t.category === 'i-med') push(t.date, 'medBack', cny(t));
      else push(t.date, 'refill', cny(t)); // 任何收入进来都先补医疗备用金（2026-10-14 起和卡无关）
    } else if (t.type === 'expense') {
      if ((t.category === 'c-wish' && t.wishKind === 'small') || t.wishFund) push(t.date, 'smallWish', cny(t));
      else if (txGroup(data, t) === 'med') push(t.date, 'med', cny(t));
      else if (t.special && !t.prepaid) push(t.date, 'special', cny(t), { id: t.special, budget: Number(data.goals.find((g) => g.id === t.special)?.target) || 0 });
      else if (bigFavorOf(data, t)) push(t.date, 'special', cny(t), { id: `f:${t.favor}`, budget: Number(bigFavorOf(data, t).estimate) || 0 });
    } else if (t.type === 'writeoff') push(t.date, 'cover', cny(t));
  }
  const trail = (data.wishTrail || []).map((x) => ({ ...x, status: 'dropped' }));
  const all = [...data.wishes, ...trail];
  const merged = data.walletFrom && today >= data.walletFrom;
  if (merged) push(data.walletFrom, 'merge', 0);
  const bigs = all.filter(w => w.saveStart && Number(w.price) > (data.settings.wishBigFrom ?? 300)
    && (!merged || w.saveStart <= data.walletFrom));
  for (const w of bigs) {
    push(w.saveStart, 'queue', 0, { w });
    if (merged && (w.boughtAt > data.walletFrom || w.droppedAt > data.walletFrom)) continue;
    if (w.status === 'bought' && w.boughtAt) push(w.boughtAt, 'buyBig', Number(w.boughtPrice) || 0, { w });
    if (w.status === 'dropped') push(w.droppedAt || today, 'dropBig', 0, { w });
  }
  // 合并当天先结算已购的旧大额心愿，再把剩余封套并入统一钱包。
  const rank = merged ? { queue: -3, buyBig: -2, merge: -1, close: 2 } : { queue: 0, close: 2 };
  const order = e => merged && e.date === data.walletFrom ? rank[e.k] ?? 1
    : e.k === 'queue' ? 0 : e.k === 'close' ? 2 : 1;
  ev.sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b));

  const medT = medTarget(data);
  let small = 0;
  let med = medT;
  let spill = 0; // 心愿基金扣不动、要由存款补的
  const env = {};
  const started = {};
  const queue = [];
  const spentOn = {};
  const parts = { saved: 0, over: 0, jobs: 0, spent: 0, cover: 0, reconcile: 0, toFree: 0 };
  // 往能随便用里加钱：满 WISH_CAP 的部分不进心愿基金，算成存款（钱要从生活费卡转回存钱卡，对账页的数额计算会算出来）
  // flow：能随便用的每一次变化 { date, k, v }，按月总结心愿基金用（加起来就是 small）
  const flow = [];
  let at = '';
  const mark = (k, v) => { if (Math.abs(v) >= 0.005) flow.push({ date: at, k, v: r2(v) }); };
  const addSmall = (x) => {
    const room = Math.max(0, WISH_CAP - small);
    const keep = r2(Math.min(x, room));
    small = r2(small + keep);
    parts.toFree = r2(parts.toFree - (x - keep));
    mark('toFree', keep - x);
  };
  const log = [];
  const price = (id) => Number(all.find((w) => w.id === id)?.price) || 0;
  const active = () => queue.find((id) => started[id] && env[id] < price(id));
  const tryStart = (date) => {
    if (active()) return;
    const next = queue.find((id) => !started[id]);
    if (!next || small < WISH_SEED) return;
    const seed = Math.min(WISH_SEED, price(next));
    small = r2(small - seed);
    mark('toBig', -seed);
    env[next] = seed;
    started[next] = date;
  };
  const inflow = (x, kind, date) => {
    const a = active();
    const give = a ? r2(Math.min(x * WISH_SHARE, price(a) - env[a])) : 0;
    if (a) env[a] = r2(env[a] + give);
    mark(kind, x);
    mark('toBig', -give);
    addSmall(r2(x - give));
    parts[kind] = r2(parts[kind] + x);
    tryStart(date);
  };
  const deduct = (x, kind) => {
    const take = wishCover(small, x);
    small = r2(small - take);
    parts[kind] = r2(parts[kind] - take);
    mark(kind, -take);
    spill = r2(spill + x - take);
    return take;
  };
  const leave = (id) => { const i = queue.indexOf(id); if (i >= 0) queue.splice(i, 1); };
  for (const e of ev) {
    at = e.date;
    if (e.k === 'merge') {
      const released = r2(Object.values(env).reduce((a, b) => a + b, 0));
      mark('back', released);
      small = r2(small + released);
      queue.length = 0;
      for (const key of Object.keys(env)) delete env[key];
    } else if (e.k === 'close') {
      const before = small;
      const modern = merged && e.date >= data.walletFrom;
      const share = modern ? (data.rewardRates?.[e.p.start] ?? rewardRate(data, e.date, small)) : 1;
      if (e.v >= 0) inflow(r2(e.v * share), 'saved', e.date);
      else if (modern) {
        const used = Math.min(small, -e.v);
        small = r2(small - used);
        parts.over = r2(parts.over - used);
        spill = r2(spill - e.v - used);
        mark('over', -used);
      } else deduct(-e.v, 'over');
      log.push({ p: e.p, leftover: e.v, share, change: r2(small - before) });
    } else if (e.k === 'job') inflow(e.v, 'jobs', e.date);
    else if (e.k === 'smallWish') { const v = Math.min(e.v, small); small = r2(small - v); parts.spent = r2(parts.spent - v); mark('wish', -v); }
    else if (e.k === 'med') { med = r2(med - e.v); if (med < 0) { deduct(-med, 'cover'); med = 0; } }
    else if (e.k === 'medBack' || e.k === 'refill') med = r2(Math.min(medT, med + e.v));
    else if (e.k === 'special') {
      const before = Math.max(0, (spentOn[e.id] || 0) - e.budget);
      spentOn[e.id] = r2((spentOn[e.id] || 0) + e.v);
      const over = r2(Math.max(0, spentOn[e.id] - e.budget) - before);
      if (over > 0) deduct(over, 'cover');
    } else if (e.k === 'reconcile') {
      // 余额已由 delta 调整，savingsMap 减掉新的基金余额后，存款自动承担剩余差额。
      if (e.v > 0) deduct(e.v, 'reconcile');
    } else if (e.k === 'cover') deduct(e.v, 'cover');
    else if (e.k === 'queue') { queue.push(e.w.id); env[e.w.id] = 0; tryStart(e.date); }
    else if (e.k === 'buyBig' || e.k === 'dropBig') {
      const back = r2(Math.max(0, (env[e.w.id] || 0) - (e.k === 'buyBig' ? e.v : 0)));
      mark('back', back);
      addSmall(back);
      parts.spent = r2(parts.spent - ((env[e.w.id] || 0) - back));
      env[e.w.id] = 0;
      leave(e.w.id);
      tryStart(e.date);
    }
  }
  const saving = active() || null;
  const waiting = queue.filter((id) => !started[id]);
  const envTotal = r2(Object.values(env).reduce((a, b) => a + b, 0));
  return { small: r2(small), env, saved: env, envTotal, total: r2(small + envTotal), saving, waiting, started, log, flow, parts, med: r2(med), spill,
    fromJobs: parts.jobs };
}

// 放弃的心愿只留到这个预算月结束（2026-10-15 用户定的）：之前预算月放弃的，打开网站时删掉，不留记录。
export const expiredDrops = (data, today) => {
  const from = periodFor(data, today).start;
  return data.wishes.filter((w) => w.status === 'dropped' && (w.droppedAt || w.createdAt || '') < from);
};
// 大额心愿攒过钱的，删掉 / 放回来之前把那段攒钱的经过记进 wishTrail（不带名字），心愿基金算出来的数才不会变
const keepTrail = (data, w, today) => {
  if (!w.saveStart || w.status !== 'dropped') return;
  (data.wishTrail ||= []).push({ id: `${w.id}~${w.droppedAt || today}`, price: w.price, saveStart: w.saveStart, droppedAt: w.droppedAt || today });
};
export function forgetDrops(data, ids, today) {
  for (const w of data.wishes.filter((x) => ids.includes(x.id))) keepTrail(data, w, today);
  data.wishes = data.wishes.filter((w) => !ids.includes(w.id));
  data.wishCart = (data.wishCart || []).filter((c) => !ids.includes(c.id));
}
// 放回来：回到心愿单；大额的攒的钱当初已经退回了，放回来从「只在单子上」重新开始
export function restoreWish(data, id, today) {
  const w = data.wishes.find((x) => x.id === id);
  if (!w || w.status !== 'dropped') return;
  keepTrail(data, w, today);
  w.status = 'open';
  delete w.droppedAt;
  delete w.saveStart;
}

// 还没买的大额心愿现在的状态：idle 只在单子上 / waiting 排队 / saving 正在攒 / ready 攒够了
// eta：按最近 3 个结束的预算月平均每月进账的 1/3 估，大概还要几个月
export function bigWishPlan(data, today) {
  const f = wishFunds(data, today);
  const recent = f.log.slice(-3);
  const perMonth = recent.length ? recent.reduce((s, x) => s + Math.max(0, x.leftover), 0) / recent.length * WISH_SHARE : 0;
  return data.wishes.filter((w) => w.status === 'open' && isBigWish(data, w)).map((w) => {
    const saved = r2(f.env[w.id] || 0);
    const state = !w.saveStart ? 'idle' : f.waiting.includes(w.id) ? 'waiting' : saved >= Number(w.price) ? 'ready' : 'saving';
    const need = Math.max(0, Number(w.price) - saved);
    return { w, saved, state, pos: state === 'waiting' ? f.waiting.indexOf(w.id) + 1 : 0, eta: state === 'saving' && perMonth > 0 ? Math.ceil(need / perMonth) : null };
  });
}

export const coolingLeft = (data, w, today) => Math.max(0, (data.settings.coolDays ?? 3) - daysBetween(w.createdAt, today));

// ---------- 个税退税 ----------
// 兼职（劳务报酬）发钱时常被预扣 20% 左右的个税；学生一年的应税收入一般不高，每年 3 月 1 日到 6 月 30 日
// 在「个人所得税」App 做上一年的年度汇算，多扣的能退回来。收入记账时填 tax（被预扣的个税）。

export const TAX_FROM = '03-01';
export const TAX_TO = '06-30';

export function taxYear(data, year) {
  const jobs = data.tx.filter((t) => t.type === 'income' && t.category === 'i-job' && t.date.startsWith(`${year}-`));
  return {
    year, jobs,
    income: r2(jobs.reduce((s, t) => s + cny(t), 0)),
    withheld: r2(jobs.reduce((s, t) => s + (Number(t.tax) || 0), 0)),
    done: data.taxYears?.[year]?.done || null,
    refund: data.taxYears?.[year]?.refund ?? null,
  };
}

// 今天在不在汇算期；在的话是哪一年的汇算
export function taxSeason(today) {
  const md2 = today.slice(5);
  return md2 >= TAX_FROM && md2 <= TAX_TO ? Number(today.slice(0, 4)) - 1 : null;
}

// ---------- 订阅体检 ----------
export const SUB_REVIEW_DAYS = 90;
export function subReviewDue(data, today) {
  if (!data.recurring.length) return null;
  const last = data.subReview?.last || data.openingDate || today;
  const days = daysBetween(last, today);
  return days >= SUB_REVIEW_DAYS ? { last, days } : null;
}

// 订阅一年要花多少（人民币）
export function yearlyCost(data, r, rate = data.settings.usdRate) {
  return (r.day ? r.amount * 12 : r.amount) * (isUsd(data, r.account) ? rate : 1);
}

// ---------- 存款：应急、医疗、专项、自由、家庭 ----------
// 都不另外挪钱，看存钱卡余额（加上别人欠我、还会回来的）现算。保护的顺序（钱进来先补谁）：
//   家庭存款（已经封存的）→ 应急底线 → 医疗备用金 → 专项（日子最近的先）→ 自由存款
// 钱不够时反过来扣：自由存款 → 专项（日子最远的先让）→ 医疗 → 应急 → 家庭。
export const FREE_KEEP = 2000; // 自由存款一直留着兜底、不封存的
export const FAMILY_STEP = 10000; // 家庭存款一次封存多少
export const medTarget = (data) => Number(data.settings.medTarget ?? 1000) || 0;

// 暑假生活费（专项，花起来按生活费算）：平时是下一个暑假那几个月的预算，暑假开始前一天存够；
// 暑假里按日子：到了哪个月，那个月的预算就算成这个月的生活费，后面的月份继续留着（和转没转账无关）。
export function summerGoal(data, today) {
  const months = data.settings.summerMonths || [];
  if (!months.length || !data.settings.expectedIncome) return null;
  const monthly = budgetTotal(data);
  const p = periodFor(data, today);
  if (p.summer) {
    let left = 0;
    for (let q = shiftPeriod(data, p, 1); q.summer && left < 12; q = shiftPeriod(data, q, 1)) left++;
    if (left > 0) {
      return { id: 'auto-summer', auto: true, kind: 'summer', name: `${p.start.slice(0, 4)} 年暑假生活费`, budget: monthly * left, target: monthly * left,
        by: shiftPeriod(data, p, 1).start, note: `暑假后面还有 ${left} 个月的生活费，继续留着` };
    }
  }
  const first = Math.min(...months);
  const sd = data.settings.periodStartDay || 1;
  let y = Number(today.slice(0, 4));
  const startOf = (yy) => `${yy}-${String(first).padStart(2, '0')}-${String(sd).padStart(2, '0')}`;
  if (today >= startOf(y)) y += 1;
  return { id: 'auto-summer', auto: true, kind: 'summer', name: `${y} 年暑假生活费`, budget: monthly * months.length, target: monthly * months.length, by: addDays(startOf(y), -1),
    note: `${months.join('、')} 月没有收入，这几个月的生活费要提前留好` };
}

// 已到账的专款排在普通专项前。同一优先级按用款日排，同一天保持原顺序。
export function compareSpecialOrder(a, b) {
  return Number(b.earmarked === true) - Number(a.earmarked === true)
    || (a.by || a.date || '9999').localeCompare(b.by || b.date || '9999');
}

export function specialSpent(data, id, through = null, exclude = null) {
  return r2(data.tx.filter((t) => t.id !== exclude && (!through || t.date <= through)).reduce((sum, t) => {
    if (t.topUp?.goal === id) return sum + t.topUp.funded;
    return t.special === id && !t.prepaid ? sum + cny(t) : sum;
  }, 0));
}

// 充值按人民币实际转出金额分摊，只记一笔转账。差额另外列入待报销。
export function topUpSplit(data, goal, amount, exclude = null) {
  const left = goal.status && !goal.annualTopUp ? 0 : Math.max(0, r2(goal.target - specialSpent(data, goal.id, null, exclude)));
  const funded = r2(Math.min(amount, left));
  return { goal: goal.id, funded, advanced: goal.annualTopUp ? 0 : r2(amount - funded) };
}

// 专项存款：暑假生活费、300 以上的人情（自动）、自己加的（毕业过渡金……）。
// budget = 一共要多少，spent = 已经花了的，target = 现在还要留着的
export function specialList(data, today) {
  const out = [];
  const sg = summerGoal(data, today);
  if (sg) out.push(sg);
  for (const x of socialPlan(data, today).filter((y) => y.big)) {
    out.push({ id: `auto-favor-${x.f.id}`, auto: true, kind: 'favor', favor: x.f.id, name: `人情：${x.name} · ${x.f.text}`, budget: x.amount, target: x.amount, by: x.due,
      note: x.f.due ? '到那天要用' : '下一个假期还', autoText: `从人情账里来的：预计 ${FAVOR_BIG} 以上的人情自动算成专项。还的时候记那笔钱、选上这个人情，就从这里出，不占当月预算。` });
  }
  for (const g of data.goals || []) {
    if (g.status === 'done' || g.status === 'cancelled') continue;
    if (g.annualTopUp && data.prepaidPlans?.some((p) => p.id === g.yearly && p.until < today)) continue;
    const spent = specialSpent(data, g.id, today);
    const target = Number(g.batches?.find(b=>b.date>today)?.previous ?? g.target) || 0;
    out.push({ ...g, kind: 'goal', budget: target, spent, target: r2(Math.max(0, target - spent)) });
  }
  return out.sort(compareSpecialOrder);
}

// 每年一次的专项：每一项同一时间只有一个在专项里（最近一个没办完的年份）；办完了 / 不用了，马上生成下一年的。
// skip 里的年份不生成（比如那一年不用交）。返回要新加进 data.goals 的专项。
// 每年扣的订阅（年费）也当成每年一次的专项（2026-10-24 用户定的）：提前从存款里留好，扣的那个月不占订阅预算
export const yearlySubs = (data, rate = data.settings.usdRate) => data.recurring.filter((r) => r.yearly && !r.day).map((r) => {
  const [month, day] = r.yearly.split('-').map(Number);
  return { id: r.id, name: r.name, amount: r2(r.amount * (isUsd(data, r.account) ? rate : 1)), category: r.category, month, day, note: r.note || '' };
});

// 按服务年度命名，上一年预充。预测和实际生成共用同一组有限日期。
export function prepaidYears(plan) {
  const years = [];
  for (let y = Number(plan.since.slice(0, 4)); y <= Number(plan.until.slice(0, 4)); y++) {
    const target = r2(plan.amount * chargeDates(plan, `${y}-01-01`, `${y}-12-31`).length);
    if (target) years.push({ id: `y-${plan.id}-${y}`, name: `${y} 年${plan.name}`, target,
      yearly: plan.id, yearlyYear: y, by: `${y - 1}-${plan.topUpDay}`, annualTopUp: true, topUpAccount: plan.account });
  }
  return years;
}

// 改小或删除充值后恢复上一期，收回尚未使用的下一期。
export function syncTopUps(data, today) {
  for (const plan of data.prepaidPlans || []) {
    let open = false;
    for (const year of prepaidYears(plan)) {
      const g = data.goals.find((x) => x.id === year.id);
      if (!g || g.status === 'cancelled') continue;
      const paid = specialSpent(data, g.id, today);
      if (paid >= g.target - 0.005) {
        if (!g.status) Object.assign(g, { status: 'done', doneAt: today });
      } else if (open && !paid) {
        data.goals = data.goals.filter((x) => x !== g);
      } else {
        delete g.status;
        delete g.doneAt;
        open = true;
      }
    }
  }
  data.goals.push(...yearlyDue(data, today).filter((g) => g.annualTopUp));
}

export function yearlyDue(data, today) {
  const out = [];
  for (const plan of data.prepaidPlans || []) {
    if (today > plan.until) continue;
    for (const year of prepaidYears(plan)) {
      const g = data.goals.find((x) => x.id === year.id);
      if (g?.status) continue;
      if (!g) out.push({ ...year, createdAt: today });
      break;
    }
  }
  const y0 = Number(today.slice(0, 4));
  for (const it of [...(data.yearly || []), ...yearlySubs(data)]) {
    const amount = Number(it.amount) || 0;
    if (!it.id || !amount || !(it.month || it.lunar)) continue;
    for (let y = y0; y <= y0 + 1; y++) {
      if ((it.skip || []).includes(y)) continue;
      const g = (data.goals || []).find((x) => x.yearly === it.id && x.yearlyYear === y);
      if (g && g.status) continue; // 这一年办完了，看下一年
      if (g) break;
      // lunar: { m, d } 按农历算（比如小年 12 月 23），取这一公历年里的那一天
      const by = it.lunar ? nextLunar(it.lunar.m, it.lunar.d, `${y}-01-01`, 366) : `${y}-${String(it.month).padStart(2, '0')}-${String(it.day || 15).padStart(2, '0')}`;
      if (!by || !by.startsWith(`${y}-`) || by < today) continue; // 日子已经过了的不新生成
      out.push({ id: `y-${it.id}-${y}`, name: `${y} 年${it.name}`, target: amount, note: it.note || '', yearly: it.id, yearlyYear: y, by, ...(it.category ? { category: it.category } : {}), createdAt: today });
      break;
    }
  }
  return out;
}

// 专项已经花够了，就算办完了（记那笔花销以后自己办完，不用再点）
export function goalsPaid(data, today) {
  return (data.goals || []).filter((g) => Number(g.target) > 0 && !g.status && (!g.topUpAccount || g.annualTopUp)
    && specialSpent(data, g.id, today) >= (Number(g.target) || 0) - 0.005).map((g) => g.id);
}

// 从今天到 day 之间还有几个有收入的预算月（不算暑假）
function incomeMonths(data, today, day) {
  let n = 0;
  for (let p = shiftPeriod(data, periodFor(data, today), 1); p.start <= day && n < 600; p = shiftPeriod(data, p, 1)) if (!p.summer) n++;
  return n;
}

// 这个月生活费还剩多少（超了是负的）
export function livingLeft(data, today) {
  const p = periodFor(data, today);
  return r2(livingBudget({...data,budget:budgetAt(data,p.start)}) * partial(data, p).factor - periodStats(data, p).living);
}

// 钱都在哪（2026-10-14 起和卡无关，用户定的）：所有账户加起来（美元按汇率）+ 别人欠我的 − 我欠别人的，
// 先留出心愿基金和这个月生活费还剩的，剩下的按 家庭 → 应急 → 医疗 → 专项 → 自由 分。所以「一共」= 总资产 + 别人欠我 − 我欠别人
export function savingsMap(data, today, rate = data.settings.usdRate) {
  const wish = wishFunds(data, today);
  if (data.walletFrom && today < data.walletFrom) data = {...data, walletFrom:null};
  const rc = receivables(data);
  const all = r2(totalAssets(data, rate, today));
  const living = Math.max(0, livingLeft(data, today));
  const restricted = r2(data.accounts.filter((a) => a.restricted || data.cashExcluded?.includes(a.id) || (data.walletFrom && data.goals.some(g => g.topUpAccount === a.id && g.earmarked))).reduce((v, a) =>
    v + Math.max(0, balance(data, a.id, today)) * (a.currency === 'USD' ? rate : 1), 0));
  const bal = r2(all - restricted - Math.max(0, wish.total) - living); // 存款这边有多少
  let pool = r2(bal + (data.walletFrom ? 0 : rc.toMe) - rc.iOwe); // 别人欠我的先当作还在，我欠别人的先扣掉
  const total = pool;
  const take = (want) => { const have = r2(Math.max(0, Math.min(pool, want))); pool = r2(pool - have); return have; };
  const sealed = Number(data.family?.sealed) || 0;
  const ordered = specialList(data, today);
  // 专款先隔离，不能拿它填个人应急底线。
  const dedicated = new Map();
  if (data.walletFrom) for(const x of ordered) if(x.earmarked) dedicated.set(x.id,take(x.target));
  const family = { target: sealed, have: take(sealed), count: Math.round(sealed / FAMILY_STEP) };
  const ef = Number(data.settings.emergencyFloor) || 0;
  const emergency = { target: ef, have: take(ef) };
  const medT = medTarget(data);
  const medical = { target: medT, level: wish.med, have: take(wish.med) };
  // 来不及的提醒：按预计每月能存的（预计收入 − 预算）算，到每个专项的日子前一共能存多少
  const capacity = Math.max(0, (Number(data.settings.expectedIncome) || 0) - budgetTotal(data));
  let cum = 0;
  const specials = ordered.map((x) => {
    const schedule = data.gradual?.[x.id]?.from <= today ? data.gradual[x.id] : null;
    const fraction = schedule && x.by > schedule.from
      ? Math.min(1, Math.max(0, daysBetween(schedule.from, today) / daysBetween(schedule.from, x.by))) : 1;
    const planned = schedule ? Math.min(x.target, Math.max(0, r2(schedule.base + (x.budget - schedule.base) * fraction - x.spent))) : x.target;
    const have = dedicated.get(x.id) ?? take(planned);
    const need = r2(x.target - have);
    const months = x.by ? incomeMonths(data, today, x.by) : null;
    cum += need;
    const short = x.by && need > 0 ? r2(Math.max(0, cum - capacity * months)) : 0;
    return { ...x, planned, have, need, months, perMonth: months ? Math.ceil(need / months) : null, short, sealed: x.target > 0 && need <= 0 };
  });
  const free = { have: pool, keep: FREE_KEEP };
  // 封存只封真在卡里的：别人还欠我的不算
  const cash = r2(pool - (data.walletFrom ? 0 : rc.toMe));
  const sealable = cash >= FREE_KEEP + FAMILY_STEP ? Math.floor((cash - FREE_KEEP) / FAMILY_STEP) * FAMILY_STEP : 0;
  return { all, restricted, living, bal, toMe: r2(rc.toMe), iOwe: r2(rc.iOwe), total, family, emergency, medical, specials, free, sealable, wish };
}

// ---------- 预算调整建议 ----------
// 只看完整的、有收入的预算月（开始记账那个不完整的月、暑假不算），最近 3 个；至少 2 个才给吃饭 / 日常 / 自由钱的建议。
// 订阅按现在登记的固定扣费算，马上就能给。建议只是建议，用户点「采用」才改。

export const ADVICE_MONTHS = 3;
const roundUp = (n, step = 50) => Math.ceil(n / step) * step;
export const FREE_MIN = 200; // 自由钱不建议低于这个数：留一点余地，预算才坚持得下去

export function budgetAdvice(data, today, rate = data.settings.usdRate) {
  const full = closedPeriods(data, today).filter((p) => !partial(data, p).isPartial && !p.summer).slice(-ADVICE_MONTHS);
  const out = [];
  const dismissed = data.budgetAdviceDismissed || {};
  const cur = periodFor(data, today).start;
  const label = (g) => GROUPS.find((x) => x.id === g).name;
  if (full.length >= 2) {
    for (const g of LIVING) {
      const b = Number(data.budget[g]) || 0;
      if (!b) continue;
      const stats = full.map((p) => periodStats(data, p));
      const spent = stats.map((st) => st.spent[g]);
      const avg = spent.reduce((a, x) => a + x, 0) / spent.length;
      const max = Math.max(...spent);
      // 这几个月这一组里花得最多的类别
      const cats = {};
      for (const st of stats) for (const [id, v] of Object.entries(st.byCat)) if (category(data, id)?.group === g) cats[id] = (cats[id] || 0) + v;
      const top = Object.entries(cats).sort((a, b2) => b2[1] - a[1]).slice(0, 3).map(([id, v]) => `${category(data, id)?.name || '其他'} 月均 ${money(v / full.length)}`);
      const over = spent.filter((x) => x > b * 1.05).length;
      let to = null;
      let why = '';
      if (spent.every((x) => x <= b * 0.85)) {
        to = Math.max(roundUp(Math.max(avg * 1.1, max)), g === 'free' ? FREE_MIN : 0);
        if (to > b - 50) to = null;
        else why = `最近 ${full.length} 个月平均花 ${money(avg)}，最多的一个月 ${money(max)}，预算 ${money(b)} 一直有富余。调到 ${money(to)} 仍然比花得最多的那个月宽松。`;
      } else if (over >= 2) {
        to = roundUp(avg);
        if (to <= b) to = null;
        else why = `最近 ${full.length} 个月有 ${over} 个月超了，平均花 ${money(avg)}。预算定得太紧总是超，就容易「反正都超了」不管了。也可以不调，下个月留意花得多的几类。`;
      }
      if (!to || dismissed[g] === cur) continue;
      out.push({ group: g, name: label(g), from: b, to, why, top, delta: to - b });
    }
  }
  // 订阅：按登记的固定扣费算每月实际要多少
  // 年费按专项留钱，不算进订阅预算，这里只看每月扣的
  const monthly = data.recurring.filter((r) => r.day && !r.prepaidGoal);
  const subs = monthly.reduce((sum, r) => sum + yearlyCost(data, r, rate), 0) / 12;
  const b = Number(data.budget.sub) || 0;
  if (monthly.length && Math.abs(roundUp(subs) - b) >= 50 && dismissed.sub !== cur) {
    const to = roundUp(subs);
    out.push({ group: 'sub', name: '订阅', from: b, to, delta: to - b, top: [],
      why: `每月扣的订阅（${monthly.map((r) => r.name).join('、')}）按今天的汇率每月大约 ${money(subs)}。年费在专项里留，不算在这里。预算跟着实际走，「还能花」和「存钱」才算得准。` });
  }
  return { periods: full, items: out, waiting: full.length < 2 ? 2 - full.length : 0 };
}

// ---------- 发钱日一条龙 ----------
// 收入计划里的每一笔：这个预算月到了没有；到了以后，生活费从存钱卡转出来没有。暑假没有收入，直接提醒转生活费。

// 收入计划对应的收入类别：写了 category 用它，否则按名字找
export const planCategory = (data, plan) => plan.category || data.categories.find((c) => c.kind === 'income' && c.name === plan.name)?.id || null;

// 收入平时哪天到（2026-10-25 用户要的「钱到了没有」）：看以前完整的、有收入的预算月里，这笔收入是预算月第几天到的；
// 至少 2 次、最早最晚差不过一周，就算有准日子，取中间那次。没有记录时看收入计划 when 里写的「15 号」。都没有 = 不定时
export const INCOME_LATE = 3; // 比平时晚过这么多天，才说「晚了」
export function incomeUsual(data, plan, p) {
  const cat = planCategory(data, plan);
  if (!cat) return null;
  const offs = [];
  for (const q of closedPeriods(data, p.start).filter((x) => !x.summer && !partial(data, x).isPartial).slice(-6)) {
    const t = data.tx.filter((x) => x.type === 'income' && !isLump(data,x) && x.category === cat && x.date >= q.start && x.date <= q.end).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (t) offs.push(daysBetween(q.start, t.date));
  }
  offs.sort((a, b) => a - b);
  if (offs.length >= 2 && offs.at(-1) - offs[0] <= 7) {
    const date = addDays(p.start, offs[Math.floor(offs.length / 2)]);
    return { date: date > p.end ? p.end : date, from: 'history', n: offs.length };
  }
  const m = String(plan.when || '').match(/(\d{1,2})\s*[号日]/);
  if (!m) return null;
  const day = Number(m[1]);
  if (day < 1 || day > 31) return null;
  // 预算月里第一个是这个日子的那天（这个月没有 31 号就取月底）
  for (let x = p.start; x <= p.end; x = addDays(x, 1)) {
    const dd = parseYmd(x);
    if (dd.getDate() === Math.min(day, lastDay(dd.getFullYear(), dd.getMonth()))) return { date: x, from: 'plan' };
  }
  return null;
}

export function payday(data, today) {
  const p = periodFor(data, today);
  if (partial(data, p).isPartial) return { p, waiting: [], transfer: null }; // 开始记账那个月：之前到的钱没记，不问
  const inP = data.tx.filter((t) => t.date >= p.start && t.date <= p.end);
  const snooze = data.payday?.[p.start] || {};
  // 有准日子的：前一天才开始问；过了 INCOME_LATE 天还没到，late = 晚了几天
  const waiting = p.summer ? [] : data.incomePlan
    .map((plan, i) => ({ plan, i, category: planCategory(data, plan), usual: incomeUsual(data, plan, p) }))
    .filter((x) => x.category && !inP.some((t) => t.type === 'income' && !isLump(data,t) && t.category === x.category) && !(snooze.later?.[x.i] >= today))
    .filter((x) => !x.usual || today >= addDays(x.usual.date, -1))
    .map((x) => { const late = x.usual ? daysBetween(x.usual.date, today) : 0; return late >= INCOME_LATE ? { ...x, late } : x; });
  const floor = data.settings.floorAccount;
  const gotIncome = inP.some((t) => t.type === 'income' && !isLump(data,t) && data.incomePlan.some((plan) => planCategory(data, plan) === t.category));
  const moved = inP.some((t) => t.type === 'transfer' && t.account === floor && t.to !== floor);
  const transfer = (gotIncome || p.summer) && !moved && !snooze.noTransfer && floor
    ? { amount: livingBudget(data), from: floor, routes: data.presets.filter((x) => x.from === floor), summer: p.summer }
    : null;
  return { p, waiting, transfer };
}

// ---------- 里程碑 ----------
// 总资产第一次超过某个整数（开始记账时就超过的不算），连续几个完整的预算月存钱达标（暑假不算、也不打断）。

export const ASSET_MILESTONES = [20000, 30000, 50000, 80000, 100000, 150000, 200000, 300000, 500000];
export const STREAK_MILESTONES = [1, 3, 6, 12, 24];

export function saveStreak(data, today) {
  const target = (Number(data.settings.expectedIncome) || 0) - budgetTotal(data);
  if (target <= 0) return 0;
  let streak = 0;
  for (const p of closedPeriods(data, today).filter((x) => !partial(data, x).isPartial && !x.summer)) {
    const st = periodStats(data, p);
    streak = st.planSaved >= target ? streak + 1 : 0;
  }
  return streak;
}

export function newMilestones(data, today, rate = data.settings.usdRate) {
  const got = data.milestones?.reached || {};
  const out = [];
  const now = totalAssets(data, rate);
  const start = data.openingDate ? totalAssets(data, rate, data.openingDate) : 0;
  for (const m of ASSET_MILESTONES) {
    if (now >= m && start < m && !got[`a${m}`]) out.push({ key: `a${m}`, text: `总资产第一次超过 ${money(m)}` });
  }
  const streak = saveStreak(data, today);
  for (const n of STREAK_MILESTONES) {
    if (streak >= n && !got[`s${n}`]) out.push({ key: `s${n}`, text: n === 1 ? '第一个完整的预算月，存钱达标了' : `连续 ${n} 个月存钱达标` });
  }
  return out;
}

// ---------- 健康指标 ----------
// level: good 绿 / warn 黄 / bad 红。每个都带一句大白话 text，红黄的带 action（该做什么）。

const money = (n, cur = '¥') => `${n < 0 ? '−' : ''}${cur}${Math.abs(n).toLocaleString('zh-CN', { maximumFractionDigits: Math.abs(n) < 100 || cur !== '¥' ? 2 : 0 })}`;
export { money };
export const md = (s) => `${Number(s.slice(5, 7))}月${Number(s.slice(8, 10))}日`;

// 开始记账那天在预算月中间时，这个预算月只算记账之后的部分：预算按天数打折，收入不算（开始之前到的没记）
// 花钱节奏：首页、健康指标、月总结都用这一条（周总结用同样的 1.1 倍）。到今天该花的 = 生活预算 × 记了账的天数（含今天）÷ 这个月要算的天数；
// 没超过它的 1.1 倍都算节奏正常；头 3 天花得多也不算快（一笔大的就会显得很快）
export const PACE_SLACK = 1.1;
export function plannedSoFar(data, p, today) {
  const part = partial(data, p);
  const lb = livingBudget(data) * part.factor;
  if (!part.days) return { lb, planned: 0, elapsed: 0 };
  const elapsed = Math.min(part.days, Math.max(1, daysBetween(part.from, today) + 1));
  return { lb, planned: lb * (elapsed / part.days), elapsed };
}
export const onPace = (living, { planned, elapsed }) => elapsed <= 3 || living <= planned * PACE_SLACK;

export function partial(data, p) {
  const from = data.openingDate && data.openingDate > p.start ? data.openingDate : p.start;
  const days = daysBetween(from, p.end) + 1;
  return { from, isPartial: from !== p.start, factor: Math.max(0, days) / p.days, days };
}

// 小圆环里放得下的钱：1.2万、860、−30
const compactMoney = (n) => { const a = Math.abs(n); const t = a >= 10000 ? `${(a / 10000).toFixed(a >= 100000 ? 0 : 1)}万` : String(Math.round(a)); return `${n < 0 ? '−' : ''}${t}`; };

export function health(data, today, rate = data.settings.usdRate) {
  const p = periodFor(data, today);
  const st = periodStats(data, p);
  const assets = totalAssets(data, rate);
  const monthly = budgetTotal(data);
  const out = [];

  // 1. 安全垫
  const funds = data.walletFrom ? savingsMap(data, today, rate) : null;
  const liquid = funds ? Math.max(0, funds.all - funds.restricted - funds.iOwe -
    funds.specials.filter(x => x.earmarked).reduce((s, x) => s + x.target, 0)) : assets;
  const months = monthly ? liquid / monthly : 0;
  out.push({
    key: 'cushion', name: '安全垫', value: `${months.toFixed(1)} 个月`, gauge: Math.min(1, months / 3), short: months.toFixed(1), unit: '个月',
    level: months >= 2 ? 'good' : months >= 1 ? 'warn' : 'bad',
    text: months >= 3 ? '很稳' : months >= 2 ? '够用' : months >= 1 ? '偏薄' : '太薄了',
    action: months < 2 ? '这段时间少花点「想要」的东西，先把安全垫攒到 2 个月以上。' : null,
  });

  // 2. 应急钱底线
  if (data.settings.emergencyFloor > 0) {
    // 按「钱都在哪」的顺序：封存的家庭存款先保着，欠别人的先扣掉，剩下的才是应急底线
    const sm = funds || savingsMap(data, today, rate);
    const b = sm.emergency.have;
    const ef = data.settings.emergencyFloor;
    const ok = b >= ef;
    const extra = [sm.family.have ? '家庭存款封存的不算' : '', sm.iOwe ? `欠别人的 ${money(sm.iOwe)} 已经扣掉` : ''].filter(Boolean).join('，');
    out.push({
      key: 'floor', name: '应急钱', value: money(b), gauge: Math.min(1, Math.max(0, b / ef)), short: ok ? '够' : '不够', unit: '底线',
      level: ok ? 'good' : 'bad',
      text: ok ? `应急底线 ${money(ef)} 留着${extra ? `（${extra}）` : ''}` : `应急底线只留到 ${money(b)}，差 ${money(ef - b)}${extra ? `（${extra}）` : ''}`,
      action: ok ? null : '这段时间先少花点，下一笔收入会先把它补上。',
    });
  }

  // 3. 花钱节奏（吃饭 + 日常 + 自由钱）
  const part = partial(data, p);
  const soFar = plannedSoFar(data, p, today);
  const { lb, planned } = soFar;
  const left = lb - st.living;
  const daysLeft = p.days - p.dayIndex + 1;
  const ratio = planned ? st.living / planned : 0;
  let level = 'good';
  let text;
  if (!lb) text = '还没设生活预算';
  else if (st.living > lb) { level = 'bad'; text = `生活预算已经超了 ${money(st.living - lb)}`; }
  else if (!onPace(st.living, soFar)) { level = 'warn'; text = `比计划快 ${Math.round((ratio - 1) * 100)}%`; }
  else if (st.living === 0) text = '还没花生活费';
  else if (ratio < 0.9) text = `比计划慢 ${Math.round((1 - ratio) * 100)}%`;
  else text = '和计划差不多';
  out.push({
    key: 'pace', name: '花钱节奏', value: level === 'good' ? '正常' : level === 'warn' ? '偏快' : '超了',
    level, text, ratio, gauge: lb ? Math.min(1, st.living / lb) : 0, mark: lb ? Math.min(1, planned / lb) : null, short: lb ? `${Math.round((st.living / lb) * 100)}%` : '—', unit: '用了',
    action: level === 'bad' ? `剩下 ${daysLeft} 天尽量只花吃饭的钱；超出的部分这个月会从存钱里扣。`
      : level === 'warn' ? `接下来每天控制在 ${money(Math.max(0, left / daysLeft))} 以内就能回到计划。` : null,
  });

  // 4. 本月存钱
  const expected = p.summer ? 0 : Number(data.settings.expectedIncome) || 0;
  const target = expected - monthly;
  // 以前留好的钱花的（专项、心愿、大额人情）和看病不拿来判断、提醒（看病照样算在存下的钱里，只是不催）
  const unplanned = st.fromSaved + st.spent.med;
  const projected = Math.max(st.income, expected) - Math.max(st.total - unplanned, monthly);
  const incomeIn = st.income >= expected;
  out.push({
    key: 'saving', name: '本月存钱', value: money(st.planSaved), gauge: target > 0 && !p.summer && !part.isPartial ? Math.min(1, Math.max(0, projected / target)) : null, short: compactMoney(st.planSaved), unit: '已存',
    level: p.summer || part.isPartial || !expected ? 'good' : projected >= target * 0.9 ? 'good' : 'warn',
    text: !expected && !p.summer ? `这个预算月收入 ${money(st.income)}，花了 ${money(st.total)}（在「预算」里填每月正常收入，就能估月底能存多少）`
      : part.isPartial ? `从 ${md(part.from)}开始记账，这个预算月只记了一部分；${md(p.next)}起完整统计`
      : p.summer ? '暑假没有收入，这个月靠存款过，正常'
      : !incomeIn ? `收入还没到齐（已到 ${money(st.income)}），按计划月底能存约 ${money(projected)}`
        : `按现在的节奏，月底能存约 ${money(projected)}，目标 ${money(target)}${unplanned >= 1 ? `（用以前留好的钱、看病花的 ${money(unplanned)} 不算）` : ''}`,
    action: expected && !p.summer && !part.isPartial && projected < target * 0.9 ? '这个月花得比计划多，下个月注意一下就好，不用补。' : null,
  });

  // 5. 即将扣款（美元账户够不够付接下来 14 天的订阅）
  const usdAccs = data.accounts.filter((a) => a.currency === 'USD');
  for (const a of usdAccs) {
    const ups = upcoming(data, today, CHARGE_DAYS).filter((u) => u.r.account === a.id && !u.r.remindOnly);
    let bal = balance(data, a.id);
    let short = null;
    for (const u of ups) {
      bal -= u.r.amount;
      if (bal < 0 && !short) short = { ...u, need: -bal };
    }
    if (!ups.length) continue;
    const soon = short && daysBetween(today, short.date) <= 3;
    out.push({
      key: 'charges', name: '即将扣款', value: money(balance(data, a.id), '$'),
      level: !short ? 'good' : soon ? 'bad' : 'warn',
      text: !short ? `${a.name}够付接下来的 ${[...new Set(ups.map((u) => u.r.name))].join('、')}`
        : `${md(short.date)}扣 ${short.r.name} ${money(short.r.amount, '$')} 时不够`,
      action: short ? `在 ${md(short.date)}前给 ${a.name} 充值至少 ${money(Math.ceil(short.need), '$')}。` : null,
    });
  }
  // 6. 待收回 / 我欠别人
  const rc = receivables(data);
  if (rc.claims.length || rc.people.length) {
    const lateClaim = rc.claims.find((c) => c.pending > 0 && c.since && daysBetween(c.since, today) >= CLAIM_REMIND_DAYS);
    const latePerson = rc.people.find((x) => x.net > 0 && x.since && daysBetween(x.since, today) >= PERSON_REMIND_DAYS);
    const lateOwe = rc.people.find((x) => x.net < 0 && x.since && daysBetween(x.since, today) >= PERSON_REMIND_DAYS);
    const late = lateOwe || lateClaim || latePerson;
    const parts = [];
    if (rc.toMe) parts.push(`别人欠你 ${money(rc.toMe)}`);
    if (rc.iOwe) parts.push(`你欠别人 ${money(rc.iOwe)}`);
    out.push({
      key: 'owed', name: '待收回', value: money(rc.toMe),
      level: late ? 'warn' : 'good',
      text: parts.join('，') || '都结清了',
      action: lateOwe ? `记得还${lateOwe.person.name} ${money(-lateOwe.net)}（已经 ${daysBetween(lateOwe.since, today)} 天）。`
        : lateClaim ? `「${lateClaim.claim.name}」垫的 ${money(lateClaim.pending)} 已经 ${daysBetween(lateClaim.since, today)} 天没报回来，问一下进度。`
          : latePerson ? `提醒${latePerson.person.name}还 ${money(latePerson.net)}（已经 ${daysBetween(latePerson.since, today)} 天）。` : null,
    });
  }

  // 7. 每月对账
  if (needsReconcile(data, today)) {
    out.push({
      key: 'reconcile', name: '对账', value: '该对了',
      level: 'warn', text: `${data.lastReconciled ? `上次是 ${md(data.lastReconciled)}` : '还没对过'}，花 1 分钟对一下各账户余额`,
      action: `${RECONCILE_DAYS} 天没对账了：到「更多 → 对账」看一眼各账户的实际余额，对不上的填一下。`,
    });
  }

  // 8. 个税退税（汇算期里，去年兼职被预扣过个税、还没办）
  const ty = taxSeason(today);
  if (ty) {
    const tx = taxYear(data, ty);
    if (tx.withheld > 0 && !tx.done) {
      out.push({
        key: 'tax', name: '个税退税', value: money(tx.withheld),
        level: 'warn', text: `${ty} 年兼职被预扣的个税，可以申请退了`,
        action: `${ty} 年兼职被预扣了 ${money(tx.withheld)} 个税，${md(`${ty + 1}-${TAX_TO}`)}前在「个人所得税」App 做年度汇算，多扣的能退回来。到「更多 → 个税退税」看步骤。`,
      });
    }
  }

  // 9. 订阅体检（每 3 个月）
  const sr = subReviewDue(data, today);
  if (sr) {
    out.push({
      key: 'subs', name: '订阅体检', value: `${sr.days} 天没看`,
      level: 'warn', text: '每 3 个月看一眼：每个订阅还值不值',
      action: '订阅该体检了：到「更多 → 订阅」看一眼每个还用不用、能不能降档。',
    });
  }

  for (const plan of data.prepaidPlans || []) {
    if (today >= addDays(plan.until, -30) && today <= addDays(plan.until, 30)) {
      out.push({ key: `expiry-${plan.id}`, name: `${plan.name}套餐`, value: md(plan.until),
        level: 'warn', text: `${plan.until} 到期`, action: `请确认${plan.name}新资费，${plan.until} 后停止自动记账。` });
      continue;
    }
    const g = data.goals.find((x) => x.yearly === plan.id && !x.status);
    if (g && g.by <= addDays(today, 14)) out.push({ key: `reload-${g.id}`, name: g.name, value: md(g.by),
      level: 'warn', text: '待充值', action: `请核对余额，充值后到专项记转账，还差 ${money(g.target - specialSpent(data, g.id))}。` });
  }

  // 年费提醒（只提醒，不自动记）
  for (const u of upcoming(data, today, 40).filter((x) => x.r.remindOnly)) {
    out.push({
      key: `yearly-${u.r.id}`, name: u.r.name, value: money(u.r.amount),
      level: 'warn', text: `${md(u.date)}续费`, action: u.r.note || '到期前决定还续不续。',
    });
  }

  const worst = out.some((x) => x.level === 'bad') ? 'bad' : out.some((x) => x.level === 'warn') ? 'warn' : 'good';
  // 单独某一组超了（整体还在预算里）：首页那句话不说「一切正常」，轻轻提一句
  const overGroups = GROUPS.filter((g) => LIVING.includes(g.id) && data.budget?.[g.id] && st.spent[g.id] > data.budget[g.id] * part.factor)
    .map((g) => ({ id: g.id, name: g.name, over: st.spent[g.id] - data.budget[g.id] * part.factor }));
  return { period: p, stats: st, assets, items: out, level: worst, left, perDay: left / daysLeft, daysLeft, overGroups };
}

// 首页最上面那一句话
export function headline(hl) {
  const bad = hl.items.filter((x) => x.level === 'bad');
  const warn = hl.items.filter((x) => x.level === 'warn');
  if (bad.length) return { title: bad.length > 1 ? `有 ${bad.length} 件事需要处理` : '有件事需要处理', text: bad[0].action };
  if (warn.length) return { title: `有 ${warn.length} 件事留意一下`, text: warn[0].action || warn[0].text };
  const over = hl.overGroups || [];
  if (over.length) {
    return { title: '整体还在计划里', text: `${over.map((g) => `${g.name}超了 ${money(g.over)}`).join('，')}，别的组省下的能补上。` };
  }
  return { title: '一切正常', text: null }; // 2026-10-27 用户要的：只有四个字，下面不写话
}
