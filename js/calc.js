// 月結計算：收入、成本、毛利率、分級、逾期、低於成本。數字一律由這裡算，AI 只負責解讀。
(function (root) {
  'use strict';
  var DAY = 86400000;

  function ym(d) { return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); }
  function prevYm(k) { var y = +k.slice(0, 4), m = +k.slice(5); return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); }
  function cents(x) { return Math.round(x * 100); }
  // 毛利率（%）：收入為零 → null（畫面顯示「不適用」）
  function margin(rev, cost) { return rev === 0 ? null : (rev - cost) / rev * 100; }

  function latestDate(records) {
    return records.reduce(function (m, r) { return !m || r.date > m ? r.date : m; }, null);
  }

  // 主計算：records 來自 parse，base 為結帳基準日（Date，UTC）
  function compute(records, base, cfg) {
    var T = cfg.tier;
    var inRange = records.filter(function (r) { return r.date <= base; });
    var excludedAfterBase = records.length - inRange.length;
    var curKey = ym(base), prevKey = prevYm(curKey);

    // 依統編歸戶
    var byUbn = {};
    inRange.forEach(function (r) {
      var c = byUbn[r.ubn] || (byUbn[r.ubn] = { ubn: r.ubn, names: {}, codes: {}, months: {} });
      c.names[r.name] = (c.names[r.name] || 0) + 1;
      c.codes[r.code] = true;
      var m = c.months[ym(r.date)] || (c.months[ym(r.date)] = { rev: 0, cost: 0 });
      m.rev += cents(r.amount);
      m.cost += cents(r.qty * r.cost);
    });

    var monthKeys = {};
    inRange.forEach(function (r) { monthKeys[ym(r.date)] = true; });
    monthKeys = Object.keys(monthKeys).sort();

    var customers = Object.keys(byUbn).map(function (u) {
      var c = byUbn[u];
      // 顯示名：同統編最常出現的寫法
      var name = Object.keys(c.names).sort(function (a, b) { return c.names[b] - c.names[a]; })[0] || '（未命名）';
      var series = monthKeys.map(function (k) {
        var m = c.months[k] || { rev: 0, cost: 0 };
        return { month: k, rev: m.rev / 100, cost: m.cost / 100, margin: margin(m.rev, m.cost) };
      });
      var cur = c.months[curKey] || { rev: 0, cost: 0 }, prev = c.months[prevKey] || { rev: 0, cost: 0 };
      var g = margin(cur.rev, cur.cost), pg = margin(prev.rev, prev.cost);
      var drop = g !== null && pg !== null ? pg - g : null; // 正數＝下降幾個百分點
      var tier, reason;
      if (g === null) { tier = 'grey'; reason = '本月收入為零，毛利率不適用'; }
      else if (g < 0) { tier = 'red'; reason = '本月虧損' + (drop !== null && drop >= T.dropAlert ? '，且比上月掉 ' + drop.toFixed(1) + ' 點' : ''); }
      else if (drop !== null && drop >= T.dropAlert) { tier = 'red'; reason = '比上月掉 ' + drop.toFixed(1) + ' 點'; }
      else if (drop !== null && drop >= T.dropWatch) { tier = 'yellow'; reason = '比上月掉 ' + drop.toFixed(1) + ' 點'; }
      else if (g < T.lowMargin) { tier = 'yellow'; reason = '本月毛利率低於 ' + T.lowMargin + '%'; }
      else if (pg === null) { tier = 'grey'; reason = '上月無交易，無法比較'; }
      else { tier = 'none'; reason = ''; }
      return {
        ubn: u, name: name, codes: Object.keys(c.codes).sort(), series: series,
        curRev: cur.rev / 100, curCost: cur.cost / 100, curMargin: g, prevMargin: pg, drop: drop,
        profitChange: (cur.rev - cur.cost - (prev.rev - prev.cost)) / 100, tier: tier, reason: reason,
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
    var belowCost = inRange.filter(function (r) { return r.qty > 0 && r.price < r.cost; }).map(function (r) {
      return { rec: r, loss: Math.round(r.qty * (r.cost - r.price) * 100) / 100 };
    });

    // 本月整體
    var tot = { rev: 0, cost: 0, prevRev: 0, prevCost: 0 };
    customers.forEach(function (c) {
      var cur = byUbn[c.ubn].months[curKey] || { rev: 0, cost: 0 }, prev = byUbn[c.ubn].months[prevKey] || { rev: 0, cost: 0 };
      tot.rev += cur.rev; tot.cost += cur.cost; tot.prevRev += prev.rev; tot.prevCost += prev.cost;
    });

    var ubnOf = {};
    customers.forEach(function (c) { ubnOf[c.ubn] = c; });
    return {
      base: base, curKey: curKey, prevKey: prevKey, monthKeys: monthKeys, excludedAfterBase: excludedAfterBase,
      included: inRange.length, customers: customers, customerByUbn: ubnOf, overdue: overdue, arPending: arPending,
      arBuckets: arBuckets, belowCost: belowCost,
      total: { margin: margin(tot.rev, tot.cost), prevMargin: margin(tot.prevRev, tot.prevCost), rev: tot.rev / 100 },
      flagged: inRange.filter(function (r) { return r.flags.length; }),
    };
  }

  root.ERP = root.ERP || {};
  root.ERP.calc = { compute: compute, latestDate: latestDate, ym: ym };
})(typeof window !== 'undefined' ? window : globalThis);
