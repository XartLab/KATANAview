# SPDX-License-Identifier: AGPL-3.0-only
"""几天几板与按题材分组的参考实现 (#3004): 照口径另写一份, 跑出金样例, TS 实现 (src/cn-limit-window.ts, src/cn-theme-groups.ts) 逐项对上.

涨停判定与停牌照 TSP (shy3130/tick-stock-panel@2fcd397, MIT, 2026-12-23 读):
- backend/app/price_limits.py: 涨跌幅按板块 (主板 10%, 创业板科创板 20%, 北交所 30%), 创业板 2020-08-24 前是 10%,
  主板风险警示股 2026-07-06 前是 5%; polars_limit_price: 前收先取整到分, 再乘整数百分比四舍五入.
- backend/app/indicators/pipeline.py:914-958: 涨停 = 收盘 >= 涨停价 - 半个价位; 前收或收盘缺失、当天不设涨跌幅不算涨停.
- packages/tivelo-data/src/tivelo_data/legacy/frame.py 的 filter_halt_days: 停牌日 (开盘与最高为零, 或量额全零) 先滤掉再算,
  所以停牌日不断板也不计入天数; 复牌第一天的前收是停牌前最后一个收盘.
一轮怎么断 (两次涨停之间最多隔 1 个没涨停的交易日)、天数不设上限是 #3004 定的, TSP 没有几天几板, 理由写在 TS 文件头.
题材分组 (第一个题材是主组, 其余题材的组里标跨题材, 组头家数、最高板、成交额合计按组里看得到的行算; 组按家数、主组票数、最高板、成交额、题材名排) 也照 TS 文件头的口径另写一份.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_limit_window_reference.py
读 packages/market/scripts/cn-limit-window-scenario.json, 写 packages/market/src/cn-limit-window.vectors.json.
只用标准库.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-limit-window-scenario.json"
VECTORS = HERE.parent / "src" / "cn-limit-window.vectors.json"

ROUND_GAP = 1
MAIN_BOARD_ST_LIMIT_CHANGE_DATE = "2026-07-06"
GEM_20PCT_LIMIT_START_DATE = "2020-08-24"


def limit_pct(symbol: str, date: str, st: bool) -> float:
    """TSP price_limit_pct 的口径 (百分数)."""
    code = symbol.split(".")[0]
    if symbol.endswith(".BJ"):
        base = 30.0
    elif code.startswith(("300", "301", "302", "688", "689")):
        base = 20.0
    else:
        base = 10.0
    if code.startswith(("300", "301", "302")) and date < GEM_20PCT_LIMIT_START_DATE:
        base = 10.0
    if base == 10.0 and st and date < MAIN_BOARD_ST_LIMIT_CHANGE_DATE:
        return 5.0
    return base


def limit_up_price(prev: float, pct: float, scale: int = 100) -> float:
    """TSP polars_limit_price(up=True)."""
    numerator = round((1 + pct / 100) * 100)
    ticks = math.floor(prev * scale + 0.5)
    return ((ticks * numerator + 50) // 100) / scale


def limit_up_days(days, tick):
    out = []
    last_close = None
    for day in days:
        if day.get("halted"):
            out.append(None)
            continue
        given = day.get("prevClose")
        prev = given if given is not None and given > 0 else last_close
        close = day["close"]
        last_close = close if close is not None and close > 0 else None
        if close is None or close <= 0 or prev is None or prev <= 0 or day["percent"] is None:
            out.append(False)
            continue
        out.append(close >= limit_up_price(prev, day["percent"]) - tick / 2)
    return out


def windows(days, tick, gap=ROUND_GAP):
    out = []
    current = None
    missed = 0
    for up in limit_up_days(days, tick):
        if up is None:
            out.append(None)
            continue
        if up:
            current = {"days": current["days"] + 1, "boards": current["boards"] + 1} if current else {"days": 1, "boards": 1}
            missed = 0
            out.append(current)
            continue
        if current is None:
            out.append(None)
            continue
        missed += 1
        if missed > gap:
            current = None
            out.append(None)
            continue
        current = {"days": current["days"] + 1, "boards": current["boards"]}
        out.append(current)
    return out


def themes_of(reason):
    if not isinstance(reason, str):
        return []
    seen = []
    for part in reason.split("+"):
        theme = part.strip()
        if theme and theme not in seen:
            seen.append(theme)
    return seen


def total(rows, field):
    values = [row[field] for row in rows if isinstance(row.get(field), (int, float))]
    return sum(values) if values else None


def groups(rows, focus):
    order = []
    found = {}
    for row in rows:
        themes = themes_of(row["reason"])
        keys = [(themes[0], "rows")] + [(theme, "cross") for theme in themes[1:]] if themes else [(None, "rows")]
        for theme, part in keys:
            if theme not in found:
                found[theme] = {"rows": [], "cross": []}
                order.append(theme)
            found[theme][part].append(row)
    out = []
    for theme in order:
        if focus and (theme is None or theme not in focus):
            continue
        group = found[theme]
        everyone = group["rows"] + group["cross"]
        boards = [row["boards"] for row in everyone if isinstance(row["boards"], (int, float))]
        out.append(
            {
                "theme": theme,
                "rows": [row["symbol"] for row in group["rows"]],
                "cross": [row["symbol"] for row in group["cross"]],
                "count": len(everyone),
                "maxBoards": max(boards) if boards else None,
                "amount": total(everyone, "amount"),
            }
        )
    named = [g for g in out if g["theme"] is not None]
    named.sort(key=lambda g: (-g["count"], -len(g["rows"]), -(g["maxBoards"] or 0), -(g["amount"] or 0), g["theme"].encode("utf-16-be")))
    return named + [g for g in out if g["theme"] is None]


def main():
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    tick = scenario["tickSize"]
    stocks = []
    for stock in scenario["stocks"]:
        days = [
            {
                "date": day["date"],
                "close": day["close"],
                **({"prevClose": day["prevClose"]} if "prevClose" in day else {}),
                **({"halted": True} if day.get("halted") else {}),
                "percent": limit_pct(stock["symbol"], day["date"], stock["st"]),
            }
            for day in stock["days"]
        ]
        stocks.append(
            {
                "name": stock["name"],
                "symbol": stock["symbol"],
                "days": days,
                "limitUp": limit_up_days(days, tick),
                "windows": windows(days, tick),
            }
        )
    rows = scenario["groups"]["rows"]
    vectors = {
        "generator": "packages/market/scripts/cn_limit_window_reference.py",
        "source": "tick-stock-panel 2fcd397 backend/app/price_limits.py + backend/app/indicators/pipeline.py:914-958 + tivelo_data legacy filter_halt_days; run rule from #3004",
        "tickSize": tick,
        "roundGap": ROUND_GAP,
        "stocks": stocks,
        "groups": {
            "rows": rows,
            "cases": [{"focus": focus, "groups": groups(rows, focus)} for focus in scenario["groups"]["focus"]],
        },
    }
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {VECTORS.relative_to(HERE.parent.parent.parent)}")


if __name__ == "__main__":
    main()
