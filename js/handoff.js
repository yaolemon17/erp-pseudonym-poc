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

  // 產生交接包：只用彙總指標重新組字串，不帶任何原始列
  function build(R, cfg) {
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
    L.push('【月結 AI 交接包】批次 ' + batch + '｜結帳基準日 ' + R.base.toISOString().slice(0, 10) + '｜本月 ' + R.curKey);
    L.push('');
    L.push('＝＝ 給 AI 的說明 ＝＝');
    L.push('你是協助管理部經理撰寫月結分析的助理。以下客戶都已換成代號（例如 ' + codeOf.get(R.customers[0].ubn) + '），你看不到、也不需要真實名稱。');
    L.push('1. 所有數字都已由公司內部程式依月結口徑算好，請直接引用，不要自行重算，也不要推估單價或成本。');
    L.push('2. 金額為新台幣未稅，已四捨五入到' + (cfg.roundTo === 1000 ? '千元' : cfg.roundTo + '元') + '並標「約」；毛利率為（收入−成本）÷收入。');
    L.push('3. 回覆時一律照抄原代號稱呼客戶，不要改寫代號格式，也不要自創代號。');
    L.push('4. 不要要求客戶名稱、聯絡人、電話或任何原始資料。資訊不足時，請列在「需經理補充的問題」。');
    L.push('請用繁體中文產出：(1) 給老闆的三行重點 (2) 毛利異常客戶的可能原因與建議動作 (3) 逾期帳款催收優先順序 (4) 低於成本出貨的處理建議 (5) 需經理補充的問題。');
    L.push('');
    var dataStart = L.length; // 以下是資料段；自我檢查只掃資料段，避免固定說明文字誤判
    L.push('＝＝ 一、各客戶逐月毛利率與分級（本月與上月比較）＝＝');
    L.push('分級規則：本月虧損或比上月掉 ≥' + cfg.tier.dropAlert + ' 個百分點＝優先查核；掉 ' + cfg.tier.dropWatch + '～' + cfg.tier.dropAlert + ' 點或本月毛利率 <' + cfg.tier.lowMargin + '%＝留意；本月收入為零或上月無交易＝待確認。');
    // 月份保留完整年月（例：2026-10），跨年也不會撞名
    L.push('代號｜分級｜' + R.monthKeys.join('｜') + '｜變化（百分點）｜本月營收');
    R.customers.forEach(function (c) {
      var change = c.drop === null ? '—' : (c.drop > 0 ? '↓' : c.drop < 0 ? '↑' : '') + Math.abs(c.drop).toFixed(1);
      L.push([codeOf.get(c.ubn), TIER_LABEL[c.tier]].concat(c.series.map(function (s) { return pct(s.margin); }), [change, approx(c.curRev, cfg)]).join('｜'));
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
      odKeys.forEach(function (k) { var x = od.get(k); L.push([codeOf.get(k), x.n + ' 筆', approx(x.amt, cfg), x.max + ' 天'].join('｜')); });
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
      bc.forEach(function (x, k) { L.push([codeOf.get(k), x.n + ' 筆', approx(x.loss, cfg)].join('｜')); });
    }
    L.push('');
    L.push('＝＝ 四、資料品質 ＝＝');
    L.push('資料不完整、未納入計算：' + R.pendingCount + ' 筆；到期日空白、無法判斷是否逾期的未收帳款：' + R.arPending.length + ' 筆。');
    var text = L.join('\n'), dataPart = L.slice(dataStart).join('\n');

    // 自我檢查（第二道防線；第一道是上面只用彙總指標組字串）：資料段不得出現任何客戶名稱、統編、訂單單號
    var leaked = (R.sourceRecords || []).some(function (r) {
      return [r.name, r.ubn, r.orderNo].some(function (v) { return v && v.length >= 3 && dataPart.indexOf(v) >= 0; });
    });
    if (leaked) throw new Error('交接包自我檢查失敗：偵測到原始資料，已停止產生。');
    return { batch: batch, text: text, map: map };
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
