# SPDX-License-Identifier: AGPL-3.0-only
"""cn-auction 的参考实现 (#2666): 照 TSP 口径另写一份, 跑出金样例, TS 实现 (src/cn-auction.ts) 逐条对上.

口径出处 (shy3130/tick-stock-panel@2fcd397, MIT, 2026-12-22 读, 只照口径):
- backend/app/services/auction_benchmark.py 的 _enrich: day0_oc = 收/开 - 1, day0_pct = 收/昨收 - 1, d1_pct = 次日收/当日收 - 1;
  日线缺就是 None, 次日没到先给 None; resolve_trade_date: 非交易日回退到不晚于它的最近交易日;
  build_recap_context: 名单 + 当日开收 + 次日, 名单当日开收均值.
- backend/tests/test_auction_benchmark.py: 用例形状 (交易日回退, enrich 数学, 次日缺给 None, 空名单).
跟 TSP 不同处 (见 src/cn-auction.ts 文件头): 次日分母用次日的昨收 (除权参考价); 命中率不算竞价封涨停的票; 缺数写原因编号;
名单是我们自己的口径 (竞价涨幅 >= 3% 里按竞价金额前 10).

写法故意跟 TS 不同: 百分数用 fractions.Fraction 精确算, 再按「两位小数, 正好一半往大的方向进」舍入 (同 JS 的 Math.round);
涨跌停价按交易所的写法 (昨收 x (1 ± 幅度) 四舍五入到分) 用 Decimal 算, 不走 TS 的「价位数」整数算法.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_auction_reference.py
读 packages/market/scripts/cn-auction-scenario.json, 写 packages/market/src/cn-auction.vectors.json, 再 `pnpm exec vp fmt` 那个文件
(仓库的格式化管 JSON). 只用标准库.
"""
from __future__ import annotations

import json
import math
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-auction-scenario.json"
VECTORS = HERE.parent / "src" / "cn-auction.vectors.json"

FIRST, LAST, NO_CANCEL, SETTLED = 9 * 60 + 15, 9 * 60 + 25, 9 * 60 + 20, 15 * 60 + 5
VANE_MIN_CHANGE, VANE_TOP = 3, 10
BEIJING = timezone(timedelta(hours=8))


def exact(x):
    """JSON 里的数按十进制字面值当精确数 (10.35 就是 1035/100)."""
    return Fraction(str(x))


def js_round2(q: Fraction) -> float:
    """两位小数, 正好一半往 +inf 进 (JS Math.round 的规矩), 再变回浮点."""
    scaled = q * 100
    return float(Fraction(math.floor(scaled + Fraction(1, 2)), 100))


def pct(a, b):
    if a is None or b is None or a <= 0 or b <= 0:
        return None
    return js_round2((exact(a) / exact(b) - 1) * 100)


def limit_prices(percent, tick, prev):
    """交易所写法: 昨收 x (1 ± 幅度), 四舍五入到最小价位; 至少比昨收高 / 低一个价位."""
    p, t, c = Decimal(str(percent)), Decimal(str(tick)), Decimal(str(prev))
    up = (c * (1 + p / 100) / t).quantize(Decimal(1), rounding=ROUND_HALF_UP) * t
    down = (c * (1 - p / 100) / t).quantize(Decimal(1), rounding=ROUND_HALF_UP) * t
    up = max(up, c + t)
    down = max(Decimal(0), min(down, c - t))
    return up, down


def limit_state(price, change, limit):
    if price is None or limit is None or price <= 0:
        return None
    percent, tick, prev = limit
    t = Decimal(str(tick))
    if prev is not None:
        candidates = [Decimal(str(prev))]
    else:
        if change is None:
            return None
        center = (Decimal(str(price)) / (1 + Decimal(str(change)) / 100) / t).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        candidates = []
        for offset in (0, -1, 1, -2, 2):
            c = (center + offset) * t
            if c <= 0:
                continue
            back = js_round2((exact(price) / Fraction(c) - 1) * 100)
            if back == change:
                candidates.append(c)
    states = set()
    p = Decimal(str(price))
    for c in candidates:
        up, down = limit_prices(percent, tick, c)
        if p >= up - t / 2:
            states.add("up")
        elif p <= down + t / 2:
            states.add("down")
        else:
            states.add("none")
    return states.pop() if len(states) == 1 else None


