"""FastAPI service wrapping the REAL vectorbt.pro engine for KATANAview backtest visualization.

Field names in responses mirror D:\\projects\\KATANAview\\lib\\vbt-data.ts exactly, so the
frontend can point at this service instead of its synthetic fixture with zero changes.

Data layer note: `load_ohlcv()` is the single swap point. It currently generates deterministic
synthetic OHLCV (seeded by a stable hash of the symbol) so repeated calls for the same
symbol+bars return identical series. Replace that one function with a real data feed later.
"""

from __future__ import annotations

import zlib
from typing import Literal

import numpy as np
import pandas as pd
import vectorbtpro as vbt
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# --------------------------------------------------------------------------------------
# App setup
# --------------------------------------------------------------------------------------

app = FastAPI(title="vbt-service", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3210",
        "http://localhost:3000",
        "http://127.0.0.1:3210",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

FEES = 0.0005
MAX_SWEEP_COMBOS = 400


# --------------------------------------------------------------------------------------
# Data layer (SWAP POINT): synthetic-for-now, deterministic per symbol+bars.
# --------------------------------------------------------------------------------------


def load_ohlcv(symbol: str, bars: int) -> pd.DataFrame:
    """Generate deterministic synthetic daily OHLCV for `symbol`.

    Same (symbol, bars) always produces the identical series (seeded RNG), so repeated
    frontend requests render identical charts. This is the ONLY function to replace when
    wiring in a real market data feed (e.g. tdxcli / k-atana rawdata) later.
    """
    seed = zlib.crc32(symbol.encode("utf-8")) & 0xFFFFFFFF
    rng = np.random.RandomState(seed)

    # Base price varied by symbol hash: $10 - $500
    base_price = 10.0 + (seed % 4900) / 10.0

    # Geometric random walk with realistic daily vol (1.5% - 3.5%), slight positive drift.
    drift = 0.0002 + (seed % 1000) / 1_000_000.0
    vol = 0.015 + (seed % 2000) / 100_000.0

    log_rets = rng.normal(loc=drift, scale=vol, size=bars)
    close = base_price * np.cumprod(1 + log_rets)
    close = np.maximum(close, 0.5)  # floor to avoid non-positive prices

    # Derive open/high/low from close with small intrabar noise.
    intrabar_noise = rng.uniform(0.002, 0.02, size=bars)
    open_ = np.empty(bars)
    open_[0] = close[0] * (1 - intrabar_noise[0])
    open_[1:] = close[:-1]
    high = np.maximum(open_, close) * (1 + intrabar_noise)
    low = np.minimum(open_, close) * (1 - intrabar_noise)
    volume = rng.uniform(1e5, 5e6, size=bars)

    end = pd.Timestamp.today().normalize()
    index = pd.date_range(end=end, periods=bars, freq="1D")

    return pd.DataFrame(
        {"open": open_, "high": high, "low": low, "close": close, "volume": volume},
        index=index,
    )


# --------------------------------------------------------------------------------------
# Strategies: produce (entries, exits) boolean Series from close + params.
# --------------------------------------------------------------------------------------


def strategy_ma_cross(close: pd.Series, params: dict) -> tuple[pd.Series, pd.Series]:
    fast_window = int(params.get("fast_window", 7))
    slow_window = int(params.get("slow_window", 26))
    if fast_window >= slow_window:
        raise ValueError("fast_window must be < slow_window")
    fast = vbt.MA.run(close, window=fast_window).ma
    slow = vbt.MA.run(close, window=slow_window).ma
    entries = (fast > slow) & (fast.shift(1) <= slow.shift(1))
    exits = (fast < slow) & (fast.shift(1) >= slow.shift(1))
    return entries.fillna(False), exits.fillna(False)


def strategy_rsi_reversion(close: pd.Series, params: dict) -> tuple[pd.Series, pd.Series]:
    rsi_window = int(params.get("rsi_window", 14))
    entry_level = float(params.get("entry_level", 30))
    exit_level = float(params.get("exit_level", 70))
    rsi = vbt.RSI.run(close, window=rsi_window).rsi
    entries = (rsi < entry_level) & (rsi.shift(1) >= entry_level)
    exits = (rsi > exit_level) & (rsi.shift(1) <= exit_level)
    return entries.fillna(False), exits.fillna(False)


def strategy_bbands_breakout(close: pd.Series, params: dict) -> tuple[pd.Series, pd.Series]:
    window = int(params.get("window", 20))
    alpha = float(params.get("alpha", 2.0))
    bb = vbt.BBANDS.run(close, window=window, alpha=alpha)
    upper = bb.upper
    middle = bb.middle
    entries = (close > upper) & (close.shift(1) <= upper.shift(1))
    exits = (close < middle) & (close.shift(1) >= middle.shift(1))
    return entries.fillna(False), exits.fillna(False)


STRATEGIES = {
    "ma_cross": strategy_ma_cross,
    "rsi_reversion": strategy_rsi_reversion,
    "bbands_breakout": strategy_bbands_breakout,
}

STRATEGY_CATALOG = [
    {
        "id": "ma_cross",
        "name": "双均线",
        "params": [
            {"name": "fast_window", "default": 7, "min": 2, "max": 60},
            {"name": "slow_window", "default": 26, "min": 5, "max": 250},
        ],
    },
    {
        "id": "rsi_reversion",
        "name": "RSI 反转",
        "params": [
            {"name": "rsi_window", "default": 14, "min": 2, "max": 60},
            {"name": "entry_level", "default": 30, "min": 1, "max": 49},
            {"name": "exit_level", "default": 70, "min": 51, "max": 99},
        ],
    },
    {
        "id": "bbands_breakout",
        "name": "布林突破",
        "params": [
            {"name": "window", "default": 20, "min": 2, "max": 100},
            {"name": "alpha", "default": 2.0, "min": 0.5, "max": 5.0},
        ],
    },
]


# --------------------------------------------------------------------------------------
# Pydantic request models
# --------------------------------------------------------------------------------------


class BacktestRequest(BaseModel):
    symbol: str
    strategy: str = "ma_cross"
    params: dict = Field(default_factory=dict)
    bars: int = 365
    init_cash: float = 100_000


class SweepRequest(BaseModel):
    symbol: str
    strategy: str = "ma_cross"
    x_name: str = "fast_window"
    y_name: str = "slow_window"
    x_values: list[float]
    y_values: list[float]
    bars: int = 365


# --------------------------------------------------------------------------------------
# Mapping helpers: vbt.pro Portfolio -> exact VbtStats / VbtTradeRecord / VbtSeriesPoint
# --------------------------------------------------------------------------------------


def _fmt_date(ts: pd.Timestamp) -> str:
    return ts.strftime("%Y-%m-%d")


def _fmt_duration(td: pd.Timedelta) -> str:
    """Human string like '65d 4h' or '17d', mirroring the frontend fixture's fmtDuration."""
    if pd.isna(td):
        return "0d"
    total_seconds = td.total_seconds()
    days = int(total_seconds // 86400)
    hours = round((total_seconds - days * 86400) / 3600)
    if hours >= 24:
        days += 1
        hours = 0
    return f"{days}d {hours}h" if hours > 0 else f"{days}d"


def _safe_float(v, default: float = 0.0) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    if not np.isfinite(f):
        return default
    return f


def build_stats(pf: "vbt.Portfolio", trades_arr: np.ndarray) -> dict:
    s = pf.stats(settings=dict(freq="1D"))

    total_trades = int(s.get("Total Trades", 0))
    closed_mask = trades_arr["status"] == vbt.pf_enums.TradeStatus.Closed
    open_mask = trades_arr["status"] == vbt.pf_enums.TradeStatus.Open
    total_closed = int(closed_mask.sum())
    total_open = int(open_mask.sum())
    open_pnl = float(trades_arr["pnl"][open_mask].sum()) if total_open else 0.0

    win_rate = _safe_float(s.get("Win Rate [%]"), 0.0) if total_closed else 0.0

    return {
        "start": _fmt_date(pd.Timestamp(s["Start Index"])),
        "end": _fmt_date(pd.Timestamp(s["End Index"])),
        "period": f"{int(pd.Timedelta(s['Total Duration']).days)} days",
        "start_value": round(_safe_float(s.get("Start Value")), 2),
        "end_value": round(_safe_float(s.get("End Value")), 2),
        "total_return": round(_safe_float(s.get("Total Return [%]")), 2),
        "benchmark_return": round(_safe_float(s.get("Benchmark Return [%]")), 2),
        "max_gross_exposure": round(_safe_float(s.get("Max Gross Exposure [%]")), 2),
        "total_fees_paid": round(_safe_float(s.get("Total Fees Paid")), 2),
        "max_dd": round(-abs(_safe_float(s.get("Max Drawdown [%]"))), 2),
        "max_dd_duration": _fmt_duration(pd.Timedelta(s["Max Drawdown Duration"])) if pd.notna(s.get("Max Drawdown Duration")) else "0d",
        "total_trades": total_trades,
        "total_closed_trades": total_closed,
        "total_open_trades": total_open,
        "open_trade_pnl": round(open_pnl, 2),
        "win_rate": round(win_rate, 1),
        "best_trade": round(_safe_float(s.get("Best Trade [%]")), 2),
        "worst_trade": round(_safe_float(s.get("Worst Trade [%]")), 2),
        "avg_winning_trade": round(_safe_float(s.get("Avg Winning Trade [%]")), 2),
        "avg_losing_trade": round(_safe_float(s.get("Avg Losing Trade [%]")), 2),
        "avg_winning_trade_duration": _fmt_duration(pd.Timedelta(s["Avg Winning Trade Duration"])) if pd.notna(s.get("Avg Winning Trade Duration")) else "0d",
        "avg_losing_trade_duration": _fmt_duration(pd.Timedelta(s["Avg Losing Trade Duration"])) if pd.notna(s.get("Avg Losing Trade Duration")) else "0d",
        "profit_factor": round(_safe_float(s.get("Profit Factor"), 99.99), 2),
        "expectancy": round(_safe_float(s.get("Expectancy")), 2),
        "sharpe_ratio": round(_safe_float(s.get("Sharpe Ratio")), 2),
        "calmar_ratio": round(_safe_float(s.get("Calmar Ratio")), 2),
        "omega_ratio": round(_safe_float(s.get("Omega Ratio"), 9.99), 2),
        "sortino_ratio": round(_safe_float(s.get("Sortino Ratio")), 2),
    }


def build_trades(pf: "vbt.Portfolio", index: pd.DatetimeIndex) -> list[dict]:
    arr = pf.trades.records_arr
    out = []
    n = len(index)
    for row in arr:
        entry_idx = int(row["entry_idx"])
        exit_idx = int(row["exit_idx"])
        direction = "Long" if int(row["direction"]) == vbt.pf_enums.TradeDirection.Long else "Short"
        status = "Closed" if int(row["status"]) == vbt.pf_enums.TradeStatus.Closed else "Open"
        entry_time = _fmt_date(index[entry_idx]) if 0 <= entry_idx < n else "—"
        exit_time = _fmt_date(index[exit_idx]) if 0 <= exit_idx < n else "—"
        out.append(
            {
                "id": int(row["id"]),
                "col": int(row["col"]),
                "size": round(_safe_float(row["size"]), 4),
                "entry_idx": entry_idx,
                "entry_price": round(_safe_float(row["entry_price"]), 2),
                "entry_fees": round(_safe_float(row["entry_fees"]), 2),
                "exit_idx": exit_idx if status == "Closed" else -1,
                "exit_price": round(_safe_float(row["exit_price"]), 2) if status == "Closed" else 0.0,
                "exit_fees": round(_safe_float(row["exit_fees"]), 2),
                "pnl": round(_safe_float(row["pnl"]), 2),
                "return": round(_safe_float(row["return"]) * 100, 2),
                "direction": direction,
                "status": status,
                "entry_time": entry_time,
                "exit_time": exit_time if status == "Closed" else "—",
            }
        )
    out.sort(key=lambda t: t["entry_idx"])
    return out


def build_equity(pf: "vbt.Portfolio") -> list[dict]:
    val = pf.value
    return [{"time": _fmt_date(ts), "value": round(float(v), 2)} for ts, v in val.items()]


def build_underwater(pf: "vbt.Portfolio") -> list[dict]:
    dd = pf.drawdown  # fraction, <= 0
    return [{"time": _fmt_date(ts), "value": round(float(v) * 100, 3)} for ts, v in dd.items()]


def build_monthly(pf: "vbt.Portfolio") -> list[dict]:
    rets = pf.returns
    monthly = rets.resample("ME").apply(lambda x: (1 + x).prod() - 1 if len(x) else np.nan)
    by_year: dict[int, list] = {}
    for ts, v in monthly.items():
        year = int(ts.year)
        by_year.setdefault(year, [None] * 12)
        month_idx = int(ts.month) - 1
        by_year[year][month_idx] = None if pd.isna(v) else round(float(v) * 100, 2)
    return [{"year": y, "months": months} for y, months in sorted(by_year.items())]


def build_mae_mfe(pf: "vbt.Portfolio") -> list[dict]:
    trades = pf.trades
    closed = trades.status_closed
    if closed.count() == 0:
        return []
    arr = closed.records_arr
    mfe_returns = closed.mfe_returns.values
    mae_returns = closed.mae_returns.values
    out = []
    for i, row in enumerate(arr):
        direction = "Long" if int(row["direction"]) == vbt.pf_enums.TradeDirection.Long else "Short"
        out.append(
            {
                "id": int(row["id"]),
                "direction": direction,
                "mfe_pct": round(_safe_float(mfe_returns[i]) * 100, 2),
                "mae_pct": round(_safe_float(mae_returns[i]) * 100, 2),
                "pnl": round(_safe_float(row["pnl"]), 2),
                "return_pct": round(_safe_float(row["return"]) * 100, 2),
            }
        )
    return out


# --------------------------------------------------------------------------------------
# Core backtest runner
# --------------------------------------------------------------------------------------


def run_backtest(symbol: str, strategy: str, params: dict, bars: int, init_cash: float) -> "vbt.Portfolio":
    if strategy not in STRATEGIES:
        raise HTTPException(status_code=422, detail=f"unknown strategy: {strategy}")
    df = load_ohlcv(symbol, bars)
    close = df["close"]
    try:
        entries, exits = STRATEGIES[strategy](close, params)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    pf = vbt.Portfolio.from_signals(
        close,
        entries,
        exits,
        init_cash=init_cash,
        fees=FEES,
        freq="1D",
    )
    return pf


# --------------------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------------------


@app.get("/health")
def health():
    return {"status": "ok", "engine": "vectorbtpro", "version": vbt.__version__}


@app.get("/strategies")
def strategies():
    return STRATEGY_CATALOG


@app.post("/backtest")
def backtest(req: BacktestRequest):
    if req.bars < 30:
        raise HTTPException(status_code=422, detail="bars must be >= 30")
    pf = run_backtest(req.symbol, req.strategy, req.params, req.bars, req.init_cash)
    index = pf.wrapper.index
    trades_arr = pf.trades.records_arr

    return {
        "source": "vbt",
        "stats": build_stats(pf, trades_arr),
        "trades": build_trades(pf, index),
        "equity": build_equity(pf),
        "underwater": build_underwater(pf),
        "monthly": build_monthly(pf),
        "mae_mfe": build_mae_mfe(pf),
    }


@app.post("/sweep")
def sweep(req: SweepRequest):
    n_combos_raw = len(req.x_values) * len(req.y_values)
    if n_combos_raw > MAX_SWEEP_COMBOS:
        raise HTTPException(
            status_code=422,
            detail=f"too many combos: {n_combos_raw} > {MAX_SWEEP_COMBOS}",
        )
    if req.strategy not in STRATEGIES:
        raise HTTPException(status_code=422, detail=f"unknown strategy: {req.strategy}")

    df = load_ohlcv(req.symbol, req.bars)
    close = df["close"]

    cells = []
    for x in req.x_values:
        for y in req.y_values:
            # skip invalid combos fast >= slow for ma_cross-like param pairs
            if req.strategy == "ma_cross" and req.x_name == "fast_window" and req.y_name == "slow_window" and x >= y:
                continue
            params = {req.x_name: x, req.y_name: y}
            try:
                entries, exits = STRATEGIES[req.strategy](close, params)
            except ValueError:
                continue
            if not entries.any():
                cells.append(
                    {
                        "param_x": x,
                        "param_y": y,
                        "total_return": 0.0,
                        "sharpe_ratio": 0.0,
                        "max_dd": 0.0,
                        "win_rate": 0.0,
                        "total_trades": 0,
                    }
                )
                continue
            pf = vbt.Portfolio.from_signals(close, entries, exits, init_cash=100_000, fees=FEES, freq="1D")
            s = pf.stats(settings=dict(freq="1D"))
            cells.append(
                {
                    "param_x": x,
                    "param_y": y,
                    "total_return": round(_safe_float(s.get("Total Return [%]")), 2),
                    "sharpe_ratio": round(_safe_float(s.get("Sharpe Ratio")), 2),
                    "max_dd": round(-abs(_safe_float(s.get("Max Drawdown [%]"))), 2),
                    "win_rate": round(_safe_float(s.get("Win Rate [%]")), 1),
                    "total_trades": int(s.get("Total Trades", 0)),
                }
            )

    return {"source": "vbt", "cells": cells}


# --------------------------------------------------------------------------------------
# Startup warmup: trigger numba JIT compilation on a tiny run so the first real user
# request isn't paying the ~20-30s first-compile tax.
# --------------------------------------------------------------------------------------


@app.on_event("startup")
def warmup():
    try:
        close = pd.Series(
            100 + np.cumsum(np.random.RandomState(0).normal(0, 1, 50)),
            index=pd.date_range("2024-01-01", periods=50, freq="1D"),
        )
        entries, exits = strategy_ma_cross(close, {"fast_window": 5, "slow_window": 15})
        pf = vbt.Portfolio.from_signals(close, entries, exits, init_cash=10_000, fees=FEES, freq="1D")
        _ = pf.stats(settings=dict(freq="1D"))
        _ = pf.trades.mfe_returns.values
        _ = pf.drawdown
        print("[warmup] numba JIT warmup complete")
    except Exception as e:  # pragma: no cover - warmup best-effort
        print(f"[warmup] warmup failed (non-fatal): {e}")
