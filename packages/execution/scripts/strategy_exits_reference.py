# SPDX-License-Identifier: AGPL-3.0-only
"""图上回测离场规则的参考实现 (#3039): 照口径另写一份, 跑出金样例, TS 实现 (src/strategy-sim.ts 的 X1-X5, S9-S13) 逐条对上.

口径出处 (只读思路, 没拷代码):
- shy3130/tick-stock-panel@e86be45 (MIT, 2026-12-24 读):
  backend/app/backtest/etf_minute.py 的 _Lot.risk (234-250 行, 止损按成本百分比), 761-790 行 (max_hold 按交易日数到期);
  backend/tests/backtest/test_signal_backtest.py (止损按盘中最低价触发、按线价成交; max_hold 数的是交易日);
  backend/tests/backtest/test_engine_portfolio.py (开盘先走排好的出场, 跳空止损按开盘价; 同日信号先于到期);
  backend/tests/backtest/test_limit_down_close_exit.py (收盘封跌停的计划出场顺延到下一个能卖的日子; 盘中止损不被收盘封板拦).
- 波段之外, 同一根止损止盈都到线时止损先走: QuantDinger@3a8289f backend_api_python/app/services/strategy_v2/protection.py
  的 _choose, conservative 档 (467 行, 2026-12-24 读).
- #3039 定的: 止损止盈成交价取触发价与开盘价里更差的那个; T+1 买入当天到线顺延到次日开盘; 滑点按跳数、涨跌停价封顶; ETF 印花税 0、T+0 当天能卖.

这里只管「一笔多头」: 第 entry 根收盘发进场信号、下一根开盘买 100 股; 可选第 close 根收盘发平仓信号.
量给得很足 (不考虑按量部分成交), 价格全用 Decimal 算, 出来再换成浮点; 手续费照 S12 的浮点次序.

用法 (在仓库根目录):
    python3 packages/execution/scripts/strategy_exits_reference.py
写 packages/execution/src/strategy-exits.vectors.json; 只用标准库.
"""
from __future__ import annotations

import json
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
VECTORS = HERE.parent / "src" / "strategy-exits.vectors.json"

QTY = 100
# 费率照 execution/src/paper-defaults.ts 的 A 股默认值; ETF 不收印花税 (#3039).
STOCK_FEES = {"commissionRate": 0.00025, "commissionMin": 5, "stampRate": 0.0005, "transferRate": 0.00001}
ETF_FEES = {**STOCK_FEES, "stampRate": 0}


def D(value) -> Decimal:
    return Decimal(str(value))


def line(price: Decimal, signed_percent: float, tick: Decimal) -> Decimal:
    raw = price * (D(100) + D(signed_percent)) / D(100)
    return (raw / tick).quantize(Decimal(1), rounding=ROUND_HALF_UP) * tick


def fee(value: float, sell: bool, fees: dict) -> float:
    broker = max(fees["commissionMin"], value * fees["commissionRate"])
    stamp = value * fees["stampRate"] if sell else 0
    transfer = value * fees["transferRate"]
    return broker + stamp + transfer


