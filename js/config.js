// ===== 設定區：分級門檻、結帳基準日規則、交接包金額精度都集中在這裡 =====
// 所有門檻、基準日規則、交接包精度都集中在這個檔案。
(function (root) {
  'use strict';
  root.CONFIG = {
    // 結帳基準日預設規則（題目：最晚單據日期所在月的最後一天）。
    // 傳入「最晚單據日期」（Date，UTC），回傳預設基準日（Date，UTC）。
    defaultBaseDate: function (latest) {
      return new Date(Date.UTC(latest.getUTCFullYear(), latest.getUTCMonth() + 1, 0));
    },
    // 畫面上顯示的規則說明：改了上面的規則，這行也一起改
    defaultBaseDateText: '最晚單據日期所在月的最後一天',

    // 毛利分級門檻（單位：百分點／百分比）
    tier: {
      dropAlert: 5,   // 比上月掉 ≥ 5 個百分點 → 優先查核（本月虧損也是）
      dropWatch: 2,   // 掉 2～5 個百分點 → 留意
      lowMargin: 10,  // 本月毛利率 < 10% → 留意
    },

    // 交接包金額精度：四捨五入到幾元（1000 ＝ 千元）
    roundTo: 1000,

    // 圖表：毛利變化長條圖顯示前幾家
    chartTopN: 10,
  };
})(typeof window !== 'undefined' ? window : globalThis);
