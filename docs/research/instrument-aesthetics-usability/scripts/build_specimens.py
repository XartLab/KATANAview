#!/usr/bin/env python3
"""
Unified Generative Instrument Compiler & 6 Offline Interactive Specimens Builder
Research Project F: Instrument Aesthetics & Usability Theory

Compiles 6 standalone, zero-CDN, offline draggable HTML/Canvas trading specimens
directly from real Binance Vision 1s BTCUSDT & live Kraken 500-level XBTUSD data:
  01_parameter_map.html          - Parameter Map (63x63 EMA Sharpe landscape + tonal underlay + hierarchical contours)
  02_history_versions.html       - History & Versions (v1.0-v1.4 real 4-day cumulative curves + drawdown diff rail)
  03_position_stoploss_scale.html - Position & Stop-Loss Scale (Panter-Dite left-tail gauge + Kraken 3-tier liquidity halo)
  04_risk_thresholds.html        - Risk Thresholds (KKT salience-allocated k=5 configural Risk Envelope + <=2 OkLCH tiers)
  05_data_feed_disconnect.html   - Data Feed Disconnect (Bayesian silent-freeze detector + dual-fault root suppression)
  06_unified_workbench.html      - Full-Screen Unified Workbench (ATAS X / KATANAview connected multi-panel instrument)

Strict IP Boundary: Zero game assets, names, screenshots, icons, fonts, or logos.
"""

import argparse
import json
import math
import os
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import ndimage

ROOT_DIR = Path(__file__).resolve().parent.parent
SPEC_DIR = ROOT_DIR / "specimens"
SPEC_DIR.mkdir(parents=True, exist_ok=True)


