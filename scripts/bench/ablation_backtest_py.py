# SPDX-License-Identifier: AGPL-3.0-only
"""Exact Python replica of KATANAview strategy-sim.ts + funding.ts + backtest-run.ts
for Track 2 matching & backtest credibility ablation on real OKX BTC-USDT-SWAP 1H data.
"""

from __future__ import annotations

import csv
import datetime as dt
import json
import math
import os
import platform
from decimal import Decimal, ROUND_DOWN
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
DATA_DIR = HERE / "ablation-data"
RESULTS_DIR = HERE / "results"

CONTRACT_VAL_BTC = 0.01
INITIAL_CAPITAL = 500_000.0
QTY_VALUE = 95.0
BASE_COMMISSION_PCT = 0.05
BASE_SLIPPAGE_TICKS = 20
TICK_SIZE = Decimal("0.1")
QTY_STEP = Decimal("0.01")
FAST_BASE = 10
SLOW_BASE = 30
FUNDING_GAP_MS = 9 * 3_600_000
DAY_MS = 86_400_000


def floor_lot(value: Decimal, step: Decimal, lot_min: Decimal) -> Decimal:
    if value <= 0:
        return Decimal("0")
    if step <= 0:
        return value if value >= lot_min else Decimal("0")
    q = (value / step).to_integral_value(rounding=ROUND_DOWN) * step
    return q if q >= lot_min else Decimal("0")


