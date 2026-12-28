# SPDX-License-Identifier: AGPL-3.0-only
"""自选「图」一组小图的纯计算的参考实现 (#2978, TSP W06): 照同一口径另写一份, 跑出金样例, TS 实现 (src/cn-minichart.ts) 逐条对上.

口径出处 (shy3130/tick-stock-panel@2fcd397, MIT, 2026-12-22 读):
- frontend/src/components/stock-table/MiniIntraday.tsx: 末点相对昨收着色三态; 涨跌停模式以昨收为轴心对称, 数据超出带时跟数据.
- frontend/src/lib/minuteBatchIncremental.ts: 按时间 upsert 合并分钟序列.
- frontend/src/components/stock-table/MiniCandlestick.tsx: 一字板 (开 = 收) 按前一根收盘定涨跌.
我们自己定的 (TSP 没有或不同, 理由写在 TS 文件头):
- 横轴按交易分钟 (09:30-11:30, 13:00-15:00 首尾相接, 共 240 格);
- 均价 = 累计 sum((高 + 低 + 收) / 3 * 量) / 累计量;
- M4 降采样 (Jugel 等, VLDB 2014): 每个像素列留首, 最低, 最高, 末四个点.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_minichart_reference.py
写 packages/market/src/cn-minichart.vectors.json (场景在本脚本里按固定种子生成, 输入与输出一起写).
只用标准库; 浮点运算的先后次序跟 TS 一致, 所以能逐位比.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
VECTORS = HERE.parent / "src" / "cn-minichart.vectors.json"

MINUTE = 60_000
BEIJING = 8 * 3_600_000
DAY = 86_400_000
SLOTS = 240


def utc_ms(text: str) -> int:
    """'2026-10-27T09:30' 这样的北京时间 -> 毫秒 epoch."""
    moment = datetime.strptime(text, "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
    return int(moment.timestamp() * 1000) - BEIJING


def cn_day(time: int) -> str:
    return datetime.fromtimestamp((time + BEIJING) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")


def minute_slot(time: int):
    minutes = ((time + BEIJING) % DAY) // MINUTE
    if minutes < 9 * 60 + 30:
        return None
    if minutes < 11 * 60 + 30:
        return minutes - (9 * 60 + 30)
    if minutes < 13 * 60:
        return 119
    if minutes < 15 * 60:
        return 120 + (minutes - 13 * 60)
    return SLOTS - 1


def merge_bars(base, patch, keep=None):
    by_time = {}
    for bar in base:
        by_time[bar["time"]] = bar
    for bar in patch:
        by_time[bar["time"]] = bar
    merged = [by_time[time] for time in sorted(by_time)]
    if keep is not None and len(merged) > keep:
        merged = merged[len(merged) - keep:]
    return merged


def latest_session(bars):
    if not bars:
        return None
    day = cn_day(bars[-1]["time"])
    first = len(bars)
    while first > 0 and cn_day(bars[first - 1]["time"]) == day:
        first -= 1
    return {
        "day": day,
        "count": len(bars) - first,
        "previousClose": bars[first - 1]["close"] if first > 0 else None,
    }


def average(bars):
    amount = 0.0
    volume = 0.0
    out = []
    for bar in bars:
        if bar["volume"] > 0:
            amount += ((bar["high"] + bar["low"] + bar["close"]) / 3) * bar["volume"]
            volume += bar["volume"]
        out.append(amount / volume if volume > 0 else None)
    return out


def axis(base, low, high, mode, band):
    lo = min(low, base)
    hi = max(high, base)
    if mode != "limit" or band is None:
        return {"min": lo, "max": hi, "limited": False}
    half = max(band["up"] - base, base - band["down"], hi - base, base - lo)
    return {"min": base - half, "max": base + half, "limited": True}


def m4(xs, values, pixels):
    present = [i for i in range(len(xs)) if values[i] is not None]
    columns = max(1, int(pixels // 1))
    if len(present) <= columns * 4:
        return present
    kept = []
    column = -1
    first = lowest = highest = last = -1

    def flush():
        if first < 0:
            return
        for index in sorted([first, lowest, highest, last]):
            if not kept or kept[-1] != index:
                kept.append(index)

    for i in present:
        at = min(columns - 1, int(xs[i] * columns // 1))
        value = values[i]
        if at != column:
            flush()
            column = at
            first = lowest = highest = last = i
            continue
        if value < values[lowest]:
            lowest = i
        if value > values[highest]:
            highest = i
        last = i
    flush()
    return kept


def nearest(xs, x):
    if not xs:
        return -1
    lo, hi = 0, len(xs) - 1
    while lo < hi:
        mid = (lo + hi) >> 1
        if xs[mid] < x:
            lo = mid + 1
        else:
            hi = mid
    return lo - 1 if lo > 0 and x - xs[lo - 1] <= xs[lo] - x else lo


def tone_against(value, base):
    return "up" if value > base else "down" if value < base else "flat"


def candles(bars, count):
    start = max(0, len(bars) - count)
    out = []
    for i in range(start, len(bars)):
        bar = bars[i]
        prev = bars[i - 1]["close"] if i > 0 else None
        if bar["close"] > bar["open"]:
            tone = "up"
        elif bar["close"] < bar["open"]:
            tone = "down"
        elif prev is not None and prev > 0:
            tone = tone_against(bar["close"], prev)
        else:
            tone = "flat"
        change = ((bar["close"] - prev) / prev) * 100 if prev is not None and prev > 0 else None
        out.append({"time": bar["time"], "tone": tone, "change": change})
    return out


class Lcg:
    """固定种子的线性同余 (Numerical Recipes 的参数), 只为造可重放的场景, 不求随机质量."""

    def __init__(self, seed: int):
        self.state = seed

    def next(self) -> float:
        self.state = (self.state * 1664525 + 1013904223) % 2**32
        return self.state / 2**32


def round2(value: float) -> float:
    return round(value * 100) / 100


def minute_day(date: str, start: float, rng: Lcg, *, halt_after=None, volume_zero_head=0):
    """一天的 240 根分钟柱 (开盘时间 09:30-11:29, 13:00-14:59), 价走随机游走, 两位小数."""
    bars = []
    price = start
    times = [utc_ms(f"{date}T09:30") + i * MINUTE for i in range(120)]
    times += [utc_ms(f"{date}T13:00") + i * MINUTE for i in range(120)]
    for index, time in enumerate(times):
        if halt_after is not None and index >= halt_after:
            break
        open_ = price
        close = round2(price * (1 + (rng.next() - 0.5) * 0.004))
        high = round2(max(open_, close) * (1 + rng.next() * 0.001))
        low = round2(min(open_, close) * (1 - rng.next() * 0.001))
        volume = 0 if index < volume_zero_head else int(1000 + rng.next() * 9000)
        bars.append({"time": time, "open": open_, "high": high, "low": low, "close": close, "volume": volume})
        price = close
    return bars


def daily_bars(first: str, count: int, start: float, rng: Lcg):
    bars = []
    price = start
    at = datetime.strptime(first, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    day = int(at.timestamp() * 1000) - BEIJING
    while len(bars) < count:
        weekday = datetime.fromtimestamp((day + BEIJING) / 1000, tz=timezone.utc).weekday()
        if weekday < 5:
            open_ = price
            roll = rng.next()
            # 每 7 根左右造一根一字板 (开 = 收), 看前收规则.
            close = open_ if roll < 0.14 else round2(price * (1 + (roll - 0.5) * 0.06))
            high = round2(max(open_, close) * (1 + rng.next() * 0.01))
            low = round2(min(open_, close) * (1 - rng.next() * 0.01))
            bars.append({"time": day, "open": open_, "high": high, "low": low, "close": close,
                         "volume": int(1e6 + rng.next() * 9e6)})
            price = close
        day += DAY
    return bars


def main() -> None:
    rng = Lcg(2978)
    slot_times = [utc_ms(f"2026-10-27T{clock}") for clock in [
        "09:15", "09:29", "09:30", "09:31", "10:30", "11:29", "11:30", "12:15", "12:59",
        "13:00", "13:01", "14:30", "14:57", "14:59", "15:00", "15:30",
    ]]
    yesterday = minute_day("2026-10-26", 18.6, rng)
    today = minute_day("2026-10-27", yesterday[-1]["close"], rng, volume_zero_head=3)
    halted = minute_day("2026-10-27", 12.4, rng, halt_after=37)

    # 增量合并: 先有今天前 100 根, 再来从第 99 根起的 40 根 (第 99 根是走着的那根, 收盘变了).
    base = yesterday[-80:] + today[:100]
    patch = [dict(bar) for bar in today[99:140]]
    patch[0]["close"] = round2(patch[0]["close"] * 1.001)
    merged = merge_bars(base, patch)
    merged_keep = merge_bars(base, patch, 200)

    session_input = yesterday[-80:] + today
    session = latest_session(session_input)
    day_bars = session_input[len(session_input) - session["count"]:]
    avg = average(day_bars)
    closes = [bar["close"] for bar in day_bars]
    xs = [minute_slot(bar["time"]) / (SLOTS - 1) for bar in day_bars]
    base_price = session["previousClose"]

    axes = []
    for mode in ["auto", "limit"]:
        for band in [None, {"up": round2(base_price * 1.1), "down": round2(base_price * 0.9)},
                     {"up": round2(base_price * 1.001), "down": round2(base_price * 0.999)}]:
            low = min(min(closes), min(v for v in avg if v is not None))
            high = max(max(closes), max(v for v in avg if v is not None))
            axes.append({"base": base_price, "low": low, "high": high, "mode": mode, "band": band,
                         "expected": axis(base_price, low, high, mode, band)})

    m4_cases = []
    for pixels in [20, 37, 60, 100, 240]:
        m4_cases.append({"pixels": pixels, "expected": m4(xs, closes, pixels)})
    gappy = [None if i % 5 == 0 else v for i, v in enumerate(closes)]
    m4_cases.append({"pixels": 30, "gaps": True, "expected": m4(xs, gappy, 30)})

    nearest_cases = [{"x": x, "expected": nearest(xs, x)} for x in [0, 0.001, 0.2, 0.5, 0.5021, 0.99, 1]]

    daily = daily_bars("2026-07-01", 61, 18.6, rng)
    candle_cases = [{"count": count, "expected": candles(daily, count)} for count in [20, 60, 61, 80]]

    def pack(bars):
        """柱写成 [时间, 开, 高, 低, 收, 量]，金样例小一些。"""
        return [[bar["time"], bar["open"], bar["high"], bar["low"], bar["close"], bar["volume"]] for bar in bars]

    vectors = {
        "note": "Generated by packages/market/scripts/cn_minichart_reference.py; do not edit by hand.",
        "slots": [{"time": time, "clock": datetime.fromtimestamp((time + BEIJING) / 1000, tz=timezone.utc).strftime("%H:%M"),
                   "expected": minute_slot(time)} for time in slot_times],
        "merge": {"base": pack(base), "patch": pack(patch),
                  "expected": [[bar["time"], bar["close"]] for bar in merged],
                  "expectedKeep200": [[bar["time"], bar["close"]] for bar in merged_keep]},
        "session": {"bars": pack(session_input), "expected": session},
        "halted": {"bars": pack(yesterday[-5:] + halted), "expected": latest_session(yesterday[-5:] + halted)},
        "average": {"expected": avg},
        "axes": axes,
        "m4": {"xs": xs, "closes": closes, "cases": m4_cases},
        "nearest": nearest_cases,
        "candles": {"bars": pack(daily), "cases": candle_cases},
    }
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {VECTORS.relative_to(HERE.parent.parent.parent)}")


if __name__ == "__main__":
    main()