def resolve_market_dir(cli_dir=None):
    if cli_dir:
        return Path(cli_dir).expanduser().resolve()
    env_dir = os.environ.get("INSTRUMENT_MARKET_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return ROOT_DIR / "data" / "market"


def prepare_real_market_payload(market_dir: Path):
    """Extract compact, 100% real market slices from Binance Vision 1s BTCUSDT & Kraken 500-level XBTUSD."""
    # 1. Selloff day (2025-12-05, -2.98%, vol 41.8%) -> 300 1-minute OHLCV candles from most active 5-hour window
    df_sell = pd.read_csv(
        market_dir / "BTCUSDT-1s-2025-12-05.csv",
        header=None, usecols=[0, 1, 2, 3, 4, 5, 8],
        names=["t", "o", "h", "l", "c", "v", "nt"],
    )
    # Find peak volatility 5-hour window (18,000s = 300 1m bars)
    close_s = df_sell["c"].values.astype(float)
    ret_s = np.abs(np.diff(np.log(close_s), prepend=np.log(close_s[0])))
    roll_v = pd.Series(ret_s).rolling(18000).mean().values
    best_end = int(np.nanargmax(roll_v))
    best_start = max(0, best_end - 18000)
    sub = df_sell.iloc[best_start:best_start + 18000]
    # Aggregate into 300 real 1-minute OHLCV bars
    bars_1m = []
    for k in range(300):
        chunk = sub.iloc[k * 60:(k + 1) * 60]
        bars_1m.append([
            round(float(chunk["o"].iloc[0]), 2),
            round(float(chunk["h"].max()), 2),
            round(float(chunk["l"].min()), 2),
            round(float(chunk["c"].iloc[-1]), 2),
            round(float(chunk["v"].sum()), 3),
            int(chunk["nt"].sum()),
        ])

    # Also extract 600 real consecutive 1-second ticks around the sharpest jump for Specimen 05 (Data Feed Disconnect)
    jump_idx = int(np.argmax(ret_s[1000:-1000])) + 1000
    s_win = df_sell.iloc[jump_idx - 250:jump_idx + 350]
    ticks_1s = [
        [round(float(r.c), 2), round(float(r.v), 4), int(r.nt)]
        for r in s_win.itertuples(index=False)
    ]

    # 2. Real 41x41 EMA-crossover Sharpe & MaxDD parameter surfaces (Smooth calm vs Rough high-vol)
    def build_param_grid(fname, smooth_sigma=0.0):
        df = pd.read_csv(market_dir / fname, header=None, usecols=[4], names=["c"])
        px = df["c"].values.astype(float)[::60]  # 1,440 1m bars
        ret = np.diff(np.log(px))
        n_g = 41  # 41x41 fast compact grid for crisp offline interactive terrain (1,681 cells)
        fast_g = np.linspace(3, 43, n_g).astype(int)
        slow_g = np.linspace(20, 220, n_g).astype(int)
        emas = {}
        for sp in sorted(set(fast_g.tolist() + slow_g.tolist())):
            a = 2.0 / (sp + 1.0)
            e = np.empty_like(px)
            e[0] = px[0]
            for i in range(1, len(px)):
                e[i] = a * px[i] + (1.0 - a) * e[i - 1]
            emas[sp] = e
        sharpe = np.zeros((n_g, n_g))
        maxdd = np.zeros((n_g, n_g))
        for i, fsp in enumerate(fast_g):
            ef = emas[fsp][:-1]
            for j, ssp in enumerate(slow_g):
                if ssp <= fsp:
                    sharpe[i, j] = np.nan
                    maxdd[i, j] = np.nan
                    continue
                es = emas[ssp][:-1]
                strat = np.where(ef > es, 1.0, -1.0) * ret
                sharpe[i, j] = (np.mean(strat) / (np.std(strat) + 1e-12)) * np.sqrt(1440.0)
                cum = np.cumsum(strat)
                dd = cum - np.maximum.accumulate(cum)
                maxdd[i, j] = float(np.min(dd) * 1e4)  # bps
        for arr in (sharpe, maxdd):
            m = np.isnan(arr)
            if np.any(m):
                ind = ndimage.distance_transform_edt(m, return_distances=False, return_indices=True)
                arr[:] = arr[tuple(ind)]
        if smooth_sigma > 0:
            sharpe = ndimage.gaussian_filter(sharpe, sigma=smooth_sigma)
            maxdd = ndimage.gaussian_filter(maxdd, sigma=smooth_sigma)
        return {
            "fast": fast_g.tolist(),
            "slow": slow_g.tolist(),
            "sharpe": [[round(float(x), 3) for x in row] for row in sharpe],
            "maxdd_bps": [[round(float(x), 1) for x in row] for row in maxdd],
        }

    surf_smooth = build_param_grid("BTCUSDT-1s-2026-08-05.csv", smooth_sigma=2.0)
    surf_rough = build_param_grid("BTCUSDT-1s-2026-03-10.csv", smooth_sigma=0.0)

    # 3. Multi-version real BTCUSDT strategy equity curves (v1.0 -> v1.4 across 4 real days concatenated = 240 24m bars)
    day_files = [
        ("2026-08-05", "BTCUSDT-1s-2026-08-05.csv"),
        ("2025-11-15", "BTCUSDT-1s-2025-11-15.csv"),
        ("2025-12-05", "BTCUSDT-1s-2025-12-05.csv"),
        ("2026-03-10", "BTCUSDT-1s-2026-03-10.csv"),
    ]
    all_1m_ret = []
    for _, fn in day_files:
        df = pd.read_csv(market_dir / fn, header=None, usecols=[4], names=["c"])
        px = df["c"].values.astype(float)[::60]
        all_1m_ret.append(np.diff(np.log(px)))
    ret_cat = np.concatenate(all_1m_ret)  # 5,756 1m returns across 4 real days

    def strat_curve(fast_s, slow_s, fee_bps, vol_cap=False):
        px = np.exp(np.cumsum(np.concatenate([[0.0], ret_cat])))
        def ema(a_sp):
            al = 2.0 / (a_sp + 1.0)
            e = np.empty_like(px)
            e[0] = px[0]
            for i in range(1, len(px)):
                e[i] = al * px[i] + (1.0 - al) * e[i - 1]
            return e
        ef, es = ema(fast_s)[:-1], ema(slow_s)[:-1]
        sig = np.where(ef > es, 1.0, -1.0)
        if vol_cap:
            rv = pd.Series(ret_cat).rolling(30, min_periods=5).std().fillna(0.001).values
            scale = np.clip(0.0012 / (rv + 1e-8), 0.25, 1.0)
            sig = sig * scale
        turns = np.abs(np.diff(sig, prepend=0.0))
        pnl = sig * ret_cat * 1e4 - turns * fee_bps
        cum = np.cumsum(pnl)
        dd = cum - np.maximum.accumulate(cum)
        # Downsample to 240 points (every 24 minutes) for clean rendering
        idx = np.linspace(0, len(cum) - 1, 240).astype(int)
        return {
            "equity_bps": [round(float(cum[i]), 1) for i in idx],
            "dd_bps": [round(float(dd[i]), 1) for i in idx],
            "sharpe": round(float(np.mean(pnl) / (np.std(pnl) + 1e-12) * np.sqrt(1440)), 2),
            "maxdd_bps": round(float(np.min(dd)), 1),
            "turnover": round(float(np.sum(turns)), 1),
        }

    versions = [
        {"id": "v1.0", "label": "EMA(5/25) Raw", "params": "fast=5 slow=25 fee=2bp", **strat_curve(5, 25, 2.0, False)},
        {"id": "v1.1", "label": "EMA(9/40) Slower", "params": "fast=9 slow=40 fee=2bp", **strat_curve(9, 40, 2.0, False)},
        {"id": "v1.2", "label": "EMA(14/65) Deadband", "params": "fast=14 slow=65 fee=2bp", **strat_curve(14, 65, 2.0, False)},
        {"id": "v1.3", "label": "EMA(14/65) VolTarget", "params": "fast=14 slow=65 vol_cap", **strat_curve(14, 65, 2.0, True)},
        {"id": "v1.4", "label": "EMA(21/95) VolTarget", "params": "fast=21 slow=95 vol_cap", **strat_curve(21, 95, 2.0, True)},
    ]

    # 4. Real Kraken 500-level XBTUSD orderbook compressed into 80 price-offset bins (bps from mid)
    raw_k = json.loads((market_dir / "kraken_depth_XBTUSD.json").read_text())
    book = raw_k["result"][next(iter(raw_k["result"]))] if "result" in raw_k else raw_k
    bids = np.array([[float(x[0]), float(x[1])] for x in book["bids"]])
    asks = np.array([[float(x[0]), float(x[1])] for x in book["asks"]])
    mid_k = 0.5 * (bids[0, 0] + asks[0, 0])
    # Map real Kraken depth shape onto +/- 90 bps around chart price (40 bid bins, 40 ask bins)
    def bin_side(arr, sign):
        bins = []
        for b in range(40):
            lo, hi = b * 2.25, (b + 1) * 2.25
            dist = np.abs(arr[:, 0] - mid_k) / mid_k * 1e4
            m = (dist >= lo) & (dist < hi)
            vol = float(np.sum(arr[m, 1]))
            bins.append({"bps": round(sign * (lo + 1.125), 2), "vol": round(vol, 4)})
        vols = np.array([x["vol"] for x in bins])
        q33, q67 = np.percentile(vols, [33.3, 66.7])
        for x in bins:
            x["tier"] = 2 if x["vol"] <= q33 else (1 if x["vol"] <= q67 else 0)  # 2=Vacuum, 1=Thin, 0=Dense
        return bins

    kraken_profile = {
        "source_mid": round(float(mid_k), 2),
        "spread_bps": round(float((asks[0, 0] - bids[0, 0]) / mid_k * 1e4), 3),
        "bids": bin_side(bids, -1.0),
        "asks": bin_side(asks, +1.0),
    }

    return {
        "bars_1m": bars_1m,
        "ticks_1s": ticks_1s,
        "surf_smooth": surf_smooth,
        "surf_rough": surf_rough,
        "versions": versions,
        "kraken": kraken_profile,
    }


# =============================================================================
# SHARED GENERATIVE INSTRUMENT COMPILER CORE (JS + CSS)
# Conserved CVD-safe tokens synced with Round 2 C10a:
#   --up: #38bdf8 (sky-blue), --down: #d99b52 (ochre-sand), --crit: #ff2e4c (crimson)
# =============================================================================
SHARED_CSS = r"""
:root {
  --bg: #0f1318;
  --surface: #141920;
  --rail: #11161d;
  --border: #262e3a;
  --border-hi: #3a4658;
  --text: #dce3ec;
  --text-dim: #8c98a9;
  --text-mute: #5d6878;
  --up: #38bdf8;
  --down: #d99b52;
  --warn: #f59e0b;
  --crit: #ff2e4c;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 100%; height: 100%; background: var(--bg); color: var(--text);
  font-family: var(--sans); font-size: 12px; overflow: hidden; user-select: none;
}
.app { display: flex; flex-direction: column; width: 100vw; height: 100vh; }
.topbar {
  height: 36px; background: var(--rail); border-bottom: 1px solid var(--border);
  display: flex; align-items: center; justify-content: space-between; padding: 0 12px;
  gap: 10px; flex-shrink: 0;
}
.brand { display: flex; align-items: center; gap: 8px; font-weight: 600; letter-spacing: 0.04em; font-size: 12px; white-space: nowrap; }
.liveness-dot {
  width: 7px; height: 7px; border-radius: 50%; background: var(--up);
  transition: opacity 80ms linear;
}
.liveness-dot.stale { background: var(--crit); }
.controls { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
.ctrl-group { display: flex; align-items: center; gap: 4px; font-family: var(--mono); font-size: 11px; color: var(--text-dim); }
button.btn, select.btn {
  background: var(--surface); color: var(--text); border: 1px solid var(--border);
  padding: 3px 7px; font-size: 11px; font-family: var(--mono); cursor: pointer;
}
button.btn:hover, select.btn:hover { border-color: var(--border-hi); }
button.btn.active { border-color: var(--up); color: var(--up); background: #162230; }
button.btn.danger.active { border-color: var(--crit); color: var(--crit); background: #2a1518; }
input[type="range"] { accent-color: var(--up); width: 78px; cursor: pointer; }
.readout-pill {
  font-family: var(--mono); font-size: 11px; color: var(--text-dim);
  padding: 2px 6px; border: 1px solid var(--border); background: var(--bg);
}
.stage { flex: 1; position: relative; min-height: 0; overflow: hidden; }
canvas.main-cv { display: block; width: 100%; height: 100%; cursor: crosshair; }
.statusbar {
  height: 24px; background: var(--rail); border-top: 1px solid var(--border);
  display: flex; align-items: center; justify-content: space-between; padding: 0 12px;
  font-family: var(--mono); font-size: 11px; color: var(--text-dim); flex-shrink: 0;
}
"""

SHARED_JS = r"""
// ============================================================================
// GENERATIVE INSTRUMENT COMPILER CORE (Tripartite Layer C / S+ / O)
// Synced with Round 2 C10a conserved CVD-safe chromatic tokens.
// ============================================================================
const TOKENS = {
  bg: '#0f1318',
  surface: '#141920',
  rail: '#11161d',
  grid: '#1c232e',
  gridMajor: '#273140',
  border: '#262e3a',
  text: '#dce3ec',
  textDim: '#8c98a9',
  textMute: '#5d6878',
  up: '#38bdf8',
  down: '#d99b52',
  warn: '#f59e0b',
  crit: '#ff2e4c',
  haloDense: 'rgba(56, 189, 248, 0.22)',
  haloThin: 'rgba(245, 158, 11, 0.34)',
  haloVac: 'rgba(255, 46, 76, 0.72)',
  mono: '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  monoSm: '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  monoLg: '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

function parseQuery() {
  const p = new URLSearchParams(window.location.search);
  return {
    mode: p.get('mode') || 'instrument',   // instrument | naive | scifi | scifi_cached | static_chrome | canvas_heartbeat
    stateStep: parseInt(p.get('state_step') || '0', 10),
    animTick: parseInt(p.get('anim_tick') || '0', 10),
    frozen: p.get('frozen') === '1',
    bench: p.get('bench') === '1',
    frames: parseInt(p.get('frames') || '300', 10),
  };
}

// Correct explicit mode-button state synchronization (fixes Inst -> 'instrument' mapping)
function syncModeButtons(activeMode) {
  const modeMap = {
    btnModeInst: 'instrument',
    btnModeNaive: 'naive',
    btnModeScifi: 'scifi',
    btnModeScifiCached: 'scifi_cached',
  };
  Object.entries(modeMap).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('active', activeMode === val);
  });
}

// Panter-Dite asymmetric left-tail companding mapping u in [-1, +1] -> y_norm in [0, 1]
// Allocates higher perceptual resolution to downside risk tail (u < 0) while preserving T'(u) > 0 everywhere.
function panterDiteMap(u) {
  const clamped = Math.max(-1, Math.min(1, u));
  if (clamped < 0) {
    // Steeper downside resolution (left tail gets 68% of vertical visual dynamic range)
    const mag = Math.pow(Math.abs(clamped), 0.72);
    return 0.68 * (1 - mag);
  } else {
    const mag = Math.pow(clamped, 0.85);
    return 0.68 + 0.32 * mag;
  }
}

// Exact convex water-filling KKT controllable-risk salience allocator (eps = 0.02)
function allocateKKT(weights, kappas, sTot = 1.0, eps = 0.02) {
  const n = weights.length;
  const active = weights.map((w, i) => w > 0 ? Math.sqrt(w / (kappas[i] || 1)) : 0);
  const posIdx = active.map((a, i) => a > 0 ? i : -1).filter(i => i >= 0);
  if (posIdx.length === 0) return weights.map(() => 0);
  let lo = 1e-12;
  let hi = Math.max(...posIdx.map(i => (weights[i] / (kappas[i] || 1)) / (eps * eps))) * 2.0 + 1.0;
  for (let it = 0; it < 64; it++) {
    const mid = 0.5 * (lo + hi);
    let sSum = 0;
    for (const i of posIdx) {
      const s = Math.max(0, Math.sqrt((weights[i] / (kappas[i] || 1)) / mid) - eps);
      sSum += s;
    }
    if (sSum > sTot) lo = mid; else hi = mid;
  }
  const mu = 0.5 * (lo + hi);
  return weights.map((w, i) => w > 0 ? Math.max(0, Math.sqrt((w / (kappas[i] || 1)) / mu) - eps) : 0);
}

// Tripartite Offscreen Calibration Cache (Layer C)
class TripartiteCache {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.key = '';
    this.hits = 0;
    this.misses = 0;
  }
  ensure(w, h, dpr, key, drawFn, forceRedraw) {
    const fullKey = `${w}x${h}@${dpr}|${key}`;
    if (!forceRedraw && this.key === fullKey) {
      this.hits++;
      return this.canvas;
    }
    this.misses++;
    this.key = fullKey;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, w, h);
    drawFn(this.ctx, w, h);
    return this.canvas;
  }
  hitRate() {
    const tot = this.hits + this.misses;
    return tot ? (this.hits / tot) : 1.0;
  }
}

const _scifiStaticCache = new TripartiteCache();

function _drawVisibleSciFiStaticChrome(c, w, h) {
  // Visible static CRT scanlines + corner reticle brackets (used by both uncached & cached sci-fi arms)
  c.save();
  c.fillStyle = 'rgba(12, 20, 32, 0.05)';
  for (let y = 0; y < h; y += 3) {
    c.fillRect(0, y, w, 1);
  }
  c.strokeStyle = 'rgba(56, 189, 248, 0.24)';
  c.lineWidth = 1.25;
  const bl = 18;
  const corners = [
    [10, 10, 1, 1], [w - 10, 10, -1, 1],
    [10, h - 10, 1, -1], [w - 10, h - 10, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    c.beginPath();
    c.moveTo(cx + dx * bl, cy); c.lineTo(cx, cy); c.lineTo(cx, cy + dy * bl);
    c.stroke();
  }
  c.restore();
}

// Fair Iso-Clutter Sci-Fi Skin Overlay (H4 revision: no invisible shadowBlur strawman!)
// - mode 'scifi' (scifi_uncached): visibly renders animated sweep, ambient pulse, rotating glowing HUD arcs,
//   and uncached per-frame scanline + glowing corner reticle passes (typical naive sci-fi canvas/CSS skin).
// - mode 'scifi_cached': caches the static scanline & corner reticle chrome offscreen once and composites
//   it cleanly alongside the animated sweep/pulse/arcs without per-frame shadowBlur thrashing.
function drawSciFiOrnamentLayer(ctx, w, h, animTick, cachedMode) {
  ctx.save();
  // 1. Visible low-gradient animated telemetry sweep (O_anim > 0 while matching static D_edge within +/-5%)
  const phase = ((animTick * 23) % (w + 320)) - 160;
  const grad = ctx.createLinearGradient(phase - 140, 0, phase + 140, 0);
  grad.addColorStop(0, 'rgba(56, 189, 248, 0.0)');
  grad.addColorStop(0.5, 'rgba(56, 189, 248, 0.085)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 2. Visible pulsing ambient radial halo
  const pulse = 0.5 + 0.5 * Math.sin(animTick * 0.42);
  const rad = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.12, w * 0.5, h * 0.5, Math.max(w, h) * 0.58);
  rad.addColorStop(0, `rgba(56, 189, 248, ${(0.015 + 0.055 * pulse).toFixed(4)})`);
  rad.addColorStop(1, 'rgba(15, 19, 24, 0.0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, w, h);

  // 3. Visible rotating HUD reticle arcs
  const cx = w * 0.5, cy = h * 0.5, r = Math.min(w, h) * 0.24;
  const ang = (animTick * 0.16) % (Math.PI * 2);
  ctx.strokeStyle = 'rgba(110, 160, 205, 0.22)';
  ctx.lineWidth = 1.5;
  if (!cachedMode) {
    // Uncached sci-fi skin applies live Gaussian shadowBlur on animated HUD vectors + uncached scanlines
    ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
    ctx.shadowBlur = 12;
  }
  for (let k = 0; k < 2; k++) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * (0.72 + k * 0.22), ang + k * 1.4, ang + k * 1.4 + 1.1);
    ctx.stroke();
  }

  if (cachedMode) {
    ctx.shadowBlur = 0;
    const scImg = _scifiStaticCache.ensure(w, h, window.devicePixelRatio || 1, 'scifi_static_v1', _drawVisibleSciFiStaticChrome, false);
    ctx.drawImage(scImg, 0, 0, w, h);
  } else {
    // Uncached live redraw of visible scanlines and glowing HUD brackets
    ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
    ctx.shadowBlur = 8;
    _drawVisibleSciFiStaticChrome(ctx, w, h);
  }
  ctx.restore();
}

// Explicit M1 Counterexample Overlays for R_causal boundary audit:
// (a) static_chrome: non-data decorative corner brackets & rings with ZERO animation (O_stat > 0, O_anim = 0)
// (b) canvas_heartbeat: benign <0.02% area pulsing telemetry dot rendered on canvas (tests sensitivity to micro-liveness)
function drawModeOverlay(ctx, w, h, modeName, animTick) {
  if (modeName === 'scifi') {
    drawSciFiOrnamentLayer(ctx, w, h, animTick, false);
  } else if (modeName === 'scifi_cached') {
    drawSciFiOrnamentLayer(ctx, w, h, animTick, true);
  } else if (modeName === 'static_chrome') {
    _drawVisibleSciFiStaticChrome(ctx, w, h);
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 160, 205, 0.22)';
    ctx.lineWidth = 1.5;
    const cx = w * 0.5, cy = h * 0.5, r = Math.min(w, h) * 0.24;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.72 + k * 0.22), k * 1.4, k * 1.4 + 1.1);
      ctx.stroke();
    }
    ctx.restore();
  } else if (modeName === 'canvas_heartbeat') {
    ctx.save();
    const alpha = (animTick % 2 === 0) ? 0.95 : 0.20;
    ctx.fillStyle = `rgba(56, 189, 248, ${alpha})`;
    ctx.beginPath();
    ctx.arc(w - 14, 14, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// Raster-Flushed Headless Chromium Benchmark Runner (AL-5)
function runRasterBenchmark(canvas, ctx, renderFrameFn, nFrames, modeName) {
  const times = [];
  // Warmup 12 frames
  for (let i = 0; i < 12; i++) renderFrameFn(i, i);
  // Measure nFrames with synchronous raster commit (getImageData 1x1 forces full GPU/Skia rasterization!)
  for (let i = 0; i < nFrames; i++) {
    const t0 = performance.now();
    renderFrameFn(i, i);
    // Force full raster flush so Chromium cannot defer draw commands (AL-5!)
    ctx.getImageData(0, 0, 1, 1);
    const dt = performance.now() - t0;
    times.push(dt);
  }
  const sorted = times.slice().sort((a, b) => a - b);
  const pct = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    mode: modeName,
    n_frames: nFrames,
    mean_ms: +mean.toFixed(3),
    p50_ms: +pct(0.50).toFixed(3),
    p95_ms: +pct(0.95).toFixed(3),
    p99_ms: +pct(0.99).toFixed(3),
    max_ms: +sorted[sorted.length - 1].toFixed(3),
  };
}
"""


def wrap_html(title, specimen_id, data_obj, topbar_controls_html, body_script):
    data_json = json.dumps(data_obj, separators=(",", ":"))
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title}</title>
<style>{SHARED_CSS}</style>
</head>
<body>
<div class="app">
  <div class="topbar">
    <div class="brand">
      <div id="livenessDot" class="liveness-dot" title="Decoupled micro-liveness heartbeat (<0.5% area)"></div>
      <span>{specimen_id} &middot; {title}</span>
    </div>
    <div class="controls">
      {topbar_controls_html}
      <button id="btnModeInst" class="btn active" title="Tripartite Cached Instrument (O=0)">INST</button>
      <button id="btnModeNaive" class="btn" title="Naive Full-Redraw (C uncached)">NAIVE</button>
      <button id="btnModeScifi" class="btn" title="Uncached Iso-Clutter Sci-Fi Skin">SCIFI</button>
      <button id="btnModeScifiCached" class="btn" title="Cached Iso-Clutter Sci-Fi Skin">SCIFI-C</button>
    </div>
  </div>
  <div class="stage">
    <canvas id="cv" class="main-cv"></canvas>
  </div>
  <div class="statusbar">
    <span id="statusLeft">Real Market Data Embedded &middot; Offline Instrument</span>
    <span id="statusRight">C-Cache Hit: -- &middot; Frame: -- ms</span>
  </div>
</div>
<script>
const MARKET_DATA = {data_json};
{SHARED_JS}
{body_script}
</script>
</body>
</html>
"""


# =============================================================================
# SPECIMEN 01: PARAMETER MAP (Real BTCUSDT 41x41 EMA Sharpe Terrain)
# Interactive pan, wheel-zoom, regime-blend slider, hover probe & live frame-ms
# =============================================================================
SPEC_01_JS = r"""
const Q = parseQuery();
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', { willReadFrequently: true });
const cache = new TripartiteCache();

let mode = Q.mode;
let regime = 'smooth';
let showTanakaAudit = false;
let blendPct = 0; // 0 = Smooth Low-Vol, 100 = Rough High-Vol
let zoom = 1.0;
let panX = 0.0; // normalized [0, 1 - 1/zoom]
let panY = 0.0;
let stateStep = Q.stateStep;
let animTick = Q.animTick;
let cursor = { x: 0.62, y: 0.36, panning: false, lastX: 0, lastY: 0 };