def run(case: dict) -> dict:
    bars = case["bars"]
    n = len(bars)
    days = case.get("days") or list(range(n))
    limits = case.get("limits") or [None] * n
    tick = D(case["tick"])
    slip = tick * case["slippageTicks"]
    fees = ETF_FEES if case["kind"] == "etf" else STOCK_FEES
    t1 = case["settlement"] == "T+1"
    sl, tp, hold = case.get("stopLoss"), case.get("takeProfit"), case.get("maxHold")
    b = case["entry"] + 1
    lim = limits[b]
    o = D(bars[b]["open"])
    if lim and o >= D(lim["up"]):
        return {"trade": None, "slippage": 0.0}
    entry = o + slip
    if lim:
        entry = min(entry, D(lim["up"]))
    slippage = float((entry - o) * QTY)
    stop = line(entry, -sl, tick) if sl else None
    take = line(entry, tp, tick) if tp else None
    out = {
        "entryBar": b,
        "entryPrice": float(entry),
        "exitBar": None,
        "exitPrice": None,
        "exitReason": None,
        "exitTrigger": None,
        "exitDeferred": None,
        "exitIntended": None,
    }
    # 真要卖的出场单: reason, 从第几根起, 触发价 (止损止盈), 第一次被挡的原因与原定的价.
    pending = None

    def done(i, price, reason, trigger=None):
        nonlocal slippage
        out.update(exitBar=i, exitPrice=float(price), exitReason=reason, exitTrigger=trigger)
        if pending and pending.get("deferred"):
            out.update(exitDeferred=pending["deferred"], exitIntended=pending["intended"])

    for i in range(b, n):
        bar = {k: D(v) for k, v in bars[i].items()}
        lim = limits[i]
        down = D(lim["down"]) if lim else None
        sealed_open = lim is not None and bar["open"] <= down
        sellable = not t1 or days[i] != days[b]
        last_of_day = i == n - 1 or days[i + 1] != days[i]
        if pending and i >= pending["from"]:
            # 开盘先走排好的出场 (X2); 被挡就留着, 记第一次被挡的原因与原定的价.
            if sealed_open or not sellable:
                if "deferred" not in pending:
                    pending["deferred"] = "limit-down" if sealed_open else "t1"
                    pending["intended"] = pending.get("trigger") or float(bar["open"])
                continue
            price = bar["open"] - slip
            if down is not None:
                price = max(price, down)
            slippage += float((bar["open"] - price) * QTY)
            done(i, price, pending["reason"], pending.get("trigger"))
            break
        if pending is None and (stop is not None or take is not None):
            hit_stop = stop is not None and bar["low"] <= stop
            hit_take = take is not None and bar["high"] > take
            if hit_stop or hit_take:
                reason = "stop-loss" if hit_stop else "take-profit"
                trigger = stop if hit_stop else take
                if sealed_open or not sellable:
                    pending = {
                        "reason": reason,
                        "from": i + 1,
                        "trigger": float(trigger),
                        "deferred": "limit-down" if sealed_open else "t1",
                        "intended": float(trigger),
                    }
                elif hit_stop:
                    base = min(bar["open"], stop)
                    price = base - slip
                    if down is not None:
                        price = max(price, down)
                    slippage += float((base - price) * QTY)
                    done(i, price, reason, float(trigger))
                    break
                else:
                    done(i, take, reason, float(trigger))
                    break
        if hold and pending is None and last_of_day and days[i] - days[b] >= hold:
            sealed_close = lim is not None and bar["close"] <= down
            if sealed_close or not sellable:
                if i + 1 < n:
                    reason = "limit-down" if sealed_close else "t1"
                    pending = {"reason": "max-hold", "from": i + 1, "deferred": reason, "intended": float(bar["close"])}
            else:
                price = bar["close"] - slip
                if down is not None:
                    price = max(price, down)
                slippage += float((bar["close"] - price) * QTY)
                done(i, price, "max-hold")
                break
        if case.get("close") == i and pending is None:
            if i + 1 < n:
                pending = {"reason": "signal", "from": i + 1}
    if out["exitBar"] is None:
        return {"trade": {**out, "open": True}, "slippage": slippage}
    entry_value = QTY * out["entryPrice"]
    exit_value = QTY * out["exitPrice"]
    commission = fee(entry_value, False, fees) + fee(exit_value, True, fees)
    pnl = (exit_value - entry_value) - commission
    return {"trade": {**out, "open": False, "commission": commission, "pnl": pnl}, "slippage": slippage}


def flat(price, n, spread=0.05):
    return [{"open": price, "high": price + spread, "low": price - spread, "close": price} for _ in range(n)]


def bar(o, h, l, c):
    return {"open": o, "high": h, "low": l, "close": c}


