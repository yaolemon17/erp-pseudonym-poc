// 交叉比對：網頁的 JavaScript 與獨立的 Python 驗算，逐客戶 × 逐月比對收入、成本、毛利率、分級，再逐筆比對逾期、待處理、請核對。
// 兩邊各自「通過」不代表一致；這支程式確認兩套獨立實作算出同一個答案。任何一邊失敗或資料缺漏都算不一致。
// 用法：node tests/cross_check.js（需要 python 在 PATH）
const fs = require('fs'), path = require('path'), vm = require('vm'), os = require('os');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CSV = path.join(ROOT, 'data', '虛構_ERP訂單明細_2026-08至10.csv');

let fails = 0;
function check(label, ok, detail) { if (!ok) { fails++; console.log('不一致｜' + label + (detail ? '｜' + detail : '')); } }

// 1. Python 端：非零結束（斷言失敗或程式錯誤）一律算失敗，不吞掉
const out = path.join(os.tmpdir(), 'erp_cross_' + process.pid + '.json');
try { execFileSync('python', [path.join(ROOT, 'tools', 'verify_answers.py')], { env: { ...process.env, CROSS_JSON: out, PYTHONIOENCODING: 'utf-8' }, stdio: 'ignore' }); }
catch (e) { check('Python 驗算本身失敗（exit ' + e.status + '）', false); }
if (!fs.existsSync(out)) { console.log('Python 沒有產出比對資料'); process.exit(1); }
const py = JSON.parse(fs.readFileSync(out, 'utf8')); fs.unlinkSync(out);

// 2. 網頁端（同一份 js 檔）
const ctx = { console, TextDecoder, crypto: require('crypto').webcrypto }; ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['config', 'parse', 'calc']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f + '.js'), 'utf8'), ctx);
const { ERP, CONFIG } = ctx;
const dec = ERP.parse.decode(fs.readFileSync(CSV));
const p = ERP.parse.parseFile(dec.text, dec.encoding);
const R = ERP.calc.compute(p.records, CONFIG.defaultBaseDate(p.latestDate), CONFIG);
const TIER = { red: '優先查核', yellow: '留意', grey: '待確認', none: '未觸發警示' };
const eq = (a, b) => Math.abs(a - b) < 0.005;
const pyMargin = (rev, cost) => (Number(rev) === 0 ? null : (Number(rev) - Number(cost)) / Number(rev) * 100);

// 3. 客戶集合（雙向）
const jsU = R.customers.map((c) => c.ubn).sort(), pyU = Object.keys(py.customers).sort();
check('客戶集合', JSON.stringify(jsU) === JSON.stringify(pyU), jsU.length + ' vs ' + pyU.length);

// 報表月份集合：JS 的月份欄 ＝ Python 由原始交易列算出的月份
check('報表月份', JSON.stringify(R.monthKeys) === JSON.stringify(py.reportMonths), R.monthKeys + ' vs ' + py.reportMonths);
const ym = (d) => d.toISOString().slice(0, 7);

let cells = 0;
for (const c of R.customers) {
  const q = py.customers[c.ubn];
  if (!q) continue;
  check(c.name + ' 分級', TIER[c.tier] === q.tier, TIER[c.tier] + ' vs ' + q.tier);
  // 有交易的月份依「原始交易列」判定（退貨沖到 0 的月份也算），雙向比對
  const jsM = [...new Set(p.records.filter((r) => r.ubn === c.ubn && r.date <= R.base).map((r) => ym(r.date)))].sort();
  check(c.name + ' 有交易的月份', JSON.stringify(jsM) === JSON.stringify(q.txMonths), jsM + ' vs ' + q.txMonths);
  // 逐月：依完整報表月份走，不依 JS 剩下的 series（JS 少一個月就會在這裡被抓到）
  for (const month of R.monthKeys) {
    const s = c.series.find((x) => x.month === month);
    if (!s) { check(c.name + ' ' + month + ' JS 缺這個月份', false); continue; }
    const m = q.months[s.month] || ['0', '0'];
    cells++;
    check(c.name + ' ' + s.month + ' 收入', eq(s.rev, Number(m[0])), s.rev + ' vs ' + m[0]);
    check(c.name + ' ' + s.month + ' 成本', eq(s.cost, Number(m[1])), s.cost + ' vs ' + m[1]);
    const pm = pyMargin(m[0], m[1]);
    check(c.name + ' ' + s.month + ' 毛利率', (s.margin === null && pm === null) || (s.margin !== null && pm !== null && eq(s.margin, pm)), s.margin + ' vs ' + pm);
  }
}

// 4. 逐筆：逾期（單號＋統編＋金額＋天數）、待處理與請核對（Excel 列號）
const jsOd = R.overdue.map((o) => [o.rec.orderNo, o.rec.ubn, Number(o.rec.amount), o.days]).sort();
const pyOd = py.overdue.map((o) => [o[0], o[1], Number(o[2]), o[3]]).sort();
check('逾期明細', JSON.stringify(jsOd) === JSON.stringify(pyOd), JSON.stringify(jsOd) + ' vs ' + JSON.stringify(pyOd));
const jsPend = p.pending.map((x) => x.excel).sort((a, b) => a - b), jsFlag = R.flagged.map((r) => r.excel).sort((a, b) => a - b);
check('未納入計算（Excel 列號）', JSON.stringify(jsPend) === JSON.stringify(py.pendingRows), jsPend + ' vs ' + py.pendingRows);
check('已納入、請核對（Excel 列號）', JSON.stringify(jsFlag) === JSON.stringify(py.noteRows), jsFlag + ' vs ' + py.noteRows);
check('有效筆數', p.records.length === py.valid, p.records.length + ' vs ' + py.valid);

console.log(fails ? `\n交叉比對：${fails} 項不一致` :
  `\n交叉比對：一致（${R.customers.length} 家客戶 × 逐月 ${cells} 格收入／成本／毛利率、分級、月份集合；逾期 ${jsOd.length} 筆、未納入 ${jsPend.length} 筆、請核對 ${jsFlag.length} 筆逐筆對上）`);
process.exit(fails ? 1 : 0);
