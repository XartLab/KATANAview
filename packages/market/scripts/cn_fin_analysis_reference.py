# SPDX-License-Identifier: AGPL-3.0-only
"""cn-fin-analysis 的参考实现 (#3009, TSP C06): 照同一口径另写一份, 跑出金样例, TS 实现 (src/cn-fin-analysis.ts) 逐位对上.

为什么不直接跑 TSP: TSP (shy3130/tick-stock-panel@2fcd397, MIT, 2026-12-23 读) 的后端依赖 polars, 本机没有;
它的 AI 财务分析 (backend/app/services/financial_analyzer.py) 也不算单季、同比、环比, 数由模型自己抄. 所以按公式独立写:
- 点时、单季、同比、核心指标: 复用 cn_financials_reference.py (#2756 的参考实现, 已和 TS 逐位对上).
- 环比只对单季: (本季单季 - 上一季单季) / 上一季单季, 一季报的上一季是去年四季度; 基数 <= 0 写空并给原因.
  时点科目 (资产负债表, 股本, 每股净资产) 的环比是期末对上一季末.
- 风险警示: TSP backend/app/price_limits.py 的 is_risk_warning_name 是「名称含 ST」; 我们只认简称开头 (S)ST / (S)*ST,
  名字中间的字母不算 (金样例里的 BEST科技, 退市ST 两例跟 TSP 有意不同).
- 北交所: TSP backend/app/services/ext_data.py 的 normalize_symbol 兜底把非 6 开头的 6 位代码当深市; 我们按代码段认 (4, 8, 920 开头是北交所).
- 覆盖说明: 最新一期往回 window 个季末, 看得到的, 中间缺的, 早于最早一期的个数; 法定应披露期同 cn_fin_reading_reference.py.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_fin_analysis_reference.py
读 packages/market/scripts/cn-fin-analysis-scenario.json, 写 packages/market/src/cn-fin-analysis.vectors.json.
只用标准库; 浮点运算的先后次序跟 TS 一致 (同是 IEEE 754 双精度), 所以能逐位比.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from cn_financials_reference import core_metrics, ratio, single_quarter, visible  # noqa: E402

SCENARIO = HERE / "cn-fin-analysis-scenario.json"
VECTORS = HERE.parent / "src" / "cn-fin-analysis.vectors.json"

FLOW = {
    "revenue", "operatingCost", "sellingExpense", "adminExpense", "rdExpense", "financeExpense",
    "operatingProfit", "totalProfit", "incomeTax", "netIncome", "netIncomeParent", "netIncomeDeducted",
    "operatingCashFlow", "investingCashFlow", "financingCashFlow", "capex", "netCashChange", "eps",
}
BALANCE = {
    "totalAssets", "currentAssets", "cash", "receivables", "inventory", "totalLiabilities",
    "currentLiabilities", "equityParent", "totalEquity",
}
SHARES = {"totalShares", "floatShares"}
VALUE_FIELDS = FLOW | BALANCE | SHARES | {"bps", "roe"}
TYPES = {"03-31": "q1", "06-30": "h1", "09-30": "q3", "12-31": "annual"}
PREVIOUS = {"06-30": "03-31", "09-30": "06-30", "12-31": "09-30"}


def is_point(field):
    return field in BALANCE or field in SHARES or field == "bps"


def kind_of_field(field):
    if field == "roe":
        return "ratio"
    if field in ("eps", "bps"):
        return "perShare"
    if field in SHARES:
        return "shares"
    return "money"


def kind_of_metric(metric):
    if metric in ("eps", "bps"):
        return "perShare"
    if metric == "cashToProfit":
        return "times"
    return "ratio"


def source(report):
    return {
        "periodEnd": report["periodEnd"],
        "announceDate": report["announceDate"],
        "revised": report["revised"],
        "reportType": TYPES[report["periodEnd"][5:]],
    }


def last_year(period):
    return str(int(period[:4]) - 1).zfill(4) + period[4:]


def previous_period(period):
    md = period[5:]
    return None if md == "03-31" else period[:4] + "-" + PREVIOUS[md]


def previous_quarter(period):
    md = period[5:]
    return str(int(period[:4]) - 1).zfill(4) + "-12-31" if md == "03-31" else previous_period(period)


def find(reports, period):
    return next((item for item in reports if item["periodEnd"] == period), None)


def change(current, base):
    """同 cn-financials 的 yoy: (本期 - 基期) / 基期, 基期 <= 0 不算."""
    if current is None or base is None:
        return {"value": None, "reason": "missing"}
    return ratio(current - base, base)


def metric_part(metric):
    out = {"value": metric["value"]}
    if "reason" in metric:
        out["reason"] = metric["reason"]
    if metric.get("derived"):
        out["derived"] = True
    return out


def fact(cumulative, quarter, ref):
    if "metric" in ref:
        name = ref["metric"]
        kind = kind_of_metric(name)
        basis = "point" if name in ("debtRatio", "bps") else "cumulative"
        is_change = name in ("revenueYoy", "netIncomeParentYoy")
        report = find(cumulative, ref["period"])
        if report is None:
            return {"value": None, "reason": "noPeriod", "kind": kind, "basis": basis, "change": is_change, "sources": []}
        base = find(cumulative, last_year(report["periodEnd"])) if is_change else None
        out = metric_part(core_metrics(cumulative, report)[name])
        out.update({"kind": kind, "basis": basis, "change": is_change,
                    "sources": [source(r) for r in [report] + ([base] if base else [])]})
        return out
    field, period = ref["field"], ref["period"]
    measure = ref.get("measure", "value")
    point = is_point(field)
    # roe 是累计口径的比率: 不分单季, 一律按累计.
    if point:
        basis = "point"
    elif field not in FLOW:
        basis = "cumulative"
    else:
        basis = "quarter" if measure == "qoq" else ref.get("basis", "cumulative")
    is_change = measure != "value"
    kind = "ratio" if is_change else kind_of_field(field)
    head = {"kind": kind, "basis": basis, "change": is_change}
    if field not in VALUE_FIELDS:
        return {"value": None, "reason": "unknownField", **head, "sources": []}
    quarterly = basis == "quarter" and field in FLOW
    reports = quarter if quarterly else cumulative
    report = find(reports, period)
    if report is None:
        return {"value": None, "reason": "noPeriod", **head, "sources": []}
    if measure == "value":
        value = report["values"].get(field)
        if value is not None and field == "roe":
            value = value / 100
        before = None
        if quarterly:
            prev = previous_period(period)
            before = find(cumulative, prev) if prev else None
        sources = [source(r) for r in [report] + ([before] if before else [])]
        if value is not None:
            return {"value": value, **head, "sources": sources}
        reason = "missingPrevious" if quarterly and report.get("missingPrevious") else "missing"
        return {"value": None, "reason": reason, **head, "sources": sources}
    base_end = last_year(period) if measure == "yoy" else previous_quarter(period)
    base = find(reports, base_end)
    # 单季是两份累计相减: 本期与基期各自的同年上一期累计也记下 (去重, 按 本期, 本期的上一期, 基期, 基期的上一期).
    if quarterly:
        def prev_of(end):
            prev = previous_period(end)
            return find(cumulative, prev) if prev else None
        used = [report, prev_of(period), base, prev_of(base["periodEnd"]) if base else None]
    else:
        used = [report, base]
    seen = {}
    for item in used:
        if item is not None and item["periodEnd"] not in seen:
            seen[item["periodEnd"]] = item
    sources = [source(r) for r in seen.values()]
    if quarterly and (report.get("missingPrevious") or (base is not None and base.get("missingPrevious"))):
        return {"value": None, "reason": "missingPrevious", **head, "sources": sources}
    current = report["values"].get(field)
    before = None if base is None else base["values"].get(field)
    out = metric_part(change(current, before))
    out.update(head)
    out["sources"] = sources
    return out


def due_period(date):
    year, md = int(date[:4]), date[5:]
    if md > "10-31":
        return f"{year}-09-30"
    if md > "08-31":
        return f"{year}-06-30"
    if md > "04-30":
        return f"{year}-03-31"
    return f"{str(year - 1).zfill(4)}-09-30"


def coverage(cumulative, date, window):
    by_type = {"q1": 0, "h1": 0, "q3": 0, "annual": 0}
    for report in cumulative:
        by_type[TYPES[report["periodEnd"][5:]]] += 1
    due = None if date is None else due_period(date)
    if not cumulative:
        return {"latest": None, "present": [], "missing": [], "before": 0, "total": 0, "byType": by_type, "due": due, "stale": False}
    latest = cumulative[0]
    earliest = cumulative[-1]["periodEnd"]
    expected = []
    end = latest["periodEnd"]
    while end is not None and len(expected) < window:
        expected.append(end)
        end = previous_quarter(end)
    present, missing, before = [], [], 0
    for period in expected:
        report = find(cumulative, period)
        if report is not None:
            present.append(source(report))
        elif period < earliest:
            before += 1
        else:
            missing.append(period)
    return {
        "latest": source(latest), "present": present, "missing": missing, "before": before,
        "total": len(cumulative), "byType": by_type, "due": due,
        "stale": due is not None and latest["periodEnd"] < due,
    }


def risk(name):
    text = (name or "").strip().upper()
    if re.match(r"S?\*ST", text):
        return "delist_risk"
    if re.match(r"S?ST", text):
        return "st"
    return None


VENUE_WORD = {"SH": "XSHG", "SS": "XSHG", "XSHG": "XSHG", "SZ": "XSHE", "XSHE": "XSHE", "BJ": "BJSE", "BJSE": "BJSE"}


def venue_of_code(code):
    if not re.fullmatch(r"\d{6}", code):
        return None
    if re.match(r"(6|5[168]|900)", code):
        return "XSHG"
    if re.match(r"(0|3|159|200)", code):
        return "XSHE"
    if re.match(r"(4|8|920)", code):
        return "BJSE"
    return None


def ref_of(text):
    upper = text.strip().upper()
    m = re.fullmatch(r"(SH|SZ|BJ)[.:]?(\d{6})", upper)
    if m:
        return f"{m.group(2)}.{VENUE_WORD[m.group(1)]}"
    m = re.fullmatch(r"(\d{6})\.(SH|SS|SZ|BJ|XSHG|XSHE|BJSE)", upper)
    if m:
        return f"{m.group(1)}.{VENUE_WORD[m.group(2)]}"
    venue = venue_of_code(upper)
    return f"{upper}.{venue}" if venue else None


def board_of(venue, code):
    if venue == "BJSE":
        return "bse"
    number = int(code)
    if venue == "XSHG":
        if re.match(r"(600|601|603|605)", code):
            return "main"
        if re.match(r"(688|689)", code):
            return "star"
    if venue == "XSHE":
        if 1 <= number <= 4999:
            return "main"
        if 300000 <= number <= 309799:
            return "chinext"
    return None


def security(text):
    ref = ref_of(text)
    if ref is None:
        return None
    code, venue = ref.split(".")
    return {"ref": ref, "venue": venue, "board": board_of(venue, code)}


def main():
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    reports = [{**report, "symbol": scenario["symbol"]} for report in scenario["reports"]]
    cases = []
    for date in scenario["dates"]:
        cumulative = visible(reports, date)
        quarter = single_quarter(cumulative)
        cases.append({
            "date": date,
            "facts": [fact(cumulative, quarter, ref) for ref in scenario["facts"]],
            "coverage": {str(window): coverage(cumulative, date, window) for window in scenario["windows"]},
        })
    vectors = {
        "generator": "packages/market/scripts/cn_fin_analysis_reference.py",
        "symbol": scenario["symbol"],
        "reports": scenario["reports"],
        "facts": scenario["facts"],
        "cases": cases,
        "risk": [{"name": name, "risk": risk(name)} for name in scenario["names"]],
        "codes": [{"text": text, "security": security(text)} for text in scenario["codes"]],
    }
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
