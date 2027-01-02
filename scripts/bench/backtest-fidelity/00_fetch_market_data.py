#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""
00_fetch_market_data.py — Reproducible public perpetual market data acquisition
for Topic D (Backtest Fidelity & Strategy Credibility Calibration).

Sources:
  1. Binance USD-M Futures Public Historical Data (https://data.binance.vision/)
  2. OKX Perpetual Swaps Public Daily Trade Archives & Public API v5 (https://www.okx.com/)
  3. Bybit Public Data (logged honestly if egress-blocked; full adapter included)
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

socket.setdefaulttimeout(30)

BASE_DIR = Path(os.environ.get("BACKTEST_FIDELITY_DIR", Path(__file__).resolve().parent))
DATA_DIR = BASE_DIR / "data"
DOWNLOADS_DIR = BASE_DIR / ".downloads"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)

SYMBOLS_BINANCE = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "DOGEUSDT"]
SYMBOLS_OKX = ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "DOGE-USDT-SWAP"]
DATES_MAIN = [f"2025-12-{d:02d}" for d in range(1, 11)]  # Train: 01..06, Test: 07..10
DATES_BBO = ["2024-01-14", "2024-01-15", "2024-01-16"]    # Train: 14..15, Test: 16
MONTHS_PARTB = [f"2025-{m:02d}" for m in range(1, 13)]    # IS: 01..08, OOS: 09..12

USER_AGENT = "KATANAview-Research-BacktestFidelity/1.0"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def download_via_codex(url: str, dest: Path) -> tuple[bool, str]:
    """Optional fallback helper for environments with proxy single-response size limits."""
    helper_env = os.environ.get("LARGE_DOWNLOAD_HELPER", "")
    if not helper_env:
        return False, "LARGE_DOWNLOAD_HELPER not configured"
    helper = Path(helper_env)
    if not helper.exists():
        return False, "LARGE_DOWNLOAD_HELPER not found"
    tmp_name = f"bf_{dest.name}"
    dl_path = DOWNLOADS_DIR / tmp_name
    if dl_path.exists():
        dl_path.unlink()
    cmd = [sys.executable, str(helper), url, "--name", tmp_name]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        return False, "codex_download timeout (300s)"
    if proc.returncode != 0 or not dl_path.exists() or dl_path.stat().st_size == 0:
        err = (proc.stderr or proc.stdout or "").strip()[-300:]
        return False, f"codex_download rc={proc.returncode}: {err}"
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(dl_path), str(dest))
    return True, "ok_codex_download"


