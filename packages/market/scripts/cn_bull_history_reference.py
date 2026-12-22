# SPDX-License-Identifier: AGPL-3.0-only
"""cn-bull-history 的参考实现 (#2990): 照票里写定的口径另写一份, 跑出金样例, TS 实现 (src/cn-bull-history.ts) 逐位对上.

跟 TS 的写法故意不同: 最大涨幅这里逐对穷举 (对每个见顶日 j, 往回看 N 个交易日里的每个启动日 i), TS 用单调队列;
涨跌停价与连板照市场包 rules.ts 的 limitPrices, cn-limit-streak.ts 的 limitStreaks 重写一遍.
口径出处: #2990 正文; 停牌日不计入 N 照 tick-stock-panel backend/app/indicators/pipeline.py 的 filter_halt_days,
新股窗口按票内交易日序号门控照 backend/app/price_limits.py 88-128 行 (提交 2fcd397, MIT, 2026-12-22 读).

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_bull_history_reference.py
读 packages/market/scripts/cn-bull-history-scenario.json, 写 packages/market/src/cn-bull-history.vectors.json;
写完用 `pnpm exec vp check --fix packages/market/src/cn-bull-history.vectors.json` 排版 (只改空白, 数不变).
只用标准库; 浮点运算的先后次序跟 TS 一致 (同是 IEEE 754 双精度), 所以能逐位比.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-bull-history-scenario.json"
VECTORS = HERE.parent / "src" / "cn-bull-history.vectors.json"

AFTER_DAYS = 5
OVERLAP = 0.5
PEERS = 10


def js_round(x: float) -> int:
    """JS 的 Math.round (正数): 向上取半."""
    return math.floor(x + 0.5)


def decimals(step: float) -> int:
    text = repr(step)
    return 0 if "." not in text else len(text) - text.index(".") - 1


def limit_prices(percent, prev_close, tick):
    """rules.ts limitPrices: 前收 × (1 ± 涨跌幅), 在整数价位上四舍五入, 至少离前收一个价位."""
    if percent is None or not prev_close > 0 or not tick > 0:
        return None
    ticks = js_round(prev_close / tick)
    scaled = js_round(percent * 10)
    up = max(ticks + 1, (ticks * (1000 + scaled) + 500) // 1000)
    down = max(0, min(ticks - 1, (ticks * (1000 - scaled) + 500) // 1000))
    places = decimals(tick)
    return float(f"{up * tick:.{places}f}"), float(f"{down * tick:.{places}f}")


def limit_up_streaks(closes, percents, tick, prevs):
    """cn-limit-streak.ts limitStreaks 的涨停那一半."""
    out = []
    streak = 0
    tolerance = tick / 2
    for i, close in enumerate(closes):
        given = prevs[i]
        prev = given if given is not None and given > 0 else (closes[i - 1] if i > 0 else None)
        limits = None
        if close is not None and close > 0 and prev is not None and prev > 0:
            limits = limit_prices(percents[i], prev, tick)
        is_up = limits is not None and close >= limits[0] - tolerance
        streak = streak + 1 if is_up else 0
        out.append(streak)
    return out


def levels(days):
    level, segment = [], []
    current = -1
    for k, day in enumerate(days):
        prev = day["prev"]
        if k > 0 and not day["gap"] and prev is not None and prev > 0:
            level.append(level[k - 1] * (day["close"] / prev))
            segment.append(current)
        else:
            current += 1
            level.append(1.0)
            segment.append(current)
    return level, segment


def bull_run(stock, window):
    days = stock["days"]
    guard = stock["guardUntil"]
    level, segment = levels(days)
    best = None
    for j in range(len(days)):
        low = None
        # 从近往远看: 同价不换, 所以同价取晚的那天.
        for i in range(j - 1, max(-1, j - window - 1), -1):
            if i < guard or segment[i] != segment[j]:
                continue
            if low is None or level[i] < level[low]:
                low = i
        if low is None:
            continue
        gain = level[j] / level[low] - 1
        if gain > 0 and (best is None or gain > best[2]):
            best = (low, j, gain)
    if best is None:
        return None
    start, top, gain = best
    closes = [d["close"] for d in days]
    prevs = [d["prev"] if d["prev"] is not None and d["prev"] > 0 else None for d in days]
    percents = [None if prevs[k] is None else d["percent"] for k, d in enumerate(days)]
    up = limit_up_streaks(closes, percents, stock["tickSize"], prevs)
    dates = [days[k]["date"] for k in range(start + 1, top + 1) if up[k] > 0]
    max_streak = max([min(up[k], k - start) for k in range(start + 1, top + 1) if up[k] > 0], default=0)
    after = 0
    worst = math.inf
    k = top + 1
    while k < len(days) and after < AFTER_DAYS:
        if segment[k] != segment[top]:
            break
        after += 1
        worst = min(worst, level[k] / level[top] - 1)
        k += 1
    drawdown = None if after < AFTER_DAYS else min(0.0, worst)
    return {
        "start": start,
        "top": top,
        "startDate": days[start]["date"],
        "topDate": days[top]["date"],
        "days": top - start,
        "gain": gain,
        "limitUps": len(dates),
        "limitUpDates": dates,
        "maxStreak": max_streak,
        "drawdown": drawdown,
        "afterDays": after,
    }


def themes_of(reason):
    seen = []
    for part in (reason or "").split("+"):
        part = part.strip()
        if part and part not in seen:
            seen.append(part)
    return seen


def bull_theme(dates, archived, reasons):
    counts = {}
    archived_days = 0
    for date in dates:
        if date not in archived:
            continue
        archived_days += 1
        for theme in themes_of(reasons.get(date)):
            counts[theme] = counts.get(theme, 0) + 1
    if archived_days == 0:
        return {"theme": None, "note": "noArchive", "archivedDays": 0}
    pick = None
    for theme, count in counts.items():  # dict 保持插入次序: 先出现的在前
        if pick is None or count > pick[1]:
            pick = (theme, count)
    if pick is None:
        return {"theme": None, "note": "noReason", "archivedDays": archived_days}
    return {"theme": pick[0], "count": pick[1], "archivedDays": archived_days}


def peers(spans, selected):
    base = selected["topIndex"] - selected["startIndex"] + 1
    out = []
    for span in spans:
        if span["symbol"] == selected["symbol"]:
            continue
        lo = max(selected["startIndex"], span["startIndex"])
        hi = min(selected["topIndex"], span["topIndex"])
        ratio = 0 if hi < lo else (hi - lo + 1) / base
        if ratio >= OVERLAP:
            out.append(span)
    out.sort(key=lambda s: (-s["gain"], s["symbol"]))
    return [s["symbol"] for s in out[:PEERS]]


def main() -> None:
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    index = {date: at for at, date in enumerate(scenario["calendar"])}
    archived = set(scenario["reasonArchive"])
    cases = []
    for window in scenario["windows"]:
        runs = []
        for stock in scenario["stocks"]:
            run = bull_run(stock, window)
            theme = None
            if run is not None:
                dates = [d["date"] for d in stock["days"][run["start"] : run["top"] + 1]]
                theme = bull_theme(dates, archived, scenario["reasons"].get(stock["symbol"], {}))
            runs.append({"symbol": stock["symbol"], "run": run, "theme": theme})
        spans = [
            {
                "symbol": item["symbol"],
                "gain": item["run"]["gain"],
                "startIndex": index[item["run"]["startDate"]],
                "topIndex": index[item["run"]["topDate"]],
            }
            for item in runs
            if item["run"] is not None
        ]
        peer_lists = {span["symbol"]: peers(spans, span) for span in spans}
        cases.append({"window": window, "runs": runs, "peers": peer_lists})
    VECTORS.write_text(
        json.dumps(
            {
                "source": "packages/market/scripts/cn_bull_history_reference.py over cn-bull-history-scenario.json (#2990)",
                "cases": cases,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
