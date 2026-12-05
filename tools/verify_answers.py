"""獨立驗算：用 Python（與網頁的 JavaScript 不同實作）照題目口徑重算假資料的標準答案。

用法：python tools/verify_answers.py [CSV 路徑] [基準日 YYYY-MM-DD]
只用標準函式庫；金額用 Decimal 避免浮點誤差。
"""
import csv
import re
import sys
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path

CSV_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent.parent / "data" / "虛構_ERP訂單明細_2026-08至10.csv"
FULL = str.maketrans("０１２３４５６７８９－．，／", "0123456789-.,/")


def num(s):
    s = (s or "").strip().translate(FULL)
    if s == "":
        return None
    s = re.sub(r"\s*元$", "", re.sub(r"^(-?)\s*(?:NT\$|\$)\s*", r"\1", s, flags=re.I))  # 去貨幣符號
    if re.fullmatch(r"-?\d{1,3}(,\d{3})+(\.\d+)?", s):  # 只接受正確的千分位格式
        s = s.replace(",", "")
    if not re.fullmatch(r"-?\d+(\.\d+)?", s):
        return "BAD"
    return Decimal(s)


def parse_date(s):
    s = (s or "").strip().translate(FULL)
    m = re.fullmatch(r"(\d{2,4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?:(?:[ \t 　]+|T)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?", s)  # 可帶時間
    if not m:
        return None
    hh, mm, ss = m.group(4), m.group(5), m.group(6)
    if hh is not None and (int(hh) > 23 or int(mm) > 59 or (ss is not None and int(ss) > 59)):
        return None  # 不存在的時間（如 25:99）視為看不懂
    y, mo, d = (int(x) for x in m.groups()[:3])
    if len(m.group(1)) <= 3:
        y += 1911  # 2～3 碼年＝民國；4 碼年＝西元
    try:
        return date(y, mo, d)
    except ValueError:
        return None


def ubn_may_be_valid(u):
    if not re.fullmatch(r"\d{8}", u):
        return False
    w = [1, 2, 1, 2, 1, 2, 4, 1]
    z = sum(sum(divmod(int(c) * k, 10)) for c, k in zip(u, w))
    cands = [z] + ([z - 9, z - 10] if u[6] == "7" else [])
    return any(v % 5 == 0 for v in cands)


with CSV_PATH.open(encoding="utf-8-sig", newline="") as f:
    rows = list(csv.DictReader(f))

dates = [parse_date(r["單據日期"]) for r in rows]
latest = max(x for x in dates if x)
nxt = date(latest.year + (latest.month == 12), latest.month % 12 + 1, 1)
base = date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else nxt - timedelta(days=1)

pending, notes, valid = [], [], []
for i, r in enumerate(rows, start=2):  # 第 1 列是欄名
    dt, qty, price, cost, amt = parse_date(r["單據日期"]), num(r["數量"]), num(r["單價"]), num(r["單位成本"]), num(r["未稅金額"])
    ubn = r["統一編號"].strip()
    why = None
    if not ubn:
        why = "統編空白"
    elif dt is None:
        why = "單據日期空白或無法辨識"
    elif qty in (None, "BAD"):
        why = "數量空白或無法辨識"
    elif cost in (None, "BAD"):
        why = "單位成本空白"
    elif price is None and (amt is None or qty == 0):
        why = "數量為零或金額空白，無法回推單價"
    elif "BAD" in (price, amt):
        why = "單價或金額看不懂"
    elif r["帳款到期日"].strip() and parse_date(r["帳款到期日"]) is None:
        why = "帳款到期日看不懂"
    elif r["收款日期"].strip() and parse_date(r["收款日期"]) is None:
        why = "收款日期看不懂"
    if why:
        pending.append((i, r["客戶代號"], why))
        continue
    if dt > base:
        notes.append((i, "單據日期晚於基準日，不納入"))
        continue
    if price is None:
        price = amt / qty
        notes.append((i, f"單價回推 {price}"))
    if amt is None:
        amt = qty * price
        notes.append((i, "未稅金額補算"))
    elif amt != qty * price:
        notes.append((i, f"未稅金額 {amt} ≠ 數量×單價 {qty * price}"))
    paid0 = parse_date(r["收款日期"])
    if paid0 and paid0 < dt:
        notes.append((i, "收款日期早於單據日期（預收款？）"))
    valid.append(dict(row=i, ubn=ubn, name=r["客戶名稱"].strip(), code=r["客戶代號"], ym=(dt.year, dt.month),
                      qty=qty, price=price, cost=cost, rev=amt, cst=qty * cost,
                      due=parse_date(r["帳款到期日"]), paid=parse_date(r["收款日期"]), orderno=r["訂單單號"]))