def download_url(url: str, dest: Path, max_retries: int = 2) -> dict[str, Any]:
    """Download URL to dest with resume-if-present, timeout=30s, and HTTP 413 codex_download fallback."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 128:
        return {
            "url": url,
            "path": str(dest.relative_to(BASE_DIR)),
            "status": "cached",
            "bytes": dest.stat().st_size,
            "sha256": sha256_file(dest),
        }

    last_err = ""
    for attempt in range(max_retries + 1):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                status_code = getattr(resp, "status", 200)
                tmp = dest.with_suffix(dest.suffix + ".part")
                with tmp.open("wb") as out:
                    shutil.copyfileobj(resp, out, length=1 << 18)
                tmp.replace(dest)
                return {
                    "url": url,
                    "path": str(dest.relative_to(BASE_DIR)),
                    "status": f"http_{status_code}",
                    "bytes": dest.stat().st_size,
                    "sha256": sha256_file(dest),
                    "downloaded_utc": datetime.now(timezone.utc).isoformat(),
                }
        except urllib.error.HTTPError as e:
            last_err = f"HTTP {e.code}: {e.reason}"
            if e.code == 413:
                ok, note = download_via_codex(url, dest)
                if ok:
                    return {
                        "url": url,
                        "path": str(dest.relative_to(BASE_DIR)),
                        "status": "http_413_via_codex_download",
                        "bytes": dest.stat().st_size,
                        "sha256": sha256_file(dest),
                        "downloaded_utc": datetime.now(timezone.utc).isoformat(),
                    }
                last_err = f"HTTP 413 fallback failed: {note}"
                break
            if e.code in (403, 404, 451):
                break
            time.sleep(1.5 * (attempt + 1))
        except Exception as e:
            last_err = f"{type(e).__name__}: {e}"
            time.sleep(1.5 * (attempt + 1))

    return {
        "url": url,
        "path": str(dest.relative_to(BASE_DIR)),
        "status": "failed",
        "error": last_err,
        "bytes": 0,
    }


def probe_bybit() -> list[dict[str, Any]]:
    urls = [
        "https://public.bybit.com/trading/BTCUSDT/",
        "https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT",
    ]
    out = []
    for u in urls:
        req = urllib.request.Request(u, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                out.append({"url": u, "status": getattr(resp, "status", 200), "note": "accessible"})
        except urllib.error.HTTPError as e:
            body = ""
            try:
                body = e.read().decode("utf-8", errors="ignore")[:240]
            except Exception:
                pass
            out.append({"url": u, "status": e.code, "reason": str(e.reason), "body_preview": body})
        except Exception as e:
            out.append({"url": u, "status": "error", "reason": f"{type(e).__name__}: {e}"})
    return out


def fetch_json(url: str) -> dict[str, Any] | None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def capture_okx_live_l2(duration_sec: int = 120) -> dict[str, Any]:
    """
    Capture synchronized OKX v5 400-level L2 orderbook snapshots (books?sz=400)
    and live tick trades (trades?limit=100) across BTC/ETH/SOL/DOGE perpetual swaps.
    """
    out_dir = DATA_DIR / "okx_live_l2"
    out_dir.mkdir(parents=True, exist_ok=True)
    summary: dict[str, Any] = {
        "started_utc": datetime.now(timezone.utc).isoformat(),
        "duration_target_sec": duration_sec,
        "symbols": {},
    }

    books_files = {sym: (out_dir / f"{sym}_books400.jsonl").open("w", encoding="utf-8") for sym in SYMBOLS_OKX}
    trades_files = {sym: (out_dir / f"{sym}_trades.jsonl").open("w", encoding="utf-8") for sym in SYMBOLS_OKX}
    counts = {sym: {"books": 0, "trades_batches": 0, "unique_trades": 0} for sym in SYMBOLS_OKX}
    seen_trade_ids: dict[str, set[str]] = {sym: set() for sym in SYMBOLS_OKX}

    t0 = time.monotonic()
    cycle = 0
    try:
        while time.monotonic() - t0 < duration_sec:
            cycle += 1
            for sym in SYMBOLS_OKX:
                if time.monotonic() - t0 >= duration_sec:
                    break
                recv_ms = int(time.time() * 1000)
                b_url = f"https://www.okx.com/api/v5/market/books?instId={sym}&sz=400"
                b_res = fetch_json(b_url)
                if b_res and b_res.get("code") == "0" and b_res.get("data"):
                    rec = b_res["data"][0]
                    books_files[sym].write(
                        json.dumps(
                            {
                                "recv_ms": recv_ms,
                                "ts": int(rec["ts"]),
                                "asks": rec["asks"],
                                "bids": rec["bids"],
                            }
                        )
                        + "\n"
                    )
                    counts[sym]["books"] += 1

                # Fetch recent trades every cycle as well
                t_url = f"https://www.okx.com/api/v5/market/trades?instId={sym}&limit=100"
                t_res = fetch_json(t_url)
                if t_res and t_res.get("code") == "0" and t_res.get("data"):
                    fresh = []
                    for tr in t_res["data"]:
                        tid = str(tr["tradeId"])
                        if tid not in seen_trade_ids[sym]:
                            seen_trade_ids[sym].add(tid)
                            fresh.append(
                                {
                                    "tid": tid,
                                    "px": tr["px"],
                                    "sz": tr["sz"],
                                    "side": tr["side"],
                                    "ts": int(tr["ts"]),
                                }
                            )
                    if fresh:
                        trades_files[sym].write(json.dumps({"recv_ms": recv_ms, "trades": fresh}) + "\n")
                        counts[sym]["trades_batches"] += 1
                        counts[sym]["unique_trades"] += len(fresh)
                # Respect OKX public rate limit (~20 req / 2s -> ~110ms per 2-req pair -> 0.16s sleep safe)
                time.sleep(0.14)
    finally:
        for f in books_files.values():
            f.close()
        for f in trades_files.values():
            f.close()

    summary["ended_utc"] = datetime.now(timezone.utc).isoformat()
    summary["elapsed_sec"] = round(time.monotonic() - t0, 2)
    summary["cycles"] = cycle
    summary["symbols"] = counts
    return summary


def main() -> None:
    t_start = time.monotonic()
    print("[00_fetch] Starting Topic D real perpetual market data acquisition...", flush=True)

    # 1. Build task list for small/medium parallel downloads (klines, funding, bookDepth)
    small_tasks: list[tuple[str, str, Path]] = []

    # 1a. Binance 2025-12 multi-timeframe klines (1m, 5m, 15m, 1h) + fundingRate
    for sym in SYMBOLS_BINANCE:
        for tf in ["1m", "5m", "15m", "1h"]:
            url = f"https://data.binance.vision/data/futures/um/monthly/klines/{sym}/{tf}/{sym}-{tf}-2025-12.zip"
            dest = DATA_DIR / "binance_klines" / f"{sym}-{tf}-2025-12.zip"
            small_tasks.append(("binance_klines_dec25", url, dest))

        # 12 months 1h klines + fundingRate for Part B real OOS validation
        for ym in MONTHS_PARTB:
            if ym != "2025-12":
                url_k = f"https://data.binance.vision/data/futures/um/monthly/klines/{sym}/1h/{sym}-1h-{ym}.zip"
                dest_k = DATA_DIR / "binance_klines_1h_2025" / f"{sym}-1h-{ym}.zip"
                small_tasks.append(("binance_klines_1h_2025", url_k, dest_k))
            url_f = f"https://data.binance.vision/data/futures/um/monthly/fundingRate/{sym}/{sym}-fundingRate-{ym}.zip"
            dest_f = DATA_DIR / "binance_funding_2025" / f"{sym}-fundingRate-{ym}.zip"
            small_tasks.append(("binance_funding_2025", url_f, dest_f))

        # Daily bookDepth for 2025-12-01..10
        for d in DATES_MAIN:
            url_d = f"https://data.binance.vision/data/futures/um/daily/bookDepth/{sym}/{sym}-bookDepth-{d}.zip"
            dest_d = DATA_DIR / "binance_bookDepth" / f"{sym}-bookDepth-{d}.zip"
            small_tasks.append(("binance_bookDepth", url_d, dest_d))

    # 2. Daily tick archives (may trigger 413 codex_download on large days)
    large_tasks: list[tuple[str, str, Path]] = []

    # 2a. Binance aggTrades 2025-12-01..10 across all 4 symbols
    for sym in SYMBOLS_BINANCE:
        for d in DATES_MAIN:
            url_a = f"https://data.binance.vision/data/futures/um/daily/aggTrades/{sym}/{sym}-aggTrades-{d}.zip"
            dest_a = DATA_DIR / "binance_aggTrades" / f"{sym}-aggTrades-{d}.zip"
            large_tasks.append(("binance_aggTrades_dec25", url_a, dest_a))

    # 2b. Binance bookTicker + aggTrades 2024-01-14..16 for SOLUSDT and DOGEUSDT (L1 tick-by-tick BBO)
    for sym in ["SOLUSDT", "DOGEUSDT"]:
        for d in DATES_BBO:
            url_bt = f"https://data.binance.vision/data/futures/um/daily/bookTicker/{sym}/{sym}-bookTicker-{d}.zip"
            dest_bt = DATA_DIR / "binance_bookTicker_2024" / f"{sym}-bookTicker-{d}.zip"
            large_tasks.append(("binance_bookTicker_2024", url_bt, dest_bt))

            url_at = f"https://data.binance.vision/data/futures/um/daily/aggTrades/{sym}/{sym}-aggTrades-{d}.zip"
            dest_at = DATA_DIR / "binance_aggTrades_2024" / f"{sym}-aggTrades-{d}.zip"
            large_tasks.append(("binance_aggTrades_2024", url_at, dest_at))

    # 2c. OKX daily tick trades 2025-12-01..10 across all 4 symbols
    for sym in SYMBOLS_OKX:
        for d in DATES_MAIN:
            ymd = d.replace("-", "")
            url_okx = f"https://www.okx.com/cdn/okex/traderecords/trades/daily/{ymd}/{sym}-trades-{d}.zip"
            dest_okx = DATA_DIR / "okx_trades" / f"{sym}-trades-{d}.zip"
            large_tasks.append(("okx_trades_dec25", url_okx, dest_okx))

    manifest: dict[str, Any] = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "sources": {
            "binance_vision": {
                "base_url": "https://data.binance.vision/",
                "official_repo": "https://github.com/binance/binance-public-data",
                "terms_note": "Public historical market data published by Binance Data Collection under MIT-licensed tooling repo; market data provided for public research/analysis.",
            },
            "okx_public": {
                "base_url": "https://www.okx.com/",
                "historical_archive_docs": "https://www.okx.com/historical-data",
                "api_docs": "https://www.okx.com/docs-v5/en/",
                "terms_note": "Public unauthenticated OKX historical trade archives and REST v5 market data endpoints.",
            },
            "bybit_public": {
                "base_url": "https://public.bybit.com/",
                "api_url": "https://api.bybit.com/v5/market/",
                "probe_results": probe_bybit(),
            },
        },
        "files": {},
        "okx_live_l2": {},
    }

    print(f"[00_fetch] Downloading {len(small_tasks)} small/medium files (8 workers)...", flush=True)
    results_by_group: dict[str, list[dict[str, Any]]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        fut_map = {ex.submit(download_url, url, dest): (grp, url, dest) for grp, url, dest in small_tasks}
        done_n = 0
        for fut in concurrent.futures.as_completed(fut_map):
            grp, url, dest = fut_map[fut]
            res = fut.result()
            results_by_group.setdefault(grp, []).append(res)
            done_n += 1
            if done_n % 30 == 0 or done_n == len(small_tasks):
                ok_n = sum(1 for g in results_by_group.values() for r in g if r["status"] != "failed")
                print(f"  small progress: {done_n}/{len(small_tasks)} (ok={ok_n})", flush=True)

    print(f"[00_fetch] Downloading {len(large_tasks)} tick/BBO archive files (3 workers)...", flush=True)
    # Use 3 workers so concurrent codex_download calls stay well-behaved
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        fut_map = {ex.submit(download_url, url, dest): (grp, url, dest) for grp, url, dest in large_tasks}
        done_n = 0
        for fut in concurrent.futures.as_completed(fut_map):
            grp, url, dest = fut_map[fut]
            res = fut.result()
            results_by_group.setdefault(grp, []).append(res)
            done_n += 1
            if done_n % 10 == 0 or done_n == len(large_tasks) or res["status"] == "failed":
                print(
                    f"  large progress: {done_n}/{len(large_tasks)} | {dest.name} -> {res['status']} ({res.get('bytes',0)/1e6:.2f} MB)",
                    flush=True,
                )

    for grp in results_by_group:
        results_by_group[grp].sort(key=lambda r: r["path"])
    manifest["files"] = results_by_group

    print("[00_fetch] Capturing 120s of synchronized OKX v5 400-level L2 orderbooks + tick trades...", flush=True)
    manifest["okx_live_l2"] = capture_okx_live_l2(duration_sec=120)
    print(f"  OKX live L2 capture complete: {manifest['okx_live_l2']['symbols']}", flush=True)

    # Summary stats
    total_files = sum(len(v) for v in results_by_group.values())
    ok_files = sum(1 for v in results_by_group.values() for r in v if r["status"] != "failed")
    total_bytes = sum(r.get("bytes", 0) for v in results_by_group.values() for r in v)
    manifest["summary"] = {
        "total_requested_files": total_files,
        "succeeded_files": ok_files,
        "failed_files": total_files - ok_files,
        "total_compressed_bytes": total_bytes,
        "total_compressed_mb": round(total_bytes / 1e6, 2),
        "elapsed_sec": round(time.monotonic() - t_start, 2),
    }

    manifest_path = DATA_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        f"[00_fetch] DONE in {manifest['summary']['elapsed_sec']}s: "
        f"{ok_files}/{total_files} files ({manifest['summary']['total_compressed_mb']} MB). "
        f"Bybit probes: {manifest['sources']['bybit_public']['probe_results']}",
        flush=True,
    )


if __name__ == "__main__":
    main()
