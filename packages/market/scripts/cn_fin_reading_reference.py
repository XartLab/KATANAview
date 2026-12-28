# SPDX-License-Identifier: AGPL-3.0-only
"""自选财务列读数的参考实现 (#2851): 照口径另写一份, 跑出金样例, TS 实现 (src/cn-fin-reading.ts) 逐位对上.

口径出处 (shy3130/tick-stock-panel@ee36b0f, MIT, 2026-12-15 读):
- backend/app/backtest/fundamentals.py: PB = 当日原始收盘 / 最新已公告每股净资产, 每股净资产 <= 0 为空;
  公告日严格早于交易日才生效; 缺值为空不填 0; 新一期某个数为空就是空.
- backend/app/factors/registry.py 的 _financial: ROE, 毛利率, 净利率, 营收同比, 归母净利同比, 资产负债率取最新已公告那一期.
- PE(TTM) 的拼法 (最新累计 + 去年年报 - 去年同期累计, 合计 <= 0 记亏损) 是 #2851 定的, TSP 没有自己的算法.
点时, 更正版, 核心指标直接用 cn_financials_reference.py 的 visible 与 core_metrics (同一口径只写一处).

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_fin_reading_reference.py
读 packages/market/scripts/cn-fin-reading-scenario.json, 写 packages/market/src/cn-fin-reading.vectors.json.
只用标准库; 浮点运算的先后次序跟 TS 一致, 所以能逐位比.

对拍 TSP (可选, 要 polars 与一份 TSP 源码, 不写金样例, 只核对 PB 并打印):
    python3 packages/market/scripts/cn_fin_reading_reference.py --tsp <tick-stock-panel 目录>
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from cn_financials_reference import core_metrics, visible  # noqa: E402

SCENARIO = HERE / "cn-fin-reading-scenario.json"
VECTORS = HERE.parent / "src" / "cn-fin-reading.vectors.json"

KEYS = ["eps", "bps", "roe", "peTtm", "pb", "grossMargin", "netMargin", "revenueYoy", "netIncomeParentYoy", "debtRatio"]


def due_period_end(date):
    """date 最新应披露的报告期: 法定截止日 (一季报 4-30, 中报 8-31, 三季报 10-31, 年报次年 4-30) 严格早于 date 的最新一期."""
    year, month_day = int(date[:4]), date[5:]
    if month_day > "10-31":
        return f"{year}-09-30"
    if month_day > "08-31":
        return f"{year}-06-30"
    if month_day > "04-30":
        return f"{year}-03-31"
    return f"{str(year - 1).zfill(4)}-09-30"


def source(report):
    return {"periodEnd": report["periodEnd"], "announceDate": report["announceDate"], "revised": report["revised"]}


def last_year(period_end):
    return str(int(period_end[:4]) - 1).zfill(4) + period_end[4:]


def from_metric(metric, sources):
    cell = {"value": metric["value"]}
    if "reason" in metric:
        cell["reason"] = metric["reason"]
    if metric.get("derived"):
        cell["derived"] = True
    cell["sources"] = sources
    return cell


def pe_ttm(reports, latest, price):
    by_end = {report["periodEnd"]: report for report in reports}
    annual = latest["periodEnd"][5:] == "12-31"
    needed = [] if annual else [str(int(latest["periodEnd"][:4]) - 1).zfill(4) + "-12-31", last_year(latest["periodEnd"])]
    found = [by_end.get(end) for end in needed]
    missing = [end for end, report in zip(needed, found) if report is None]
    sources = [source(latest)] + [source(report) for report in found if report is not None]
    if missing:
        return {"value": None, "reason": "ttmIncomplete", "sources": sources, "missingPeriods": missing}
    income = [report["values"].get("netIncomeParent") for report in [latest, *found]]
    if any(value is None for value in income):
        return {"value": None, "reason": "missing", "sources": sources}
    ttm = income[0] if annual else income[0] + income[1] - income[2]
    shares = latest["values"].get("totalShares")
    per_share = None if shares is None or shares <= 0 else ttm / shares
    extra = {"sources": sources, "ttm": {"netIncomeParent": ttm, "perShare": per_share}}
    if ttm <= 0:
        return {"value": None, "reason": "loss", **extra}
    if per_share is None:
        return {"value": None, "reason": "missing", **extra}
    if price is None or not price > 0:
        return {"value": None, "reason": "noPrice", **extra}
    return {"value": price / per_share, **extra}


def pb(bps, sources, price):
    derived = {"derived": True} if bps.get("derived") else {}
    value = bps["value"]
    if value is None:
        return {"value": None, "reason": bps.get("reason", "missing"), **derived, "sources": sources}
    if value < 0:
        return {"value": None, "reason": "negativeBase", **derived, "sources": sources}
    if value == 0:
        return {"value": None, "reason": "zeroBase", **derived, "sources": sources}
    if price is None or not price > 0:
        return {"value": None, "reason": "noPrice", **derived, "sources": sources}
    return {"value": price / value, **derived, "sources": sources}


def reading(reports, price, date):
    seen = visible(reports, date)
    due = None if date is None else due_period_end(date)
    if not seen:
        return {
            "date": date,
            "latest": None,
            "due": due,
            "stale": False,
            "cells": {key: {"value": None, "reason": "noReports", "sources": []} for key in KEYS},
        }
    latest = seen[0]
    metrics = core_metrics(seen, latest)
    own = [source(latest)]
    base_end = last_year(latest["periodEnd"])
    base = next((report for report in seen if report["periodEnd"] == base_end), None)

    def yoy_cell(metric):
        if base is not None:
            return from_metric(metric, own + [source(base)])
        return {**from_metric(metric, own), "missingPeriods": [base_end]}

    month_day = latest["periodEnd"][5:]
    report_type = {"03-31": "q1", "06-30": "h1", "09-30": "q3", "12-31": "annual"}[month_day]
    return {
        "date": date,
        "latest": {**source(latest), "reportType": report_type},
        "due": due,
        "stale": due is not None and latest["periodEnd"] < due,
        "cells": {
            "eps": from_metric(metrics["eps"], own),
            "bps": from_metric(metrics["bps"], own),
            "roe": from_metric(metrics["roe"], own),
            "peTtm": pe_ttm(seen, latest, price),
            "pb": pb(metrics["bps"], own, price),
            "grossMargin": from_metric(metrics["grossMargin"], own),
            "netMargin": from_metric(metrics["netMargin"], own),
            "revenueYoy": yoy_cell(metrics["revenueYoy"]),
            "netIncomeParentYoy": yoy_cell(metrics["netIncomeParentYoy"]),
            "debtRatio": from_metric(metrics["debtRatio"], own),
        },
    }


def load():
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    companies = {
        company["symbol"]: [{**report, "symbol": company["symbol"]} for report in company["reports"]]
        for company in scenario["companies"]
    }
    return scenario, companies


def check_tsp(tsp_dir):
    """用 TSP 的 attach_fundamental_factors 跑 PB (pb_latest), 跟这里的 PB 比. 只打印, 不写文件."""
    import types

    sys.path.insert(0, str(Path(tsp_dir) / "backend"))
    # TSP 先找它的桌面版研究包 (tivelo_backtest), 找不到才用 fundamentals.py 里自带的实现; 放两个空包让它走自带的那份.
    for name in ("tivelo_backtest", "tivelo_backtest.research"):
        stub = types.ModuleType(name)
        stub.__path__ = []
        sys.modules.setdefault(name, stub)
    import polars as pl
    from app.backtest.fundamentals import attach_fundamental_factors

    scenario, companies = load()
    rows = []
    for symbol, reports in companies.items():
        for report in reports:
            bps = report["values"].get("bps")
            if bps is None:
                # TSP 的快照里 bps 是上游给的列; 上游没给的, TSP 不推算 (这里推算并标 derived), 对拍时照它留空.
                pass
            rows.append({"symbol": symbol, "announce_date": report["announceDate"], "period_end": report["periodEnd"], "bps": bps})
    columns = ["roe", "gross_margin", "net_margin", "revenue_yoy", "net_income_yoy", "debt_to_asset_ratio"]
    snapshot = (
        pl.DataFrame(rows, schema={"symbol": pl.Utf8, "announce_date": pl.Utf8, "period_end": pl.Utf8, "bps": pl.Float64})
        .with_columns([pl.lit(None, dtype=pl.Float64).alias(name) for name in columns])
        .with_columns(pl.col("announce_date").str.to_date().alias("_announce"))
        .sort(["symbol", "_announce"])
    )
    cases = [case for case in scenario["cases"] if case["date"] is not None and case["price"] is not None]
    panel = (
        pl.DataFrame(
            [{"symbol": c["symbol"], "date": c["date"], "close": c["price"]} for c in cases],
            schema={"symbol": pl.Utf8, "date": pl.Utf8, "close": pl.Float64},
        )
        .with_columns(pl.col("date").str.to_date())
        .with_row_index("case")
        .sort(["symbol", "date"])
    )
    joined = attach_fundamental_factors(panel, snapshot, ["pb_latest"]).sort("case")
    same, differ = 0, []
    for case, theirs in zip(cases, joined["pb_latest"].to_list()):
        ours = reading(companies[case["symbol"]], case["price"], case["date"])["cells"]["pb"]
        if ours.get("derived"):
            differ.append((case, theirs, ours["value"], "ours derived BPS from equity / shares; TSP has no upstream bps"))
        elif ours["value"] == theirs or (ours["value"] is None and theirs is None):
            same += 1
        else:
            differ.append((case, theirs, ours["value"], ours.get("reason")))
    print(f"PB vs TSP attach_fundamental_factors: {same} identical, {len(differ)} different")
    for case, theirs, ours, why in differ:
        print(f"  {case['symbol']} {case['date']} price={case['price']}: TSP={theirs} ours={ours} ({why})")


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--tsp":
        check_tsp(sys.argv[2])
        return
    scenario, companies = load()
    vectors = {
        "generator": "packages/market/scripts/cn_fin_reading_reference.py",
        "companies": scenario["companies"],
        "cases": [
            {**case, "reading": reading(companies[case["symbol"]], case["price"], case["date"])}
            for case in scenario["cases"]
        ],
    }
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
