// 盲測比對：用工具的 parse/calc 跑 Codex 獨立出題的盲測檔，和 answers.md 的手算表逐格比
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const ctx = { console, TextDecoder, crypto: require('crypto').webcrypto }; ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['config', 'parse', 'calc', 'handoff']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f + '.js'), 'utf8'), ctx);
const { ERP, CONFIG } = ctx;
const md = fs.readFileSync(path.join(__dirname, 'blind', 'answers.md'), 'utf8');

// 取某 blind 段落下某小節的 markdown 表格
function table(blind, heading) {
  const start = md.indexOf('## ' + blind);
  const end = md.indexOf('\n## ', start + 5);
  const sec = md.slice(start, end < 0 ? undefined : end);
  const h = sec.indexOf('### ' + heading);
  if (h < 0) return [];
  const rest = sec.slice(h).split('\n').slice(1);
  const rows = [];
  let started = false;
  for (const ln of rest) {
    if (ln.startsWith('|')) { started = true; rows.push(ln.split('|').slice(1, -1).map(s => s.trim())); }
    else if (started) break;
  }
  return rows.slice(2); // 去表頭與分隔線
}
const num = s => s === '未知' || s === '空白' ? null : Number(String(s).replace(/,|%/g, ''));
const f2 = x => (Math.round(x * 100) / 100).toFixed(2);
const f4 = x => x === null ? '不適用' : (Math.round(x * 10000) / 10000).toFixed(4);

let totalDiff = 0;
let curBlind = '';
const diffs = [];
function cmp(label, got, want) {
  if (String(got) !== String(want)) {
    totalDiff++;
    diffs.push(curBlind + '｜' + label + '｜' + got + '｜' + want);
    console.log('  ✗ ' + label + '｜工具=' + got + '｜答案=' + want);
  }
}

// 已核准的口徑差異（見 docs/驗證/盲測報告.md）：未稅金額空白但數量、單價都有時，
// 工具用「數量×單價」補算並標「請核對」；出題答案採「整列待處理」。
// 兩份盲測各一列，連帶影響該客戶本月與該月總額。必須「完全一致」才算通過：
// 少一格、多一格或數值不同，都視為非預期差異並回傳失敗。
const APPROVED = [
  'blind1.csv｜20001007 本月收入｜4575.00｜4095.00',
  'blind1.csv｜20001007 本月成本｜2767.00｜2482.00',
  'blind1.csv｜20001007 本月毛利率｜39.5191｜39.3895',
  'blind1.csv｜2029-01 收入｜20223.25｜19743.25',
  'blind1.csv｜2029-01 成本｜13239.33｜12954.33',
  'blind1.csv｜待處理列 94（未稅金額空白，收入無法確定；不得靜默）｜工具納入計算｜待處理',
  'blind2.csv｜40001005 本月收入｜3232.00｜2712.00',
  'blind2.csv｜40001005 本月成本｜2137.00｜1757.00',
  'blind2.csv｜40001005 本月毛利率｜33.8800｜35.2139',
  'blind2.csv｜2031-06 收入｜10773.00｜10253.00',
  'blind2.csv｜2031-06 成本｜8731.00｜8351.00',
  'blind2.csv｜待處理列 37（未稅金額空白，不得自行當成0或自行改）｜工具納入計算｜待處理',
];
const REQUIRED_SECTIONS = ['每客戶本月與上月', '月別總額核對', '逾期明細', '低於成本明細', '待處理明細與影響'];

