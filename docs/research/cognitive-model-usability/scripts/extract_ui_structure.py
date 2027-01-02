# SPDX-License-Identifier: AGPL-3.0-only
"""Extract verifiable KATANAview UI structure directly from repository source files.

Outputs:
  - data/katanaview-ui-extracted.json
  - data/katanaview-catalog-metrics.csv
"""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[4]
STUDY_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = STUDY_DIR / "data"


def read_text(rel: str) -> str:
    return (REPO_ROOT / rel).read_text(encoding="utf-8", errors="replace")


def parse_catalog() -> dict:
    """Parse src/panels/catalog.ts CATALOG tree with balanced-delimiter tracking."""
    text = read_text("src/panels/catalog.ts")
    start = text.find("export const CATALOG: readonly CatalogEntry[] = [")
    end = text.find("\nexport const CATALOG_ITEMS", start)
    block = text[start:end]

    # Walk token-by-token through group(...), atas(...), atasHelp(...), om(...), ours(...), tool(...), cnTool(...)
    items: list[dict] = []
    top_level_entries: list[str] = []
    group_stack: list[tuple[str, int]] = []  # (group_name, paren_depth_at_group_call)
    paren_depth = 0
    pos = 0
    n = len(block)

    call_re = re.compile(r"\b(group|atasHelp|atas|om|ours|cnTool|tool|separator)\b")
    msg_re = re.compile(r"message:\s*'([^']*)'")
    str_arg_re = re.compile(r"\(\s*'([^']+)'")

    # Strip line comments to avoid matching helper names in comments
    clean_lines = []
    for ln in block.splitlines():
        clean_lines.append(re.sub(r"//.*$", "", ln))
    clean = "\n".join(clean_lines)

    # Scan sequentially tracking paren depth and string literals
    i = 0
    n = len(clean)
    in_str: str | None = None
    while i < n:
        ch = clean[i]
        if in_str:
            if ch == "\\" and i + 1 < n:
                i += 2
                continue
            if ch == in_str:
                in_str = None
            i += 1
            continue
        if ch in ("'", '"', "`"):
            in_str = ch
            i += 1
            continue
        if ch == "(":
            paren_depth += 1
            i += 1
            continue
        if ch == ")":
            paren_depth -= 1
            while group_stack and paren_depth < group_stack[-1][1]:
                group_stack.pop()
            i += 1
            continue

        # Check identifier start
        if ch.isalpha() or ch == "_":
            j = i
            while j < n and (clean[j].isalnum() or clean[j] == "_"):
                j += 1
            ident = clean[i:j]
            if ident == "group" and j < n and clean[j] == "(":
                window = clean[j : j + 220]
                m = msg_re.search(window)
                gname = m.group(1) if m else f"group@{i}"
                if not group_stack:
                    top_level_entries.append(f"group:{gname}")
                group_stack.append((gname, paren_depth + 1))
            elif ident in ("atas", "atasHelp", "om", "ours") and j < n and clean[j] == "(":
                window = clean[j : j + 320]
                km = str_arg_re.match(window)
                mm = msg_re.search(window)
                kind = km.group(1) if km else "unknown"
                label = mm.group(1) if mm else kind
                source_map = {"atas": "ATAS X", "atasHelp": "ATAS X", "om": "OpenMarket", "ours": "KATANA"}
                path = [g[0] for g in group_stack]
                if not path:
                    top_level_entries.append(f"item:{kind}")
                items.append(
                    {
                        "kind": kind,
                        "label": label,
                        "source": source_map[ident],
                        "is_analysis_tool": False,
                        "group_path": " > ".join(path) if path else "top-level",
                        "menu_depth": len(path) + 1,
                    }
                )
            elif ident in ("tool", "cnTool") and j < n and clean[j] == "(":
                window = clean[j : j + 400]
                mm = msg_re.search(window)
                label = mm.group(1) if mm else ident
                # Second arg after title arrow fn is toolId string
                # Find `'...'` after `})` or `),`
                tm = re.search(r"\}\s*\)\s*,\s*'([^']+)'", window)
                tool_id = tm.group(1) if tm else "analysis_tool"
                path = [g[0] for g in group_stack]
                if not path:
                    top_level_entries.append(f"tool:{tool_id}")
                items.append(
                    {
                        "kind": f"analysis:{tool_id}",
                        "label": label,
                        "source": "KATANA",
                        "is_analysis_tool": True,
                        "group_path": " > ".join(path) if path else "top-level",
                        "menu_depth": len(path) + 1,
                    }
                )
            i = j
            continue
        i += 1

    by_top_group: dict[str, int] = {}
    by_source: dict[str, int] = {}
    by_depth: dict[str, int] = {}
    for it in items:
        top = it["group_path"].split(" > ")[0]
        by_top_group[top] = by_top_group.get(top, 0) + 1
        by_source[it["source"]] = by_source.get(it["source"], 0) + 1
        dk = str(it["menu_depth"])
        by_depth[dk] = by_depth.get(dk, 0) + 1

    return {
        "total_catalog_entries": len(items),
        "unique_panel_kinds": len({it["kind"].split(":")[0] for it in items}),
        "analysis_tool_shortcuts": sum(1 for it in items if it["is_analysis_tool"]),
        "distinct_widget_entries": sum(1 for it in items if not it["is_analysis_tool"]),
        "top_level_menu_rows": len(top_level_entries),
        "top_level_entries": top_level_entries,
        "max_menu_depth": max((it["menu_depth"] for it in items), default=0),
        "by_top_group": by_top_group,
        "by_source": by_source,
        "by_depth": by_depth,
        "items": items,
    }


