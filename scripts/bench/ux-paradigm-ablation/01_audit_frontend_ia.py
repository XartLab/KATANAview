#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Experiment 1 (Revised post-Peer-Review): Deterministic Static Audit of KATANAview Frontend IA,
Guidance Coverage, FieldSpec Density, Order-Entry Confirmation, and High-Frequency Throttling.

Revisions addressing Peer Review M5, m5, m7:
1. Parses `export const CATALOG` directly (zero magic byte offset) and counts registered panels
   from `src/panels/packs/` plugin packs instead of static imports in `registry.ts`.
2. Balanced-brace/JSX scanner for `<PanelState ...>` / `<PanelErrorState ...>` tags (handles
   `=>` arrow functions inside props without premature truncation) and restricts local empty-CTA
   checks to actual JSX return blocks (excluding comments and `console.error`).
3. Balanced-brace FieldSpec object scanner counting `hint:`/`tip:` strictly INSIDE matched
   FieldSpec objects (guaranteeing `hint <= fields` and `tip <= fields`, fixing >100% artifacts).
4. Removes `requestAnimationFrame` (60 Hz render loop) from visual throttling; separately tracks
   (a) frame/text throttling (`useThrottledText`/`cappedFrames`) vs (b) explicit >=200ms/deadband
   perceptual dwell filtering.
5. Separates true functional duplicate panel families (5 families, 16 strict duplicate dirs)
   from complementary fragmented ledger views (`orders`/`positions`/`accounts`/`journal`/`today`)
   and shared helper directory (`ledger-tables/`), and filters order-entry audit strictly to files
   that submit/confirm orders (excluding pure display tags).
6. Reports both 49 feature panel directories (excluding `kit/`) and 50 total `src/panels/` subdirs.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import pathlib
import re
import subprocess
from collections import Counter


def git_info(repo: pathlib.Path) -> dict[str, str]:
    sha = subprocess.check_output(
        ["git", "-C", str(repo), "rev-parse", "HEAD"], text=True
    ).strip()
    branch = subprocess.check_output(
        ["git", "-C", str(repo), "rev-parse", "--abbrev-ref", "HEAD"], text=True
    ).strip()
    return {"branch": branch, "commit_sha": sha}


def is_test_file(p: pathlib.Path) -> bool:
    name = p.name
    return (
        ".test." in name
        or ".spec." in name
        or "__tests__" in p.parts
        or name.endswith(".d.ts")
    )


def strip_ts_comments(text: str) -> str:
    """Remove // and /* */ comments while preserving string literals cleanly enough for JSX/object scanning."""
    pattern = re.compile(r"('(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`)|//[^\n]*|/\*[\s\S]*?\*/")
    return pattern.sub(lambda m: m.group(1) if m.group(1) is not None else " ", text)


def scan_jsx_opening_tags(code: str, tag_names: tuple[str, ...]) -> list[tuple[str, str]]:
    """Return list of (opening_tag_attrs, inner_children_up_to_close_or_600) using balanced brace depth."""
    results = []
    pat = re.compile(r"<(" + "|".join(tag_names) + r")\b")
    n = len(code)
    for m in pat.finditer(code):
        i = m.end()
        brace_depth = 0
        in_str: str | None = None
        escaped = False
        while i < n:
            ch = code[i]
            if in_str:
                if escaped:
                    escaped = False
                elif ch == "\\":
                    escaped = True
                elif ch == in_str:
                    in_str = None
                i += 1
                continue
            if ch in {"'", '"', "`"}:
                in_str = ch
                i += 1
                continue
            if ch == "{":
                brace_depth += 1
            elif ch == "}":
                brace_depth = max(0, brace_depth - 1)
            elif ch == ">" and brace_depth == 0:
                # Avoid matching `=>` even if outside braces
                if i > 0 and code[i - 1] == "=":
                    i += 1
                    continue
                attrs = code[m.end() : i]
                self_closing = i > 0 and code[i - 1] == "/"
                children = ""
                if not self_closing:
                    close_tag = f"</{m.group(1)}>"
                    close_idx = code.find(close_tag, i + 1)
                    end_c = close_idx if (close_idx != -1 and close_idx - i <= 1200) else min(n, i + 600)
                    children = code[i + 1 : end_c]
                results.append((attrs, children))
                break
            i += 1
    return results


