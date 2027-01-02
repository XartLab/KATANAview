#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Static census of cross-panel coordination mechanisms and glue LOC in KATANAview.

Reads the repository source tree (read-only) and produces
`docs/research/terminal-coordination/data/census-results.json`.
Evidence tags:
  - [真实源码静态测量] for file counts, channel inventories, hook/listener counts, and SLOC.
  - [架构预测模型] for modeled post-MUCK consolidation glue SLOC reduction estimates
    and joint sensitivity analysis.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]
OUT_PATH = Path(__file__).resolve().parents[1] / "data" / "census-results.json"

# Explicit catalog of 30 cross-panel coordination files audited across L1-L5,
# each assigned to exactly ONE roadmap phase (P0-P5) to guarantee non-overlapping
# phase SLOC accounting.
COORDINATION_CATALOG: list[dict] = [
    # --- Mechanism M1: In-window Link Bus & Cross-window BroadcastChannel ---
    {
        "path": "src/panels/kit/link-bus.ts",
        "mechanism": "M1_link_bus_broadcast",
        "lines_covered": ["L1", "L2", "L4"],
        "roadmap_phase": "P1",
        "role": "In-window pub/sub bus (Map<widgetId, Set>) without epochs or acks",
        "glue_fraction_modeled": 0.85,
        "muck_action": "replace_with_kernel_context_bus",
    },
    {
        "path": "src/panels/kit/link-bridge.ts",
        "mechanism": "M1_link_bus_broadcast",
        "lines_covered": ["L1", "L4"],
        "roadmap_phase": "P1",
        "role": "Cross-window BroadcastChannel bridge; drops orderDraft/orderEdit/reportTime",
        "glue_fraction_modeled": 0.80,
        "muck_action": "replace_with_epoch_versioned_channel_bridge",
    },
    {
        "path": "src/panels/kit/link-main.ts",
        "mechanism": "M1_link_bus_broadcast",
        "lines_covered": ["L1", "L2", "L4"],
        "roadmap_phase": "P1",
        "role": "Main-window bus/bridge lifecycle wiring",
        "glue_fraction_modeled": 0.80,
        "muck_action": "replace_with_kernel_bootstrap",
    },
    {
        "path": "src/panels/chart/use-group-sync.ts",
        "mechanism": "M1_link_bus_broadcast",
        "lines_covered": ["L1", "L4"],
        "roadmap_phase": "P1",
        "role": "Chart-specific group symbol/time/crosshair/range sync adapter",
        "glue_fraction_modeled": 0.65,
        "muck_action": "consolidate_into_kernel_group_hook",
    },
    {
        "path": "src/panels/order-ticket/use-chart-draft.ts",
        "mechanism": "M1_link_bus_broadcast",
        "lines_covered": ["L2"],
        "roadmap_phase": "P2",
        "role": "Bidirectional orderDraft/orderEdit link-bus glue between OrderTicket and Chart",
        "glue_fraction_modeled": 0.75,
        "muck_action": "replace_with_single_authority_order_projection",
    },
    # --- Mechanism M2: Workspace Store + localStorage Cross-Tab Archive ---
    {
        "path": "src/workspace/model.ts",
        "mechanism": "M2_workspace_store_storage",
        "lines_covered": ["L1", "L5"],
        "roadmap_phase": "P1",
        "role": "Workspace group peer lookup & symbol dispatch mutations",
        "glue_fraction_modeled": 0.10,
        "muck_action": "extract_group_context_epoch_only",
    },
    {
        "path": "src/workspace/store.ts",
        "mechanism": "M2_workspace_store_storage",
        "lines_covered": ["L1", "L2", "L4", "L5"],
        "roadmap_phase": "P0",
        "role": "Split tradeAccount/viewAccount prefs, showRange dispatch, sendTicketPrice, storage sync",
        "glue_fraction_modeled": 0.12,
        "muck_action": "unify_account_and_context_slice_only",
    },
    {
        "path": "src/workspace/account-pane.ts",
        "mechanism": "M2_workspace_store_storage",
        "lines_covered": ["L5"],
        "roadmap_phase": "P0",
        "role": "Account pane selection & viewAccount sync helper",
        "glue_fraction_modeled": 0.70,
        "muck_action": "replace_with_unified_active_account",
    },
    # --- Mechanism M3: Ad-Hoc Module-Global / WeakMap Focus Channels ---
    {
        "path": "src/panels/kit/order/trade-focus.ts",
        "mechanism": "M3_module_global_focus",
        "lines_covered": ["L3", "L4"],
        "roadmap_phase": "P5",
        "role": "Module-global Map/Set channel for backtest trade focus on chart",
        "glue_fraction_modeled": 0.85,
        "muck_action": "replace_with_kernel_replay_context",
    },
    {
        "path": "src/panels/kit/order/instance-focus.ts",
        "mechanism": "M3_module_global_focus",
        "lines_covered": ["L3", "L4"],
        "roadmap_phase": "P4",
        "role": "WeakMap<PanelHost, Map> channel for strategy RunCenter -> Chart overlay sync",
        "glue_fraction_modeled": 0.85,
        "muck_action": "replace_with_kernel_causal_context",
    },
    {
        "path": "src/panels/chart/timeframe/look-request.ts",
        "mechanism": "M3_module_global_focus",
        "lines_covered": ["L4"],
        "roadmap_phase": "P5",
        "role": "Module-global one-shot Map<chartId, Look> for alert-to-chart time navigation",
        "glue_fraction_modeled": 0.80,
        "muck_action": "replace_with_kernel_time_cursor_intent",
    },
    {
        "path": "src/panels/chart/trade/focused-trip.ts",
        "mechanism": "M3_module_global_focus",
        "lines_covered": ["L4"],
        "roadmap_phase": "P5",
        "role": "Dedicated chart focused-trip state separate from link-bus and journal",
        "glue_fraction_modeled": 0.80,
        "muck_action": "replace_with_kernel_replay_cursor",
    },
    {
        "path": "src/panels/journal/trip-focus.ts",
        "mechanism": "M3_module_global_focus",
        "lines_covered": ["L4"],
        "roadmap_phase": "P5",
        "role": "Two-step non-atomic symbol + showRange dispatch for journal trip-to-chart jump",
        "glue_fraction_modeled": 0.85,
        "muck_action": "replace_with_atomic_replay_intent",
    },
    # --- Mechanism M4: Per-Panel Account Resolution & Trading Scope Adapters ---
    {
        "path": "src/panels/kit/order/trade-accounts.ts",
        "mechanism": "M4_per_panel_account_adapter",
        "lines_covered": ["L5"],
        "roadmap_phase": "P0",
        "role": "Divergent pickTradeAccount (silent fallback) vs pickClickAccount (clickHold)",
        "glue_fraction_modeled": 0.65,
        "muck_action": "unify_fail_closed_account_resolver",
    },
    {
        "path": "src/panels/kit/order/use-trading.ts",
        "mechanism": "M4_per_panel_account_adapter",
        "lines_covered": ["L1", "L2", "L5"],
        "roadmap_phase": "P0",
        "role": "Execution store selector wrapper for order ticket & chart",
        "glue_fraction_modeled": 0.50,
        "muck_action": "merge_into_kernel_account_selector",
    },
    {
        "path": "src/panels/chart/trade/use-trade-scope.ts",
        "mechanism": "M4_per_panel_account_adapter",
        "lines_covered": ["L1", "L2", "L5"],
        "roadmap_phase": "P0",
        "role": "Chart-specific account/replay/venue scope resolution",
        "glue_fraction_modeled": 0.60,
        "muck_action": "consume_kernel_scoped_account",
    },
    {
        "path": "src/panels/ledger-tables/use-panel-trading.ts",
        "mechanism": "M4_per_panel_account_adapter",
        "lines_covered": ["L2", "L5"],
        "roadmap_phase": "P2",
        "role": "DOM-specific account pick, order marks projection, amend/replace fallback",
        "glue_fraction_modeled": 0.55,
        "muck_action": "consume_kernel_order_authority_and_lease",
    },
    {
        "path": "src/panels/accounts/use-account-data.ts",
        "mechanism": "M4_per_panel_account_adapter",
        "lines_covered": ["L5"],
        "roadmap_phase": "P0",
        "role": "Accounts panel own pickTradeAccount + ledger read wrapper",
        "glue_fraction_modeled": 0.65,
        "muck_action": "consume_kernel_account_view",
    },
    {
        "path": "src/panels/ledger-tables/AccountStrip.tsx",
        "mechanism": "M4_per_panel_account_adapter",
        "lines_covered": ["L5"],
        "roadmap_phase": "P0",
        "role": "Header account strip scoped to tradeAccount over unfiltered multi-account tables",
        "glue_fraction_modeled": 0.30,
        "muck_action": "bind_table_and_strip_to_same_account_barrier",
    },
    # --- Mechanism M5: Split Order Drag / Overlay Projection Adapters ---
    {
        "path": "src/panels/chart/trade/order-layer/pill-state.ts",
        "mechanism": "M5_split_order_projection",
        "lines_covered": ["L2"],
        "roadmap_phase": "P2",
        "role": "Chart order drag local state machine lacking server-confirmed modify lease",
        "glue_fraction_modeled": 0.55,
        "muck_action": "drive_from_kernel_modify_lease",
    },
    {
        "path": "src/panels/chart/trade/order-layer/use-order-drag.ts",
        "mechanism": "M5_split_order_projection",
        "lines_covered": ["L2"],
        "roadmap_phase": "P2",
        "role": "Drag-to-modify gesture controller that glides back on pending RPC ack",
        "glue_fraction_modeled": 0.25,
        "muck_action": "bind_glide_to_lease_watermark",
    },
    {
        "path": "src/panels/chart/trade/TradeOverlay.tsx",
        "mechanism": "M5_split_order_projection",
        "lines_covered": ["L2", "L3", "L5"],
        "roadmap_phase": "P2",
        "role": "Chart trade overlay combining live ledger, replay scope, and InstanceFocus",
        "glue_fraction_modeled": 0.30,
        "muck_action": "project_from_unified_order_and_causal_store",
    },
    {
        "path": "src/panels/chart/trade/instance-trades.ts",
        "mechanism": "M5_split_order_projection",
        "lines_covered": ["L3"],
        "roadmap_phase": "P4",
        "role": "Parallel conversion of EngineSnapshot orders/fills into chart lines separate from ledger",
        "glue_fraction_modeled": 0.70,
        "muck_action": "eliminate_dual_source_via_causal_ledger_projection",
    },
    # --- Mechanism M6: Dual-Source WS/RPC Execution, Engine Bridge & Venue Reconciliation ---
    {
        "path": "src/execution/client.ts",
        "mechanism": "M6_ws_rpc_ledger_reconcile",
        "lines_covered": ["L2", "L3", "L5"],
        "roadmap_phase": "P2",
        "role": "Frontend execution RPC client, ledger WS sync, client-side non-atomic replace()",
        "glue_fraction_modeled": 0.18,
        "muck_action": "add_epoch_guard_and_atomic_replace_lease",
    },
    {
        "path": "packages/service/src/engines/engine-ledger.ts",
        "mechanism": "M6_ws_rpc_ledger_reconcile",
        "lines_covered": ["L3", "L4"],
        "roadmap_phase": "P4",
        "role": "Translates Nautilus EngineSnapshot to VenueSnapshot; omits Intent/rationale",
        "glue_fraction_modeled": 0.20,
        "muck_action": "emit_causal_correlation_ids_and_monotonic_seq",
    },
    {
        "path": "src/panels/run-center/strategy/use-instance-view.ts",
        "mechanism": "M6_ws_rpc_ledger_reconcile",
        "lines_covered": ["L3", "L4"],
        "roadmap_phase": "P4",
        "role": "Merges sharedEngine live frames with host.ledger and dispatches chart jumps",
        "glue_fraction_modeled": 0.45,
        "muck_action": "read_unified_causal_stream_and_replay_intent",
    },
    {
        "path": "packages/execution/src/venue-reports.ts",
        "mechanism": "M6_ws_rpc_ledger_reconcile",
        "lines_covered": ["L3", "L5"],
        "roadmap_phase": "P3",
        "role": "Authoritative venue report writer; engine-scoped synthetic reconcile:<at> fill collision risk",
        "glue_fraction_modeled": 0.05,
        "muck_action": "retain_core_add_watermark_barrier_on_realign",
    },
    {
        "path": "packages/ledger/src/actions/orders.ts",
        "mechanism": "M6_ws_rpc_ledger_reconcile",
        "lines_covered": ["L2", "L3"],
        "roadmap_phase": "P3",
        "role": "Ledger order reducer; missing non-terminal filledQty monotonicity check",
        "glue_fraction_modeled": 0.0,
        "muck_action": "retain_core_harden_monotonic_guard",
    },
    {
        "path": "packages/ledger/src/actions/trades.ts",
        "mechanism": "M6_ws_rpc_ledger_reconcile",
        "lines_covered": ["L3", "L4"],
        "roadmap_phase": "P3",
        "role": "Ledger trade reducer; batch-relative ordinal fallback dedupe key when execId null",
        "glue_fraction_modeled": 0.0,
        "muck_action": "retain_core_require_idempotent_key",
    },
    {
        "path": "packages/ledger/src/order-trace.ts",
        "mechanism": "M6_ws_rpc_ledger_reconcile",
        "lines_covered": ["L3", "L4"],
        "roadmap_phase": "P4",
        "role": "Six-stage causal trace assembler lacking signalId/rationale linkage for engine fills",
        "glue_fraction_modeled": 0.0,
        "muck_action": "retain_core_extend_with_causal_rationale",
    },
]

