// 假名化、AI 交接包、貼回還原。對照表只存在這個分頁的記憶體，關掉就消失。
(function (root) {
  'use strict';
  // 批次碼字元：排除易混淆的 0 O 1 I，共 32 種
  var ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function randomInts(n, max) {
    var a = new Uint32Array(n);
    root.crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (x) { return x % max; });
  }
  function newBatch() { return randomInts(3, ALPHABET.length).map(function (i) { return ALPHABET[i]; }).join(''); }

  // 金額泛化：四捨五入到 cfg.roundTo（預設千元）
  function approx(x, cfg) {
    var unit = cfg.roundTo, label = unit === 1000 ? '千元' : unit + '元';
    if (x === 0) return '0 元';
    var v = Math.round(x / unit);
    if (v === 0) return (x > 0 ? '<1 ' : '>-1 ') + label;
    return '約 ' + v.toLocaleString('en-US') + ' ' + label;
  }
  function pct(v) { return v === null ? '不適用' : v.toFixed(1) + '%'; }
  var TIER_LABEL = { red: '優先查核', yellow: '留意', grey: '待確認', none: '未觸發警示' };

  // 自我檢查（第二道防線）：交接包裡「會隨資料變動」的每一格，都必須符合下列其中一種允許格式。
  // 不拿原始資料來比對文字（那樣客戶剛好叫「待確認」、單號剛好是 2026 都會誤擋），
  // 而是檢查輸出長什麼樣：一般的名稱、統編、單號、電話、Email、地址都不符合這些格式，混進來會被擋。
  // 限制：這是格式檢查，不是萬用偵測器——原值若剛好長得像合法格式（例如單號 2026-10）會通過；
  // 真正的保護是第一道防線：交接包只從彙總指標組字串，原始欄位根本沒有接進來的路徑。
  var CELL_FORMATS = [
    /^客戶[A-HJ-NP-Z2-9]{3}-\d+$/,                          // 代號
    /^(優先查核|留意|待確認|未觸發警示)$/,                  // 分級
    /^\d{4}-\d{2}$/,                                         // 月份 2026-10
    /^-?\d+\.\d%$/, /^不適用$/,                              // 毛利率 28.0%
    /^—$/, /^[↓↑]?\d+\.\d$/,                                 // 變化 ↓22.7、0.0
    /^((約 -?[\d,]+|<1|>-1) (千|\d+)元|0 元)$/,             // 金額 約 1,234 千元、<1 千元、0 元
    /^\d+ [筆天]$/                                           // 筆數、天數
  ];
  function checked(v) {
    var s = String(v);
    if (!CELL_FORMATS.some(function (re) { return re.test(s); })) throw new Error('交接包自我檢查失敗：出現不在允許格式內的內容，已停止產生。');
    return s;
  }
  function cells(arr) { return arr.map(checked).join('｜'); }

  // 產生交接包：只用彙總指標重新組字串，不帶任何原始列
  function build(R, cfg) {
    // 基準日早於所有交易時，本期沒有任何客戶：明確告知，不產生空的交接包
    if (!R.customers.length) throw new Error('結帳基準日 ' + R.base.toISOString().slice(0, 10) + ' 以前沒有任何已納入的交易，無法產生交接包。請確認結帳基準日。');
    var batch = newBatch();
    var width = Math.max(2, String(R.customers.length).length);
    // 序號隨機排列，避免代號順序透露客戶排序
    var order = R.customers.map(function (_, i) { return i; });
    var rnd = randomInts(order.length, 1 << 30);
    order.sort(function (a, b) { return rnd[a] - rnd[b]; });
    // 一律用 Map 查表（統編可能是任意字串，例如 __proto__，不能用一般物件）
    var codeOf = new Map(), map = new Map();
    order.forEach(function (ci, n) {
      var c = R.customers[ci], code = '客戶' + batch + '-' + String(n + 1).padStart(width, '0');
      codeOf.set(c.ubn, code); map.set(code, c.name);
    });

    var L = [];
    L.push('【月結 AI 交接包】批次 ' + batch + '｜結帳基準日 ' + R.base.toISOString().slice(0, 10) + '｜本月 ' + checked(R.curKey));
    L.push('');
    L.push('＝＝ 給 AI 的說明 ＝＝');
    L.push('你是協助管理部經理撰寫月結分析的助理。以下客戶都已換成代號（例如 ' + checked(codeOf.get(R.customers[0].ubn)) + '），你看不到、也不需要真實名稱。');
    L.push('1. 所有數字都已由公司內部程式依月結口徑算好，請直接引用，不要自行重算，也不要推估單價或成本。');
    L.push('2. 金額為新台幣未稅，已四捨五入到' + (cfg.roundTo === 1000 ? '千元' : cfg.roundTo + '元') + '並標「約」；毛利率為（收入−成本）÷收入。');
    L.push('3. 回覆時一律照抄原代號稱呼客戶，不要改寫代號格式，也不要自創代號。');
    L.push('4. 不要要求客戶名稱、聯絡人、電話或任何原始資料。資訊不足時，請列在「需經理補充的問題」。');
    // 資料截止日：只陳述日期，不由程式推論資料是否完整（最後交易日無法證明已全部入帳）
    L.push('5. 本次已納入計算的最晚單據日期為 ' + (R.lastDate ? R.lastDate.toISOString().slice(0, 10) : '（無）') + '，結帳基準日為 ' + R.base.toISOString().slice(0, 10) +
      '。單據日期無法證明資料已全部入帳；比較本月與上月前，請將「本月資料是否已全部入帳、比較期間是否一致」列入需經理補充的問題，勿僅憑本月數字偏低判定衰退。');
    L.push('請用繁體中文產出：(1) 給老闆的三行重點 (2) 毛利異常客戶的可能原因與建議動作 (3) 逾期帳款催收優先順序 (4) 低於成本出貨的處理建議 (5) 需經理補充的問題。');
    L.push('');
    // 以下資料段：固定文字直接寫；會隨資料變動的值一律經過 cells()／checked() 檢查格式
    L.push('＝＝ 一、各客戶逐月毛利率與分級（本月與上月比較）＝＝');
    L.push('分級規則：本月虧損或比上月掉 ≥' + cfg.tier.dropAlert + ' 個百分點＝優先查核；掉 ' + cfg.tier.dropWatch + '～' + cfg.tier.dropAlert + ' 個百分點或本月毛利率 <' + cfg.tier.lowMargin + '%＝留意；本月收入為零或上月無交易＝待確認。');
    // 月份保留完整年月（例：2026-10），跨年也不會撞名
    L.push('代號｜分級｜' + cells(R.monthKeys) + '｜變化（百分點）｜本月營收');
    R.customers.forEach(function (c) {
      // 顯示到小數一位仍是 0.0 就不加箭頭（避免「↑0.0」讓 AI 誤以為有變化）
      var change = c.drop === null ? '—' : Math.abs(c.drop) < 0.05 ? '0.0' : (c.drop > 0 ? '↓' : '↑') + Math.abs(c.drop).toFixed(1);
      L.push(cells([codeOf.get(c.ubn), TIER_LABEL[c.tier]].concat(c.series.map(function (s) { return pct(s.margin); }), [change, approx(c.curRev, cfg)])));
    });
    L.push('');
    L.push('＝＝ 二、逾期帳款（截至基準日，只計未收的正數應收）＝＝');
    var od = new Map();
    R.overdue.forEach(function (o) {
      var x = od.get(o.rec.ubn) || { n: 0, amt: 0, max: 0 };
      x.n++; x.amt += o.rec.amount; x.max = Math.max(x.max, o.days);
      od.set(o.rec.ubn, x);
    });
    var odKeys = Array.from(od.keys()).sort(function (a, b) { return od.get(b).max - od.get(a).max; });
    if (!odKeys.length) L.push('（無）');
    else {
      L.push('代號｜逾期筆數｜逾期金額｜最久逾期天數');
      odKeys.forEach(function (k) { var x = od.get(k); L.push(cells([codeOf.get(k), x.n + ' 筆', approx(x.amt, cfg), x.max + ' 天'])); });
    }
    L.push('');
    L.push('＝＝ 三、低於成本出貨 ＝＝');
    var bc = new Map();
    R.belowCost.forEach(function (b) {
      var x = bc.get(b.rec.ubn) || { n: 0, loss: 0 };
      x.n++; x.loss += b.loss; bc.set(b.rec.ubn, x);
    });
    if (!bc.size) L.push('（無）');
    else {
      L.push('代號｜筆數｜虧損合計');
      bc.forEach(function (x, k) { L.push(cells([codeOf.get(k), x.n + ' 筆', approx(x.loss, cfg)])); });
    }
    L.push('');
    L.push('＝＝ 四、資料品質 ＝＝');
    L.push('資料不完整、未納入計算：' + checked(R.pendingCount + ' 筆') + '；到期日空白或看不懂、無法判斷是否逾期的未收帳款：' + checked(R.arPending.length + ' 筆') + '。');
    // 到期日待補的未收帳款：依統編彙總，只給本批次代號、筆數與泛化金額（每格經白名單檢查）
    if (R.arPending.length) {
      var ap = new Map();
      R.arPending.forEach(function (r) { var x = ap.get(r.ubn) || { n: 0, amt: 0 }; x.n++; x.amt += r.amount; ap.set(r.ubn, x); });
      L.push('');
      L.push('到期日待補的未收帳款（尚無法判斷是否逾期，不是已確認逾期）：');
      L.push('代號｜筆數｜金額');
      ap.forEach(function (x, k) { L.push(cells([codeOf.get(k), x.n + ' 筆', approx(x.amt, cfg)])); });
    }
    return { batch: batch, text: L.join('\n'), map: map };
  }

  // 貼回還原：一次掃完，回傳片段陣列；畫面一律用 textContent 顯示，貼回內容不會被當成程式
  // type：text（原文）、name（已還原）、unknown（本批次查無此代號）、foreign（不是本批次的代號）
  // 容許 AI 在連字號兩旁加空白或改用全形連字號；代號前後不得緊接英數字（避免 Q7Y-01XYZ 被誤認）
  var CODE_RE = /(客戶\s*)?(?<![A-Za-z0-9])([A-HJ-NP-Z2-9]{3})\s*[-－‐–]\s*(\d{2,3})(?![A-Za-z0-9])/g;
  function restore(input, H) {
    var out = [], last = 0, m;
    CODE_RE.lastIndex = 0;
    while ((m = CODE_RE.exec(input))) {
      var hasPrefix = !!m[1], batch = m[2];
      var code = '客戶' + batch + '-' + m[3];
      var seg;
      if (batch === H.batch) seg = H.map.has(code) ? { type: 'name', text: H.map.get(code), code: code } : { type: 'unknown', text: code, code: code };
      else if (hasPrefix) seg = { type: 'foreign', text: code, code: code };
      else continue; // 沒有「客戶」前綴又不是本批次，視為一般文字
      if (m.index > last) out.push({ type: 'text', text: input.slice(last, m.index) });
      out.push(seg);
      last = m.index + m[0].length;
    }
    if (last < input.length) out.push({ type: 'text', text: input.slice(last) });
    return out;
  }

  root.ERP = root.ERP || {};
  root.ERP.handoff = { build: build, restore: restore, approx: approx };
})(typeof window !== 'undefined' ? window : globalThis);
