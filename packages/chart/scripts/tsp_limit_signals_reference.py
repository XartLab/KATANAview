# SPDX-License-Identifier: AGPL-3.0-only
"""涨跌停标记金样例的生成器 (#2842): 用 TSP 自己的 compute_limit_signals 把 fixtures/tsp-limit-signals.json 的 expected 真跑出来.

TSP 是 shy3130/tick-stock-panel (MIT). 只跑它的口径, 不拷它的代码进仓库: 本脚本从 --tsp 给的检出里 import
backend/app/price_limits.py (涨跌幅规则, 原样用) 与 backend/app/indicators/pipeline.py (判定价与连板数), 把 pipeline 顶部 import 的
其它模块 (数据目录, 股本, 自定义信号等) 换成空壳; 涨停 / 跌停 / 炸板 / 跌停翘板几个信号照 TSP 的定义在判定价上算:
- 涨停、跌停、炸板: backend/app/strategy/signal_seeds.py 的 limit_up / limit_down / broken_limit_up 三条种子 (原样 import 它的条件来算);
- 跌停翘板: 取 TSP 图表的口径 frontend/src/lib/daily-candle-events.ts:26-29 (最低 <= 跌停判定价且收盘 > 跌停判定价),
  不取种子里多的「收 > 开」, 跟炸板对称;
- 地天板、天地板 TSP 没有单列, 在它的判定价上推: 涨停且最低 <= 跌停判定价是地天板, 跌停且最高 >= 涨停判定价是天地板.
percent 是 TSP 这一天用的涨跌幅 (price_limits.price_limit_pct × 100, 上市初期窗口里按 is_no_limit_day 记 null), 给图表的单测当规则表用.

用法 (在仓库根目录; 要 polars, 金样例用的是 2.2.0):
    python3 packages/chart/scripts/tsp_limit_signals_reference.py --tsp <tick-stock-panel 检出> [--check]
读 packages/chart/src/studies/fixtures/tsp-limit-signals.json 各 case 的 instrument 与 bars, 重写各 case 的 expected
(写完跑 `pnpm exec vp check --fix <该文件>` 排回仓库格式); --check 只比不写, 对不上退出码 1.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import types
from datetime import date
from pathlib import Path

FIXTURE = Path(__file__).resolve().parent.parent / "src" / "studies" / "fixtures" / "tsp-limit-signals.json"
NEEDED = {"limit_up_price", "limit_down_price", "consecutive_limit_ups", "consecutive_limit_downs"}


class _Stub(types.ModuleType):
    """pipeline.py 顶部 import 的模块只要能 import; compute_limit_signals 在这几列上用不到它们."""

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        return None


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def load_tsp(tsp: Path):
    for name in [
        "tivelo_data", "tivelo_data.legacy", "tivelo_data.legacy.frame",
        "app", "app.config", "app.enriched_generation", "app.parquet", "app.share_capital", "app.market_time",
    ]:
        sys.modules[name] = _Stub(name)
    # 自定义信号在本脚本里照种子自己算 (见文件头), pipeline 末尾的注入换成原样返回.
    strategy = _Stub("app.strategy")
    signals = types.ModuleType("app.strategy.custom_signals")
    signals.inject = lambda df, exprs, needed=None: df
    signals.expression_dependencies = lambda exprs: {name: frozenset() for name in exprs}
    strategy.custom_signals = signals
    sys.modules["app.strategy"] = strategy
    sys.modules["app.strategy.custom_signals"] = signals
    app = tsp / "backend" / "app"
    limits = _load("app.price_limits", app / "price_limits.py")
    seeds = _load("tsp_signal_seeds", app / "strategy" / "signal_seeds.py")
    pipeline = _load("tsp_pipeline", app / "indicators" / "pipeline.py")
    pipeline._custom_signal_exprs = {}
    return pipeline, limits, {seed["id"]: seed for seed in seeds.SEED_SIGNALS}


_OPS = {">": lambda a, b: a > b, ">=": lambda a, b: a >= b, "<": lambda a, b: a < b, "<=": lambda a, b: a <= b}


def seed_hit(seed: dict, row: dict) -> bool:
    """种子信号的条件 (同一天, 不带日期偏移) 全部成立; 用到的字段是 null 时不成立 (TSP 下游按未命中处理)."""
    for cond in seed["conditions"]:
        assert cond["leftDays"] == 0 and cond["rightDays"] == 0
        left = row[cond["left"]]
        right = cond["right"]
        right = row[right[len("field:"):]] if right.startswith("field:") else float(right)
        if left is None or right is None or not _OPS[cond["op"]](left, right):
            return False
    return True


def run_case(pipeline, limits, seeds, case):
    import polars as pl

    inst = case["instrument"]
    rows = [
        {
            "symbol": inst["tsp"],
            "date": date.fromisoformat(bar["date"]),
            "open": bar["open"], "high": bar["high"], "low": bar["low"], "close": bar["close"],
            "raw_close": bar["close"], "raw_high": bar["high"], "raw_low": bar["low"],
            "change_pct": None, "vol_ratio_5d": None,
        }
        for bar in case["bars"]
    ]
    frame = pl.DataFrame(rows, schema_overrides={"change_pct": pl.Float64, "vol_ratio_5d": pl.Float64})
    instruments = pl.DataFrame([{"symbol": inst["tsp"], "name": inst["name"], "listing_date": inst["listedOn"]}])
    out = pipeline.compute_limit_signals(frame, instruments, needed=set(NEEDED)).sort("date").to_dicts()
    listing = date.fromisoformat(inst["listedOn"])
    risk = limits.is_risk_warning_name(inst["name"])
    expected = []
    for rank, (row, bar) in enumerate(zip(out, case["bars"], strict=True), start=1):
        day = row["date"]
        no_limit = limits.is_no_limit_day(inst["tsp"], listing, day, day_rank=rank)
        percent = None if no_limit else round(limits.price_limit_pct(inst["tsp"], day, is_risk_warning=risk) * 100, 6)
        up_price, down_price = row["limit_up_price"], row["limit_down_price"]
        limit_up = seed_hit(seeds["limit_up"], row)
        limit_down = seed_hit(seeds["limit_down"], row)
        recovery = (
            down_price is not None and row["raw_low"] > 0 and row["raw_low"] <= down_price and row["raw_close"] > down_price
        )
        expected.append({
            "date": bar["date"],
            "percent": percent,
            "limitUpPrice": None if up_price is None else round(up_price, 6),
            "limitDownPrice": None if down_price is None else round(down_price, 6),
            "ups": row["consecutive_limit_ups"],
            "downs": row["consecutive_limit_downs"],
            "limitUp": limit_up,
            "limitDown": limit_down,
            "broken": seed_hit(seeds["broken_limit_up"], row),
            "recovery": recovery,
            "floorToCeiling": limit_up and down_price is not None and row["raw_low"] <= down_price,
            "ceilingToFloor": limit_down and up_price is not None and row["raw_high"] >= up_price,
        })
    return expected


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tsp", type=Path, required=True, help="tick-stock-panel 的检出目录")
    parser.add_argument("--check", action="store_true", help="只比不写")
    args = parser.parse_args()
    pipeline, limits, seeds = load_tsp(args.tsp)
    golden = json.loads(FIXTURE.read_text(encoding="utf-8"))
    differ = []
    for case in golden["cases"]:
        expected = run_case(pipeline, limits, seeds, case)
        if expected != case["expected"]:
            differ.append(case["name"])
        case["expected"] = expected
    if args.check:
        print("对不上: " + ", ".join(differ) if differ else f"{len(golden['cases'])} 个 case 全部一致")
        sys.exit(1 if differ else 0)
    FIXTURE.write_text(json.dumps(golden, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
