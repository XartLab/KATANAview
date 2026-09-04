"""FastAPI service wrapping the REAL vectorbt.pro engine for KATANAview backtest visualization.

Field names in responses mirror D:\\projects\\KATANAview\\lib\\vbt-data.ts exactly, so the
frontend can point at this service instead of its synthetic fixture with zero changes.

Data layer note: `load_ohlcv()` is the swap point. It fetches REAL daily OHLCV — Binance
klines for `XXX-USDT` crypto symbols, Yahoo Finance v8 chart API for everything else
(equities, HK/CN tickers, indices) — with an on-disk + in-memory cache, and falls back to
the deterministic synthetic generator (seeded by a stable hash of the symbol) if the fetch
or parse fails, or if too few real rows come back.
"""

from __future__ import annotations

import json
import re
import time
import urllib.request
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

import numpy as np
import pandas as pd
import vectorbtpro as vbt
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from registry import evaluate_factor_metrics, registry

# --------------------------------------------------------------------------------------
# App setup
# --------------------------------------------------------------------------------------

app = FastAPI(title="vbt-service", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3210",
        "http://localhost:3000",
        "http://localhost:3102",
        "http://127.0.0.1:3210",
        "http://127.0.0.1:3102",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

FEES = 0.0005
MAX_SWEEP_COMBOS = 400


# --------------------------------------------------------------------------------------
# Data layer (SWAP POINT): real market data (Binance / Yahoo) with synthetic fallback.
# --------------------------------------------------------------------------------------

_BINANCE_SYMBOL_RE = re.compile(r"^[A-Z]+-USDT$")
_FETCH_TIMEOUT_S = 10
_MIN_REAL_ROWS = 60
_CACHE_TTL_S = 30 * 60

_CACHE_DIR = Path(__file__).parent / ".cache"
_mem_cache: dict[tuple[str, int], tuple[float, pd.DataFrame, str]] = {}

# Last data_source resolved by load_ohlcv(), read by /backtest and /sweep right after the
# (single) load_ohlcv call in each request. Simpler than threading a return value through
# every strategy call site; fine because request handling is single-threaded per request.

_EVIDENCE_DIR = Path(__file__).with_name(".evidence")
_last_data_source: str = "synthetic"


def _cache_path(symbol: str, bars: int) -> Path:
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", symbol)
    return _CACHE_DIR / f"{safe}_{bars}.csv"


def _read_disk_cache(symbol: str, bars: int) -> pd.DataFrame | None:
    path = _cache_path(symbol, bars)
    if not path.exists():
        return None
    try:
        if time.time() - path.stat().st_mtime > _CACHE_TTL_S:
            return None
        return pd.read_csv(path, index_col=0, parse_dates=True)
    except Exception:
        return None


def _write_disk_cache(symbol: str, bars: int, df: pd.DataFrame) -> None:
    try:
        _CACHE_DIR.mkdir(parents=True, exist_ok=True)
        df.to_csv(_cache_path(symbol, bars))
    except Exception:
        pass  # cache is best-effort; never fail the request over it


def _http_get_json(url: str, headers: dict[str, str] | None = None) -> object:
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=_FETCH_TIMEOUT_S) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _fetch_binance(symbol: str, bars: int) -> pd.DataFrame:
    binance_symbol = symbol.replace("-", "")  # BTC-USDT -> BTCUSDT
    limit = min(bars, 1000)
    url = (
        "https://api.binance.com/api/v3/klines"
        f"?symbol={binance_symbol}&interval=1d&limit={limit}"
    )
    raw = _http_get_json(url)
    if not isinstance(raw, list) or not raw:
        raise ValueError(f"binance: empty/invalid klines response for {symbol}")

    rows = []
    index = []
    for k in raw:
        open_time_ms, open_price, high_price, low_price, close_price, volume = k[0], k[1], k[2], k[3], k[4], k[5]
        index.append(pd.Timestamp(int(open_time_ms), unit="ms", tz="UTC"))
        rows.append((float(open_price), float(high_price), float(low_price), float(close_price), float(volume)))

    df = pd.DataFrame(rows, columns=["Open", "High", "Low", "Close", "Volume"], index=pd.DatetimeIndex(index))
    df.index.name = None
    return df


def _yahoo_range_for_bars(bars: int) -> str:
    if bars <= 250:
        return "1y"
    if bars <= 500:
        return "2y"
    return "5y"