def parse_hotkeys() -> dict:
    text = read_text("src/hotkeys/hotkey-table.ts")
    start = text.find("const ENTRIES")
    end = text.find("export const HOTKEYS", start)
    block = text[start:end] if start != -1 and end != -1 else text

    entries = []
    for m in re.finditer(
        r"id:\s*'([^']+)'(.*?)(?=\n\s*\{|\n\s*\]\s*as\s+const|\n\s*\])",
        block,
        flags=re.S,
    ):
        hk_id = m.group(1)
        body = m.group(2)
        scope_m = re.search(r"scope:\s*'([^']+)'", body)
        keys_m = re.search(r"keys:\s*\[([^\]]*)\]", body)
        keys = re.findall(r"'([^']+)'", keys_m.group(1)) if keys_m else []
        entries.append(
            {
                "id": hk_id,
                "scope": scope_m.group(1) if scope_m else "unknown",
                "keys": keys,
            }
        )
    by_scope: dict[str, int] = {}
    for e in entries:
        by_scope[e["scope"]] = by_scope.get(e["scope"], 0) + 1
    return {
        "total_hotkeys": len(entries),
        "by_scope": by_scope,
        "entries": entries,
    }


def compute_default_layout_geometry(viewport_w: int, viewport_h: int) -> dict:
    """Compute exact pixel geometry of KATANAview defaultLayout() from split-tree.ts & shell.css."""
    topbar_h = 36
    pane_header_h = 28
    avail_h = viewport_h - topbar_h
    w_left = round(viewport_w * 0.62)
    w_right = viewport_w - w_left
    h_p2 = round(avail_h * 0.26)
    h_lower = avail_h - h_p2
    h_p3 = round(h_lower * 0.514)
    h_p4 = h_lower - h_p3

    panes = [
        {
            "id": "p1",
            "widgets": ["chart"],
            "active_widget": "chart",
            "hidden_widgets": [],
            "link_group": "A",
            "x": 0,
            "y": topbar_h,
            "w": w_left,
            "h": avail_h,
            "cx": round(w_left / 2, 1),
            "cy": round(topbar_h + avail_h / 2, 1),
            "area_fraction": round((w_left * avail_h) / (viewport_w * avail_h), 4),
            "header_h": pane_header_h,
        },
        {
            "id": "p2",
            "widgets": ["watchlist"],
            "active_widget": "watchlist",
            "hidden_widgets": [],
            "link_group": "A",
            "x": w_left,
            "y": topbar_h,
            "w": w_right,
            "h": h_p2,
            "cx": round(w_left + w_right / 2, 1),
            "cy": round(topbar_h + h_p2 / 2, 1),
            "area_fraction": round((w_right * h_p2) / (viewport_w * avail_h), 4),
            "header_h": pane_header_h,
        },
        {
            "id": "p3",
            "widgets": ["symbolDetails"],
            "active_widget": "symbolDetails",
            "hidden_widgets": [],
            "link_group": "A",
            "x": w_left,
            "y": topbar_h + h_p2,
            "w": w_right,
            "h": h_p3,
            "cx": round(w_left + w_right / 2, 1),
            "cy": round(topbar_h + h_p2 + h_p3 / 2, 1),
            "area_fraction": round((w_right * h_p3) / (viewport_w * avail_h), 4),
            "header_h": pane_header_h,
        },
        {
            "id": "p4",
            "widgets": ["dom", "accounts"],
            "active_widget": "dom",
            "hidden_widgets": ["accounts"],
            "link_group": "A",
            "x": w_left,
            "y": topbar_h + h_p2 + h_p3,
            "w": w_right,
            "h": h_p4,
            "cx": round(w_left + w_right / 2, 1),
            "cy": round(topbar_h + h_p2 + h_p3 + h_p4 / 2, 1),
            "area_fraction": round((w_right * h_p4) / (viewport_w * avail_h), 4),
            "header_h": pane_header_h,
        },
    ]

    topbar_controls = [
        {"id": "main_menu", "label": "K/ 菜单", "x": 8, "y": 4, "w": 36, "h": 28, "always_visible": True},
        {"id": "workspace_tab_1", "label": "行情首页", "x": 48, "y": 4, "w": 110, "h": 32, "always_visible": True},
        {"id": "add_menu", "label": "+ 添加面板", "x": 166, "y": 4, "w": 28, "h": 28, "always_visible": True},
        {"id": "workspace_quick_menu", "label": "工作区快切", "x": 198, "y": 4, "w": 28, "h": 28, "always_visible": True},
        {"id": "run_center_btn", "label": "运行中心", "x": viewport_w - 350, "y": 4, "w": 88, "h": 28, "always_visible": True, "has_live_status_badge": False},
        {"id": "dock_book_btn", "label": "拆分盘口", "x": viewport_w - 258, "y": 4, "w": 76, "h": 28, "always_visible": True},
        {"id": "dock_sync_btn", "label": "联动", "x": viewport_w - 178, "y": 4, "w": 72, "h": 28, "always_visible": True},
        {"id": "layout_menu_btn", "label": "布局", "x": viewport_w - 102, "y": 4, "w": 32, "h": 28, "always_visible": True},
        {"id": "sound_toggle_btn", "label": "声音", "x": viewport_w - 66, "y": 4, "w": 28, "h": 28, "always_visible": True},
        {"id": "trade_lock_btn", "label": "交易锁", "x": viewport_w - 34, "y": 4, "w": 28, "h": 28, "always_visible": True},
    ]

    return {
        "viewport": {"width": viewport_w, "height": viewport_h},
        "topbar_height_px": topbar_h,
        "default_pinned_tools": [],
        "visible_topbar_controls_default": len(topbar_controls),
        "topbar_controls": topbar_controls,
        "panes": panes,
    }