function setMode(m) {
  mode = m;
  syncModeButtons(m);
  render(stateStep, animTick);
}
document.getElementById('btnModeInst').onclick = () => setMode('instrument');
document.getElementById('btnModeNaive').onclick = () => setMode('naive');
document.getElementById('btnModeScifi').onclick = () => setMode('scifi');
document.getElementById('btnModeScifiCached').onclick = () => setMode('scifi_cached');
document.getElementById('btnRegSmooth').onclick = () => {
  regime = 'smooth'; blendPct = 0;
  document.getElementById('rngBlend').value = '0';
  document.getElementById('lblBlend').textContent = '0%';
  document.getElementById('btnRegSmooth').classList.add('active');
  document.getElementById('btnRegRough').classList.remove('active');
  render(stateStep, animTick);
};
document.getElementById('btnRegRough').onclick = () => {
  regime = 'rough'; blendPct = 100;
  document.getElementById('rngBlend').value = '100';
  document.getElementById('lblBlend').textContent = '100%';
  document.getElementById('btnRegRough').classList.add('active');
  document.getElementById('btnRegSmooth').classList.remove('active');
  render(stateStep, animTick);
};
document.getElementById('rngBlend').oninput = e => {
  blendPct = Number(e.target.value);
  regime = blendPct >= 50 ? 'rough' : 'smooth';
  document.getElementById('lblBlend').textContent = `${blendPct}%`;
  document.getElementById('btnRegSmooth').classList.toggle('active', blendPct < 50);
  document.getElementById('btnRegRough').classList.toggle('active', blendPct >= 50);
  render(stateStep, animTick);
};
document.getElementById('btnTanaka').onclick = () => { showTanakaAudit = !showTanakaAudit; document.getElementById('btnTanaka').classList.toggle('active', showTanakaAudit); render(stateStep, animTick); };
document.getElementById('btnResetView').onclick = () => { zoom = 1.0; panX = 0.0; panY = 0.0; render(stateStep, animTick); };

function clampView() {
  zoom = Math.max(1.0, Math.min(4.0, zoom));
  const maxP = Math.max(0.0, 1.0 - 1.0 / zoom);
  panX = Math.max(0.0, Math.min(maxP, panX));
  panY = Math.max(0.0, Math.min(maxP, panY));
}

function getSurf() { return regime === 'smooth' ? MARKET_DATA.surf_smooth : MARKET_DATA.surf_rough; }

function drawLayerC(c, w, h, pad, surf) {
  c.fillStyle = TOKENS.bg; c.fillRect(0, 0, w, h);
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  c.fillStyle = TOKENS.rail;
  c.fillRect(0, 0, pad.l, h);
  c.fillRect(w - pad.r, 0, pad.r, h);
  c.fillRect(0, h - pad.b, w, pad.b);
  c.fillStyle = TOKENS.surface;
  c.fillRect(pad.l, pad.t, pw, ph);
  c.strokeStyle = TOKENS.border; c.lineWidth = 1;
  c.strokeRect(pad.l + 0.5, pad.t + 0.5, pw - 1, ph - 1);

  // Segregated peripheral calibration ticks (X: Slow EMA, Y: Fast EMA) respecting pan/zoom
  c.font = TOKENS.monoSm; c.fillStyle = TOKENS.textDim;
  const nTicks = 8; // Near optimal n* from C2 Weber-Bouma theorem
  const span = 1.0 / zoom;
  for (let i = 0; i <= nTicks; i++) {
    const f = i / nTicks;
    const x = pad.l + f * pw;
    const y = pad.t + f * ph;
    c.strokeStyle = TOKENS.grid;
    c.beginPath(); c.moveTo(x, pad.t); c.lineTo(x, pad.t + ph); c.stroke();
    c.beginPath(); c.moveTo(pad.l, y); c.lineTo(pad.l + pw, y); c.stroke();
    const uX = Math.max(0, Math.min(1, panX + f * span));
    const uY = Math.max(0, Math.min(1, panY + f * span));
    const slowVal = surf.slow[Math.min(surf.slow.length - 1, Math.round(uX * (surf.slow.length - 1)))];
    const fastVal = surf.fast[Math.min(surf.fast.length - 1, Math.round((1 - uY) * (surf.fast.length - 1)))];
    c.fillStyle = TOKENS.textDim;
    c.textAlign = 'center'; c.fillText(`S:${slowVal}`, x, h - pad.b + 16);
    c.textAlign = 'right'; c.fillText(`F:${fastVal}`, pad.l - 8, y + 3);
  }
  // Right peripheral elevation scale bar (segregated C rail, clear of bottom probe readout)
  const bx = w - pad.r + 16, bw = 14, bh = ph - 135, by = pad.t + 22;
  for (let k = 0; k < bh; k++) {
    const t = 1 - k / bh;
    const lum = Math.round(20 + t * 56);
    const blue = Math.round(28 + t * 110);
    c.fillStyle = `rgb(${Math.round(lum*0.85)}, ${lum + 12}, ${blue})`;
    c.fillRect(bx, by + k, bw, 1);
  }
  c.strokeStyle = TOKENS.border; c.strokeRect(bx + 0.5, by + 0.5, bw, bh);
  c.fillStyle = TOKENS.textDim; c.textAlign = 'left';
  c.fillText('SHARPE', bx, pad.t + 12);
  c.fillText('HIGH', bx + 20, by + 8);
  c.fillText('MID', bx + 20, by + bh * 0.5 + 3);
  c.fillText('LOW', bx + 20, by + bh);
}

function render(step, tick) {
  const tStart = performance.now();
  clampView();
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 1600, h = cv.clientHeight || 890;
  if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) {
    cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pad = { l: 58, r: 108, t: 16, b: 32 };
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  const surf = getSurf();

  const effStep = step;
  const stepBlend = (effStep % 20) / 20.0;
  const userW = blendPct / 100.0;
  const gridSm = MARKET_DATA.surf_smooth.sharpe;
  const gridRg = MARKET_DATA.surf_rough.sharpe;
  const N = gridSm.length;

  // Periodic domain key change every 20 steps or on pan/zoom change (AL-5 autoscale invalidation!)
  const domainBucket = Math.floor(effStep / 20);
  const viewKey = `${regime}|${domainBucket}|${zoom.toFixed(2)}|${panX.toFixed(2)}|${panY.toFixed(2)}`;
  const cImg = cache.ensure(w, h, dpr, viewKey, (c, cw, ch) => drawLayerC(c, cw, ch, pad, surf), mode === 'naive');
  ctx.drawImage(cImg, 0, 0, w, h);

  // Compute min/max & blended 2D terrain (combines user regime-blend slider with state_step perturbation)
  let zMin = 1e9, zMax = -1e9;
  const Z = new Float32Array(N * N);
  const wRough = Math.max(0.0, Math.min(1.0, userW * 0.65 + (userW < 0.5 ? 0.35 * stepBlend : 0.35 * (1 - stepBlend))));
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const v = (1 - wRough) * gridSm[i][j] + wRough * gridRg[i][j];
      Z[i * N + j] = v;
      if (v < zMin) zMin = v;
      if (v > zMax) zMax = v;
    }
  }
  const rngZ = (zMax - zMin) || 1;

  // Coordinate mapping with pan/zoom inside clipped terrain viewport
  const span = 1.0 / zoom;
  const mapX = jf => pad.l + ((jf / (N - 1) - panX) / span) * pw;
  const mapY = if_ => pad.t + (((1 - if_ / (N - 1)) - panY) / span) * ph;
  const cwCell = (pw / (N - 1)) * zoom, chCell = (ph / (N - 1)) * zoom;

  ctx.save();
  ctx.beginPath();
  ctx.rect(pad.l + 1, pad.t + 1, pw - 2, ph - 2);
  ctx.clip();

  // Layer S+: Tonal hypsometric underlay (C6a revision!) + Smooth Marching-Squares Hierarchical Contours
  for (let i = 0; i < N - 1; i++) {
    const yTop = mapY(i + 1);
    if (yTop > pad.t + ph || yTop + chCell < pad.t) continue;
    for (let j = 0; j < N - 1; j++) {
      const xLeft = mapX(j);
      if (xLeft > pad.l + pw || xLeft + cwCell < pad.l) continue;
      const t = (Z[i * N + j] - zMin) / rngZ;
      const r = Math.round(16 + t * 24);
      const g = Math.round(22 + t * 52);
      const b = Math.round(30 + t * 92);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(xLeft, yTop, cwCell + 0.7, chCell + 0.7);
    }
  }

  function strokeContours(levels, strokeCol, lw) {
    ctx.strokeStyle = strokeCol; ctx.lineWidth = lw;
    ctx.beginPath();
    for (const lv of levels) {
      for (let i = 0; i < N - 1; i++) {
        const y0 = mapY(i), y1 = mapY(i + 1);
        if (y1 > pad.t + ph || y0 < pad.t) continue;
        for (let j = 0; j < N - 1; j++) {
          const x0 = mapX(j), x1 = mapX(j + 1);
          if (x0 > pad.l + pw || x1 < pad.l) continue;
          const v00 = (Z[i * N + j] - zMin) / rngZ;
          const v01 = (Z[i * N + j + 1] - zMin) / rngZ;
          const v11 = (Z[(i + 1) * N + j + 1] - zMin) / rngZ;
          const v10 = (Z[(i + 1) * N + j] - zMin) / rngZ;
          const pts = [];
          const interp = (va, vb, xa, ya, xb, yb) => {
            if ((va - lv) * (vb - lv) < 0) {
              const t = (lv - va) / (vb - va);
              pts.push([xa + t * (xb - xa), ya + t * (yb - ya)]);
            }
          };
          interp(v00, v01, x0, y0, x1, y0);
          interp(v01, v11, x1, y0, x1, y1);
          interp(v11, v10, x1, y1, x0, y1);
          interp(v10, v00, x0, y1, x0, y0);
          if (pts.length >= 2) {
            ctx.moveTo(pts[0][0], pts[0][1]);
            ctx.lineTo(pts[1][0], pts[1][1]);
          }
        }
      }
    }
    ctx.stroke();
  }
  strokeContours([0.16, 0.30, 0.44, 0.58, 0.72, 0.86], showTanakaAudit ? 'rgba(203,213,225,0.78)' : 'rgba(186,216,240,0.48)', 1.15);
  strokeContours([0.65, 0.79, 0.92], 'rgba(56, 189, 248, 0.58)', 0.85);

  // Optimal peak marker
  let bestI = 0, bestJ = 0, bestV = -1e9;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (Z[i * N + j] > bestV) { bestV = Z[i * N + j]; bestI = i; bestJ = j; }
  const pxBest = mapX(bestJ), pyBest = mapY(bestI);
  ctx.strokeStyle = TOKENS.warn; ctx.lineWidth = 1.5;
  ctx.strokeRect(pxBest - 5, pyBest - 5, 10, 10);

  // Active crosshair probe mapped through pan/zoom
  const cx = pad.l + cursor.x * pw, cy = pad.t + cursor.y * ph;
  const uX = Math.max(0, Math.min(1, panX + cursor.x * span));
  const uY = Math.max(0, Math.min(1, panY + cursor.y * span));
  const cj = Math.max(0, Math.min(N - 1, Math.round(uX * (N - 1))));
  const ci = Math.max(0, Math.min(N - 1, Math.round((1 - uY) * (N - 1))));
  ctx.strokeStyle = 'rgba(220, 227, 236, 0.55)'; ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(cx, pad.t); ctx.lineTo(cx, pad.t + ph); ctx.moveTo(pad.l, cy); ctx.lineTo(pad.l + pw, cy); ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Segregated peripheral probe readout on bottom-right rail (never inside terrain!)
  const rx = w - pad.r + 8;
  ctx.fillStyle = TOKENS.text; ctx.font = TOKENS.monoSm; ctx.textAlign = 'left';
  ctx.fillText(`ZOOM: ${zoom.toFixed(2)}x`, rx, pad.t + ph - 66);
  ctx.fillText(`FAST: ${surf.fast[ci]}`, rx, pad.t + ph - 52);
  ctx.fillText(`SLOW: ${surf.slow[cj]}`, rx, pad.t + ph - 38);
  ctx.fillStyle = TOKENS.up;
  ctx.fillText(`SHRP: ${Z[ci * N + cj].toFixed(2)}`, rx, pad.t + ph - 24);
  ctx.fillStyle = TOKENS.down;
  ctx.fillText(`DD: ${surf.maxdd_bps[ci][cj]}bp`, rx, pad.t + ph - 10);

  drawModeOverlay(ctx, w, h, mode, tick);
  const dtMs = performance.now() - tStart;
  document.getElementById('statusLeft').textContent = `BTCUSDT EMA Parameter Map (Blend=${blendPct}%, Zoom=${zoom.toFixed(2)}x) | Peak Sharpe=${bestV.toFixed(2)} @ F=${surf.fast[bestI]}/S=${surf.slow[bestJ]}`;
  document.getElementById('statusRight').textContent = `Mode: ${mode.toUpperCase()} | C-Cache Hit: ${(cache.hitRate()*100).toFixed(1)}% | Frame: ${dtMs.toFixed(2)}ms`;
}