def _fetch_yahoo(symbol: str, bars: int) -> pd.DataFrame:
    rng = _yahoo_range_for_bars(bars)
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
        f"?range={rng}&interval=1d"
    )
    raw = _http_get_json(url, headers={"User-Agent": "Mozilla/5.0"})
    result = (raw or {}).get("chart", {}).get("result") or None
    if not result:
        raise ValueError(f"yahoo: no result for {symbol}")
    r0 = result[0]
    timestamps = r0.get("timestamp") or []
    quote = ((r0.get("indicators") or {}).get("quote") or [{}])[0]
    if not timestamps or not quote:
        raise ValueError(f"yahoo: missing timestamp/quote for {symbol}")

    df = pd.DataFrame(
        {
            "Open": quote.get("open"),
            "High": quote.get("high"),
            "Low": quote.get("low"),
            "Close": quote.get("close"),
            "Volume": quote.get("volume"),
        },
        index=pd.to_datetime(pd.Series(timestamps), unit="s", utc=True),
    )
    df.index.name = None
    df = df.dropna(subset=["Close"])
    if df.empty:
        raise ValueError(f"yahoo: all rows null-close for {symbol}")
    return df.tail(bars)


def _synthetic_ohlcv(symbol: str, bars: int) -> pd.DataFrame:
    """Deterministic synthetic daily OHLCV, seeded by a stable hash of the symbol.

    Same (symbol, bars) always produces the identical series (seeded RNG), so repeated
    frontend requests render identical charts when live data is unavailable.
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
        {"Open": open_, "High": high, "Low": low, "Close": close, "Volume": volume},
        index=index,
    )


def load_ohlcv(symbol: str, bars: int) -> pd.DataFrame:
    """Load real daily OHLCV for `symbol`, falling back to synthetic data on any failure.

    Routing: `XXX-USDT` symbols (e.g. BTC-USDT) go to Binance klines; everything else goes
    to the Yahoo Finance v8 chart API (equities, HK/CN tickers like 0700.HK / 600519.SS).

    Caching: in-memory dict + on-disk parquet under `.cache/`, both keyed by (symbol, bars),
    TTL 30 minutes, so restarts and repeated requests don't refetch.

    Sets module-level `_last_data_source` to 'binance' | 'yahoo' | 'synthetic' so callers
    (which invoke this once per request) can report it back in the response JSON.

    Real data may have fewer rows than `bars` requested (new listings, limited history) —
    that's fine, we run on what's available. Falls back to synthetic if fewer than
    `_MIN_REAL_ROWS` rows come back, or if the fetch/parse fails outright.
    """
    global _last_data_source

    cache_key = (symbol, bars)
    now = time.time()

    cached = _mem_cache.get(cache_key)
    if cached and now - cached[0] < _CACHE_TTL_S:
        _last_data_source = cached[2]
        return cached[1]

    disk_df = _read_disk_cache(symbol, bars)
    if disk_df is not None and len(disk_df) >= _MIN_REAL_ROWS:
        source = "binance" if _BINANCE_SYMBOL_RE.match(symbol) else "yahoo"
        _mem_cache[cache_key] = (now, disk_df, source)
        _last_data_source = source
        return disk_df

    is_binance = bool(_BINANCE_SYMBOL_RE.match(symbol))
    df: pd.DataFrame | None = None
    source = "synthetic"

    try:
        df = _fetch_binance(symbol, bars) if is_binance else _fetch_yahoo(symbol, bars)
        if df is None or len(df) < _MIN_REAL_ROWS:
            df = None
        else:
            source = "binance" if is_binance else "yahoo"
    except Exception as e:  # network/parse/timeout — fall back to synthetic
        print(f"[load_ohlcv] real fetch failed for {symbol} ({'binance' if is_binance else 'yahoo'}): {e}")
        df = None

    if df is None:
        df = _synthetic_ohlcv(symbol, bars)
        source = "synthetic"
    else:
        _write_disk_cache(symbol, bars, df)

    _mem_cache[cache_key] = (now, df, source)
    _last_data_source = source
    return df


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


class RegistryPayload(BaseModel):
    payload: dict[str, Any]


class FactorEvaluationRequest(BaseModel):
    symbol: str = "AAPL"
    params: dict[str, Any] = Field(default_factory=dict)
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


def run_backtest(symbol: str, strategy: str, params: dict, bars: int, init_cash: float) -> tuple["vbt.Portfolio", dict[str, Any]]:
    try:
        df = load_ohlcv(symbol, bars)
        entries, exits, snapshot = registry.evaluate_strategy(strategy, df, params)
    except KeyError:
        raise HTTPException(status_code=422, detail=f"unknown strategy: {strategy}")
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    pf = vbt.Portfolio.from_signals(
        df["Close"],
        entries,
        exits,
        init_cash=init_cash,
        fees=FEES,
        freq="1D",
    )
    return pf, snapshot



def write_run_evidence(
    req: BacktestRequest,
    snapshot: dict[str, Any],
    stats: dict[str, Any],
) -> dict[str, Any]:
    evidence_id = f"run-{uuid4().hex[:12]}"
    record = {
        "evidence_id": evidence_id,
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "request": req.model_dump(),
        "data_source": _last_data_source,
        "strategy_snapshot": snapshot,
        "stats": stats,
    }
    try:
        _EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
        path = _EVIDENCE_DIR / f"{evidence_id}.json"
        path.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return {"status": "persisted", "evidence_id": evidence_id}
    except OSError as exc:
        return {"status": "unavailable", "evidence_id": evidence_id, "reason": str(exc)}
# --------------------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------------------


@app.get("/health")
def health():
    return {"status": "ok", "engine": "vectorbtpro", "version": vbt.__version__, "data": "live"}
@app.get("/factors")
def factors(include_archived: bool = False):
    return registry.list("factor", include_archived)


@app.post("/factors", status_code=201)
def create_factor(payload: dict[str, Any]):
    try:
        return registry.upsert("factor", payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.get("/factors/{factor_id}")
def get_factor(factor_id: str):
    try:
        return registry.get("factor", factor_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"unknown factor: {factor_id}")


@app.post("/factors/{factor_id}/evaluate")
def evaluate_factor(factor_id: str, req: FactorEvaluationRequest):
    if req.bars < 30:
        raise HTTPException(status_code=422, detail="bars must be >= 30")
    try:
        factor = registry.get("factor", factor_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"unknown factor: {factor_id}")
    frame = load_ohlcv(req.symbol, req.bars)
    try:
        metrics = evaluate_factor_metrics(factor, frame, req.params)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return {
        **metrics,
        "source": "vbt",
        "data_source": _last_data_source,
    }

@app.put("/factors/{factor_id}")
def update_factor(factor_id: str, payload: dict[str, Any]):
    try:
        return registry.upsert("factor", payload, factor_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"unknown factor: {factor_id}")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.delete("/factors/{factor_id}")
def archive_factor(factor_id: str):
    try:
        return registry.archive("factor", factor_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"unknown factor: {factor_id}")


@app.get("/strategies")
def strategies(include_archived: bool = False):
    return registry.list("strategy", include_archived)


@app.post("/strategies", status_code=201)
def create_strategy(payload: dict[str, Any]):
    try:
        return registry.upsert("strategy", payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.get("/strategies/{strategy_id}")
def get_strategy(strategy_id: str):
    try:
        return registry.get("strategy", strategy_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"unknown strategy: {strategy_id}")


@app.put("/strategies/{strategy_id}")
def update_strategy(strategy_id: str, payload: dict[str, Any]):
    try:
        return registry.upsert("strategy", payload, strategy_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"unknown strategy: {strategy_id}")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.delete("/strategies/{strategy_id}")
def archive_strategy(strategy_id: str):
    try:
        return registry.archive("strategy", strategy_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"unknown strategy: {strategy_id}")


@app.post("/backtest")
def backtest(req: BacktestRequest):
    if req.bars < 30:
        raise HTTPException(status_code=422, detail="bars must be >= 30")
    pf, snapshot = run_backtest(req.symbol, req.strategy, req.params, req.bars, req.init_cash)
    index = pf.wrapper.index
    trades_arr = pf.trades.records_arr
    stats = build_stats(pf, trades_arr)
    evidence = write_run_evidence(req, snapshot, stats)

    return {
        "source": "vbt",
        "data_source": _last_data_source,
        "strategy_snapshot": snapshot,
        "evidence": evidence,
        "stats": stats,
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
    try:
        registry.get("strategy", req.strategy)
    except KeyError:
        raise HTTPException(status_code=422, detail=f"unknown strategy: {req.strategy}")

    df = load_ohlcv(req.symbol, req.bars)
    close = df["Close"]
    cells = []
    for x in req.x_values:
        for y in req.y_values:
            params = {req.x_name: x, req.y_name: y}
            try:
                entries, exits, _ = registry.evaluate_strategy(req.strategy, df, params)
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

    return {"source": "vbt", "data_source": _last_data_source, "cells": cells}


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
