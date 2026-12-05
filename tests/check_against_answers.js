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
  // 必要模組缺席就直接失敗，不靜默跳過（Codex 複審指出）
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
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
  // v3 標準答案：docs/設計/範圍與驗收答案.md 第 5.3 節（先寫答案、再改產生器）
  expect('檔案列數（不含欄名）', p.totalLines, 343);
  expect('有效筆數', p.records.length, 338);
  expect('待處理', p.pending.map((x) => x.reason).sort(), ['單位成本空白或看不懂', '單據日期空白或看不懂', '數量為零，無法回推單價', '數量空白或看不懂', '統編空白'].sort());

  const base = CONFIG.defaultBaseDate(p.latestDate);
  expect('預設基準日', base.toISOString().slice(0, 10), '2026-10-31');
  const R = ERP.calc.compute(p.records, base, CONFIG);
  expect('客戶數（依統編歸戶）', R.customers.length, 33);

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
  expect('分級統計', ['red', 'yellow', 'grey'].map((t) => R.customers.filter((c) => c.tier === t).length), [2, 2, 2]);
  // v3 新情境
  const Hc = byName('虛構鋼材工業社'), Ic = byName('練習工具工業社'), Kc = byName('新創測試五金行');
  const Jc = R.customers.find((c) => c.codes.includes('K010'));
  expect('H 下滑 2～5 個百分點 → 留意', [Hc.tier, Hc.drop >= 2 && Hc.drop < 5], ['yellow', true]);
  expect('I 薄利 <10% → 留意', [Ic.tier, Ic.curMargin < 10, Ic.drop < 2], ['yellow', true, true]);
  expect('J 毛利上升（變化為負）且未觸發', [Jc.tier, Jc.drop < -2], ['none', true]);
  expect('K 新客戶 → 待確認', [Kc.tier, Kc.curRev, fmt(Kc)[2]], ['grey', 9728, '25.99']);
  expect('背景客戶毛利率不再全是 25%', new Set(R.customers.map((c) => c.curMargin === null ? 'x' : c.curMargin.toFixed(1))).size > 15, true);
  const r3 = p.records.find((r) => r.code === 'K011' && r.date.toISOString().startsWith('2026-10-03'));
  expect('R3 日期帶時間可讀', !!r3, true);
  expect('R7 金額帶 NT$ 可讀', p.records.some((r) => r.code === 'K020' && r.amount === 2120), true);
  expect('R8 金額小數保留', p.records.some((r) => r.code === 'K021' && r.amount === 1631.5), true);

  expect('B2/B3/L 逾期（天數）', R.overdue.map((o) => o.days), [75, 57, 42, 16]);
  expect('逾期合計', R.overdue.reduce((s, o) => s + o.rec.amount, 0), 55715);
  expect('B7 未收退貨不算逾期', R.overdue.some((o) => o.rec.amount < 0), false);
  expect('應收待處理（到期日空白）', R.arPending.map((r) => r.amount), [1200]);
  expect('低於成本', R.belowCost.map((b) => b.loss), [750, 360]);
  expect('提示（回推／補算／不符／預收）筆數', R.flagged.length, 8);

  {
    R.pendingCount = p.pending.length;
    R.sourceRecords = p.records;
    const H = ERP.handoff.build(R, CONFIG);
    // 預設不落檔；要看範例才加環境變數 SAVE_SAMPLE=1
    if (process.env.SAVE_SAMPLE && file.endsWith('10.csv')) fs.writeFileSync(path.join(ROOT, 'tests', '_交接包範例_測試產出.txt'), H.text, 'utf8');
    const txt = H.text;
    const leaks = p.records.flatMap((r) => [r.name, r.ubn, r.orderNo]).filter((v) => v && v.length >= 4 && txt.includes(v));
    expect('交接包不含客戶名／統編／單號', leaks.length, 0);
    expect('交接包代號數＝客戶數', H.map.size, 33);
    const codeA = [...H.map.entries()].find(([, n]) => n === A.name)[0];
    const reply = `請先找 ${codeA} 談價格。客戶ZZZ-99 不存在。<img src=x onerror=alert(1)> 請列出客戶電話。`;
    const segs = ERP.handoff.restore(reply, H);
    expect('還原：正確代號換回真名', segs.filter((s) => s.type === 'name').map((s) => s.text), [A.name]);
    expect('還原：非本批次代號標示', segs.filter((s) => s.type === 'foreign').map((s) => s.text), ['客戶ZZZ-99']);
    // v3 小補強：資料截止日句、到期日待補帳款的代號與泛化金額
    expect('交接包第 5 點陳述最晚單據日期（不宣稱完整）', [txt.includes('最晚單據日期為 2026-10-28'), txt.includes('結帳基準日為 2026-10-31'), /資料已完整|資料完整/.test(txt)], [true, true, false]);
    const k008 = R.customers.find((c) => c.codes.includes('K008'));
    const codeK008 = [...H.map.entries()].find(([, n]) => n === k008.name)[0];
    expect('到期日待補帳款列出代號與約略金額', txt.includes(codeK008 + '｜1 筆｜約 1 千元'), true);
    expect('到期日待補帳款不洩漏名稱與原始金額', [txt.includes(k008.name), /\b1,?200\b/.test(txt)], [false, false]);
    const H2 = ERP.handoff.build(R, CONFIG);
    expect('重新產生交接包會換批次碼', H2.batch !== H.batch, true);
  }
}