def limits_from(bars, percent=10):
    """前收盘 × (1 ± 幅度), 按 0.01 四舍五入 (同 market/rules 的 limitPrices); 第一根没有前收是 null."""
    out = [None]
    for prev in bars[:-1]:
        base = D(prev["close"])
        up = (base * (100 + percent) / 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        down = (base * (100 - percent) / 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        out.append({"up": float(up), "down": float(down)})
    return out


BASE = {"tick": "0.01", "slippageTicks": 0, "settlement": "T+1", "kind": "stock", "entry": 0}


def case(name, bars, **extra):
    return {"name": name, **BASE, "bars": bars, **extra}


def scenarios():
    out = []
    # 盘中到止损线: 第 2 根 (买入次日) 最低 9.4 ≤ 线 9.5, 按线价.
    b = flat(10, 5)
    b[2] = bar(10, 10.05, 9.4, 9.8)
    out.append(case("盘中止损按线价", b, stopLoss=5))
    # 跳空低开在线下: 开盘 9.2 < 线 9.5, 按开盘价 (更差的那个).
    b = flat(10, 5)
    b[2] = bar(9.2, 9.3, 9.1, 9.25)
    out.append(case("跳空止损按开盘价", b, stopLoss=5))
    # T+1: 买入当天就到线, 顺延到次日开盘 (9.7).
    b = flat(10, 5)
    b[1] = bar(10, 10.05, 9.4, 9.6)
    b[2] = bar(9.7, 9.8, 9.6, 9.7)
    out.append(case("T+1 当天到线顺延次日开盘", b, stopLoss=5))
    # T+0 的 ETF: 同一根就能卖, 按线价; 最小价位 0.001, 印花税 0.
    b = flat(1.2, 5, 0.005)
    b[1] = bar(1.2, 1.205, 1.13, 1.15)
    out.append(case("T+0 ETF 当根止损", b, stopLoss=5, settlement="T+0", tick="0.001", kind="etf"))
    # 到线那天开盘就在跌停价上 (封死), 再下一天开盘 8.6 才卖出, 标顺延.
    b = flat(10, 6)
    b[2] = bar(9.0, 9.0, 9.0, 9.0)
    b[3] = bar(8.6, 8.9, 8.5, 8.8)
    out.append(case("跌停封死顺延", b, stopLoss=5, limits=limits_from(b)))
    # 止盈: 盘中最高 10.6 > 线 10.5, 按线价; 跳空高开 10.8 也按线价 (更差的那个).
    b = flat(10, 5)
    b[2] = bar(10.1, 10.6, 10.05, 10.4)
    out.append(case("盘中止盈按线价", b, takeProfit=5))
    b = flat(10, 5)
    b[2] = bar(10.8, 10.9, 10.7, 10.8)
    out.append(case("跳空止盈也按线价", b, takeProfit=5))
    # 同一根两条线都到: 止损先走.
    b = flat(10, 5)
    b[2] = bar(10, 10.7, 9.3, 10)
    out.append(case("同根止损先于止盈", b, stopLoss=5, takeProfit=5))
    # 最长持有 3 个交易日: 第 1 根买入, 第 4 根收盘卖 (日序号只数有 K 线的交易日, 休市日本来就没有).
    b = [bar(10, 10.1, 9.9, 10 + k * 0.1) for k in range(7)]
    out.append(case("到期按收盘价", b, maxHold=3))
    # 到期那天收盘封跌停: 顺延到下一根开盘.
    b = flat(10, 6)
    b[3] = bar(9.5, 9.6, 9.0, 9.0)
    b[4] = bar(9.1, 9.3, 9.0, 9.2)
    out.append(case("到期收盘封跌停顺延", b, maxHold=2, limits=limits_from(b)))
    # 滑点 2 跳: 买价 +0.02、止损 -0.02; 开盘 10.99 + 0.02 > 涨停 11.00, 买价封顶在涨停价.
    b = flat(10, 5)
    b[1] = bar(10.99, 11.0, 10.9, 10.95)
    b[2] = bar(10.9, 10.95, 10.8, 10.9)
    b[3] = bar(10.5, 10.6, 10.3, 10.4)
    out.append(case("滑点封顶在涨停价", b, slippageTicks=2, stopLoss=5, limits=limits_from(b)))
    # 跌停价附近止损: 开盘 9.01 跳空过线, 减两跳 8.99 < 跌停 9.00, 封底在跌停价.
    b = flat(10, 5)
    b[2] = bar(9.01, 9.05, 9.0, 9.02)
    out.append(case("滑点封底在跌停价", b, slippageTicks=2, stopLoss=5, limits=limits_from(b)))
    # ETF 滑点按 0.001 跳.
    b = flat(1.2, 5, 0.005)
    b[3] = bar(1.21, 1.3, 1.2, 1.28)
    out.append(case("ETF 滑点 0.001", b, slippageTicks=3, takeProfit=5, tick="0.001", kind="etf"))
    # 信号平仓先到: 第 2 根收盘信号, 第 3 根开盘卖; 到期 (5 天) 与止损都没轮到.
    b = flat(10, 6)
    b[3] = bar(9.0, 9.1, 8.9, 9.0)
    out.append(case("开盘先走信号出场", b, stopLoss=5, maxHold=5, close=2))
    # 信号出场碰上开盘跌停: 顺延, 原定价是第一次被挡那根的开盘.
    b = flat(10, 6)
    b[3] = bar(9.0, 9.0, 9.0, 9.0)
    out.append(case("信号出场遇跌停顺延", b, close=2, limits=limits_from(b)))
    # 涨停开盘买不进: 没有交易.
    b = flat(10, 4)
    b[1] = bar(11, 11, 11, 11)
    out.append(case("涨停开盘不买", b, stopLoss=5, limits=limits_from(b)))
    # 分钟线 T+1: 第一天三根、第二天三根; 当天第 3 根到线, 次日第一根开盘卖.
    b = [bar(10, 10.02, 9.98, 10) for _ in range(6)]
    b[2] = bar(9.8, 9.8, 9.4, 9.5)
    b[3] = bar(9.6, 9.7, 9.5, 9.6)
    out.append(case("分钟线 T+1 顺延", b, stopLoss=5, days=[0, 0, 0, 1, 1, 1]))
    return out


def main():
    cases = []
    for item in scenarios():
        cases.append({**item, "expected": run(item)})
    VECTORS.write_text(json.dumps({"cases": cases}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {len(cases)} cases to {VECTORS}")


if __name__ == "__main__":
    main()