# 客戶（依統編歸戶）×月
agg = defaultdict(lambda: defaultdict(lambda: [Decimal(0), Decimal(0)]))
names = defaultdict(set)
for v in valid:
    a = agg[v["ubn"]][v["ym"]]
    a[0] += v["rev"]
    a[1] += v["cst"]
    names[v["ubn"]].add(v["name"])


def gm(rev, cst):
    return None if rev == 0 else (rev - cst) / rev * 100


CUR = (base.year, base.month)                                   # 本月＝基準日所在曆月
PREV = (base.year - 1, 12) if base.month == 1 else (base.year, base.month - 1)  # 上月＝前一個曆月（不是「上一個有交易的月」）


def tier(months):
    cur = months.get(CUR, [Decimal(0), Decimal(0)])
    g = gm(*cur)
    if g is None:
        return "待確認（收入為零）", g, None
    prev = months.get(PREV)
    pg = gm(*prev) if prev else None
    drop = (pg - g) if pg is not None else None
    profit = cur[0] - cur[1]  # 虧損看毛利「金額」，不是毛利率正負
    if profit < 0 or (drop is not None and drop >= 5):
        return "優先查核", g, drop
    if (drop is not None and 2 <= drop < 5) or (0 <= g < 10):
        return "留意", g, drop
    if pg is None:
        return "待確認（無前月）", g, drop
    return "未觸發警示", g, drop


print(f"檔案：{CSV_PATH.name}")
print(f"總列數 {len(rows)}；客戶代號 {len({r['客戶代號'] for r in rows})}；統編（非空）{len({r['統一編號'].strip() for r in rows if r['統一編號'].strip()})}")
print(f"基準日 {base}；有效 {len(valid)} 筆；待處理 {len(pending)} 筆")
bad_ubn = sorted({r["統一編號"] for r in rows if r["統一編號"].strip() and ubn_may_be_valid(r["統一編號"].strip())})
print(f"統編可能合法者（應為 0）：{len(bad_ubn)} {bad_ubn}")
print(f"統編以 0 開頭者：{len({r['統一編號'] for r in rows if r['統一編號'].startswith('0')})} 個")
print("\n[待處理]")
for p in pending:
    print("  第", p[0], "列", p[1], p[2])

print("\n[毛利分級，非『未觸發警示』者]")
for ubn, months in agg.items():
    t, g, drop = tier(months)
    if t != "未觸發警示":
        series = " → ".join(f"{m[1]}月 {('不適用' if gm(*months[m]) is None else f'{gm(*months[m]):.2f}%')}" for m in sorted(months))
        print(f"  {t:<10} {'/'.join(sorted(names[ubn]))!r:<34} {series}" + (f"  掉 {drop:.2f} 點" if drop is not None else ""))

print("\n[逾期帳款]（正數、到期日早於基準日、無收款或收款晚於基準日）")
total = Decimal(0)
for v in valid:
    if v["rev"] > 0 and v["due"] and v["due"] < base and (v["paid"] is None or v["paid"] > base):
        days = (base - v["due"]).days
        total += v["rev"]
        print(f"  第{v['row']}列 {v['name']} 金額 {v['rev']} 到期 {v['due']} 逾期 {days} 天")
print(f"  合計 {total}")
print("\n[應收待處理]（未收款但到期日空白）")
for v in valid:
    if v["rev"] > 0 and v["due"] is None and (v["paid"] is None or v["paid"] > base):
        print(f"  第{v['row']}列 {v['name']} 金額 {v['rev']}")

print("\n[低於成本訂單]")
for v in valid:
    if v["qty"] > 0 and v["price"] < v["cost"]:
        print(f"  第{v['row']}列 {v['name']} 數量 {v['qty']} 單價 {v['price']} 成本 {v['cost']} 虧損 {(v['cost'] - v['price']) * v['qty']}")

