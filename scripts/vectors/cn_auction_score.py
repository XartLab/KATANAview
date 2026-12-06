# SPDX-License-Identifier: AGPL-3.0-only
"""竞价评分与 TSP 竞价扫描的参考实现（#2762），跑出 packages/market/src/cn-auction-score.vectors.json。

两部分，都独立于 TS 代码照口径写：
- tsp：TSP（shy3130/tick-stock-panel，提交 ef7a9c9，MIT，2026-12-07 读）backend/app/custom/auction_scan/__init__.py 的
  scan_auction_snapshots 的判法（竞价价取 open>0 否则 last_price；昨收、竞价价、量缺或 <=0 跳过；5 日均量缺或 <=0 跳过；
  open_gap = (price - prev) / prev，ratio = volume * 240 / ma5，两项加 1e-12 后 >= 阈值命中）。只照它的口径重写，不导入它的代码。
- score：#2762 正文「口径」表手写的公式（高开占涨跌幅、额比取对数、09:20 后占比、k/(k+1)；缺项按在的权重重新归一；覆盖 < 门槛不分档；
  四档 75/50/25；规则条件缺数判不满足）。涨跌幅档位只写了用到的几种：主板 10%、2026-07-06 前主板 ST 5%、创业板 / 科创板 20%、北交所 30%。

用法：python3 -I scripts/vectors/cn_auction_score.py > packages/market/src/cn-auction-score.vectors.json
"""

import json
import math
import sys

EPS = 1e-12
DAY_MINUTES = 240.0


def tsp_scan(snapshot, ma5, min_gap=0.05, min_ratio=10.0):
    def num(value):
        if value is None or isinstance(value, bool):
            return None
        try:
            out = float(value)
        except (TypeError, ValueError):
            return None
        return out if math.isfinite(out) else None

    prev = num(snapshot.get("prevClose"))
    open_ = num(snapshot.get("open"))
    last = num(snapshot.get("lastPrice"))
    price = open_ if (open_ is not None and open_ > 0) else last
    volume = num(snapshot.get("volume"))
    if prev is None or prev <= 0 or price is None or price <= 0 or volume is None or volume <= 0:
        return {"kind": "invalid"}
    base = num(ma5)
    if base is None or base <= 0:
        return {"kind": "baseline"}
    gap = (price - prev) / prev
    ratio = (volume * DAY_MINUTES) / base
    hit = gap + EPS >= min_gap and ratio + EPS >= min_ratio
    return {"kind": "hit" if hit else "miss", "openGap": gap, "volRatio": ratio}


DEFAULT_RULES = {
    "weights": {"gap": 25, "ratio": 25, "late": 25, "relay": 25},
    "gapFull": 0.5,
    "ratioFull": 10,
    "minCoverage": 0.5,
    "tiers": {"strong": 75, "firm": 50, "watch": 25},
    "flags": {
        "chase": {"enabled": True, "conditions": [{"field": "changePercent", "op": ">=", "value": 0.05}]},
        "surge": {
            "enabled": True,
            "conditions": [
                {"field": "changePercent", "op": ">=", "value": 0.05},
                {"field": "amountRatio", "op": ">=", "value": 10},
            ],
        },
    },
}

FACTORS = ["gap", "ratio", "late", "relay"]


def trading_days(start, end):
    """start 到 end（都含）的周一至周五天数；金样例用到的日子不碰节假日。"""
    from datetime import date as day, timedelta
    a, b = day.fromisoformat(start), day.fromisoformat(end)
    count = 0
    while a <= b:
        if a.weekday() < 5:
            count += 1
        a += timedelta(days=1)
    return count


def limit_percent(symbol, name, date, listed_on=None):
    """只写金样例用到的档位。返回百分数；不设涨跌幅是 None：简称带新股前缀（N、C 后跟汉字），或上市日起不超过 5 个交易日（北交所 1 个）。"""
    code, venue = symbol.split(".")
    if len(name) > 1 and name[0] in "NC" and "\u4e00" <= name[1] <= "\u9fff":
        return None
    if listed_on and trading_days(listed_on, date) <= (1 if venue == "BJSE" else 5):
        return None
    st = name.upper().startswith("ST") or name.upper().startswith("*ST")
    if venue == "BJSE":
        return 30
    if venue == "XSHE" and 300000 <= int(code) <= 309799:
        return 20
    if venue == "XSHG" and code[:3] in ("688", "689"):
        return 20
    if st and date < "2026-07-06":
        return 5
    return 10