cv.addEventListener('pointerdown', e => {
  cursor.panning = true;
  cursor.lastX = e.clientX;
  cursor.lastY = e.clientY;
  updateCursor(e);
});
window.addEventListener('pointerup', () => { cursor.panning = false; });
cv.addEventListener('pointermove', e => {
  if (cursor.panning) {
    const r = cv.getBoundingClientRect();
    const pad = { l: 58, r: 108, t: 16, b: 32 };
    const pw = Math.max(1, r.width - pad.l - pad.r), ph = Math.max(1, r.height - pad.t - pad.b);
    const dx = (e.clientX - cursor.lastX) / pw;
    const dy = (e.clientY - cursor.lastY) / ph;
    cursor.lastX = e.clientX;
    cursor.lastY = e.clientY;
    if (zoom > 1.001) {
      panX -= dx / zoom;
      panY -= dy / zoom;
      clampView();
    }
    updateCursor(e);
  } else if (e.buttons === 0) {
    updateCursor(e);
  }
});
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const r = cv.getBoundingClientRect();
  const pad = { l: 58, r: 108, t: 16, b: 32 };
  const fx = Math.max(0, Math.min(1, (e.clientX - r.left - pad.l) / Math.max(1, r.width - pad.l - pad.r)));
  const fy = Math.max(0, Math.min(1, (e.clientY - r.top - pad.t) / Math.max(1, r.height - pad.t - pad.b)));
  const oldSpan = 1.0 / zoom;
  const anchorX = panX + fx * oldSpan;
  const anchorY = panY + fy * oldSpan;
  zoom *= (e.deltaY < 0) ? 1.18 : (1.0 / 1.18);
  zoom = Math.max(1.0, Math.min(4.0, zoom));
  const newSpan = 1.0 / zoom;
  panX = anchorX - fx * newSpan;
  panY = anchorY - fy * newSpan;
  clampView();
  render(stateStep, animTick);
}, { passive: false });
function updateCursor(e) {
  const r = cv.getBoundingClientRect();
  const pad = { l: 58, r: 108, t: 16, b: 32 };
  cursor.x = Math.max(0, Math.min(1, (e.clientX - r.left - pad.l) / (r.width - pad.l - pad.r)));
  cursor.y = Math.max(0, Math.min(1, (e.clientY - r.top - pad.t) / (r.height - pad.t - pad.b)));
  render(stateStep, animTick);
}
window.addEventListener('resize', () => render(stateStep, animTick));
window.__getViewState = () => ({ mode, zoom: +zoom.toFixed(3), panX: +panX.toFixed(3), panY: +panY.toFixed(3), blendPct });
window.__runBench = (m, n) => { mode = m; syncModeButtons(m); cache.hits = 0; cache.misses = 0; cache.key = ''; const res = runRasterBenchmark(cv, ctx, (s, t) => render(s, t), n || 300, m); res.cache_hit_rate = +cache.hitRate().toFixed(4); return res; };
window.__renderState = (m, s, t) => { mode = m; syncModeButtons(m); stateStep = s; animTick = t; render(s, t); };
syncModeButtons(mode);
render(stateStep, animTick);
"""

# =============================================================================
# SPECIMEN 02: HISTORY & VERSIONS (Multi-version real BTCUSDT 4-day curves)
# =============================================================================
SPEC_02_JS = r"""
const Q = parseQuery();
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', { willReadFrequently: true });
const cache = new TripartiteCache();

let mode = Q.mode;
let activeIdx = 4; // v1.4 active vs v1.0 baseline
let baseIdx = 0;
let scrub = 0.78;
let stateStep = Q.stateStep;
let animTick = Q.animTick;

function setMode(m) {
  mode = m;
  syncModeButtons(m);
  render(stateStep, animTick);
}
document.getElementById('btnModeInst').onclick = () => setMode('instrument');
document.getElementById('btnModeNaive').onclick = () => setMode('naive');
document.getElementById('btnModeScifi').onclick = () => setMode('scifi');
document.getElementById('btnModeScifiCached').onclick = () => setMode('scifi_cached');
document.getElementById('selActive').onchange = e => { activeIdx = +e.target.value; render(stateStep, animTick); };
document.getElementById('selBase').onchange = e => { baseIdx = +e.target.value; render(stateStep, animTick); };

function drawLayerC(c, w, h, pad, yMin, yMax) {
  c.fillStyle = TOKENS.bg; c.fillRect(0, 0, w, h);
  const pw = w - pad.l - pad.r, eqH = Math.floor((h - pad.t - pad.b) * 0.66), ddH = (h - pad.t - pad.b) - eqH - 14;
  c.fillStyle = TOKENS.rail; c.fillRect(w - pad.r, 0, pad.r, h); c.fillRect(0, h - pad.b, w, pad.b);
  c.fillStyle = TOKENS.surface;
  c.fillRect(pad.l, pad.t, pw, eqH);
  c.fillRect(pad.l, pad.t + eqH + 14, pw, ddH);
  c.strokeStyle = TOKENS.border; c.lineWidth = 1;
  c.strokeRect(pad.l + 0.5, pad.t + 0.5, pw - 1, eqH - 1);
  c.strokeRect(pad.l + 0.5, pad.t + eqH + 14.5, pw - 1, ddH - 1);

  // Horizontal calibration ticks (n=7 optimal scaffolding)
  c.font = TOKENS.monoSm;
  for (let i = 0; i <= 6; i++) {
    const f = i / 6;
    const y = pad.t + f * eqH;
    const val = yMax - f * (yMax - yMin);
    c.strokeStyle = TOKENS.grid; c.beginPath(); c.moveTo(pad.l, y); c.lineTo(pad.l + pw, y); c.stroke();
    c.fillStyle = TOKENS.textDim; c.textAlign = 'left'; c.fillText(`${val >= 0 ? '+' : ''}${val.toFixed(0)}bp`, w - pad.r + 8, y + 3);
  }
  // 4-day regime dividers (orthogonal alignment)
  const dayLabels = ['2026-08-05 LowVol', '2025-11-15 Calm', '2025-12-05 Selloff', '2026-03-10 HighVol'];
  for (let d = 0; d < 4; d++) {
    const x = pad.l + (d / 4) * pw;
    c.strokeStyle = TOKENS.gridMajor; c.beginPath(); c.moveTo(x, pad.t); c.lineTo(x, pad.t + eqH + 14 + ddH); c.stroke();
    c.fillStyle = TOKENS.textDim; c.textAlign = 'left'; c.fillText(dayLabels[d], x + 6, h - pad.b + 16);
  }
  c.fillStyle = TOKENS.textMute; c.fillText('DRAWDOWN DIFF (bps)', pad.l + 8, pad.t + eqH + 28);
}