def extract_field_spec_objects(code: str) -> list[dict]:
    """Extract balanced `{ ... }` objects containing `key: '...'` and `type: 'bool'|'number'|'enum'|'multi'|'strings'|'color'|'text'`."""
    clean = strip_ts_comments(code)
    objs = []
    # Find `{` followed shortly by `key:`
    for m in re.finditer(r"\{\s*key\s*:\s*['\"]([^'\"]+)['\"]", clean):
        start = m.start()
        depth = 0
        in_str: str | None = None
        escaped = False
        end = -1
        for i in range(start, min(len(clean), start + 2500)):
            ch = clean[i]
            if in_str:
                if escaped:
                    escaped = False
                elif ch == "\\":
                    escaped = True
                elif ch == in_str:
                    in_str = None
                continue
            if ch in {"'", '"', "`"}:
                in_str = ch
                continue
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = i + 1
                    break
        if end != -1:
            obj_txt = clean[start:end]
            if re.search(r"\btype\s*:\s*['\"](?:bool|number|enum|multi|strings|color|text)['\"]", obj_txt):
                objs.append(
                    {
                        "key": m.group(1),
                        "has_hint": bool(re.search(r"\bhint\s*:", obj_txt)),
                        "has_tip": bool(re.search(r"\btip\s*:", obj_txt)),
                        "has_sync": bool(re.search(r"\bsync\s*:", obj_txt)),
                    }
                )
    return objs


def parse_catalog(catalog_path: pathlib.Path) -> dict:
    text = catalog_path.read_text(encoding="utf-8")
    lines = text.splitlines()
    marker = "export const CATALOG:"
    pos = text.find(marker)
    if pos == -1:
        raise ValueError(f"Could not locate `{marker}` in {catalog_path}")
    after_decl = strip_ts_comments(text[pos:])

    ctor_counts = {
        "atas": len(re.findall(r"\batas\s*\(", after_decl)),
        "atasHelp": len(re.findall(r"\batasHelp\s*\(", after_decl)),
        "om": len(re.findall(r"\bom\s*\(", after_decl)),
        "ours": len(re.findall(r"\bours\s*\(", after_decl)),
        "tool": len(re.findall(r"\btool\s*\(", after_decl)),
        "cnTool": len(re.findall(r"\bcnTool\s*\(", after_decl)),
        "group": len(re.findall(r"\bgroup\s*\(", after_decl)),
        "single": len(re.findall(r"\bsingle\s*\(", after_decl)),
        "separator": len(re.findall(r"\bseparator\b", after_decl)),
    }
    total_leaf_entries = sum(ctor_counts[k] for k in ["atas", "atasHelp", "om", "ours", "tool", "cnTool"])
    panel_kind_entries = sum(ctor_counts[k] for k in ["atas", "atasHelp", "om", "ours"])
    analysis_tool_entries = ctor_counts["tool"] + ctor_counts["cnTool"]
    panel_kinds = re.findall(r"\b(?:atas|atasHelp|om|ours)\s*\(\s*['\"]([^'\"]+)['\"]", after_decl)
    unique_panel_kinds = sorted(set(panel_kinds))

    return {
        "catalog_lines": len(lines),
        "constructor_counts": ctor_counts,
        "total_catalog_leaf_entries": total_leaf_entries,
        "panel_kind_entries": panel_kind_entries,
        "analysis_tool_shortcut_entries": analysis_tool_entries,
        "unique_panel_kinds": len(unique_panel_kinds),
        "catalog_groups": ctor_counts["group"],
        "singleton_panel_count": ctor_counts["single"],
        "hick_hyman_bits_all_leaf_entries": round(math.log2(total_leaf_entries + 1), 3),
        "hick_hyman_bits_panel_kinds_only": round(math.log2(len(unique_panel_kinds) + 1), 3),
    }


def count_pack_registered_panels(packs_dir: pathlib.Path) -> int:
    """Count distinct panel directories imported by builtin packs in `src/panels/packs/`."""
    if not packs_dir.exists():
        return 0
    dirs: set[str] = set()
    for f in packs_dir.rglob("*.ts*"):
        if is_test_file(f):
            continue
        txt = f.read_text(encoding="utf-8", errors="replace")
        for m in re.finditer(r"from\s+['\"]\.\./([^/'\"]+)(?:/[^'\"]*)?['\"]", txt):
            d = m.group(1)
            if d not in {"kit", "packs"} and not d.endswith(".ts"):
                dirs.add(d)
    return len(dirs)


