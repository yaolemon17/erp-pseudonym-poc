// 畫面：所有資料一律用 textContent／createTextNode 放進畫面，不使用 innerHTML，避免任何內容被當成程式。
(function () {
  'use strict';
  var C = window.CONFIG, P = ERP.parse, K = ERP.calc, H = ERP.handoff, G = ERP.charts;
  var state = { parsed: null, result: null, handoff: null, filter: 'act' }; // 逐月表預設只看「要處理的」
  var TIER = { red: '優先查核', yellow: '留意', grey: '待確認', none: '未觸發警示' };
  // 圖表顏色（與 css 一致，Welly 配色）：深黃＝優先查核、淡黃＝下滑、灰＝上升；逾期越久黃色越深
  var COLOR = { alert: '#F5AD0B', drop: '#FCE7A0', rise: '#A6A6A6', notDue: '#E3E3E3', d30: '#FCE7A0', d60: '#FDDA5A', d90: '#F5AD0B', d90p: '#8A5A00' };

  // ---------- 小工具 ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  // 金額：整數照常顯示；有小數（例如 1,631.50）就保留兩位，不偷偷四捨五入成整數
  // 四捨五入到分：用「科學記號字串」位移小數點，避開電腦存小數的誤差（10.075、1.005 都正確進位）；
  // 正負數同一套規則（先取絕對值再補回正負號），不顯示「-0」
  function money(x) {
    if (!(Math.abs(x) >= 0.005)) return '0'; // 不到半分（含極小值、-0）一律顯示 0
    var r = Math.sign(x) * Number(Math.round(Number(Math.abs(x) + 'e2')) + 'e-2');
    if (r === 0) r = 0; // 把 -0 變成 0
    return Number.isInteger(r) ? r.toLocaleString('en-US') : r.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function pct(v) { return v === null ? '不適用' : v.toFixed(2) + '%'; }
  function iso(d) { return d ? d.toISOString().slice(0, 10) : ''; }
  // cols: [{h, num, wrap, name}]；rows: 陣列，每格可為字串或 DOM 節點
  // 預設每格不換行（日期、數字不被擠成直排）；wrap 欄（原因、提示）可換行；
  // name 欄（客戶）有最小寬度，名稱太長時才換行，避免一字一行或超出紙張
  function colCls(c) { return c.num ? 'num' : c.wrap ? 'wrap' : c.name ? 'name' : ''; }
  function table(cols, rows, onRow) {
    var t = el('table'), tr = el('tr');
    cols.forEach(function (c) { tr.appendChild(el('th', colCls(c), c.h)); });
    t.appendChild(el('thead')).appendChild(tr);
    var tb = t.appendChild(el('tbody'));
    if (!rows.length) { var e = el('tr'); var td = el('td', 'muted', '（無）'); td.colSpan = cols.length; e.appendChild(td); tb.appendChild(e); }
    rows.forEach(function (r, i) {
      var row = el('tr', onRow ? 'click' : '');
      r.forEach(function (v, j) {
        var td = el('td', colCls(cols[j]));
        if (v instanceof Node) td.appendChild(v); else td.textContent = v === null || v === undefined ? '' : String(v);
        row.appendChild(td);
      });
      if (onRow) row.addEventListener('click', function () { onRow(row, i, cols.length); });
      tb.appendChild(row);
    });
    return t;
  }
  function tierTag(t) { return el('span', 'tier ' + t, TIER[t]); }
  function change(c) {
    if (c.drop === null) return '—';
    if (Math.abs(c.drop) < 0.005) return '0.00'; // 顯示到小數兩位仍是 0 就不加箭頭，避免「↓0.00」
    return el('span', c.drop > 0 ? 'down' : 'up', (c.drop > 0 ? '↓' : '↑') + Math.abs(c.drop).toFixed(2)); // 單位「百分點」寫在欄名
  }

  // ---------- 讀檔 ----------
  function readFile(f) {
    var reader = new FileReader();
    reader.onload = function () { load(reader.result, f.name); };
    reader.readAsArrayBuffer(f);
  }
  $('file').addEventListener('change', function (e) {
    var f = e.target.files[0];
    if (f) readFile(f);
    e.target.value = ''; // 同一個檔案再選一次也會重新讀
  });
  // 拖曳上傳：只攔「檔案」拖放（不讓瀏覽器直接把檔案打開）；拖文字進文字框維持瀏覽器原本行為
  var drop = $('upload'), depth = 0;
  function isFileDrag(e) { return !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0); }
  document.addEventListener('dragenter', function (e) { if (!isFileDrag(e)) return; e.preventDefault(); depth++; drop.classList.add('dragover'); });
  document.addEventListener('dragleave', function (e) { if (!isFileDrag(e)) return; if (--depth <= 0) { depth = 0; drop.classList.remove('dragover'); } });
  document.addEventListener('dragover', function (e) { if (isFileDrag(e)) e.preventDefault(); });
  document.addEventListener('drop', function (e) {
    if (!isFileDrag(e)) return;
    e.preventDefault(); depth = 0; drop.classList.remove('dragover');
    var f = e.dataTransfer.files[0];
    if (f) readFile(f);
  });

  // 新檔讀取失敗時，保留畫面上原本的報表與交接包，只顯示錯誤
  function fail(err, keepNote) {
    err.hidden = false;
    if (state.parsed) err.appendChild(document.createTextNode('\n（這個檔案沒有載入；下方仍是先前的檔案：' + keepNote + '）'));
    if (err.scrollIntoView) err.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 從頁面下方拖錯檔時也看得到錯誤
  }
  function load(buffer, filename) {
    var err = $('error');
    err.hidden = true;
    var dec = P.decode(buffer);
    var parsed = P.parseFile(dec.text, dec.encoding);
    var keepNote = $('fileInfo').textContent.replace(/^已載入：/, '');
    if (!parsed.ok) { err.textContent = filename + '：' + parsed.error; fail(err, keepNote); return; }
    if (!parsed.records.length) {
      // 全部都是待處理時，仍要讓經理看到「哪一行、缺什麼」
      err.textContent = filename + '：檔案裡沒有任何可計算的資料列。以下 ' + parsed.pending.length + ' 筆需要回 ERP 補正：';
      var wrap = el('div', 'scroll'); wrap.appendChild(pendingTable(parsed.pending)); err.appendChild(wrap); // 手機上表格可橫向捲動
      fail(err, keepNote); return;
    }
    state.handoff = null; resetHandoff(); // 新檔成功讀入才換掉舊的交接包與還原結果
    state.parsed = parsed;
    $('fileInfo').textContent = '已載入：' + filename + '（' + dec.encoding + (dec.encoding === 'Big5' ? '，已自動辨識' : '') + '，共 ' + parsed.totalLines + ' 列）';
    var base = C.defaultBaseDate(parsed.latestDate);
    $('baseDate').value = iso(base);
    $('baseNote').textContent = '預設＝' + C.defaultBaseDateText + '（最晚單據日期 ' + iso(parsed.latestDate) + '）；可修改，改完立即重算。';
    $('report').hidden = false;
    $('upload').classList.add('loaded'); // 有報表後，上傳區縮成一行，讓出版面
    recompute();
  }

  $('baseDate').addEventListener('change', function () {
    if (!$('baseDate').value) return;
    state.handoff = null; resetHandoff();
    recompute();
  });

  function recompute() {
    var p = $('baseDate').value.split('-').map(Number);
    var base = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    var R = K.compute(state.parsed.records, base, C);
    R.pendingCount = state.parsed.pending.length;
    state.result = R;
    render();
  }

  // ---------- 畫面 ----------
  function render() {
    var R = state.result, pz = state.parsed;
    $('basePrint').textContent = iso(R.base);
    // 每一筆都有交代：已計算＋未納入＋晚於基準日＝檔案總列數（數字一律動態計算）
    var trust = clear($('trust'));
    [[R.included, '筆已計算'], [pz.pending.length, '筆未納入（資料要修）'], [R.flagged.length, '筆已計算、請核對']]
      .concat(R.excludedAfterBase ? [[R.excludedAfterBase, '筆晚於基準日、不納入']] : []).forEach(function (s) {
        var d = el('span', 'stat'); d.appendChild(el('b', '', s[0])); d.appendChild(document.createTextNode(' ' + s[1])); trust.appendChild(d);
      });
    trust.appendChild(el('span', 'stat muted', '檔案共 ' + pz.totalLines + ' 列，最晚單據日期 ' + iso(pz.latestDate)));

    // 摘要卡
    var reds = R.customers.filter(function (c) { return c.tier === 'red'; });
    var odSum = R.overdue.reduce(function (a, o) { return a + o.rec.amount; }, 0);
    var lossSum = R.belowCost.reduce(function (a, b) { return a + b.loss; }, 0);
    var cards = clear($('cards'));
    [[reds.length + ' 家', '毛利異常（優先查核）', 'secAlert', 'hl'],
     [money(odSum) + ' 元', '逾期帳款（' + R.overdue.length + ' 筆' + (R.overdue.length ? '，最久 ' + R.overdue[0].days + ' 天' : '') + '）', 'secOverdue'],
     [R.belowCost.length + ' 筆', '低於成本出貨（虧損 ' + money(lossSum) + ' 元）', 'secBelow'],
     [pct(R.total.margin), R.curKey + ' 整體毛利率（上月 ' + pct(R.total.prevMargin) + '）', 'secMonthly']].forEach(function (c) {
      var d = el('div', 'card' + (c[3] ? ' ' + c[3] : '')); var n = el('div', 'n', c[0]);
      d.appendChild(n); d.appendChild(el('div', 't', c[1]));
      d.addEventListener('click', function () { jump(c[2]); });
      cards.appendChild(d);
    });

    // 圖一：毛利率變化
    // 只畫「有明顯變化」的客戶：排除無法比較（null）與變化不到 0.5 個百分點的（產品組合造成的小數差，不是經營變化）；
    // 依變化幅度（不分升降）取前 N 家，上升的客戶也看得到
    var withDrop = R.customers.filter(function (c) { return c.drop !== null && Math.abs(c.drop) >= 0.5; })
      .sort(function (a, b) { return Math.abs(b.drop) - Math.abs(a.drop); }).slice(0, C.chartTopN);
    $('topN').textContent = withDrop.length;
    clear($('chartDrop-chart')).appendChild(G.barChart(withDrop.map(function (c) {
      return { label: c.name, value: -c.drop, color: c.tier === 'red' ? COLOR.alert : c.drop > 0 ? COLOR.drop : COLOR.rise };
    })));
    clear($('chartDrop-table')).appendChild(table([{ h: '客戶', name: 1 }, { h: '上月' , num: 1 }, { h: '本月', num: 1 }, { h: '變化（百分點）', num: 1 }],
      withDrop.map(function (c) { return [c.name, pct(c.prevMargin), pct(c.curMargin), change(c)]; })));

    // 圖二：未收帳款組成
    var b = R.arBuckets, parts = [
      { label: '尚未到期', value: b.notDue, color: COLOR.notDue }, { label: '逾期 1–30 天', value: b.d30, color: COLOR.d30 },
      { label: '逾期 31–60 天', value: b.d60, color: COLOR.d60 }, { label: '逾期 61–90 天', value: b.d90, color: COLOR.d90 },
      { label: '逾期 90 天以上', value: b.d90p, color: COLOR.d90p }];
    parts.forEach(function (p) { p.text = money(p.value); }); // 圖例與表格用同一個格式
    var arTotal = parts.reduce(function (a, p) { return a + p.value; }, 0);
    clear($('chartAr-chart')).appendChild(G.donutChart(parts, money(arTotal) + ' 元'));
    clear($('chartAr-table')).appendChild(table([{ h: '狀態' }, { h: '金額（元）', num: 1 }], parts.map(function (p) { return [p.label, money(p.value)]; })));

    // 毛利異常客戶（優先查核＋留意）
    var T = C.tier;
    // 分級圖例：每級一行、前面放同色標籤；門檻數字從設定檔產生（改設定，說明自動跟著變）
    var rule = clear($('tierRule')), lg = el('ul', 'legend');
    [['red', '本月賠錢，或毛利率比上月掉 ' + T.dropAlert + ' 個百分點以上'],
     ['yellow', '比上月掉 ' + T.dropWatch + '～' + T.dropAlert + ' 個百分點（不含 ' + T.dropAlert + '），或本月毛利率低於 ' + T.lowMargin + '%'],
     ['grey', '本月沒有營收（毛利率無法計算），或上月沒有交易、無從比較'],
     ['none', '以上都不符合（不代表已確認沒問題）']].forEach(function (x) {
      var li = el('li'); li.appendChild(tierTag(x[0])); li.appendChild(document.createTextNode(' ' + x[1])); lg.appendChild(li);
    });
    rule.appendChild(lg);
    rule.appendChild(el('p', 'muted small', '判定順序：先看本月有沒有營收，再依序比對優先查核 → 留意 → 上月有沒有交易，符合就停。門檻是本工具的自訂值，可依公司習慣調整。'));
    var alerts = R.customers.filter(function (c) { return c.tier === 'red' || c.tier === 'yellow'; });
    clear($('alertTable')).appendChild(table(
      [{ h: '分級' }, { h: '客戶', name: 1 }, { h: '上月毛利率', num: 1 }, { h: '本月毛利率', num: 1 }, { h: '變化（百分點）', num: 1 }, { h: '本月營收（元）', num: 1 }, { h: '毛利金額較上月（元）', num: 1 }, { h: '原因', wrap: 1 }],
      alerts.map(function (c) { return [tierTag(c.tier), c.name, pct(c.prevMargin), pct(c.curMargin), change(c), money(c.curRev), money(c.profitChange), c.reason]; })));

    renderMonthly();
    renderGrowth(R);
    renderSummary(R, pz);
    renderJumps(R, pz);

    // 逾期帳款
    clear($('overdueTable')).appendChild(table(
      [{ h: '客戶', name: 1 }, { h: '訂單單號' }, { h: '單據日期' }, { h: '到期日' }, { h: '收款日期' }, { h: '金額（元）', num: 1 }, { h: '逾期天數', num: 1 }],
      R.overdue.map(function (o) {
        var c = R.customerByUbn.get(o.rec.ubn);
        return [c.name, o.rec.orderNo, iso(o.rec.date), iso(o.rec.due), o.rec.paid ? iso(o.rec.paid) + '（晚於基準日）' : '未收', money(o.rec.amount), o.days];
      })));
    clear($('arPendingTable')).appendChild(table([{ h: '客戶', name: 1 }, { h: '訂單單號' }, { h: '單據日期' }, { h: '金額（元）', num: 1 }],
      R.arPending.map(function (r) { return [R.customerByUbn.get(r.ubn).name, r.orderNo, iso(r.date), money(r.amount)]; })));

    // 低於成本
    clear($('belowTable')).appendChild(table(
      [{ h: '客戶', name: 1 }, { h: '訂單單號' }, { h: '單據日期' }, { h: '品號' }, { h: '數量', num: 1 }, { h: '單價', num: 1 }, { h: '單位成本', num: 1 }, { h: '虧損（元）', num: 1 }],
      R.belowCost.map(function (x) {
        var r = x.rec;
        return [R.customerByUbn.get(r.ubn).name, r.orderNo, iso(r.date), r.product, money(r.qty), r.price.toFixed(2) + (r.flags.some(function (f) { return f.indexOf('回推') >= 0; }) ? '（回推）' : ''), r.cost.toFixed(2), money(x.loss)];
      })));

    // 資料檢查與修正：標題常駐顯示筆數；有「未納入計算」的資料就預設展開，不讓問題被收起來
    $('pendingCount').textContent = '（未納入 ' + pz.pending.length + ' 筆、已納入請核對 ' + R.flagged.length + ' 筆）';
    $('secPending').open = pz.pending.length > 0;
    clear($('pendingTable')).appendChild(pendingTable(pz.pending));
    clear($('flagTable')).appendChild(table(
      [{ h: 'Excel 第幾列', num: 1 }, { h: '客戶', name: 1 }, { h: '訂單單號' }, { h: '狀況', wrap: 1 }, { h: '建議動作', wrap: 1 }],
      R.flagged.map(function (r) {
        return [r.excel, r.name || who(r), r.orderNo || '未提供', r.flags.join('；'), r.flags.map(advice).join('；')];
      })));
  }

  // ---------- 本月毛利金額增加前 5 家（篩選規則只寫在這裡）----------
  // 條件：本月與上月營收都為正（本月有交易、不是退貨基期造成的假成長）、本月毛利金額比上月增加。
  // 毛利增加不等於沒風險，所以表格同時顯示原本的分級與毛利率變化。
  function growthList(R) {
    var at = function (c, k) { return c.series.filter(function (s) { return s.month === k; })[0] || { rev: 0, cost: 0 }; };
    return R.customers.filter(function (c) { return at(c, R.curKey).rev > 0 && at(c, R.prevKey).rev > 0 && c.profitChange > 0; })
      .sort(function (a, b) { return b.profitChange - a.profitChange; }).slice(0, 5);
  }
  function renderGrowth(R) {
    var list = growthList(R);
    clear($('growthTable')).appendChild(table(
      [{ h: '分級' }, { h: '客戶', name: 1 }, { h: '本月毛利（元）', num: 1 }, { h: '比上月多賺（元）', num: 1 }, { h: '毛利率變化（百分點）', num: 1 }],
      list.map(function (c) { return [tierTag(c.tier), c.name, money(c.profit), '+' + money(c.profitChange), change(c)]; })));
  }

  // ---------- 本月重點：用已算好的數字組成白話句（不呼叫 AI、不對外連線），只在畫面上看 ----------
  // 期間要說清楚：毛利是「本月對上月」，逾期與低於成本是「截至結帳日」
  function renderSummary(R, pz) {
    var ul = clear($('summary')), base = iso(R.base);
    function line(text) { ul.appendChild(el('li', '', text)); }
    function names(list, f) { return list.slice(0, 3).map(f).join('、') + (list.length > 3 ? '等' : ''); }
    var reds = R.customers.filter(function (c) { return c.tier === 'red'; }), yel = R.customers.filter(function (c) { return c.tier === 'yellow'; });
    line('毛利（' + R.curKey + ' 對比上月）：' + (reds.length ? '優先查核 ' + reds.length + ' 家—' + names(reds, function (c) { return c.name + '（' + c.reason.split(/[，（]/)[0] + '）'; }) : '沒有要優先查核的客戶') +
      (yel.length ? '；另有 ' + yel.length + ' 家要留意。' : '。'));
    // 「到期日空白、無法判斷」的帳款要一起講，不能把「不知道」說成「沒逾期」
    var unknown = R.arPending.length ? '；另有 ' + R.arPending.length + ' 筆因到期日空白或看不懂，無法判斷是否逾期' : '';
    if (R.overdue.length) {
      var od = R.overdue.reduce(function (a, o) { return a + o.rec.amount; }, 0), top = R.overdue[0];
      line('逾期帳款（截至結帳日 ' + base + '）：' + R.overdue.length + ' 筆共 ' + money(od) + ' 元，最久 ' + top.days + ' 天（' + R.customerByUbn.get(top.rec.ubn).name + '）' + unknown + '。');
    } else line('逾期帳款（截至結帳日 ' + base + '）：未發現已確認的逾期帳款' + unknown + '。');
    if (R.belowCost.length) {
      var loss = R.belowCost.reduce(function (a, b) { return a + b.loss; }, 0);
      line('低於成本出貨（截至結帳日）：' + R.belowCost.length + ' 筆，依匯出成本計算差額 ' + money(loss) + ' 元，建議先核對成本是否更新。');
    }
    var g = growthList(R);
    if (g.length) line('毛利金額增加最多（對比上月）：' + names(g, function (c) { return c.name + '（多賺 ' + money(c.profitChange) + ' 元）'; }) + '。');
    if (pz.pending.length || R.flagged.length) line('資料：' + pz.pending.length + ' 筆未納入計算、' + R.flagged.length + ' 筆已納入但請核對，詳見「資料檢查與修正」。');
  }

  // ---------- 跳轉：數字卡與文字連結共用同一個函式（先展開收起的區塊，再捲過去、移入焦點）----------
  function jump(id) {
    var t = $(id);
    if (t.tagName === 'DETAILS') t.open = true;
    t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true });
  }
  function renderJumps(R, pz) {
    var nav = clear($('jumps'));
    nav.appendChild(el('span', 'muted small', '跳到：'));
    [['secAlert', '毛利異常'], ['secGrowth', '毛利增加'], ['secMonthly', '逐月毛利率'], ['secOverdue', '逾期帳款'], ['secBelow', '低於成本'],
     ['secPending', '資料檢查'], ['secHandoff', 'AI 交接包']].forEach(function (x) {
      var b = el('button', 'link', x[1]); b.type = 'button';
      b.addEventListener('click', function () { jump(x[0]); });
      nav.appendChild(b);
    });
  }

  // 列印：收起的長表也要印（不讓老闆的紙本默默少一塊）；印完或取消後恢復原本的收放狀態
  var foldState = [];
  window.addEventListener('beforeprint', function () {
    foldState = Array.prototype.map.call(document.querySelectorAll('details.fold'), function (d) { var o = d.open; d.open = true; return [d, o]; });
  });
  window.addEventListener('afterprint', function () { foldState.forEach(function (x) { x[0].open = x[1]; }); foldState = []; });

  // 問題 → 經理該做的事（ERP 才是正本：工具只標示，回 ERP 修正）
  // 由上往下比對，第一個符合就用；具體的寫在前面（例如「收款日期早於單據日期」要先於「單據日期」）
  var ADVICE = [
    ['收款日期早於', '確認是否為預收款'], ['單價由金額', '確認 ERP 單價欄是否漏填'], ['未稅金額由數量', '確認 ERP 金額欄是否漏填'],
    ['未稅金額 ≠', '確認是否有折讓或報價調整'], ['統編不是 8 碼', '確認統編是否輸入錯誤'], ['客戶名稱空白', '到 ERP 補上客戶名稱'],
    ['統編空白', '到 ERP 客戶主檔補上統一編號'], ['到期日看不懂', '修正帳款到期日'], ['收款日期看不懂', '修正收款日期'],
    ['單據日期', '到 ERP 補上正確的單據日期'], ['數量為零', '確認這張單的數量與單價'], ['單位成本', '到 ERP 補上或更新品項成本'],
    ['單價與未稅金額都空白', '到 ERP 補上單價或金額'], ['單價或金額看不懂', '確認金額欄的格式'], ['數量', '到 ERP 補上數量'],
    ['欄數不是', '確認 ERP 匯出設定，或備註欄是否含特殊符號'],
  ];
  function advice(why) { for (var i = 0; i < ADVICE.length; i++) if (why.indexOf(ADVICE[i][0]) >= 0) return ADVICE[i][1]; return '回 ERP 核對這筆資料'; }
  function who(p) { return '未提供' + (p.code ? '（客戶代號 ' + p.code + '）' : ''); }
  function pendingTable(list) {
    return table([{ h: 'Excel 第幾列', num: 1 }, { h: '客戶', name: 1 }, { h: '訂單單號' }, { h: '問題', wrap: 1 }, { h: '建議動作', wrap: 1 }],
      list.map(function (p) { return [p.excel, p.name || who(p), p.orderNo || '未提供', p.reason, advice(p.reason)]; }));
  }

  function renderMonthly() {
    var R = state.result;
    var chips = clear($('chips'));
    // 「要處理的」＝優先查核＋留意＋待確認（預設）；「全部」看所有客戶
    var inFilter = function (c, f) { return f === 'all' || (f === 'act' ? c.tier !== 'none' : c.tier === f); };
    var LABEL = { act: '要處理的', all: '全部' };
    [['act', '要處理的'], ['all', '全部'], ['red', '優先查核'], ['yellow', '留意'], ['grey', '待確認'], ['none', '未觸發警示']].forEach(function (k) {
      var n = R.customers.filter(function (c) { return inFilter(c, k[0]); }).length;
      var btn = el('button', state.filter === k[0] ? 'on' : '', k[1] + ' ' + n);
      btn.addEventListener('click', function () { state.filter = k[0]; renderMonthly(); });
      chips.appendChild(btn);
    });
    var list = R.customers.filter(function (c) { return inFilter(c, state.filter); });
    var cols = [{ h: '分級' }, { h: '客戶', name: 1 }].concat(R.monthKeys.map(function (k) { return { h: k, num: 1 }; }), [{ h: '本月 vs 上月（百分點）', num: 1 }, { h: '原因', wrap: 1 }]);
    var box = clear($('monthlyTable'));
    // 目前顯示範圍（列印時篩選鈕會隱藏，靠這行讓紙本看得出是不是只印了部分客戶）
    box.appendChild(el('p', 'small muted', '目前顯示：' + (LABEL[state.filter] || TIER[state.filter]) + ' ' + list.length + ' 家（全部共 ' + R.customers.length + ' 家，按「全部」可看所有客戶）'));
    box.appendChild(table(cols, list.map(function (c) {
      var name = c.name + (c.codes.length > 1 ? '（' + c.codes.join('、') + ' 合併）' : '');
      return [tierTag(c.tier), name].concat(c.series.map(function (s) { return pct(s.margin); }), [change(c), c.reason]);
    }), function (row, i, ncol) {
      var nx = row.nextSibling;
      if (nx && nx.className === 'detail') { nx.parentNode.removeChild(nx); return; }
      var c = list[i], recs = state.parsed.records.filter(function (r) { return r.ubn === c.ubn && r.date <= R.base; });
      var tr = el('tr', 'detail'), td = el('td'); td.colSpan = ncol;
      td.appendChild(table([{ h: '單據日期' }, { h: '訂單單號' }, { h: '品號' }, { h: '數量', num: 1 }, { h: '單價', num: 1 }, { h: '單位成本', num: 1 }, { h: '未稅金額', num: 1 }, { h: '毛利率', num: 1 }],
        recs.map(function (r) { return [iso(r.date), r.orderNo, r.product, money(r.qty), r.price.toFixed(2), r.cost.toFixed(2), money(r.amount), r.amount ? ((r.amount - r.qty * r.cost) / r.amount * 100).toFixed(1) + '%' : '不適用']; })));
      tr.appendChild(td); row.parentNode.insertBefore(tr, row.nextSibling);
    }));
  }

  // 圖／表切換
  Array.prototype.forEach.call(document.querySelectorAll('.toggle'), function (tg) {
    var bs = tg.querySelectorAll('button'), id = tg.getAttribute('data-target');
    bs[0].addEventListener('click', function () { bs[0].className = 'on'; bs[1].className = ''; $(id + '-chart').hidden = false; $(id + '-table').hidden = true; });
    bs[1].addEventListener('click', function () { bs[1].className = 'on'; bs[0].className = ''; $(id + '-chart').hidden = true; $(id + '-table').hidden = false; });
  });

  $('printBtn').addEventListener('click', function () { window.print(); });

  // ---------- 交接包 ----------
  function resetHandoff() {
    $('handoffText').textContent = ''; $('copyBtn').disabled = true; $('dlBtn').disabled = true;
    $('copyMsg').textContent = ''; clear($('restoreOut')); $('restoreMsg').textContent = '';
  }
  $('buildBtn').addEventListener('click', function () {
    resetHandoff(); // 換新批次：舊的交接包與舊的還原結果一律清掉
    try { state.handoff = H.build(state.result, C); }
    catch (e) { state.handoff = null; $('copyMsg').textContent = e.message; return; }
    $('handoffText').textContent = state.handoff.text; // 顯示、複製、下載都用同一個字串
    $('copyBtn').disabled = false; $('dlBtn').disabled = false;
    $('copyMsg').textContent = '批次碼 ' + state.handoff.batch + '；共 ' + state.handoff.map.size + ' 個代號。';
  });
  $('copyBtn').addEventListener('click', function () {
    var text = state.handoff.text;
    function fallback() { // 不能自動複製時：選取畫面上同一段文字，請使用者按 Ctrl+C
      var range = document.createRange(); range.selectNodeContents($('handoffText'));
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      $('copyMsg').textContent = '瀏覽器不允許自動複製，已幫你選取全文，請按 Ctrl+C。';
    }
    try {
      navigator.clipboard.writeText(text).then(function () {
        $('copyMsg').textContent = '已複製（' + text.length + ' 字），內容與畫面一字不差。';
      }, fallback);
    } catch (e) { fallback(); }
  });
  $('dlBtn').addEventListener('click', function () {
    var blob = new Blob([state.handoff.text], { type: 'text/plain;charset=utf-8' });
    var a = el('a'); a.href = URL.createObjectURL(blob); a.download = 'AI交接包_' + state.handoff.batch + '.txt';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  // ---------- 貼回還原 ----------
  $('restoreBtn').addEventListener('click', function () {
    var out = clear($('restoreOut'));
    if (!state.handoff) { $('restoreMsg').textContent = '請先產生交接包；還原只認這個分頁產生的批次碼。'; return; }
    var segs = H.restore($('replyIn').value, state.handoff), n = { name: 0, unknown: 0, foreign: 0 };
    segs.forEach(function (sg) {
      if (sg.type === 'text') { out.appendChild(document.createTextNode(sg.text)); return; }
      n[sg.type]++;
      var span = el('span', 'tag ' + (sg.type === 'name' ? 'ok' : 'bad'),
        sg.type === 'name' ? sg.text : sg.text + (sg.type === 'unknown' ? '（查無此代號）' : '（不是本批次代號）'));
      span.title = sg.code;
      out.appendChild(span);
    });
    $('restoreMsg').textContent = '已還原 ' + n.name + ' 處；查無此代號 ' + n.unknown + ' 處；非本批次代號 ' + n.foreign + ' 處。';
  });
})();