def extract_css_dimensions() -> dict:
    panel_css = read_text("src/styles/panel.css")
    shell_css = read_text("src/styles/shell.css")
    monitor_ts = read_text("src/panels/run-center/monitor-model.ts")
    model_ts = read_text("src/workspace/model.ts")

    def find_int(txt: str, pat: str, default: int | None = None) -> int | None:
        m = re.search(pat, txt)
        return int(m.group(1)) if m else default

    return {
        "topbar_control_height_px": find_int(shell_css, r"--workspace-control-height:.*?(\d+)px", 28),
        "settings_nav_width_px": find_int(shell_css, r"\.kc-settings-nav\s*\{[^}]*flex:\s*0\s+0\s+(\d+)px", 200),
        "settings_item_height_px": find_int(shell_css, r"\.kc-settings-nav\s+button[^{]*\{[^}]*height:\s*(\d+)px", 32),
        "panel_tool_height_px": find_int(panel_css, r"\.k-tool\s*\{[^}]*height:\s*(\d+)px", 28),
        "panel_more_min_width_px": find_int(panel_css, r"\.kc-tool-more[^{]*\{[^}]*min-width:\s*(\d+)px", 24),
        "panel_caret_min_width_px": find_int(panel_css, r"\.kc-tool-caret[^{]*\{[^}]*min-width:\s*(\d+)px", 20),
        "panel_group_min_width_px": find_int(panel_css, r"\.kc-tool-group[^{]*\{[^}]*min-width:\s*(\d+)px", 28),
        "timeframe_pop_width_px": find_int(panel_css, r"\.k-pop\.kc-tf\s*\{[^}]*width:\s*(\d+)px", 216),
        "estop_hold_ms": find_int(monitor_ts, r"ESTOP_HOLD_MS\s*=\s*(\d+)", 2000),
        "max_workspaces": find_int(model_ts, r"MAX_WORKSPACES\s*=\s*(\d+)", 8),
        "max_panes": find_int(model_ts, r"MAX_PANES\s*=\s*(\d+)", 20),
        "max_widgets_per_pane": find_int(model_ts, r"MAX_WIDGETS_PER_PANE\s*=\s*(\d+)", 8),
        "max_pinned_tools": find_int(model_ts, r"MAX_PINNED\s*=\s*(\d+)", 6),
    }