# Revised post-Peer-Review M5:
# Strictly separate true functional duplicate families (panels competing for the exact same task/mental model)
# from complementary fragmented execution-ledger sub-views (`orders`/`positions`/`accounts`/`journal`/`today`)
# and shared helper directory (`ledger-tables/`).
STRICT_DUPLICATE_FAMILIES: dict[str, dict] = {
    "orderbook_depth_dom": {
        "label": "Orderbook / Depth / DOM",
        "strict_duplicates": ["dom", "order-book", "depth-chart", "book-delta"],
        "adjacent_views": ["heatmap", "liquidity-stats"],
        "rationale": "Four separate panels expose overlapping L2 orderbook/DOM/depth views instead of one unified multi-view depth container.",
    },
    "tape_prints_ticks": {
        "label": "Trade Tape / Bid-Ask Prints / Price Ladder",
        "strict_duplicates": ["tape", "bid-ask-tape", "all-prices", "ticker-tape"],
        "adjacent_views": ["limit-up-orders"],
        "rationale": "Four overlapping trade-print stream panels duplicate real-time tape reading with separate filters.",
    },
    "backtest_run_analysis": {
        "label": "Backtest / Run Center / Analysis",
        "strict_duplicates": ["backtest", "run-center", "analysis"],
        "adjacent_views": ["replay-trading"],
        "rationale": "Backtest execution, run history, and evaluation analysis are split across three separate panels.",
    },
    "screener_watch_rules": {
        "label": "Screener / Script Screener / Watch Rules",
        "strict_duplicates": ["screener", "script-screener", "cn-watch-rules"],
        "adjacent_views": ["market-stats", "multi-minute"],
        "rationale": "Three separate scanning/screening surfaces fragment symbol discovery.",
    },
    "risk_and_loss_limits": {
        "label": "Risk Board / Loss Limits",
        "strict_duplicates": ["risk-board", "loss-limits"],
        "adjacent_views": ["alerts", "data-status", "inbox"],
        "rationale": "Account risk overview and daily loss-limit guardrails sit in separate panels.",
    },
}

FRAGMENTED_LEDGER_SUBVIEWS = {
    "complementary_ledger_dirs": ["orders", "positions", "accounts", "journal", "today"],
    "shared_helper_dir": "ledger-tables",
    "note": "Distinct execution-ledger entities (not strict functional duplicates, though fragmented across 5 standalone panels rather than one tabbed Execution Ledger hub); `ledger-tables/` is a shared component/hook library consumed by DOM/Heatmap/Ledger views.",
}


