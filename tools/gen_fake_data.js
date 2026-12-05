// 虛構 ERP 訂單明細產生器（全部資料為捏造，與任何真實公司、個人無關）
// 用法：node tools/gen_fake_data.js
// 產出：data/虛構_ERP訂單明細_2026-08至10.csv（UTF-8 含 BOM、CRLF）
// 固定亂數種子：每次執行產出完全相同的檔案。標準答案見 docs/設計/範圍與驗收答案.md 第 5 節。
'use strict';
const fs = require('fs');
const path = require('path');

// ---------- 固定種子亂數（mulberry32） ----------
let seed = 20261203;
function rand() {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const randInt = (a, b) => a + Math.floor(rand() * (b - a + 1));

// ---------- 統編：刻意讓檢查碼在新（可被 5 整除）舊（可被 10 整除）規則下都不通過 ----------
function ubnPossiblyValid(s) {
  const w = [1, 2, 1, 2, 1, 2, 4, 1];
  let z = 0;
  for (let i = 0; i < 8; i++) { const p = Number(s[i]) * w[i]; z += Math.floor(p / 10) + (p % 10); }
  const sums = [z];
  if (s[6] === '7') sums.push(z - 9, z - 10); // 第 7 碼為 7：該位可當 1 或 0
  return sums.some((v) => v % 5 === 0);      // 可被 5 整除就可能合法（涵蓋舊規則）
}
const usedUbn = new Set();
function fakeUbn(leadingZero) {
  for (;;) {
    let s = leadingZero ? '0' : String(randInt(1, 9));
    while (s.length < 8) s += String(randInt(0, 9));
    if (!ubnPossiblyValid(s) && !usedUbn.has(s)) { usedUbn.add(s); return s; }
  }
}

// ---------- 日期 ----------
const BASE = new Date(Date.UTC(2026, 9, 31)); // 預設基準日 2026-10-31
const d = (m, day) => new Date(Date.UTC(2026, m - 1, day));
const addDays = (dt, n) => new Date(dt.getTime() + n * 86400000);
const pad = (n) => String(n).padStart(2, '0');
// 西元／民國混用；少數民國不補零（D2）
function fmtDate(dt, style) {
  const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, day = dt.getUTCDate();
  if (style === 'roc') return `${y - 1911}/${pad(m)}/${pad(day)}`;
  if (style === 'roc-nopad') return `${y - 1911}/${m}/${day}`;
  return `${y}/${pad(m)}/${pad(day)}`;
}
function randStyle() { const r = rand(); return r < 0.55 ? 'ad' : r < 0.9 ? 'roc' : 'roc-nopad'; }

// ---------- 全形（D3） ----------
const toFull = (s) => String(s).replace(/[0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xFEE0)).replace(/-/g, '－');

// ---------- 產品：表列單價 × 0.75 ＝ 成本（異常客戶 B、C、E、F、G 沿用表列單價＝25%） ----------
// 背景客戶 K001～K025 另依下方 BG_MARGIN 定價（v3）
const PRODUCTS = [
  ['S-M6', '六角螺栓 M6×20', 4.00, 3.00], ['S-M8', '六角螺栓 M8×25', 8.00, 6.00],
  ['N-M6', '六角螺帽 M6', 1.20, 0.90], ['N-M8', '六角螺帽 M8', 2.40, 1.80],
  ['W-08', '平華司 8mm', 0.80, 0.60], ['T-04', '自攻螺絲 4×16', 3.20, 2.40],
  ['B-10', '內六角螺栓 M10', 12.00, 9.00], ['R-05', '鉚釘 5mm', 6.00, 4.50],
  ['A-12', '膨脹螺栓 M12', 20.00, 15.00], ['S-S4', '不鏽鋼螺絲 M4', 10.00, 7.50],
];
const P = Object.fromEntries(PRODUCTS.map((p) => [p[0], p]));

// ---------- 客戶 ----------
const PREFIX = ['範例', '測試', '示範', '虛構', '演練', '樣本', '練習', '假想'];
const MID = ['精密', '五金', '螺絲', '扣件', '機械', '金屬', '鋼材', '工具', '緊固'];
const SUFFIX = ['有限公司', '股份有限公司', '企業社', '工業社', '行'];
const SURNAME = ['王', '李', '陳', '林', '張', '黃', '吳', '劉'];
const SALES = ['業務甲', '業務乙', '業務丙', '業務丁'];
const usedNames = new Set();
function fakeName() {
  for (;;) { const n = pick(PREFIX) + pick(MID) + pick(SUFFIX); if (!usedNames.has(n)) { usedNames.add(n); return n; } }
}
function makeCustomer(code, name, opt = {}) {
  const no = code.slice(1);
  return {
    code, name, ubn: opt.ubn || fakeUbn(rand() < 0.15), // 約 15% 統編以 0 開頭（D4）
    contact: pick(SURNAME) + '測試', phone: `0${randInt(2, 8)}-0000-${no}`, // 局碼 0000 不會配發給一般用戶，明顯是測試號碼
    email: `contact.${code.toLowerCase()}@buyer-${no}.example`,
    addr: `測試市虛構區範例路 ${Number(no)} 號`, sales: pick(SALES), terms: opt.terms || pick([30, 60]),
  };
}
const customers = {};
for (let i = 1; i <= 25; i++) { const code = 'K' + String(i).padStart(3, '0'); customers[code] = makeCustomer(code, fakeName()); }

// v3：背景客戶各自的目標毛利率（像真實公司有高有低、帶小數）。售價＝成本÷(1−毛利率) 四捨五入到 2 位小數。
// 不加每月隨機浮動（兩月相減可能 ≥2 點而誤觸「留意」）。H／I／J 三家用逐月目標，見 docs/設計/範圍與驗收答案.md 第 5.3 節。
// 只是查表、不呼叫亂數，所以不會牽動統編、日期、單號等既有亂數序列。
const BG_MARGIN = {
  K001: 0.225, K002: 0.318, K003: 0.186, K004: { 8: 0.31, 9: 0.31, 10: 0.278 }, // H 毛利小幅下滑
  K005: 0.273, K006: 0.352, K007: 0.204, K008: 0.249, K009: 0.086,              // I 長期薄利
  K010: { 8: 0.21, 9: 0.21, 10: 0.25 },                                          // J 毛利上升
  K011: 0.297, K012: 0.168, K013: 0.335, K014: 0.212, K015: 0.264, K016: 0.376, K017: 0.193,
  K018: 0.288, K019: 0.237, K020: 0.154, K021: 0.309, K022: 0.256, K023: 0.341, K024: 0.179, K025: 0.326,
};
function bgPrice(code, cost, date) {
  const m = BG_MARGIN[code];
  if (m === undefined) return undefined;
  const mm = typeof m === 'number' ? m : m[date.getUTCMonth() + 1];
  return Math.round(cost / (1 - mm) * 100) / 100;
}
customers.K007.name = '<測試>五金&行';                     // D10：名稱含 HTML 字元
customers.K026 = makeCustomer('K026', '範例緊固件股份有限公司', { terms: 30 }); // A 毛利掉了
customers.K027 = makeCustomer('K027', '測試鋼材行', { terms: 30 });            // B 逾期
customers.K028 = makeCustomer('K028', '示範機械有限公司', { terms: 30 });      // C 收款晚於基準日
customers.K029 = makeCustomer('K029', '虛構五金批發有限公司', { terms: 30 });  // D 低於成本
customers.K030 = makeCustomer('K030', '演練扣件行', { terms: 30 });            // F 收入沖成零
customers.K031 = makeCustomer('K031', '範例金屬工業股份有限公司', { terms: 30 }); // E 代號一
customers.K032 = { ...customers.K031, code: 'K032', name: ' 範例金屬工業（股）公司 ' }; // E 代號二：同統編、寫法不同、前後空白（D6、D7）
customers.K033 = makeCustomer('K033', '樣本工具社', { terms: 30 });            // G 未收退貨

// ---------- 列 ----------
const rows = [];
let seq = 0;
function addRow(o) {
  const c = customers[o.cust];
  const prod = P[o.prod];
  const cost = o.cost !== undefined ? o.cost : prod[3];
  const bp = o.date ? bgPrice(c.code, cost, o.date) : undefined;
  const price = o.price !== undefined ? o.price : bp !== undefined ? bp : prod[2];
  const amount = o.amount !== undefined ? o.amount : Math.round(o.qty * price * 100) / 100;
  const due = o.due !== undefined ? o.due : addDays(o.date, c.terms);
  let paid = o.paid;
  if (paid === undefined) paid = due && due <= BASE ? addDays(due, -randInt(0, 7)) : null; // 到期日在基準日前一律已收
  if (paid && paid < o.date && !o.earlyPaid) paid = o.date; // R6 刻意保留「收款早於單據日」
  seq++;
  rows.push({
    date: o.dateText !== undefined ? o.dateText : fmtDate(o.date, o.style || randStyle()),
    orderNo: '00' + fmtDate(o.date, 'ad').slice(2, 7).replace('/', '') + String(seq).padStart(4, '0'), // 前導零（D4）
    code: c.code, name: c.name, ubn: o.ubn !== undefined ? o.ubn : c.ubn,
    contact: c.contact, phone: c.phone, email: c.email, addr: c.addr, sales: c.sales,
    prodCode: prod[0], prodName: prod[1],
    qty: o.qtyText !== undefined ? o.qtyText : (o.full ? toFull(o.qty) : String(o.qty)),
    unit: '個',
    price: o.priceText !== undefined ? o.priceText : price.toFixed(2),
    cost: o.costText !== undefined ? o.costText : cost.toFixed(2),
    amount: o.amountText !== undefined ? o.amountText : String(amount),
    due: due ? fmtDate(due, o.dueStyle || randStyle()) : '',
    paid: paid ? fmtDate(paid, o.paidStyle || randStyle()) : '',
    note: o.note || '',
    sortKey: o.date ? o.date.getTime() : 0,
  });
}

// 背景客戶：每月 4 筆、毛利率 25%、到期前收款
const NOTES = ['', '', '', '', '請於週五前送達', '客戶指定"原廠包裝"', '分兩批出貨, 先送一半', '電話確認後\n再出貨', '急件'];
for (let i = 1; i <= 25; i++) {
  const cust = 'K' + String(i).padStart(3, '0');
  for (const m of [8, 9, 10]) {
    for (let k = 0; k < 4; k++) {
      const prod = pick(PRODUCTS)[0];
      const qty = randInt(2, 30) * 100;
      addRow({ cust, prod, qty, date: d(m, randInt(1 + k * 7, 7 + k * 7)), full: rand() < 0.1, note: pick(NOTES) });
    }
  }
}
// D5：單價空白（金額照填，需回推）—— 三筆背景列
for (const r of rows.filter((x) => x.code === 'K003' || x.code === 'K011' || x.code === 'K019').filter((_, i) => i % 12 === 2)) r.price = '';
// D12：未稅金額 ≠ 數量×單價（背景客戶 K005 的 8 月第一筆，金額多 100）
{ const r = rows.find((x) => x.code === 'K005'); r.amount = String(Number(r.amount) + 100); r.note = '金額依報價單調整'; }
// D13：到期日空白且未收款（背景客戶 K008，8 月）
addRow({ cust: 'K008', prod: 'N-M8', qty: 500, date: d(8, 18), due: null, paid: null, note: '付款條件待確認' });

// A（K026）：8、9 月 5.00／3.60，10 月砍到 3.80
for (const m of [8, 9]) {
  addRow({ cust: 'K026', prod: 'S-M6', qty: 1000, price: 5.00, cost: 3.60, date: d(m, 6) });
  addRow({ cust: 'K026', prod: 'S-M6', qty: 2000, price: 5.00, cost: 3.60, date: d(m, 20) });
}
addRow({ cust: 'K026', prod: 'S-M6', qty: 3000, price: 3.80, cost: 3.60, date: d(10, 15), note: '客戶要求比照他廠報價' });

// B（K027）：兩筆逾期＋其餘 25% 已收
addRow({ cust: 'K027', prod: 'B-10', qty: 2000, date: d(8, 5), due: d(9, 4), paid: null, style: 'roc' });
addRow({ cust: 'K027', prod: 'B-10', qty: 1500, date: d(8, 20), due: d(9, 19), paid: null, style: 'ad' });
addRow({ cust: 'K027', prod: 'B-10', qty: 1000, date: d(9, 10) });
addRow({ cust: 'K027', prod: 'B-10', qty: 1000, date: d(10, 12) });

// C（K028）：收款日 11/05 晚於基準日
addRow({ cust: 'K028', prod: 'A-12', qty: 500, date: d(8, 10) });
addRow({ cust: 'K028', prod: 'A-12', qty: 500, date: d(9, 15), due: d(10, 15), paid: d(11, 5) });
addRow({ cust: 'K028', prod: 'A-12', qty: 500, date: d(10, 8) });

// D（K029）：只有三筆，後兩筆低於成本；最後一筆單價空白
addRow({ cust: 'K029', prod: 'T-04', qty: 2000, price: 2.80, cost: 2.35, date: d(8, 10) });
addRow({ cust: 'K029', prod: 'T-04', qty: 3000, price: 2.10, cost: 2.35, date: d(9, 12), note: '清庫存價' });
addRow({ cust: 'K029', prod: 'T-04', qty: 800, price: 1.90, cost: 2.35, date: d(10, 8), priceText: '', amount: 1520 });

// E（K031／K032）：同統編兩個代號
for (const m of [8, 9, 10]) addRow({ cust: 'K031', prod: 'S-M8', qty: 1000, date: d(m, 9) });
addRow({ cust: 'K032', prod: 'S-M8', qty: 500, date: d(10, 22) });

// F（K030）：10 月出貨與退貨相抵
addRow({ cust: 'K030', prod: 'S-S4', qty: 500, date: d(8, 12) });
addRow({ cust: 'K030', prod: 'S-S4', qty: 500, date: d(9, 12) });
addRow({ cust: 'K030', prod: 'S-S4', qty: 100, date: d(10, 5) });
addRow({ cust: 'K030', prod: 'S-S4', qty: -100, date: d(10, 20), full: true, note: '品質不良退回' });

// G（K033）：9/01 退貨 −5,000 未收（不得算逾期）
addRow({ cust: 'K033', prod: 'R-05', qty: 1000, date: d(8, 7) });
addRow({ cust: 'K033', prod: 'S-S4', qty: -500, date: d(9, 1), due: d(10, 1), paid: null, full: true, note: '退貨折讓' });
addRow({ cust: 'K033', prod: 'R-05', qty: 1000, date: d(9, 15) });
addRow({ cust: 'K033', prod: 'R-05', qty: 1000, date: d(10, 10) });

// D9：待處理五種，各 1 筆（掛在背景客戶下）
addRow({ cust: 'K012', prod: 'W-08', qty: 1000, date: d(9, 3), ubn: '', note: '新客戶資料未建' });            // 統編空白
addRow({ cust: 'K013', prod: 'W-08', qty: 0, date: d(9, 4), priceText: '', amount: 0 });                       // 數量零且單價空白
addRow({ cust: 'K014', prod: 'N-M6', qty: 1000, date: d(9, 5), dateText: '' });                                 // 單據日期空白
addRow({ cust: 'K015', prod: 'N-M6', qty: 1000, date: d(9, 6), costText: '' });                                 // 單位成本空白
addRow({ cust: 'K016', prod: 'T-04', qty: 1000, date: d(9, 7), qtyText: '' });                                  // 數量空白

// ---------- v3 新增（docs/設計/範圍與驗收答案.md 第 5.3 節）：一律接在最後、日期格式與收款日都寫死，不呼叫亂數，不牽動上面任何一列 ----------
const FIX = { style: 'ad', dueStyle: 'ad', paidStyle: 'ad' };
// L：逾期 61～90 天（K017 8/02 出貨，給 15 天特殊付款條件，到期 8/17 未收 → 75 天）
addRow({ ...FIX, cust: 'K017', prod: 'S-M8', qty: 500, date: d(8, 2), due: d(8, 17), paid: null, note: '特殊付款條件 15 天' });
// R1：數量含千分位
addRow({ ...FIX, cust: 'K002', prod: 'N-M8', qty: 1200, qtyText: '1,200', date: d(9, 9), due: d(10, 9), paid: d(10, 6) });
// R2：日期用連字號
addRow({ ...FIX, cust: 'K006', prod: 'W-08', qty: 3000, date: d(9, 18), dateText: '2026-09-18', due: d(10, 18), paid: d(10, 15) });
// R3：日期帶時間（不少 ERP 匯出成這樣）
addRow({ ...FIX, cust: 'K011', prod: 'S-S4', qty: 300, date: d(10, 3), dateText: '2026/10/03 00:00:00', due: d(11, 2), paid: null });
// R4：有單價、未稅金額空白 → 補算
addRow({ ...FIX, cust: 'K013', prod: 'R-05', qty: 400, date: d(10, 14), amountText: '', due: d(11, 13), paid: null });
// R5：退貨、單價空白 → 由金額回推
addRow({ ...FIX, cust: 'K015', prod: 'T-04', qty: -200, date: d(10, 21), priceText: '', due: d(11, 20), paid: null, note: '退貨' });
// R6：收款日期早於單據日期（預收款）
addRow({ ...FIX, cust: 'K018', prod: 'A-12', qty: 100, date: d(9, 25), due: d(10, 25), paid: d(9, 22), earlyPaid: true, note: '預收貨款' });
// R7：金額帶貨幣符號
addRow({ ...FIX, cust: 'K020', prod: 'N-M6', qty: 2000, date: d(10, 7), amountText: 'NT$2,120', due: d(11, 6), paid: null });
// R8：金額有小數（1,255 × 1.30 ＝ 1,631.50）
addRow({ ...FIX, cust: 'K021', prod: 'N-M6', qty: 1255, date: d(10, 24), due: d(11, 23), paid: null });
// K：新客戶，只有 10 月一筆（建立客戶會用到亂數，放在所有既有列之後）
customers.K034 = makeCustomer('K034', '新創測試五金行', { terms: 30 });
addRow({ ...FIX, cust: 'K034', prod: 'B-10', qty: 800, price: 12.16, date: d(10, 16), due: d(11, 15), paid: null });

// ---------- 輸出 ----------
rows.sort((a, b) => a.sortKey - b.sortKey);
const HEADER = ['單據日期', '訂單單號', '客戶代號', '客戶名稱', '統一編號', '聯絡人', '聯絡電話', 'Email', '送貨地址', '業務員',
  '品號', '品名', '數量', '單位', '單價', '單位成本', '未稅金額', '帳款到期日', '收款日期', '備註'];
const KEYS = ['date', 'orderNo', 'code', 'name', 'ubn', 'contact', 'phone', 'email', 'addr', 'sales',
  'prodCode', 'prodName', 'qty', 'unit', 'price', 'cost', 'amount', 'due', 'paid', 'note'];
const esc = (v) => (/[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const lines = [HEADER.join(',')].concat(rows.map((r) => KEYS.map((k) => esc(String(r[k]))).join(',')));
const out = path.join(__dirname, '..', 'data', '虛構_ERP訂單明細_2026-08至10.csv');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, '﻿' + lines.join('\r\n') + '\r\n', 'utf8');
console.log(`已產生 ${rows.length} 筆、${new Set(rows.map((r) => r.code)).size} 個客戶代號 → ${path.relative(process.cwd(), out)}`);
