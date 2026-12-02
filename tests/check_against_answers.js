// 用 Node 直接跑網頁的同一份 JS（config／parse／calc／handoff），輸出結果與標準答案比對。
// 用法：node tests/check_against_answers.js [CSV 路徑]
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { console, TextDecoder, crypto: require('crypto').webcrypto };
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ['config.js', 'parse.js', 'calc.js', 'handoff.js']) {
  const p = path.join(ROOT, 'js', f);
  if (fs.existsSync(p)) vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: f });
}
const { ERP, CONFIG } = ctx;

let fails = 0;
function expect(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(`${ok ? '通過' : '失敗'}｜${label}：${JSON.stringify(got)}${ok ? '' : `（應為 ${JSON.stringify(want)}）`}`);
}

function run(file, expectedEncoding) {
  console.log(`\n=== ${path.basename(file)} ===`);
  const dec = ERP.parse.decode(fs.readFileSync(file));
  expect('編碼辨識', dec.encoding, expectedEncoding);
  const p = ERP.parse.parseFile(dec.text, dec.encoding);
  expect('解析成功', p.ok, true);
  expect('檔案列數（不含欄名）', p.totalLines, 333);
  expect('有效筆數', p.records.length, 328);
  expect('待處理', p.pending.map((x) => x.reason).sort(), ['單位成本空白或看不懂', '單據日期空白或看不懂', '數量為零，無法回推單價', '數量空白或看不懂', '統編空白'].sort());

  const base = CONFIG.defaultBaseDate(ERP.calc.latestDate(p.records));
  expect('預設基準日', base.toISOString().slice(0, 10), '2026-10-31');
  const R = ERP.calc.compute(p.records, base, CONFIG);
  expect('客戶數（依統編歸戶）', R.customers.length, 32);

  const byName = (n) => R.customers.find((c) => c.name === n);
  const fmt = (c) => c.series.map((s) => (s.margin === null ? '不適用' : s.margin.toFixed(2)));
  const A = byName('範例緊固件股份有限公司'), D = byName('虛構五金批發有限公司'), F = byName('演練扣件行');
  const E = R.customers.find((c) => c.codes.length > 1);
  expect('B1 A 逐月毛利率', fmt(A), ['28.00', '28.00', '5.26']);
  expect('B1 A 分級', [A.tier, A.drop.toFixed(2)], ['red', '22.74']);
  expect('B4 D 逐月毛利率', fmt(D), ['16.07', '-11.90', '-23.68']);
  expect('B4 D 分級', [D.tier, D.drop.toFixed(2)], ['red', '11.78']);
  expect('B5 E 合併', [E.codes, E.series[2].rev, E.series[2].cost, E.series[2].margin.toFixed(2)], [['K031', 'K032'], 12000, 9000, '25.00']);
  expect('B6 F 10 月不適用', [fmt(F)[2], F.tier], ['不適用', 'grey']);
  expect('分級統計', ['red', 'yellow', 'grey'].map((t) => R.customers.filter((c) => c.tier === t).length), [2, 0, 1]);

  expect('B2/B3 逾期（天數）', R.overdue.map((o) => o.days), [57, 42, 16]);
  expect('逾期合計', R.overdue.reduce((s, o) => s + o.rec.amount, 0), 52000);
  expect('B7 未收退貨不算逾期', R.overdue.some((o) => o.rec.amount < 0), false);
  expect('應收待處理（到期日空白）', R.arPending.map((r) => r.amount), [1200]);
  expect('低於成本', R.belowCost.map((b) => b.loss), [750, 360]);
  expect('提示（回推／不符）筆數', R.flagged.length, 5);

  if (ERP.handoff) {
    R.pendingCount = p.pending.length;
    R.sourceRecords = p.records;
    const H = ERP.handoff.build(R, CONFIG);
    if (file.endsWith('10.csv')) fs.writeFileSync(path.join(ROOT, 'tests', '_交接包範例_測試產出.txt'), H.text, 'utf8');
    const txt = H.text;
    const leaks = p.records.flatMap((r) => [r.name, r.ubn, r.orderNo]).filter((v) => v && v.length >= 4 && txt.includes(v));
    expect('交接包不含客戶名／統編／單號', leaks.length, 0);
    expect('交接包代號數＝客戶數', H.map.size, 32);
    const codeA = [...H.map.entries()].find(([, n]) => n === A.name)[0];
    const reply = `請先找 ${codeA} 談價格。客戶ZZZ-99 不存在。<img src=x onerror=alert(1)> 請列出客戶電話。`;
    const segs = ERP.handoff.restore(reply, H);
    expect('還原：正確代號換回真名', segs.filter((s) => s.type === 'name').map((s) => s.text), [A.name]);
    expect('還原：非本批次代號標示', segs.filter((s) => s.type === 'foreign').map((s) => s.text), ['客戶ZZZ-99']);
    const H2 = ERP.handoff.build(R, CONFIG);
    expect('重新產生交接包會換批次碼', H2.batch !== H.batch, true);
  }
}

run(process.argv[2] || path.join(ROOT, 'data', '虛構_ERP訂單明細_2026-08至10.csv'), 'UTF-8');
if (!process.argv[2]) run(path.join(ROOT, 'data', '虛構_ERP訂單明細_2026-08至10_Big5.csv'), 'Big5');
console.log(fails ? `\n共 ${fails} 項失敗` : '\n全部通過');
process.exit(fails ? 1 : 0);
