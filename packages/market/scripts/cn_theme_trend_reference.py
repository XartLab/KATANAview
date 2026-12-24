# SPDX-License-Identifier: AGPL-3.0-only
"""题材升温退潮的参考实现 (#3145): 照 src/cn-theme-trend.ts 文件头的口径另写一份, 跑出金样例, TS 实现逐项对上.

思路参照 TSP (shy3130/tick-stock-panel@56a0b78, MIT, 2026-12-25 读) backend/app/services/concept_rotation_analyzer.py
的 _compute_rotation_signals: 排名矩阵比最早与最新, 分主线、新晋、退潮. 我们的格子是涨停只数, 缺的天是 null (不当 0), 口径:
- 当日 = 最右一天; 基准 = 前 4 日取到的天的平均; lift = 当日 - 基准.
- 当日缺, 或前 4 日取到不到 2 天: unknown.
- 新晋: 当日 >= 2 且前 4 日取到的都是 0.
- 升温: 当日 >= 2, lift >= 2, 当日 >= 基准 * 1.5.
- 退潮: 基准 >= 2, -lift >= 2, 当日 * 1.5 <= 基准.
- 其余持平.
排序与汇总 (升温最快 / 退潮 / 新晋各 3 个) 也照 TS 文件的写法另写.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_theme_trend_reference.py
读 packages/market/scripts/cn-theme-trend-scenario.json, 写 packages/market/src/cn-theme-trend.vectors.json. 只用标准库.
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-theme-trend-scenario.json"
VECTORS = HERE.parent / "src" / "cn-theme-trend.vectors.json"

MIN_TODAY = 2
MIN_DELTA = 2
RATIO = 1.5
MIN_PRIOR_DAYS = 2
DAYS = 5


def trend(theme: str, cells: list) -> dict:
    today = cells[-1]
    before = [c for c in cells[:-1] if c is not None]
    prior = sum(before) / len(before) if before else None
    lift = today - prior if today is not None and prior is not None else None
    total = sum(c for c in cells if c is not None)
    if today is None or prior is None or len(before) < MIN_PRIOR_DAYS:
        verdict = "unknown"
    elif today >= MIN_TODAY and all(c == 0 for c in before):
        verdict = "new"
    elif today >= MIN_TODAY and lift >= MIN_DELTA and today >= prior * RATIO:
        verdict = "rising"
    elif prior >= MIN_TODAY and -lift >= MIN_DELTA and today * RATIO <= prior:
        verdict = "fading"
    else:
        verdict = "flat"
    return {
        "theme": theme,
        "cells": cells,
        "today": today,
        "prior": prior,
        "priorDays": len(before),
        "lift": lift,
        "total": total,
        "verdict": verdict,
    }


def sort_key(by: str):
    # 大的在前, None 最后, 再按题材名 (码点).
    def num(v):
        return (1, 0) if v is None else (0, -v)

    def key(t):
        first, second = {"today": ("today", "total"), "total": ("total", "today"), "lift": ("lift", "today")}[by]
        return (num(t[first]), num(t[second]), t["theme"])

    return key


def main() -> None:
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    trends = [trend(row["theme"], [row.get(f"day{i + 1}") for i in range(DAYS)]) for row in scenario["matrix"]]
    sorts = {by: [t["theme"] for t in sorted(trends, key=sort_key(by))] for by in ("today", "total", "lift")}
    known = [t for t in trends if t["today"] is not None]
    by_today = sorted(known, key=sort_key("today"))
    by_lift = sorted(trends, key=sort_key("lift"))
    counts = {v: sum(1 for t in trends if t["verdict"] == v) for v in ("new", "rising", "flat", "fading", "unknown")}
    summary = {
        "themesToday": None if not known else sum(1 for t in known if t["today"] > 0),
        "hottest": by_today[0]["theme"] if by_today and by_today[0]["today"] > 0 else None,
        "counts": counts,
        "rising": [t["theme"] for t in by_lift if t["verdict"] == "rising"][:3],
        "fading": [t["theme"] for t in reversed(by_lift) if t["verdict"] == "fading"][:3],
        "fresh": [t["theme"] for t in by_today if t["verdict"] == "new"][:3],
    }
    out = {
        "thresholds": {"MIN_TODAY": MIN_TODAY, "MIN_DELTA": MIN_DELTA, "RATIO": RATIO, "MIN_PRIOR_DAYS": MIN_PRIOR_DAYS},
        "matrix": scenario["matrix"],
        "trends": trends,
        "sorts": sorts,
        "summary": summary,
    }
    VECTORS.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
