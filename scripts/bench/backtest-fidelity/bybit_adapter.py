# SPDX-License-Identifier: AGPL-3.0-only
"""Standalone Bybit Linear Perpetual public historical trade & L2 orderbook adapter.

Note: In the restricted research sandbox, public.bybit.com and api.bybit.com
returned HTTP 403 (egress policy SCIENCE_SKILLS_ALLOWED), so Bybit is marked
"未实跑" in the empirical report. Run this script in an environment with direct
internet access to download and normalize Bybit perpetual tick & L2 data into
the exact same schema consumed by 01_microstructure_emp.py (--include-bybit).
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import socket
import time
from datetime import date, timedelta
from pathlib import Path

import pandas as pd
import requests

socket.setdefaulttimeout(30)

DEFAULT_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "DOGEUSDT"]
BYBIT_TRADES_BASE = "https://public.bybit.com/trading"
BYBIT_L2_URL = "https://api.bybit.com/v5/market/orderbook"


def daterange(start: str, end: str) -> list[str]:
    d0 = date.fromisoformat(start)
    d1 = date.fromisoformat(end)
    out = []
    cur = d0
    while cur <= d1:
        out.append(cur.isoformat())
        cur += timedelta(days=1)
    return out


def normalize_trade_gzip(gz_path: Path, norm_csv_path: Path) -> int:
    """Normalize raw Bybit daily trades CSV.gz into common schema:
    timestamp_ms (int64), price (float64), notional_usd (float64), side (+1 buy / -1 sell).
    """
    df = pd.read_csv(gz_path, compression="gzip")
    cols = {c.lower(): c for c in df.columns}
    ts_col = cols.get("timestamp", list(df.columns)[0])
    px_col = cols.get("price", "price")
    sz_col = cols.get("size", "size")
    sd_col = cols.get("side", "side")

    ts_raw = df[ts_col].astype("float64")
    # Bybit historical trades use Unix seconds with fractional ms; convert to int64 ms
    ts_ms = (ts_raw * 1000.0).round().astype("int64") if ts_raw.median() < 1e11 else ts_raw.astype("int64")
    px = df[px_col].astype("float64")
    sz = df[sz_col].astype("float64")
    sd = df[sd_col].astype(str).str.lower().map({"buy": 1, "sell": -1}).fillna(1).astype("int8")

    out = pd.DataFrame({
        "timestamp_ms": ts_ms,
        "price": px,
        "notional_usd": px * sz,
        "side": sd,
    }).sort_values("timestamp_ms", kind="mergesort")
    norm_csv_path.parent.mkdir(parents=True, exist_ok=True)
    out.to_csv(norm_csv_path, index=False)
    return int(len(out))


def fetch_daily_trades(out_dir: Path, symbols: list[str], start: str, end: str) -> list[dict]:
    records: list[dict] = []
    for sym in symbols:
        sym_dir = out_dir / "bybit_trades" / sym
        sym_dir.mkdir(parents=True, exist_ok=True)
        for ds in daterange(start, end):
            fname = f"{sym}{ds}.csv.gz"
            url = f"{BYBIT_TRADES_BASE}/{sym}/{fname}"
            dst = sym_dir / fname
            resp = requests.get(url, timeout=30, stream=True)
            if resp.status_code != 200:
                records.append({"symbol": sym, "date": ds, "url": url, "status": resp.status_code})
                continue
            h = hashlib.sha256()
            nbytes = 0
            with dst.open("wb") as f:
                for chunk in resp.iter_content(chunk_size=1 << 16):
                    if chunk:
                        f.write(chunk)
                        h.update(chunk)
                        nbytes += len(chunk)
            norm_path = out_dir / "bybit_normalized" / f"{sym}-trades-{ds}.csv"
            n_rows = normalize_trade_gzip(dst, norm_path)
            records.append({
                "symbol": sym,
                "date": ds,
                "url": url,
                "status": 200,
                "bytes": nbytes,
                "sha256": h.hexdigest(),
                "normalized_rows": n_rows,
            })
    return records


def capture_live_l2(out_dir: Path, symbols: list[str], duration_sec: int = 120, limit: int = 500) -> dict:
    l2_dir = out_dir / "bybit_live_l2"
    l2_dir.mkdir(parents=True, exist_ok=True)
    t_end = time.monotonic() + duration_sec
    counts = {s: 0 for s in symbols}
    while time.monotonic() < t_end:
        for sym in symbols:
            resp = requests.get(
                BYBIT_L2_URL,
                params={"category": "linear", "symbol": sym, "limit": str(limit)},
                timeout=30,
            )
            if resp.status_code == 200:
                payload = resp.json()
                with (l2_dir / f"{sym}_books.jsonl").open("a", encoding="utf-8") as f:
                    f.write(json.dumps(payload, separators=(",", ":")) + "\n")
                counts[sym] += 1
        time.sleep(4.0)
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch & normalize Bybit linear perpetual trades and L2 books.")
    parser.add_argument("--out-dir", type=Path, default=Path("data"))
    parser.add_argument("--symbols", nargs="+", default=DEFAULT_SYMBOLS)
    parser.add_argument("--start", default="2025-12-01")
    parser.add_argument("--end", default="2025-12-10")
    parser.add_argument("--l2-seconds", type=int, default=120)
    args = parser.parse_args()

    trade_recs = fetch_daily_trades(args.out_dir, args.symbols, args.start, args.end)
    l2_counts = capture_live_l2(args.out_dir, args.symbols, duration_sec=args.l2_seconds)
    manifest = {"trades": trade_recs, "live_l2_snapshots": l2_counts}
    (args.out_dir / "bybit_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
