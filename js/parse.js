// CSV 讀取與欄位整理：只在瀏覽器記憶體內處理，不送出任何資料。
(function (root) {
  'use strict';

  var HEADER = ['單據日期', '訂單單號', '客戶代號', '客戶名稱', '統一編號', '聯絡人', '聯絡電話', 'Email', '送貨地址', '業務員',
    '品號', '品名', '數量', '單位', '單價', '單位成本', '未稅金額', '帳款到期日', '收款日期', '備註'];
  // 題目欄位清單裡的括號說明（依欄位位置）；照抄這些說明的欄名視同標準欄名
  var SPEC_NOTE = { 4: '8碼', 12: '負數=退貨', 14: '未稅成交', 16: '數量×單價', 18: '空白=未收', 19: '業務手打' };

  // 讀檔：先試 UTF-8（自動去 BOM），不是合法 UTF-8 就改用 Big5
  function decode(buffer) {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'UTF-8' };
    } catch (e) {
      return { text: new TextDecoder('big5').decode(buffer), encoding: 'Big5' };
    }
  }

  // 標準 CSV 解析：支援雙引號、欄內逗號與換行；每列記下「檔案實體行號」與「Excel 第幾列」方便回頭找資料
  // （備註欄內有換行時，實體行號會比 Excel 列號多；給經理看的一律用 Excel 列號）
  // 引號沒有結束 → 回傳錯誤，不吞掉後面的資料列
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var rows = [], row = [], cell = '', q = false, line = 1, rowLine = 1, quoteLine = 0, excel = 1;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else { if (c === '\n') line++; cell += c; }
      } else if (c === '"' && cell === '') { q = true; quoteLine = line; }
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); row.line = rowLine; row.excel = excel++; rows.push(row);
        row = []; cell = ''; line++; rowLine = line;
      } else cell += c; // 未加引號欄位中的 " 視為一般字元保留
    }
    if (q) return { rows: null, error: 'CSV 第 ' + quoteLine + ' 行的雙引號沒有結束，可能是備註欄格式損壞。為避免少算資料，整份檔案未讀取，請回 ERP 重新匯出。' };
    if (cell !== '' || row.length) { row.push(cell); row.line = rowLine; row.excel = excel; rows.push(row); }
    return { rows: rows.filter(function (r) { return !(r.length === 1 && r[0].trim() === ''); }) };
  }

  // 全形數字、負號、小數點、逗號、斜線轉半形
  function toHalf(s) {
    return String(s).replace(/[０-９．，－／]/g, function (c) {
      return { '．': '.', '，': ',', '－': '-', '／': '/' }[c] || String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    });
  }

  // 數字：空白回傳 null；看不懂回傳 NaN。千分位只接受正確格式（1,234,567.8），不接受 1,2,3
  function parseNum(s) {
    var t = toHalf(s).trim();
    if (t === '') return null;
    t = t.replace(/^\+\s*(?=(?:NT\$|\$)?\s*\d)/i, ''); // 顯式正號（+2、+NT$5）；「+-3」「++3」「+」仍判看不懂
    t = t.replace(/^(-?)\s*(?:NT\$|\$)\s*/i, '$1').replace(/\s*元$/, ''); // 有些 ERP 匯出帶貨幣符號：NT$1,200、$5、12元
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
    return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  }

  // 日期：4 碼年＝西元（2026/07/03）；2～3 碼年＝民國（115/07/03、115/7/3）；分隔符 / - . 皆可
  // 後面帶時間也接受（很多 ERP 匯出成 2026/10/03 00:00:00），只取日期
  function parseDate(s) {
    var m = toHalf(s).trim().match(/^(\d{2,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:(?:[ \t 　]+|T)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/); // 日期與時間之間：空白、Tab、不換行空格、全形空格或單一 T
    if (!m) return null;
    // 時間只用來辨識格式，但也要合理（25:99 這種不存在的時間視為看不懂，不偷偷接受）
    if (m[4] !== undefined && (Number(m[4]) > 23 || Number(m[5]) > 59 || (m[6] !== undefined && Number(m[6]) > 59))) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (m[1].length <= 3) y += 1911;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
  }

  // 解析整份檔案 → { ok, error, encoding, records, pending, totalLines, latestDate }
  function parseFile(text, encoding) {
    var parsed = parseCSV(text);
    if (parsed.error) return { ok: false, error: parsed.error };
    var rows = parsed.rows;
    if (!rows.length) return { ok: false, error: '檔案是空的。' };
    // 題目規格的欄名帶括號說明（「統一編號(8碼)」等），ERP 匯出可能照抄、也可能只寫欄名：兩種都認，
    // 但只認題目原文那幾種說明；「數量(元)」這類意思不同的欄名照樣擋下（全形、半形括號都算）
    var head = rows[0].map(function (h, k) {
      var t = h.trim().replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/g, '');
      return SPEC_NOTE[k] && t === HEADER[k] + '(' + SPEC_NOTE[k] + ')' ? HEADER[k] : h.trim();
    });
    var bad = [];
    for (var k = 0; k < HEADER.length; k++) if (head[k] !== HEADER[k]) bad.push('第 ' + (k + 1) + ' 欄應為「' + HEADER[k] + '」，檔案是「' + (head[k] || '（空）') + '」');
    if (head.length !== HEADER.length) bad.unshift('欄位數應為 20 欄，檔案是 ' + head.length + ' 欄');
    if (bad.length) return { ok: false, error: '欄位格式和 ERP 規格不符，未讀取任何資料：\n' + bad.slice(0, 5).join('\n') };

    var records = [], pending = [], latest = null;
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i], line = r.line, excel = r.excel; // CSV 實體行號、Excel 列號（都含欄名那一列）
      // 預設基準日看「每一列看得懂的單據日期」，不論這列之後能不能計算（欄數錯、缺欄位都算）
      var d0 = parseDate(r[0] || '');
      if (d0 && (!latest || d0 > latest)) latest = d0;
      // 欄數錯位時不猜名稱與單號（可能是別欄的值），只留原本位置上的客戶代號協助定位
      if (r.length !== 20) { pending.push({ line: line, excel: excel, code: r[2] || '', name: '', orderNo: '', reason: '欄數不是 20 欄（' + r.length + ' 欄）' }); continue; }
      var t = r.map(function (v) { return v.trim(); });
      var rec = {
        line: line, excel: excel, date: parseDate(t[0]), orderNo: t[1], code: t[2], name: t[3], ubn: toHalf(t[4]), // 全形統編轉半形，同一家才不會被拆成兩家

        product: t[10], qty: parseNum(t[12]), price: parseNum(t[14]), cost: parseNum(t[15]), amount: parseNum(t[16]),
        due: parseDate(t[17]), paid: parseDate(t[18]), flags: [],
      };
      var why = null;
      if (!rec.ubn) why = '統編空白';
      else if (!rec.date) why = '單據日期空白或看不懂';
      else if (rec.qty === null || isNaN(rec.qty)) why = '數量空白或看不懂';
      else if (rec.cost === null || isNaN(rec.cost)) why = '單位成本空白或看不懂';
      else if (rec.price === null && (rec.amount === null || rec.qty === 0)) why = rec.qty === 0 ? '數量為零，無法回推單價' : '單價與未稅金額都空白，無法計算';
      else if ((rec.price !== null && isNaN(rec.price)) || (rec.amount !== null && isNaN(rec.amount))) why = '單價或金額看不懂';
      else if (t[18] && !rec.paid) why = '收款日期看不懂';
      if (why) { pending.push({ line: line, excel: excel, code: rec.code, name: rec.name, orderNo: rec.orderNo, reason: why }); continue; }

      if (rec.price === null) { rec.price = rec.amount / rec.qty; rec.flags.push('單價由金額÷數量回推'); }
      if (rec.amount === null) { rec.amount = rec.qty * rec.price; rec.flags.push('未稅金額由數量×單價補算'); }
      else if (Math.abs(rec.amount - rec.qty * rec.price) > 0.005) rec.flags.push('未稅金額 ≠ 數量×單價，以未稅金額為準');
      if (!/^\d{8}$/.test(rec.ubn)) rec.flags.push('統編不是 8 碼數字（照常計算，請核對）');
      if (rec.paid && rec.paid < rec.date) rec.flags.push('收款日期早於單據日期（視為已收，請確認是否為預收款）');
      if (!rec.name) rec.flags.push('客戶名稱空白');
      // 到期日看不懂＝和空白一樣「不知道何時到期」：照算毛利，未收時列入到期日待確認，不整列排除
      if (t[17] && !rec.due) rec.flags.push('帳款到期日看不懂（照算毛利，帳齡待確認）');
      records.push(rec);
    }
    return { ok: true, encoding: encoding, records: records, pending: pending, totalLines: rows.length - 1, latestDate: latest };
  }

  root.ERP = root.ERP || {};
  root.ERP.parse = { HEADER: HEADER, decode: decode, parseCSV: parseCSV, parseFile: parseFile, parseDate: parseDate, parseNum: parseNum, toHalf: toHalf };
})(typeof window !== 'undefined' ? window : globalThis);
