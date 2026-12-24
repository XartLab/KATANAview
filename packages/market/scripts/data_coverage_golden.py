# SPDX-License-Identifier: AGPL-3.0-only
"""#2859 的金样例：用 tick-stock-panel（MIT）636be1b（2026-12-23 读）的 backend/app/custom/assistant/tools.py 里
_biz_days_behind、_coverage_section、_partition_dates、_symbol_coverage、_check_data_coverage 原样跑出期望值。
初版用 4f4cc5d（2026-12-15）跑；636be1b 里这几个函数的判定没变，重跑逐条相同。

用法（在仓库根目录，要 polars 1.44.1）：
    python3 -I packages/market/scripts/data_coverage_golden.py <tick-stock-panel 目录> packages/market/src/data-coverage.golden.json
只把这几个函数（与 _clean_value、_validate_symbol、_SYMBOL_RE）按源码原样从 tools.py 取出来执行，不导入 app 包；
它们在函数里 import 的 app.services.financial_sync / pipeline_jobs 换成桩（只给数据，不改判定），cn_today 换成固定日。
"""
from __future__ import annotations

import ast
import json
import sys
import tempfile
import types
from datetime import date, timedelta
from pathlib import Path

import polars as pl

TSP, OUT = Path(sys.argv[1]), Path(sys.argv[2])
SOURCE = (TSP / "backend/app/custom/assistant/tools.py").read_text(encoding="utf-8")
WANTED = {"_biz_days_behind", "_coverage_section", "_partition_dates", "_symbol_coverage",
          "_check_data_coverage", "_clean_value", "_validate_symbol"}
tree = ast.parse(SOURCE)
nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in WANTED]
nodes += [n for n in tree.body if isinstance(n, ast.Assign) and any(
    isinstance(t, ast.Name) and t.id == "_SYMBOL_RE" for t in n.targets)]
assert {n.name for n in nodes if isinstance(n, ast.FunctionDef)} == WANTED, "tools.py 里少了函数"

TODAY = {"value": date(2026, 10, 9)}
FINANCIAL: dict[str, pl.DataFrame | None] = {}


def install_stubs() -> None:
    app = types.ModuleType("app")
    services = types.ModuleType("app.services")
    fin = types.ModuleType("app.services.financial_sync")
    fin.FINANCIAL_TABLES = ("metrics", "income", "balance_sheet", "cash_flow", "shares")  # financial_sync.py:26 原值
    fin.get_financial_df = lambda data_dir, table: FINANCIAL.get(table)
    jobs = types.ModuleType("app.services.pipeline_jobs")
    jobs.job_store = types.SimpleNamespace(reap_stale=lambda: None, active_id=lambda: None, get=lambda _id: None)
    sys.modules.update({"app": app, "app.services": services, "app.services.financial_sync": fin,
                        "app.services.pipeline_jobs": jobs})


install_stubs()
import math  # noqa: E402
import re  # noqa: E402
from typing import Any  # noqa: E402

namespace: dict = {"__name__": "tsp_tools", "date": date, "timedelta": timedelta, "Path": Path, "pl": pl,
                   "math": math, "re": re, "Any": Any, "datetime": __import__("datetime").datetime,
                   "cn_today": lambda: TODAY["value"], "ToolContext": object}
module = ast.Module(body=nodes, type_ignores=[])
exec(compile(module, "tools.py", "exec"), namespace)  # noqa: S102
biz_days_behind = namespace["_biz_days_behind"]
coverage_section = namespace["_coverage_section"]
symbol_coverage = namespace["_symbol_coverage"]
check_data_coverage = namespace["_check_data_coverage"]

out: dict = {
    "$comment": [
        "#2859 单标的停更、全市场停在哪、增强表覆盖的金样例：期望值是 tick-stock-panel（MIT）提交 636be1b 的",
        "backend/app/custom/assistant/tools.py 里 _biz_days_behind、_coverage_section、_symbol_coverage、_check_data_coverage 跑出来的，没有手改。",
        "生成：python3 -I packages/market/scripts/data_coverage_golden.py <tick-stock-panel> <本文件>（polars 1.44.1）；脚本按源码原样取出这几个函数执行，",
        "函数里 import 的 financial_sync.get_financial_df、pipeline_jobs.job_store 换成只给数据的桩，cn_today 换成每条的 today；",
        "_check_data_coverage 读的 date=YYYY-MM-DD 分区目录写在临时目录里。TSP 按周一到周五近似交易日，所以测试对它时给周一到周五的日历。",
    ],
    "tsp": "636be1b",
}