for (const blind of ['blind1.csv', 'blind2.csv']) {
  curBlind = blind;
  for (const h of REQUIRED_SECTIONS) {
    const s = md.indexOf('## ' + blind), e = md.indexOf('\n## ', s + 5);
    const sec = s < 0 ? '' : md.slice(s, e < 0 ? undefined : e);
    if (!sec.includes('### ' + h)) cmp('答案檔缺少區段「' + h + '」', '缺', '有');
  }
  console.log('\n===== ' + blind + ' =====');
  const buf = fs.readFileSync(path.join(__dirname, 'blind', blind));
  const dec = ERP.parse.decode(buf);
  const text = dec.text.replace(/^﻿/, '');
  const p = ERP.parse.parseFile(text, dec.encoding);
  if (!p.ok) { console.log('解析失敗：' + p.error); totalDiff++; continue; }
  const base = CONFIG.defaultBaseDate(p.latestDate);
  const R = ERP.calc.compute(p.records, base, CONFIG);
  console.log('編碼 ' + dec.encoding + '｜資料列 ' + p.totalLines + '｜有效 ' + p.records.length + '｜待處理 ' + p.pending.length + '｜基準日 ' + base.toISOString().slice(0, 10) + '｜本月 ' + R.curKey + '｜上月 ' + R.prevKey);

  // 1) 每客戶本月／上月
  console.log('[每客戶]');
  const custRows = table(blind, '每客戶本月與上月');
  for (const r of custRows) {
    const [ubn, , cr, cc, cm, pr, pc, pm] = r;
    const c = R.customerByUbn.get(ubn);
    if (!c) { cmp(ubn + ' 是否存在', '無', '有'); continue; }
    const prev = c.series.find(s => s.month === R.prevKey) || { rev: 0, cost: 0 };
    const pmg = prev.rev ? (prev.rev - prev.cost) / prev.rev * 100 : null;
    cmp(ubn + ' 本月收入', f2(c.curRev), f2(num(cr)));
    cmp(ubn + ' 本月成本', f2(c.curCost), f2(num(cc)));
    cmp(ubn + ' 本月毛利率', f4(c.curMargin), cm === '不適用' ? '不適用' : f4(num(cm)));
    cmp(ubn + ' 上月收入', f2(prev.rev), f2(num(pr)));
    cmp(ubn + ' 上月成本', f2(prev.cost), f2(num(pc)));
    cmp(ubn + ' 上月毛利率', f4(pmg), pm === '不適用' ? '不適用' : f4(num(pm)));
  }
  const extra = [...R.customerByUbn.keys()].filter(u => !custRows.some(r => r[0] === u));
  if (extra.length) cmp('工具多出的客戶', extra.join(','), '（無）');

  // 2) 月別總額
  console.log('[月別總額]');
  for (const [m, rv, co] of table(blind, '月別總額核對')) {
    let rev = 0, cost = 0;
    R.customers.forEach(c => { const s = c.series.find(x => x.month === m); if (s) { rev += s.rev; cost += s.cost; } });
    cmp(m + ' 收入', f2(rev), f2(num(rv)));
    cmp(m + ' 成本', f2(cost), f2(num(co)));
  }

  // 3) 逾期
  console.log('[逾期]');
  const odWant = table(blind, '逾期明細');
  const odGot = new Map(R.overdue.map(o => [o.rec.excel, o]));
  for (const r of odWant) {
    const ex = Number(r[0]), o = odGot.get(ex);
    if (!o) { cmp('逾期列 ' + ex, '沒列', '有'); continue; }
    cmp('逾期列 ' + ex + ' 金額', f2(o.rec.amount), f2(num(r[3])));
    cmp('逾期列 ' + ex + ' 天數', o.days, Number(r[6]));
    cmp('逾期列 ' + ex + ' 單號', o.rec.orderNo, r[1]);
    odGot.delete(ex);
  }
  if (odGot.size) cmp('工具多列的逾期', [...odGot.keys()].join(','), '（無）');
  console.log('  逾期 工具 ' + R.overdue.length + ' 列／答案 ' + odWant.length + ' 列');

  // 4) 低於成本（逐品項）
  console.log('[低於成本]');
  const bcWant = table(blind, '低於成本明細').filter(r => /^\d+$/.test(r[0]) && r.length === 8);
  const bcGot = new Map(R.belowCost.map(b => [b.rec.excel, b]));
  for (const r of bcWant) {
    const ex = Number(r[0]);
    if (!bcGot.has(ex)) cmp('低於成本列 ' + ex, '沒列', '有');
    bcGot.delete(ex);
  }
  if (bcGot.size) cmp('工具多列的低於成本', [...bcGot.keys()].join(','), '（無）');
  console.log('  低於成本 工具 ' + R.belowCost.length + ' 列／答案 ' + bcWant.length + ' 列');

  // 5) 待處理
  console.log('[待處理]');
  const pdWant = table(blind, '待處理明細與影響');
  const pdGot = new Map(p.pending.map(x => [x.excel, x]));
  const arGot = new Map(R.arPending.map(x => [x.excel, x]));
  for (const r of pdWant) {
    const ex = Number(r[0]), finOnly = /^納入財務/.test(r[5]);
    if (finOnly) { if (!arGot.has(ex)) cmp('帳齡待處理列 ' + ex, pdGot.has(ex) ? '整列待處理' : '沒列', '納入財務＋帳齡待處理'); arGot.delete(ex); }
    else { if (!pdGot.has(ex)) cmp('待處理列 ' + ex + '（' + r[4].slice(0, 18) + '）', '工具納入計算', '待處理'); pdGot.delete(ex); }
  }
  if (pdGot.size) cmp('工具多列的待處理', [...pdGot.values()].map(x => x.excel + ':' + x.reason).join('；'), '（無）');
  if (arGot.size) cmp('工具多列的帳齡待處理', [...arGot.keys()].join(','), '（無）');
  p.pending.forEach(x => console.log('  工具待處理 第 ' + x.excel + ' 列：' + x.reason));
  R.arPending.forEach(x => console.log('  工具帳齡待處理 第 ' + x.excel + ' 列'));

  // 6) 交接包能產出、無真名
  const H = ERP.handoff.build(Object.assign(R, { pendingCount: p.pending.length }), CONFIG);
  const txt = H.text || H;
  const leak = p.records.map(r => r.name).filter(n => n && String(txt).includes(n));
  cmp('交接包含真名', leak.length, 0);
}
console.log('\n差異合計：' + totalDiff);
const unexpected = diffs.filter(d => !APPROVED.includes(d));
const missing = APPROVED.filter(a => !diffs.includes(a));
if (unexpected.length || missing.length) {
  unexpected.forEach(d => console.log('  非預期差異：' + d));
  missing.forEach(a => console.log('  已核准差異未出現（口徑或答案已變，請重新確認）：' + a));
  console.log('結果：失敗');
  process.exit(1);
}
console.log('結果：通過（差異全部屬於 docs/驗證/盲測報告.md 記載的 ' + APPROVED.length + ' 格已核准口徑差異）');
process.exit(0);