def load_dataset():
    bars = []
    with open(DATA_DIR / "btcusdt-swap-1h-bars.csv", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            bars.append(
                {
                    "time": int(row["time"]),
                    "open": float(row["open"]),
                    "high": float(row["high"]),
                    "low": float(row["low"]),
                    "close": float(row["close"]),
                    "volume": float(row["volCcy"]),
                    "volCcy": float(row["volCcy"]),
                }
            )
    funding = []
    with open(DATA_DIR / "btcusdt-swap-1h-funding.csv", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            funding.append({"time": int(row["time"]), "rate": float(row["rate"]) * 100.0})
    book = []
    with open(DATA_DIR / "btcusdt-swap-1h-book.csv", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            book.append(
                {
                    "side": "bid" if row["side"] == "bid" else "ask",
                    "level": int(row["level"]),
                    "price": float(row["price"]),
                    "contracts": float(row["contracts"]),
                }
            )
    vols = sorted(b["volCcy"] * b["close"] for b in bars)
    median_bar_volume_usdt = vols[len(vols) // 2] if vols else 1.0
    return bars, funding, book, median_bar_volume_usdt


def compute_ema(values: list[float], period: int) -> list[float]:
    k = 2.0 / (period + 1.0)
    out = [0.0] * len(values)
    if not values:
        return out
    out[0] = values[0]
    for i in range(1, len(values)):
        out[i] = values[i] * k + out[i - 1] * (1.0 - k)
    return out


def build_ema_intents(bars: list[dict[str, Any]], fast: int, slow: int) -> list[dict[str, Any]]:
    closes = [b["close"] for b in bars]
    ef = compute_ema(closes, fast)
    es = compute_ema(closes, slow)
    intents = []
    position = 0
    for i in range(slow, len(bars) - 1):
        want = 1 if ef[i] > es[i] else -1
        if want != position:
            intents.append({"bar": i, "kind": "entry", "signal": i, "direction": want, "qty": None})
            position = want
    return intents


def bar_ends(bars: list[dict[str, Any]]) -> list[int]:
    counts: dict[int, int] = {}
    for i in range(1, len(bars)):
        step = bars[i]["time"] - bars[i - 1]["time"]
        counts[step] = counts.get(step, 0) + 1
    step, most = 60_000, 0
    for v, c in counts.items():
        if c > most:
            step, most = v, c
    for v, c in counts.items():
        if step < v < DAY_MS and DAY_MS % v == step and c >= most - 1:
            step = v
    uneven = step < DAY_MS and DAY_MS % step != 0
    out = []
    for i, b in enumerate(bars):
        t = b["time"]
        after = min(t + step, ((t // DAY_MS) + 1) * DAY_MS) if uneven else t + step
        nxt = bars[i + 1]["time"] if i + 1 < len(bars) else None
        out.append(min(after, nxt) if nxt is not None else after)
    return out


class FundingMeter:
    def __init__(self, bars: list[dict[str, Any]], rows: list[dict[str, Any]], gap: int):
        self.bars = bars
        self.rows = rows
        self.gap = gap
        self.charges: list[dict[str, Any]] = []
        self.held: dict[int, float] = {}
        self.most: dict[int, float] = {}
        begin = bars[0]["time"] if bars else 0
        self.last = float("-inf")
        self.next = 0
        while self.next < len(rows) and rows[self.next]["time"] < begin:
            self.last = rows[self.next]["time"]
            self.next += 1
        self.bar = 0
        self.since: int | None = None
        self.touched: int | None = None
        self.left = 0
        self.need: int | None = None

    def _cover(self, time_ms: int) -> None:
        if self.touched is not None:
            ref = self.left if self.since is None else time_ms
            if ref - self.last > self.gap and self.need is None:
                self.need = self.touched
        self.last = time_ms
        self.touched = self.since

    def due(self, until: int) -> int | None:
        if self.next < len(self.rows) and self.rows[self.next]["time"] <= until:
            return self.rows[self.next]["time"]
        return None

    def settle(self, until: int) -> list[dict[str, Any]]:
        start = len(self.charges)
        while self.next < len(self.rows) and self.rows[self.next]["time"] <= until:
            row = self.rows[self.next]
            t = row["time"]
            rate = row["rate"]
            self.next += 1
            self._cover(t)
            while self.bar + 1 < len(self.bars) and self.bars[self.bar + 1]["time"] <= t:
                self.bar += 1
            open_px = self.bars[self.bar]["open"]
            for trade_id, qty in self.held.items():
                self.charges.append({"bar": self.bar, "trade": trade_id, "amount": (-qty * open_px * rate) / 100.0})
        return self.charges[start:]

    def fill(self, trade_id: int, qty: float, time_ms: int) -> None:
        now = self.held.get(trade_id, 0.0) + qty
        peak = max(self.most.get(trade_id, 0.0), abs(now))
        self.most[trade_id] = peak
        if abs(now) <= peak * 1e-9:
            self.held.pop(trade_id, None)
        else:
            self.held[trade_id] = now
        if not self.held:
            self.since = None
            self.left = time_ms
        else:
            if self.since is None:
                self.since = time_ms
            if self.touched is None:
                self.touched = time_ms

    def finish(self, end_ms: int) -> dict[str, Any]:
        self._cover(end_ms)
        if self.need is None:
            return {"kind": "ok", "charges": self.charges}
        return {"kind": "missing", "from": self.rows[0]["time"] if self.rows else None, "need": self.need}


def simulate_strategy(
    bars: list[dict[str, Any]],
    intents: list[dict[str, Any]],
    *,
    initial_capital: float,
    commission_percent: float,
    slippage_ticks: int,
    tick_size: Decimal,
    qty_step: Decimal,
    qty_value: float,
    funding_rows: list[dict[str, Any]] | None = None,
    funding_gap: int = FUNDING_GAP_MS,
) -> dict[str, Any]:
    """Exact port of simulateStrategy (market-order EMA long/short, percent_of_equity, funding, bar path, ruin)."""
    slip = tick_size * Decimal(slippage_ticks)
    lot_min = qty_step
    rate = commission_percent / 100.0
    costs = {"commission": 0.0, "stamp": 0.0, "transfer": 0.0, "slippage": 0.0}
    trades: list[dict[str, Any]] = []
    fills: list[dict[str, Any]] = []
    equity: list[float] = []
    skipped: list[dict[str, Any]] = []
    by_bar: dict[int, list[dict[str, Any]]] = {}
    for intent in intents:
        b = intent["bar"]
        if 0 <= b < len(bars):
            by_bar.setdefault(b, []).append(intent)

    cash = float(initial_capital)
    position = Decimal("0")
    open_map: dict[int, dict[str, Any]] = {}
    active_trade: int | None = None
    pending: list[dict[str, Any]] = []
    seq = 0
    meter = FundingMeter(bars, funding_rows, funding_gap) if funding_rows is not None else None
    end_times = bar_ends(bars)
    dust = initial_capital * 1e-9
    ruined: dict[str, Any] | None = None

    def settle(until: int) -> None:
        nonlocal cash
        if meter is None:
            return
        for ch in meter.settle(until):
            cash += ch["amount"]
            open_map[ch["trade"]]["funding"] += ch["amount"]

    def fee_of(value: float) -> float:
        return value * rate

    def affordable(money_val: float) -> float:
        return money_val / (1.0 + rate)

    def equity_at(price: float) -> float:
        return cash + float(position) * price

    def expected():
        qty = position
        sig = None if active_trade is None else trades[active_trade]["signal"]
        for item in pending:
            left = item["qty"] - item["filled"]
            qty = qty + left if item["side"] == "buy" else qty - left
            if item["role"] == "entry":
                sig = item["signal"]
        return qty, (None if qty == 0 else sig)

    def submit(side: str, qty: Decimal, active_from: int, role: str, trade_id: int, signal: int | None, placed=None):
        nonlocal seq
        seq += 1
        pending.append(
            {
                "id": str(seq),
                "side": side,
                "qty": qty,
                "filled": Decimal("0"),
                "activeFrom": active_from,
                "seq": seq,
                "role": role,
                "trade": trade_id,
                "signal": signal,
                "placed": placed,
            }
        )

    def decide(index: int) -> None:
        nonlocal pending
        items = by_bar.get(index)
        if not items:
            return
        if index + 1 >= len(bars):
            skipped.append({"bar": index, "reason": "last-bar"})
            return
        nxt = bars[index + 1]
        close_px = bars[index]["close"]
        for intent in items:
            now_qty, _ = expected()
            holding = now_qty != 0
            direction = 1 if now_qty > 0 else (-1 if now_qty < 0 else 0)

            def flatten(exit_sig: int | None):
                nonlocal pending, now_qty
                for item in pending:
                    if item["role"] == "entry":
                        item["qty"] = item["filled"]
                pending = [it for it in pending if it["filled"] < it["qty"] and it["role"] == "exit"]
                cur_qty, _ = expected()
                if cur_qty == 0 or active_trade is None:
                    return
                pending = [it for it in pending if it["trade"] != active_trade]
                now_qty, _ = expected()
                trades[active_trade]["exitSignal"] = exit_sig
                submit("sell" if now_qty > 0 else "buy", abs(now_qty), nxt["time"], "exit", active_trade, exit_sig)

            if intent["kind"] == "entry":
                if direction == intent["direction"]:
                    continue
                val = abs(float(position)) * close_px
                eq_left = equity_at(close_px) - (fee_of(val) if val > 0 else 0.0)
                want = affordable((eq_left * qty_value) / 100.0) / close_px
                qty = floor_lot(Decimal(str(want)), qty_step, lot_min)
                if qty <= 0:
                    skipped.append({"bar": index, "reason": "zero-qty"})
                    continue
                if holding:
                    flatten(None)
                tid = len(trades)
                trades.append(
                    {
                        "id": tid,
                        "side": "long" if intent["direction"] == 1 else "short",
                        "signal": intent["signal"],
                        "exitSignal": None,
                        "entryBar": -1,
                        "entryTime": 0,
                        "entryPrice": 0.0,
                        "exitBar": None,
                        "exitTime": None,
                        "exitPrice": None,
                        "quantity": 0.0,
                        "commission": 0.0,
                        "pnl": 0.0,
                        "open": True,
                    }
                )
                submit(
                    "buy" if intent["direction"] == 1 else "sell",
                    qty,
                    nxt["time"],
                    "entry",
                    tid,
                    intent["signal"],
                    placed=index,
                )

    def apply_fill(item: dict[str, Any], qty: Decimal, price: float, bar_idx: int, time_ms: int) -> None:
        nonlocal cash, position, active_trade
        settle(time_ms)
        amount = float(qty)
        is_buy = item["side"] == "buy"
        value = amount * price
        comm = fee_of(value)
        costs["commission"] += comm
        cash += (-amount * price - comm) if is_buy else (amount * price - comm)
        position = position + qty if is_buy else position - qty
        fills.append(
            {
                "bar": bar_idx,
                "time": bars[bar_idx]["time"],
                "side": item["side"],
                "qty": amount,
                "price": price,
                "commission": comm,
                "trade": item["trade"],
                "role": item["role"],
            }
        )
        if meter is not None:
            meter.fill(item["trade"], amount if is_buy else -amount, time_ms)
        holding = open_map.get(item["trade"])
        if item["role"] == "entry":
            trade = trades[item["trade"]]
            if holding is None:
                holding = {"trade": trade, "entered": Decimal("0"), "exited": Decimal("0"), "entryCost": 0.0, "exitValue": 0.0, "funding": 0.0}
                open_map[item["trade"]] = holding
                active_trade = item["trade"]
                trade["entryBar"] = bar_idx
                trade["entryTime"] = bars[bar_idx]["time"]
            holding["entered"] += qty
            holding["entryCost"] += amount * price
            trade["quantity"] = float(holding["entered"])
            trade["entryPrice"] = holding["entryCost"] / trade["quantity"]
            trade["commission"] += comm
        elif holding is not None:
            trade = holding["trade"]
            holding["exited"] += qty
            holding["exitValue"] += amount * price
            trade["commission"] += comm
            trade["exitPrice"] = holding["exitValue"] / float(holding["exited"])
            if holding["exited"] >= holding["entered"]:
                trade["exitBar"] = bar_idx
                trade["exitTime"] = bars[bar_idx]["time"]
                trade["open"] = False
                sign = 1.0 if trade["side"] == "long" else -1.0
                trade["pnl"] = sign * (holding["exitValue"] - holding["entryCost"]) - trade["commission"] + holding["funding"]
                open_map.pop(item["trade"], None)
                if active_trade == item["trade"]:
                    active_trade = None

    def closeout(money_val: float, size: float, price: float) -> float:
        value = size * price
        return money_val + value - (0.0 if value == 0 else fee_of(abs(value)))

    def ruin_price(money_val: float, signed: float) -> float:
        owed = -money_val
        size = abs(signed)
        if signed < 0:
            return -owed / (1.0 + rate) / size
        return owed / (1.0 - rate) / size

    def do_ruin(price: float, bar_idx: int, time_ms: int) -> None:
        nonlocal pending, ruined
        pending = []
        for tid, h in list(open_map.items()):
            rem = h["entered"] - h["exited"]
            if rem > 0:
                fake = {"side": "sell" if position > 0 else "buy", "role": "exit", "trade": tid}
                apply_fill(fake, rem, price, bar_idx, time_ms)
        short = -cash if cash < -dust else 0.0
        if fills:
            trades[fills[-1]["trade"]]["pnl"] += short
        ruined = {"bar": bar_idx, "short": short}

    for idx, raw in enumerate(bars):
        if ruined is not None:
            equity.append(0.0)
            continue
        b_end = end_times[idx]
        if not pending and not open_map and position == 0 and cash > dust:
            settle(b_end - 1)
            equity.append(equity_at(raw["close"]))
            decide(idx)
            continue

        b_open = Decimal(str(raw["open"]))
        b_high = Decimal(str(raw["high"]))
        b_low = Decimal(str(raw["low"]))
        b_close = Decimal(str(raw["close"]))
        b_vol = Decimal(str(raw["volume"]))
        high_first = (b_high - b_open) < (b_open - b_low)
        span = b_end - raw["time"]
        share = (b_vol / Decimal(4)).quantize(Decimal("0.000000000000000001"), rounding=ROUND_DOWN)
        last_share = b_vol - share * Decimal(3)
        legs = [
            ("O", raw["time"], b_open, share),
            ("H" if high_first else "L", raw["time"] + span // 3, b_high if high_first else b_low, share),
            ("L" if high_first else "H", raw["time"] + (2 * span) // 3, b_low if high_first else b_high, share),
            ("C", b_end - 1, b_close, last_share),
        ]

        leg_from = raw["open"]
        leg_to = raw["open"]
        leg_start = raw["time"]
        leg_end = raw["time"]
        cursor = raw["open"]
        clock = raw["time"]

        def check():
            if ruined is not None:
                return
            if closeout(cash, float(position), cursor) <= dust:
                do_ruin(cursor, idx, clock)

        def move(to_px: float):
            nonlocal cursor
            if (to_px - cursor) * (leg_to - leg_from) <= 0:
                return
            sz = float(position)
            if sz * (to_px - cursor) < 0 and closeout(cash, sz, to_px) <= dust:
                rp = ruin_price(cash, sz)
                px = min(max(rp, min(cursor, to_px)), max(cursor, to_px))
                when = leg_start + int(math.floor(((px - leg_from) / (leg_to - leg_from)) * (leg_end - leg_start)))
                d = meter.due(leg_end) if meter else None
                do_ruin(px, idx, max(clock, when if d is None else min(when, d - 1)))
            else:
                cursor = to_px

        def walk(to_px: float) -> bool:
            nonlocal clock
            while True:
                d = None if (ruined is not None or meter is None) else meter.due(leg_end)
                if d is None:
                    break
                px = (
                    leg_from + ((leg_to - leg_from) * max(0, d - leg_start)) / (leg_end - leg_start)
                    if leg_end > leg_start
                    else leg_from
                )
                if (px - to_px) * (leg_to - leg_from) > 0:
                    break
                move(px)
                if ruined is not None:
                    break
                clock = max(clock, d)
                settle(d)
                check()
            if ruined is None:
                move(to_px)
            return ruined is None

        active_orders = [it for it in pending if raw["time"] >= it["activeFrom"] and it["qty"] > it["filled"]]
        for k, (pt_name, pt_time, pt_price_dec, pt_vol) in enumerate(legs):
            pt_px = float(pt_price_dec)
            leg_from, leg_to = leg_to, pt_px
            leg_start, leg_end = leg_end, pt_time
            cursor = leg_from
            if k == 0:
                walk(cursor)
                check()
            if ruined is not None:
                break
            vol_left = pt_vol
            for item in active_orders:
                if ruined is not None:
                    break
                rem = item["qty"] - item["filled"]
                if rem <= 0:
                    continue
                if item["role"] == "exit":
                    rem = min(rem, abs(position))
                if rem <= 0 or vol_left <= 0:
                    continue
                if not walk(leg_to):
                    break
                take = floor_lot(min(rem, vol_left), qty_step, Decimal("0"))
                if take <= 0:
                    continue
                vol_left -= take
                item["filled"] += take
                is_buy = item["side"] == "buy"
                fill_px_dec = (pt_price_dec + slip) if is_buy else (pt_price_dec - slip)
                if slip > 0:
                    costs["slippage"] += float(slip * take)
                apply_fill(item, take, float(fill_px_dec), idx, pt_time)
                clock = max(clock, pt_time)
                check()
            if not walk(leg_to):
                break

        if ruined is not None:
            equity.append(0.0)
            continue
        pending = [it for it in pending if it["filled"] < it["qty"]]
        settle(b_end - 1)
        check()
        equity.append(0.0 if ruined is not None else equity_at(raw["close"]))
        if ruined is None:
            decide(idx)

    if pending and bars:
        skipped.append({"bar": len(bars) - 1, "reason": "unfilled"})
    if bars:
        last_close = bars[-1]["close"]
        for h in open_map.values():
            tr = h["trade"]
            rem_q = float(h["entered"] - h["exited"])
            sign = 1.0 if tr["side"] == "long" else -1.0
            tr["pnl"] = (
                sign * (last_close - tr["entryPrice"]) * rem_q
                + sign * (h["exitValue"] - tr["entryPrice"] * float(h["exited"]))
                - tr["commission"]
                + h["funding"]
            )
    filled_trades = [t for t in trades if t["entryBar"] >= 0]
    renumber = {t["id"]: i for i, t in enumerate(filled_trades)}
    for f in fills:
        f["trade"] = renumber.get(f["trade"], f["trade"])
    for i, t in enumerate(filled_trades):
        t["id"] = i
    funding_res = meter.finish(end_times[-1] if bars else 0) if meter else None
    if funding_res and funding_res["kind"] == "ok":
        for ch in funding_res["charges"]:
            ch["trade"] = renumber.get(ch["trade"], ch["trade"])

    return {
        "trades": filled_trades,
        "fills": fills,
        "equity": equity,
        "skipped": skipped,
        "costs": costs,
        "funding": funding_res,
        "ruined": ruined,
    }


def run_backtest(bars, intents, **kwargs):
    outcome = simulate_strategy(bars, intents, **kwargs)
    if outcome["funding"] and outcome["funding"]["kind"] == "missing":
        no_f = dict(kwargs)
        no_f["funding_rows"] = None
        fallback = simulate_strategy(bars, intents, **no_f)
        fallback["funding"] = outcome["funding"]
        return fallback
    return outcome


def find_break_even(bars, intents, **kwargs):
    capital = kwargs["initial_capital"]

    def at(comm_pct: float):
        kw = dict(kwargs)
        kw["commission_percent"] = comm_pct
        kw["slippage_ticks"] = 0
        res = run_backtest(bars, intents, **kw)
        net = (res["equity"][-1] if res["equity"] else capital) - capital
        return res, net

    free_res, net = at(0.0)
    f_res = free_res["funding"]
    funding_usdt = sum(c["amount"] for c in f_res["charges"]) if (f_res and f_res["kind"] == "ok") else None
    turnover = sum(f["qty"] * f["price"] for f in free_res["fills"])
    noise = max(capital, turnover) * 1e-12
    zero = max(net * 1e-6, noise)
    if net <= noise or turnover <= 0:
        return {"zeroCostNetUsdt": round(net, 2), "fundingUsdt": None if funding_usdt is None else round(funding_usdt, 2), "breakEvenCommissionPct": None, "exact": True}
    low, low_net = 0.0, net
    guess = (net / turnover) * 100.0
    _, val = at(guess)
    if abs(val) <= zero:
        return {"zeroCostNetUsdt": round(net, 2), "fundingUsdt": None if funding_usdt is None else round(funding_usdt, 2), "breakEvenCommissionPct": round(guess, 5), "exact": True}
    while val > zero and guess < 100.0:
        low, low_net = guess, val
        guess *= 2.0
        _, val = at(guess)
    if val > zero:
        return {"zeroCostNetUsdt": round(net, 2), "fundingUsdt": None if funding_usdt is None else round(funding_usdt, 2), "breakEvenCommissionPct": None, "exact": False}
    high, high_net = guess, val
    for step in range(40):
        if high - low <= max(high, 1e-6) * 1e-4:
            break
        if step % 3 == 2 or abs(low_net - high_net) <= noise:
            mid = (low + high) / 2.0
        else:
            mid = low + (high - low) * (low_net / (low_net - high_net))
            if not (low < mid < high):
                mid = (low + high) / 2.0
        _, mval = at(mid)
        if abs(mval) <= zero:
            return {"zeroCostNetUsdt": round(net, 2), "fundingUsdt": None if funding_usdt is None else round(funding_usdt, 2), "breakEvenCommissionPct": round(mid, 5), "exact": True}
        if mval > 0:
            low, low_net = mid, mval
        else:
            high, high_net = mid, mval
    return {"zeroCostNetUsdt": round(net, 2), "fundingUsdt": None if funding_usdt is None else round(funding_usdt, 2), "breakEvenCommissionPct": round(high, 5), "exact": abs(high_net) <= zero}


def depth_impact_rate(side: str, qty_btc: float, bar_vol_usdt: float, median_bar_vol_usdt: float, levels: list[dict[str, Any]]) -> float:
    target_side = "ask" if side == "buy" else "bid"
    side_levels = [lvl for lvl in levels if lvl["side"] == target_side]
    if not side_levels or qty_btc <= 0:
        return 0.0
    top_px = side_levels[0]["price"]
    scale = max(0.2, min(3.0, bar_vol_usdt / max(1.0, median_bar_vol_usdt)))
    remaining = qty_btc
    weighted_offset = 0.0
    total_depth_btc = 0.0
    max_rel_offset = 0.0
    for lvl in side_levels:
        avail_btc = lvl["contracts"] * CONTRACT_VAL_BTC * scale
        rel_offset = abs(lvl["price"] - top_px) / top_px
        max_rel_offset = max(max_rel_offset, rel_offset)
        total_depth_btc += avail_btc
        take = min(remaining, avail_btc)
        if take > 0:
            weighted_offset += take * rel_offset
            remaining -= take
        if remaining <= 1e-12:
            break
    if remaining > 1e-12:
        step_rel = max(max_rel_offset, 0.0005)
        excess_ratio = remaining / max(total_depth_btc, 0.1)
        tail_rel = max_rel_offset + 0.5 * excess_ratio * step_rel
        weighted_offset += remaining * tail_rel
    return weighted_offset / qty_btc


def max_drawdown_pct(equity: list[float]) -> float:
    peak = equity[0] if equity else INITIAL_CAPITAL
    worst = 0.0
    for v in equity:
        if v > peak:
            peak = v
        if peak > 0:
            dd = (peak - v) / peak
            if dd > worst:
                worst = dd
    return worst * 100.0


def annualized_sharpe(equity: list[float], bars_per_year: int = 8760) -> float:
    if len(equity) < 3:
        return 0.0
    rets = []
    for i in range(1, len(equity)):
        prev = equity[i - 1]
        if prev > 0:
            rets.append((equity[i] - prev) / prev)
    if len(rets) < 2:
        return 0.0
    mean = sum(rets) / len(rets)
    var = sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)
    sd = math.sqrt(var)
    if sd <= 1e-12:
        return 0.0
    return (mean / sd) * math.sqrt(bars_per_year)


def mulberry32(seed: int):
    state = seed & 0xFFFFFFFF

    def _next() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((state ^ (state >> 15)) * (1 | state)) & 0xFFFFFFFF
        t = (t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) ^ t
        t &= 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return _next


def quantile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(math.floor(p * len(sorted_vals)))))
    return sorted_vals[idx]


def evaluate_arm(bars, funding, book, median_bar_vol_usdt, intents, *, commission_percent, slippage_ticks, use_book_depth, use_funding, fill_on_close):
    if fill_on_close:
        sim_bars = []
        for idx, b in enumerate(bars):
            prev_close = bars[idx - 1]["close"] if idx > 0 else b["open"]
            sim_bars.append(
                {
                    "time": b["time"],
                    "open": prev_close,
                    "high": max(b["high"], prev_close),
                    "low": min(b["low"], prev_close),
                    "close": b["close"],
                    "volume": b["volCcy"] if use_book_depth else 1e9,
                }
            )
    else:
        sim_bars = [
            {
                "time": b["time"],
                "open": b["open"],
                "high": b["high"],
                "low": b["low"],
                "close": b["close"],
                "volume": b["volCcy"] if use_book_depth else 1e9,
            }
            for b in bars
        ]

    raw = run_backtest(
        sim_bars,
        intents,
        initial_capital=INITIAL_CAPITAL,
        commission_percent=commission_percent,
        slippage_ticks=slippage_ticks,
        tick_size=TICK_SIZE,
        qty_step=QTY_STEP,
        qty_value=QTY_VALUE,
        funding_rows=funding if use_funding else None,
        funding_gap=FUNDING_GAP_MS,
    )
    depth_by_bar: dict[int, float] = {}
    depth_by_trade: dict[int, float] = {}
    total_depth_cost = 0.0
    if use_book_depth:
        for fill in raw["fills"]:
            b = bars[fill["bar"]]
            bar_vol_usdt = b["volCcy"] * b["close"]
            impact = depth_impact_rate(fill["side"], fill["qty"], bar_vol_usdt, median_bar_vol_usdt, book)
            cost = fill["qty"] * fill["price"] * impact
            total_depth_cost += cost
            depth_by_bar[fill["bar"]] = depth_by_bar.get(fill["bar"], 0.0) + cost
            depth_by_trade[fill["trade"]] = depth_by_trade.get(fill["trade"], 0.0) + cost

    equity = []
    cum_depth = 0.0
    for i, eq in enumerate(raw["equity"]):
        cum_depth += depth_by_bar.get(i, 0.0)
        equity.append(max(0.0, eq - cum_depth))

    total_funding = sum(c["amount"] for c in raw["funding"]["charges"]) if (raw["funding"] and raw["funding"]["kind"] == "ok") else 0.0
    closed = [t for t in raw["trades"] if not t["open"]]
    trade_returns = []
    wins = 0
    for t in closed:
        net_pnl = t["pnl"] - depth_by_trade.get(t["id"], 0.0)
        if net_pnl > 0:
            wins += 1
        notional = t["quantity"] * t["entryPrice"]
        trade_returns.append(net_pnl / notional if notional > 0 else 0.0)

    final_eq = equity[-1] if equity else INITIAL_CAPITAL
    total_ret_pct = ((final_eq - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100.0
    return {
        "raw": raw,
        "equity": equity,
        "finalEquity": final_eq,
        "totalReturnPct": total_ret_pct,
        "maxDrawdownPct": max_drawdown_pct(equity),
        "sharpeAnnualized": annualized_sharpe(equity),
        "tradesCount": len(raw["trades"]),
        "closedTradesCount": len(closed),
        "winRatePct": (wins / len(closed) * 100.0) if closed else 0.0,
        "totalFeesUsdt": raw["costs"]["commission"],
        "totalSlippageUsdt": raw["costs"]["slippage"],
        "totalDepthCostUsdt": total_depth_cost,
        "totalFundingUsdt": total_funding,
        "fundingStatus": raw["funding"]["kind"] if raw["funding"] else "off",
        "ruinedBar": raw["ruined"]["bar"] if raw["ruined"] else None,
        "tradeReturns": trade_returns,
    }


def iso_utc(ms: int) -> str:
    return dt.datetime.fromtimestamp(ms / 1000.0, tz=dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def run_all() -> dict[str, Any]:
    bars, funding, book, median_bar_vol_usdt = load_dataset()
    base_intents = build_ema_intents(bars, FAST_BASE, SLOW_BASE)

    full_opts = dict(
        commission_percent=BASE_COMMISSION_PCT,
        slippage_ticks=BASE_SLIPPAGE_TICKS,
        use_book_depth=True,
        use_funding=True,
        fill_on_close=False,
    )
    baseline = evaluate_arm(bars, funding, book, median_bar_vol_usdt, base_intents, **full_opts)

    arm_specs = [
        ("full_realistic", "Baseline: fees + slippage + L2 depth + funding + next-bar open", full_opts),
        ("no_fees", "Remove commission (0%)", {**full_opts, "commission_percent": 0.0}),
        ("no_slippage", "Remove fixed slippage (0 ticks)", {**full_opts, "slippage_ticks": 0}),
        ("no_book_depth", "Remove L2 order-book depth impact & volume cap", {**full_opts, "use_book_depth": False}),
        ("no_funding", "Remove perpetual funding rate settlement", {**full_opts, "use_funding": False}),
        ("fill_on_close", "Assume same-bar close fill instead of next-bar open", {**full_opts, "fill_on_close": True}),
        (
            "all_naive",
            "Idealized: 0 fees, 0 slippage, infinite depth, 0 funding, close fill",
            dict(commission_percent=0.0, slippage_ticks=0, use_book_depth=False, use_funding=False, fill_on_close=True),
        ),
    ]

    arms = []
    for arm_id, desc, opts in arm_specs:
        res = baseline if arm_id == "full_realistic" else evaluate_arm(bars, funding, book, median_bar_vol_usdt, base_intents, **opts)
        arms.append(
            {
                "arm": arm_id,
                "description": desc,
                "finalEquity": round(res["finalEquity"], 2),
                "totalReturnPct": round(res["totalReturnPct"], 3),
                "equityDeltaUsdt": round(res["finalEquity"] - baseline["finalEquity"], 2),
                "returnDeltaPctPts": round(res["totalReturnPct"] - baseline["totalReturnPct"], 3),
                "maxDrawdownPct": round(res["maxDrawdownPct"], 3),
                "sharpeAnnualized": round(res["sharpeAnnualized"], 3),
                "tradesCount": res["tradesCount"],
                "closedTradesCount": res["closedTradesCount"],
                "winRatePct": round(res["winRatePct"], 2),
                "totalFeesUsdt": round(res["totalFeesUsdt"], 2),
                "totalSlippageUsdt": round(res["totalSlippageUsdt"], 2),
                "totalDepthCostUsdt": round(res["totalDepthCostUsdt"], 2),
                "totalFundingUsdt": round(res["totalFundingUsdt"], 2),
                "fundingStatus": res["fundingStatus"],
                "ruinedBar": res["ruinedBar"],
            }
        )

    be = find_break_even(
        bars,
        base_intents,
        initial_capital=INITIAL_CAPITAL,
        commission_percent=BASE_COMMISSION_PCT,
        slippage_ticks=BASE_SLIPPAGE_TICKS,
        tick_size=TICK_SIZE,
        qty_step=QTY_STEP,
        qty_value=QTY_VALUE,
        funding_rows=funding,
        funding_gap=FUNDING_GAP_MS,
    )

    # 1. Parameter perturbation (5x5 grid)
    fast_grid = [6, 8, 10, 12, 14]
    slow_grid = [20, 25, 30, 35, 40]
    cells = []
    for fast in fast_grid:
        for slow in slow_grid:
            res = evaluate_arm(bars, funding, book, median_bar_vol_usdt, build_ema_intents(bars, fast, slow), **full_opts)
            cells.append(
                {
                    "fast": fast,
                    "slow": slow,
                    "totalReturnPct": round(res["totalReturnPct"], 3),
                    "sharpeAnnualized": round(res["sharpeAnnualized"], 3),
                    "maxDrawdownPct": round(res["maxDrawdownPct"], 3),
                    "tradesCount": res["tradesCount"],
                }
            )
    cell_rets = sorted(c["totalReturnPct"] for c in cells)
    mean_cell_ret = sum(cell_rets) / len(cell_rets)
    std_cell_ret = math.sqrt(sum((v - mean_cell_ret) ** 2 for v in cell_rets) / (len(cell_rets) - 1))
    sorted_desc = sorted(cells, key=lambda c: c["totalReturnPct"], reverse=True)
    baseline_rank = next(i + 1 for i, c in enumerate(sorted_desc) if c["fast"] == FAST_BASE and c["slow"] == SLOW_BASE)

    # 2. Rolling walk-forward OOS (5 folds: 720h train -> 336h test, step 336h)
    train_bars, test_bars, step_bars = 720, 336, 336
    folds = []
    stitched_eq = [INITIAL_CAPITAL]
    running_cap = INITIAL_CAPITAL
    start = 0
    while start + train_bars + test_bars <= len(bars):
        train_slice = bars[start : start + train_bars]
        test_slice = bars[start + train_bars : start + train_bars + test_bars]
        train_end_ms = train_slice[-1]["time"] + 3_600_000
        test_end_ms = test_slice[-1]["time"] + 3_600_000
        train_f = [r for r in funding if train_slice[0]["time"] <= r["time"] < train_end_ms]
        test_f = [r for r in funding if test_slice[0]["time"] <= r["time"] < test_end_ms]

        best_fast, best_slow = FAST_BASE, SLOW_BASE
        best_score = float("-inf")
        best_is_ret = 0.0
        best_is_sharpe = 0.0
        for fast in fast_grid:
            for slow in slow_grid:
                res = evaluate_arm(train_slice, train_f, book, median_bar_vol_usdt, build_ema_intents(train_slice, fast, slow), **full_opts)
                if res["sharpeAnnualized"] > best_score:
                    best_score = res["sharpeAnnualized"]
                    best_fast, best_slow = fast, slow
                    best_is_ret = res["totalReturnPct"]
                    best_is_sharpe = res["sharpeAnnualized"]

        # Verify no look-ahead (matching runSplit invariant)
        combined = bars[start : start + train_bars + test_bars]
        combined_f = [r for r in funding if combined[0]["time"] <= r["time"] < test_end_ms]
        whole_res = run_backtest(
            combined,
            build_ema_intents(combined, best_fast, best_slow),
            initial_capital=INITIAL_CAPITAL,
            commission_percent=BASE_COMMISSION_PCT,
            slippage_ticks=BASE_SLIPPAGE_TICKS,
            tick_size=TICK_SIZE,
            qty_step=QTY_STEP,
            qty_value=QTY_VALUE,
            funding_rows=combined_f,
            funding_gap=FUNDING_GAP_MS,
        )
        is_only_res = run_backtest(
            train_slice,
            build_ema_intents(train_slice, best_fast, best_slow),
            initial_capital=INITIAL_CAPITAL,
            commission_percent=BASE_COMMISSION_PCT,
            slippage_ticks=BASE_SLIPPAGE_TICKS,
            tick_size=TICK_SIZE,
            qty_step=QTY_STEP,
            qty_value=QTY_VALUE,
            funding_rows=train_f,
            funding_gap=FUNDING_GAP_MS,
        )
        split_match = abs(is_only_res["equity"][-1] - whole_res["equity"][train_bars - 1]) < 1e-3

        oos_res = evaluate_arm(test_slice, test_f, book, median_bar_vol_usdt, build_ema_intents(test_slice, best_fast, best_slow), **full_opts)
        for i in range(1, len(oos_res["equity"])):
            prev_e = oos_res["equity"][i - 1]
            cur_e = oos_res["equity"][i]
            if prev_e > 0:
                running_cap *= cur_e / prev_e
            stitched_eq.append(running_cap)

        folds.append(
            {
                "fold": len(folds) + 1,
                "trainStartUtc": iso_utc(train_slice[0]["time"]),
                "testStartUtc": iso_utc(test_slice[0]["time"]),
                "testEndUtc": iso_utc(test_slice[-1]["time"]),
                "selectedFast": best_fast,
                "selectedSlow": best_slow,
                "isReturnPct": round(best_is_ret, 3),
                "oosReturnPct": round(oos_res["totalReturnPct"], 3),
                "isSharpe": round(best_is_sharpe, 3),
                "oosSharpe": round(oos_res["sharpeAnnualized"], 3),
                "oosTrades": oos_res["tradesCount"],
                "splitVerificationMatch": split_match,
            }
        )
        start += step_bars

    mean_is_ret = sum(f["isReturnPct"] for f in folds) / max(1, len(folds))
    mean_oos_ret = sum(f["oosReturnPct"] for f in folds) / max(1, len(folds))
    stitched_oos_ret = ((running_cap - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100.0

    # 3. Monte Carlo trade-order shuffle + bootstrap (10,000 trials, fixed seed 20270101)
    mc_seed = 20270101
    trials = 10_000
    rand = mulberry32(mc_seed)
    trade_rets = baseline["tradeReturns"]

    def eval_path(seq: list[float]):
        eq = 1.0
        peak = 1.0
        worst_dd = 0.0
        scale = QTY_VALUE / 100.0
        for r in seq:
            eq *= max(0.0, 1.0 + r * scale)
            if eq > peak:
                peak = eq
            dd = (peak - eq) / peak if peak > 0 else 1.0
            if dd > worst_dd:
                worst_dd = dd
        return (eq - 1.0) * 100.0, worst_dd * 100.0

    obs_ret, obs_dd = eval_path(trade_rets)
    work = list(trade_rets)
    n_tr = len(trade_rets)
    shuffle_dds = []
    boot_finals = []
    for _ in range(trials):
        for i in range(n_tr - 1, 0, -1):
            j = int(math.floor(rand() * (i + 1)))
            work[i], work[j] = work[j], work[i]
        shuffle_dds.append(eval_path(work)[1])
        boot = [trade_rets[int(math.floor(rand() * n_tr))] for _ in range(n_tr)]
        boot_finals.append(eval_path(boot)[0])

    shuffle_dds.sort()
    boot_finals.sort()
    buy_and_hold = ((bars[-1]["close"] - bars[0]["close"]) / bars[0]["close"]) * 100.0

    return {
        "executionMeta": {
            "executedAtUtc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "engine": "Python exact port of packages/execution/src/strategy-sim.ts + funding.ts + backtest-run.ts",
            "pythonVersion": platform.python_version(),
            "platform": platform.platform(),
            "machine": platform.machine(),
            "cpuCount": os.cpu_count(),
        },
        "dataset": {
            "source": "OKX Public API v5 (history-candles, funding-rate-history, books)",
            "instId": "BTC-USDT-SWAP",
            "interval": "1H",
            "barCount": len(bars),
            "fundingCount": len(funding),
            "bookLevelsPerSide": sum(1 for lvl in book if lvl["side"] == "bid"),
            "startUtc": iso_utc(bars[0]["time"]),
            "endUtc": iso_utc(bars[-1]["time"]),
            "buyAndHoldReturnPct": round(buy_and_hold, 3),
            "medianBarVolumeUsdt": round(median_bar_vol_usdt, 2),
        },
        "strategy": {
            "name": "Dual-EMA Crossover Long/Short",
            "fastPeriod": FAST_BASE,
            "slowPeriod": SLOW_BASE,
            "initialCapitalUsdt": INITIAL_CAPITAL,
            "qtyType": "percent_of_equity",
            "qtyValue": QTY_VALUE,
            "commissionPercent": BASE_COMMISSION_PCT,
            "slippageTicks": BASE_SLIPPAGE_TICKS,
            "tickSize": str(TICK_SIZE),
            "qtyStep": str(QTY_STEP),
        },
        "breakEven": be,
        "arms": arms,
        "robustness": {
            "parameterPerturbation": {
                "fastGrid": fast_grid,
                "slowGrid": slow_grid,
                "totalCells": len(cells),
                "positiveCells": sum(1 for c in cells if c["totalReturnPct"] > 0),
                "positiveRatioPct": round(sum(1 for c in cells if c["totalReturnPct"] > 0) / len(cells) * 100.0, 2),
                "meanReturnPct": round(mean_cell_ret, 3),
                "medianReturnPct": round(quantile(cell_rets, 0.5), 3),
                "minReturnPct": round(cell_rets[0], 3),
                "maxReturnPct": round(cell_rets[-1], 3),
                "stdReturnPct": round(std_cell_ret, 3),
                "baselineReturnPct": round(baseline["totalReturnPct"], 3),
                "baselineRank": baseline_rank,
                "cells": cells,
            },
            "rollingWalkForward": {
                "trainBars": train_bars,
                "testBars": test_bars,
                "stepBars": step_bars,
                "foldCount": len(folds),
                "positiveOosFolds": sum(1 for f in folds if f["oosReturnPct"] > 0),
                "meanIsReturnPct": round(mean_is_ret, 3),
                "meanOosReturnPct": round(mean_oos_ret, 3),
                "stitchedOosReturnPct": round(stitched_oos_ret, 3),
                "stitchedOosMaxDrawdownPct": round(max_drawdown_pct(stitched_eq), 3),
                "stitchedOosSharpe": round(annualized_sharpe(stitched_eq), 3),
                "isToOosRetentionRatio": round(mean_oos_ret / mean_is_ret, 3) if abs(mean_is_ret) > 1e-6 else None,
                "folds": folds,
            },
            "monteCarloShuffle": {
                "seed": mc_seed,
                "trials": trials,
                "closedTradesCount": len(trade_rets),
                "observedReturnPct": round(obs_ret, 3),
                "observedMaxDrawdownPct": round(obs_dd, 3),
                "shuffleMaxDdP5Pct": round(quantile(shuffle_dds, 0.05), 3),
                "shuffleMaxDdP50Pct": round(quantile(shuffle_dds, 0.5), 3),
                "shuffleMaxDdP95Pct": round(quantile(shuffle_dds, 0.95), 3),
                "shuffleMaxDdP99Pct": round(quantile(shuffle_dds, 0.99), 3),
                "shuffleMaxDdMaxPct": round(shuffle_dds[-1], 3),
                "probDdOver15Pct": round(sum(1 for v in shuffle_dds if v > 15.0) / trials * 100.0, 2),
                "probDdOver25Pct": round(sum(1 for v in shuffle_dds if v > 25.0) / trials * 100.0, 2),
                "probDdOver35Pct": round(sum(1 for v in shuffle_dds if v > 35.0) / trials * 100.0, 2),
                "bootstrapFinalReturnP5Pct": round(quantile(boot_finals, 0.05), 3),
                "bootstrapFinalReturnP50Pct": round(quantile(boot_finals, 0.5), 3),
                "bootstrapFinalReturnP95Pct": round(quantile(boot_finals, 0.95), 3),
                "bootstrapProbLossPct": round(sum(1 for v in boot_finals if v < 0.0) / trials * 100.0, 2),
            },
        },
    }



def clean_num(obj: Any) -> Any:
    if isinstance(obj, bool) or obj is None:
        return obj
    if isinstance(obj, float):
        if math.isfinite(obj) and obj.is_integer():
            return int(obj)
        return obj
    if isinstance(obj, list):
        return [clean_num(x) for x in obj]
    if isinstance(obj, dict):
        return {k: clean_num(v) for k, v in obj.items()}
    return obj


def format_oxfmt_json(obj: Any, indent: int = 0) -> str:
    pad = " " * indent
    if isinstance(obj, dict):
        if not obj:
            return "{}"
        items = []
        for k, v in obj.items():
            items.append(f'{pad}  {json.dumps(k)}: {format_oxfmt_json(v, indent + 2)}')
        return "{\n" + ",\n".join(items) + f"\n{pad}}}"
    if isinstance(obj, list):
        if not obj:
            return "[]"
        if all(isinstance(x, (int, float, str, bool)) or x is None for x in obj):
            inline = "[" + ", ".join(json.dumps(x) for x in obj) + "]"
            if indent + len(inline) <= 110:
                return inline
        items = [f"{pad}  {format_oxfmt_json(x, indent + 2)}" for x in obj]
        return "[\n" + ",\n".join(items) + f"\n{pad}]"
    return json.dumps(obj)


if __name__ == "__main__":
    report = clean_num(run_all())
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    out_file = RESULTS_DIR / "ablation-2027-01-backtest.json"
    out_file.write_text(format_oxfmt_json(report) + "\n", encoding="utf-8")
    print(f"WROTE {out_file} ({out_file.stat().st_size} bytes)")
    print(json.dumps({k: v for k, v in report.items() if k != "robustness"}, indent=2))
    rob = report["robustness"]
    print("PARAM_PERTURB:", {k: v for k, v in rob["parameterPerturbation"].items() if k != "cells"})
    print("WALK_FORWARD:", rob["rollingWalkForward"])
    print("MONTE_CARLO:", rob["monteCarloShuffle"])
