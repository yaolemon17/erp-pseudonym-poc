// CSV 讀取與欄位整理：只在瀏覽器記憶體內處理，不送出任何資料。
(function (root) {
  'use strict';

  var HEADER = ['單據日期', '訂單單號', '客戶代號', '客戶名稱', '統一編號', '聯絡人', '聯絡電話', 'Email', '送貨地址', '業務員',
    '品號', '品名', '數量', '單位', '單價', '單位成本', '未稅金額', '帳款到期日', '收款日期', '備註'];

  // 讀檔：先試 UTF-8（自動去 BOM），不是合法 UTF-8 就改用 Big5
  function decode(buffer) {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'UTF-8' };
    } catch (e) {
      return { text: new TextDecoder('big5').decode(buffer), encoding: 'Big5' };
    }
  }

  // 標準 CSV 解析：支援雙引號、欄內逗號與換行
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var rows = [], row = [], cell = '', i = 0, q = false;
    while (i < text.length) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
      i++;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return !(r.length === 1 && r[0].trim() === ''); });
  }

  // 全形數字、負號、小數點、逗號轉半形
  function toHalf(s) {
    return String(s).replace(/[０-９．，－]/g, function (c) {
      return { '．': '.', '，': ',', '－': '-' }[c] || String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    });
  }

  // 數字：空白回傳 null；看不懂回傳 NaN
  function parseNum(s) {
    var t = toHalf(s).trim().replace(/,/g, '');
    if (t === '') return null;
    return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  }

  // 日期：西元（2026/07/03）或民國（115/07/03、115/7/3），分隔符 / - . 皆可
  function parseDate(s) {
    var m = toHalf(s).trim().match(/^(\d{2,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1911) y += 1911;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
  }

  // 解析整份檔案 → { ok, error, encoding, records, pending, totalLines }
  function parseFile(text, encoding) {
    var rows = parseCSV(text);
    if (!rows.length) return { ok: false, error: '檔案是空的。' };
    var head = rows[0].map(function (h) { return h.trim(); });
    var bad = [];
    for (var k = 0; k < HEADER.length; k++) if (head[k] !== HEADER[k]) bad.push('第 ' + (k + 1) + ' 欄應為「' + HEADER[k] + '」，檔案是「' + (head[k] || '（空）') + '」');
    if (head.length !== HEADER.length) bad.unshift('欄位數應為 20 欄，檔案是 ' + head.length + ' 欄');
    if (bad.length) return { ok: false, error: '欄位格式和 ERP 規格不符，未讀取任何資料：\n' + bad.slice(0, 5).join('\n') };

    var records = [], pending = [];
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i], line = i + 1; // 第 1 列是欄名
      if (r.length !== 20) { pending.push({ line: line, code: r[2] || '', reason: '欄數不是 20 欄（' + r.length + ' 欄）' }); continue; }
      var t = r.map(function (v) { return v.trim(); });
      var rec = {
        line: line, dateText: t[0], date: parseDate(t[0]), orderNo: t[1], code: t[2], name: t[3], ubn: t[4],
        product: t[10], qty: parseNum(t[12]), price: parseNum(t[14]), cost: parseNum(t[15]), amount: parseNum(t[16]),
        due: parseDate(t[17]), dueText: t[17], paid: parseDate(t[18]), paidText: t[18], flags: [],
      };
      var why = null;
      if (!rec.ubn) why = '統編空白';
      else if (!rec.date) why = '單據日期空白或看不懂';
      else if (rec.qty === null || isNaN(rec.qty)) why = '數量空白或看不懂';
      else if (rec.cost === null || isNaN(rec.cost)) why = '單位成本空白或看不懂';
      else if (rec.price === null && (rec.amount === null || rec.qty === 0)) why = rec.qty === 0 ? '數量為零，無法回推單價' : '單價與未稅金額都空白，無法計算';
      else if ((rec.price !== null && isNaN(rec.price)) || (rec.amount !== null && isNaN(rec.amount))) why = '單價或金額看不懂';
      else if (t[17] && !rec.due) why = '帳款到期日看不懂';
      else if (t[18] && !rec.paid) why = '收款日期看不懂';
      if (why) { pending.push({ line: line, code: rec.code, reason: why }); continue; }

      if (rec.price === null) { rec.price = rec.amount / rec.qty; rec.flags.push('單價由金額÷數量回推'); }
      if (rec.amount === null) { rec.amount = round2(rec.qty * rec.price); rec.flags.push('未稅金額由數量×單價補算'); }
      else if (Math.abs(rec.amount - rec.qty * rec.price) > 0.005) rec.flags.push('未稅金額 ≠ 數量×單價，以未稅金額為準');
      records.push(rec);
    }
    return { ok: true, encoding: encoding, records: records, pending: pending, totalLines: rows.length - 1 };
  }

  function round2(x) { return Math.round(x * 100) / 100; }

  root.ERP = root.ERP || {};
  root.ERP.parse = { HEADER: HEADER, decode: decode, parseCSV: parseCSV, parseFile: parseFile, parseDate: parseDate, parseNum: parseNum, toHalf: toHalf };
})(typeof window !== 'undefined' ? window : globalThis);