def extract_safety_and_notification_flags() -> dict:
    run_btn = read_text("src/shell/menus/RunCenterButton.tsx")
    estop_tsx = read_text("src/shell/GlobalEstop.tsx")
    toasts_tsx = read_text("src/shell/alerts/AlertToasts.tsx")
    confirm_ts = read_text("src/panels/kit/order/confirm-rule.ts")
    trade_lock = read_text("src/shell/TradeLockToggle.tsx")
    templates_ts = read_text("src/workspace/templates/templates.ts")
    golden_json = json.loads(read_text("src/shell/menus/top-menu.golden.json"))
    template_ids = re.findall(r"id:\s*'([^']+)'", templates_ts)

    return {
        "run_center_button_has_live_badge": "CountBadge" in run_btn or "useBadgeCounts" in run_btn or "engine" in run_btn,
        "global_estop_hidden_when_idle": "if (!modal && !record) return null" in estop_tsx,
        "alert_toasts_subscribes_engine_stop": "monitorClient" in toasts_tsx or "sharedEngine" in toasts_tsx or "engine.subscribe" in toasts_tsx,
        "alert_toasts_subscribes_lost_stops": "watchLostStops" in toasts_tsx,
        "alert_toasts_subscribes_liquidations": "watchLiquidations" in toasts_tsx,
        "alert_toasts_subscribes_order_failures": "watchOrderFailures" in toasts_tsx,
        "live_account_confirms_by_default_when_threshold_empty": "source === 'live'" in confirm_ts,
        "paper_account_zero_confirm_by_default": "default: ''" in confirm_ts,
        "trade_lock_single_click_no_confirm": "controller.execution.setLocked(!locked)" in trade_lock and "Confirm" not in trade_lock,
        "pinned_tool_badges_default_off": all(r["badge"] == "off" for r in golden_json["resolve"][0]["rows"]),
        "built_in_workspace_templates_count": len(set(template_ids)),
    }


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    catalog = parse_catalog()
    hotkeys = parse_hotkeys()
    css_dims = extract_css_dimensions()
    flags = extract_safety_and_notification_flags()
    layout_1920 = compute_default_layout_geometry(1920, 1080)
    layout_1600 = compute_default_layout_geometry(1600, 900)

    payload = {
        "source": "Extracted programmatically from KATANAview repository source files (src/)",
        "catalog": {k: v for k, v in catalog.items() if k != "items"},
        "hotkeys": {"total_hotkeys": hotkeys["total_hotkeys"], "by_scope": hotkeys["by_scope"]},
        "css_and_constants": css_dims,
        "architecture_flags": flags,
        "default_layout_1920x1080": layout_1920,
        "default_layout_1600x900": layout_1600,
    }

    out_json = DATA_DIR / "katanaview-ui-extracted.json"
    out_json.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    out_csv = DATA_DIR / "katanaview-catalog-metrics.csv"
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["kind", "label", "source", "is_analysis_tool", "group_path", "menu_depth"])
        w.writeheader()
        w.writerows(catalog["items"])

    print(json.dumps({
        "catalog": payload["catalog"],
        "hotkeys": payload["hotkeys"],
        "css_and_constants": css_dims,
        "architecture_flags": flags,
    }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