def limit_up_price(prev, percent, tick=0.01):
    ticks = round(prev / tick)
    scaled = round(percent * 10)
    up = max(ticks + 1, (ticks * (1000 + scaled) + 500) // 1000)
    return float(f"{up * tick:.2f}")


def round2(value):
    return math.floor(value * 100 + 0.5) / 100


def clamp(value, low, high):
    return min(high, max(low, value))


def holds(rule, row):
    if not rule["enabled"] or not rule["conditions"]:
        return False
    for cond in rule["conditions"]:
        left = row[cond["field"]]
        if left is None:
            return False
        op, value = cond["op"], cond["value"]
        ok = {">=": left >= value, ">": left > value, "<=": left <= value, "<": left < value}[op]
        if not ok:
            return False
    return True


def score_row(row, base, rules, date):
    name = row.get("name") or row["symbol"]
    percent = limit_percent(row["symbol"], name, date, base.get("listedOn") if base else None)
    limit = None if percent is None else percent / 100
    change = row.get("changePercent")
    amount = row["amount"]
    gap_rel = None if change is None or limit is None else change / limit
    avg = base.get("avgAmount5") if base else None
    avg = avg if (avg is not None and avg > 0) else None
    ratio = None if avg is None else (amount * DAY_MINUTES) / avg
    late_amount = row.get("lateAmount")
    late = None if late_amount is None else clamp(late_amount / amount, 0, 1)
    streak = base.get("prevStreak") if base else None
    streak = None if (streak is None or streak < 0) else math.floor(streak)
    norms = {
        "gap": None if gap_rel is None else clamp(gap_rel / rules["gapFull"], 0, 1),
        "ratio": None if ratio is None else (0 if ratio <= 1 else min(1, math.log10(ratio) / math.log10(rules["ratioFull"]))),
        "late": late,
        "relay": None if streak is None else streak / (streak + 1),
    }
    weights = rules["weights"]
    total = sum(weights[f] for f in FACTORS)
    present = sum(weights[f] for f in FACTORS if norms[f] is not None)
    points = {f: (None if norms[f] is None or present <= 0 else 100 * norms[f] * weights[f] / present) for f in FACTORS}
    acc = 0.0
    for f in FACTORS:
        acc += points[f] or 0
    score = round2(acc) if present > 0 else None
    coverage = present / total if total > 0 else 0
    if score is None or coverage < rules["minCoverage"]:
        tier = "thin"
    elif score >= rules["tiers"]["strong"]:
        tier = "strong"
    elif score >= rules["tiers"]["firm"]:
        tier = "firm"
    elif score >= rules["tiers"]["watch"]:
        tier = "watch"
    else:
        tier = "weak"
    # 涨停按当天的前收盘（除权日是参考价）：由竞价价与涨幅反推，取到分后左右各试两个价位，算回去的涨幅跟上游对得上的才算；
    # 涨幅缺时才用基准里的 D−1 收盘。不设涨跌幅没有涨停。
    limit_up = False
    if percent is not None:
        price = row["price"]
        if change is not None and change > -1:
            ticks = round(price / (1 + change) / 0.01)
            for step in range(-2, 3):
                prev = round((ticks + step) * 0.01 * 100) / 100
                if prev > 0 and abs(price / prev - 1 - change) <= 0.00005 + 1e-9 and price >= limit_up_price(prev, percent) - 0.005:
                    limit_up = True
                    break
        else:
            prev = base.get("prevClose") if base else None
            limit_up = prev is not None and prev > 0 and price >= limit_up_price(prev, percent) - 0.005
    ctx = {
        "changePercent": change,
        "gapRel": gap_rel,
        "amountRatio": ratio,
        "lateShare": late,
        "prevStreak": streak,
        "score": score,
    }
    return {
        "symbol": row["symbol"],
        "limitPercent": limit,
        "gapRel": gap_rel,
        "amountRatio": ratio,
        "lateShare": late,
        "prevStreak": streak,
        "norms": norms,
        "score": score,
        "coverage": coverage,
        "tier": tier,
        "limitUp": limit_up,
        "flags": {"chase": holds(rules["flags"]["chase"], ctx), "surge": holds(rules["flags"]["surge"], ctx)},
    }


def base(prev_close, avg5, streak):
    return {"prevClose": prev_close, "avgAmount5": avg5, "prevStreak": streak}


# 评分的情形：(说明, 交易日, 竞价行, 基准, 规则改动)
SCORE_CASES = [
    ("主板恰好高开 5%：高开项满分，追高风险亮",
     "2026-12-07", {"symbol": "600001.XSHG", "name": "甲主板", "price": 10.5, "changePercent": 0.05, "amount": 2.0e7, "lateAmount": 8.0e6},
     base(10.0, 1.0e8, 0), None),
    ("主板高开 4.99%：追高风险不亮",
     "2026-12-07", {"symbol": "600002.XSHG", "name": "乙主板", "price": 10.49, "changePercent": 0.0499, "amount": 2.0e7, "lateAmount": 8.0e6},
     base(10.0, 1.0e8, 0), None),
    ("一字涨停竞价：竞价涨停、放量高开亮、强信号",
     "2026-12-07", {"symbol": "603003.XSHG", "name": "一字连板", "price": 11.0, "changePercent": 0.1, "amount": 5.0e8, "lateAmount": 3.0e8},
     base(10.0, 2.0e8, 3), None),
    ("2026-07-06 前的主板 ST：涨跌幅 5%，高开 5% 就是涨停",
     "2026-06-30", {"symbol": "000004.XSHE", "name": "*ST丙", "price": 4.2, "changePercent": 0.05, "amount": 3.0e6, "lateAmount": 1.0e6},
     base(4.0, 2.0e7, 1), None),
    ("2026-07-06 后的主板 ST：涨跌幅回到 10%",
     "2026-12-07", {"symbol": "000004.XSHE", "name": "*ST丙", "price": 4.2, "changePercent": 0.05, "amount": 3.0e6, "lateAmount": 1.0e6},
     base(4.0, 2.0e7, 1), None),
    ("北交所 30%：高开 6% 只占六分之一档",
     "2026-12-07", {"symbol": "920001.BJSE", "name": "北交一", "price": 10.6, "changePercent": 0.06, "amount": 4.0e6, "lateAmount": 1.0e6},
     base(10.0, 3.0e7, 0), None),
    ("创业板 20%：高开 5% 是四分之一档",
     "2026-12-07", {"symbol": "300005.XSHE", "name": "创业五", "price": 21.0, "changePercent": 0.05, "amount": 6.0e7, "lateAmount": 2.0e7},
     base(20.0, 2.4e8, 2), None),
    ("科创板低开：高开项记 0",
     "2026-12-07", {"symbol": "688006.XSHG", "name": "科创六", "price": 49.0, "changePercent": -0.02, "amount": 1.0e7, "lateAmount": 2.0e6},
     base(50.0, 5.0e8, 0), None),
    ("额比恰好 10：额比项满分",
     "2026-12-07", {"symbol": "600007.XSHG", "name": "额比十", "price": 10.2, "changePercent": 0.02, "amount": 1.0e7, "lateAmount": 5.0e6},
     base(10.0, 2.4e8, 0), None),
    ("额比低于 1：额比项记 0",
     "2026-12-07", {"symbol": "600008.XSHG", "name": "缩量", "price": 10.1, "changePercent": 0.01, "amount": 5.0e5, "lateAmount": 1.0e5},
     base(10.0, 2.4e8, 0), None),
    ("上市首日（简称带 N）：不设涨跌幅，高开项缺、不标竞价涨停；没有基准，只剩抢筹一项，数据不足",
     "2026-12-07", {"symbol": "301009.XSHE", "name": "N新股", "price": 30.0, "changePercent": 0.2, "amount": 8.0e7, "lateAmount": 4.0e7},
     None, None),
    ("没有基准的老股：额比与接力缺，按在的两项归一，覆盖恰好 0.5 仍分档",
     "2026-12-07", {"symbol": "300019.XSHE", "name": "老股无基准", "price": 24.0, "changePercent": 0.2, "amount": 8.0e7, "lateAmount": 4.0e7},
     None, None),
    ("除权除息日：昨收 10、参考价 5，竞价 5.50 涨 10% 是涨停（不拿 D−1 收盘算）",
     "2026-12-07", {"symbol": "600020.XSHG", "name": "除权股", "price": 5.5, "changePercent": 0.1, "amount": 3.0e7, "lateAmount": 1.0e7},
     base(10.0, 1.0e8, 0), None),
    ("基准给了上市日、上市第 3 个交易日（简称没前缀）：不设涨跌幅",
     "2026-12-07", {"symbol": "301021.XSHE", "name": "次新三日", "price": 36.0, "changePercent": 0.2, "amount": 5.0e7, "lateAmount": 2.0e7},
     {"prevClose": 30.0, "avgAmount5": None, "prevStreak": 0, "listedOn": "2026-12-03"}, None),
    ("上市第 7 个交易日：恢复 20%，涨 20% 是涨停",
     "2026-12-07", {"symbol": "301022.XSHE", "name": "次新七日", "price": 36.0, "changePercent": 0.2, "amount": 5.0e7, "lateAmount": 2.0e7},
     {"prevClose": 30.0, "avgAmount5": 2.0e8, "prevStreak": 0, "listedOn": "2026-11-27"}, None),
    ("上市第 2–5 日（简称带 C）、没有基准、也没有 09:20 快照：不设涨跌幅，一项都没有数，没有分",
     "2026-12-07", {"symbol": "301010.XSHE", "name": "C次新", "price": 30.0, "changePercent": 0.03, "amount": 8.0e6, "lateAmount": None},
     None, None),
    ("基准里五天凑不齐（停过牌）：额比缺，接力在",
     "2026-12-07", {"symbol": "600011.XSHG", "name": "复牌股", "price": 9.5, "changePercent": -0.05, "amount": 1.2e7, "lateAmount": 3.0e6},
     base(10.0, None, 0), None),
    ("改过的规则：高开权重 50、其余 10，满分线 0.3 与 5，四档 80/60/30，追高改成相对涨跌幅 ≥ 0.5",
     "2026-12-07", {"symbol": "300012.XSHE", "name": "改规则", "price": 22.0, "changePercent": 0.1, "amount": 3.0e7, "lateAmount": 6.0e6},
     base(20.0, 2.0e8, 0),
     {"weights": {"gap": 50, "ratio": 10, "late": 10, "relay": 10}, "gapFull": 0.3, "ratioFull": 5,
      "tiers": {"strong": 80, "firm": 60, "watch": 30},
      "flags": {"chase": {"enabled": True, "conditions": [{"field": "gapRel", "op": ">=", "value": 0.5}]},
                "surge": {"enabled": False, "conditions": DEFAULT_RULES["flags"]["surge"]["conditions"]}}}),
    ("权重全是 0：没有分、数据不足",
     "2026-12-07", {"symbol": "600013.XSHG", "name": "零权重", "price": 10.3, "changePercent": 0.03, "amount": 1.0e7, "lateAmount": 5.0e6},
     base(10.0, 1.0e8, 0),
     {"weights": {"gap": 0, "ratio": 0, "late": 0, "relay": 0}}),
]

TSP_CASES = [
    ("恰好 5% 与量比 10", {"prevClose": 10.0, "open": 10.5, "lastPrice": 10.4, "volume": 2000.0}, 48000.0),
    ("浮点下 5% 差一点：容差救回", {"prevClose": 1.6, "open": 1.68, "lastPrice": 0, "volume": 5000.0}, 100000.0),
    ("开盘价 0 取最新价", {"prevClose": 20.0, "open": 0, "lastPrice": 21.2, "volume": 9000.0}, 100000.0),
    ("量比不够", {"prevClose": 20.0, "open": 21.2, "lastPrice": 21.2, "volume": 3000.0}, 100000.0),
    ("高开不够", {"prevClose": 20.0, "open": 20.9, "lastPrice": 20.9, "volume": 30000.0}, 100000.0),
    ("停牌：量为 0", {"prevClose": 20.0, "open": 20.0, "lastPrice": 20.0, "volume": 0}, 100000.0),
    ("缺昨收", {"prevClose": None, "open": 20.0, "lastPrice": 20.0, "volume": 100.0}, 100000.0),
    ("新股没有 5 日均量", {"prevClose": 20.0, "open": 26.0, "lastPrice": 26.0, "volume": 1000.0}, None),
    ("一字涨停", {"prevClose": 7.77, "open": 8.55, "lastPrice": 8.55, "volume": 400000.0}, 1200000.0),
    ("低开", {"prevClose": 7.77, "open": 7.5, "lastPrice": 7.5, "volume": 400000.0}, 1200000.0),
]


def merged(change):
    rules = json.loads(json.dumps(DEFAULT_RULES))
    for key, value in (change or {}).items():
        if isinstance(value, dict) and key in ("weights", "tiers", "flags"):
            rules[key].update(value)
        else:
            rules[key] = value
    return rules


def main():
    out = {
        "tsp": [
            {"note": note, "snapshot": snap, "volMa5": ma5, "expect": tsp_scan(snap, ma5)}
            for note, snap, ma5 in TSP_CASES
        ],
        "score": [
            {"note": note, "date": date, "row": row, "base": b, "rules": change,
             "expect": score_row(row, b, merged(change), date)}
            for note, date, row, b, change in SCORE_CASES
        ],
    }
    json.dump(out, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
