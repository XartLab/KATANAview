# SPDX-License-Identifier: AGPL-3.0-only
"""A 股盘中分钟特征与条件触发的金样例 (#3043, TSP G03 / G04): 直接调 TSP 的特征构造器跑出期望值, TS 实现逐位对上.

口径出处 (shy3130/tick-stock-panel@e86be45, MIT, 2026-12-24 读):
- backend/app/strategy/intraday_features.py 的 build_feature_frame: 分时均价, 相对昨收 / 开盘涨跌幅, 1 / 3 / 5 分钟放量比,
  距当日高低, 距开盘 30 分钟高低. 这里原样 import 它来算, 不另写.
- 条件与上升沿: TSP 的判定在 tivelo_backtest.research.signals.apply_intraday_edges (PyPI tivelo-backtest 0.1.0a8),
  那个包是 PolyForm Noncommercial 1.0.0 与 MIT 双许可, 分不清哪段是哪个许可, 所以不 import 它; 照 TSP 自己 (MIT) 写下的口径另写:
  docs/features.md:125 「条件 false→true 的那一根 bar 才为真, 首根不触发; 特征为 null 判 false」,
  intraday_signals.py:46 「上穿 = 前一根 bar 未满足且当前 bar 满足」(前一根 <= 阈值且这一根 > 阈值; 下穿反过来).
- app.market_time 在 TSP 里转到 tivelo_market_cn (同样双许可), 特征构造器只用它的 CN_TZ, 这里换成 ZoneInfo('Asia/Shanghai') 的桩.

我们与 TSP 不同、在样例里单独写 ours 的地方 (为什么见 src/cn-minute-features.ts 文件头):
- 开盘集合竞价那一根 (09:30 的点) 并进 09:31: 进 TSP 之前就并好, 所以 TSP 看到的第一根是 09:31, 上午第 30 根就是 10:00.
- 开盘 30 分钟按钟点 (<= 10:00 的柱), 不按「上午第 30 根」: 缺分钟的日子两者不同, ours 写我们的值.
- 距涨停 / 距跌停 (limitUpDist / limitDownDist) TSP 没有, 只有 ours 的算法 (收盘 / 板价 - 1).

用法 (在仓库根目录, 要 polars 与一份 TSP 源码):
    python3 packages/market/scripts/cn_minute_features_reference.py <tick-stock-panel 目录>
写 packages/market/src/cn-minute-features.vectors.json; 再 `pnpm exec vp check --fix` 那个 JSON (格式化只改换行).
"""
from __future__ import annotations

import json
import sys
import types
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
VECTORS = HERE.parent / "src" / "cn-minute-features.vectors.json"

# TSP 的列名 → 我们的字段名.
TSP_KEYS = {
    "price": "price",
    "vwap": "vwap",
    "pct_vs_prev_close": "pctVsPrevClose",
    "pct_from_open": "pctFromOpen",
    "vol_ratio_1m_today": "volRatio1",
    "vol_ratio_3m_today": "volRatio3",
    "vol_ratio_5m_today": "volRatio5",
    "day_high_dist": "dayHighDist",
    "day_low_dist": "dayLowDist",
    "open_30m_high_dist": "open30HighDist",
    "open_30m_low_dist": "open30LowDist",
}


def load_tsp(tsp_dir):
    stub = types.ModuleType("app.market_time")
    stub.CN_TZ = ZoneInfo("Asia/Shanghai")
    sys.path.insert(0, str(Path(tsp_dir) / "backend"))
    import app  # noqa: F401  只是包的 __init__ (版本号), 不碰行情

    sys.modules["app.market_time"] = stub
    from app.strategy.intraday_features import build_feature_frame

    return build_feature_frame


# ── 造分钟 K ─────────────────────────────────────────────


class Lcg:
    """固定种子的线性同余数列: 样例每次生成都一样 (不用 random, 版本之间不保证同一序列)."""

    def __init__(self, seed):
        self.state = seed

    def next(self, low, high):
        self.state = (self.state * 1103515245 + 12345) % 2147483648
        return low + self.state % (high - low + 1)


