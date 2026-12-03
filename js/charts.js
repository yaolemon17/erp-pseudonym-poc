// 圖表：手刻 SVG，不用外部套件。所有文字一律用 textContent 填入。
(function (root) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // 水平長條圖：items = [{label, value, color}]，value 為正負百分點
  function barChart(items) {
    var rowH = 26, w = 560, mid = 370, h = Math.max(60, items.length * rowH + 10);
    var max = Math.max.apply(null, items.map(function (i) { return Math.abs(i.value); }).concat([1]));
    var scale = 140 / max; // 最長的負向長條起點在 x=230，數值標籤不會壓到左側客戶名
    var svg = s('svg', { viewBox: '0 0 ' + w + ' ' + h, width: '100%', role: 'img', 'aria-label': '毛利率變化長條圖' });
    svg.appendChild(s('line', { x1: mid, y1: 0, x2: mid, y2: h, stroke: '#BDBDBD' }));
    items.forEach(function (it, i) {
      var y = 6 + i * rowH, bw = Math.abs(it.value) * scale, x = it.value < 0 ? mid - bw : mid;
      svg.appendChild(s('text', { x: 4, y: y + 14, 'font-size': 12 }, it.label.length > 12 ? it.label.slice(0, 12) + '…' : it.label));
      svg.appendChild(s('rect', { x: x, y: y, width: Math.max(bw, 1), height: 18, fill: it.color }));
      svg.appendChild(s('text', { x: it.value < 0 ? x - 4 : x + bw + 4, y: y + 14, 'font-size': 12, 'text-anchor': it.value < 0 ? 'end' : 'start' }, (it.value > 0 ? '+' : '') + it.value.toFixed(1)));
    });
    return svg;
  }

  // 圓環圖：parts = [{label, value, color}]，value 須為非負（整體切成幾塊）
  function donutChart(parts, centerText) {
    var svg = s('svg', { viewBox: '0 0 480 220', width: '100%', role: 'img', 'aria-label': '未收帳款組成圓環圖' });
    var total = parts.reduce(function (a, p) { return a + p.value; }, 0), a0 = -Math.PI / 2, cx = 110, cy = 110, r = 95;
    if (total > 0) parts.forEach(function (p) {
      if (!p.value) return;
      var frac = p.value / total;
      if (frac >= 0.9999) { svg.appendChild(s('circle', { cx: cx, cy: cy, r: r, fill: p.color })); return; }
      var a1 = a0 + frac * 2 * Math.PI, big = frac > 0.5 ? 1 : 0;
      svg.appendChild(s('path', { d: 'M' + cx + ',' + cy + ' L' + (cx + r * Math.cos(a0)) + ',' + (cy + r * Math.sin(a0)) + ' A' + r + ',' + r + ' 0 ' + big + ' 1 ' + (cx + r * Math.cos(a1)) + ',' + (cy + r * Math.sin(a1)) + ' Z', fill: p.color }));
      a0 = a1;
    });
    svg.appendChild(s('circle', { cx: cx, cy: cy, r: 52, fill: '#fff' }));
    svg.appendChild(s('text', { x: cx, y: cy + 5, 'text-anchor': 'middle', 'font-size': 14 }, centerText));
    parts.forEach(function (p, i) {
      svg.appendChild(s('rect', { x: 240, y: 30 + i * 32, width: 14, height: 14, fill: p.color }));
      svg.appendChild(s('text', { x: 262, y: 42 + i * 32, 'font-size': 13 }, p.label + '　' + (p.text !== undefined ? p.text : Math.round(p.value).toLocaleString('en-US')) + ' 元')); // text：呼叫端格式化好的金額，與表格一致
    });
    return svg;
  }

  root.ERP = root.ERP || {};
  root.ERP.charts = { barChart: barChart, donutChart: donutChart };
})(typeof window !== 'undefined' ? window : globalThis);
