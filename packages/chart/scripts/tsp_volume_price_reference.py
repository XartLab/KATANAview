# SPDX-License-Identifier: AGPL-3.0-only
"""量价副图金样例的生成器 (#2709): 用 TSP 自己的 compute_indicators 把 fixtures/tsp-volume-price.json 的 expected 真跑出来.

TSP 是 shy3130/tick-stock-panel (MIT). 只跑它的口径, 不拷它的代码进仓库: 本脚本从 --tsp 给的检出里 import
backend/app/indicators/pipeline.py, 把它 import 的其它模块 (数据目录, 行情时钟等) 换成空壳, 再按每个 case 的
today / elapsed 替它的 market_time 定好「今天」与已交易分钟.

用法 (在仓库根目录; 要 polars, 金样例当时用的是 2.2.0):
    python3 packages/chart/scripts/tsp_volume_price_reference.py --tsp <tick-stock-panel 检出> [--check]
读 packages/chart/src/studies/fixtures/tsp-volume-price.json 各 case 的 bars, 重写各 case 的 expected
(写完跑 `pnpm exec vp check --fix <该文件>` 排回仓库格式); --check 只比不写, 对不上退出码 1.

金样例最初由 tick-stock-panel@51f0929 跑出 (#2709 的一次性脚本); 2026-12-09 用本脚本在 tick-stock-panel@ef7a9c9
(polars 2.2.0) 上重跑, 逐位一致.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import math
import sys
import types
from datetime import date
from pathlib import Path

FIXTURE = Path(__file__).resolve().parent.parent / "src" / "studies" / "fixtures" / "tsp-volume-price.json"
NEEDED = {"amplitude", "vol_ma5", "vol_ma10", "vol_ratio_5d"}
COLUMNS = {"amplitude": "amplitude", "volMa5": "vol_ma5", "volMa10": "vol_ma10", "volRatio": "vol_ratio_5d"}


class _Stub(types.ModuleType):
    """pipeline.py 顶部 import 的模块只要能 import; compute_indicators 用不到它们."""

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        return None


def load_pipeline(tsp: Path):
    clock = types.ModuleType("app.market_time")
    clock.today = date(1970, 1, 1)
    clock.elapsed = 240.0
    clock.cn_today = lambda: clock.today
    clock.trading_minutes_elapsed = lambda: clock.elapsed
    for name in [
        "tivelo_data", "tivelo_data.legacy", "tivelo_data.legacy.frame",
        "app", "app.config", "app.enriched_generation", "app.parquet", "app.price_limits", "app.share_capital",
    ]:
        sys.modules[name] = _Stub(name)
    sys.modules["app.market_time"] = clock
    path = tsp / "backend" / "app" / "indicators" / "pipeline.py"
    spec = importlib.util.spec_from_file_location("tsp_pipeline", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module, clock


def run_case(pipeline, clock, case):
    import polars as pl

    clock.today = date.fromisoformat(case.get("today", "1970-01-01"))
    clock.elapsed = float(case.get("elapsed", 240.0))
    frame = pl.DataFrame(
        [{"symbol": "X", **bar, "date": date.fromisoformat(bar["date"])} for bar in case["bars"]]
    )
    out = pipeline.compute_indicators(frame, NEEDED)
    expected, non_finite = {}, {}
    for key, column in COLUMNS.items():
        values = []
        for index, value in enumerate(out[column].to_list()):
            if value is not None and not math.isfinite(value):
                non_finite.setdefault(key, {})[str(index)] = "nan" if math.isnan(value) else "inf"
                value = None
            values.append(value)
        expected[key] = values
    if non_finite:
        expected["nonFinite"] = non_finite
    return expected


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tsp", type=Path, required=True, help="tick-stock-panel 的检出目录")
    parser.add_argument("--check", action="store_true", help="只比不写")
    args = parser.parse_args()
    pipeline, clock = load_pipeline(args.tsp)
    golden = json.loads(FIXTURE.read_text(encoding="utf-8"))
    differ = []
    for case in golden["cases"]:
        expected = run_case(pipeline, clock, case)
        if expected != case["expected"]:
            differ.append(case["name"])
        case["expected"] = expected
    if args.check:
        print("对不上: " + ", ".join(differ) if differ else f"{len(golden['cases'])} 个 case 全部一致")
        sys.exit(1 if differ else 0)
    FIXTURE.write_text(json.dumps(golden, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
