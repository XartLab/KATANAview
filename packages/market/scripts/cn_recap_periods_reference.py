# SPDX-License-Identifier: AGPL-3.0-only
"""复盘总结四个时段读数的参考实现 (#2977, 复盘吧 Z40): 照口径另写一份, 跑出金样例, TS 实现 (src/cn-recap-periods.ts) 逐位对上.

口径 (定义写在 TS 文件头, 这里只写算法, 两边逐条对应):
- 一天 242 个分钟点 (cn.intraday 的口径: 09:30 是开盘集合竞价那一点, 09:30-11:30 与 13:00-15:00 各含两头).
- 四段: 开盘 09:30-10:00 (自己的点 09:30..10:00, 起点是 09:30 那一点也就是开盘价), 上午 10:00-11:30 (起点 10:00, 自己的点 10:01..11:30),
  下午 13:00-14:30 (起点是上午最后一点 11:30, 自己的点 13:00..14:30, 午休不算), 尾盘 14:30-15:00 (起点 14:30, 自己的点 14:31..15:00).
- 段涨跌 = 段尾涨跌幅 - 段首涨跌幅 (都相对昨收, 百分点); 振幅 = 段内最高 - 最低 (相对昨收, 百分点); 成交额 = 段尾累计 - 段首累计
  (开盘段从 0 起, 含集合竞价); 占比 = 段成交额 / 全天 (收盘了是 15:00 的累计, 盘中是最新一点的累计).
- 缺的分钟不插值: 段首缺就从段内第一个有的点起, 段尾缺就到段内最后一个有的点止 (照实写起止时刻); 成交额要两头的累计都在才算.
- 形态: 振幅 < max(FLOOR, NU * sqrt(段长分钟 / 240) * 全天振幅) 是窄幅震荡; 否则净变动 >= 振幅的一半是单边 (上行或下行);
  再否则看上下影线哪边长: 上影长是冲高回落, 下影长是探底回升, 一样长看最高最低谁先出现.
- 全天: 开盘缺口 (09:30 的涨跌幅) 与收盘相对开盘 (收盘 - 开盘), 各按 FLOOR 分高 / 平 / 低; 全天振幅是 0 的是一字.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_recap_periods_reference.py
读 packages/market/scripts/cn-recap-periods-scenario.json, 写 packages/market/src/cn-recap-periods.vectors.json.
只用标准库; 浮点运算的先后次序跟 TS 一致, 输出不取整, 所以能逐位比.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-recap-periods-scenario.json"
VECTORS = HERE.parent / "src" / "cn-recap-periods.vectors.json"

# 阈值 (依据写在 TS 的同名常量上): FLOOR, NU 待定 (#2979 校准), BODY 是推导出来的 1/2.
FLOOR = 0.1
NU = 0.5
BODY = 0.5
DAY_MINUTES = 240


def clocks_between(start, end):
    """start..end (含两头) 的每个 HH:MM."""
    h, m = int(start[:2]), int(start[3:])
    out = []
    while True:
        clock = f"{h:02d}:{m:02d}"
        out.append(clock)
        if clock == end:
            return out
        m += 1
        if m == 60:
            h, m = h + 1, 0


SESSION = clocks_between("09:30", "11:30") + clocks_between("13:00", "15:00")
ORDER = {clock: i for i, clock in enumerate(SESSION)}

# (编号, 名义起, 名义止, 起点那一点的时刻 或 None, 自己的点, 段长分钟)
PERIODS = [
    ("open", "09:30", "10:00", None, clocks_between("09:30", "10:00"), 30),
    ("morning", "10:00", "11:30", "10:00", clocks_between("10:01", "11:30"), 90),
    ("afternoon", "13:00", "14:30", "11:30", clocks_between("13:00", "14:30"), 90),
    ("close", "14:30", "15:00", "14:30", clocks_between("14:31", "15:00"), 30),
]


def is_num(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def valid_points(points):
    """时刻在交易时段里, 涨跌幅是有限数的点; 同一时刻有几个取最后一个."""
    by_clock = {}
    for point in points:
        if point["clock"] in ORDER and is_num(point.get("changePercent")):
            by_clock[point["clock"]] = point
    return by_clock


def mark(point):
    return {
        "clock": point["clock"],
        "changePercent": point["changePercent"],
        "price": point["price"] if is_num(point.get("price")) else None,
    }


def cum_of(point):
    if point is None:
        return None
    value = point.get("cumAmount")
    return value if is_num(value) else None


def runs(clocks):
    """缺的时刻 (按时段次序) 合成连续的几段."""
    out = []
    for clock in clocks:
        if out and ORDER[clock] == ORDER[out[-1]["to"]] + 1:
            out[-1]["to"] = clock
            out[-1]["count"] += 1
        else:
            out.append({"from": clock, "to": clock, "count": 1})
    return out


def extremes(path):
    high = path[0]
    low = path[0]
    for point in path[1:]:
        if point["changePercent"] > high["changePercent"]:
            high = point
        if point["changePercent"] < low["changePercent"]:
            low = point
    return high, low


def shape_of(path, minutes, day_amplitude):
    first = path[0]["changePercent"]
    last = path[-1]["changePercent"]
    high, low = extremes(path)
    h, l = high["changePercent"], low["changePercent"]
    amplitude = h - l
    relative = NU * math.sqrt(minutes / DAY_MINUTES) * day_amplitude
    if amplitude < FLOOR or amplitude < relative:
        return "narrow"
    if last - first >= BODY * amplitude:
        return "up"
    if first - last >= BODY * amplitude:
        return "down"
    upper = h - max(first, last)
    lower = min(first, last) - l
    if upper > lower:
        return "spikeFade"
    if lower > upper:
        return "dipRecover"
    return "spikeFade" if ORDER[high["clock"]] < ORDER[low["clock"]] else "dipRecover"


def recap(points, closed):
    by_clock = valid_points(points)
    present = sorted(by_clock, key=lambda clock: ORDER[clock])
    last_index = ORDER[present[-1]] if present else -1

    day_high = day_low = None
    if present:
        day_high, day_low = extremes([by_clock[clock] for clock in present])
    day_amplitude = day_high["changePercent"] - day_low["changePercent"] if present else None

    end_point = by_clock.get("15:00") if closed else (by_clock[present[-1]] if present else None)
    total = cum_of(end_point)

    periods = []
    for pid, start, end, ref, own, minutes in PERIODS:
        expected = [clock for clock in own if closed or ORDER[clock] <= last_index]
        mine = [by_clock[clock] for clock in own if clock in by_clock]
        missing = [clock for clock in expected if clock not in by_clock]
        if not expected:
            state = "pending"
        elif not mine:
            state = "missing"
        elif not closed and last_index < ORDER[own[-1]]:
            state = "live"
        else:
            state = "done"
        reading = {
            "id": pid,
            "from": start,
            "to": end,
            "state": state,
            "expected": len(expected),
            "present": len(mine),
            "gaps": runs(missing),
            "start": None,
            "end": None,
            "high": None,
            "low": None,
            "change": None,
            "amplitude": None,
            "amount": None,
            "share": None,
            "shape": None,
        }
        if mine:
            ref_point = by_clock.get(ref) if ref is not None else None
            path = ([ref_point] if ref_point is not None else []) + mine
            high, low = extremes(path)
            reading["start"] = mark(path[0])
            reading["end"] = mark(path[-1])
            reading["high"] = mark(high)
            reading["low"] = mark(low)
            reading["change"] = path[-1]["changePercent"] - path[0]["changePercent"]
            reading["amplitude"] = high["changePercent"] - low["changePercent"]
            reading["shape"] = shape_of(path, minutes, day_amplitude)
            start_cum = 0 if ref is None else cum_of(ref_point)
            end_cum = cum_of(path[-1]) if (path[-1]["clock"] == own[-1] or state == "live") else None
            if start_cum is not None and end_cum is not None:
                reading["amount"] = end_cum - start_cum
                if total is not None and total > 0:
                    reading["share"] = reading["amount"] / total
        periods.append(reading)

    open_point = by_clock.get("09:30")
    close_point = end_point
    gap = open_point["changePercent"] if open_point is not None else None
    drift = close_point["changePercent"] - open_point["changePercent"] if open_point and close_point else None
    phrase = None
    if gap is not None and drift is not None:
        gap_kind = "high" if gap >= FLOOR else "low" if gap <= -FLOOR else "flat"
        if day_amplitude == 0:
            drift_kind = "still"
        else:
            drift_kind = "up" if drift >= FLOOR else "down" if drift <= -FLOOR else "range"
        phrase = {"gap": gap_kind, "drift": drift_kind}
    return {
        "closed": closed,
        "open": mark(open_point) if open_point is not None else None,
        "close": mark(close_point) if close_point is not None else None,
        "high": mark(day_high) if day_high is not None else None,
        "low": mark(day_low) if day_low is not None else None,
        "gap": gap,
        "drift": drift,
        "amplitude": day_amplitude,
        "total": total,
        "phrase": phrase,
        "periods": periods,
    }


# ---- 场景展开: 场景文件只写拐点, 这里展开成 242 个分钟点 (只给造输入用, 不是口径的一部分) ----


def weight(i):
    """一天里每分钟成交额的相对大小: 早盘高、午前低、尾盘回升的 U 形 (造数用, 不是口径)."""
    return 1 + 2 * math.exp(-i / 15) + math.exp(-(len(SESSION) - 1 - i) / 10)


def expand(case):
    prev = case["prevClose"]
    knots = sorted(((ORDER[clock], cp) for clock, cp in case["knots"]), key=lambda knot: knot[0])
    dropped = set()
    for start, end in case.get("drop", []):
        dropped.update(range(ORDER[start], ORDER[end] + 1))
    until = ORDER[case["until"]] if "until" in case else len(SESSION) - 1
    auction = case["auction"]
    per_minute = case["perMinute"]
    points = []
    cum = 0.0
    for i, clock in enumerate(SESSION):
        if i > until:
            break
        cum += auction if i == 0 else per_minute * weight(i)
        cp = knots[0][1]
        for (a, va), (b, vb) in zip(knots, knots[1:]):
            if a <= i <= b:
                cp = va + (vb - va) * (i - a) / (b - a) if b > a else vb
                break
        else:
            if i > knots[-1][0]:
                cp = knots[-1][1]
        if i in dropped:
            continue
        price = round(prev * (1 + cp / 100), 2)
        points.append([clock, price, round((price / prev - 1) * 100, 4), round(cum, 2)])
    return points


def as_point(row):
    """金样例里一个点写成 [时刻, 价, 涨跌幅, 累计成交额] (省地方), 算的时候换成跟数据集一样的字段."""
    clock, price, change, cum = row
    return {"clock": clock, "price": price, "changePercent": change, "cumAmount": cum}


def main():
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    cases = []
    for case in scenario["cases"]:
        points = case["points"] if "points" in case else expand(case)
        cases.append(
            {
                "name": case["name"],
                "note": case["note"],
                "symbol": case.get("symbol", "000001.XSHG"),
                "closed": case["closed"],
                "points": points,
                "recap": recap([as_point(row) for row in points], case["closed"]),
            }
        )
    vectors = {
        "generator": "packages/market/scripts/cn_recap_periods_reference.py",
        "thresholds": {"floor": FLOOR, "nu": NU, "body": BODY},
        "cases": cases,
    }
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
