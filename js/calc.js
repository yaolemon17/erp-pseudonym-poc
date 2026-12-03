// 月結計算：收入、成本、毛利率、分級、逾期、低於成本。數字一律由這裡算，AI 只負責解讀。
(function (root) {
  'use strict';
  var DAY = 86400000;

  function ym(d) { return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); }
  function prevYm(k) { var y = +k.slice(0, 4), m = +k.slice(5); return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); }
  // 只在「比較門檻」前去掉浮點尾數（例：55.00000000000001 → 55），加總過程不做任何捨入
  function r6(x) { return Math.round(x * 1e6) / 1e6; }
  // 毛利率（%）：收入為零 → null（畫面顯示「不適用」）
  function margin(rev, cost) { return r6(rev) === 0 ? null : r6((rev - cost) / rev * 100); }
  function dict() { return Object.create(null); } // 不帶原型的查表，避免統編填成 __proto__ 之類造成錯誤

  function latestDate(records) {
    return records.reduce(function (m, r) { return !m || r.date > m ? r.date : m; }, null);
  }

  // 主計算：records 來自 parse，base 為結帳基準日（Date，UTC）
  function compute(records, base, cfg) {
    var T = cfg.tier;
    var inRange = records.filter(function (r) { return r.date <= base; });
    var excludedAfterBase = records.length - inRange.length;
    var curKey = ym(base), prevKey = prevYm(curKey);

    // 依統編歸戶；收入＝Σ未稅金額，成本＝Σ數量×單位成本（逐列不捨入）
    var byUbn = dict();
    inRange.forEach(function (r) {
      var c = byUbn[r.ubn] || (byUbn[r.ubn] = { names: dict(), codes: dict(), months: dict() });
      if (r.name) c.names[r.name] = (c.names[r.name] || 0) + 1; // 空白名稱不參加顯示名排名
      c.codes[r.code] = true;
      var k = ym(r.date), m = c.months[k] || (c.months[k] = { rev: 0, cost: 0 });
      m.rev += r.amount;
      m.cost += r.qty * r.cost;
    });

    // 欄位月份：資料中出現的月份＋基準日所在月份（即使本月沒有交易也要列出）
    var mk = dict();
    inRange.forEach(function (r) { mk[ym(r.date)] = true; });
    mk[curKey] = true;
    var monthKeys = Object.keys(mk).sort();

    var customers = Object.keys(byUbn).map(function (u) {
      var c = byUbn[u];
      var named = Object.keys(c.names).sort(function (a, b) { return c.names[b] - c.names[a]; });
      var name = named[0] || '（未命名，統編末三碼 ' + u.slice(-3) + '）';
      var series = monthKeys.map(function (k) {
        var m = c.months[k] || { rev: 0, cost: 0 };
        return { month: k, rev: m.rev, cost: m.cost, margin: margin(m.rev, m.cost) };
      });
      var cur = c.months[curKey] || { rev: 0, cost: 0 }, prev = c.months[prevKey] || { rev: 0, cost: 0 };
      var g = margin(cur.rev, cur.cost), pg = margin(prev.rev, prev.cost);
      var profit = r6(cur.rev - cur.cost);           // 本月毛利「金額」
      var drop = g !== null && pg !== null ? r6(pg - g) : null; // 正數＝下降幾個百分點
      var negNote = cur.rev < 0 ? '（本月收入為負：退貨大於出貨）' : '';
      var tier, reason;
      if (g === null) { tier = 'grey'; reason = '本月收入為零，毛利率不適用'; }
      else if (profit < 0) { tier = 'red'; reason = '本月虧損（毛利為負）' + (drop !== null && drop >= T.dropAlert ? '，且比上月掉 ' + drop.toFixed(1) + ' 個百分點' : '') + negNote; }
      else if (drop !== null && drop >= T.dropAlert) { tier = 'red'; reason = '比上月掉 ' + drop.toFixed(1) + ' 個百分點' + negNote; }
      else if (drop !== null && drop >= T.dropWatch) { tier = 'yellow'; reason = '比上月掉 ' + drop.toFixed(1) + ' 個百分點' + negNote; }
      else if (g >= 0 && g < T.lowMargin) { tier = 'yellow'; reason = '本月毛利率低於 ' + T.lowMargin + '%' + negNote; }
      else if (pg === null) { tier = 'grey'; reason = '上月無交易，無法比較' + negNote; }
      else { tier = 'none'; reason = negNote; }
      return {
        ubn: u, name: name, codes: Object.keys(c.codes).sort(), series: series,
        curRev: cur.rev, curCost: cur.cost, curMargin: g, prevMargin: pg, drop: drop, profit: profit,
        profitChange: r6(cur.rev - cur.cost - (prev.rev - prev.cost)), tier: tier, reason: reason,
      };
    });
    var order = { red: 0, yellow: 1, grey: 2, none: 3 };
    customers.sort(function (a, b) { return order[a.tier] - order[b.tier] || a.profitChange - b.profitChange; });

    // 逾期帳款：正數應收、到期日早於基準日、基準日時尚未收款（收款日空白或晚於基準日）
    var overdue = [], arPending = [], arBuckets = { notDue: 0, d30: 0, d60: 0, d90: 0, d90p: 0 };
    inRange.forEach(function (r) {
      var unpaid = !r.paid || r.paid > base;
      if (!(r.amount > 0) || !unpaid) return;
      if (!r.due) { arPending.push(r); return; }
      if (r.due < base) {
        var days = Math.round((base - r.due) / DAY);
        overdue.push({ rec: r, days: days });
        if (days <= 30) arBuckets.d30 += r.amount; else if (days <= 60) arBuckets.d60 += r.amount;
        else if (days <= 90) arBuckets.d90 += r.amount; else arBuckets.d90p += r.amount;
      } else arBuckets.notDue += r.amount;
    });
    overdue.sort(function (a, b) { return b.days - a.days; });

    // 低於成本訂單（出貨列，單價 < 單位成本）
    var belowCost = inRange.filter(function (r) { return r.qty > 0 && r6(r.price) < r6(r.cost); }).map(function (r) {
      return { rec: r, loss: r6(r.qty * (r.cost - r.price)) };
    });

    // 本月整體
    var tot = { rev: 0, cost: 0, prevRev: 0, prevCost: 0 };
    Object.keys(byUbn).forEach(function (u) {
      var cur = byUbn[u].months[curKey] || { rev: 0, cost: 0 }, prev = byUbn[u].months[prevKey] || { rev: 0, cost: 0 };
      tot.rev += cur.rev; tot.cost += cur.cost; tot.prevRev += prev.rev; tot.prevCost += prev.cost;
    });

    var ubnOf = new Map();
    customers.forEach(function (c) { ubnOf.set(c.ubn, c); });
    return {
      base: base, curKey: curKey, prevKey: prevKey, monthKeys: monthKeys, excludedAfterBase: excludedAfterBase,
      lastDate: latestDate(inRange), // 已納入計算的最晚單據日期（只陳述日期，不代表資料已全部入帳）
      included: inRange.length, customers: customers, customerByUbn: ubnOf, overdue: overdue, arPending: arPending,
      arBuckets: arBuckets, belowCost: belowCost,
      total: { margin: margin(tot.rev, tot.cost), prevMargin: margin(tot.prevRev, tot.prevCost), rev: tot.rev },
      flagged: inRange.filter(function (r) { return r.flags.length; }),
    };
  }

  root.ERP = root.ERP || {};
  root.ERP.calc = { compute: compute, latestDate: latestDate, ym: ym };
})(typeof window !== 'undefined' ? window : globalThis);