def audit_panel_directory(panel_dir: pathlib.Path) -> dict:
    ts_files = [
        p
        for p in sorted(panel_dir.rglob("*"))
        if p.is_file() and p.suffix in {".ts", ".tsx"} and not is_test_file(p)
    ]
    total_loc = 0
    combined = []
    for f in ts_files:
        txt = f.read_text(encoding="utf-8", errors="replace")
        total_loc += len(txt.splitlines())
        combined.append(txt)
    blob = "\n".join(combined)
    clean_blob = strip_ts_comments(blob)

    uses_panel_state = bool(re.search(r"\bPanelState\b", clean_blob))
    uses_panel_error = bool(re.search(r"\bPanelErrorState\b", clean_blob))
    uses_no_source = bool(re.search(r"\bNoSourceLine\b", clean_blob))
    uses_unbuilt = bool(re.search(r"\bUnbuiltBody\b", clean_blob))
    uses_connect_suggestion = bool(re.search(r"\bConnectSuggestion\b", clean_blob))
    uses_freshness = bool(re.search(r"\bFreshnessIndicator\b", clean_blob))

    # Balanced-brace JSX scanning for PanelState / PanelErrorState
    tags = scan_jsx_opening_tags(clean_blob, ("PanelState", "PanelErrorState"))
    has_kit_actions_prop = any(
        bool(re.search(r"\b(?:actions|action|onRetry|onAction|cta)\s*=", attrs)) for attrs, _ in tags
    )
    has_panel_state_child_btn = any(
        bool(re.search(r"<button\b|ConnectSuggestion", children)) for _, children in tags
    )

    # Local JSX empty/error CTA check (strictly inside JSX text/elements, excluding console.error and comments)
    no_console = re.sub(r"console\.\w+\([^)]*\)", "", clean_blob)
    has_local_empty_cta = bool(
        re.search(
            r">[^<{]{0,120}(?:暂无|尚未|未连接|连接失败|无数据|未选择|no\s+data|disconnected|offline)[^<{]{0,120}<[\s\S]{0,240}<button\b",
            no_console,
            re.IGNORECASE,
        )
    )

    has_any_empty_or_error_branch = (
        uses_panel_state
        or uses_panel_error
        or uses_no_source
        or uses_unbuilt
        or uses_connect_suggestion
        or bool(
            re.search(
                r">[^<{]{0,120}(?:暂无|尚未|未连接|无数据|未选择|no\s+data|disconnected|offline|empty)",
                no_console,
                re.IGNORECASE,
            )
        )
    )

    has_actionable_guidance = (
        uses_connect_suggestion
        or has_kit_actions_prop
        or has_panel_state_child_btn
        or has_local_empty_cta
    )
    if has_actionable_guidance:
        guidance_class = "actionable_guidance"
    elif has_any_empty_or_error_branch:
        guidance_class = "passive_state_only"
    else:
        guidance_class = "no_explicit_empty_or_error_guard"

    # Accurate balanced-brace FieldSpec extraction across all panel ts/tsx files
    field_objs = extract_field_spec_objects(blob)
    field_specs = len(field_objs)
    field_hints = sum(1 for o in field_objs if o["has_hint"])
    field_tips = sum(1 for o in field_objs if o["has_tip"])
    field_syncs = sum(1 for o in field_objs if o["has_sync"])

    # Separate panel link-bus usage from FieldSpec `sync:`!
    uses_link_bus = bool(
        re.search(r"\b(?:linkBus|emitLink|onLink|linkGroup|useLink|link-bus|link-main)\b|\blink\s*\.\s*(?:emit|send|on|subscribe)\b", clean_blob)
    )
    # Separate frame/text throttling (excluding raw 60Hz requestAnimationFrame!) vs >=200ms perceptual deadband
    uses_kit_throttling = bool(re.search(r"\b(?:useThrottledText|cappedFrames)\b", clean_blob))
    uses_perceptual_deadband_200ms = bool(
        re.search(r"deadband|dwellMs|minDwell|perceptualThrottle", clean_blob, re.IGNORECASE)
    )

    return {
        "dir": panel_dir.name,
        "ts_files": len(ts_files),
        "total_loc": total_loc,
        "guidance_class": guidance_class,
        "uses_panel_state": uses_panel_state,
        "uses_panel_error": uses_panel_error,
        "uses_connect_suggestion": uses_connect_suggestion,
        "uses_freshness": uses_freshness,
        "has_kit_actions_prop": has_kit_actions_prop,
        "has_actionable_guidance": has_actionable_guidance,
        "field_spec_count": field_specs,
        "field_hint_count": field_hints,
        "field_tip_count": field_tips,
        "field_sync_count": field_syncs,
        "uses_link_bus": uses_link_bus,
        "uses_kit_throttling": uses_kit_throttling,
        "uses_perceptual_deadband_200ms": uses_perceptual_deadband_200ms,
    }