def lookup_note(look):
    if look == "pending":
        return "pending"
    if not look["stored"]:
        return "noData"
    bar = look["bar"]
    return None if bar and bar[0] > 0 else "suspended"


def returns_past(day, nxt):
    day_note, next_note = lookup_note(day), lookup_note(nxt)
    o = c = pc = None
    if day_note is None:
        o, c, pc = day["bar"]
    nc = npc = None
    if next_note is None:
        _, nc, npc = nxt["bar"]
    return {
        "fromOpen": pct(c, o),
        "dayChange": pct(c, pc),
        "nextChange": pct(nc, npc),
        "dayNote": day_note,
        "nextNote": next_note,
    }


def returns_live(live, open_price):
    """盘中: 开盘价只认 09:25 最终撮合价; 没存到最终那份时开盘价不知道, 开收留空写 noOpen, 不拿指示价顶 (#2976 评审)."""
    last, change = live
    return {
        "fromOpen": None if open_price is None else pct(last, open_price),
        "dayChange": change,
        "nextChange": None,
        "dayNote": "noOpen" if open_price is None else None,
        "nextNote": "pending",
    }


def rows_of(scenario):
    """竞价榜的行 (同 TS 的 auctionRows): 只认到 through 为止的快照, 整份缺的分钟不算."""
    through = scenario.get("through", LAST)
    minutes = [m for m in range(FIRST, through + 1) if m not in scenario["missingMinutes"]]
    stocks = scenario["stocks"]

    def at(stock, minute):
        cell = stock["trail"][minute - FIRST]
        return None if cell is None or minute not in minutes else cell

    final_minute = max(m for m in minutes if any(at(s, m) for s in stocks))
    base_candidates = [m for m in minutes if m <= NO_CANCEL]
    base_minute = max(base_candidates) if base_candidates else None
    rows = []
    for stock in stocks:
        final = at(stock, final_minute)
        if final is None:
            continue
        price, change, amount = final
        late = None
        if base_minute is not None and base_minute != final_minute and final_minute > NO_CANCEL:
            before = at(stock, base_minute)
            if before is not None and amount >= before[2]:
                late = amount - before[2]
        trail = [None if at(stock, m) is None else at(stock, m)[1] for m in range(FIRST, LAST + 1)]
        trail_amount = [None if at(stock, m) is None else at(stock, m)[2] for m in range(FIRST, LAST + 1)]
        open_price = price if final_minute == LAST else None
        ret = returns_live(stock["live"], open_price) if "live" in stock else returns_past(stock["day"], stock["next"])
        rows.append({
            "symbol": stock["symbol"],
            "name": stock["name"],
            "board": stock["board"],
            "price": price,
            "changePercent": change,
            "amount": amount,
            "lateAmount": late,
            "themes": stock["theme"],
            "prevStreak": stock["prevStreak"] if scenario["prevStreaks"] else None,
            "limit": limit_state(price, change, stock["limit"]),
            "trail": trail,
            "trailAmount": trail_amount,
            **ret,
        })
    return rows


def vane(rows, top=VANE_TOP):
    picked = [r for r in rows if r["changePercent"] is not None and r["changePercent"] >= VANE_MIN_CHANGE and r["amount"] is not None]
    picked.sort(key=lambda r: (-r["amount"], r["symbol"]))
    return picked[:top]


def mean(values):
    if not values:
        return None
    return js_round2(sum((exact(v) for v in values), Fraction(0)) / len(values))


