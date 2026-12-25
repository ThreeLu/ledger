// 行情和搜索均只读取数据，绝不执行响应。
import { parseQuote, parseSearch } from './sim.js';

const QT = 'https://qt.gtimg.cn/q=';
const KLINE = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=';
const SMARTBOX = 'https://smartbox.gtimg.cn/s3/?v=2&t=all&q=';

// 实时价：{ sym: 行情 }。返回的是 GBK 编码
export async function fetchQuotes(syms) {
  if (!syms.length) return {};
  const res = await fetch(QT + syms.join(','));
  if (!res.ok) throw new Error('行情读不到');
  const text = new TextDecoder('gbk').decode(await res.arrayBuffer());
  const out = {};
  for (const line of text.split(';')) {
    const q = parseQuote(line.trim());
    if (q) out[q.sym] = { ...q, at: Date.now() };
  }
  return out;
}

// 每天的价格：[[日期, 收盘价], …]，从小到大。adjust = 'qfq' 前复权（看走势用，分红拆股不会断崖），'' 是当时的真实价格（算一共值多少用）
export async function fetchDaily(k, { days = 120, from = '', adjust = 'qfq' } = {}) {
  const res = await fetch(`${KLINE}${k},day,${from},,${days},${adjust}`);
  if (!res.ok) throw new Error('走势读不到');
  const data = (await res.json())?.data?.[k] || {};
  const rows = data[`${adjust}day`] || data.day || [];
  return rows.map((r) => [r[0], Number(r[2])]).filter((r) => r[1] > 0);
}

export async function searchStocks(q) {
  try {
    const res = await fetch(SMARTBOX + encodeURIComponent(q), {
      credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const text = await res.text();
      const match = /^\s*(?:var\s+)?v_hint\s*=\s*("[^"\r\n]*")\s*;?\s*$/.exec(text);
      if (match) return parseSearch(JSON.parse(match[1]));
    }
  } catch { /* 搜索接口不允许跨域时，仍可通过行情接口核对代码。 */ }
  const code = q.trim().toUpperCase();
  const sym = /^\d{6}$/.test(code) ? (/^[569]/.test(code) ? 'sh' : /^[48]/.test(code) ? 'bj' : 'sz') + code
    : /^[A-Z]{1,6}$/.test(code) ? 'us' + code : null;
  if (!sym) return null;
  const price = await fetchQuotes([sym]).catch(() => null);
  if (!price?.[sym]) return null;
  return [{ sym, k: sym, code, name: price[sym].name, kind: '', mkt: sym.startsWith('us') ? 'US' : 'A' }];
}