function render(step, tick) {
  const tStart = performance.now();
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 1600, h = cv.clientHeight || 890;
  if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) { cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pad = { l: 20, r: 165, t: 16, b: 32 };
  const pw = w - pad.l - pad.r, eqH = Math.floor((h - pad.t - pad.b) * 0.66), ddH = (h - pad.t - pad.b) - eqH - 14;
  const effStep = step;

  const vers = MARKET_DATA.versions;
  const vAct = vers[(activeIdx + Math.floor(effStep / 40)) % vers.length];
  const vBas = vers[baseIdx];
  const N = vAct.equity_bps.length;
  const shift = effStep % 25;

  let yMin = 1e9, yMax = -1e9;
  for (const v of vers) for (const val of v.equity_bps) { if (val < yMin) yMin = val; if (val > yMax) yMax = val; }
  yMin -= 40; yMax += 40;

  const cImg = cache.ensure(w, h, dpr, `${Math.round(yMin)}|${Math.round(yMax)}`, (c, cw, ch) => drawLayerC(c, cw, ch, pad, yMin, yMax), mode === 'naive');
  ctx.drawImage(cImg, 0, 0, w, h);

  const mapY = val => pad.t + (1 - (val - yMin) / (yMax - yMin)) * eqH;
  const mapX = i => pad.l + (i / (N - 1)) * pw;

  // Background muted ghost curves for non-selected versions
  for (let k = 0; k < vers.length; k++) {
    if (vers[k] === vAct || vers[k] === vBas) continue;
    ctx.strokeStyle = 'rgba(140, 152, 169, 0.22)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const idx = (i + shift) % N;
      const x = mapX(i), y = mapY(vers[k].equity_bps[idx]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Diff ribbon between Active and Baseline
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const idx = Math.min(N - 1, i + Math.floor(shift * 0.4));
    const x = mapX(i), y = mapY(vAct.equity_bps[idx]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  for (let i = N - 1; i >= 0; i--) {
    const idx = Math.min(N - 1, i + Math.floor(shift * 0.4));
    ctx.lineTo(mapX(i), mapY(vBas.equity_bps[idx]));
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.13)';
  ctx.fill();

  // Baseline curve (neutral dashed) & Active curve (primary bright)
  ctx.strokeStyle = TOKENS.textDim; ctx.lineWidth = 1.3; ctx.setLineDash([4, 3]);
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const idx = Math.min(N - 1, i + Math.floor(shift * 0.4));
    const x = mapX(i), y = mapY(vBas.equity_bps[idx]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke(); ctx.setLineDash([]);

  ctx.strokeStyle = TOKENS.up; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const idx = Math.min(N - 1, i + Math.floor(shift * 0.4));
    const x = mapX(i), y = mapY(vAct.equity_bps[idx]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Bottom synchronized drawdown panel (uses conserved ochre-sand bearish fill)
  const ddTop = pad.t + eqH + 14;
  let ddMin = -100;
  for (const v of vers) if (v.maxdd_bps < ddMin) ddMin = v.maxdd_bps;
  const mapDD = d => ddTop + (d / (ddMin * 1.1)) * (ddH - 6);
  ctx.fillStyle = 'rgba(217, 155, 82, 0.24)';
  ctx.beginPath(); ctx.moveTo(pad.l, ddTop);
  for (let i = 0; i < N; i++) {
    const idx = Math.min(N - 1, i + Math.floor(shift * 0.4));
    ctx.lineTo(mapX(i), mapDD(vBas.dd_bps[idx]));
  }
  ctx.lineTo(pad.l + pw, ddTop); ctx.closePath(); ctx.fill();

  ctx.strokeStyle = TOKENS.up; ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const idx = Math.min(N - 1, i + Math.floor(shift * 0.4));
    const x = mapX(i), y = mapDD(vAct.dd_bps[idx]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Draggable vertical scrub beam
  const sIdx = Math.max(0, Math.min(N - 1, Math.round(scrub * (N - 1))));
  const sx = mapX(sIdx);
  ctx.strokeStyle = 'rgba(220,227,236,0.65)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(sx, pad.t); ctx.lineTo(sx, ddTop + ddH); ctx.stroke();

  // Segregated Right Version Diff Ledger (never overlaps curves!)
  const rx = w - pad.r + 10;
  let ry = pad.t + eqH + 26;
  ctx.font = TOKENS.monoSm; ctx.textAlign = 'left';
  ctx.fillStyle = TOKENS.up; ctx.fillText(`ACT ${vAct.id}: ${vAct.equity_bps[sIdx]}bp`, rx, ry); ry += 16;
  ctx.fillStyle = TOKENS.textDim; ctx.fillText(`BAS ${vBas.id}: ${vBas.equity_bps[sIdx]}bp`, rx, ry); ry += 16;
  const delta = vAct.equity_bps[sIdx] - vBas.equity_bps[sIdx];
  ctx.fillStyle = delta >= 0 ? TOKENS.up : TOKENS.down;
  ctx.fillText(`DELTA: ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}bp`, rx, ry); ry += 18;
  ctx.fillStyle = TOKENS.text;
  ctx.fillText(`SHRP ${vBas.sharpe} -> ${vAct.sharpe}`, rx, ry); ry += 15;
  ctx.fillText(`DD ${vBas.maxdd_bps} -> ${vAct.maxdd_bps}`, rx, ry); ry += 15;
  ctx.fillText(`TURN ${vBas.turnover} -> ${vAct.turnover}`, rx, ry);

  drawModeOverlay(ctx, w, h, mode, tick);
  const dtMs = performance.now() - tStart;
  document.getElementById('statusLeft').textContent = `4-Day Real BTCUSDT Version Diff: ${vBas.id} (${vBas.label}) vs ${vAct.id} (${vAct.label})`;
  document.getElementById('statusRight').textContent = `Mode: ${mode.toUpperCase()} | C-Cache Hit: ${(cache.hitRate()*100).toFixed(1)}% | Frame: ${dtMs.toFixed(2)}ms`;
}

let dragging = false;
cv.addEventListener('pointerdown', e => { dragging = true; moveScrub(e); });
window.addEventListener('pointerup', () => dragging = false);
cv.addEventListener('pointermove', e => { if (dragging) moveScrub(e); });
function moveScrub(e) {
  const r = cv.getBoundingClientRect();
  scrub = Math.max(0, Math.min(1, (e.clientX - r.left - 20) / (r.width - 185)));
  render(stateStep, animTick);
}
window.addEventListener('resize', () => render(stateStep, animTick));
window.__runBench = (m, n) => { mode = m; syncModeButtons(m); cache.hits = 0; cache.misses = 0; cache.key = ''; const res = runRasterBenchmark(cv, ctx, (s, t) => render(s, t), n || 300, m); res.cache_hit_rate = +cache.hitRate().toFixed(4); return res; };
window.__renderState = (m, s, t) => { mode = m; syncModeButtons(m); stateStep = s; animTick = t; render(s, t); };
syncModeButtons(mode);
render(stateStep, animTick);
"""

# =============================================================================
# SPECIMEN 03: POSITION & STOP-LOSS SCALE (Panter-Dite + Kraken 3-Tier Halo)
# =============================================================================
SPEC_03_JS = r"""
const Q = parseQuery();
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', { willReadFrequently: true });
const cache = new TripartiteCache();

let mode = Q.mode;
let entryPrice = null; // Auto-anchored to active window bar 35 until user drags
let stopOffsetBps = -38;
let targetOffsetBps = 72;
let dragTarget = null;
let stateStep = Q.stateStep;
let animTick = Q.animTick;

function setMode(m) {
  mode = m;
  syncModeButtons(m);
  render(stateStep, animTick);
}
document.getElementById('btnModeInst').onclick = () => setMode('instrument');
document.getElementById('btnModeNaive').onclick = () => setMode('naive');
document.getElementById('btnModeScifi').onclick = () => setMode('scifi');
document.getElementById('btnModeScifiCached').onclick = () => setMode('scifi_cached');
document.getElementById('rngStop').oninput = e => { stopOffsetBps = -Number(e.target.value); document.getElementById('lblStop').textContent = `${stopOffsetBps}bp`; render(stateStep, animTick); };

function drawLayerC(c, w, h, pad, pMin, pMax) {
  c.fillStyle = TOKENS.bg; c.fillRect(0, 0, w, h);
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  c.fillStyle = TOKENS.rail; c.fillRect(w - pad.r, 0, pad.r, h); c.fillRect(0, 0, pad.l, h); c.fillRect(0, h - pad.b, w, pad.b);
  c.fillStyle = TOKENS.surface; c.fillRect(pad.l, pad.t, pw, ph);
  c.strokeStyle = TOKENS.border; c.lineWidth = 1; c.strokeRect(pad.l + 0.5, pad.t + 0.5, pw - 1, ph - 1);

  // Optimal finite scaffolding n=8 price ticks on segregated right rail
  c.font = TOKENS.monoSm;
  for (let i = 0; i <= 7; i++) {
    const f = i / 7;
    const y = pad.t + f * ph;
    const pr = pMax - f * (pMax - pMin);
    c.strokeStyle = TOKENS.grid; c.beginPath(); c.moveTo(pad.l, y); c.lineTo(pad.l + pw, y); c.stroke();
    c.fillStyle = TOKENS.textDim; c.textAlign = 'left'; c.fillText(pr.toFixed(1), w - pad.r + 36, y + 3);
  }
  // Left Panter-Dite Asymmetric Risk Rail frame (segregated C rail)
  c.fillStyle = TOKENS.textMute; c.textAlign = 'center';
  c.fillText('P-D RISK', pad.l * 0.5, pad.t + 12);
  c.fillText('LIQ', w - pad.r + 16, pad.t + 12);
}

function render(step, tick) {
  const tStart = performance.now();
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 1600, h = cv.clientHeight || 890;
  if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) { cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pad = { l: 74, r: 120, t: 16, b: 30 };
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  const effStep = step;

  // Rolling 140-candle real BTCUSDT selloff window
  const startIdx = effStep % 140;
  const slice = MARKET_DATA.bars_1m.slice(startIdx, startIdx + 140);
  if (entryPrice === null) entryPrice = slice[35][3];
  let pMin = 1e9, pMax = -1e9;
  for (const b of slice) { if (b[2] < pMin) pMin = b[2]; if (b[1] > pMax) pMax = b[1]; }
  const margin = (pMax - pMin) * 0.14;
  pMin -= margin; pMax += margin;
  // Quantize domain key to 25-USD buckets -> realistic ~85-92% cache hit rate under rolling autoscale (AL-5)!
  const qMin = Math.floor(pMin / 25) * 25, qMax = Math.ceil(pMax / 25) * 25;

  const cImg = cache.ensure(w, h, dpr, `${qMin}|${qMax}`, (c, cw, ch) => drawLayerC(c, cw, ch, pad, qMin, qMax), mode === 'naive');
  ctx.drawImage(cImg, 0, 0, w, h);

  const mapY = p => pad.t + (1 - (p - qMin) / (qMax - qMin)) * ph;
  const lastPx = slice[slice.length - 1][3];
  const entry = entryPrice;
  const stopPx = entry * (1 + stopOffsetBps / 1e4);
  const targetPx = entry * (1 + targetOffsetBps / 1e4);

  // Real Kraken 500-level 3-tier quantized Liquidity-Vacuum Halo on right price rail (C9)
  const haloX = w - pad.r + 4, haloW = 24;
  const allBins = MARKET_DATA.kraken.bids.concat(MARKET_DATA.kraken.asks);
  for (const bin of allBins) {
    const bp = lastPx * (1 + bin.bps / 1e4);
    const y = mapY(bp);
    if (y < pad.t || y > pad.t + ph) continue;
    ctx.fillStyle = bin.tier === 2 ? TOKENS.haloVac : (bin.tier === 1 ? TOKENS.haloThin : TOKENS.haloDense);
    const barW = bin.tier === 2 ? haloW : (bin.tier === 1 ? haloW * 0.65 : haloW * 0.35);
    ctx.fillRect(haloX, y - 2, barW, 4);
  }

  // Candles (Layer S+: conserved CVD-safe sky-blue / ochre-sand, 48.2 deg separated from alert crimson)
  const stepX = pw / slice.length;
  for (let i = 0; i < slice.length; i++) {
    const [o, hi, lo, cl] = slice[i];
    const x = pad.l + (i + 0.5) * stepX;
    const up = cl >= o;
    ctx.strokeStyle = up ? TOKENS.up : TOKENS.down;
    ctx.fillStyle = up ? TOKENS.up : TOKENS.down;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, mapY(hi)); ctx.lineTo(x, mapY(lo)); ctx.stroke();
    const yTop = mapY(Math.max(o, cl)), yBot = mapY(Math.min(o, cl));
    ctx.fillRect(x - stepX * 0.32, yTop, Math.max(1.5, stepX * 0.64), Math.max(1.5, yBot - yTop));
  }

  // Position Risk Corridor (Entry -> Stop-Loss zone & Entry -> Target zone)
  const yEnt = mapY(entry), yStp = mapY(stopPx), yTgt = mapY(targetPx);
  ctx.fillStyle = 'rgba(255, 46, 76, 0.09)';
  ctx.fillRect(pad.l, Math.min(yEnt, yStp), pw, Math.abs(yStp - yEnt));
  ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
  ctx.fillRect(pad.l, Math.min(yEnt, yTgt), pw, Math.abs(yTgt - yEnt));

  // Crisp orthogonal level lines + draggable handles on right rail
  const drawHandle = (y, col, tag) => {
    ctx.strokeStyle = col; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
    ctx.fillStyle = col; ctx.fillRect(w - pad.r + 32, y - 9, 82, 18);
    ctx.fillStyle = '#0b0f14'; ctx.font = TOKENS.monoSm; ctx.textAlign = 'left';
    ctx.fillText(tag, w - pad.r + 36, y + 3);
  };
  drawHandle(yTgt, TOKENS.up, `TP ${targetPx.toFixed(0)}`);
  drawHandle(yEnt, TOKENS.text, `ENT ${entry.toFixed(0)}`);
  drawHandle(yStp, TOKENS.crit, `STP ${stopPx.toFixed(0)}`);

  // Left Segregated Panter-Dite Asymmetric Stop-Proximity Scale (C6c)
  const gx = 16, gw = 38, gy = pad.t + 26, gh = ph - 44;
  ctx.fillStyle = '#18202c'; ctx.fillRect(gx, gy, gw, gh);
  // Draw non-linear Panter-Dite tick marks (-100% stop to +100% target)
  const uTicks = [-1.0, -0.75, -0.5, -0.25, 0.0, 0.5, 1.0];
  for (const u of uTicks) {
    const yn = panterDiteMap(u);
    const ty = gy + (1 - yn) * gh;
    ctx.strokeStyle = u < 0 ? 'rgba(255,46,76,0.55)' : 'rgba(56,189,248,0.45)';
    ctx.beginPath(); ctx.moveTo(gx, ty); ctx.lineTo(gx + gw, ty); ctx.stroke();
    ctx.fillStyle = TOKENS.textDim; ctx.font = '9px monospace'; ctx.textAlign = 'left';
    ctx.fillText(`${u === 0 ? '0' : (u > 0 ? '+' : '') + Math.round(u*100)}%`, gx + 3, ty - 2);
  }
  // Current normalized position on Panter-Dite scale
  const uNow = lastPx < entry ? -((entry - lastPx) / Math.max(1, entry - stopPx)) : ((lastPx - entry) / Math.max(1, targetPx - entry));
  const yPD = gy + (1 - panterDiteMap(uNow)) * gh;
  ctx.fillStyle = uNow < -0.65 ? TOKENS.crit : (uNow < -0.3 ? TOKENS.warn : TOKENS.up);
  ctx.fillRect(gx - 3, yPD - 3, gw + 6, 6);

  drawModeOverlay(ctx, w, h, mode, tick);
  const dtMs = performance.now() - tStart;
  const pnlBps = (lastPx - entry) / entry * 1e4;
  const distStopBps = (lastPx - stopPx) / entry * 1e4;
  document.getElementById('statusLeft').textContent = `BTCUSDT Selloff | Last=${lastPx.toFixed(1)} | PnL=${pnlBps >= 0 ? '+' : ''}${pnlBps.toFixed(1)}bp | Dist-to-Stop=${distStopBps.toFixed(1)}bp | Kraken 3-Tier Halo Active`;
  document.getElementById('statusRight').textContent = `Mode: ${mode.toUpperCase()} | C-Cache Hit: ${(cache.hitRate()*100).toFixed(1)}% | Frame: ${dtMs.toFixed(2)}ms`;
}

cv.addEventListener('pointerdown', e => {
  const r = cv.getBoundingClientRect();
  const y = e.clientY - r.top;
  const pad = { t: 16, b: 30 };
  const slice = MARKET_DATA.bars_1m.slice(stateStep % 140, (stateStep % 140) + 140);
  let pMin = 1e9, pMax = -1e9;
  for (const b of slice) { if (b[2] < pMin) pMin = b[2]; if (b[1] > pMax) pMax = b[1]; }
  const margin = (pMax - pMin) * 0.14;
  const qMin = Math.floor((pMin - margin) / 25) * 25, qMax = Math.ceil((pMax + margin) / 25) * 25;
  const pClick = qMax - ((y - pad.t) / (r.height - pad.t - pad.b)) * (qMax - qMin);
  const stp = entryPrice * (1 + stopOffsetBps / 1e4);
  dragTarget = Math.abs(pClick - stp) < Math.abs(pClick - entryPrice) ? 'stop' : 'entry';
});
window.addEventListener('pointerup', () => dragTarget = null);
cv.addEventListener('pointermove', e => {
  if (!dragTarget) return;
  const r = cv.getBoundingClientRect();
  const slice = MARKET_DATA.bars_1m.slice(stateStep % 140, (stateStep % 140) + 140);
  let pMin = 1e9, pMax = -1e9;
  for (const b of slice) { if (b[2] < pMin) pMin = b[2]; if (b[1] > pMax) pMax = b[1]; }
  const margin = (pMax - pMin) * 0.14;
  const qMin = Math.floor((pMin - margin) / 25) * 25, qMax = Math.ceil((pMax + margin) / 25) * 25;
  const pDrag = qMax - ((e.clientY - r.top - 16) / (r.height - 46)) * (qMax - qMin);
  if (dragTarget === 'entry') entryPrice = Math.max(qMin + 50, Math.min(qMax - 50, pDrag));
  else stopOffsetBps = Math.max(-120, Math.min(-8, Math.round((pDrag - entryPrice) / entryPrice * 1e4)));
  document.getElementById('rngStop').value = Math.abs(stopOffsetBps);
  document.getElementById('lblStop').textContent = `${stopOffsetBps}bp`;
  render(stateStep, animTick);
});
window.addEventListener('resize', () => render(stateStep, animTick));
window.__runBench = (m, n) => { mode = m; syncModeButtons(m); cache.hits = 0; cache.misses = 0; cache.key = ''; const res = runRasterBenchmark(cv, ctx, (s, t) => render(s, t), n || 300, m); res.cache_hit_rate = +cache.hitRate().toFixed(4); return res; };
window.__renderState = (m, s, t) => { mode = m; syncModeButtons(m); stateStep = s; animTick = t; render(s, t); };
syncModeButtons(mode);
render(stateStep, animTick);
"""

# =============================================================================
# SPECIMEN 04: RISK THRESHOLDS (KKT Salience k=5 Configural Risk Envelope)
# Interactive 5D polygon vertex dragging + leverage/budget sliders + live KKT
# =============================================================================
SPEC_04_JS = r"""
const Q = parseQuery();
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', { willReadFrequently: true });
const cache = new TripartiteCache();

let mode = Q.mode;
let leverage = 3.5;
let riskBudgetPct = 2.0;
let stateStep = Q.stateStep;
let animTick = Q.animTick;
let manualOverrides = [null, null, null, null, null]; // Per-axis dragged overrides in [0.05, 1.00]
let dragAxis = -1;

function setMode(m) {
  mode = m;
  syncModeButtons(m);
  render(stateStep, animTick);
}
document.getElementById('btnModeInst').onclick = () => setMode('instrument');
document.getElementById('btnModeNaive').onclick = () => setMode('naive');
document.getElementById('btnModeScifi').onclick = () => setMode('scifi');
document.getElementById('btnModeScifiCached').onclick = () => setMode('scifi_cached');
document.getElementById('rngLev').oninput = e => { leverage = Number(e.target.value); document.getElementById('lblLev').textContent = `${leverage.toFixed(1)}x`; render(stateStep, animTick); };
document.getElementById('rngBudget').oninput = e => { riskBudgetPct = Number(e.target.value); document.getElementById('lblBudget').textContent = `${riskBudgetPct.toFixed(1)}%`; render(stateStep, animTick); };
document.getElementById('btnResetRisk').onclick = () => { manualOverrides = [null, null, null, null, null]; render(stateStep, animTick); };

const AXES = ['STOP PROX', 'DD VELOCITY', 'VOL REGIME', 'LIQ VACUUM', 'MARGIN UTIL'];

function getPolyGeom(w, h) {
  const leftW = Math.floor(w * 0.48), rightW = w - leftW - 36;
  const cx = 16 + leftW * 0.5, cy = 16 + (h - 32) * 0.52;
  const R = Math.min(leftW, h - 80) * 0.36;
  return { leftW, rightW, cx, cy, R };
}

function drawLayerC(c, w, h) {
  c.fillStyle = TOKENS.bg; c.fillRect(0, 0, w, h);
  const { leftW, rightW, cx, cy, R } = getPolyGeom(w, h);
  // Left configural polygon chamber & Right KKT Salience Allocation Ledger
  c.fillStyle = TOKENS.surface;
  c.fillRect(16, 16, leftW, h - 32);
  c.fillRect(leftW + 24, 16, rightW, h - 32);
  c.strokeStyle = TOKENS.border; c.lineWidth = 1;
  c.strokeRect(16.5, 16.5, leftW - 1, h - 33);
  c.strokeRect(leftW + 24.5, 16.5, rightW - 1, h - 33);

  // Pentagon calibration rings (25%, 50%, 75% Warn, 100% Crit)
  for (const frac of [0.25, 0.50, 0.75, 1.0]) {
    c.strokeStyle = frac === 0.75 ? 'rgba(245,158,11,0.38)' : (frac === 1.0 ? 'rgba(255,46,76,0.48)' : TOKENS.gridMajor);
    c.lineWidth = frac >= 0.75 ? 1.2 : 1;
    c.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + i * (2 * Math.PI / 5);
      const x = cx + Math.cos(a) * R * frac, y = cy + Math.sin(a) * R * frac;
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.closePath(); c.stroke();
  }
  c.font = TOKENS.monoSm; c.fillStyle = TOKENS.textDim;
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * (2 * Math.PI / 5);
    c.strokeStyle = TOKENS.grid;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); c.stroke();
    c.textAlign = 'center';
    c.fillText(AXES[i], cx + Math.cos(a) * (R + 36), cy + Math.sin(a) * (R + 26) + 4);
  }
  c.fillStyle = TOKENS.textDim; c.textAlign = 'left'; c.font = TOKENS.monoLg;
  c.fillText('CONFIGURAL RISK ENVELOPE (k=5 · DRAG VERTICES)', 28, 38);
  c.fillText('EXACT WATER-FILLING KKT SALIENCE S*(X_t)', leftW + 38, 38);
}

function computeRiskVals(step) {
  const idx = 30 + (step % 250);
  const bar = MARKET_DATA.bars_1m[idx];
  const prev = MARKET_DATA.bars_1m[idx - 15];
  const moveBps = (bar[3] - prev[3]) / prev[3] * 1e4;
  const rangeBps = (bar[1] - bar[2]) / bar[0] * 1e4;
  const live = [
    Math.min(1.0, Math.max(0.08, (-moveBps * leverage) / (riskBudgetPct * 120) + 0.35)),
    Math.min(1.0, Math.max(0.06, Math.abs(moveBps) * leverage / 180)),
    Math.min(1.0, Math.max(0.10, rangeBps / 32)),
    Math.min(1.0, Math.max(0.12, 1.0 - Math.min(1, bar[5] / 4500))),
    Math.min(1.0, Math.max(0.15, (leverage / 10.0) * (1 + Math.min(1.0, Math.abs(moveBps) * leverage / 180) * 0.45))),
  ];
  return { idx, vals: live.map((v, i) => manualOverrides[i] !== null ? manualOverrides[i] : v) };
}

function render(step, tick) {
  const tStart = performance.now();
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 1600, h = cv.clientHeight || 890;
  if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) { cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const effStep = step;

  const cImg = cache.ensure(w, h, dpr, 'static_pentagon', drawLayerC, mode === 'naive');
  ctx.drawImage(cImg, 0, 0, w, h);

  const { idx, vals } = computeRiskVals(effStep);

  // Controllable risk weights W_i -> exact eps=0.02 water-filling KKT optimal salience S_i*
  const W = vals.map(v => 0.05 + 3.2 * Math.pow(v, 2.2));
  const S = allocateKKT(W, [1.2, 1.0, 1.0, 0.9, 1.1], 1.0, 0.02);
  const maxVal = Math.max(...vals);
  const tier = maxVal >= 0.85 ? 2 : (maxVal >= 0.65 ? 1 : 0); // <= 2 OkLCH alert tiers!
  const polyStroke = tier === 2 ? TOKENS.crit : (tier === 1 ? TOKENS.warn : TOKENS.up);
  const polyFill   = tier === 2 ? 'rgba(255,46,76,0.22)' : (tier === 1 ? 'rgba(245,158,11,0.18)' : 'rgba(56,189,248,0.16)');

  // Left: Configural Geometry Homomorphism polygon + interactive vertex handles
  const { leftW, rightW, cx, cy, R } = getPolyGeom(w, h);
  ctx.fillStyle = polyFill; ctx.strokeStyle = polyStroke; ctx.lineWidth = 2.2;
  ctx.beginPath();
  const verts = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * (2 * Math.PI / 5);
    const x = cx + Math.cos(a) * R * vals[i], y = cy + Math.sin(a) * R * vals[i];
    verts.push([x, y]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fill(); ctx.stroke();

  // Draggable vertex handles
  for (let i = 0; i < 5; i++) {
    const [vx, vy] = verts[i];
    const isOver = manualOverrides[i] !== null;
    ctx.fillStyle = dragAxis === i ? '#ffffff' : (isOver ? TOKENS.warn : polyStroke);
    ctx.beginPath();
    ctx.arc(vx, vy, dragAxis === i ? 6.5 : 5.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f1318'; ctx.lineWidth = 1.2; ctx.stroke();
  }

  // Right: KKT Salience Allocation Bars (shows S_orn = 0.00 explicitly!)
  const rx = leftW + 44, rw = rightW - 44;
  let ry = 76;
  for (let i = 0; i < 5; i++) {
    const col = vals[i] >= 0.85 ? TOKENS.crit : (vals[i] >= 0.65 ? TOKENS.warn : TOKENS.up);
    ctx.fillStyle = TOKENS.text; ctx.font = TOKENS.mono; ctx.textAlign = 'left';
    ctx.fillText(`${AXES[i]}${manualOverrides[i] !== null ? ' [DRAGGED]' : ''}`, rx, ry);
    ctx.fillStyle = TOKENS.textDim; ctx.textAlign = 'right';
    ctx.fillText(`Risk=${(vals[i]*100).toFixed(0)}%  |  KKT S*=${(S[i]*100).toFixed(1)}%`, rx + rw, ry);
    // Risk bar
    ctx.fillStyle = '#1b2330'; ctx.fillRect(rx, ry + 8, rw, 14);
    ctx.fillStyle = col; ctx.fillRect(rx, ry + 8, rw * vals[i], 14);
    // KKT Salience allocation hairline below
    ctx.fillStyle = 'rgba(220,227,236,0.75)'; ctx.fillRect(rx, ry + 25, rw * Math.min(1.0, S[i] * 2.2), 4);
    ry += 56;
  }
  // Explicit Zero-Ornament KKT row (S_orn* = 0.0%)
  ctx.fillStyle = TOKENS.textMute; ctx.font = TOKENS.mono; ctx.textAlign = 'left';
  ctx.fillText('ORNAMENTAL CHROME (W_j = 0)', rx, ry + 10);
  ctx.textAlign = 'right'; ctx.fillText('KKT S* = 0.0% (PROVEN OPTIMAL)', rx + rw, ry + 10);
  ctx.fillStyle = '#1b2330'; ctx.fillRect(rx, ry + 18, rw, 10);

  // Low-frequency peripheral solid alert rail bar (C10 revision!) ONLY when tier >= 1
  if (tier >= 1) {
    ctx.fillStyle = tier === 2 ? TOKENS.crit : TOKENS.warn;
    ctx.fillRect(16, 16, 8, h - 32);
    if (tier === 2) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(18, 22, 4, h - 44);
    }
  }

  drawModeOverlay(ctx, w, h, mode, tick);
  const dtMs = performance.now() - tStart;
  document.getElementById('statusLeft').textContent = `BTCUSDT Bar #${idx} | MaxRisk=${(maxVal*100).toFixed(0)}% | Alert Tier=${tier} (<=2 OkLCH) | Lev=${leverage.toFixed(1)}x`;
  document.getElementById('statusRight').textContent = `Mode: ${mode.toUpperCase()} | C-Cache Hit: ${(cache.hitRate()*100).toFixed(1)}% | Frame: ${dtMs.toFixed(2)}ms`;
}

cv.addEventListener('pointerdown', e => {
  const r = cv.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const { cx, cy, R } = getPolyGeom(r.width, r.height);
  const { vals } = computeRiskVals(stateStep);
  let bestI = -1, bestD = 26;
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * (2 * Math.PI / 5);
    const vx = cx + Math.cos(a) * R * vals[i], vy = cy + Math.sin(a) * R * vals[i];
    const d = Math.hypot(mx - vx, my - vy);
    if (d < bestD) { bestD = d; bestI = i; }
  }
  if (bestI >= 0) {
    dragAxis = bestI;
    updateDraggedVertex(e);
  }
});
window.addEventListener('pointerup', () => { if (dragAxis >= 0) { dragAxis = -1; render(stateStep, animTick); } });
cv.addEventListener('pointermove', e => { if (dragAxis >= 0) updateDraggedVertex(e); });
function updateDraggedVertex(e) {
  const r = cv.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const { cx, cy, R } = getPolyGeom(r.width, r.height);
  const a = -Math.PI / 2 + dragAxis * (2 * Math.PI / 5);
  const proj = ((mx - cx) * Math.cos(a) + (my - cy) * Math.sin(a)) / Math.max(1, R);
  manualOverrides[dragAxis] = Math.max(0.05, Math.min(1.0, proj));
  render(stateStep, animTick);
}
window.addEventListener('resize', () => render(stateStep, animTick));
window.__getRiskState = () => {
  const { vals } = computeRiskVals(stateStep);
  const W = vals.map(v => 0.05 + 3.2 * Math.pow(v, 2.2));
  const S = allocateKKT(W, [1.2, 1.0, 1.0, 0.9, 1.1], 1.0, 0.02);
  return { mode, vals: vals.map(v => +v.toFixed(3)), S: S.map(s => +s.toFixed(4)), manualOverrides };
};
window.__runBench = (m, n) => { mode = m; syncModeButtons(m); cache.hits = 0; cache.misses = 0; cache.key = ''; const res = runRasterBenchmark(cv, ctx, (s, t) => render(s, t), n || 300, m); res.cache_hit_rate = +cache.hitRate().toFixed(4); return res; };
window.__renderState = (m, s, t) => { mode = m; syncModeButtons(m); stateStep = s; animTick = t; render(s, t); };
syncModeButtons(mode);
render(stateStep, animTick);
"""

# =============================================================================
# SPECIMEN 05: DATA FEED DISCONNECT (Bayesian Silent-Freeze + Dual-Fault Root Suppression)
# =============================================================================
SPEC_05_JS = r"""
const Q = parseQuery();
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', { willReadFrequently: true });
const cache = new TripartiteCache();

let mode = Q.mode;
let injectFreeze = false;
let injectDualFault = false;
let freezeAgeSec = 0;
let stateStep = Q.stateStep;
let animTick = Q.animTick;

function setMode(m) {
  mode = m;
  syncModeButtons(m);
  render(stateStep, animTick);
}
document.getElementById('btnModeInst').onclick = () => setMode('instrument');
document.getElementById('btnModeNaive').onclick = () => setMode('naive');
document.getElementById('btnModeScifi').onclick = () => setMode('scifi');
document.getElementById('btnModeScifiCached').onclick = () => setMode('scifi_cached');
document.getElementById('btnFreeze').onclick = () => {
  injectFreeze = !injectFreeze;
  if (!injectFreeze) { injectDualFault = false; freezeAgeSec = 0; document.getElementById('btnDual').classList.remove('active'); }
  else freezeAgeSec = 7;
  document.getElementById('btnFreeze').classList.toggle('active', injectFreeze);
  render(stateStep, animTick);
};
document.getElementById('btnDual').onclick = () => {
  injectDualFault = !injectDualFault;
  if (injectDualFault) { injectFreeze = true; freezeAgeSec = 9; document.getElementById('btnFreeze').classList.add('active'); }
  document.getElementById('btnDual').classList.toggle('active', injectDualFault);
  render(stateStep, animTick);
};
document.getElementById('rngAge').oninput = e => { freezeAgeSec = Number(e.target.value); injectFreeze = freezeAgeSec > 0; document.getElementById('btnFreeze').classList.toggle('active', injectFreeze); document.getElementById('lblAge').textContent = `${freezeAgeSec}s`; render(stateStep, animTick); };

function drawLayerC(c, w, h, pad, pMin, pMax) {
  c.fillStyle = TOKENS.bg; c.fillRect(0, 0, w, h);
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  c.fillStyle = TOKENS.rail; c.fillRect(w - pad.r, 0, pad.r, h); c.fillRect(0, h - pad.b, w, pad.b);
  c.fillStyle = TOKENS.surface; c.fillRect(pad.l, pad.t, pw, ph);
  c.strokeStyle = TOKENS.border; c.lineWidth = 1; c.strokeRect(pad.l + 0.5, pad.t + 0.5, pw - 1, ph - 1);
  c.font = TOKENS.monoSm;
  for (let i = 0; i <= 6; i++) {
    const f = i / 6, y = pad.t + f * ph;
    c.strokeStyle = TOKENS.grid; c.beginPath(); c.moveTo(pad.l, y); c.lineTo(pad.l + pw, y); c.stroke();
    c.fillStyle = TOKENS.textDim; c.textAlign = 'left'; c.fillText((pMax - f * (pMax - pMin)).toFixed(1), w - pad.r + 8, y + 3);
  }
  c.strokeStyle = TOKENS.border;
  c.beginPath(); c.moveTo(w - pad.r + 68, 0); c.lineTo(w - pad.r + 68, h); c.stroke();
}

function render(step, tick) {
  const tStart = performance.now();
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 1600, h = cv.clientHeight || 890;
  if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) { cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pad = { l: 24, r: 288, t: 18, b: 34 };
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  const effStep = step;

  const start = effStep % 300;
  const win = MARKET_DATA.ticks_1s.slice(start, start + 240);
  let pMin = 1e9, pMax = -1e9;
  for (const t of win) { if (t[0] < pMin) pMin = t[0]; if (t[0] > pMax) pMax = t[0]; }
  const qMin = Math.floor((pMin - 8) / 10) * 10, qMax = Math.ceil((pMax + 8) / 10) * 10;

  const cImg = cache.ensure(w, h, dpr, `${qMin}|${qMax}`, (c, cw, ch) => drawLayerC(c, cw, ch, pad, qMin, qMax), mode === 'naive');
  ctx.drawImage(cImg, 0, 0, w, h);

  // Bayesian Silent-Freeze Threshold tau_Bayes (C11: ~4s in active BTCUSDT)
  const tauBayes = 4.0;
  const age = injectFreeze ? Math.max(freezeAgeSec, 1) : 0;
  const isFrozen = age >= tauBayes;
  const mapY = p => pad.t + (1 - (p - qMin) / (qMax - qMin)) * ph;

  // Update decoupled <0.5% micro-liveness dot
  const dot = document.getElementById('livenessDot');
  dot.classList.toggle('stale', isFrozen);
  dot.style.opacity = isFrozen ? '1' : ((tick % 2 === 0) ? '0.95' : '0.45');

  // Price polyline: desaturate & freeze trailing flatline upon silent freeze!
  ctx.strokeStyle = isFrozen ? '#64748b' : TOKENS.up;
  ctx.lineWidth = 2;
  ctx.beginPath();
  const freezeCut = isFrozen ? Math.max(40, win.length - Math.min(80, age * 4)) : win.length;
  for (let i = 0; i < win.length; i++) {
    const pxVal = i < freezeCut ? win[i][0] : win[freezeCut - 1][0];
    const x = pad.l + (i / (win.length - 1)) * pw;
    const y = mapY(pxVal);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // If frozen, shade stale interval honestly without erasing historical data!
  if (isFrozen) {
    const fx = pad.l + ((freezeCut - 1) / (win.length - 1)) * pw;
    ctx.fillStyle = 'rgba(255, 46, 76, 0.11)';
    ctx.fillRect(fx, pad.t, pad.l + pw - fx, ph);
    // Low-frequency peripheral high-luminance solid fault beacon on top rail (C10 revision: survives 12-deg blur!)
    ctx.fillStyle = TOKENS.crit;
    ctx.fillRect(pad.l, pad.t, pw, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pad.l + 4, pad.t + 2, pw - 8, 6);
  }

  // Right Segregated Causal Root-Fault Diagnostics Rail (strictly separated from price ticks!)
  const rx = w - pad.r + 80;
  ctx.font = TOKENS.mono; ctx.textAlign = 'left';
  ctx.fillStyle = TOKENS.text; ctx.fillText('FEED HEALTH & BAYES', rx, pad.t + 24);
  ctx.font = TOKENS.monoSm;
  ctx.fillStyle = isFrozen ? TOKENS.crit : TOKENS.up;
  ctx.fillText(`STATE: ${isFrozen ? 'SILENT FREEZE' : 'LIVE STREAM'}`, rx, pad.t + 48);
  ctx.fillStyle = TOKENS.textDim;
  ctx.fillText(`STALENESS: ${age.toFixed(1)}s`, rx, pad.t + 68);
  ctx.fillText(`TAU_BAYES: ${tauBayes.toFixed(1)}s (p0<1e-4)`, rx, pad.t + 86);
  ctx.fillText(`FIXED T/O: 15.0s (-66.7% lag)`, rx, pad.t + 104);

  // Causal Root-Fault Suppression panel (Dual-Fault: Feed Freeze + Downstream Stop Breach)
  ctx.strokeStyle = TOKENS.border; ctx.strokeRect(rx - 4, pad.t + 126, pad.r - 92, 118);
  ctx.fillStyle = TOKENS.text; ctx.fillText('CAUSAL FAULT GRAPH', rx + 2, pad.t + 144);
  if (injectDualFault) {
    ctx.fillStyle = TOKENS.crit; ctx.fillText('[ROOT] FEED DISCONNECT', rx + 2, pad.t + 168);
    ctx.fillStyle = TOKENS.textMute; ctx.fillText('[SUPPRESSED] STOP BREACH', rx + 2, pad.t + 190);
    ctx.fillStyle = TOKENS.textDim; ctx.fillText('Downstream alert muted:', rx + 2, pad.t + 212);
    ctx.fillText('price telemetry is stale.', rx + 2, pad.t + 228);
  } else if (isFrozen) {
    ctx.fillStyle = TOKENS.crit; ctx.fillText('[ROOT] FEED DISCONNECT', rx + 2, pad.t + 168);
    ctx.fillStyle = TOKENS.textDim; ctx.fillText('Order entry safety-locked.', rx + 2, pad.t + 192);
  } else {
    ctx.fillStyle = TOKENS.up; ctx.fillText('[OK] NO ACTIVE FAULTS', rx + 2, pad.t + 168);
    ctx.fillStyle = TOKENS.textDim; ctx.fillText('Micro-liveness <0.5% area', rx + 2, pad.t + 192);
  }

  drawModeOverlay(ctx, w, h, mode, tick);
  const dtMs = performance.now() - tStart;
  document.getElementById('statusLeft').textContent = `Real BTCUSDT 1s Stream | FreezeAge=${age}s (tau_Bayes=${tauBayes}s) | DualFaultSuppression=${injectDualFault ? 'ACTIVE' : 'STANDBY'}`;
  document.getElementById('statusRight').textContent = `Mode: ${mode.toUpperCase()} | C-Cache Hit: ${(cache.hitRate()*100).toFixed(1)}% | Frame: ${dtMs.toFixed(2)}ms`;
}

window.addEventListener('resize', () => render(stateStep, animTick));
window.__runBench = (m, n) => { mode = m; syncModeButtons(m); cache.hits = 0; cache.misses = 0; cache.key = ''; const res = runRasterBenchmark(cv, ctx, (s, t) => render(s, t), n || 300, m); res.cache_hit_rate = +cache.hitRate().toFixed(4); return res; };
window.__renderState = (m, s, t) => { mode = m; syncModeButtons(m); stateStep = s; animTick = t; render(s, t); };
syncModeButtons(mode);
render(stateStep, animTick);
"""

# =============================================================================
# SPECIMEN 06: FULL-SCREEN UNIFIED WORKBENCH (ATAS X / KATANAview Architecture)
# All panels connected as one unified whole + Coordinate-Isomorphic Single-Beam Coupling
# =============================================================================
SPEC_06_JS = r"""
const Q = parseQuery();
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', { willReadFrequently: true });
const cache = new TripartiteCache();

let mode = Q.mode;
let stateStep = Q.stateStep;
let animTick = Q.animTick;
let splitX = 0.68;      // Draggable vertical divider between Main Chart and Right DOM/Risk Stack
let splitY = 0.72;      // Draggable horizontal divider between Main Chart and Bottom Risk/Volume Strip
let beamActive = false; // Hover-gated coordinate-isomorphic single beam (H36*)
let mouse = { x: 480, y: 280 };
let draggingSplit = null;
let playing = false;
let rafId = null;

function setMode(m) {
  mode = m;
  syncModeButtons(m);
  render(stateStep, animTick);
}
document.getElementById('btnModeInst').onclick = () => setMode('instrument');
document.getElementById('btnModeNaive').onclick = () => setMode('naive');
document.getElementById('btnModeScifi').onclick = () => setMode('scifi');
document.getElementById('btnModeScifiCached').onclick = () => setMode('scifi_cached');
document.getElementById('btnPlay').onclick = () => {
  playing = !playing;
  document.getElementById('btnPlay').classList.toggle('active', playing);
  document.getElementById('btnPlay').textContent = playing ? 'PAUSE' : 'REPLAY';
  if (playing) loopPlay(); else if (rafId) cancelAnimationFrame(rafId);
};
function loopPlay() {
  if (!playing) return;
  stateStep = (stateStep + 1) % 150;
  animTick++;
  render(stateStep, animTick);
  rafId = requestAnimationFrame(loopPlay);
}

function getLayout(w, h) {
  const gap = 1;
  const leftW = Math.floor(w * splitX);
  const rightW = w - leftW - gap;
  const topH = Math.floor(h * splitY);
  const botH = h - topH - gap;
  const domH = Math.floor(h * 0.54);
  const riskH = Math.floor(h * 0.25);
  const miniH = h - domH - riskH - 2 * gap;
  return {
    chart: { x: 0, y: 0, w: leftW - 76, h: topH },
    priceRail: { x: leftW - 76, y: 0, w: 76, h: topH },
    botStrip: { x: 0, y: topH + gap, w: leftW, h: botH },
    dom: { x: leftW + gap, y: 0, w: rightW, h: domH },
    risk: { x: leftW + gap, y: domH + gap, w: rightW, h: riskH },
    minimap: { x: leftW + gap, y: domH + riskH + 2 * gap, w: rightW, h: miniH },
    leftW, topH,
  };
}

function drawLayerC(c, w, h, L, qMin, qMax) {
  c.fillStyle = TOKENS.bg; c.fillRect(0, 0, w, h);
  // Crisp 1px orthogonal panel grid (maximizing AC_spatial & rho_ortho from C4)
  for (const box of [L.chart, L.botStrip, L.dom, L.risk, L.minimap]) {
    c.fillStyle = TOKENS.surface; c.fillRect(box.x, box.y, box.w, box.h);
    c.strokeStyle = TOKENS.border; c.lineWidth = 1; c.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
  }
  c.fillStyle = TOKENS.rail; c.fillRect(L.priceRail.x, L.priceRail.y, L.priceRail.w, L.priceRail.h);
  c.strokeStyle = TOKENS.border; c.strokeRect(L.priceRail.x + 0.5, L.priceRail.y + 0.5, L.priceRail.w - 1, L.priceRail.h - 1);

  // Price-Y Calibration Grid shared across Chart <-> PriceRail (n=7 ticks)
  c.font = TOKENS.monoSm;
  for (let i = 1; i <= 6; i++) {
    const f = i / 7, y = L.chart.y + f * L.chart.h;
    const pr = qMax - f * (qMax - qMin);
    c.strokeStyle = TOKENS.grid;
    c.beginPath(); c.moveTo(L.chart.x, y); c.lineTo(L.chart.x + L.chart.w, y); c.stroke();
    c.fillStyle = TOKENS.textDim; c.textAlign = 'left';
    c.fillText(pr.toFixed(0), L.priceRail.x + 26, y + 3);
  }
  // Time-X Calibration Grid shared across Chart <-> BotStrip
  for (let i = 1; i <= 7; i++) {
    const x = L.chart.x + (i / 8) * L.chart.w;
    c.strokeStyle = TOKENS.grid;
    c.beginPath(); c.moveTo(x, L.chart.y); c.lineTo(x, L.botStrip.y + L.botStrip.h); c.stroke();
  }
  // Panel corner micro-titles (segregated header strips)
  c.fillStyle = TOKENS.textMute; c.textAlign = 'left';
  c.fillText('BTCUSDT 1M · REAL MARKET STREAM', L.chart.x + 10, 15);
  c.fillText('LIQ / PX', L.priceRail.x + 6, 15);
  c.fillText('SYNCHRONIZED VOLUME & RISK VELOCITY (TIME-X COUPLED)', L.botStrip.x + 10, L.botStrip.y + 15);
  c.fillText('KRAKEN 500-LVL CONTINUOUS DOM (PRICE-Y COUPLED)', L.dom.x + 10, L.dom.y + 15);
  c.fillText('KKT RISK ENVELOPE (k=5)', L.risk.x + 10, L.risk.y + 15);
  c.fillText('EMA PARAMETER TERRAIN', L.minimap.x + 10, L.minimap.y + 15);
}

function render(step, tick) {
  const tStart = performance.now();
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 1600, h = cv.clientHeight || 890;
  if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) { cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const L = getLayout(w, h);
  const effStep = step;

  // Real BTCUSDT rolling 120-bar window
  const sIdx = effStep % 150;
  const slice = MARKET_DATA.bars_1m.slice(sIdx, sIdx + 120);
  let pMin = 1e9, pMax = -1e9, vMax = 1;
  for (const b of slice) { if (b[2] < pMin) pMin = b[2]; if (b[1] > pMax) pMax = b[1]; if (b[4] > vMax) vMax = b[4]; }
  const qMin = Math.floor((pMin - 40) / 30) * 30, qMax = Math.ceil((pMax + 40) / 30) * 30;

  // Offscreen Cache Layer C (invalidated only on layout drag or quantized Y-autoscale change!)
  const cImg = cache.ensure(w, h, dpr, `${L.leftW}|${L.topH}|${qMin}|${qMax}`, (c, cw, ch) => drawLayerC(c, cw, ch, L, qMin, qMax), mode === 'naive');
  ctx.drawImage(cImg, 0, 0, w, h);

  const mapY = p => L.chart.y + 22 + (1 - (p - qMin) / (qMax - qMin)) * (L.chart.h - 32);
  const lastPx = slice[slice.length - 1][3];
  const entry = slice[20][3];
  const stopPx = entry * (1 - 38 / 1e4);

  // 1. Main Chart Candles + Position Corridor (Layer S+)
  const yEnt = mapY(entry), yStp = mapY(stopPx);
  ctx.fillStyle = 'rgba(255, 46, 76, 0.08)';
  ctx.fillRect(L.chart.x + 1, Math.min(yEnt, yStp), L.chart.w - 2, Math.abs(yStp - yEnt));

  const stepX = (L.chart.w - 16) / slice.length;
  for (let i = 0; i < slice.length; i++) {
    const [o, hi, lo, cl, vol] = slice[i];
    const x = L.chart.x + 8 + (i + 0.5) * stepX;
    const up = cl >= o;
    ctx.strokeStyle = up ? TOKENS.up : TOKENS.down;
    ctx.fillStyle = up ? TOKENS.up : TOKENS.down;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, mapY(hi)); ctx.lineTo(x, mapY(lo)); ctx.stroke();
    const yt = mapY(Math.max(o, cl)), yb = mapY(Math.min(o, cl));
    ctx.fillRect(x - stepX * 0.32, yt, Math.max(1.5, stepX * 0.64), Math.max(1.4, yb - yt));

    // Synchronized Bottom Strip: Volume bars (sky-blue / ochre-sand)
    const vh = (vol / vMax) * (L.botStrip.h - 34);
    ctx.fillStyle = up ? 'rgba(56, 189, 248, 0.35)' : 'rgba(217, 155, 82, 0.35)';
    ctx.fillRect(x - stepX * 0.3, L.botStrip.y + L.botStrip.h - 6 - vh, Math.max(1.5, stepX * 0.6), vh);
  }
  // Entry & Stop lines
  ctx.strokeStyle = TOKENS.textDim; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.moveTo(L.chart.x, yEnt); ctx.lineTo(L.chart.x + L.chart.w, yEnt); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = TOKENS.crit; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(L.chart.x, yStp); ctx.lineTo(L.chart.x + L.chart.w, yStp); ctx.stroke();

  // 2. Price-Axis 3-Tier Liquidity-Vacuum Halo (integrated directly on PriceRail, C9)
  const kBins = MARKET_DATA.kraken.bids.concat(MARKET_DATA.kraken.asks);
  for (const bin of kBins) {
    const y = mapY(lastPx * (1 + bin.bps / 1e4));
    if (y < L.priceRail.y + 22 || y > L.priceRail.y + L.priceRail.h - 8) continue;
    ctx.fillStyle = bin.tier === 2 ? TOKENS.haloVac : (bin.tier === 1 ? TOKENS.haloThin : TOKENS.haloDense);
    ctx.fillRect(L.priceRail.x + 2, y - 2, bin.tier === 2 ? 18 : (bin.tier === 1 ? 12 : 7), 4);
  }
  // Current price pill on PriceRail
  const yCur = mapY(lastPx);
  ctx.fillStyle = TOKENS.up; ctx.fillRect(L.priceRail.x + 22, yCur - 8, 52, 16);
  ctx.fillStyle = '#090d12'; ctx.font = TOKENS.monoSm; ctx.textAlign = 'left';
  ctx.fillText(lastPx.toFixed(0), L.priceRail.x + 25, yCur + 3);

  // 3. Right-Top: Continuous Kraken DOM Ladder (complements 3-tier halo per C9 revision!)
  const domTop = L.dom.y + 24, domUsable = L.dom.h - 32;
  const maxVol = Math.max(...kBins.map(b => b.vol), 0.1);
  const nRows = 28;
  const rowH = domUsable / nRows;
  for (let r = 0; r < nRows; r++) {
    const isAsk = r < nRows / 2;
    const arr = isAsk ? MARKET_DATA.kraken.asks : MARKET_DATA.kraken.bids;
    const bIdx = isAsk ? (nRows / 2 - 1 - r) : (r - nRows / 2);
    const bin = arr[Math.min(arr.length - 1, bIdx)];
    const ry = domTop + r * rowH;
    const bw = Math.min(L.dom.w - 92, (bin.vol / maxVol) * (L.dom.w - 92));
    ctx.fillStyle = isAsk ? 'rgba(217, 155, 82, 0.30)' : 'rgba(56, 189, 248, 0.28)';
    ctx.fillRect(L.dom.x + 84, ry + 1, bw, Math.max(2, rowH - 2));
    ctx.fillStyle = bin.tier === 2 ? TOKENS.crit : TOKENS.textDim;
    ctx.font = '10px monospace'; ctx.textAlign = 'left';
    ctx.fillText((lastPx * (1 + bin.bps / 1e4)).toFixed(1), L.dom.x + 10, ry + rowH * 0.72);
    ctx.textAlign = 'right';
    ctx.fillText(bin.vol.toFixed(2), L.dom.x + L.dom.w - 8, ry + rowH * 0.72);
  }

  // 4. Right-Middle: KKT Risk Envelope Compact Bars (k=5)
  const moveBps = (lastPx - entry) / entry * 1e4;
  const riskV = [
    Math.min(1, Math.max(0.08, -moveBps / 38)),
    Math.min(1, Math.max(0.10, Math.abs(moveBps) / 55)),
    Math.min(1, Math.max(0.14, (slice[slice.length-1][1] - slice[slice.length-1][2]) / 30)),
    0.42, 0.36
  ];
  const S = allocateKKT(riskV.map(v => 0.05 + 3 * v * v), [1.2, 1, 1, 0.9, 1.1], 1.0, 0.02);
  const rLabels = ['STP', 'DDV', 'VOL', 'LIQ', 'MRG'];
  const rStartY = L.risk.y + 28, rGap = (L.risk.h - 36) / 5;
  for (let i = 0; i < 5; i++) {
    const ry = rStartY + i * rGap;
    ctx.fillStyle = TOKENS.textDim; ctx.font = '10px monospace'; ctx.textAlign = 'left';
    ctx.fillText(rLabels[i], L.risk.x + 10, ry + 9);
    const bx = L.risk.x + 42, bw = L.risk.w - 92;
    ctx.fillStyle = '#1b2330'; ctx.fillRect(bx, ry + 1, bw, 10);
    ctx.fillStyle = riskV[i] > 0.75 ? TOKENS.crit : (riskV[i] > 0.55 ? TOKENS.warn : TOKENS.up);
    ctx.fillRect(bx, ry + 1, bw * riskV[i], 10);
    ctx.fillStyle = TOKENS.textDim; ctx.textAlign = 'right';
    ctx.fillText(`S*${(S[i]*100).toFixed(0)}%`, L.risk.x + L.risk.w - 8, ry + 9);
  }

  // 5. Right-Bottom: Embedded Real EMA Sharpe Mini-Map
  const Z = MARKET_DATA.surf_smooth.sharpe;
  const N = Z.length, mx = L.minimap.x + 10, my = L.minimap.y + 22, mw = L.minimap.w - 20, mh = L.minimap.h - 30;
  const cw = mw / N, ch = mh / N;
  for (let i = 0; i < N; i += 2) {
    for (let j = 0; j < N; j += 2) {
      const t = Math.max(0, Math.min(1, (Z[i][j] + 1.5) / 5.0));
      ctx.fillStyle = `rgb(${Math.round(16+t*26)}, ${Math.round(22+t*56)}, ${Math.round(32+t*96)})`;
      ctx.fillRect(mx + j * cw, my + (N - 2 - i) * ch, cw * 2 + 0.6, ch * 2 + 0.6);
    }
  }

  // 6. Coordinate-Isomorphic Hover-Gated Single-Beam Coupling (H36*)
  // Price-Y horizontal beam ONLY links Chart <-> PriceRail <-> DOM; Time-X vertical beam ONLY links Chart <-> BotStrip!
  if (beamActive && mouse.x >= L.chart.x && mouse.x <= L.chart.x + L.chart.w && mouse.y >= L.chart.y && mouse.y <= L.chart.y + L.chart.h) {
    ctx.strokeStyle = 'rgba(220, 227, 236, 0.58)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(mouse.x, L.chart.y); ctx.lineTo(mouse.x, L.botStrip.y + L.botStrip.h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(L.chart.x, mouse.y); ctx.lineTo(L.dom.x + L.dom.w, mouse.y); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Micro-liveness dot decoupled from volatility (<0.5% area)
  document.getElementById('livenessDot').style.opacity = (tick % 2 === 0) ? '0.95' : '0.45';

  drawModeOverlay(ctx, w, h, mode, tick);
  const dtMs = performance.now() - tStart;
  document.getElementById('statusLeft').textContent = `UNIFIED WORKBENCH (ATAS X / KATANAview Architecture) | BTCUSDT=${lastPx.toFixed(1)} | Coord-Isomorphic Beam=${beamActive ? 'LOCKED' : 'IDLE'}`;
  document.getElementById('statusRight').textContent = `Mode: ${mode.toUpperCase()} | C-Cache Hit: ${(cache.hitRate()*100).toFixed(1)}% | Frame: ${dtMs.toFixed(2)}ms`;
}

cv.addEventListener('pointerdown', e => {
  const r = cv.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  if (Math.abs(x - r.width * splitX) < 10) draggingSplit = 'x';
  else if (Math.abs(y - r.height * splitY) < 10 && x < r.width * splitX) draggingSplit = 'y';
});
window.addEventListener('pointerup', () => draggingSplit = null);
cv.addEventListener('pointerleave', () => { beamActive = false; render(stateStep, animTick); });
cv.addEventListener('pointermove', e => {
  const r = cv.getBoundingClientRect();
  mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top;
  if (draggingSplit === 'x') splitX = Math.max(0.45, Math.min(0.80, mouse.x / r.width));
  else if (draggingSplit === 'y') splitY = Math.max(0.45, Math.min(0.84, mouse.y / r.height));
  else beamActive = true;
  render(stateStep, animTick);
});
window.addEventListener('resize', () => render(stateStep, animTick));
window.__runBench = (m, n, hoverOn) => {
  mode = m; syncModeButtons(m); beamActive = !!hoverOn; cache.hits = 0; cache.misses = 0; cache.key = '';
  const res = runRasterBenchmark(cv, ctx, (s, t) => {
    if (hoverOn) { mouse.x = 180 + (s * 7) % 620; mouse.y = 90 + (s * 5) % 420; }
    render(s, t);
  }, n || 300, m);
  res.cache_hit_rate = +cache.hitRate().toFixed(4);
  return res;
};
window.__renderState = (m, s, t) => { mode = m; syncModeButtons(m); stateStep = s; animTick = t; render(s, t); };
syncModeButtons(mode);
render(stateStep, animTick);
"""


def main():
    parser = argparse.ArgumentParser(description="Build 6 standalone offline interactive trading instrument specimens.")
    parser.add_argument("--market-dir", type=str, default=None, help="Directory with Binance Vision BTCUSDT 1s CSVs & Kraken JSONs")
    args = parser.parse_args()
    market_dir = resolve_market_dir(args.market_dir)
    print(f"Extracting real market data payload from {market_dir} for 6 offline specimens...")
    data = prepare_real_market_payload(market_dir)

    # Write shared standalone JS compiler core (inlined into each offline zero-CORS HTML file)
    compiler_path = SPEC_DIR / "instrument_compiler.js"
    compiler_path.write_text(SHARED_JS.strip() + "\n", encoding="utf-8")
    print(f"  Wrote instrument_compiler.js          ({compiler_path.stat().st_size / 1024:.1f} KB)")

    specs = [
        (
            "01_parameter_map.html",
            "Parameter Map — EMA Sharpe Terrain",
            "SPEC-01",
            {"surf_smooth": data["surf_smooth"], "surf_rough": data["surf_rough"]},
            '<button id="btnRegSmooth" class="btn active">SMOOTH</button><button id="btnRegRough" class="btn">ROUGH</button>'
            '<span class="ctrl-group">BLEND:<input id="rngBlend" type="range" min="0" max="100" value="0"><span id="lblBlend">0%</span></span>'
            '<button id="btnTanaka" class="btn">TANAKA</button><button id="btnResetView" class="btn">RESET VIEW</button>',
            SPEC_01_JS,
        ),
        (
            "02_history_versions.html",
            "History & Versions — 4-Day Strategy Diff",
            "SPEC-02",
            {"versions": data["versions"]},
            '<span class="ctrl-group">BASE:<select id="selBase" class="btn"><option value="0" selected>v1.0</option><option value="1">v1.1</option><option value="2">v1.2</option><option value="3">v1.3</option></select></span>'
            '<span class="ctrl-group">ACT:<select id="selActive" class="btn"><option value="1">v1.1</option><option value="2">v1.2</option><option value="3">v1.3</option><option value="4" selected>v1.4</option></select></span>',
            SPEC_02_JS,
        ),
        (
            "03_position_stoploss_scale.html",
            "Position & Stop-Loss Scale — Panter-Dite + Kraken Halo",
            "SPEC-03",
            {"bars_1m": data["bars_1m"], "kraken": data["kraken"]},
            '<span class="ctrl-group">STOP:<input id="rngStop" type="range" min="10" max="110" value="38"><span id="lblStop">-38bp</span></span>',
            SPEC_03_JS,
        ),
        (
            "04_risk_thresholds.html",
            "Risk Thresholds — KKT Salience Envelope",
            "SPEC-04",
            {"bars_1m": data["bars_1m"]},
            '<span class="ctrl-group">LEV:<input id="rngLev" type="range" min="1" max="10" step="0.5" value="3.5"><span id="lblLev">3.5x</span></span>'
            '<span class="ctrl-group">BUDGET:<input id="rngBudget" type="range" min="0.5" max="5" step="0.5" value="2.0"><span id="lblBudget">2.0%</span></span>'
            '<button id="btnResetRisk" class="btn">LIVE DATA</button>',
            SPEC_04_JS,
        ),
        (
            "05_data_feed_disconnect.html",
            "Data Feed Disconnect — Bayesian Silent-Freeze & Root Suppression",
            "SPEC-05",
            {"ticks_1s": data["ticks_1s"]},
            '<button id="btnFreeze" class="btn danger">FREEZE</button><button id="btnDual" class="btn danger">DUAL-FAULT</button>'
            '<span class="ctrl-group">AGE:<input id="rngAge" type="range" min="0" max="20" value="0"><span id="lblAge">0s</span></span>',
            SPEC_05_JS,
        ),
        (
            "06_unified_workbench.html",
            "Unified Workbench — Connected Multi-Panel Instrument",
            "SPEC-06",
            {"bars_1m": data["bars_1m"], "kraken": data["kraken"], "surf_smooth": data["surf_smooth"]},
            '<button id="btnPlay" class="btn">REPLAY</button><span class="readout-pill">Drag splits &amp; hover beam</span>',
            SPEC_06_JS,
        ),
    ]

    for fname, title, sid, payload, ctrls, js_code in specs:
        html = wrap_html(title, sid, payload, ctrls, js_code)
        out_path = SPEC_DIR / fname
        out_path.write_text(html, encoding="utf-8")
        print(f"  Built {fname:34s} ({out_path.stat().st_size / 1024:.1f} KB)")
    print("All 6 offline interactive specimens built successfully.")


if __name__ == "__main__":
    main()