def session_clocks():
    """一天 241 个点: 09:30 开盘集合竞价, 09:31-11:30, 13:01-15:00 (照腾讯一分钟 K 的 241 根, 2026-12-24 实测 sh600000)."""
    clocks = ["09:30"]
    for minute in range(9 * 60 + 31, 11 * 60 + 31):
        clocks.append(f"{minute // 60:02d}:{minute % 60:02d}")
    for minute in range(13 * 60 + 1, 15 * 60 + 1):
        clocks.append(f"{minute // 60:02d}:{minute % 60:02d}")
    return clocks


def cents(value):
    return round(value * 100)


def walk(seed, prev_close, limit_up, limit_down, spikes=(), drift=()):
    """一天的分钟 K: 价按分 (0.01) 走, 夹在跌停与涨停之间; 量是 100 股的整数倍; 额 = 量 × 四价均值, 记到分.
    spikes: {钟点: 倍数} 那一分钟放量; drift: {钟点: 每分钟偏几分} 从那一分钟起改走势."""
    rng = Lcg(seed)
    up, down = cents(limit_up), cents(limit_down)
    price = cents(prev_close) + rng.next(-5, 5)
    bars = []
    bias = 0
    for clock in session_clocks():
        if clock in dict(drift):
            bias = dict(drift)[clock]
        open_ = price
        if clock == "09:30":
            close = open_
            high, low = open_, open_
            volume = 100 * rng.next(800, 2400)
        else:
            close = min(up, max(down, open_ + rng.next(-3, 3) + bias))
            high = min(up, max(open_, close) + rng.next(0, 2))
            low = max(down, min(open_, close) - rng.next(0, 2))
            volume = 100 * rng.next(5, 400) * dict(spikes).get(clock, 1)
        price = close
        o, h, l, c = open_ / 100, high / 100, low / 100, close / 100
        bars.append(
            {
                "clock": clock,
                "open": o,
                "high": h,
                "low": l,
                "close": c,
                "volume": volume,
                "amount": round(volume * (o + h + l + c) / 4, 2),
            }
        )
    return bars


def one_word(limit_up, seed):
    """一字涨停: 每一根开高低收都是涨停价; 封死后有几分钟没有成交 (量 0, 额 0)."""
    rng = Lcg(seed)
    bars = []
    for clock in session_clocks():
        volume = 0 if rng.next(0, 9) < 3 else 100 * rng.next(1, 60)
        if clock == "09:30":
            volume = 100 * 5000
        bars.append(
            {
                "clock": clock,
                "open": limit_up,
                "high": limit_up,
                "low": limit_up,
                "close": limit_up,
                "volume": volume,
                "amount": round(volume * limit_up, 2),
            }
        )
    return bars


def without(bars, clocks):
    return [bar for bar in bars if bar["clock"] not in clocks]


def until(bars, last, afternoon=None):
    """样例只留一段 (金样例的大小): 上午到 last, 下午到 afternoon (不给就不要下午)."""
    return [
        bar
        for bar in bars
        if bar["clock"] <= last or (afternoon is not None and "13:01" <= bar["clock"] <= afternoon)
    ]


def clock_range(start, end):
    a = int(start[:2]) * 60 + int(start[3:])
    b = int(end[:2]) * 60 + int(end[3:])
    return {f"{m // 60:02d}:{m % 60:02d}" for m in range(a, b + 1)}


# ── 我们的预处理与 TSP 没有的那几格 (口径见 src/cn-minute-features.ts) ──────────


