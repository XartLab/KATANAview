#!/usr/bin/env python3
"""
Compile the standalone, zero-dependency, offline draggable bidirectional prototype:
  possibility_lens_offline.html

All embedded terrains, trade ledgers, equity curves, 16-coalition guard replays,
4-axis fragility veto profiles, and Behavioral Lineage Spine versions are computed
directly from the real 2024-2025 Binance USD-M BTCUSDT perpetual futures dataset
and verified Round 1-3 experiment artifacts.
"""
import argparse
import difflib
import json
import os
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd


def patch_pine_params(src: str, p0_name: str, p0_val, p1_name: str, p1_val, p0_int: bool, p1_int: bool) -> str:
    """Apply real Pine v6 input literal patch for parameter edits."""
    v0 = str(int(round(p0_val))) if p0_int else f"{float(p0_val):.2f}"
    v1 = str(int(round(p1_val))) if p1_int else f"{float(p1_val):.2f}"
    out = re.sub(
        rf"({re.escape(p0_name)}\s*=\s*input\.(?:int|float)\()([-0-9.]+)",
        rf"\g<1>{v0}",
        src,
        count=1,
    )
    out = re.sub(
        rf"({re.escape(p1_name)}\s*=\s*input\.(?:int|float)\()([-0-9.]+)",
        rf"\g<1>{v1}",
        out,
        count=1,
    )
    return out


def mutate_pine_noop(src: str, mode: str) -> str:
    """Generate real behavior-preserving Pine source refactors for CBDI text-diff calculation."""
    if mode == "rename":
        header = "// Audited refactor: canonicalized local variable identifiers (behavior-preserving)\n"
        out = re.sub(r"\bcond\b", "entry_signal_cond", src)
        out = re.sub(r"\blongCond\b", "long_entry_trigger", out)
        out = re.sub(r"\bshortCond\b", "short_entry_trigger", out)
        out = re.sub(r"\bdir\b", "trend_direction", out)
        out = re.sub(r"\bmid\b", "basis_midline", out)
        return header + out + "\n// End refactored strategy block\n"
    if mode == "reformat":
        lines = []
        for ln in src.splitlines():
            s = ln.rstrip()
            if "=" in s and "==" not in s and ">=" not in s and "<=" not in s and "!=" not in s:
                s = re.sub(r"\s*=\s*", "  =  ", s, count=1)
            lines.append("    " + s if s and not s.startswith("//") else s)
        return "// Auto-formatted style pass (whitespace & comments only)\n" + "\n".join(lines) + "\n"
    return src


def text_edit_distance(src_a: str, src_b: str) -> float:
    return round(1.0 - difflib.SequenceMatcher(None, src_a, src_b).ratio(), 3)


def downsample_equity(bar_ret: np.ndarray, step: int = 48):
    """Downsample hourly log/simple cumulative return to compact 2-day points."""
    eq = np.cumsum(np.nan_to_num(bar_ret, nan=0.0)) * 100.0  # cumulative % return
    idx = np.arange(0, len(eq), step)
    if idx[-1] != len(eq) - 1:
        idx = np.append(idx, len(eq) - 1)
    return [round(float(eq[i]), 2) for i in idx], [int(i) for i in idx]


def compute_sr_simple(bar_ret: np.ndarray):
    s = np.nan_to_num(bar_ret, nan=0.0)
    sd = float(np.std(s))
    if sd < 1e-12:
        return 0.0
    return float(np.mean(s) / sd * np.sqrt(8760.0))


def run_cell_detail(engine_mod, sid: str, o, h, l, c, funding, hours, high_vol, ts_iso, p0, p1, p2=0.0, clause_mask=31):
    sig_dir, order_type, entry_stop_px, tp_dist, sl_dist, trail_dist, max_hold, warmup = engine_mod.generate_signals(
        sid, o, h, l, c, funding, hours, float(p0), float(p1), float(p2), int(clause_mask)
    )
    bar_ret, pos_arr, trade_pnls, trade_gross, trade_eb, trade_xb, n_trades, n_dt, tot_fund, tot_cost = engine_mod.simulate_execution(
        o, h, l, c, funding, high_vol, sig_dir, order_type, entry_stop_px, tp_dist, sl_dist, trail_dist, max_hold, warmup, 1
    )
    # Split IS [0, 8616) and OOS [8784, 17544)
    is_sr = compute_sr_simple(bar_ret[:8616])
    oos_sr = compute_sr_simple(bar_ret[8784:])
    eq_pts, eq_idx = downsample_equity(bar_ret, step=72)  # 3-day stride -> ~244 pts

    # Build compact trade ledger: select top impact trades + chronological sample (up to 36 trades)
    trades = []
    if n_trades > 0:
        n_tr = int(n_trades)
        order = np.argsort(np.abs(trade_pnls[:n_tr]))[::-1]
        pick = sorted(set(order[:20].tolist() + list(range(max(0, n_tr - 16), n_tr))))[:36]
        for idx in pick:
            eb = int(trade_eb[idx])
            xb = int(trade_xb[idx])
            net_pct = float(trade_pnls[idx]) * 100.0
            gr_pct = float(trade_gross[idx]) * 100.0
            drag_pct = gr_pct - net_pct
            side = "LONG" if pos_arr[min(eb, len(pos_arr) - 1)] >= 0 else "SHORT"
            if eb < len(sig_dir) and sig_dir[eb] != 0:
                side = "LONG" if sig_dir[eb] > 0 else "SHORT"
            is_fast_stop = (xb - eb <= 1) and (net_pct < 0)
            trades.append({
                "id": idx + 1,
                "eb": eb,
                "xb": xb,
                "entry_ts": ts_iso[min(eb, len(ts_iso) - 1)],
                "exit_ts": ts_iso[min(xb, len(ts_iso) - 1)],
                "split": "IS" if eb < 8616 else "OOS",
                "side": side,
                "gross_pct": round(gr_pct, 2),
                "net_pct": round(net_pct, 2),
                "drag_pct": round(drag_pct, 2),
                "fast_stop": bool(is_fast_stop),
                "eq_idx": int(round(xb / 72.0)),
            })

    return {
        "p0": round(float(p0), 4),
        "p1": round(float(p1), 4),
        "is_sr": round(is_sr, 3),
        "oos_sr": round(oos_sr, 3),
        "n_trades": int(n_trades),
        "n_dt": int(n_dt),
        "tot_fund_pct": round(float(tot_fund) * 100.0, 2),
        "tot_cost_pct": round(float(tot_cost) * 100.0, 2),
        "eq": eq_pts,
        "trades": trades,
    }


def zscore_series(s: pd.Series) -> pd.Series:
    arr = pd.to_numeric(s, errors="coerce").astype(float)
    mu = float(np.nanmean(arr))
    sd = float(np.nanstd(arr))
    if not np.isfinite(sd) or sd < 1e-12:
        return pd.Series(np.zeros(len(arr)), index=s.index)
    return (arr.fillna(mu) - mu) / sd