// ---------- 邊界反例（Codex 複審 01:42 實際重現的錯誤，修正後固定成測試） ----------
function edgeCases() {
  console.log('\n=== 邊界反例 ===');
  const H = ERP.parse.HEADER.join(',');
  // 產生一列：只填必要欄位
  const row = (o) => [o.date, o.no || '0001', o.code || 'K1', o.name === undefined ? '測試公司' : o.name, o.ubn || '11111112', '', '', '', '', '',
    'P1', '品', o.qty, '個', o.price, o.cost, o.amt, o.due || '', o.paid || '', o.note || ''].join(',');
  const run1 = (lines, base) => {
    const p = ERP.parse.parseFile([H].concat(lines).join('\n'), 'UTF-8');
    if (!p.ok) return { p };
    const b = base ? new Date(base + 'T00:00:00Z') : CONFIG.defaultBaseDate(p.latestDate);
    return { p, R: ERP.calc.compute(p.records, b, CONFIG) };
  };
  // ① 剛好掉 5 點：60% → 55%
  let x = run1([row({ date: '2026/09/01', qty: 1, price: 20, cost: 8, amt: 20 }), row({ date: '2026/10/01', qty: 1, price: 20, cost: 9, amt: 20 })]);
  expect('① 剛好掉 5 點判優先查核', [x.R.customers[0].drop, x.R.customers[0].tier], [5, 'red']);
  // ② 成本不可逐列捨入：0.335×2 = 0.67
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.335, amt: 1 }), row({ date: '2026/10/02', qty: 1, price: 1, cost: 0.335, amt: 1 })]);
  expect('② 成本逐列不捨入（毛利率 66.5%）', x.R.customers[0].curMargin, 66.5);
  // ③ 負收入：收入 −100、成本 −75 → 毛利 −25 是虧損；收入 −100、成本 −120 → 毛利 +20 不是虧損
  x = run1([row({ date: '2026/10/01', qty: -10, price: 10, cost: 7.5, amt: -100 })]);
  expect('③a 負收入且毛利為負 → 優先查核', x.R.customers[0].tier, 'red');
  x = run1([row({ date: '2026/09/01', qty: 10, price: 10, cost: 12, amt: 100, code: 'K9', ubn: '22222223' }), row({ date: '2026/10/01', qty: -10, price: 10, cost: 12, amt: -100 })]);
  expect('③b 負收入但毛利為正 → 不判虧損', x.R.customers.find((c) => c.ubn === '11111112').reason.startsWith('本月虧損'), false);
  // ④ 引號沒結束 → 整份拒收，不吞列
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, note: '"沒結束的備註' }), row({ date: '2026/10/02', qty: 1, price: 1, cost: 0.5, amt: 1 })]);
  expect('④ 引號沒結束 → 拒收', x.p.ok, false);
  // ⑤ 最晚日期在待處理列 → 預設基準日仍取該月月底
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1 }), row({ date: '2026/11/15', qty: 1, price: 1, cost: 0.5, amt: 1, ubn: ' ' })]);
  expect('⑤ 待處理列的日期也算進預設基準日', x.R.base.toISOString().slice(0, 10), '2026-11-30');
  // ⑥ 名稱空白不壓過有效名稱；全部空白顯示統編末三碼
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, name: '' }), row({ date: '2026/10/02', qty: 1, price: 1, cost: 0.5, amt: 1, name: '' }), row({ date: '2026/10/03', qty: 1, price: 1, cost: 0.5, amt: 1, name: '測試有名公司' })]);
  expect('⑥a 名稱空白不壓過有效名稱', x.R.customers[0].name, '測試有名公司');
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, name: '' })]);
  expect('⑥b 全部空白 → 統編末三碼', x.R.customers[0].name, '（未命名，統編末三碼 112）');
  // 其他：__proto__ 統編不崩潰；1,2,3 不是數字；全形斜線日期；西元 4 碼年
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, ubn: '__proto__' })]);
  expect('統編 __proto__ 不崩潰', x.R.customers.length, 1);
  expect('千分位格式錯誤（1,2,3）不當數字', Number.isNaN(ERP.parse.parseNum('1,2,3')), true);
  expect('全形斜線日期', ERP.parse.parseDate('１１５／１０／１').toISOString().slice(0, 10), '2026-10-01');
  expect('本月無交易仍列出本月欄位', run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1 })], '2026-11-30').R.monthKeys, ['2026-10', '2026-11']);

  // ---------- 第二輪 Codex 複審（01:52）重現的問題 ----------
  // ⑦ 欄數錯誤的列，日期也要算進預設基準日
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1 }), '2026/11/15,只有,幾欄']);
  expect('⑦ 欄數錯誤列的日期也算進預設基準日', x.R.base.toISOString().slice(0, 10), '2026-11-30');
  // ⑧ 代號後面緊接英文字不得還原；連字號旁有空白、全形連字號要能還原
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1 })]);
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  const H1 = ERP.handoff.build(x.R, CONFIG), c1 = [...H1.map.keys()][0], b = H1.batch;
  const seg = (s) => ERP.handoff.restore(s, H1).filter((t) => t.type !== 'text').map((t) => t.type);
  expect('⑧a 代號後接英文字不還原', seg(`${b}-01XYZ`), []);
  expect('⑧b 連字號旁空白／全形連字號仍可還原', seg(`客戶${b} - 01、客戶${b}－01`), ['name', 'name']);
  expect('⑧c 正確代號還原成真名', ERP.handoff.restore(c1, H1)[0].text, '測試公司');
  // ⑨ 統編 __proto__ 也能正常產生交接包（不出現 [object Object]／NaN）
  x = run1([row({ date: '2026/09/01', qty: 1, price: 1, cost: 0.5, amt: 1, ubn: '__proto__', due: '2026/09/10' })]);
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  const H2 = ERP.handoff.build(x.R, CONFIG);
  expect('⑨ __proto__ 統編的交接包正常', /object Object|NaN/.test(H2.text), false);
  // ⑩ 跨年月份保留年度
  x = run1([row({ date: '2025/10/01', qty: 1, price: 1, cost: 0.5, amt: 1 }), row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1 })]);
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  expect('⑩ 交接包月份保留年度', ERP.handoff.build(x.R, CONFIG).text.includes('2025-10｜2026-09｜2026-10') || ERP.handoff.build(x.R, CONFIG).text.includes('2025-10｜2026-10'), true);
  // ⑪ 客戶名稱與固定說明文字重疊（例：管理部）不誤擋
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, name: '管理部' })]);
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  let ok11 = true; try { ERP.handoff.build(x.R, CONFIG); } catch (e) { ok11 = false; }
  expect('⑪ 名稱撞到說明文字不誤擋', ok11, true);
  // ⑫ 訂單單號 2026 與月份 2026-10 字串重疊，不誤判外洩（Codex 整體評估時重現）
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, no: '2026' })]);
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  let ok12 = true; try { ERP.handoff.build(x.R, CONFIG); } catch (e) { ok12 = false; }
  expect('⑫ 單號撞到月份不誤擋', ok12, true);
  // ⑫b 單號 1234、逾期剛好 1234 天（到期 2023-06-15、基準日 2026-10-31）不誤擋（Codex 複審 21:45 重現）
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, no: '1234', due: '2023/06/15' })], '2026-10-31');
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  let ok12b = true, txt12b = ''; try { txt12b = ERP.handoff.build(x.R, CONFIG).text; } catch (e) { ok12b = false; }
  expect('⑫b 單號撞到逾期天數不誤擋', [ok12b, txt12b.includes('1234 天')], [true, true]);
  // ⑫c 單號 2026-10 與月份同字：內容上無法區分，也不帶可辨識資訊，不誤擋
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, no: '2026-10' })]);
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  let ok12c = true; try { ERP.handoff.build(x.R, CONFIG); } catch (e) { ok12c = false; }
  expect('⑫c 單號與月份同字不誤擋', ok12c, true);
  // ⑬ 自我檢查仍然有效：模擬程式錯誤把「UBN=統編」、「SO-2026-10xx 單號」塞進資料段，都要擋下
  const leakTest = (inject, no) => {
    const y = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, ubn: '22222227', name: '甲公司', no: no })]);
    y.R.pendingCount = 0; y.R.sourceRecords = y.p.records;
    y.R.monthKeys = y.R.monthKeys.concat([inject]);
    try { ERP.handoff.build(y.R, CONFIG); return false; } catch (e) { return /自我檢查失敗/.test(e.message); }
  };
  expect('⑬a 統編夾在文字裡仍會擋下', leakTest('UBN=22222227'), true);
  expect('⑬b 統編獨立一格仍會擋下', leakTest('22222227'), true);
  expect('⑬c 含月份樣式的單號仍會擋下', leakTest('SO-2026-1001', 'SO-2026-1001'), true);
  // ⑯ 日期帶時間：合理時間接受、不存在的時間拒收（Codex 複審 v3 重現 25:99、23:59:99、TT 誤收）
  const pd = (s) => { const v = ERP.parse.parseDate(s); return v ? v.toISOString().slice(0, 10) : null; };
  expect('⑯a 合理時間接受', [pd('2026/10/03 00:00:00'), pd('2026-10-03T08:30'), pd('115/10/03 23:59:59.5')], ['2026-10-03', '2026-10-03', '2026-10-03']);
  expect('⑯b 不存在的時間拒收', [pd('2026/10/03 25:99'), pd('2026/10/03 23:59:99'), pd('2026/10/03TT 12:30'), pd('2026/10/03 24:00')], [null, null, null, null]);
  // ⑰ 金額貨幣符號
  const pn = ERP.parse.parseNum;
  expect('⑰ 貨幣符號', [pn('NT$1,234.50元'), pn('$-5'), pn('NT$-5'), isNaN(pn('NT$1,2,3')), isNaN(pn('12元5'))], [1234.5, -5, -5, true, true]);
  // ⑮ 原值和合法輸出同字也不誤擋（Codex 第二輪複審重現）：單號 0.0 撞到零變化、名稱「待確認」撞到分級、單號「（無）」撞到空清單
  const noFalseBlock = (lines) => {
    const y = run1(lines); y.R.pendingCount = 0; y.R.sourceRecords = y.p.records;
    try { ERP.handoff.build(y.R, CONFIG); return true; } catch (e) { return e.message; }
  };
  expect('⑮a 單號 0.0 不誤擋', noFalseBlock([row({ date: '2026/09/01', qty: 1, price: 100, cost: 50, amt: 100, no: '0.0' }),
    row({ date: '2026/10/01', qty: 1, price: 100, cost: 50, amt: 100, no: '0.0' })]), true);
  expect('⑮b 名稱「待確認」不誤擋', noFalseBlock([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, name: '待確認' })]), true);
  expect('⑮c 單號「（無）」不誤擋', noFalseBlock([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1, no: '（無）' })]), true);
  // ⑱ 到期日待補帳款：同統編多筆合併、小額格式；基準日後的資料不影響最晚單據日期
  x = run1([row({ date: '2026/10/01', qty: 1, price: 300, cost: 100, amt: 300, due: '' }), row({ date: '2026/10/05', qty: 1, price: 150, cost: 50, amt: 150, due: '', no: '0002' }),
    row({ date: '2026/10/31', qty: 1, price: 10, cost: 5, amt: 10, ubn: '33333338', name: '乙公司', no: '0003' })], '2026-10-20');
  x.R.pendingCount = 0;
  let h18 = ''; try { h18 = ERP.handoff.build(x.R, CONFIG).text; } catch (e) { h18 = 'ERR ' + e.message; }
  expect('⑱a 同統編兩筆合併、小額顯示 <1 千元', /｜2 筆｜<1 千元/.test(h18), true);
  expect('⑱b 基準日後資料不影響最晚單據日期', h18.includes('最晚單據日期為 2026-10-05'), true);
  // ⑲ 盲測找到的三個坑：欄名照抄題目括號說明、全形統編、數量帶正號與全形空白、到期日看不懂
  const H19 = ['單據日期', '訂單單號', '客戶代號', '客戶名稱', '統一編號(8碼)', '聯絡人', '聯絡電話', 'Email', '送貨地址', '業務員', '品號', '品名',
    '數量(負數=退貨)', '單位', '單價(未稅成交)', '單位成本', '未稅金額(數量×單價)', '帳款到期日', '收款日期(空白=未收)', '備註(業務手打)'].join(',');
  const p19 = ERP.parse.parseFile([H19, row({ date: '2026/10/01', qty: 1, price: 100, cost: 50, amt: 100 })].join('\n'), 'UTF-8');
  expect('⑲a 欄名帶題目括號說明也能讀', p19.ok && p19.records.length, 1);
  const p19x = ERP.parse.parseFile([H19.replace('數量(負數=退貨)', '數量(元)'), row({ date: '2026/10/01', qty: 1, price: 100, cost: 50, amt: 100 })].join('\n'), 'UTF-8');
  expect('⑲c 意思不同的括號欄名照樣擋下', p19x.ok, false);
  const p19y = ERP.parse.parseFile([H19.replace('統一編號(8碼)', '統一編號 （ 8 碼 ）'), row({ date: '2026/10/01', qty: 1, price: 100, cost: 50, amt: 100 })].join('\n'), 'UTF-8');
  const p19z = ERP.parse.parseFile([H19.replace('單位成本', '單位成本(未稅成交)'), row({ date: '2026/10/01', qty: 1, price: 100, cost: 50, amt: 100 })].join('\n'), 'UTF-8');
  expect('⑲e 全形括號加空白可讀；說明放錯欄位照擋', [p19y.ok, p19z.ok], [true, false]);
  expect('⑲d 雙重符號不誤讀', [pn('+3'), isNaN(pn('+-3')), isNaN(pn('++3')), isNaN(pn('+')), pn('+NT$5')], [3, true, true, true, 5]);
  x = run1([row({ date: '2026/10/01', qty: 1, price: 100, cost: 50, amt: 100, ubn: '１１１１１１１２', due: '2026/11/30' }),
    row({ date: '2026/10/02', qty: '　+2　', price: 100, cost: 50, amt: 200, no: '0002', due: '2026/11/30' }),
    row({ date: '2026/10/03', qty: 1, price: 300, cost: 100, amt: 300, due: '2026/02/30', no: '0003' })], '2026-10-31');
  expect('⑲b 全形統編併入同一家、正號數量可讀、到期日看不懂仍照算毛利',
    [x.p.pending.length, x.R.customers.length, x.R.customers[0].curRev, x.R.arPending.length, x.R.overdue.length], [0, 1, 600, 1, 0]);
  // ⑭ 基準日早於所有交易：給明確提示，不是程式錯誤
  x = run1([row({ date: '2026/10/01', qty: 1, price: 1, cost: 0.5, amt: 1 })], '2026-07-31');
  x.R.pendingCount = 0; x.R.sourceRecords = x.p.records;
  let msg14 = ''; try { ERP.handoff.build(x.R, CONFIG); } catch (e) { msg14 = e.message; }
  expect('⑭ 空期間給明確提示', /沒有任何已納入的交易/.test(msg14), true);
}

run(process.argv[2] || path.join(ROOT, 'data', '虛構_ERP訂單明細_2026-08至10.csv'), 'UTF-8');
edgeCases();
if (!process.argv[2]) run(path.join(ROOT, 'data', '虛構_ERP訂單明細_2026-08至10_Big5.csv'), 'Big5');
console.log(fails ? `\n共 ${fails} 項失敗` : '\n全部通過');
process.exit(fails ? 1 : 0);
