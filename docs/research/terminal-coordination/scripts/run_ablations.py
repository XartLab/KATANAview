#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""
Monte Carlo stochastic fault-injection ablation study over the decoupled
terminal coordination state machine (`model_checker.py`).

Primary preregistered protocol (locked in `preregistration.md`):
  N = 10,000 traces/config, L = 40 steps, base_seed = 20270102 (config seed = base_seed + cfg_idx),
  p_reorder = 0.20 (FIFO head idx=0 vs random idx>0),
  p_dup = 0.20 (uniform network duplication keep_dup=True across ALL configs),
  p_delay = 0.20 (defer packet delivery when non-delivery actions exist),
  p_disconnect = 0.15 (elevated disconnect trigger when connected).

Exploratory sensitivity protocol (explicitly labeled non-preregistered):
  N = 10,000 traces/config, L = 10 steps, p_reorder = 0.10, p_dup = 0.10,
  p_delay = 0.10, p_disconnect = 0.05 — resolves relative violation rates without
  long-horizon saturation.
"""
from __future__ import annotations

import json
import math
import pathlib
import random
import time
from typing import Dict, FrozenSet, List, Tuple

from scipy.stats import fisher_exact

import model_checker as mc


def wilson_ci(k: int, n: int, z: float = 1.959963984540054) -> Tuple[float, float]:
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2.0 * n)) / denom
    half = (z / denom) * math.sqrt((p * (1.0 - p) + z * z / (4.0 * n)) / n)
    return (max(0.0, center - half), min(1.0, center + half))


def newcombe_diff_ci(k1: int, n1: int, k2: int, n2: int) -> Tuple[float, float]:
    """Newcombe-Wilson 95% CI for p1 - p2 (two independent binomial proportions)."""
    l1, u1 = wilson_ci(k1, n1)
    l2, u2 = wilson_ci(k2, n2)
    p1 = k1 / n1
    p2 = k2 / n2
    diff = p1 - p2
    lo = diff - math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2)
    hi = diff + math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2)
    return (max(-1.0, lo), min(1.0, hi))


def simulate_trace(
    rules: FrozenSet[str],
    rng: random.Random,
    steps: int,
    p_reorder: float,
    p_dup: float,
    p_delay: float,
    p_disconnect: float,
) -> Dict[str, bool]:
    s = mc.init_state()
    violated = {f"I{i}": False for i in range(1, 8)}

    def record_invs(st: mc.State) -> None:
        invs = mc.check_invariants(st)
        for k, ok in invs.items():
            if not ok:
                violated[k] = True

    record_invs(s)

    for _ in range(steps):
        # Obtain non-delivery transitions from the exact decoupled transition generator
        all_non_del = [
            (act, ns)
            for act, ns in mc.next_transitions(s, rules, include_dup=False)
            if not act.startswith("Deliver_") and not act.startswith("DupDeliver_")
        ]
        q_len = len(s.net_queue)
        if q_len == 0 and not all_non_del:
            break

        # Separate disconnect action if enabled
        dc_acts = [t for t in all_non_del if t[0].startswith("EnvDisconnect_")]
        other_acts = [t for t in all_non_del if not t[0].startswith("EnvDisconnect_")]

        # 1. Fault-injection disconnect trigger
        if dc_acts and rng.random() < p_disconnect:
            _, s = dc_acts[0]
            record_invs(s)
            continue

        # 2. Decide between network packet delivery vs user/env action
        #    When packets are queued and non-delivery actions exist:
        #    - with prob p_delay, delay network delivery and execute an env/user action
        #    - otherwise deliver vs env/user with balanced probability (0.50)
        can_deliver = q_len > 0
        can_act = len(other_acts) > 0

        do_deliver = False
        if can_deliver and not can_act:
            do_deliver = True
        elif can_deliver and can_act:
            if rng.random() < p_delay:
                do_deliver = False
            else:
                do_deliver = rng.random() < 0.50

        if do_deliver:
            # True FIFO head vs out-of-order selection governed strictly by p_reorder
            if q_len > 1 and rng.random() < p_reorder:
                idx = rng.randrange(1, q_len)
            else:
                idx = 0
            # True uniform network duplication across ALL configs governed strictly by p_dup
            keep_dup = rng.random() < p_dup
            _, s = mc.deliver_packet(s, idx, rules, keep_dup=keep_dup)
        else:
            _, s = rng.choice(other_acts if other_acts else all_non_del)

        record_invs(s)

    return violated


def run_suite(
    suite_name: str,
    n_traces: int,
    steps: int,
    base_seed: int,
    p_reorder: float,
    p_dup: float,
    p_delay: float,
    p_disconnect: float,
) -> Dict[str, object]:
    t0 = time.perf_counter()
    raw_counts: Dict[str, Dict[str, int]] = {}
    config_seeds: Dict[str, int] = {}

    for cfg_idx, (name, rules) in enumerate(mc.CONFIGS):
        seed = base_seed + cfg_idx
        config_seeds[name] = seed
        rng = random.Random(seed)
        inv_hits = {f"I{i}": 0 for i in range(1, 8)}
        any_hits = 0
        for _ in range(n_traces):
            v = simulate_trace(
                rules=rules,
                rng=rng,
                steps=steps,
                p_reorder=p_reorder,
                p_dup=p_dup,
                p_delay=p_delay,
                p_disconnect=p_disconnect,
            )
            if any(v.values()):
                any_hits += 1
            for k, hit in v.items():
                if hit:
                    inv_hits[k] += 1
        raw_counts[name] = {"any": any_hits, **inv_hits}

    b2_any = raw_counts["B2_MUCK_Full"]["any"]
    configs_out: Dict[str, object] = {}

    for name, _ in mc.CONFIGS:
        cnts = raw_counts[name]
        any_k = cnts["any"]
        any_rate = any_k / n_traces
        any_lo, any_hi = wilson_ci(any_k, n_traces)
        delta = (any_k - b2_any) / n_traces
        d_lo, d_hi = newcombe_diff_ci(any_k, n_traces, b2_any, n_traces)
        _, p_val = fisher_exact([[any_k, n_traces - any_k], [b2_any, n_traces - b2_any]])

        per_inv = {}
        for i in range(1, 8):
            ik = f"I{i}"
            k_i = cnts[ik]
            b2_i = raw_counts["B2_MUCK_Full"][ik]
            r_i = k_i / n_traces
            lo_i, hi_i = wilson_ci(k_i, n_traces)
            di = (k_i - b2_i) / n_traces
            dlo_i, dhi_i = newcombe_diff_ci(k_i, n_traces, b2_i, n_traces)
            _, pv_i = fisher_exact([[k_i, n_traces - k_i], [b2_i, n_traces - b2_i]])
            per_inv[ik] = {
                "violations": k_i,
                "rate_pct": round(r_i * 100.0, 2),
                "ci95_low_pct": round(lo_i * 100.0, 2),
                "ci95_high_pct": round(hi_i * 100.0, 2),
                "delta_vs_muck_pp": round(di * 100.0, 2),
                "delta_ci95_low_pp": round(dlo_i * 100.0, 2),
                "delta_ci95_high_pp": round(dhi_i * 100.0, 2),
                "fisher_p_vs_muck": float(pv_i),
            }

        configs_out[name] = {
            "seed": config_seeds[name],
            "any_violations": any_k,
            "any_rate_pct": round(any_rate * 100.0, 2),
            "any_ci95_low_pct": round(any_lo * 100.0, 2),
            "any_ci95_high_pct": round(any_hi * 100.0, 2),
            "delta_vs_muck_pp": round(delta * 100.0, 2),
            "delta_ci95_low_pp": round(d_lo * 100.0, 2),
            "delta_ci95_high_pp": round(d_hi * 100.0, 2),
            "fisher_p_vs_muck": float(p_val),
            "per_invariant": per_inv,
        }

    elapsed = round(time.perf_counter() - t0, 2)
    print(f"\n=== Suite: {suite_name} (N={n_traces}, L={steps}, elapsed={elapsed}s) ===")
    for name, cfg in configs_out.items():
        inv_str = ", ".join(
            f"{ik}:{cfg['per_invariant'][ik]['rate_pct']:.2f}%"
            for ik in [f"I{j}" for j in range(1, 8)]
            if cfg["per_invariant"][ik]["violations"] > 0
        )
        print(
            f"  {name:16s} | any={cfg['any_rate_pct']:6.2f}% [{cfg['any_ci95_low_pct']:5.2f}, {cfg['any_ci95_high_pct']:5.2f}] "
            f"| p={cfg['fisher_p_vs_muck']:.2e} | {inv_str or 'none'}"
        )

    return {
        "suite_name": suite_name,
        "parameters": {
            "n_traces_per_config": n_traces,
            "steps_per_trace": steps,
            "base_seed": base_seed,
            "seed_rule": "seed = base_seed + config_index (0..7)",
            "p_reorder": p_reorder,
            "p_dup": p_dup,
            "p_delay": p_delay,
            "p_disconnect": p_disconnect,
        },
        "elapsed_seconds": elapsed,
        "configs": configs_out,
    }


def main() -> None:
    primary = run_suite(
        suite_name="preregistered_primary_L40",
        n_traces=10000,
        steps=40,
        base_seed=20270102,
        p_reorder=0.20,
        p_dup=0.20,
        p_delay=0.20,
        p_disconnect=0.15,
    )
    exploratory = run_suite(
        suite_name="exploratory_non_saturated_L10",
        n_traces=10000,
        steps=10,
        base_seed=20270202,
        p_reorder=0.10,
        p_dup=0.10,
        p_delay=0.10,
        p_disconnect=0.05,
    )

    out_path = pathlib.Path(__file__).resolve().parent.parent / "data" / "ablation-results.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "evidence_tag": "[随机故障注入模拟]",
        "note": (
            "Stochastic Monte Carlo fault-injection ablation over the decoupled state machine "
            "in scripts/model_checker.py. Uses true FIFO head/reordered packet delivery (p_reorder) "
            "and uniform network duplication (p_dup) across all 8 configurations."
        ),
        "preregistered_primary": primary,
        "exploratory_non_saturated_sensitivity": exploratory,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nSaved {out_path}")


if __name__ == "__main__":
    main()