def main():
    script_dir = Path(__file__).resolve().parent
    default_work = Path(os.environ.get("POP_WORK_DIR", str(script_dir / "work" / "cache")))
    default_out = Path(os.environ.get("POP_PROTO_DIR", str(script_dir.parent / "prototype"))) / "possibility_lens_offline.html"

    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch-dir", type=Path, default=default_work)
    parser.add_argument("--out-html", type=Path, default=default_out)
    args = parser.parse_args()

    # Load aligned local engine.py first (ensures Pine v6 trap sources match Python execution)
    sys.path.insert(0, str(script_dir))
    import engine

    # Load real BTCUSDT 1h perpetual futures dataset
    mkt_path = args.scratch_dir / "market_data" / "BTCUSDT_1h.parquet"
    if not mkt_path.exists():
        mkt_path = Path(os.environ.get("POP_DATA_DIR", str(script_dir / "work" / "market_data"))) / "BTCUSDT_1h.parquet"
    mdf = pd.read_parquet(mkt_path)
    o = mdf["open"].to_numpy(dtype=np.float64)
    h = mdf["high"].to_numpy(dtype=np.float64)
    l = mdf["low"].to_numpy(dtype=np.float64)
    c = mdf["close"].to_numpy(dtype=np.float64)
    funding = mdf["funding_rate"].to_numpy(dtype=np.float64) if "funding_rate" in mdf.columns else np.zeros(len(c), dtype=np.float64)
    if "open_time" in mdf.columns:
        ts = pd.to_datetime(mdf["open_time"], unit="ms", utc=True)
    else:
        ts = pd.to_datetime(mdf.index, utc=True)
    hours = ts.dt.hour.to_numpy(dtype=np.int64)
    ts_iso = [t.strftime("%Y-%m-%d %H:%M") for t in ts]

    # Causal high_vol_flag (trailing 168h top 5% TR/close, matching engine/round1_worker)
    tr = engine.nb_tr(h, l, c)
    tr_rel = tr / np.maximum(c, 1e-9)
    tr_s = pd.Series(tr_rel)
    q95 = tr_s.rolling(168, min_periods=24).quantile(0.95).shift(1).bfill().to_numpy()
    high_vol = (tr_rel > q95).astype(np.int8)

    npz = np.load(args.scratch_dir / "round1_grids.npz")
    df3_path = script_dir.parent / "data" / "round3_unified_table.csv"
    if not df3_path.exists():
        df3_path = args.scratch_dir / "round3_unified_table.csv"
    df3 = pd.read_csv(df3_path)
    logo_path = script_dir.parent / "data" / "round2_logo_shapley.csv"
    if not logo_path.exists():
        logo_path = args.scratch_dir / "round2_logo_shapley.csv"
    logo_df = pd.read_csv(logo_path)
    by_sid = {s.sid: s for s in engine.STRATEGIES}

    # Precompute exact standardized 5-axis cohort Z-scores (matching S_Linf_rect = max(0, Z_k))
    # AND physically-anchored single-strategy dimensionless risk ratios (zero cohort leakage)
    df3 = df3.copy()
    df3["Z_param"] = zscore_series(df3["F_param"])
    df3["Z_code"] = zscore_series(df3["F_code"])
    df3["Z_exec"] = zscore_series(df3["F_exec"])
    df3["Z_regime"] = zscore_series(df3["F_regime"])
    tail_col = "tail_dep" if "tail_dep" in df3.columns else "top5_share"
    df3["Z_tail"] = zscore_series(df3[tail_col]) if tail_col in df3.columns else 0.0

    flip_s = pd.to_numeric(df3["flip_rate"], errors="coerce").fillna(0.0)
    boot_s = pd.to_numeric(df3["boot_prob_neg"], errors="coerce").fillna(0.5)
    stress_s = np.clip(pd.to_numeric(df3["stress_drop"], errors="coerce").fillna(0.0), 0.0, 1.5)
    bmi_s = pd.to_numeric(df3["bmi"], errors="coerce").fillna(0.0)
    rrs_s = pd.to_numeric(df3["area_rrs_pos"], errors="coerce").fillna(0.0)
    rough_s = pd.to_numeric(df3["roughness"], errors="coerce").fillna(0.0)
    csr_s = pd.to_numeric(df3["code_sr_sens"], errors="coerce").fillna(0.0)
    cbeh_s = pd.to_numeric(df3["code_beh_sens"], errors="coerce").fillna(0.0)

    df3["P_exec"] = (flip_s / 0.30 + boot_s / 0.50 + stress_s / 0.50) / 3.0
    df3["P_regime"] = (bmi_s / 0.60 + np.maximum(0.0, 0.15 - rrs_s) / 0.15) / 2.0
    df3["P_param"] = rough_s / 0.50
    df3["P_code"] = (csr_s / 1.0 + cbeh_s / 0.50) / 2.0
    df3["Veto_ER"] = np.maximum(df3["P_exec"], df3["P_regime"])

    showcase_sids = [
        "tv_supertrend",
        "funding_carry_mr",
        "trap_beta_plateau",
        "trap_fee_doubletouch",
        "trap_overfit_multifilter",
        "trap_asymmetric_cliff",
    ]

    strategies_payload = []
    for sid in showcase_sids:
        spec = by_sid[sid]
        k = f"{sid}__BTCUSDT"
        row = df3[df3["key"] == k].iloc[0]
        p0_vals = npz[f"{k}__p0_vals"]
        p1_vals = npz[f"{k}__p1_vals"]
        sr_gross = np.nan_to_num(npz[f"{k}__sr_is_gross"], nan=0.0)
        sr_net = np.nan_to_num(npz[f"{k}__sr_is_net"], nan=0.0)
        sr_resid = np.nan_to_num(npz[f"{k}__sr_is_resid"], nan=0.0)
        sr_oos = np.nan_to_num(npz[f"{k}__sr_oos_net"], nan=0.0)
        ntr_is = npz[f"{k}__n_trades_is"]
        act = ntr_is >= 15

        # Find canonical anchor coordinates on the 27x27 grid
        sel_net = engine.compute_pabi_and_selectors(sr_net, act)
        sel_res = engine.compute_pabi_and_selectors(sr_resid, act)
        def_i = int(np.argmin(np.abs(p0_vals - spec.params[0][1])))
        def_j = int(np.argmin(np.abs(p1_vals - spec.params[1][1])))
        top_i, top_j = [int(x) for x in sel_net["top"]]
        ar_i, ar_j = [int(x) for x in sel_net["aroundOf"]]
        cv_i, cv_j = [int(x) for x in sel_res["cvar5"]]
        masked_net = np.where(act, sr_net, np.inf)
        cl_i, cl_j = [int(x) for x in np.unravel_index(int(np.argmin(masked_net)), sr_net.shape)]

        p2_def = float(spec.params[2][1]) if len(spec.params) >= 3 else 0.0

        anchors = {
            "default": [def_i, def_j],
            "peak": [top_i, top_j],
            "aroundOf": [ar_i, ar_j],
            "cvar20": [cv_i, cv_j],
            "cliff": [cl_i, cl_j],
        }
        anchor_details = {}
        for aname, (ai, aj) in anchors.items():
            anchor_details[aname] = run_cell_detail(
                engine, sid, o, h, l, c, funding, hours, high_vol, ts_iso,
                p0_vals[ai], p1_vals[aj], p2_def, 31
            )
            anchor_details[aname]["ij"] = [ai, aj]

        # Build 16-coalition exact guard replays for trap_overfit_multifilter
        coalitions = None
        logo_rows = None
        if sid == "trap_overfit_multifilter":
            coalitions = {}
            for mask_4 in range(16):
                cmask = mask_4
                det = run_cell_detail(
                    engine, sid, o, h, l, c, funding, hours, high_vol, ts_iso,
                    p0_vals[def_i], p1_vals[def_j], 0.0, cmask
                )
                coalitions[str(mask_4)] = {
                    "is_sr": det["is_sr"],
                    "oos_sr": det["oos_sr"],
                    "n_trades": det["n_trades"],
                    "eq": det["eq"],
                }
            sub_logo = logo_df[logo_df["sym"] == "BTCUSDT"]
            logo_rows = [
                {
                    "guard": str(r["guard"]),
                    "logo_is_sr": round(float(r["logo_is_sr"]), 3),
                    "logo_oos_sr": round(float(r["logo_oos_sr"]), 3),
                    "shapley_is_sr": round(float(r["shapley_is_sr"]), 3),
                    "shapley_oos_sr": round(float(r["shapley_oos_sr"]), 3),
                }
                for _, r in sub_logo.iterrows()
            ]

        # Build realistic 12-version Behavioral Lineage Spine with REAL difflib Pine source diffs
        base_src = patch_pine_params(
            spec.pine_source, spec.params[0][0], p0_vals[def_i], spec.params[1][0], p1_vals[def_j],
            bool(spec.params[0][4]), bool(spec.params[1][4])
        )
        lineage_versions = []
        v_coords = [
            (def_i, def_j, "v1 Baseline", "Initial Pine script", "param", 0),
            (max(0, def_i - 2), def_j, "v2 Tighten P0", "Adjust P0 -2 steps", "param", 0),
            (max(0, def_i - 2), def_j, "v3 Rename vars", "Refactor comments/names (no-op)", "rename", 0),
            (max(0, def_i - 3), min(26, def_j + 2), "v4 Expand P1", "Broaden P1 threshold", "param", 1),
            (cv_i, cv_j, "v5 CVaR20 center", "Snap to CVaR20 plateau", "param", 1),
            (cv_i, min(26, cv_j + 1), "v6 Trim P1 +1", "Minor P1 micro-tweak", "param", 1),
            (ar_i, ar_j, "v7 aroundOf", "PR#3959 5x5 mean pick", "param", 2),
            (top_i, top_j, "v8 Peak chase", "Chase 2024 IS Sharpe peak", "param", 2),
            (top_i, top_j, "v9 Format code", "Reformat indentation (no-op)", "reformat", 2),
            (cl_i, cl_j, "v10 Cliff probe", "Push parameter into noise floor", "param", 3),
            (min(26, cv_i + 1), cv_j, "v11 Re-center", "Return near CVaR20 anchor", "param", 1),
            (cv_i, cv_j, "v12 Audited", "Final CVaR20 + friction verified", "param", 1),
        ]
        v_rets = []
        for vi, vj, vlbl, vnote, edit_mode, cluster_id in v_coords:
            v_src = patch_pine_params(
                spec.pine_source, spec.params[0][0], p0_vals[vi], spec.params[1][0], p1_vals[vj],
                bool(spec.params[0][4]), bool(spec.params[1][4])
            )
            if edit_mode in ("rename", "reformat"):
                v_src = mutate_pine_noop(v_src, edit_mode)
            d_txt = text_edit_distance(base_src, v_src)

            sig_dir, ot, esp, tpd, sld, trd, mh, wm = engine.generate_signals(
                sid, o, h, l, c, funding, hours, float(p0_vals[vi]), float(p1_vals[vj]), p2_def, 31
            )
            br, _, _, _, _, _, ntr_v, ndt_v, _, _ = engine.simulate_execution(
                o, h, l, c, funding, high_vol, sig_dir, ot, esp, tpd, sld, trd, mh, wm, 1
            )
            v_rets.append(br)
            eq_v, _ = downsample_equity(br, step=72)
            if len(v_rets) == 1:
                d_beh = 0.0
            else:
                a, b = v_rets[0], br
                if np.std(a) > 1e-12 and np.std(b) > 1e-12:
                    corr_ab = float(np.corrcoef(a, b)[0, 1])
                    d_beh = round(max(0.0, 1.0 - corr_ab), 3)
                else:
                    d_beh = 1.0
            lineage_versions.append({
                "label": vlbl,
                "note": vnote,
                "ij": [vi, vj],
                "p0": round(float(p0_vals[vi]), 4),
                "p1": round(float(p1_vals[vj]), 4),
                "is_sr": round(compute_sr_simple(br[:8616]), 3),
                "oos_sr": round(compute_sr_simple(br[8784:]), 3),
                "n_trades": int(ntr_v),
                "d_text": d_txt,
                "d_beh": d_beh,
                "cluster": cluster_id,
                "is_anchor": vlbl in ("v1 Baseline", "v5 CVaR20 center", "v8 Peak chase", "v10 Cliff probe"),
                "eq": eq_v,
            })

        lines = spec.pine_source.splitlines()
        entry_lines = [i + 1 for i, ln in enumerate(lines) if "strategy.entry" in ln]
        exit_lines = [i + 1 for i, ln in enumerate(lines) if "strategy.exit" in ln or "strategy.close" in ln]
        p0_line = next((i + 1 for i, ln in enumerate(lines) if f"{spec.params[0][0]} =" in ln), 3)
        p1_line = next((i + 1 for i, ln in enumerate(lines) if f"{spec.params[1][0]} =" in ln), 4)

        z_vec = [float(row["Z_param"]), float(row["Z_code"]), float(row["Z_exec"]), float(row["Z_regime"]), float(row["Z_tail"])]
        z_names = ["Param", "Code", "Exec", "Regime", "Tail"]
        s_linf_rect = max(0.0, max(z_vec))
        z_top_axis = z_names[int(np.argmax(z_vec))]
        p_exec = float(row["P_exec"])
        p_regime = float(row["P_regime"])
        veto_er = max(p_exec, p_regime)
        er_axis = "Execution" if p_exec >= p_regime else "Regime"

        strategies_payload.append({
            "sid": sid,
            "name": spec.name,
            "group": spec.group,
            "is_trap": bool(spec.is_trap),
            "trap_type": spec.trap_type,
            "description": spec.description,
            "pine_source": spec.pine_source,
            "p0_name": spec.params[0][0],
            "p1_name": spec.params[1][0],
            "p0_is_int": bool(spec.params[0][4]),
            "p1_is_int": bool(spec.params[1][4]),
            "p0_line": p0_line,
            "p1_line": p1_line,
            "entry_lines": entry_lines,
            "exit_lines": exit_lines if exit_lines else entry_lines,
            "p0_vals": [round(float(x), 4) for x in p0_vals],
            "p1_vals": [round(float(x), 4) for x in p1_vals],
            "grids": {
                "gross": np.round(sr_gross, 3).tolist(),
                "net": np.round(sr_net, 3).tolist(),
                "resid": np.round(sr_resid, 3).tolist(),
                "oos": np.round(sr_oos, 3).tolist(),
                "ntr": ntr_is.astype(int).tolist(),
            },
            "anchors": anchors,
            "anchor_details": anchor_details,
            "fragility": {
                "P_exec": round(p_exec, 3),
                "P_regime": round(p_regime, 3),
                "P_param": round(float(row["P_param"]), 3),
                "P_code": round(float(row["P_code"]), 3),
                "Veto_ER": round(veto_er, 3),
                "ER_axis": er_axis,
                "Z_param": round(float(row["Z_param"]), 3),
                "Z_code": round(float(row["Z_code"]), 3),
                "Z_exec": round(float(row["Z_exec"]), 3),
                "Z_regime": round(float(row["Z_regime"]), 3),
                "Z_tail": round(float(row["Z_tail"]), 3),
                "S_Linf_rect": round(s_linf_rect, 3),
                "Z_top_axis": z_top_axis,
                "flip_rate": round(float(row["flip_rate"]) * 100.0, 1) if np.isfinite(row["flip_rate"]) else 0.0,
                "bmi": round(float(row["bmi"]), 3) if np.isfinite(row["bmi"]) else 0.0,
                "area_raw": round(float(row["area_raw_pos"]) * 100.0, 1),
                "area_resid": round(float(row["area_resid_pos"]) * 100.0, 1),
                "area_rrs": round(float(row["area_rrs_pos"]) * 100.0, 1),
                "oos_med_sr": round(float(row["oos_med_sr"]), 3),
            },
            "coalitions": coalitions,
            "logo_rows": logo_rows,
            "lineage": lineage_versions,
        })

    payload_json = json.dumps({
        "dataset": "Binance USD-M BTCUSDT 1h Perpetual Futures (2024-01-01 to 2025-12-31, 17,544 bars; IS=2024, 7d embargo, OOS=2025)",
        "is_split_eq_idx": int(round(8616 / 72.0)),
        "strategies": strategies_payload,
    }, separators=(",", ":"))

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Possibility Lens — KATANAview Research Prototype</title>
<style>
  :root {{
    --bg: #0B0F17;
    --panel: #111827;
    --panel-2: #161F30;
    --border: #243047;
    --text: #E5EDF7;
    --muted: #8B9BB4;
    --accent: #38BDF8;
    --teal: #14B8A6;
    --crimson: #EF4444;
    --amber: #F59E0B;
    --purple: #A78BFA;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }}
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.4;
    height: 100vh;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }}
  /* Top Ribbon: Minimal, ATAS X / KATANAview precision bar */
  header {{
    height: 48px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    padding: 0 14px;
    display: flex;
    align-items: center;
    gap: 12px;
    flex-shrink: 0;
  }}
  .brand {{
    font-weight: 700;
    letter-spacing: 0.04em;
    font-size: 13px;
    color: var(--accent);
    white-space: nowrap;
  }}
  .brand span {{ color: var(--muted); font-weight: 400; margin-left: 4px; font-size: 11px; }}
  select, button {{
    background: var(--panel-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }}
  select:hover, button:hover {{ border-color: var(--accent); }}
  .seg-group {{
    display: inline-flex;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 2px;
    gap: 2px;
  }}
  .seg-btn {{
    border: none;
    background: transparent;
    color: var(--muted);
    padding: 4px 10px;
    border-radius: 5px;
    font-size: 12px;
    font-weight: 500;
  }}
  .seg-btn.active {{
    background: #1D3557;
    color: #FFFFFF;
  }}
  .veto-pill {{
    margin-left: auto;
    padding: 4px 10px;
    border-radius: 999px;
    font-family: var(--mono);
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
  }}
  .veto-ok {{ background: rgba(20,184,166,0.16); color: #5EEAD4; border: 1px solid rgba(20,184,166,0.45); }}
  .veto-warn {{ background: rgba(245,158,11,0.16); color: #FCD34D; border: 1px solid rgba(245,158,11,0.45); }}
  .veto-fail {{ background: rgba(239,68,68,0.18); color: #FCA5A5; border: 1px solid rgba(239,68,68,0.55); }}

  /* Main Split: One Protagonist Canvas (Left 64%) + Bidirectional Code/Equity Lens (Right 36%) */
  main {{
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1.75fr) minmax(330px, 1fr);
    min-height: 0;
  }}
  .stage {{
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--border);
    min-height: 0;
    padding: 12px 14px;
    gap: 10px;
  }}
  .stage-bar {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }}
  .kpi-strip {{
    display: flex;
    gap: 14px;
    font-family: var(--mono);
    font-size: 12px;
  }}
  .kpi {{ display: flex; flex-direction: column; }}
  .kpi .lbl {{ font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }}
  .kpi .val {{ font-weight: 700; font-size: 13px; }}
  .pos {{ color: #38BDF8; }}
  .neg {{ color: #F87171; }}
  .neu {{ color: #CBD5E1; }}

  /* Protagonist View Containers */
  .protagonist {{
    flex: 1;
    min-height: 0;
    display: none;
    flex-direction: column;
  }}
  .protagonist.active {{ display: flex; }}

  /* View 1: Terrain Lens (2D Contour + Orthogonal P0/P1 Slices) */
  .terrain-grid {{
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 124px;
    grid-template-rows: 92px 1fr;
    gap: 8px;
  }}
  .slice-top, .slice-right, .map-wrap {{
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    position: relative;
    overflow: hidden;
  }}
  .map-wrap {{ cursor: crosshair; }}
  .corner-legend {{
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    font-size: 10.5px;
    color: var(--muted);
  }}
  .grad-bar {{
    height: 10px;
    border-radius: 4px;
    background: linear-gradient(90deg, #991B1B 0%, #EF4444 25%, #F8FAFC 50%, #38BDF8 75%, #0369A1 100%);
  }}
  .grad-ticks {{ display: flex; justify-content: space-between; font-family: var(--mono); font-size: 10px; }}
  canvas {{ display: block; width: 100%; height: 100%; }}
  .anchor-bar {{
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 11.5px;
  }}
  .anchor-chip {{
    padding: 3px 8px;
    border-radius: 5px;
    background: var(--panel);
    border: 1px solid var(--border);
    font-family: var(--mono);
    font-size: 11px;
    cursor: pointer;
  }}
  .anchor-chip.sel {{ border-color: var(--accent); background: rgba(56,189,248,0.14); color: #fff; }}

  /* View 2: 4-Axis Fragility Veto */
  .veto-canvas-wrap {{
    flex: 1;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    justify-content: center;
  }}
  .axis-row {{
    display: grid;
    grid-template-columns: 150px 1fr 74px;
    align-items: center;
    gap: 12px;
  }}
  .axis-track {{
    height: 22px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    position: relative;
    overflow: hidden;
  }}
  .axis-zero {{
    position: absolute;
    left: 33.3%;
    top: 0; bottom: 0;
    width: 1px;
    background: #64748B;
  }}
  .axis-fill {{
    position: absolute;
    top: 2px; bottom: 2px;
    border-radius: 4px;
    transition: width 0.2s, left 0.2s;
  }}

  /* View 3: Lineage Spine */
  .spine-wrap {{
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }}
  .spine-canvas-box {{
    flex: 1;
    min-height: 0;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    position: relative;
  }}
  .version-strip {{
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 2px;
  }}
  .v-card {{
    flex: 0 0 auto;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 5px 8px;
    cursor: pointer;
    font-size: 11px;
    font-family: var(--mono);
  }}
  .v-card.anchor {{ border-color: var(--teal); }}
  .v-card.active {{ border-color: var(--accent); background: rgba(56,189,248,0.14); }}

  /* View 4: Trade Ledger */
  .ledger-wrap {{
    flex: 1;
    min-height: 0;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: auto;
  }}
  table {{ width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 11.5px; }}
  th {{
    position: sticky; top: 0;
    background: var(--panel-2);
    color: var(--muted);
    text-align: left;
    padding: 7px 8px;
    border-bottom: 1px solid var(--border);
    font-weight: 600;
  }}
  td {{ padding: 6px 8px; border-bottom: 1px solid rgba(36,48,71,0.55); }}
  tr.trade-row {{ cursor: pointer; }}
  tr.trade-row:hover {{ background: rgba(56,189,248,0.10); }}
  tr.trade-row.selected {{ background: rgba(56,189,248,0.22); }}
  .tag-dt {{ background: rgba(239,68,68,0.2); color: #FCA5A5; padding: 1px 5px; border-radius: 4px; font-size: 10px; }}
  .tag-oos {{ background: rgba(167,139,250,0.2); color: #DDD6FE; padding: 1px 5px; border-radius: 4px; font-size: 10px; }}

  /* Right Panel: Bidirectional Pine v6 Code Lens + Equity Curve */
  .side {{
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 12px 14px;
    gap: 10px;
    background: #0E1420;
  }}
  .side-hdr {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--muted);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }}
  .lens-badge {{
    font-family: var(--mono);
    font-size: 10.5px;
    color: #5EEAD4;
    background: rgba(20,184,166,0.12);
    border: 1px solid rgba(20,184,166,0.35);
    padding: 2px 7px;
    border-radius: 999px;
  }}
  .code-box {{
    flex: 1.25;
    min-height: 0;
    overflow: auto;
    background: #090D14;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 0;
    font-family: var(--mono);
    font-size: 11.5px;
  }}
  .code-line {{
    display: flex;
    padding: 1.5px 10px;
    gap: 10px;
    white-space: pre;
    transition: background 0.15s;
  }}
  .code-line .ln {{ color: #475569; width: 20px; text-align: right; user-select: none; flex-shrink: 0; }}
  .code-line.hl-param {{ background: rgba(56,189,248,0.16); border-left: 2px solid var(--accent); }}
  .code-line.hl-trade {{ background: rgba(245,158,11,0.20); border-left: 2px solid var(--amber); }}
  .param-inputs {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }}
  .p-ctrl {{
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 7px 9px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }}
  .p-ctrl label {{
    font-family: var(--mono);
    font-size: 11px;
    color: var(--accent);
    display: flex;
    justify-content: space-between;
  }}
  .p-ctrl input[type=range] {{ width: 100%; accent-color: var(--accent); }}
  .guards-box {{
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 8px 10px;
    display: none;
    flex-direction: column;
    gap: 5px;
  }}
  .guards-box.visible {{ display: flex; }}
  .guard-row {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: var(--mono);
    font-size: 11px;
    gap: 8px;
  }}
  .eq-box {{
    height: 155px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
  }}
  .eq-hdr {{
    display: flex;
    justify-content: space-between;
    font-family: var(--mono);
    font-size: 10.5px;
    color: var(--muted);
    margin-bottom: 4px;
  }}
  .eq-canvas-wrap {{ flex: 1; min-height: 0; }}
</style>
</head>
<body>
<header>
  <div class="brand">POSSIBILITY LENS <span>BTCUSDT 1h · 2024–2025 Real Data</span></div>
  <select id="stratSelect" title="Select Pine v6 Strategy"></select>
  <div class="seg-group" id="viewTabs">
    <button class="seg-btn active" data-view="terrain">1. Terrain</button>
    <button class="seg-btn" data-view="veto">2. 4-Axis Veto</button>
    <button class="seg-btn" data-view="lineage">3. Lineage Spine</button>
    <button class="seg-btn" data-view="ledger">4. Trades</button>
  </div>
  <div id="vetoPill" class="veto-pill veto-ok">VETO: OK</div>
</header>

<main>
  <section class="stage">
    <div class="stage-bar">
      <div class="seg-group" id="layerTabs">
        <button class="seg-btn" data-layer="gross">Gross</button>
        <button class="seg-btn active" data-layer="net">Net (Real)</button>
        <button class="seg-btn" data-layer="resid">Residual α</button>
        <button class="seg-btn" data-layer="oos">2025 OOS</button>
      </div>
      <div class="kpi-strip">
        <div class="kpi"><span class="lbl">Cell Gross</span><span id="kGross" class="val neu">—</span></div>
        <div class="kpi"><span class="lbl">Cell Net</span><span id="kNet" class="val neu">—</span></div>
        <div class="kpi"><span class="lbl">Residual α</span><span id="kResid" class="val neu">—</span></div>
        <div class="kpi"><span class="lbl">2025 OOS</span><span id="kOos" class="val neu">—</span></div>
        <div class="kpi"><span class="lbl">IS Trades</span><span id="kNtr" class="val neu">—</span></div>
      </div>
    </div>

    <!-- PROTAGONIST 1: 2D Net-Zero Diverging Contour + Hatched Inactive Mask + 1D Cliff Slices -->
    <div class="protagonist active" id="view-terrain">
      <div class="terrain-grid">
        <div class="slice-top"><canvas id="cSliceX"></canvas></div>
        <div class="corner-legend">
          <div style="color:#E5EDF7;font-weight:600;">Net-Zero Scale</div>
          <div class="grad-bar"></div>
          <div class="grad-ticks"><span>-3</span><span>0</span><span>+3</span></div>
          <div>⧄ Hatch: &lt;15 trades</div>
        </div>
        <div class="map-wrap"><canvas id="cTerrain"></canvas></div>
        <div class="slice-right"><canvas id="cSliceY"></canvas></div>
      </div>
      <div class="anchor-bar" style="margin-top:8px;">
        <span style="color:var(--muted);">Snap:</span>
        <button class="anchor-chip" data-anchor="cvar20">★ CVaR20 Safe</button>
        <button class="anchor-chip" data-anchor="aroundOf">aroundOf (PR#3959)</button>
        <button class="anchor-chip" data-anchor="peak">IS Peak</button>
        <button class="anchor-chip" data-anchor="default">Code Default</button>
        <button class="anchor-chip" data-anchor="cliff">Cliff Cell</button>
        <span id="dragHint" style="margin-left:auto;color:var(--muted);font-family:var(--mono);font-size:11px;">Drag map → live Pine write-back</span>
      </div>
    </div>

    <!-- PROTAGONIST 2: 4-Axis Fragility Tensor & Non-Compensatory L_inf Veto -->
    <div class="protagonist" id="view-veto">
      <div class="veto-canvas-wrap" id="vetoBody"></div>
    </div>

    <!-- PROTAGONIST 3: Behavioral Lineage Spine vs PR #3961 Spaghetti -->
    <div class="protagonist" id="view-lineage">
      <div class="spine-wrap">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <div class="seg-group" id="spineModeTabs">
            <button class="seg-btn active" data-smode="spine">Behavioral Lineage Spine (4 Anchors)</button>
            <button class="seg-btn" data-smode="spaghetti">PR #3961 Raw Overlay (All 12)</button>
          </div>
          <span id="cbdiReadout" style="font-family:var(--mono);font-size:11.5px;color:var(--muted);"></span>
        </div>
        <div class="spine-canvas-box"><canvas id="cSpine"></canvas></div>
        <div class="version-strip" id="versionStrip"></div>
      </div>
    </div>

    <!-- PROTAGONIST 4: Trade Ledger (Click Trade -> Highlight Code & Equity Marker) -->
    <div class="protagonist" id="view-ledger">
      <div class="ledger-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th><th>Split</th><th>Side</th><th>Entry (UTC)</th><th>Exit (UTC)</th>
              <th>Gross %</th><th>Net %</th><th>Cost+Fund %</th><th>Flag</th>
            </tr>
          </thead>
          <tbody id="tradeTbody"></tbody>
        </table>
      </div>
    </div>
  </section>

  <!-- RIGHT DOCK: Bidirectional Pine v6 Code Lens + Equity Curve -->
  <aside class="side">
    <div class="side-hdr">
      <span>Bidirectional Pine v6 Lens</span>
      <span class="lens-badge" id="lensState">GetPut · PutGet OK</span>
    </div>

    <div class="param-inputs">
      <div class="p-ctrl">
        <label><span id="lblP0">p0</span><strong id="valP0">—</strong></label>
        <input id="rngP0" type="range" min="0" max="26" value="10">
      </div>
      <div class="p-ctrl">
        <label><span id="lblP1">p1</span><strong id="valP1">—</strong></label>
        <input id="rngP1" type="range" min="0" max="26" value="10">
      </div>
    </div>

    <div class="guards-box" id="guardsBox">
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--amber);font-weight:600;">
        <span>LOGO + Exact 2⁴ Shapley Guard Toggles</span>
        <span id="coalitionKPI" style="font-family:var(--mono);color:var(--text);"></span>
      </div>
      <div id="guardList"></div>
    </div>

    <div class="code-box" id="codeBox"></div>

    <div class="eq-box">
      <div class="eq-hdr">
        <span id="eqTitle">Anchor Net Equity (2024 IS | 2025 OOS)</span>
        <span id="eqStats"></span>
      </div>
      <div class="eq-canvas-wrap"><canvas id="cEquity"></canvas></div>
    </div>
  </aside>
</main>

<script>
const DATA = {payload_json};

const state = {{
  stratIdx: 0,
  view: "terrain",
  layer: "net",
  i: 10, // row = p0
  j: 10, // col = p1
  activeAnchor: "cvar20",
  selectedTrade: null,
  spineMode: "spine",
  selectedVersion: 4,
  guardMask: 15, // 4 bits for trap_overfit_multifilter
  dragging: false,
}};

const $ = id => document.getElementById(id);
const curStrat = () => DATA.strategies[state.stratIdx];

// Diverging Net-Zero Color Map (Colorblind-safe Crimson <-> White <-> Deep Blue)
function srToRGB(v) {{
  const x = Math.max(-3, Math.min(3, v)) / 3.0;
  if (x >= 0) {{
    const r = Math.round(245 - x * (245 - 3));
    const g = Math.round(248 - x * (248 - 105));
    const b = Math.round(250 - x * (250 - 161));
    return `rgb(${{r}},${{g}},${{b}})`;
  }} else {{
    const t = -x;
    const r = Math.round(245 - t * (245 - 153));
    const g = Math.round(248 - t * (248 - 27));
    const b = Math.round(250 - t * (250 - 27));
    return `rgb(${{r}},${{g}},${{b}})`;
  }}
}}

function fmtSR(v) {{ return (v >= 0 ? "+" : "") + v.toFixed(2); }}

function nearestAnchorKey(s, i, j) {{
  let best = "cvar20", bd = 1e9;
  for (const [k, [ai, aj]] of Object.entries(s.anchors)) {{
    const d = (ai - i) * (ai - i) + (aj - j) * (aj - j);
    if (d < bd) {{ bd = d; best = k; }}
  }}
  return best;
}}

function initUI() {{
  const sel = $("stratSelect");
  DATA.strategies.forEach((s, idx) => {{
    const opt = document.createElement("option");
    opt.value = idx;
    opt.textContent = (s.is_trap ? "⚠ " : "● ") + s.name + " (BTCUSDT)";
    sel.appendChild(opt);
  }});
  sel.addEventListener("change", () => {{
    state.stratIdx = parseInt(sel.value, 10);
    state.selectedTrade = null;
    state.guardMask = 15;
    const s = curStrat();
    const [ci, cj] = s.anchors.cvar20;
    state.i = ci; state.j = cj; state.activeAnchor = "cvar20";
    renderAll();
  }});

  $("viewTabs").addEventListener("click", e => {{
    const b = e.target.closest("button[data-view]");
    if (!b) return;
    state.view = b.dataset.view;
    document.querySelectorAll("#viewTabs .seg-btn").forEach(x => x.classList.toggle("active", x === b));
    document.querySelectorAll(".protagonist").forEach(x => x.classList.toggle("active", x.id === "view-" + state.view));
    renderAll();
  }});

  $("layerTabs").addEventListener("click", e => {{
    const b = e.target.closest("button[data-layer]");
    if (!b) return;
    state.layer = b.dataset.layer;
    document.querySelectorAll("#layerTabs .seg-btn").forEach(x => x.classList.toggle("active", x === b));
    renderTerrainAndSlices();
  }});

  document.querySelectorAll(".anchor-chip").forEach(btn => {{
    btn.addEventListener("click", () => {{
      const s = curStrat();
      const k = btn.dataset.anchor;
      const [ai, aj] = s.anchors[k];
      state.i = ai; state.j = aj; state.activeAnchor = k; state.selectedTrade = null;
      renderAll();
    }});
  }});

  $("rngP0").addEventListener("input", e => {{
    state.i = parseInt(e.target.value, 10);
    state.activeAnchor = nearestAnchorKey(curStrat(), state.i, state.j);
    state.selectedTrade = null;
    renderAll();
  }});
  $("rngP1").addEventListener("input", e => {{
    state.j = parseInt(e.target.value, 10);
    state.activeAnchor = nearestAnchorKey(curStrat(), state.i, state.j);
    state.selectedTrade = null;
    renderAll();
  }});

  $("spineModeTabs").addEventListener("click", e => {{
    const b = e.target.closest("button[data-smode]");
    if (!b) return;
    state.spineMode = b.dataset.smode;
    document.querySelectorAll("#spineModeTabs .seg-btn").forEach(x => x.classList.toggle("active", x === b));
    renderLineage();
  }});

  const cT = $("cTerrain");
  const updateFromPointer = ev => {{
    const rect = cT.getBoundingClientRect();
    const padL = 40, padB = 26, padT = 10, padR = 10;
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const gw = rect.width - padL - padR;
    const gh = rect.height - padT - padB;
    const j = Math.max(0, Math.min(26, Math.floor(((x - padL) / gw) * 27)));
    const i = Math.max(0, Math.min(26, 26 - Math.floor(((y - padT) / gh) * 27)));
    if (i !== state.i || j !== state.j) {{
      state.i = i; state.j = j;
      state.activeAnchor = nearestAnchorKey(curStrat(), i, j);
      state.selectedTrade = null;
      renderAll();
    }}
  }};
  cT.addEventListener("pointerdown", e => {{ state.dragging = true; cT.setPointerCapture(e.pointerId); updateFromPointer(e); }});
  cT.addEventListener("pointermove", e => {{ if (state.dragging) updateFromPointer(e); }});
  cT.addEventListener("pointerup", () => {{ state.dragging = false; }});

  window.addEventListener("resize", () => renderAll());

  const s0 = curStrat();
  state.i = s0.anchors.cvar20[0];
  state.j = s0.anchors.cvar20[1];
  renderAll();
}}

function setupCanvas(canvas) {{
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  const w = Math.max(10, Math.floor(r.width));
  const h = Math.max(10, Math.floor(r.height));
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {{
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }}
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return {{ ctx, w, h }};
}}

function renderHeaderAndKPIs() {{
  const s = curStrat();
  const i = state.i, j = state.j;
  const g = s.grids.gross[i][j], n = s.grids.net[i][j], r = s.grids.resid[i][j], o = s.grids.oos[i][j], nt = s.grids.ntr[i][j];
  const setK = (id, v, isInt=false) => {{
    const el = $(id);
    el.textContent = isInt ? String(v) : fmtSR(v);
    el.className = "val " + (isInt ? (v < 15 ? "neg" : "neu") : (v > 0.05 ? "pos" : v < -0.05 ? "neg" : "neu"));
  }};
  setK("kGross", g); setK("kNet", n); setK("kResid", r); setK("kOos", o); setK("kNtr", nt, true);

  const vp = $("vetoPill");
  const ver = s.fragility.Veto_ER;
  if (ver >= 1.00) {{
    vp.className = "veto-pill veto-fail";
    vp.textContent = `HARD VETO: ${{ver.toFixed(2)}}× (${{s.fragility.ER_axis}})`;
  }} else if (ver >= 0.70) {{
    vp.className = "veto-pill veto-warn";
    vp.textContent = `CAUTION: ${{ver.toFixed(2)}}× (${{s.fragility.ER_axis}})`;
  }} else {{
    vp.className = "veto-pill veto-ok";
    vp.textContent = `PASS: ${{ver.toFixed(2)}}× max(E,R)`;
  }}

  $("lblP0").textContent = s.p0_name;
  $("lblP1").textContent = s.p1_name;
  $("valP0").textContent = s.p0_is_int ? Math.round(s.p0_vals[i]) : s.p0_vals[i].toFixed(2);
  $("valP1").textContent = s.p1_is_int ? Math.round(s.p1_vals[j]) : s.p1_vals[j].toFixed(2);
  $("rngP0").value = i;
  $("rngP1").value = j;

  document.querySelectorAll(".anchor-chip").forEach(btn => {{
    const [ai, aj] = s.anchors[btn.dataset.anchor];
    btn.classList.toggle("sel", ai === i && aj === j);
  }});
}}

function renderTerrainAndSlices() {{
  if (state.view !== "terrain") return;
  const s = curStrat();
  const grid = s.grids[state.layer];
  const ntr = s.grids.ntr;

  // 1. Main 2D Net-Zero Terrain + Hatched Inactive Mask
  const {{ ctx, w, h }} = setupCanvas($("cTerrain"));
  ctx.fillStyle = "#0F172A";
  ctx.fillRect(0, 0, w, h);
  const padL = 40, padB = 26, padT = 10, padR = 10;
  const gw = w - padL - padR, gh = h - padT - padB;
  const cw = gw / 27, ch = gh / 27;

  for (let r = 0; r < 27; r++) {{
    for (let c = 0; c < 27; c++) {{
      const x = padL + c * cw;
      const y = padT + (26 - r) * ch;
      if (ntr[r][c] < 15) {{
        ctx.fillStyle = "#1E293B";
        ctx.fillRect(x, y, cw + 0.5, ch + 0.5);
        ctx.strokeStyle = "#475569";
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(x, y + ch); ctx.lineTo(x + cw, y);
        ctx.stroke();
      }} else {{
        ctx.fillStyle = srToRGB(grid[r][c]);
        ctx.fillRect(x, y, cw + 0.5, ch + 0.5);
      }}
    }}
  }}

  // Net-zero contour lines (sign boundary)
  ctx.strokeStyle = "rgba(15, 23, 42, 0.72)";
  ctx.lineWidth = 1.2;
  for (let r = 0; r < 27; r++) {{
    for (let c = 0; c < 27; c++) {{
      if (ntr[r][c] < 15) continue;
      const v = grid[r][c];
      const x = padL + c * cw, y = padT + (26 - r) * ch;
      if (c < 26 && ntr[r][c+1] >= 15 && (v > 0) !== (grid[r][c+1] > 0)) {{
        ctx.beginPath(); ctx.moveTo(x + cw, y); ctx.lineTo(x + cw, y + ch); ctx.stroke();
      }}
      if (r < 26 && ntr[r+1][c] >= 15 && (v > 0) !== (grid[r+1][c] > 0)) {{
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cw, y); ctx.stroke();
      }}
    }}
  }}

  // Draw CVaR20 star & Peak triangle markers
  const drawMark = (ij, sym, col) => {{
    const cx = padL + (ij[1] + 0.5) * cw;
    const cy = padT + (26 - ij[0] + 0.5) * ch;
    ctx.fillStyle = col;
    ctx.strokeStyle = "#0B0F17";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 9px monospace";
    ctx.fillText(sym, cx + 7, cy + 3);
  }};
  drawMark(s.anchors.cvar20, "CVaR20", "#14B8A6");
  drawMark(s.anchors.peak, "Peak", "#F59E0B");

  // Active Crosshair
  const cx = padL + (state.j + 0.5) * cw;
  const cy = padT + (26 - state.i + 0.5) * ch;
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.moveTo(padL, cy); ctx.lineTo(w - padR, cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, h - padB); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#38BDF8";
  ctx.lineWidth = 2.2;
  ctx.strokeRect(padL + state.j * cw, padT + (26 - state.i) * ch, cw, ch);

  // Axis labels
  ctx.fillStyle = "#94A3B8";
  ctx.font = "10.5px monospace";
  ctx.textAlign = "center";
  ctx.fillText(`${{s.p1_name}} (${{s.p1_vals[0]}} → ${{s.p1_vals[26]}})`, padL + gw / 2, h - 7);
  ctx.save();
  ctx.translate(12, padT + gh / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(`${{s.p0_name}} (${{s.p0_vals[0]}} → ${{s.p0_vals[26]}})`, 0, 0);
  ctx.restore();

  // 2. Top 1D Cliff Slice (along P1 at fixed P0 = state.i)
  const sx = setupCanvas($("cSliceX"));
  const ctxX = sx.ctx;
  ctxX.fillStyle = "#111827"; ctxX.fillRect(0, 0, sx.w, sx.h);
  const rowVals = grid[state.i];
  const zeroY = sx.h * 0.52;
  ctxX.strokeStyle = "#334155"; ctxX.lineWidth = 1;
  ctxX.beginPath(); ctxX.moveTo(padL, zeroY); ctxX.lineTo(sx.w - padR, zeroY); ctxX.stroke();
  ctxX.strokeStyle = "#38BDF8"; ctxX.lineWidth = 2;
  ctxX.beginPath();
  for (let c = 0; c < 27; c++) {{
    const x = padL + (c + 0.5) * ((sx.w - padL - padR) / 27);
    const v = Math.max(-3, Math.min(3, rowVals[c]));
    const y = zeroY - (v / 3.2) * (sx.h * 0.42);
    if (c === 0) ctxX.moveTo(x, y); else ctxX.lineTo(x, y);
  }}
  ctxX.stroke();
  const selX = padL + (state.j + 0.5) * ((sx.w - padL - padR) / 27);
  ctxX.strokeStyle = "#F59E0B"; ctxX.lineWidth = 1.4;
  ctxX.beginPath(); ctxX.moveTo(selX, 6); ctxX.lineTo(selX, sx.h - 6); ctxX.stroke();
  ctxX.fillStyle = "#94A3B8"; ctxX.font = "10px monospace";
  ctxX.fillText(`1D Slice: ${{s.p1_name}} @ ${{s.p0_name}}=${{s.p0_vals[state.i]}}`, padL + 4, 14);

  // 3. Right 1D Cliff Slice (along P0 at fixed P1 = state.j)
  const sy = setupCanvas($("cSliceY"));
  const ctxY = sy.ctx;
  ctxY.fillStyle = "#111827"; ctxY.fillRect(0, 0, sy.w, sy.h);
  const zeroX = sy.w * 0.50;
  ctxY.strokeStyle = "#334155"; ctxY.lineWidth = 1;
  ctxY.beginPath(); ctxY.moveTo(zeroX, padT); ctxY.lineTo(zeroX, sy.h - padB); ctxY.stroke();
  ctxY.strokeStyle = "#14B8A6"; ctxY.lineWidth = 2;
  ctxY.beginPath();
  for (let r = 0; r < 27; r++) {{
    const y = padT + (26 - r + 0.5) * ((sy.h - padT - padB) / 27);
    const v = Math.max(-3, Math.min(3, grid[r][state.j]));
    const x = zeroX + (v / 3.2) * (sy.w * 0.40);
    if (r === 0) ctxY.moveTo(x, y); else ctxY.lineTo(x, y);
  }}
  ctxY.stroke();
  const selY = padT + (26 - state.i + 0.5) * ((sy.h - padT - padB) / 27);
  ctxY.strokeStyle = "#F59E0B"; ctxY.lineWidth = 1.4;
  ctxY.beginPath(); ctxY.moveTo(6, selY); ctxY.lineTo(sy.w - 6, selY); ctxY.stroke();
  ctxY.fillStyle = "#94A3B8"; ctxY.font = "9.5px monospace";
  ctxY.fillText(`Slice: ${{s.p0_name}}`, 8, sy.h - 8);
}}

function renderVeto() {{
  if (state.view !== "veto") return;
  const s = curStrat();
  const f = s.fragility;
  const physHard = [
    ["Hard Veto 1 · Execution", "Flip/0.30 + BootNeg/0.50 + Stress/0.50", f.P_exec, f.ER_axis === "Execution"],
    ["Hard Veto 2 · Regime", "BMI/0.60 + max(0, 0.15−RRS)/0.15", f.P_regime, f.ER_axis === "Regime"],
  ];
  const physDiag = [
    ["Diagnostic · Parameter", "Terrain roughness / 0.50 (non-veto)", f.P_param],
    ["Diagnostic · Code AST", "Dynamic SR + behavior sens (non-veto)", f.P_code],
  ];
  const mapPhys = v => Math.max(0, Math.min(100, (v / 2.0) * 100));
  const threshPct = mapPhys(1.0);
  let html = `<div style="display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid var(--border);padding-bottom:10px;">
    <div>
      <div style="font-size:15px;font-weight:700;">Physically-Anchored Single-Strategy Veto: max(Exec, Regime)</div>
      <div style="color:var(--muted);font-size:11.5px;">Zero cohort leakage · 1.00× budget triggers Hard Veto · Param &amp; Code act as non-vetoing diagnostic lenses</div>
    </div>
    <div style="font-family:var(--mono);font-size:16px;font-weight:700;color:${{f.Veto_ER >= 1.0 ? "#F87171" : f.Veto_ER >= 0.7 ? "#FCD34D" : "#5EEAD4"}}">${{f.Veto_ER.toFixed(2)}}×</div>
  </div>`;

  physHard.forEach(([title, sub, val, isDom]) => {{
    const w = Math.max(1.5, mapPhys(val));
    const col = val >= 1.0 ? "#EF4444" : val >= 0.7 ? "#F59E0B" : "#14B8A6";
    html += `<div class="axis-row">
      <div><div style="font-weight:600;color:${{isDom && val >= 0.7 ? "#FCA5A5" : "#E5EDF7"}}">${{title}}${{isDom ? " ★" : ""}}</div><div style="font-size:10.5px;color:var(--muted)">${{sub}}</div></div>
      <div class="axis-track"><div class="axis-zero" style="left:${{threshPct}}%;background:#F59E0B;"></div><div class="axis-fill" style="left:0%;width:${{w}}%;background:${{col}};"></div></div>
      <div style="font-family:var(--mono);font-weight:700;text-align:right;color:${{col}}">${{val.toFixed(2)}}×</div>
    </div>`;
  }});

  physDiag.forEach(([title, sub, val]) => {{
    const w = Math.max(1.5, mapPhys(val));
    html += `<div class="axis-row" style="opacity:0.86;">
      <div><div style="font-weight:500;color:#CBD5E1">${{title}}</div><div style="font-size:10.5px;color:var(--muted)">${{sub}}</div></div>
      <div class="axis-track"><div class="axis-zero" style="left:${{threshPct}}%;background:#475569;"></div><div class="axis-fill" style="left:0%;width:${{w}}%;background:#64748B;"></div></div>
      <div style="font-family:var(--mono);font-weight:600;text-align:right;color:#94A3B8">${{val.toFixed(2)}}×</div>
    </div>`;
  }});

  html += `<div style="border-top:1px solid var(--border);padding-top:8px;font-family:var(--mono);font-size:11px;color:var(--muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
    <span>Cohort Z-Ref (max⁺ = ${{f.S_Linf_rect.toFixed(2)}}σ · ${{f.Z_top_axis}}):</span>
    <span>Z_param=${{fmtSR(f.Z_param)}} · Z_code=${{fmtSR(f.Z_code)}} · Z_exec=${{fmtSR(f.Z_exec)}} · Z_regime=${{fmtSR(f.Z_regime)}} · Z_tail=${{fmtSR(f.Z_tail)}}</span>
  </div>`;

  html += `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:4px;font-family:var(--mono);font-size:11.5px;">
    <div class="p-ctrl"><span style="color:var(--muted);font-size:10px;">GROSS→NET FLIP</span><strong>${{f.flip_rate}}%</strong></div>
    <div class="p-ctrl"><span style="color:var(--muted);font-size:10px;">BETA MIRAGE (BMI)</span><strong>${{f.bmi.toFixed(2)}}</strong></div>
    <div class="p-ctrl"><span style="color:var(--muted);font-size:10px;">RAW / RESID / RRS</span><strong>${{f.area_raw}}% / ${{f.area_resid}}% / ${{f.area_rrs}}%</strong></div>
    <div class="p-ctrl"><span style="color:var(--muted);font-size:10px;">2025 OOS MED SR</span><strong class="${{f.oos_med_sr>=0?"pos":"neg"}}">${{fmtSR(f.oos_med_sr)}}</strong></div>
  </div>`;
  $("vetoBody").innerHTML = html;
}}

function renderLineage() {{
  if (state.view !== "lineage") return;
  const s = curStrat();
  const vers = s.lineage;
  const {{ ctx, w, h }} = setupCanvas($("cSpine"));
  ctx.fillStyle = "#0F172A"; ctx.fillRect(0, 0, w, h);

  let ymin = 1e9, ymax = -1e9;
  vers.forEach(v => v.eq.forEach(y => {{ if (y < ymin) ymin = y; if (y > ymax) ymax = y; }}));
  if (ymax - ymin < 1) {{ ymin -= 5; ymax += 5; }}
  const padL = 44, padR = 16, padT = 18, padB = 24;
  const pw = w - padL - padR, ph = h - padT - padB;
  const mapX = idx => padL + (idx / (vers[0].eq.length - 1)) * pw;
  const mapY = val => padT + ph - ((val - ymin) / (ymax - ymin)) * ph;

  // IS/OOS Split Line
  const splitX = mapX(DATA.is_split_eq_idx);
  ctx.strokeStyle = "rgba(167,139,250,0.45)";
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(splitX, padT); ctx.lineTo(splitX, h - padB); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#A78BFA"; ctx.font = "10px monospace";
  ctx.fillText("2025 OOS →", splitX + 5, padT + 11);

  const clusterColors = ["#38BDF8", "#14B8A6", "#F59E0B", "#EF4444"];
  vers.forEach((v, idx) => {{
    const isSel = idx === state.selectedVersion;
    const drawFull = state.spineMode === "spaghetti" || v.is_anchor || isSel;
    ctx.beginPath();
    v.eq.forEach((y, k) => {{
      const px = mapX(k), py = mapY(y);
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }});
    if (isSel) {{
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 2.6;
      ctx.globalAlpha = 1.0;
    }} else if (drawFull) {{
      ctx.strokeStyle = clusterColors[v.cluster % 4];
      ctx.lineWidth = state.spineMode === "spine" ? 2.0 : 1.3;
      ctx.globalAlpha = state.spineMode === "spine" ? 0.90 : 0.65;
    }} else {{
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 0.8;
      ctx.globalAlpha = 0.16;
    }}
    ctx.stroke();
  }});
  ctx.globalAlpha = 1.0;

  // Zero line
  if (ymin < 0 && ymax > 0) {{
    const zy = mapY(0);
    ctx.strokeStyle = "#334155"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, zy); ctx.lineTo(w - padR, zy); ctx.stroke();
  }}
  ctx.fillStyle = "#94A3B8"; ctx.font = "10px monospace";
  ctx.fillText(`${{ymax.toFixed(0)}}%`, 4, padT + 8);
  ctx.fillText(`${{ymin.toFixed(0)}}%`, 4, h - padB);

  const sv = vers[state.selectedVersion];
  $("cbdiReadout").textContent = `${{sv.label}} · d_text=${{sv.d_text.toFixed(2)}} vs d_beh=${{sv.d_beh.toFixed(2)}} · IS ${{fmtSR(sv.is_sr)}} / OOS ${{fmtSR(sv.oos_sr)}}`;

  const strip = $("versionStrip");
  strip.innerHTML = "";
  vers.forEach((v, idx) => {{
    const card = document.createElement("div");
    card.className = "v-card" + (v.is_anchor ? " anchor" : "") + (idx === state.selectedVersion ? " active" : "");
    card.innerHTML = `<div><strong>${{v.label}}</strong>${{v.is_anchor ? " ★" : ""}}</div><div style="color:var(--muted);font-size:10px;">d_beh=${{v.d_beh.toFixed(2)}} · OOS ${{fmtSR(v.oos_sr)}}</div>`;
    card.onclick = () => {{
      state.selectedVersion = idx;
      state.i = v.ij[0]; state.j = v.ij[1];
      renderAll();
    }};
    strip.appendChild(card);
  }});
}}

function renderTradeLedger() {{
  if (state.view !== "ledger") return;
  const s = curStrat();
  const det = s.anchor_details[state.activeAnchor];
  const tb = $("tradeTbody");
  tb.innerHTML = "";
  det.trades.forEach((tr, idx) => {{
    const row = document.createElement("tr");
    row.className = "trade-row" + (state.selectedTrade && state.selectedTrade.id === tr.id ? " selected" : "");
    row.innerHTML = `<td>#${{tr.id}}</td>
      <td>${{tr.split === "OOS" ? '<span class="tag-oos">2025 OOS</span>' : '2024 IS'}}</td>
      <td style="color:${{tr.side==='LONG'?'#38BDF8':'#F59E0B'}}">${{tr.side}}</td>
      <td>${{tr.entry_ts}}</td>
      <td>${{tr.exit_ts}}</td>
      <td class="${{tr.gross_pct>=0?'pos':'neg'}}">${{(tr.gross_pct>=0?'+':'')+tr.gross_pct.toFixed(2)}}%</td>
      <td class="${{tr.net_pct>=0?'pos':'neg'}}">${{(tr.net_pct>=0?'+':'')+tr.net_pct.toFixed(2)}}%</td>
      <td style="color:#F87171">${{tr.drag_pct.toFixed(2)}}%</td>
      <td>${{tr.fast_stop ? '<span class="tag-dt">Fast/DT Stop</span>' : 'Normal'}}</td>`;
    row.onclick = () => {{
      state.selectedTrade = tr;
      renderTradeLedger();
      renderCodeLens();
      renderEquity();
    }};
    tb.appendChild(row);
  }});
}}

function renderCodeLens() {{
  const s = curStrat();
  const p0Val = s.p0_is_int ? Math.round(s.p0_vals[state.i]) : s.p0_vals[state.i].toFixed(2);
  const p1Val = s.p1_is_int ? Math.round(s.p1_vals[state.j]) : s.p1_vals[state.j].toFixed(2);

  // Bidirectional Put(code, p) & Get(code) live inline-editable Pine v6 source
  const lines = s.pine_source.split("\\n");
  const rendered = lines.map((ln, idx) => {{
    const lineNo = idx + 1;
    let cls = "code-line";
    if (lineNo === s.p0_line || lineNo === s.p1_line) cls += " hl-param";
    if (state.selectedTrade && (s.entry_lines.includes(lineNo) || s.exit_lines.includes(lineNo))) {{
      cls += " hl-trade";
    }}
    const esc = str => str.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    let htmlLine = esc(ln);
    if (lineNo === s.p0_line) {{
      htmlLine = htmlLine.replace(/(input\\.(?:int|float)\\()([-0-9.]+)/, `$1<input class="inline-num" data-pidx="0" type="number" step="${{s.p0_is_int?1:0.1}}" value="${{p0Val}}" style="width:54px;background:#1E293B;color:#38BDF8;border:1px solid #38BDF8;border-radius:3px;padding:0 3px;font-family:inherit;font-size:11px;">`);
    }} else if (lineNo === s.p1_line) {{
      htmlLine = htmlLine.replace(/(input\\.(?:int|float)\\()([-0-9.]+)/, `$1<input class="inline-num" data-pidx="1" type="number" step="${{s.p1_is_int?1:0.1}}" value="${{p1Val}}" style="width:54px;background:#1E293B;color:#14B8A6;border:1px solid #14B8A6;border-radius:3px;padding:0 3px;font-family:inherit;font-size:11px;">`);
    }}
    return `<div class="${{cls}}"><span class="ln">${{lineNo}}</span><span>${{htmlLine}}</span></div>`;
  }});
  $("codeBox").innerHTML = rendered.join("");
  $("codeBox").querySelectorAll(".inline-num").forEach(inp => {{
    inp.addEventListener("change", e => {{
      const pidx = parseInt(e.target.dataset.pidx, 10);
      const val = parseFloat(e.target.value);
      if (isNaN(val)) return;
      const arr = pidx === 0 ? s.p0_vals : s.p1_vals;
      let best = 0, bd = 1e9;
      arr.forEach((v, k) => {{ const d = Math.abs(v - val); if (d < bd) {{ bd = d; best = k; }} }});
      if (pidx === 0) state.i = best; else state.j = best;
      state.activeAnchor = nearestAnchorKey(s, state.i, state.j);
      state.selectedTrade = null;
      renderAll();
    }});
  }});

  // Show LOGO + Exact 2^4 Shapley guard toggles when trap_overfit_multifilter is selected
  const gBox = $("guardsBox");
  if (s.coalitions && s.logo_rows) {{
    gBox.classList.add("visible");
    const c = s.coalitions[String(state.guardMask)];
    $("coalitionKPI").textContent = `IS ${{fmtSR(c.is_sr)}} · OOS ${{fmtSR(c.oos_sr)}} · n=${{c.n_trades}}`;
    const gList = $("guardList");
    gList.innerHTML = "";
    const guardNames = ["g1_rsi_band", "g2_vol_band", "g3_hour_window", "g4_bar_ratio"];
    s.logo_rows.forEach((gr, b) => {{
      const on = (state.guardMask & (1 << b)) !== 0;
      const div = document.createElement("div");
      div.className = "guard-row";
      div.innerHTML = `<label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
        <input type="checkbox" ${{on ? "checked" : ""}} data-bit="${{b}}">
        <span>${{gr.guard}}</span>
      </label>
      <span style="color:var(--muted);">LOGO ${{fmtSR(gr.logo_is_sr)}} · Shapley ${{fmtSR(gr.shapley_is_sr)}}</span>`;
      div.querySelector("input").addEventListener("change", e => {{
        if (e.target.checked) state.guardMask |= (1 << b);
        else state.guardMask &= ~(1 << b);
        renderCodeLens();
        renderEquity();
      }});
      gList.appendChild(div);
    }});
  }} else {{
    gBox.classList.remove("visible");
  }}
}}

function renderEquity() {{
  const s = curStrat();
  let eq, title, stats;
  if (s.coalitions && state.guardMask !== 15) {{
    const c = s.coalitions[String(state.guardMask)];
    eq = c.eq;
    title = `Guard Coalition (mask=${{state.guardMask.toString(2).padStart(4,"0")}})`;
    stats = `IS ${{fmtSR(c.is_sr)}} | OOS ${{fmtSR(c.oos_sr)}} | n=${{c.n_trades}}`;
  }} else {{
    const det = s.anchor_details[state.activeAnchor];
    eq = det.eq;
    title = `Anchor [${{state.activeAnchor}}] Net Equity`;
    stats = `DT=${{det.n_dt}} · Cost=${{det.tot_cost_pct}}% · Fund=${{det.tot_fund_pct}}%`;
  }}
  $("eqTitle").textContent = title;
  $("eqStats").textContent = stats;

  const {{ ctx, w, h }} = setupCanvas($("cEquity"));
  ctx.fillStyle = "#111827"; ctx.fillRect(0, 0, w, h);
  let ymin = Math.min(0, ...eq), ymax = Math.max(0, ...eq);
  if (ymax - ymin < 1) {{ ymin -= 2; ymax += 2; }}
  const padL = 36, padR = 8, padT = 8, padB = 16;
  const pw = w - padL - padR, ph = h - padT - padB;
  const mapX = idx => padL + (idx / (eq.length - 1)) * pw;
  const mapY = val => padT + ph - ((val - ymin) / (ymax - ymin)) * ph;

  // IS/OOS Split
  const sx = mapX(DATA.is_split_eq_idx);
  ctx.fillStyle = "rgba(167,139,250,0.08)";
  ctx.fillRect(sx, padT, w - padR - sx, ph);
  ctx.strokeStyle = "rgba(167,139,250,0.5)";
  ctx.beginPath(); ctx.moveTo(sx, padT); ctx.lineTo(sx, h - padB); ctx.stroke();

  // Zero line
  const zy = mapY(0);
  ctx.strokeStyle = "#334155"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, zy); ctx.lineTo(w - padR, zy); ctx.stroke();

  // Equity curve
  ctx.strokeStyle = eq[eq.length - 1] >= 0 ? "#38BDF8" : "#F87171";
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  eq.forEach((v, k) => {{
    const x = mapX(k), y = mapY(v);
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }});
  ctx.stroke();

  // Selected Trade Marker (Trade -> Equity & Code round-trip!)
  if (state.selectedTrade) {{
    const tx = mapX(Math.min(eq.length - 1, state.selectedTrade.eq_idx));
    const ty = mapY(eq[Math.min(eq.length - 1, state.selectedTrade.eq_idx)]);
    ctx.fillStyle = "#F59E0B";
    ctx.beginPath(); ctx.arc(tx, ty, 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 1.2; ctx.stroke();
  }}

  ctx.fillStyle = "#94A3B8"; ctx.font = "9.5px monospace";
  ctx.fillText(`${{ymax.toFixed(0)}}%`, 2, padT + 8);
  ctx.fillText(`${{ymin.toFixed(0)}}%`, 2, h - padB);
  ctx.fillText("2024 IS", padL + 4, h - 3);
  ctx.fillText("2025 OOS", sx + 4, h - 3);
}}

function renderAll() {{
  renderHeaderAndKPIs();
  renderTerrainAndSlices();
  renderVeto();
  renderLineage();
  renderTradeLedger();
  renderCodeLens();
  renderEquity();
}}

initUI();
</script>
</body>
</html>
"""
    args.out_html.parent.mkdir(parents=True, exist_ok=True)
    args.out_html.write_text(html, encoding="utf-8")
    print(f"Wrote standalone offline prototype: {args.out_html} ({args.out_html.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