def merge_auction(bars):
    """09:30 及以前的集合竞价那一根并进紧跟着的 09:31: 开盘价取竞价的, 高低取两根的, 收盘取 09:31 的, 量额相加.
    后面没有 09:31 (盘中还没走完 09:31, 或者 09:31 缺了) 就先不出这一根, 等 09:31 到了再并."""
    if not bars or bars[0]["clock"] > "09:30":
        return bars
    auction = bars[0]
    if len(bars) < 2 or bars[1]["clock"] != "09:31":
        return bars[1:]
    first = bars[1]
    merged = {
        "clock": "09:31",
        "open": auction["open"],
        "high": max(auction["high"], first["high"]),
        "low": min(auction["low"], first["low"]),
        "close": first["close"],
        "volume": auction["volume"] + first["volume"],
        "amount": None
        if auction["amount"] is None or first["amount"] is None
        else auction["amount"] + first["amount"],
    }
    return [merged] + bars[2:]


def ours_open30(merged):
    """按钟点的开盘 30 分钟高低: 钟点 <= 10:00 的柱的最高 / 最低, 从第一根钟点 >= 10:00 的柱起才有 (之前 null)."""
    window = [bar for bar in merged if bar["clock"] <= "10:00"]
    if not window:
        return [(None, None)] * len(merged)
    high = max(bar["high"] for bar in window)
    low = min(bar["low"] for bar in window)
    out = []
    for bar in merged:
        if bar["clock"] < "10:00":
            out.append((None, None))
        else:
            out.append((bar["close"] / high - 1.0 if high > 0 else None, bar["close"] / low - 1.0 if low > 0 else None))
    return out


def limit_dist(close, limit):
    return close / limit - 1.0 if limit is not None and limit > 0 else None


# ── 跑 TSP ─────────────────────────────────────────────


def tsp_rows(build, symbol, date, prev_close, merged):
    import polars as pl

    if not merged:
        return []
    y, m, d = (int(part) for part in date.split("-"))
    frame = pl.DataFrame(
        {
            "symbol": [symbol] * len(merged),
            "datetime": [datetime(y, m, d, int(bar["clock"][:2]), int(bar["clock"][3:])) for bar in merged],
            "open": [bar["open"] for bar in merged],
            "high": [bar["high"] for bar in merged],
            "low": [bar["low"] for bar in merged],
            "close": [bar["close"] for bar in merged],
            # TSP 的量是手 (vwap = 额 / (量 × 100)): 我们的量是股, 样例里都是 100 的整数倍, 换成手是整数, 乘回 100 不丢精度.
            "volume": [bar["volume"] / 100 for bar in merged],
            "amount": [bar["amount"] for bar in merged],
        },
        schema_overrides={"amount": pl.Float64, "volume": pl.Float64},
    )
    out = build(frame, prev_close={symbol: prev_close} if prev_close is not None else None)
    return out.to_dicts()


def holds(op, threshold, value, prev):
    if op == "crossUp":
        return prev is not None and value is not None and prev <= threshold and value > threshold
    if op == "crossDown":
        return prev is not None and value is not None and prev >= threshold and value < threshold
    if value is None:
        return False
    return {"gt": value > threshold, "gte": value >= threshold, "lt": value < threshold, "lte": value <= threshold}[op]


def triggers(rows, condition):
    """当天条件的上升沿: 第 i 根条件成立且第 i - 1 根不成立才算, 第一根不算 (前一根是 null)."""
    key, op, threshold = condition["feature"], condition["op"], condition["threshold"]
    out = []
    previous = False
    for index, row in enumerate(rows):
        value = row[key]
        prev = rows[index - 1][key] if index > 0 else None
        now = holds(op, threshold, value, prev)
        if index > 0 and now and not previous:
            out.append({"clock": row["clock"], "value": value, "prev": prev})
        previous = now
    return out


CONDITIONS = [
    {"feature": "volRatio1", "op": "gte", "threshold": 3},
    {"feature": "volRatio5", "op": "gt", "threshold": 2},
    {"feature": "pctVsPrevClose", "op": "crossUp", "threshold": 0.02},
    {"feature": "pctVsPrevClose", "op": "crossDown", "threshold": 0},
    {"feature": "dayHighDist", "op": "gte", "threshold": 0},
    {"feature": "open30HighDist", "op": "crossUp", "threshold": 0},
    {"feature": "limitUpDist", "op": "gte", "threshold": 0},
    {"feature": "vwap", "op": "lt", "threshold": 10},
]


