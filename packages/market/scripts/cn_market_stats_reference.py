# SPDX-License-Identifier: AGPL-3.0-only
"""大盘指标与趋势强度的参考实现 (#2654): 照 TSP 的那几行另写一份, 跑出金样例, TS 实现 (src/cn-market-stats.ts) 对上.

口径出处 (shy3130/tick-stock-panel@28c6fcb, MIT, 2026-12-20 读), 只照公式另写, 不拷代码:
- backend/app/services/market_overview_builder.py:449-560 的 build_overview: 停牌过滤 (volume > 0 或 change_pct != 0 才留),
  涨平跌, 平均与中位涨跌 (sorted[n // 2]), 强弱势 (>= 0.03 / <= -0.03), 平均换手与高换手 (>= 5), 量比均值与放量 (>= 1.5, 占比分母是 total),
  站上均线 (close >= ma), 60 日新高新低 (close >= high_60d / <= low_60d); :618-620 站上均线占比的分母是 total.
- backend/app/indicators/pipeline.py:404-409 ma = close.rolling_mean(n); :446-452 _vol_ma5_prev = volume.shift(1).rolling_mean(5),
  high_60d = close.rolling_max(60), low_60d = close.rolling_min(60); :512 vol_ratio_5d = volume / _vol_ma5_prev.
  polars 的 rolling 默认窗口不满 (含空值) 结果是空, 这里同.
- frontend/src/components/dashboard/registry.tsx:168 高低比 = new_high / (new_high + new_low), 两者都是 0 写 50.
- 涨 >5% / 跌 >5% 不是 TSP 的, 是复盘吧的 (严格大于, 待核对), 一并算出来.

TSP 的涨跌幅是小数, 我们是百分数: 进来时 change_pct = changePercent / 100, 出去时乘回 100.
每个样例写 tsp (TSP 口径原样的输出) 与 expect (我们的输出); 两者不同的地方在 why 里写为什么.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_market_stats_reference.py
写 packages/market/src/cn-market-stats.vectors.json. 只用标准库.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
VECTORS = HERE.parent / "src" / "cn-market-stats.vectors.json"


def finite(v):
    return v is not None and isinstance(v, (int, float)) and math.isfinite(v)


def tsp_stats(rows):
    """rows: TSP 的行, change_pct 是小数. 照 build_overview:449-560 那几行."""
    rows = [r for r in rows if (r.get("volume") or 0) > 0 or (r.get("change_pct") or 0) != 0]
    total = len(rows)
    up = sum(1 for r in rows if (r.get("change_pct") or 0) > 0)
    down = sum(1 for r in rows if (r.get("change_pct") or 0) < 0)
    flat = max(0, total - up - down)
    pct = [r["change_pct"] for r in rows if finite(r.get("change_pct"))]
    avg_pct = sum(pct) / len(pct) if pct else 0
    median_pct = sorted(pct)[len(pct) // 2] if pct else 0
    strong_up = sum(1 for v in pct if v >= 0.03)
    strong_down = sum(1 for v in pct if v <= -0.03)
    turnovers = [r["turnover_rate"] for r in rows if finite(r.get("turnover_rate"))]
    avg_turnover = sum(turnovers) / len(turnovers) if turnovers else 0
    high_turnover = sum(1 for v in turnovers if v >= 5)
    ratios = [r["vol_ratio_5d"] for r in rows if finite(r.get("vol_ratio_5d"))]
    avg_vol_ratio = sum(ratios) / len(ratios) if ratios else 1
    high_vol = sum(1 for v in ratios if v >= 1.5)
    high_vol_pct = high_vol / total * 100 if total else 0
    # 中位量比 TSP 没有, 照中位涨跌的取法 (sorted[n // 2]) 一并给.
    median_ratio = sorted(ratios)[len(ratios) // 2] if ratios else None
    # 复盘吧的两格 (不是 TSP 的).
    up5 = sum(1 for v in pct if v > 0.05)
    down5 = sum(1 for v in pct if v < -0.05)
    return {
        "total": total,
        "rising": up,
        "unchanged": flat,
        "falling": down,
        "strongUp": strong_up,
        "strongDown": strong_down,
        "up5": up5,
        "down5": down5,
        "avgChange": avg_pct * 100,
        "medianChange": median_pct * 100,
        "avgTurnover": avg_turnover,
        "highTurnover": high_turnover,
        "avgVolumeRatio": avg_vol_ratio,
        "medianVolumeRatio": median_ratio,
        "highVolumeShare": high_vol_pct,
    }, {"turnovers": len(turnovers), "ratios": len(ratios), "pct": len(pct)}


def ours_stats(tsp, n):
    """我们跟 TSP 不同的地方: 没有数写 null, 不写 0 / 1 / 50."""
    if tsp["total"] == 0:
        return None, "全市场都没成交: TSP 给一行 0, 我们没有读数 (null)"
    out = dict(tsp)
    why = []
    if n["pct"] == 0:
        out["avgChange"] = out["medianChange"] = None
        why.append("没有一只有涨跌幅: TSP 写 0, 我们写 null")
    if n["turnovers"] == 0:
        out["avgTurnover"] = out["highTurnover"] = None
        why.append("没有一只有换手率: TSP 平均换手写 0, 高换手写 0, 我们写 null")
    if n["ratios"] == 0:
        out["avgVolumeRatio"] = out["medianVolumeRatio"] = out["highVolumeShare"] = None
        why.append("没有一只有量比: TSP 平均量比写 1, 放量占比写 0, 我们写 null")
    return out, "; ".join(why) or None


def snapshot_case(name, rows):
    tsp_rows = [
        {
            "change_pct": None if r.get("changePercent") is None else r["changePercent"] / 100,
            "volume": r.get("volume"),
            "turnover_rate": r.get("turnoverRate"),
            "vol_ratio_5d": r.get("volumeRatio"),
        }
        for r in rows
    ]
    tsp, n = tsp_stats(tsp_rows)
    expect, why = ours_stats(tsp, n)
    case = {"name": name, "rows": rows, "tsp": tsp, "expect": expect}
    if why:
        case["why"] = why
    return case


def rolling_last(values, n, fn):
    """polars rolling 在最后一行的值: 窗口不满或窗口里有空值是 None."""
    if len(values) < n:
        return None
    window = values[-n:]
    if any(v is None for v in window):
        return None
    return fn(window)


def tsp_day_rows(stocks):
    """每只票的日线 (从早到晚) → TSP 那天的一行 (pipeline.py 的 ma / high_60d / vol_ratio_5d)."""
    rows = []
    for s in stocks:
        closes, volumes = s["closes"], s["volumes"]
        close = closes[-1]
        if close is None:
            continue  # 那天没有这只票的行 (停牌), TSP 的表里也没有
        prev = closes[-2] if len(closes) > 1 else None
        prev_vol = rolling_last(volumes[:-1], 5, lambda w: sum(w) / 5)
        rows.append(
            {
                "name": s["name"],
                "close": close,
                "volume": volumes[-1],
                "change_pct": None if prev is None else close / prev - 1,
                "turnover_rate": None,
                "vol_ratio_5d": None if prev_vol is None or volumes[-1] is None else volumes[-1] / prev_vol,
                # 均线用精确求和 (math.fsum): 收盘正好等于均线时判站上, 不让逐个相加的浮点误差决定 (#2956 评审).
                "ma5": rolling_last(closes, 5, lambda w: math.fsum(w) / 5),
                "ma20": rolling_last(closes, 20, lambda w: math.fsum(w) / 20),
                "ma60": rolling_last(closes, 60, lambda w: math.fsum(w) / 60),
                "high_60d": rolling_last(closes, 60, max),
                "low_60d": rolling_last(closes, 60, min),
            }
        )
    return rows


def tsp_trend(rows):
    rows = [r for r in rows if (r.get("volume") or 0) > 0 or (r.get("change_pct") or 0) != 0]
    total = len(rows)

    def above(key):
        return sum(1 for r in rows if r[key] is not None and r["close"] >= r[key])

    new_high = sum(1 for r in rows if r["high_60d"] is not None and r["close"] >= r["high_60d"])
    new_low = sum(1 for r in rows if r["low_60d"] is not None and r["close"] <= r["low_60d"])
    return {
        "aboveMa5": above("ma5") / total * 100 if total else 0,
        "aboveMa20": above("ma20") / total * 100 if total else 0,
        "aboveMa60": above("ma60") / total * 100 if total else 0,
        "newHigh60": new_high,
        "newLow60": new_low,
        "highLowRatio": new_high / (new_high + new_low) * 100 if new_high + new_low > 0 else 50,
    }, {
        "ma5": sum(1 for r in rows if r["ma5"] is not None),
        "ma20": sum(1 for r in rows if r["ma20"] is not None),
        "ma60": sum(1 for r in rows if r["ma60"] is not None),
        "extremes": sum(1 for r in rows if r["high_60d"] is not None),
    }


def trend_case(name, stocks):
    rows = tsp_day_rows(stocks)
    tsp, judged = tsp_trend(rows)
    expect = dict(tsp)
    why = []
    for key, column in (("ma5", "aboveMa5"), ("ma20", "aboveMa20"), ("ma60", "aboveMa60")):
        if judged[key] == 0:
            expect[column] = None
            why.append(f"一只都判不了 {key}: TSP 写 0, 我们写 null")
    if judged["extremes"] == 0:
        expect["newHigh60"] = expect["newLow60"] = expect["highLowRatio"] = None
        why.append("一只都判不了 60 日新高新低: TSP 写 0 与 50, 我们写 null")
    elif tsp["newHigh60"] + tsp["newLow60"] == 0:
        expect["highLowRatio"] = None
        why.append("没有新高也没有新低: TSP 高低比写 50, 我们写 null")
    stats_tsp, n = tsp_stats(rows)
    # 我们的涨跌幅先四舍五入到两位小数 (百分数, 同腾讯快照) 再比阈值; TSP 直接拿浮点的小数比, 10 → 10.5 会得 0.05000000000000004 > 0.05.
    rounded = [
        {**r, "change_pct": None if r["change_pct"] is None else round(r["change_pct"] * 100 + 0.0, 2) / 100}
        for r in rows
    ]
    stats_ours, n = tsp_stats(rounded)
    stats_expect, stats_why = ours_stats(stats_ours, n)
    if stats_why:
        why.append(stats_why)
    diff = [k for k in ("rising", "falling", "strongUp", "strongDown", "up5", "down5") if stats_ours[k] != stats_tsp[k]]
    if diff:
        why.append("涨跌幅取两位小数后再比阈值 (同快照口径), TSP 拿浮点原值比, 边界上的票不同: " + ", ".join(diff))
    case = {
        "name": name,
        "stocks": stocks,
        "tsp": tsp,
        "expect": expect,
        "statsTsp": stats_tsp,
        "statsExpect": stats_expect,
        # 当天有量的票的日线量比 (按名字): 当天没量的不给 (TSP 的行里是 0, 反正被停牌过滤掉).
        "volumeRatios": {r["name"]: r["vol_ratio_5d"] for r in rows if (r.get("volume") or 0) > 0},
    }
    if why:
        case["why"] = "; ".join(why)
    return case


DAYS = 70


def series(f, start=0):
    """第 start 天起有数 (之前是 None, 新股), 价保留两位."""
    return [None if i < start else round(f(i), 2) for i in range(DAYS)]


def volumes(base, start=0, today=None):
    out = [None if i < start else float(base + (i * 37 % 11) * base // 20) for i in range(DAYS)]
    if today is not None:
        out[-1] = today
    return out


def stocks_main():
    up = {"name": "一路涨 (60 日新高, 站上三条均线)", "closes": series(lambda i: 10 + i * 0.05), "volumes": volumes(100000, today=300000.0)}
    down = {"name": "一路跌 (60 日新低)", "closes": series(lambda i: 30 - i * 0.1), "volumes": volumes(80000)}
    young = {"name": "上市 30 天的新股 (MA60 与新高新低判不了, 算进分母)", "closes": series(lambda i: 20 + math.sin(i / 3), start=40), "volumes": volumes(50000, start=40)}
    gap_closes = series(lambda i: 15 + math.sin(i / 4) * 2)
    gap_closes[-8] = None
    gap_volumes = volumes(60000)
    gap_volumes[-8] = None
    gap = {"name": "8 天前停牌一天 (MA5 判, MA20 / MA60 / 新高新低不判; 量比照算)", "closes": gap_closes, "volumes": gap_volumes}
    halted_closes = series(lambda i: 12 + i * 0.02)
    halted_closes[-1] = None
    halted_volumes = volumes(40000)
    halted_volumes[-1] = None
    halted = {"name": "当天停牌 (哪一项都不算)", "closes": halted_closes, "volumes": halted_volumes}
    flat_closes = series(lambda i: 8 + math.sin(i / 2) * 0.3)
    flat_closes[-1] = flat_closes[-2]
    flat_volumes = volumes(30000)
    flat_volumes[-1] = 0.0
    zero = {"name": "当天零成交、收盘不变 (TSP 当停牌滤掉)", "closes": flat_closes, "volumes": flat_volumes}
    wave = {"name": "来回震荡", "closes": series(lambda i: 25 + math.sin(i / 5) * 3), "volumes": volumes(90000, today=50000.0)}
    tie_closes = series(lambda i: 9 + math.sin(i / 6))
    tie_closes[-1] = max(c for c in tie_closes[-60:-1])
    tie = {"name": "收盘正好等于前 59 天最高 (取等算新高)", "closes": tie_closes, "volumes": volumes(70000, today=105000.0)}
    return [up, down, young, gap, halted, zero, wave, tie]


def stocks_quiet():
    a = {"name": "震荡甲", "closes": series(lambda i: 10 + math.sin(i / 3) * 0.5), "volumes": volumes(50000)}
    b = {"name": "震荡乙", "closes": series(lambda i: 20 + math.cos(i / 4) * 0.8), "volumes": volumes(70000)}
    return [a, b]


def stocks_short():
    a = {"name": "上市 10 天甲", "closes": series(lambda i: 10 + i * 0.01, start=60), "volumes": volumes(50000, start=60)}
    b = {"name": "上市 3 天乙 (连量比都没有)", "closes": series(lambda i: 20 - i * 0.01, start=67), "volumes": volumes(70000, start=67)}
    return [a, b]


def stocks_edges():
    """收盘价与昨收正好落在阈值上、收盘正好等于均线 (非整数价) 的几只 (#2956 评审)."""
    flat = lambda price: series(lambda i: price)
    up5 = flat(10.0)
    up5[-1] = 10.5
    down5 = flat(10.0)
    down5[-1] = 9.5
    up3 = flat(10.0)
    up3[-1] = 10.3
    return [
        {"name": "昨收 10、收 10.5 (正好 +5%, 不算涨 >5%)", "closes": up5, "volumes": volumes(50000)},
        {"name": "昨收 10、收 9.5 (正好 −5%, 不算跌 >5%)", "closes": down5, "volumes": volumes(50000)},
        {"name": "昨收 10、收 10.3 (正好 +3%, 算强势)", "closes": up3, "volumes": volumes(50000)},
        {"name": "70 天都是 10.1 (收盘等于三条均线, 既是新高也是新低)", "closes": flat(10.1), "volumes": volumes(40000)},
        {"name": "70 天都是 20.3", "closes": flat(20.3), "volumes": volumes(40000)},
    ]


def main():
    snapshot = [
        snapshot_case(
            "常规十只: 强弱势取等 (±3%), 涨 >5% 不取等, 中位取 sorted[n // 2]",
            [
                {"changePercent": 3, "volume": 1000, "turnoverRate": 5, "volumeRatio": 1.5},
                {"changePercent": 2.99, "volume": 1000, "turnoverRate": 4.99, "volumeRatio": 1.49},
                {"changePercent": 5, "volume": 1000, "turnoverRate": 12.3, "volumeRatio": 2.2},
                {"changePercent": 5.01, "volume": 1000, "turnoverRate": 8, "volumeRatio": 3.1},
                {"changePercent": -3, "volume": 1000, "turnoverRate": 1.2, "volumeRatio": 0.8},
                {"changePercent": -2.99, "volume": 1000, "turnoverRate": 0.6, "volumeRatio": 0.5},
                {"changePercent": -5.01, "volume": 1000, "turnoverRate": 2.5, "volumeRatio": 1.1},
                {"changePercent": -10, "volume": 1000, "turnoverRate": 6.1, "volumeRatio": 1.7},
                {"changePercent": 0, "volume": 1000, "turnoverRate": 0.3, "volumeRatio": 0.9},
                {"changePercent": 9.98, "volume": 1000, "turnoverRate": 21, "volumeRatio": 4.4},
            ],
        ),
        snapshot_case(
            "停牌与零成交: 没量且涨跌 0 的滤掉; 没量但有涨跌幅的照算 (TSP 同); 有量没涨跌幅的算平盘",
            [
                {"changePercent": 0, "volume": 0, "turnoverRate": 0, "volumeRatio": None},
                {"changePercent": None, "volume": 0, "turnoverRate": None, "volumeRatio": None},
                {"changePercent": 1.2, "volume": 0, "turnoverRate": 3, "volumeRatio": 1.1},
                {"changePercent": None, "volume": 500, "turnoverRate": 2, "volumeRatio": 1.6},
                {"changePercent": -0.5, "volume": 100, "turnoverRate": None, "volumeRatio": 2},
                {"changePercent": 4, "volume": 300, "turnoverRate": 7, "volumeRatio": None},
            ],
        ),
        snapshot_case(
            "缺换手与量比: 一只都没有换手率、量比 (往日由日线算的那种)",
            [
                {"changePercent": 1.5, "volume": 100, "turnoverRate": None, "volumeRatio": None},
                {"changePercent": -0.7, "volume": 100, "turnoverRate": None, "volumeRatio": None},
                {"changePercent": 3.3, "volume": 100, "turnoverRate": None, "volumeRatio": None},
                {"changePercent": -4.1, "volume": 100, "turnoverRate": None, "volumeRatio": None},
            ],
        ),
        snapshot_case(
            "偶数只: 中位取靠上那只, 不取两数平均",
            [
                {"changePercent": -2, "volume": 1, "turnoverRate": 1, "volumeRatio": 1},
                {"changePercent": 1, "volume": 1, "turnoverRate": 2, "volumeRatio": 2},
                {"changePercent": 3, "volume": 1, "turnoverRate": 3, "volumeRatio": 3},
                {"changePercent": 10, "volume": 1, "turnoverRate": 4, "volumeRatio": 4},
            ],
        ),
        snapshot_case(
            "全市场停牌 (休市日的快照)",
            [
                {"changePercent": 0, "volume": 0, "turnoverRate": 0, "volumeRatio": None},
                {"changePercent": None, "volume": None, "turnoverRate": None, "volumeRatio": None},
            ],
        ),
    ]
    trend = [
        trend_case("八只 70 天: 新高、新低、新股、窗口里停牌、当天停牌、零成交、震荡、取等的新高", stocks_main()),
        trend_case("没有新高也没有新低", stocks_quiet()),
        trend_case("日线都不满 20 天: MA20、MA60、新高新低一只都判不了", stocks_short()),
        trend_case("边界价: 正好 ±5%、正好 +3%、收盘等于均线的非整数价", stocks_edges()),
    ]
    out = {
        "source": "tick-stock-panel 28c6fcb backend/app/services/market_overview_builder.py:449-560、backend/app/indicators/pipeline.py:404-452、512、frontend/src/components/dashboard/registry.tsx:168（MIT），2026-12-20 照公式用标准库另写（packages/market/scripts/cn_market_stats_reference.py）跑出；涨跌幅进 TSP 前除以 100，出来乘 100。tsp 是 TSP 口径原样的输出，expect 是我们的，两者不同的样例 why 写为什么。趋势样例的 closes / volumes 从早到晚，null 是那天没有这只票（没存档或停牌）。",
        "snapshot": snapshot,
        "trend": trend,
    }
    VECTORS.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {VECTORS}")


if __name__ == "__main__":
    main()