print("\n[同統編多個客戶代號]")
codes = defaultdict(set)
for v in valid:
    codes[v["ubn"]].add(v["code"])
for u, cs in codes.items():
    if len(cs) > 1:
        print(f"  {sorted(cs)} {sorted(names[u])}")
print(f"\n[提示] {len(notes)} 則（回推、補算、金額不符、晚於基準日）")
for n in notes:
    print("  第", n[0], "列", n[1])

# ---------- 交叉比對用：環境變數 CROSS_JSON 指定路徑時，輸出逐客戶×月的收入、成本、分級，給 tests/cross_check.js 與網頁程式逐項比對 ----------
import json, os
if os.environ.get("CROSS_JSON"):
    dump = {
        "customers": {u: {"tier": tier(m)[0].split("（")[0],
                          "months": {f"{ym[0]}-{ym[1]:02d}": [str(v[0]), str(v[1])] for ym, v in m.items()},
                          # 有交易的月份依「原始交易列」判定：退貨沖銷到收入、成本都是 0 的月份也算有交易
                          "txMonths": sorted({f"{v['ym'][0]}-{v['ym'][1]:02d}" for v in valid if v["ubn"] == u})}
                      for u, m in agg.items()},
        "reportMonths": sorted({f"{v['ym'][0]}-{v['ym'][1]:02d}" for v in valid}),
        "overdue": sorted([[v["orderno"].strip(), v["ubn"], str(v["rev"]), (base - v["due"]).days] for v in valid
                           if v["rev"] > 0 and v["due"] and v["due"] < base and (v["paid"] is None or v["paid"] > base)]),
        "noteRows": sorted({n[0] for n in notes}), "pendingRows": sorted(p[0] for p in pending), "valid": len(valid),
    }
    Path(os.environ["CROSS_JSON"]).write_text(json.dumps(dump, ensure_ascii=False), encoding="utf-8")

# ---------- 斷言：與 docs/設計/範圍與驗收答案.md 第 5 節標準答案不符就以非零結束（只在預設檔案＋預設基準日時檢查） ----------
if len(sys.argv) == 1:
    od = [(base - v["due"]).days for v in valid
          if v["rev"] > 0 and v["due"] and v["due"] < base and (v["paid"] is None or v["paid"] > base)]
    od_sum = sum(v["rev"] for v in valid if v["rev"] > 0 and v["due"] and v["due"] < base and (v["paid"] is None or v["paid"] > base))
    tiers = {u: tier(m)[0] for u, m in agg.items()}
    red = sorted("/".join(sorted(names[u])) for u, t in tiers.items() if t == "優先查核")
    watch = sorted("/".join(sorted(names[u])) for u, t in tiers.items() if t == "留意")
    grey = sorted("/".join(sorted(names[u])) for u, t in tiers.items() if t.startswith("待確認"))
    # v3 標準答案（docs/設計/範圍與驗收答案.md 第 5.3 節，先寫答案再改產生器）
    checks = [
        ("總列數", len(rows), 343),
        ("有效筆數", len(valid), 338),
        ("待處理筆數", len(pending), 5),
        ("統編數", len(agg), 33),
        ("統編可能合法者", len(bad_ubn), 0),
        ("逾期天數", sorted(od, reverse=True), [75, 57, 42, 16]),
        ("逾期合計", od_sum, Decimal(55715)),
        ("優先查核", red, sorted(["範例緊固件股份有限公司", "虛構五金批發有限公司"])),
        ("留意（H 下滑、I 薄利）", watch, sorted(["虛構鋼材工業社", "練習工具工業社"])),
        ("待確認（F 收入零、K 新客戶）", grey, sorted(["演練扣件行", "新創測試五金行"])),
        ("低於成本虧損", [float((v["cost"] - v["price"]) * v["qty"]) for v in valid if v["qty"] > 0 and v["price"] < v["cost"]], [750.0, 360.0]),
        ("提示則數", len(notes), 8),
    ]
    bad = [c for c in checks if c[1] != c[2]]
    print("\n[斷言]")
    for name, got, want in checks:
        print(f"  {'通過' if got == want else '失敗'}｜{name}：{got}" + ("" if got == want else f"（應為 {want}）"))
    sys.exit(1 if bad else 0)