def build_case(build, case):
    merged = merge_auction(case["bars"])
    tsp = tsp_rows(build, case["symbol"], case["date"], case["prevClose"], merged)
    assert len(tsp) == len(merged), (case["name"], len(tsp), len(merged))
    open30 = ours_open30(merged)
    rows = []
    differs = []
    for bar, out, (o30h, o30l) in zip(merged, tsp, open30):
        row = {"clock": bar["clock"]}
        for tsp_key, key in TSP_KEYS.items():
            row[key] = out[tsp_key]
        if (row["open30HighDist"], row["open30LowDist"]) != (o30h, o30l):
            differs.append(
                {
                    "clock": bar["clock"],
                    "tsp": {"open30HighDist": row["open30HighDist"], "open30LowDist": row["open30LowDist"]},
                }
            )
        row["open30HighDist"], row["open30LowDist"] = o30h, o30l
        row["limitUpDist"] = limit_dist(bar["close"], case["limitUp"])
        row["limitDownDist"] = limit_dist(bar["close"], case["limitDown"])
        rows.append(row)
    # 金样例按列写成数组 (键不重复写, 文件小一半): 列名见顶层的 barColumns / rowColumns.
    return {
        **{key: case[key] for key in ("name", "why", "symbol", "date", "prevClose", "limitUp", "limitDown")},
        "bars": [[bar[key] for key in BAR_COLUMNS] for bar in case["bars"]],
        "rows": [[row[key] for key in ROW_COLUMNS] for row in rows],
        "open30Differs": differs,
        "triggers": [{"condition": condition, "hits": triggers(rows, condition)} for condition in CONDITIONS],
    }


BAR_COLUMNS = ["clock", "open", "high", "low", "close", "volume", "amount"]
ROW_COLUMNS = ["clock", *TSP_KEYS.values(), "limitUpDist", "limitDownDist"]