def recap(rows):
    members = []
    for r in rows:
        if r["limit"] == "up":
            role = "sealed"
        elif r["fromOpen"] is None:
            role = "void"
        else:
            role = "hit" if r["fromOpen"] > 0 else "miss"
        members.append({
            "symbol": r["symbol"], "name": r["name"], "changePercent": r["changePercent"], "amount": r["amount"],
            "fromOpen": r["fromOpen"], "dayChange": r["dayChange"], "nextChange": r["nextChange"],
            "nextNote": r["nextNote"], "role": role,
        })
    judged = [m for m in members if m["role"] in ("hit", "miss")]
    hits = sum(1 for m in judged if m["role"] == "hit")
    best = worst = None
    for m in judged:
        if best is None or m["fromOpen"] > best["fromOpen"]:
            best = m
        if worst is None or m["fromOpen"] < worst["fromOpen"]:
            worst = m
    nexts = [m["nextChange"] for m in members if m["nextChange"] is not None]
    return {
        "count": len(members),
        "buyable": len(judged),
        "hits": hits,
        "hitRate": None if not judged else js_round2(Fraction(hits * 100, len(judged))),
        "avgFromOpen": mean([m["fromOpen"] for m in judged]),
        "avgDayChange": mean([m["dayChange"] for m in members if m["dayChange"] is not None]),
        "sealed": sum(1 for m in members if m["role"] == "sealed"),
        "nextCount": len(nexts),
        "nextUp": sum(1 for v in nexts if v > 0),
        "avgNextChange": mean(nexts),
        "best": best,
        "worst": worst,
        "members": members,
    }


def tier(streak):
    if streak is None or streak < 0:
        return None
    return {0: "first", 1: "1to2", 2: "2to3", 3: "3to4"}.get(streak, "4plus")


def clock(iso):
    t = datetime.fromisoformat(iso).astimezone(BEIJING)
    return t.date().isoformat(), t.hour * 60 + t.minute


def auction_day(requested, now_iso, trading):
    today, minute = clock(now_iso)
    started = minute >= FIRST

    def latest_before(day_iso, inclusive):
        d = date.fromisoformat(day_iso)
        if not inclusive:
            d -= timedelta(days=1)
        while d.isoformat() not in trading:
            d -= timedelta(days=1)
        return d.isoformat()

    def through(day):
        return min(minute, LAST) if day == today else LAST

    if requested is None:
        day = today if (today in trading and started) else latest_before(today, False)
        return {"date": day, "fallback": False, "through": through(day)}
    if requested > today:
        return {"reason": "future", "date": requested}
    day = requested if requested in trading else latest_before(requested, False)
    if day == today and not started:
        return {"reason": "before", "date": day}
    return {"date": day, "fallback": day != requested, "through": through(day)}


def phase(day, now_iso):
    today, minute = clock(now_iso)
    if day != today:
        return "before" if day > today else "settled"
    if minute < FIRST:
        return "before"
    if minute < LAST:
        return "live"
    return "intraday" if minute < SETTLED else "settled"


def main():
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    trading = set(scenario["tradingDays"])
    cases = []
    for item in scenario["scenarios"]:
        rows = rows_of(item)
        picked = vane(rows)
        cases.append({
            "id": item["id"],
            "rows": rows,
            "vane": [r["symbol"] for r in picked],
            "vaneTop": {str(n): [r["symbol"] for r in vane(rows, n)] for n in scenario["vaneTop"]},
            "recap": {"vane": recap(picked), "all": recap(rows)},
        })
    streaks = [None, -1, 0, 1, 2, 3, 4, 7]
    vectors = {
        "generator": "packages/market/scripts/cn_auction_reference.py",
        "scenario": scenario,
        "cases": cases,
        "tiers": [{"prevStreak": s, "tier": tier(s)} for s in streaks],
        "days": [{**d, "expect": auction_day(d["requested"], d["now"], trading)} for d in scenario["days"]],
        "phases": [{**p, "expect": phase(p["date"], p["now"])} for p in scenario["phases"]],
    }
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
