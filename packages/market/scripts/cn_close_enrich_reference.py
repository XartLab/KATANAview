# SPDX-License-Identifier: AGPL-3.0-only
"""盘后增强表的金样例生成（#2998）：输入是这里按固定公式造的日线，期望值由 tick-stock-panel（MIT）的原函数跑出来，没有手改。

用法：python3 -I cn_close_enrich_reference.py <tick-stock-panel 根目录> <输出 JSON>（要 polars 1.44，同 TSP 的 pyproject）。
只取 TSP backend/app/indicators/pipeline.py 里的 _ema_alpha、_INDICATOR_DEPS、_ALL_INDICATOR_COLS、_resolve_needed、compute_indicators
这几个定义，按源码原样执行（整份模块要连它的数据仓库，起不来）；compute_indicators 只在量比一列碰 app.market_time，
这里给一个桩：今天是 2000-01-01、已交易 0 分钟，所以输入里的日子都不是「今天」，量比按盘后口径（当日量 ÷ 前 5 日均量）算。
"""
import ast
import json
import math
import sys
import types
from datetime import date, timedelta
from pathlib import Path

import polars as pl

TSP_COMMIT = "2fcd397"
WANTED = {"_ema_alpha", "_INDICATOR_DEPS", "_ALL_INDICATOR_COLS", "_resolve_needed", "compute_indicators"}


def load_tsp(root: Path) -> types.SimpleNamespace:
    stub = types.ModuleType("app.market_time")
    stub.cn_today = lambda: date(2000, 1, 1)
    stub.trading_minutes_elapsed = lambda: 0
    sys.modules["app"] = types.ModuleType("app")
    sys.modules["app.market_time"] = stub
    source = (root / "backend/app/indicators/pipeline.py").read_text("utf-8")
    tree = ast.parse(source)
    keep = []
    for node in tree.body:
        names = set()
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)):
            names = {node.name}
        elif isinstance(node, ast.Assign):
            names = {t.id for t in node.targets if isinstance(t, ast.Name)}
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names = {node.target.id}
        if names & WANTED:
            keep.append(node)
    module = ast.Module(body=keep, type_ignores=[])
    scope = {"pl": pl, "__name__": "tsp_pipeline", "annotations": None}
    exec(compile(module, "pipeline.py", "exec"), scope)  # noqa: S102
    missing = WANTED - set(scope)
    if missing:
        raise SystemExit(f"TSP 源码里没找到 {missing}")
    return types.SimpleNamespace(**scope)


def lcg(seed: int):
    state = seed
    while True:
        state = (state * 1103515245 + 12345) % 2**31
        yield state / 2**31


def walk(symbol: str, days: int, seed: int, flat_from: int | None = None) -> list[dict]:
    """收盘随机游走（每天 ±3% 以内），开高低围着收盘；flat_from 起连续 12 天一字（开高低收相等、量 0 以外的正数）。"""
    rand = lcg(seed)
    rows = []
    close = 10.0
    start = date(2026, 1, 5)
    for i in range(days):
        prev = close
        if flat_from is not None and flat_from <= i < flat_from + 12:
            o = h = l = c = round(prev, 2)
        else:
            c = round(prev * (1 + (next(rand) - 0.5) * 0.06), 2)
            o = round(prev * (1 + (next(rand) - 0.5) * 0.02), 2)
            h = round(max(o, c) * (1 + next(rand) * 0.015), 2)
            l = round(min(o, c) * (1 - next(rand) * 0.015), 2)
        close = c
        volume = float(int(100_000 + next(rand) * 900_000))
        rows.append({
            "symbol": symbol,
            "date": (start + timedelta(days=i)).isoformat(),
            "open": o, "high": h, "low": l, "close": c, "volume": volume,
        })
    return rows


def clean(value):
    if value is None:
        return None
    if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
        return str(value)
    return value


def main() -> None:
    root, out = Path(sys.argv[1]), Path(sys.argv[2])
    tsp = load_tsp(root)
    series = [
        ("长序列", walk("600001", 130, 7)),
        ("不够 60 根", walk("000002", 40, 11)),
        ("中间一字（KDJ 区间为 0、RSI 无跌）", walk("300003", 90, 23, flat_from=30)),
    ]
    columns = sorted(c for c in tsp._ALL_INDICATOR_COLS if not c.startswith("_"))
    cases = []
    for name, rows in series:
        frame = pl.DataFrame(rows).with_columns(pl.col("date").str.to_date())
        result = tsp.compute_indicators(frame)
        expect = {col: [clean(v) for v in result[col].to_list()] for col in columns}
        cases.append({
            "name": name,
            "bars": [[r["date"], r["open"], r["high"], r["low"], r["close"], r["volume"]] for r in rows],
            "expect": expect,
        })
    payload = {
        "$comment": [
            "盘后增强表的金样例（#2998）：bars 是 [日期, 开, 高, 低, 收, 量]，已是复权后的价（TSP 先复权再算指标）。",
            f"期望值是 tick-stock-panel（MIT）提交 {TSP_COMMIT} 的 backend/app/indicators/pipeline.py compute_indicators 原函数跑出来的（polars {pl.__version__}），没有手改。",
            "生成：python3 -I packages/market/scripts/cn_close_enrich_reference.py <tick-stock-panel> packages/market/src/cn-close-enrich.golden.json。",
            "null 是空值（窗口不够）；\"nan\" / \"inf\" 是 JSON 装不下的浮点数。",
        ],
        "tsp": TSP_COMMIT,
        "columns": columns,
        "cases": cases,
    }
    out.write_text(json.dumps(payload, ensure_ascii=False) + "\n", "utf-8")


if __name__ == "__main__":
    main()