def cases():
    normal = walk(
        7,
        10.0,
        11.0,
        9.0,
        spikes=(("09:45", 9), ("10:31", 8), ("10:32", 6), ("14:02", 12)),
        drift=(("13:20", 2), ("13:45", 0), ("14:30", -2), ("14:50", 0)),
    )
    next_close = normal[-1]["close"]
    gaps_full = walk(23, 20.0, 22.0, 18.0, spikes=(("10:20", 10),), drift=(("10:01", 3), ("10:09", 0)))
    gaps = until(
        without(gaps_full, clock_range("09:52", "09:56") | {"10:00"} | clock_range("13:10", "13:14")), "10:30", "13:30"
    )
    bj = until(walk(41, 30.0, 39.0, 21.0, spikes=(("10:05", 7),)), "10:20")
    for bar in bj:
        bar["amount"] = None
    partial = [bar for bar in walk(53, next_close, 11.0, 9.0, spikes=(("09:40", 5),)) if bar["clock"] <= "10:15"]
    return [
        {
            "name": "normal",
            "why": "普通日: 开盘竞价并进 09:31, 几次放量, 下午先拉过 +2% 再回落",
            "symbol": "600001.XSHG",
            "date": "2026-12-21",
            "prevClose": 10.0,
            "limitUp": 11.0,
            "limitDown": 9.0,
            "bars": normal,
        },
        {
            "name": "next-day",
            "why": "同一只第二天: 昨收是前一天的收盘, 均价与高低按天重算, 不跨日",
            "symbol": "600001.XSHG",
            "date": "2026-12-22",
            "prevClose": next_close,
            "limitUp": round(next_close * 1.1 + 1e-9, 2),
            "limitDown": round(next_close * 0.9 + 1e-9, 2),
            "bars": until(
                walk(11, next_close, round(next_close * 1.1 + 1e-9, 2), round(next_close * 0.9 + 1e-9, 2)),
                "10:10",
                "13:15",
            ),
        },
        {
            "name": "one-word",
            "why": "一字涨停: 开高低收都是板价, 封死后几分钟零成交 (放量比的分母为 0 时是 null), 距涨停是 0",
            "symbol": "600002.XSHG",
            "date": "2026-12-22",
            "prevClose": 8.0,
            "limitUp": 8.8,
            "limitDown": 7.2,
            "bars": until(one_word(8.8, 5), "10:15"),
        },
        {
            "name": "half-day",
            "why": "半天市: 上午停牌、13:00 复牌, 只有下午的柱 (没有开盘竞价), 开盘 30 分钟高低没有",
            "symbol": "600003.XSHG",
            "date": "2026-12-22",
            "prevClose": 15.0,
            "limitUp": 16.5,
            "limitDown": 13.5,
            "bars": [bar for bar in walk(31, 15.0, 16.5, 13.5) if "13:01" <= bar["clock"] <= "13:50"],
        },
        {
            "name": "gaps",
            "why": "缺分钟: 09:52-09:56、10:00、13:10-13:14 没有柱; 放量比按柱数 (TSP 口径), 开盘 30 分钟我们按钟点 (与 TSP 不同)",
            "symbol": "600004.XSHG",
            "date": "2026-12-22",
            "prevClose": 20.0,
            "limitUp": 22.0,
            "limitDown": 18.0,
            "bars": gaps,
        },
        {
            "name": "suspended",
            "why": "停牌: 一根柱也没有, 没有读数",
            "symbol": "600005.XSHG",
            "date": "2026-12-22",
            "prevClose": 12.0,
            "limitUp": 13.2,
            "limitDown": 10.8,
            "bars": [],
        },
        {
            "name": "no-amount",
            "why": "北交所: 上游不给成交额, 分时均价是 null, 别的照算; 涨跌幅限制 30%",
            "symbol": "830001.BJSE",
            "date": "2026-12-22",
            "prevClose": 30.0,
            "limitUp": 39.0,
            "limitDown": 21.0,
            "bars": bj,
        },
        {
            "name": "partial",
            "why": "盘中 10:15 走完时: 只有到 10:15 的柱, 开盘 30 分钟已有",
            "symbol": "600001.XSHG",
            "date": "2026-12-23",
            "prevClose": next_close,
            "limitUp": 11.0,
            "limitDown": 9.0,
            "bars": partial,
        },
        {
            "name": "auction-only",
            "why": "09:30 刚竞价完: 只有竞价那一点, 等 09:31 走完再并, 这时没有读数",
            "symbol": "600006.XSHG",
            "date": "2026-12-23",
            "prevClose": 5.0,
            "limitUp": 5.5,
            "limitDown": 4.5,
            "bars": walk(61, 5.0, 5.5, 4.5)[:1],
        },
    ]


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    import polars as pl

    build = load_tsp(sys.argv[1])
    out = {
        "source": (
            "tick-stock-panel e86be45 backend/app/strategy/intraday_features.py 的 build_feature_frame (MIT), "
            f"2026-12-24 用 polars {pl.__version__} 跑出; 输入先按我们的口径把开盘竞价并进 09:31. "
            "open30HighDist / open30LowDist 与 limitUpDist / limitDownDist 是我们的口径 (见脚本文件头), "
            "open30Differs 记 TSP 在哪几分钟给的不一样. triggers 是条件的当天上升沿 (TSP 文档写下的口径)."
        ),
        "script": "packages/market/scripts/cn_minute_features_reference.py",
        "barColumns": BAR_COLUMNS,
        "rowColumns": ROW_COLUMNS,
        "cases": [build_case(build, case) for case in cases()],
    }
    VECTORS.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {VECTORS} ({len(out['cases'])} cases)")


if __name__ == "__main__":
    main()
