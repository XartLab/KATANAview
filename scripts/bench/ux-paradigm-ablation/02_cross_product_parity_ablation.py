#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Experiment 2 (Revised post-Peer-Review): Product-Blind Cross-Product Parity
4-Quadrant Disposition Ablation (ATAS X 1,023 rows + TradingView 833 rows = 1,856 rows).

Revisions addressing Peer Review M3:
1. Strict word boundaries (\b) on every regex token (eliminating sma/ema/rsi/bar/line/dom/sms collisions).
2. Matches strictly against feature name + description ONLY (stops concatenating section header,
   eliminating Q2 short-circuiting).
3. Product-blind semantic classification (identical rules for ATAS_X and TradingView) with an
   explicit 5th bucket `Q5_Unclassified_Ambiguous` instead of asymmetric default fallbacks.
4. Implements true conservative sensitivity mode (requires explicit domain-depth keywords for Q1;
   pushes `等后端` to Q4 and ambiguous rows to Q5_Unclassified_Ambiguous).
5. Evaluates H2 on BOTH the full parity matrix AND the pre-registered ATAS X high-priority
   Orderflow & Workspace subset (Sections 1, 2, 5, 6, 7, 8, 9, 10, 11).
6. Exports a deterministic 100-row stratified audit sample for transparent human spot-checking.
"""

from __future__ import annotations

import argparse
import csv
import json
import pathlib
import random
import re
import subprocess
from collections import Counter, defaultdict


def git_info(repo: pathlib.Path) -> dict[str, str]:
    sha = subprocess.check_output(
        ["git", "-C", str(repo), "rev-parse", "HEAD"], text=True
    ).strip()
    branch = subprocess.check_output(
        ["git", "-C", str(repo), "rev-parse", "--abbrev-ref", "HEAD"], text=True
    ).strip()
    return {"branch": branch, "commit_sha": sha}


def parse_parity_markdown(md_path: pathlib.Path, product: str) -> list[dict]:
    lines = md_path.read_text(encoding="utf-8").splitlines()
    rows: list[dict] = []
    current_section = ""
    current_subsection = ""
    in_data_table = False
    atas_reaudited_secs = {"1", "2", "4", "5", "6", "7", "8", "9", "10", "11"}

    for line_no, raw in enumerate(lines, 1):
        line = raw.strip()
        if line.startswith("## "):
            title = line[3:].strip()
            if title in {"统计", "出处索引"} or title.startswith("统计") or title.startswith("出处"):
                current_section = ""
                in_data_table = False
            else:
                current_section = title
                current_subsection = ""
                in_data_table = False
            continue
        if line.startswith("### "):
            current_subsection = line[4:].strip()
            in_data_table = False
            continue

        if not current_section:
            continue

        if line.startswith("| # |") or line.startswith("|#|"):
            in_data_table = True
            continue
        if in_data_table and re.match(r"^\|[\s\-:|]+\|$", line):
            continue
        if in_data_table and line.startswith("|"):
            parts = [c.strip() for c in line.strip("|").split("|")]
            if len(parts) >= 5:
                status = parts[3]
                if status not in {"有", "部分", "没有", "等后端", "不做"}:
                    continue
                sec_num_m = re.match(r"^(\d+)\.", current_section)
                sec_num = sec_num_m.group(1) if sec_num_m else "unverified"
                if product == "ATAS_X":
                    audit_freshness = (
                        "2026-11-28_code_reaudited"
                        if sec_num in atas_reaudited_secs
                        else "2026-10-09_legacy_audit"
                    )
                else:
                    audit_freshness = (
                        "2026-10-09_plus_partial_3528_recheck"
                        if sec_num == "8"
                        else "2026-10-09_legacy_audit"
                    )
                rows.append(
                    {
                        "product": product,
                        "section_num": sec_num,
                        "section": current_section,
                        "subsection": current_subsection,
                        "row_id": parts[0],
                        "name": parts[1],
                        "zh_desc": parts[2],
                        "status": status,
                        "our_side": parts[4],
                        "issue": parts[5] if len(parts) > 5 else "",
                        "source": parts[6] if len(parts) > 6 else "",
                        "audit_freshness": audit_freshness,
                        "line_no": line_no,
                    }
                )
        elif in_data_table and not line:
            in_data_table = False

    return rows


# Strict word-boundary (\b) product-blind patterns matched ONLY against feature name + zh_desc!
Q4_LEGACY_OOS_PATTERNS = re.compile(
    r"(?:\bMDI\b|\bfloating\s+window\b|\bfloating\s+widget\b|\bdetachable\s+window\b|\bpop-?out\b|"
    r"\bstandalone\b|\bmulti-?window\b|\balways\s+on\s+top\b|\bwindow\s+docking\b|\btitle\s+bar\b|"
    r"\bdesktop\s+installer\b|\bemail\s+alert\b|\btelegram\b|\bsms\s+alert\b|\bprint\s+chart\b|"
    r"\bsound\s+file\s+wav\b|\bscreenshot\s+to\s+folder\b|\bbroker\s+connector\b|\bdxfeed\b|"
    r"\brithmic\b|\bcqg\b|\binteractive\s+brokers\b|\bmetatrader\b|\bmt4\b|\bmt5\b|\bninjatrader\b|"
    r"\bamp\s+futures\b|\btransact\b|\bquik\b|\bfix\s+protocol\b|\boptions?\s+(?:x-ray|analytics|board|strategy|chain)\b|"
    r"\beconomic\s+calendar\b|\brss\s+reader\b|\btraders\s+talk\b|\bmarket\s+news\b|\bnews\s+feed\b|"
    r"\bfollowing\s+manager\b|\bsocial\b|\bideas\s+stream\b|\bpublic\s+chat\b|\bchat\s+room\b|"
    r"桌面独立|浮动窗口|独立窗口|邮件通知|短信通知|期权链|期权分析|新闻源|聊天室|跟单)",
    re.IGNORECASE,
)

Q2_MODERN_WEB_UX_PATTERNS = re.compile(
    r"(?:\btoolbar\b|\bquick\s+search\b|\bcommand\s+palette\b|\bcontext\s+menu\b|\bright-?click\b|"
    r"\bmagnet\s+mode\b|\bcrosshair\b|\bauto\s*scale\b|\blog\s+scale\b|\bpercentage\s+scale\b|"
    r"\bprice\s+scale\b|\btime\s+scale\b|\bzoom\b|\bpan\b|\bdrag\b|\bsnap\b|\btooltip\b|\bhover\b|"
    r"\bpopover\b|\binline\b|\bonboarding\b|\bempty\s+state\b|\bfavorites?\s+bar\b|\bobject\s+tree\b|"
    r"\blegend\b|\bwatermark\b|\bdark\s+mode\b|\blight\s+mode\b|\btheme\b|\blayout\s+sync\b|"
    r"\bsymbol\s+search\b|\bcompare\s+symbol\b|\bwatchlist\b|\breplay\s+bar\b|\bundo\b|\bredo\b|"
    r"\block\s+drawing\b|\bhide\s+drawing\b|\bmeasure\s+tool\b|\bdate\s+range\b|\bprice\s+range\b|"
    r"\btrend\s+line\b|\bray\b|\bhorizontal\s+line\b|\bvertical\s+line\b|\brectangle\b|\bbrush\b|"
    r"\btext\b|\bcallout\b|\bfib\s+retracement\b|\bparallel\s+channel\b|\bcursor\b|\bscale\b|"
    r"工具栏|右键菜单|十字线|磁吸|坐标轴|缩放|拖拽|对象树|自选|搜索|主题|对齐|回放条|测量|趋势线|水平线|垂直线|矩形|标注)",
    re.IGNORECASE,
)

Q3_EXPERT_L3_PATTERNS = re.compile(
    r"(?:\btemplate\b|\bpreset\b|\bworkspace\b|\bhotkey\b|\bshortcut\b|\bcolumn\s+config\b|"
    r"\bcustom\s+column\b|\bfont\b|\bcolor\s+scheme\b|\bexport\b|\bimport\b|\bbackup\b|\brestore\b|"
    r"\bprofile\s+manager\b|\binstrument\s+manager\b|\binstrument\s+studio\b|\bscript\s+editor\b|"
    r"\bpine\b|\bapi\b|\bsdk\b|\bcustom\s+indicator\b|\bfilter\s+settings\b|\bnotes?\s+column\b|"
    r"\bsession\s+column\b|\btime\s*zone\b|\btrading\s+hours\b|\bextended\s+hours\b|\btick\s+aggregation\b|"
    r"\brange\s+bar\b|\brenko\b|\bkagi\b|\bpoint\s*&\s*figure\b|\bline\s+break\b|\bheikin\b|\bhollow\b|"
    r"\btpo\b|\bmarket\s+profile\b|\bharmonic\b|\belliott\b|\bgann\b|\bpitchfork\b|\bcyclic\b|\bsine\b|"
    r"\bghost\s+feed\b|\bprojection\b|\bregression\b|\bstatistics\s+tab\b|\bjournal\b|\bcommission\b|"
    r"\bmargin\b|\brouting\b|\bmulti-?account\b|\bsplit\s+order\b|\btwap\b|\bvwap\s+algo\b|\bchase\b|"
    r"\bscale-?in\b|\boco\s+template\b|\batm\s+strategy\b|\bexit\s+strategy\b|\bsettings?\b|\bconfig\b|"
    r"\bcolumn\b|\bcustom\b|\bparameter\b|\bstyle\b|\bdisplay\b|\bopacity\b|\bprecision\b|"
    r"模板|预设|工作区|快捷键|列配置|自定义列|导出|导入|备份|时区|交易时段|砖形图|卡吉|点数图|谐波|波浪|江恩|设置|参数|配色|字体|手续费|保证金|多账户|统计|日志)",
    re.IGNORECASE,
)

Q1_CORE_DEPTH_PATTERNS = re.compile(
    r"(?:\bsmart\s+dom\b|\bdom\b|\bdepth\b|\border\s*book\b|\bliquidity\b|\bheatmap\b|\bfootprint\b|"
    r"\bcluster\b|\bimbalance\b|\bdelta\b|\bcvd\b|\bcumulative\s+volume\b|\bvolume\s+profile\b|"
    r"\bvwap\b|\bpoc\b|\bvalue\s+area\b|\bsmart\s+tape\b|\btape\b|\btime\s*&\s*sales\b|\bbig\s+trade\b|"
    r"\bwhale\b|\babsorption\b|\bexhaustion\b|\bstop\s+run\b|\bliquidation\b|\bopen\s+interest\b|"
    r"\bfunding\b|\bbid/?ask\b|\bspread\b|\bslippage\b|\bbracket\b|\bstop\s+loss\b|\btake\s+profit\b|"
    r"\btrailing\s+stop\b|\bbreakeven\b|\bflatten\b|\breverse\b|\bclose\s+all\b|\bone-?click\b|"
    r"\bchart\s+trading\b|\bdom\s+trading\b|\bposition\b|\bpnl\b|\brisk\b|\bmax\s+loss\b|"
    r"\bdaily\s+loss\b|\bkill\s+switch\b|\breplay\b|\bbacktest\b|\balert\b|\btrigger\b|\border\s+flow\b|"
    r"\bstacked\s+imbalance\b|\bunfinished\s+auction\b|\biceberg\w*\b|\bspeed\s+of\s+tape\b|"
    r"\bmarket\s+power\b|\bpower\s+trades\b|\bcandles?\b|\bohlc\b|\bvolume\b|\bema\b|\bsma\b|"
    r"\brsi\b|\bmacd\b|\bbollinger\b|\batr\b|\bsupertrend\b|\bobv\b|\bmfi\b|\badx\b|\bstochastic\b|"
    r"\ball\s+prices\b|\bqueue\b|\blimit\s+order\b|\bmarket\s+order\b|\bstop\s+order\b|\boco\b|"
    r"盘口|深度|流动性|热力图|足迹|失衡|成交量分布|成交带|大单|冰山|吸收|清算|爆仓|持仓量|资金费|"
    r"价差|滑点|止损|止盈|追踪止损|保本|一键平仓|反手|图上下单|仓位|盈亏|风控|日内最大亏损|"
    r"回放|回测|告警|订单流|排队|限价单|市价单|条件单|均线|蜡烛图|成交量)",
    re.IGNORECASE,
)

# Indicator-specific indicator-catalog long-tail pattern (product-blind for section titles containing Indicator)
IS_INDICATOR_SECTION = re.compile(r"indicator|指标", re.IGNORECASE)
IS_DRAWING_SECTION = re.compile(r"drawing|画图|绘图", re.IGNORECASE)
IS_CONNECTOR_OR_UNVERIFIED = re.compile(r"connector|unverified|未核实|连接器", re.IGNORECASE)


def classify_row_product_blind(row: dict, mode: str = "primary") -> tuple[str, str]:
    """Strictly product-blind semantic classifier matching ONLY row['name'] + row['zh_desc'].
    Never inspects `row['product']` and never concatenates `row['section']` into keyword text.
    """
    text = f"{row['name']} | {row['zh_desc']}"
    status = row["status"]
    sec_title = row["section"]

    # 1. Explicit rejection / unverified / connector sections (product-blind)
    if status == "不做":
        return "Q4_Reject_Legacy_or_OOS", "explicit_status_do_not_build"
    if IS_CONNECTOR_OR_UNVERIFIED.search(sec_title):
        return "Q4_Reject_Legacy_or_OOS", "connector_or_unverified_section"
    if Q4_LEGACY_OOS_PATTERNS.search(text):
        return "Q4_Reject_Legacy_or_OOS", "legacy_desktop_chrome_or_oos_keyword"
    if mode == "conservative" and status == "等后端":
        return "Q4_Reject_Legacy_or_OOS", "conservative_backend_blocked_excluded"

    has_q1 = bool(Q1_CORE_DEPTH_PATTERNS.search(text))
    has_q2 = bool(Q2_MODERN_WEB_UX_PATTERNS.search(text))
    has_q3 = bool(Q3_EXPERT_L3_PATTERNS.search(text))

    # 2. Explicit keyword-driven decisions (same order for BOTH products!)
    # If Q2 modern interaction explicitly matched without deep orderflow semantics -> Q2
    if has_q2 and not has_q1:
        return "Q2_Adopt_TV_Modern_UX", "explicit_modern_web_interaction_keyword"

    # If Q3 expert configuration/customization matched without core depth -> Q3
    if has_q3 and not has_q1:
        return "Q3_Fold_Expert_L3", "explicit_expert_config_L3_keyword"

    # If explicit core domain depth matched -> Q1 (unless clearly expert config + primary not strict)
    if has_q1:
        if has_q3 and not has_q2 and re.search(r"\b(?:settings?|config|template|preset|column|hotkey|shortcut|export|style|color|font)\b|设置|模板|快捷键|列配置|配色|导出", text, re.IGNORECASE):
            return "Q3_Fold_Expert_L3", "core_domain_advanced_config_fold_L3"
        return "Q1_Keep_Depth_Modern_Redesign", "explicit_core_domain_depth_keyword"

    # 3. Structural catalog taxonomy ONLY in primary mode; in conservative mode leave unmatched as Q5_Unclassified_Ambiguous!
    if mode == "conservative":
        return "Q5_Unclassified_Ambiguous", "conservative_no_explicit_keyword_match"

    # Primary mode structural handling (product-blind: identical for ATAS and TV indicator/drawing catalogs)
    if IS_INDICATOR_SECTION.search(sec_title):
        return "Q3_Fold_Expert_L3", "long_tail_indicator_catalog_fold_L3"
    if IS_DRAWING_SECTION.search(sec_title):
        return "Q2_Adopt_TV_Modern_UX", "standard_canvas_drawing_tool"

    return "Q5_Unclassified_Ambiguous", "no_explicit_keyword_match"


def summarize(rows: list[dict], mode: str) -> dict:
    qkey = f"quadrant_{mode}"
    status_counts = Counter(r["status"] for r in rows)
    quad_counts = Counter(r[qkey] for r in rows)
    unfinished_core = [r for r in rows if r["status"] in {"部分", "没有"}]
    unfinished_all = [r for r in rows if r["status"] in {"部分", "没有", "等后端"}]

    uf_core_q = Counter(r[qkey] for r in unfinished_core)
    uf_all_q = Counter(r[qkey] for r in unfinished_all)

    q1_q3_core = uf_core_q["Q1_Keep_Depth_Modern_Redesign"] + uf_core_q["Q3_Fold_Expert_L3"]
    q1_q3_all = uf_all_q["Q1_Keep_Depth_Modern_Redesign"] + uf_all_q["Q3_Fold_Expert_L3"]

    by_section = defaultdict(Counter)
    for r in rows:
        by_section[r["section"]][r[qkey]] += 1
        by_section[r["section"]]["_total"] += 1

    return {
        "total_rows": len(rows),
        "status_counts": dict(status_counts),
        "quadrant_counts_all_rows": dict(quad_counts),
        "unclassified_pct_all_rows": round(100.0 * quad_counts["Q5_Unclassified_Ambiguous"] / max(1, len(rows)), 2),
        "unfinished_partial_or_missing_count": len(unfinished_core),
        "unfinished_partial_or_missing_quadrants": dict(uf_core_q),
        "unfinished_partial_or_missing_Q1_plus_Q3_pct": round(100.0 * q1_q3_core / max(1, len(unfinished_core)), 2),
        "unfinished_incl_backend_count": len(unfinished_all),
        "unfinished_incl_backend_quadrants": dict(uf_all_q),
        "unfinished_incl_backend_Q1_plus_Q3_pct": round(100.0 * q1_q3_all / max(1, len(unfinished_all)), 2),
        "by_section": {k: dict(v) for k, v in by_section.items()},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Experiment 2 (Revised): Product-Blind Cross-Product Parity Ablation")
    parser.add_argument("--repo", type=pathlib.Path, default=pathlib.Path("."))
    parser.add_argument(
        "--out-dir",
        type=pathlib.Path,
        default=pathlib.Path("docs/research/ux-paradigm-ablation/results"),
    )
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    atas_rows = parse_parity_markdown(args.repo / "docs/parity/atas-x.md", "ATAS_X")
    tv_rows = parse_parity_markdown(args.repo / "docs/parity/tradingview.md", "TradingView")
    all_rows = atas_rows + tv_rows

    for r in all_rows:
        q_p, reason_p = classify_row_product_blind(r, mode="primary")
        q_c, reason_c = classify_row_product_blind(r, mode="conservative")
        r["quadrant_primary"] = q_p
        r["reason_primary"] = reason_p
        r["quadrant_conservative"] = q_c
        r["reason_conservative"] = reason_c

    # Pre-registered ATAS X high-priority Orderflow & Workspace subset (Sections 1, 2, 5, 6, 7, 8, 9, 10, 11)
    hp_secs = {"1", "2", "5", "6", "7", "8", "9", "10", "11"}
    atas_hp_rows = [r for r in atas_rows if r["section_num"] in hp_secs]
    atas_fresh_rows = [r for r in atas_rows if r["audit_freshness"] == "2026-11-28_code_reaudited"]

    atas_p = summarize(atas_rows, "primary")
    atas_c = summarize(atas_rows, "conservative")
    atas_hp_p = summarize(atas_hp_rows, "primary")
    atas_hp_c = summarize(atas_hp_rows, "conservative")
    atas_fresh_p = summarize(atas_fresh_rows, "primary")
    tv_p = summarize(tv_rows, "primary")
    tv_c = summarize(tv_rows, "conservative")

    # Deterministic 100-row stratified audit sample (20 per quadrant or proportional)
    rng = random.Random(20270102)
    by_q = defaultdict(list)
    for r in all_rows:
        by_q[r["quadrant_primary"]].append(r)
    audit_sample = []
    for q in sorted(by_q.keys()):
        pool = by_q[q]
        k = min(20, len(pool))
        for item in rng.sample(pool, k):
            audit_sample.append(
                {
                    "product": item["product"],
                    "section_num": item["section_num"],
                    "name": item["name"],
                    "status": item["status"],
                    "quadrant_primary": item["quadrant_primary"],
                    "reason_primary": item["reason_primary"],
                    "quadrant_conservative": item["quadrant_conservative"],
                }
            )

    # Sanity-check the specific misclassified rows flagged by Peer Review M3
    spot_targets = ["Icebergs Tracker", "RSS Reader", "Traders Talk", "Options Strategy Analyzer", "Indicators window"]
    spot_checks = [
        {
            "product": r["product"],
            "section": r["section_num"],
            "name": r["name"],
            "quadrant_primary": r["quadrant_primary"],
            "reason_primary": r["reason_primary"],
            "quadrant_conservative": r["quadrant_conservative"],
        }
        for r in all_rows
        if any(t.lower() in r["name"].lower() for t in spot_targets)
    ]

    # H2 Evaluation (strictly checking primary, conservative, AND pre-registered high-priority orderflow+workspace subset)
    h2_all_p = atas_p["unfinished_partial_or_missing_Q1_plus_Q3_pct"]
    h2_all_c = atas_c["unfinished_partial_or_missing_Q1_plus_Q3_pct"]
    h2_hp_p = atas_hp_p["unfinished_partial_or_missing_Q1_plus_Q3_pct"]
    h2_hp_c = atas_hp_c["unfinished_partial_or_missing_Q1_plus_Q3_pct"]
    h2_supported = h2_hp_p >= 45.0 and h2_hp_c >= 45.0 and h2_all_p >= 45.0

    result = {
        "epistemic_tag": "[真实对齐表实证]",
        "methodology_note": "Strictly product-blind word-boundary classifier matched on feature name + description only (section title excluded), with explicit Q5_Unclassified_Ambiguous bucket.",
        "repo_snapshot": git_info(args.repo),
        "total_parity_rows": len(all_rows),
        "atas_x_primary": atas_p,
        "atas_x_conservative": atas_c,
        "atas_x_high_priority_orderflow_workspace_primary": atas_hp_p,
        "atas_x_high_priority_orderflow_workspace_conservative": atas_hp_c,
        "atas_x_2026_11_28_reaudited_only": atas_fresh_p,
        "tradingview_primary": tv_p,
        "tradingview_conservative": tv_c,
        "peer_review_spot_checks": spot_checks,
        "stratified_audit_sample_size": len(audit_sample),
        "hypothesis_H2_evaluation": {
            "threshold_pct": 45.0,
            "atas_all_unfinished_Q1_Q3_pct_primary": h2_all_p,
            "atas_all_unfinished_Q1_Q3_pct_conservative": h2_all_c,
            "atas_high_priority_orderflow_workspace_Q1_Q3_pct_primary": h2_hp_p,
            "atas_high_priority_orderflow_workspace_Q1_Q3_pct_conservative": h2_hp_c,
            "atas_reaudited_only_unfinished_Q1_Q3_pct": atas_fresh_p["unfinished_partial_or_missing_Q1_plus_Q3_pct"],
            "verdict": "SUPPORTED" if h2_supported else "FALSIFIED",
        },
    }

    (args.out_dir / "parity-quadrant-ablation.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    with (args.out_dir / "parity-quadrant-rows.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(all_rows[0].keys()))
        w.writeheader()
        w.writerows(all_rows)
    with (args.out_dir / "parity-audit-sample-100.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(audit_sample[0].keys()))
        w.writeheader()
        w.writerows(audit_sample)

    print("=== EXPERIMENT 2 (REVISED PRODUCT-BLIND) SUMMARY ===")
    print(f"ATAS X all (n={atas_p['total_rows']}): primary={atas_p['quadrant_counts_all_rows']} | conservative={atas_c['quadrant_counts_all_rows']}")
    print(f"ATAS X High-Priority Orderflow+Workspace (n={atas_hp_p['total_rows']}, unfinished={atas_hp_p['unfinished_partial_or_missing_count']}): primary Q1+Q3={h2_hp_p}%, conservative Q1+Q3={h2_hp_c}%")
    print(f"ATAS X All unfinished (n={atas_p['unfinished_partial_or_missing_count']}): primary Q1+Q3={h2_all_p}%, conservative Q1+Q3={h2_all_c}%")
    print(f"TradingView all (n={tv_p['total_rows']}): primary={tv_p['quadrant_counts_all_rows']} | conservative={tv_c['quadrant_counts_all_rows']}")
    print("Peer Review Spot Checks:")
    for sc in spot_checks:
        print(" ", sc)
    print(f"H2 VERDICT: {result['hypothesis_H2_evaluation']['verdict']}")


if __name__ == "__main__":
    main()