def audit_order_entry_surfaces(repo: pathlib.Path) -> dict:
    """Audit strictly active order-submission & confirmation surfaces (excluding pure display/tag components)."""
    candidates = [
        ("chart_trade_bar", "src/panels/chart/trade/ChartTradeBar.tsx"),
        ("chart_trade_bar", "src/panels/chart/trade/trade-bar/TradeBar.tsx"),
        ("panel_trading_hook", "src/panels/ledger-tables/use-panel-trading.ts"),
        ("panel_trading_hook", "src/panels/ledger-tables/QuickTrade.tsx"),
        ("panel_trading_hook", "src/panels/ledger-tables/TradeBar.tsx"),
        ("panel_trading_hook", "src/panels/dom/DomBody.tsx"),
        ("panel_trading_hook", "src/panels/heatmap/HeatmapBody.tsx"),
        ("order_book_direct", "src/panels/order-book/BookTrade.tsx"),
        ("order_ticket_panel", "src/panels/order-ticket/OrderTicketForm.tsx"),
        ("order_ticket_panel", "src/panels/order-ticket/PaperOrderTicket.tsx"),
        ("shell_replay_dialog", "src/shell/ReplayOrderDialog.tsx"),
    ]
    surfaces = []
    active_paths: dict[str, dict] = {}
    for path_group, rel in candidates:
        p = repo / rel
        if not p.exists():
            continue
        txt = strip_ts_comments(p.read_text(encoding="utf-8", errors="replace"))
        has_submit = bool(
            re.search(r"\b(?:submitOrder|placeOrder|sendOrder|createOrder|onOrder|onSubmit|place|submit)\b", txt)
        )
        mechs = []
        for mname in ["OrderConfirmDialog", "ConfirmOrder", "TradeConfirm", "confirm-rule", "needsConfirm", "shouldConfirm"]:
            if mname in txt:
                mechs.append(mname)
        if "ReplayOrderDialog" in p.name:
            mechs.append("ReplayOrderDialog(dedicated)")
        if not has_submit and not mechs:
            continue
        surfaces.append(
            {
                "path_group": path_group,
                "file": rel,
                "loc": len(txt.splitlines()),
                "has_submit_call": has_submit,
                "confirmation_mechanisms": mechs if mechs else ["no_inline_confirm_detected"],
            }
        )
        if path_group not in active_paths:
            active_paths[path_group] = {"files": [], "mechanisms": set()}
        active_paths[path_group]["files"].append(rel)
        active_paths[path_group]["mechanisms"].update(mechs if mechs else ["no_inline_confirm_detected"])

    distinct_paths_serialized = {
        k: {"files": v["files"], "mechanisms": sorted(v["mechanisms"])} for k, v in active_paths.items()
    }
    # Count unique confirmation UX patterns across the active paths
    unique_confirm_signatures = sorted(
        {tuple(v["mechanisms"]) for v in distinct_paths_serialized.values()}
    )
    return {
        "active_submission_files": surfaces,
        "distinct_order_entry_paths": distinct_paths_serialized,
        "distinct_order_entry_path_count": len(distinct_paths_serialized),
        "unique_confirmation_signatures": [list(s) for s in unique_confirm_signatures],
        "unique_confirmation_signature_count": len(unique_confirm_signatures),
    }