# ---- _biz_days_behind：最新日之后、到今天（含）为止的工作日数
behind_cases = [
    ("同一天", "2026-10-09", "2026-10-09"),
    ("周四的数，周五看", "2026-10-08", "2026-10-09"),
    ("周五的数，周六看", "2026-10-09", "2026-10-10"),
    ("周五的数，周日看", "2026-10-09", "2026-10-11"),
    ("周五的数，周一看", "2026-10-09", "2026-10-12"),
    ("跨国庆（工作日近似会高估）", "2026-09-30", "2026-10-09"),
    ("最新日晚于今天", "2026-10-12", "2026-10-09"),
    ("带时刻的字符串只取前 10 位", "2026-10-07T15:00:00", "2026-10-09"),
    ("没有最新日", None, "2026-10-09"),
    ("日期写坏", "2026-13-40", "2026-10-09"),
    ("跨年", "2025-12-26", "2026-01-05"),
]
out["behind"] = [
    {"name": name, "latest": latest, "today": today,
     "behind": biz_days_behind(latest, date.fromisoformat(today))}
    for name, latest, today in behind_cases
]

# ---- _coverage_section：分区日期列表 → 最早、最晚、天数
section_cases = [
    ("没有分区", []),
    ("一天", ["2026-10-09"]),
    ("几天", ["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-09"]),
]
out["section"] = [{"name": name, "dates": dates, "section": coverage_section(dates)} for name, dates in section_cases]


# ---- _symbol_coverage：近 30 天日 K 的最后一天 vs 全市场最新
class Repo:
    def __init__(self, rows: list[str]):
        self.rows = rows

    def resolve_asset_type(self, symbol: str) -> str:
        return "stock"

    def get_daily_asset(self, asset_type: str, symbol: str, start: date, end: date):
        days = [d for d in self.rows if start.isoformat() <= d <= end.isoformat()]
        if not days:
            return pl.DataFrame()
        return pl.DataFrame({"symbol": [symbol] * len(days), "date": [date.fromisoformat(d) for d in days],
                             "close": [10.0] * len(days)})


symbol_cases = [
    ("跟上了全市场", ["2026-09-30", "2026-10-09"], "2026-10-09", "2026-10-09"),
    ("落后全市场一个交易日", ["2026-09-30", "2026-10-08"], "2026-10-09", "2026-10-09"),
    ("落后几天（国庆前停的）", ["2026-09-29", "2026-09-30"], "2026-10-09", "2026-10-12"),
    ("比全市场还新", ["2026-10-09", "2026-10-12"], "2026-10-09", "2026-10-12"),
    ("近 30 天一根都没有", ["2026-08-03"], "2026-10-09", "2026-10-12"),
    ("全市场也没有日 K", ["2026-10-09"], None, "2026-10-12"),
]
out["symbol"] = []
for name, rows, market, today in symbol_cases:
    TODAY["value"] = date.fromisoformat(today)
    ctx = types.SimpleNamespace(repo=Repo(rows), data_dir=None)
    got = symbol_coverage(ctx, "600000.SH", market, date.fromisoformat(today))
    out["symbol"].append({"name": name, "rows": rows, "marketLatest": market, "today": today,
                          "latest": got.get("latest_daily"), "missing": got.get("daily_missing")})


# ---- _check_data_coverage：分区目录 + 财务表 → 覆盖与问题
def partitions(root: Path, sub: str, days: list[str]) -> None:
    for d in days:
        (root / sub / f"date={d}").mkdir(parents=True, exist_ok=True)


check_cases = [
    ("日 K 跟上、指标跟上", "2026-10-09", ["2026-09-30", "2026-10-08", "2026-10-09"],
     ["2026-09-30", "2026-10-08", "2026-10-09"], ["2026-10-09"], {"metrics": ["2026-06-30", "2025-12-31"]}),
    ("日 K 停在国庆前", "2026-10-09", ["2026-09-29", "2026-09-30"], ["2026-09-29", "2026-09-30"], [],
     {"income": ["2026-06-30"]}),
    ("指标落后日 K", "2026-10-12", ["2026-10-08", "2026-10-09"], ["2026-10-08"], ["2026-10-09"], {}),
    ("指标还没生成", "2026-10-12", ["2026-10-09"], [], ["2026-10-09"], {"shares": ["2026-03-31"]}),
    ("什么都没有", "2026-10-12", [], [], [], {}),
]
out["check"] = []
for name, today, daily, enriched, minute, fin in check_cases:
    TODAY["value"] = date.fromisoformat(today)
    FINANCIAL.clear()
    for table, periods in fin.items():
        FINANCIAL[table] = pl.DataFrame({"symbol": ["600000.SH"] * len(periods),
                                         "period_end": [date.fromisoformat(p) for p in periods]})
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        partitions(root, "kline_daily", daily)
        partitions(root, "kline_daily_enriched", enriched)
        partitions(root, "kline_minute", minute)
        ctx = types.SimpleNamespace(data_dir=root, repo=None)
        got = check_data_coverage({}, ctx)
    out["check"].append({
        "name": name, "today": today, "daily": daily, "enriched": enriched, "minute": minute, "financials": fin,
        "result": {k: got[k] for k in ("daily", "enriched", "minute", "financials", "issues")},
    })

OUT.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("wrote", OUT)