# Focused subset of 20 frontend coordination glue files (excluding core ledger/gateway/workspace engines)
FRONTEND_GLUE_MECHANISMS = {
    "M1_link_bus_broadcast",
    "M3_module_global_focus",
    "M4_per_panel_account_adapter",
    "M5_split_order_projection",
}

BLOCK_COMMENT_RE = re.compile(r"/\*[\s\S]*?\*/")


def count_code_lines_unified(text: str) -> dict[str, int]:
    """Unified SLOC counter stripping /* ... */ block comments and // line comments."""
    raw_lines = text.splitlines()
    total = len(raw_lines)
    blank = sum(1 for ln in raw_lines if not ln.strip())

    # Replace block comments while preserving line count
    no_block = BLOCK_COMMENT_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)
    sloc = 0
    for ln in no_block.splitlines():
        s = ln.strip()
        if not s or s.startswith("//"):
            continue
        sloc += 1
    comment = max(0, total - blank - sloc)
    return {"total_lines": total, "sloc": sloc, "blank": blank, "comment": comment}


def git_rev_or_fallback(ref: str, root: Path) -> str:
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "--short=9", ref],
            cwd=root,
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
    except Exception:
        return "unavailable"


def scan_repo_wide_patterns(root: Path) -> dict:
    """Scan all non-test TS/TSX files in src/ and packages/*/src for coordination primitives."""
    patterns = {
        "host_link_calls": re.compile(r"\b(?:host\.link|linkBus)\.(?:publish|subscribe)\b"),
        "broadcast_channel": re.compile(r"\bnew\s+BroadcastChannel\b"),
        "storage_event_listener": re.compile(r"addEventListener\(\s*['\"]storage['\"]"),
        "ctx_dispatch_symbol": re.compile(r"dispatch\(\s*\{\s*type:\s*['\"]symbol['\"]"),
        "ctx_dispatch_showRange": re.compile(r"dispatch\(\s*\{\s*type:\s*['\"]showRange['\"]"),
        "prefs_tradeAccount": re.compile(r"\bprefs\.tradeAccount\b"),
        "prefs_viewAccount": re.compile(r"\bprefs\.viewAccount\b"),
        "pickTradeAccount_call": re.compile(r"\bpickTradeAccount\("),
        "pickClickAccount_call": re.compile(r"\bpickClickAccount\("),
        "useInstanceFocus_or_publish": re.compile(r"\b(?:useInstanceFocus|usePublishInstanceFocus)\b"),
        "useTradeFocus_or_publish": re.compile(r"\b(?:useTradeFocus|usePublishTradeFocus)\b"),
        "execution_place_amend_replace": re.compile(r"\bexecution\.(?:place|amend|replace|cancel|close)\("),
        "useLedgerRead_calls": re.compile(r"\buseLedgerRead\("),
        "useSelector_calls": re.compile(r"\buseSelector\("),
    }
    counts = {k: 0 for k in patterns}
    file_sets = {k: set() for k in patterns}
    total_ts_files = 0
    total_sloc = 0

    scan_dirs = [root / "src"] + [
        root / "packages" / p / "src"
        for p in ("execution", "ledger", "service", "replay-engine", "chart", "market")
        if (root / "packages" / p / "src").exists()
    ]

    for base_dir in scan_dirs:
        for dirpath, _, filenames in os.walk(base_dir):
            for fn in filenames:
                if not fn.endswith((".ts", ".tsx")):
                    continue
                if ".test." in fn or ".spec." in fn or fn.endswith(".d.ts"):
                    continue
                fpath = Path(dirpath) / fn
                rel = str(fpath.relative_to(root))
                total_ts_files += 1
                text = fpath.read_text(encoding="utf-8", errors="replace")
                total_sloc += count_code_lines_unified(text)["sloc"]
                for name, rx in patterns.items():
                    hits = rx.findall(text)
                    if hits:
                        counts[name] += len(hits)
                        file_sets[name].add(rel)

    return {
        "scanned_non_test_ts_files": total_ts_files,
        "scanned_non_test_sloc": total_sloc,
        "sloc_method": "unified_strip_block_and_line_comments",
        "pattern_hit_counts": counts,
        "pattern_file_counts": {k: len(v) for k, v in file_sets.items()},
        "pattern_files_sample": {k: sorted(v)[:12] for k, v in file_sets.items()},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Static coordination census for KATANAview.")
    parser.add_argument("--commit", default=None, help="Optional override snapshot commit hash.")
    args = parser.parse_args()

    commit = args.commit or git_rev_or_fallback("HEAD", REPO_ROOT)
    parent_main = git_rev_or_fallback("origin/main", REPO_ROOT)
    if parent_main == "unavailable":
        parent_main = commit

    entries = []
    missing = []
    by_mech: dict[str, dict] = {}
    by_line: dict[str, dict] = {f"L{i}": {"files": 0, "sloc": 0} for i in range(1, 6)}
    by_phase: dict[str, dict] = {
        f"P{i}": {"files": [], "file_count": 0, "sloc": 0, "modeled_removable_sloc": 0.0, "frontend_glue_removable_sloc": 0.0}
        for i in range(6)
    }

    total_catalog_sloc = 0
    total_catalog_lines = 0
    glue_subset_files = 0
    glue_subset_sloc = 0
    modeled_removable_glue_sloc = 0.0
    modeled_removable_all_sloc = 0.0
    modeled_new_muck_sloc = 420

    for item in COORDINATION_CATALOG:
        fpath = REPO_ROOT / item["path"]
        if not fpath.exists():
            missing.append(item["path"])
            continue
        text = fpath.read_text(encoding="utf-8", errors="replace")
        stats = count_code_lines_unified(text)
        sloc = stats["sloc"]
        removable = sloc * item["glue_fraction_modeled"]
        total_catalog_sloc += sloc
        total_catalog_lines += stats["total_lines"]
        modeled_removable_all_sloc += removable

        is_glue = item["mechanism"] in FRONTEND_GLUE_MECHANISMS
        if is_glue:
            glue_subset_files += 1
            glue_subset_sloc += sloc
            modeled_removable_glue_sloc += removable

        mech = item["mechanism"]
        if mech not in by_mech:
            by_mech[mech] = {"files": 0, "total_lines": 0, "sloc": 0, "modeled_removable_sloc": 0.0}
        by_mech[mech]["files"] += 1
        by_mech[mech]["total_lines"] += stats["total_lines"]
        by_mech[mech]["sloc"] += sloc
        by_mech[mech]["modeled_removable_sloc"] += removable

        ph = item["roadmap_phase"]
        by_phase[ph]["files"].append(item["path"])
        by_phase[ph]["file_count"] += 1
        by_phase[ph]["sloc"] += sloc
        by_phase[ph]["modeled_removable_sloc"] += removable
        if is_glue:
            by_phase[ph]["frontend_glue_removable_sloc"] += removable

        for ln in item["lines_covered"]:
            by_line[ln]["files"] += 1
            by_line[ln]["sloc"] += sloc

        entries.append(
            {
                **item,
                **stats,
                "modeled_removable_sloc": round(removable, 1),
            }
        )

    assert not missing, f"Catalog paths missing: {missing}"

    for m in by_mech.values():
        m["modeled_removable_sloc"] = round(m["modeled_removable_sloc"], 1)
    for ph in by_phase.values():
        ph["modeled_removable_sloc"] = round(ph["modeled_removable_sloc"], 1)
        ph["frontend_glue_removable_sloc"] = round(ph["frontend_glue_removable_sloc"], 1)

    gross_glue_reduction_pct = (modeled_removable_glue_sloc / glue_subset_sloc) * 100.0
    net_glue_reduction_sloc = modeled_removable_glue_sloc - modeled_new_muck_sloc
    net_glue_reduction_pct = (net_glue_reduction_sloc / glue_subset_sloc) * 100.0

    gross_all_reduction_pct = (modeled_removable_all_sloc / total_catalog_sloc) * 100.0
    net_all_reduction_sloc = modeled_removable_all_sloc - modeled_new_muck_sloc
    net_all_reduction_pct = (net_all_reduction_sloc / total_catalog_sloc) * 100.0

    # Joint sensitivity matrix: glue_fraction shift in {-15pp, 0pp, +15pp} clipped strictly to [0.0, 1.0]
    # crossed with new MUCK kernel SLOC in {420, 600, 800} for BOTH denominators.
    joint_sensitivity = {"frontend_glue_20_files": [], "all_audited_30_files": []}
    for shift_pp in (-15, 0, 15):
        shift = shift_pp / 100.0
        rem_glue = sum(
            e["sloc"] * min(1.0, max(0.0, e["glue_fraction_modeled"] + shift))
            for e in entries
            if e["mechanism"] in FRONTEND_GLUE_MECHANISMS
        )
        rem_all = sum(
            e["sloc"] * min(1.0, max(0.0, e["glue_fraction_modeled"] + shift))
            for e in entries
        )
        for new_k in (420, 600, 800):
            joint_sensitivity["frontend_glue_20_files"].append({
                "glue_fraction_shift_pp": shift_pp,
                "new_kernel_sloc": new_k,
                "gross_removable_sloc": round(rem_glue, 1),
                "net_removable_sloc": round(rem_glue - new_k, 1),
                "net_reduction_pct": round(((rem_glue - new_k) / glue_subset_sloc) * 100.0, 2),
            })
            joint_sensitivity["all_audited_30_files"].append({
                "glue_fraction_shift_pp": shift_pp,
                "new_kernel_sloc": new_k,
                "gross_removable_sloc": round(rem_all, 1),
                "net_removable_sloc": round(rem_all - new_k, 1),
                "net_reduction_pct": round(((rem_all - new_k) / total_catalog_sloc) * 100.0, 2),
            })

    # Convenience 420-SLOC low/high bounds under exact [0.0, 1.0] clipping
    glue_420_low = next(r["net_reduction_pct"] for r in joint_sensitivity["frontend_glue_20_files"] if r["glue_fraction_shift_pp"] == -15 and r["new_kernel_sloc"] == 420)
    glue_420_high = next(r["net_reduction_pct"] for r in joint_sensitivity["frontend_glue_20_files"] if r["glue_fraction_shift_pp"] == 15 and r["new_kernel_sloc"] == 420)

    repo_scan = scan_repo_wide_patterns(REPO_ROOT)

    output = {
        "snapshot_origin_main": parent_main,
        "branch_head": commit,
        "evidence_tags": {
            "catalog_and_repo_scan": "[真实源码静态测量]",
            "muck_reduction_projection": "[架构预测模型]",
        },
        "sloc_method": "unified_strip_block_and_line_comments",
        "summary": {
            "audited_coordination_files": len(entries),
            "distinct_coordination_mechanisms": len(by_mech),
            "audited_total_lines": total_catalog_lines,
            "audited_total_sloc": total_catalog_sloc,
            "frontend_glue_files": glue_subset_files,
            "frontend_glue_sloc": glue_subset_sloc,
            "modeled_gross_removable_glue_sloc": round(modeled_removable_glue_sloc, 1),
            "modeled_gross_glue_reduction_pct": round(gross_glue_reduction_pct, 2),
            "modeled_new_muck_kernel_sloc": modeled_new_muck_sloc,
            "modeled_net_removable_glue_sloc": round(net_glue_reduction_sloc, 1),
            "modeled_net_glue_reduction_pct": round(net_glue_reduction_pct, 2),
            "modeled_all_audited_removable_sloc": round(modeled_removable_all_sloc, 1),
            "modeled_all_audited_gross_reduction_pct": round(gross_all_reduction_pct, 2),
            "modeled_all_audited_net_removable_sloc": round(net_all_reduction_sloc, 1),
            "modeled_all_audited_net_reduction_pct": round(net_all_reduction_pct, 2),
            "sensitivity_net_reduction_pct_low_420": glue_420_low,
            "sensitivity_net_reduction_pct_high_420": glue_420_high,
        },
        "joint_sensitivity_matrix": joint_sensitivity,
        "roadmap_phase_budgets": by_phase,
        "by_mechanism": by_mech,
        "by_linkage_line": by_line,
        "repo_wide_pattern_scan": repo_scan,
        "files": entries,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("SUMMARY:", json.dumps(output["summary"], ensure_ascii=False, indent=2))
    print("\nBY PHASE (non-overlapping):")
    for ph, d in by_phase.items():
        print(f"  {ph}: files={d['file_count']} sloc={d['sloc']} rem_all={d['modeled_removable_sloc']} rem_glue={d['frontend_glue_removable_sloc']}")
    print(f"  SUM rem_all={sum(d['modeled_removable_sloc'] for d in by_phase.values()):.1f}, SUM rem_glue={sum(d['frontend_glue_removable_sloc'] for d in by_phase.values()):.1f}")
    print("\nJOINT SENSITIVITY (20 frontend glue files):")
    for r in joint_sensitivity["frontend_glue_20_files"]:
        print(" ", r)
    print("\nJOINT SENSITIVITY (30 all audited files):")
    for r in joint_sensitivity["all_audited_30_files"]:
        print(" ", r)


if __name__ == "__main__":
    main()