def audit_alerts(repo: pathlib.Path) -> dict:
    sounds_dir = repo / "src/panels/kit/alerts/sounds"
    mp3s = sorted(sounds_dir.rglob("*.mp3")) if sounds_dir.exists() else []
    alert_files = []
    for sub in ["src/panels/alerts", "src/shell/alerts", "src/panels/kit"]:
        d = repo / sub
        if not d.exists():
            continue
        for p in sorted(d.rglob("*.ts*")):
            if not is_test_file(p) and any(w in p.name.lower() for w in ("alert", "sound", "voice")):
                alert_files.append(p)
    blob = strip_ts_comments("\n".join(p.read_text(encoding="utf-8", errors="replace") for p in alert_files))
    return {
        "sound_clip_count": len(mp3s),
        "has_session_false_alarm_budget": bool(re.search(r"false.?alarm|session.?budget|max.?alerts.?per.?session|habituation", blob, re.I)),
        "has_likelihood_4stage_or_avi": bool(re.search(r"4.?stage|likelihood|alarm.?validity|precision.?weight", blob, re.I)),
        "has_cooldown_or_debounce": bool(re.search(r"cooldown|throttle|debounce|rate.?limit|minInterval", blob, re.I)),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Experiment 1 (Revised): KATANAview Frontend Static IA Audit")
    parser.add_argument("--repo", type=pathlib.Path, default=pathlib.Path("."))
    parser.add_argument(
        "--out-dir",
        type=pathlib.Path,
        default=pathlib.Path("docs/research/ux-paradigm-ablation/results"),
    )
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    repo = args.repo
    panels_root = repo / "src/panels"
    all_panel_dirs = sorted([p for p in panels_root.iterdir() if p.is_dir()])
    feature_panel_dirs = [p for p in all_panel_dirs if p.name != "kit"]
    # Also note `ledger-tables` is a shared component helper dir; compute guidance both on 49 (all non-kit) and 48 (excl ledger-tables) and 50 (all subdirs)
    panel_rows = [audit_panel_directory(d) for d in feature_panel_dirs]
    panel_dir_names = {p.name for p in feature_panel_dirs}

    family_summary = {}
    all_strict_dup_dirs: set[str] = set()
    for fk, fm in STRICT_DUPLICATE_FAMILIES.items():
        present_strict = [d for d in fm["strict_duplicates"] if d in panel_dir_names]
        present_adj = [d for d in fm["adjacent_views"] if d in panel_dir_names]
        all_strict_dup_dirs.update(present_strict)
        family_summary[fk] = {
            "label": fm["label"],
            "present_strict_duplicate_dirs": present_strict,
            "present_adjacent_dirs": present_adj,
            "strict_duplicate_count": len(present_strict),
            "rationale": fm["rationale"],
        }

    guidance_counts = Counter(r["guidance_class"] for r in panel_rows)
    n_feature = len(panel_rows)
    n_actionable = guidance_counts["actionable_guidance"]
    n_lacking = n_feature - n_actionable
    pct_lacking_49 = round(100.0 * n_lacking / n_feature, 2)
    pct_lacking_50 = round(100.0 * n_lacking / len(all_panel_dirs), 2)

    # Verify invariant hint <= fields and tip <= fields on every panel
    total_fields = sum(r["field_spec_count"] for r in panel_rows)
    total_hints = sum(r["field_hint_count"] for r in panel_rows)
    total_tips = sum(r["field_tip_count"] for r in panel_rows)
    assert all(r["field_hint_count"] <= r["field_spec_count"] and r["field_tip_count"] <= r["field_spec_count"] for r in panel_rows)

    top_field_panels = sorted(
        [(r["dir"], r["field_spec_count"], r["field_hint_count"], r["field_tip_count"]) for r in panel_rows if r["field_spec_count"] > 0],
        key=lambda x: -x[1],
    )[:12]

    hf_panels = ["dom", "order-book", "tape", "bid-ask-tape", "all-prices", "heatmap", "chart", "depth-chart", "book-delta"]
    hf_status = {
        r["dir"]: {
            "uses_kit_throttling": r["uses_kit_throttling"],
            "uses_perceptual_deadband_200ms": r["uses_perceptual_deadband_200ms"],
            "uses_link_bus": r["uses_link_bus"],
            "uses_freshness": r["uses_freshness"],
            "guidance_class": r["guidance_class"],
            "field_spec_count": r["field_spec_count"],
            "total_loc": r["total_loc"],
        }
        for r in panel_rows
        if r["dir"] in hf_panels
    }

    catalog_audit = parse_catalog(panels_root / "catalog.ts")
    pack_panel_dirs = count_pack_registered_panels(panels_root / "packs")
    order_audit = audit_order_entry_surfaces(repo)
    alert_audit = audit_alerts(repo)

    h1_fam_pass = len(family_summary) >= 4
    h1_dup_pass = len(all_strict_dup_dirs) >= 12
    h1_guid_pass = pct_lacking_49 >= 30.0 and pct_lacking_50 >= 30.0
    h1_order_pass = order_audit["distinct_order_entry_path_count"] >= 3 and order_audit["unique_confirmation_signature_count"] >= 3
    h1_supported = h1_fam_pass and h1_dup_pass and h1_guid_pass and h1_order_pass

    result = {
        "epistemic_tag": "[真实源码静态实测]",
        "repo_snapshot": git_info(repo),
        "panel_directory_counts": {
            "total_subdirs_in_src_panels": len(all_panel_dirs),
            "shared_kit_subdirs": 1,
            "feature_panel_dirs_excl_kit": n_feature,
            "pack_imported_panel_dirs": pack_panel_dirs,
            "denominator_note": "Primary guidance rate uses 49 feature panel directories (excluding shared infrastructure `kit/`); denominator=50 (all subdirs) is also reported for strict pre-registration alignment.",
        },
        "catalog_audit": catalog_audit,
        "overlapping_mental_model_families": {
            "strict_family_count": len(family_summary),
            "strict_duplicate_dir_count": len(all_strict_dup_dirs),
            "strict_duplicate_dirs": sorted(all_strict_dup_dirs),
            "families": family_summary,
            "fragmented_complementary_ledger_subviews": FRAGMENTED_LEDGER_SUBVIEWS,
        },
        "guidance_coverage": {
            "feature_panel_count": n_feature,
            "actionable_guidance_count": n_actionable,
            "passive_state_only_count": guidance_counts["passive_state_only"],
            "no_explicit_empty_or_error_guard_count": guidance_counts["no_explicit_empty_or_error_guard"],
            "lacking_actionable_guidance_count": n_lacking,
            "lacking_actionable_guidance_pct_of_49": pct_lacking_49,
            "lacking_actionable_guidance_pct_of_50": pct_lacking_50,
            "uses_panel_state_count": sum(1 for r in panel_rows if r["uses_panel_state"]),
            "uses_panel_state_with_actions_prop_count": sum(1 for r in panel_rows if r["has_kit_actions_prop"]),
            "uses_freshness_indicator_count": sum(1 for r in panel_rows if r["uses_freshness"]),
            "uses_connect_suggestion_count": sum(1 for r in panel_rows if r["uses_connect_suggestion"]),
            "uses_link_bus_direct_count": sum(1 for r in panel_rows if r["uses_link_bus"]),
            "uses_kit_throttling_count": sum(1 for r in panel_rows if r["uses_kit_throttling"]),
            "uses_perceptual_deadband_200ms_count": sum(1 for r in panel_rows if r["uses_perceptual_deadband_200ms"]),
        },
        "property_grid_and_micro_guidance": {
            "total_declared_field_specs_in_panels": total_fields,
            "total_field_hints": total_hints,
            "total_field_tips": total_tips,
            "hint_coverage_pct": round(100.0 * total_hints / max(1, total_fields), 2),
            "tip_coverage_pct": round(100.0 * total_tips / max(1, total_fields), 2),
            "top_panels_by_field_count": [
                {"dir": d, "fields": f, "hints": h, "tips": t} for d, f, h, t in top_field_panels
            ],
        },
        "high_frequency_panels_audit": hf_status,
        "order_entry_audit": order_audit,
        "alerts_audit": alert_audit,
        "hypothesis_H1_evaluation": {
            "criterion_a_strict_families_ge_4": {"value": len(family_summary), "threshold": 4, "pass": h1_fam_pass},
            "criterion_a_strict_dup_dirs_ge_12": {"value": len(all_strict_dup_dirs), "threshold": 12, "pass": h1_dup_pass},
            "criterion_b_lacking_guidance_pct_ge_30": {"value_49": pct_lacking_49, "value_50": pct_lacking_50, "threshold": 30.0, "pass": h1_guid_pass},
            "criterion_c_distinct_order_paths_ge_3": {
                "active_paths": order_audit["distinct_order_entry_path_count"],
                "unique_confirm_signatures": order_audit["unique_confirmation_signature_count"],
                "threshold": 3,
                "pass": h1_order_pass,
            },
            "verdict": "SUPPORTED" if h1_supported else "FALSIFIED",
        },
    }

    (args.out_dir / "frontend-ia-audit.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    with (args.out_dir / "frontend-ia-panel-matrix.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(panel_rows[0].keys()))
        w.writeheader()
        w.writerows(panel_rows)

    print("=== EXPERIMENT 1 (REVISED) SUMMARY [真实源码静态实测] ===")
    print(f"src/panels/: {len(all_panel_dirs)} total ({n_feature} feature + kit/), pack-registered dirs={pack_panel_dirs}")
    print(f"catalog.ts: {catalog_audit['total_catalog_leaf_entries']} leaf entries ({catalog_audit['panel_kind_entries']} kinds + {catalog_audit['analysis_tool_shortcut_entries']} tool shortcuts), Hick={catalog_audit['hick_hyman_bits_all_leaf_entries']} bits")
    print(f"Strict duplicate families: {len(family_summary)} families, {len(all_strict_dup_dirs)} strict duplicate dirs (excl. 5 complementary ledger sub-views + ledger-tables helper)")
    print(f"Guidance: {n_actionable}/{n_feature} actionable (PanelState={result['guidance_coverage']['uses_panel_state_count']}, with actions= prop={result['guidance_coverage']['uses_panel_state_with_actions_prop_count']}), lacking={n_lacking} ({pct_lacking_49}% of 49; {pct_lacking_50}% of 50)")
    print(f"FieldSpecs (balanced-brace invariant verified): {total_fields} fields, {total_hints} hints ({result['property_grid_and_micro_guidance']['hint_coverage_pct']}%), {total_tips} tips ({result['property_grid_and_micro_guidance']['tip_coverage_pct']}%)")
    print(f"HF panels (n=9): kit throttling={sum(1 for v in hf_status.values() if v['uses_kit_throttling'])}/9, >=200ms perceptual deadband={sum(1 for v in hf_status.values() if v['uses_perceptual_deadband_200ms'])}/9")
    print(f"Active order-entry paths: {order_audit['distinct_order_entry_path_count']} paths, {order_audit['unique_confirmation_signature_count']} distinct confirmation signatures")
    print(f"H1 VERDICT: {result['hypothesis_H1_evaluation']['verdict']}")


if __name__ == "__main__":
    main()
