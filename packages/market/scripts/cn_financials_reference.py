# SPDX-License-Identifier: AGPL-3.0-only
"""cn-financials 的参考实现 (#2756): 照 TSP 口径另写一份, 跑出金样例, TS 实现 (src/cn-financials.ts) 逐位对上.

口径出处 (shy3130/tick-stock-panel@51f09291, MIT, 2026-12-06 读):
- backend/app/backtest/fundamentals.py: 只在严格晚于公告日的交易日生效 (searchsorted side="right"), 缺值不填 0;
- backend/app/services/financial_sync.py 的 _merge_report_history: 同一报告期以公告日最新的为准
  (我们只在交易日 D 之前已公告的版本里取最新);
- 单季 / 同比 / 核心指标的写法是 #2756 写定的口径 (一季报即单季, 跨年不减; 同比同口径, 分母 <= 0 写空).

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_financials_reference.py
读 packages/market/scripts/cn-financials-scenario.json, 写 packages/market/src/cn-financials.vectors.json.
只用标准库; 浮点运算的先后次序跟 TS 一致 (同是 IEEE 754 双精度), 所以能逐位比.
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-financials-scenario.json"
VECTORS = HERE.parent / "src" / "cn-financials.vectors.json"

# 年初累计的科目 (利润表, 现金流量表, 每股收益); 其余是时点数.
FLOW = {
    "revenue", "operatingCost", "sellingExpense", "adminExpense", "rdExpense", "financeExpense",
    "operatingProfit", "totalProfit", "incomeTax", "netIncome", "netIncomeParent", "netIncomeDeducted",
    "operatingCashFlow", "investingCashFlow", "financingCashFlow", "capex", "netCashChange", "eps",
}
PREVIOUS = {"06-30": "03-31", "09-30": "06-30", "12-31": "09-30"}


def visible(reports, date):
    """交易日 date 看得到的: 每期在 announceDate < date 的版本里取公告最晚的; 同日取更正版, 再取后出现的."""
    best = {}
    for report in reports:
        if date is not None and not report["announceDate"] < date:
            continue
        held = best.get(report["periodEnd"])
        if held is None:
            best[report["periodEnd"]] = report
            continue
        if report["announceDate"] > held["announceDate"]:
            best[report["periodEnd"]] = report
        elif report["announceDate"] == held["announceDate"] and (report["revised"] or not held["revised"]):
            best[report["periodEnd"]] = report
    return [best[end] for end in sorted(best, reverse=True)]


def single_quarter(reports):
    by_end = {report["periodEnd"]: report for report in reports}
    out = []
    for report in reports:
        month_day = report["periodEnd"][5:]
        values = dict(report["values"])
        values["roe"] = None
        if month_day == "03-31":
            out.append({**report, "values": values, "missingPrevious": False})
            continue
        previous = by_end.get(report["periodEnd"][:4] + "-" + PREVIOUS[month_day])
        for name, value in report["values"].items():
            if name in FLOW:
                before = None if previous is None else previous["values"].get(name)
                values[name] = None if value is None or before is None else value - before
        out.append({**report, "values": values, "missingPrevious": previous is None})
    return out


def ratio(numerator, denominator):
    if numerator is None or denominator is None:
        return {"value": None, "reason": "missing"}
    if denominator < 0:
        return {"value": None, "reason": "negativeBase"}
    if denominator == 0:
        return {"value": None, "reason": "zeroBase"}
    return {"value": numerator / denominator}


def yoy(reports, report, name):
    base_end = str(int(report["periodEnd"][:4]) - 1).zfill(4) + report["periodEnd"][4:]
    base = next((item for item in reports if item["periodEnd"] == base_end), None)
    current = report["values"].get(name)
    before = None if base is None else base["values"].get(name)
    if current is None or before is None:
        return {"value": None, "reason": "missing"}
    return ratio(current - before, before)


def derived(metric):
    return metric if metric["value"] is None else {**metric, "derived": True}


def core_metrics(reports, report):
    v = report["values"]
    revenue, cost = v.get("revenue"), v.get("operatingCost")
    eps = {"value": v["eps"]} if v.get("eps") is not None else derived(ratio(v.get("netIncomeParent"), v.get("totalShares")))
    bps = {"value": v["bps"]} if v.get("bps") is not None else derived(ratio(v.get("equityParent"), v.get("totalShares")))
    roe = {"value": v["roe"] / 100} if v.get("roe") is not None else derived(ratio(v.get("netIncomeParent"), v.get("equityParent")))
    return {
        "eps": eps,
        "bps": bps,
        "roe": roe,
        "grossMargin": {"value": None, "reason": "missing"} if revenue is None or cost is None else ratio(revenue - cost, revenue),
        "netMargin": ratio(v.get("netIncome"), revenue),
        "revenueYoy": yoy(reports, report, "revenue"),
        "netIncomeParentYoy": yoy(reports, report, "netIncomeParent"),
        "debtRatio": ratio(v.get("totalLiabilities"), v.get("totalAssets")),
        "cashToProfit": ratio(v.get("operatingCashFlow"), v.get("netIncome")),
    }


def case(reports, date):
    cumulative = visible(reports, date)
    quarter = single_quarter(cumulative)
    return {
        "date": date,
        "visible": [
            {"periodEnd": r["periodEnd"], "announceDate": r["announceDate"], "revised": r["revised"]} for r in cumulative
        ],
        "quarter": {
            r["periodEnd"]: {"values": r["values"], "missingPrevious": r["missingPrevious"]} for r in quarter
        },
        "yoy": {
            r["periodEnd"]: {
                "cumulative": {name: yoy(cumulative, r, name) for name in ("revenue", "netIncomeParent")},
                "quarter": {
                    name: yoy(quarter, q, name) for name in ("revenue", "netIncomeParent")
                },
            }
            for r, q in zip(cumulative, quarter)
        },
        "metrics": {r["periodEnd"]: core_metrics(cumulative, r) for r in cumulative},
    }


def main():
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    reports = [{**report, "symbol": scenario["symbol"]} for report in scenario["reports"]]
    vectors = {
        "generator": "packages/market/scripts/cn_financials_reference.py",
        "symbol": scenario["symbol"],
        "reports": scenario["reports"],
        "cases": [case(reports, date) for date in scenario["dates"]],
    }
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
