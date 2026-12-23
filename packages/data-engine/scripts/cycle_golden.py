# SPDX-License-Identifier: AGPL-3.0-only
"""情绪周期、梯队、主线、轮动、异动边缘的金样例：造一份固定的日线存档，用 tick-stock-panel 自己的函数算出答案。

跑法（要 polars，2026-12-22 用 2.2.0；TSP 是 MIT，检出 2fcd39711319）：
    PYTHONDONTWRITEBYTECODE=1 python3 -B packages/data-engine/scripts/cycle_golden.py <tick-stock-panel 目录>
写出 packages/data-engine/src/cycle.vectors.json：{dates, files（服务 day-bars.ts 的 DayFile）, concept, tsp（答案）}。

答案都由 TSP 的函数算，不抄公式：
- 复权、停牌过滤、涨跌停价、连板连跌：indicators/pipeline.py 的 filter_halt_days、_apply_adj_factor、compute_limit_signals；
- 阶段：services/market_phase.py 的 with_prev_consecutive、ladder_daily_aggs、ladder_promo_aggs、finalize_ladder_row、classify_phase_series；
- 主线：services/market_mainline.py 的 compute_mainline_range（成分映射换成夹具的）；
- 偏离值：pipeline.py 的 attach_deviation_columns；接近度：services/abnormal_moves.py 的 build_overview；
- 轮动：services/rps_rotation.py 的 build_rps_rotation 接 concept_rotation_analyzer.py 的 _compute_rotation_signals；
- 梯队：api/screener.py 的 limit_ladder 是接口函数、要整个应用，这里照它 1314–1332 行的表达式另写。
TSP 的 app.config 要 pydantic-settings，这里只用得到 data_dir，换成占位模块；读成分的 market_overview_builder 同样占位。
"""

import json
import random
import sys
import tempfile
import types
from datetime import date, timedelta
from pathlib import Path

TSP = Path(sys.argv[1]).resolve()
OUT = Path(__file__).resolve().parent.parent / "src" / "cycle.vectors.json"
sys.path[:0] = [str(TSP / "backend"), *(str(p) for p in sorted((TSP / "packages").glob("*/src")))]

DATA = Path(tempfile.mkdtemp())


class Settings:
    data_dir = DATA

    def __getattr__(self, name):
        """别的设置都是并发数、缓存大小这类数字，给 1 就行。"""
        return 1


config = types.ModuleType("app.config")
config.settings = Settings()
sys.modules["app.config"] = config
# rps_rotation 只向它要四个读成分的小函数（下面整个换成夹具的成分），真的模块要拉起 DuckDB 与回测引擎。
overview = types.ModuleType("app.services.market_overview_builder")
overview._dimension_field = overview._dimension_values = overview._read_ext_rows = overview._symbol_keys = None
sys.modules["app.services.market_overview_builder"] = overview
# 自定义信号夹具里没有，原样放行。
signals = types.ModuleType("app.strategy.custom_signals")
signals.load_all = lambda *_: []
signals.build_expressions = signals.expression_dependencies = lambda *_, **__: {}
signals.materialize_factor_columns = signals.inject = lambda df, *_, **__: df
sys.modules["app.strategy.custom_signals"] = signals

import polars as pl  # noqa: E402
from app import price_limits  # noqa: E402
from app.indicators import pipeline  # noqa: E402
from app.services import abnormal_moves, market_mainline, market_phase, rps_rotation  # noqa: E402
from app.services.concept_rotation_analyzer import _compute_rotation_signals  # noqa: E402

DAYS = 45


def calendar():
    day, out = date(2026, 6, 15), []
    while len(out) < DAYS:
        if day.weekday() < 5 and day != date(2026, 6, 19):
            out.append(day)
        day += timedelta(days=1)
    return out


DATES = calendar()

# 每天一个动作，没写的日子走小幅随机：U 收涨停、W 一字涨停、B 炸板、D 跌停、R 翘板、H 停牌、X 十送十（昨收除以 2）后走小幅、XU 除权当天涨停、数字是涨跌幅。
RALLY = 32  # 这一天一大批票首板，晋级率的分母才过 10 家
STOCKS = {
    "600001.SH": ("沪主一字", 10.0, {28: "W", 29: "W", 30: "W", RALLY - 1: "W", RALLY: "U", 33: "U", 34: "U", 35: "B"}),
    "600002.SH": ("沪主除权", 40.0, {30: "X", RALLY: "U", 33: "XU", 34: "U", 40: "U", 41: "U", 42: "U", 44: "U"}),
    "600003.SH": ("ST沪主", 5.0, {10: "U", 11: "U", 12: "U", 13: "B", RALLY: "U", 33: "U", 44: "U"}),
    "600004.SH": ("沪主跌停", 20.0, {20: "D", 21: "D", 22: "R", RALLY: "U", 42: "D", 43: "D", 44: "D"}),
    "000001.SZ": ("深主停牌", 12.0, {24: "U", 25: "U", 26: "H", 27: "H", 28: "U", 29: "U", RALLY: "U", 33: "U", 34: "U"}),
    "000002.SZ": ("深主平淡", 8.0, {RALLY: "U", 43: "U", 44: "B"}),
    "000003.SZ": ("*ST深主", 3.0, {5: "D", 6: "D", 7: "D", 8: "R", RALLY: "U", 43: "U"}),
    "300001.SZ": ("创业涨停", 30.0, {RALLY: "U", 33: "U", 41: "U", 43: 0.09, 44: 0.08}),
    "300002.SZ": ("创业炸板", 15.0, {15: "B", RALLY: "B", 44: "U"}),
    "301001.SZ": ("创业新股", 60.0, {}),
    "688001.SH": ("科创涨停", 50.0, {RALLY: "U", 33: "U", 34: "D", 42: 0.11, 43: 0.1, 44: 0.12}),
    "688002.SH": ("科创跌停", 25.0, {RALLY: "U", 43: -0.12, 44: "D"}),
    "920001.BJ": ("北证涨停", 9.0, {RALLY: "U", 42: 0.15, 43: 0.14, 44: 0.12}),
    "920002.BJ": ("北证平淡", 7.0, {RALLY: "U"}),
    "601001.SH": ("沪主连跌", 6.0, {**{d: -0.05 for d in range(34, 44)}, RALLY: "U", 44: "D"}),
    "002001.SZ": ("深主连涨", 11.0, {**{d: "U" for d in range(36, 45)}, RALLY: "U"}),
    "002002.SZ": ("深主冲高", 13.0, {RALLY: "B", 38: "U", 39: "U", 40: "B", 44: "R"}),
}
NEW_LISTED = {"301001.SZ": 25}  # 第几天上市（前 5 天不设涨跌幅）
CONCEPT = {
    "机器人": ["600001.SH", "600002.SH", "000001.SZ", "300001.SZ", "688001.SH", "002001.SZ", "920001.BJ"],
    "算力": ["600002.SH", "600003.SH", "300001.SZ", "300002.SZ", "002001.SZ", "000002.SZ", "301001.SZ"],
    "消费": ["600004.SH", "000002.SZ", "000003.SZ", "920002.BJ", "601001.SH", "002002.SZ"],
    "小众": ["600001.SH", "600002.SH", "000001.SZ"],
    "宽基": list(STOCKS),
}
BENCH = {"SH": "000002.SH", "STAR": "000688.SH", "SZ": "399107.SZ", "GEM": "399102.SZ", "BJ": "899050.BJ"}


def cents(value):
    return int(value * 100 + 0.5) / 100


def simulate():
    rows, factors = [], []
    for at, (symbol, (name, base, plan)) in enumerate(STOCKS.items()):
        rng = random.Random(2969 + at)
        prev = base
        for d, day in enumerate(DATES):
            listed = NEW_LISTED.get(symbol, 0)
            if d < listed:
                continue
            step = plan.get(d)
            if step == "H":
                rows.append((symbol, name, day, 0.0, 0.0, 0.0, prev, prev, 0.0, 0.0))
                continue
            ref = prev
            if isinstance(step, str) and step.startswith("X"):
                ref = cents(prev / 2)
                factors.append((symbol, day, prev / ref))
                step = step[1:] or None
            free = symbol in NEW_LISTED and d < listed + 5
            pct = price_limits.price_limit_pct(symbol, day, is_risk_warning="ST" in name)
            ticks, whole = round(ref * 100), round(pct * 100)
            up, down = (ticks * (100 + whole) + 50) // 100 / 100, (ticks * (100 - whole) + 50) // 100 / 100
            move = step if isinstance(step, float) else (rng.random() - 0.5) * 0.03
            if free:
                move = 1.2 if d == listed else (rng.random() - 0.4) * 0.4
            close = cents(ref * (1 + move))
            open_ = cents(ref * (1 + (rng.random() - 0.5) * 0.01))
            if step in ("U", "W"):
                close = up
                open_ = up if step == "W" else open_
            elif step == "D":
                close = down
            elif step == "B":
                close = cents(up * 0.97)
            elif step == "R":
                close, open_ = cents(down * 1.04), cents(down * 1.01)
            high, low = max(open_, close), min(open_, close)
            if step == "B":
                high = up
            elif step == "R":
                low = down
            volume = float(rng.randint(10_000, 90_000) * 100)
            rows.append((symbol, name, day, open_, high, low, close, ref, volume, round(volume * close)))
            prev = close
    return rows, factors


def benchmarks():
    rows = []
    for at, symbol in enumerate(BENCH.values()):
        rng, prev = random.Random(at), 1000.0 + at * 700
        for day in DATES:
            close = round(prev * (1 + (rng.random() - 0.5) * 0.03), 4)
            rows.append((symbol, day, close, prev))
            prev = close
    return rows


ROWS, FACTORS = simulate()
INDEX = benchmarks()
raw = pl.DataFrame(
    ROWS, schema=["symbol", "name", "date", "open", "high", "low", "close", "ref", "volume", "amount"], orient="row"
)
factors = pl.DataFrame(FACTORS, schema=["symbol", "trade_date", "ex_factor"], orient="row")
instruments = pl.DataFrame(
    {
        "symbol": list(STOCKS),
        "name": [name for name, _, _ in STOCKS.values()],
        "listing_date": [str(DATES[NEW_LISTED[s]]) if s in NEW_LISTED else "2001-01-01" for s in STOCKS],
    }
)
# compute_enriched 的步骤，只是不跑 compute_signals（自定义信号，要拉起回测引擎）与用不到的指标。
tape = pipeline.filter_halt_days(raw.drop("name", "ref")).with_columns(
    *(pl.col(name).alias(f"raw_{name}") for name in ("close", "high", "low"))
)
tape = pipeline._apply_adj_factor(tape, factors).sort(["symbol", "date"])
tape = pipeline.compute_indicators(tape, needed={"change_pct"})
needed = {"limit_up_price", "limit_down_price", "consecutive_limit_ups", "consecutive_limit_downs"}
enriched = pipeline.compute_limit_signals(tape, instruments, needed=needed)
if "name" not in enriched.columns:
    enriched = enriched.join(instruments.select("symbol", "name"), on="symbol", how="left")

index_dir = DATA / "kline_index_daily"
index_dir.mkdir()
pl.DataFrame(INDEX, schema=["symbol", "date", "close", "prev"], orient="row").write_parquet(index_dir / "part.parquet")
(DATA / "instruments").mkdir()
instruments.write_parquet(DATA / "instruments" / "part.parquet")
(DATA / "kline_daily_enriched").mkdir()
enriched.write_parquet(DATA / "kline_daily_enriched" / "part.parquet")
enriched = pipeline.attach_deviation_columns(enriched, DATA)

members = pl.DataFrame(
    [(s, name) for name, symbols in CONCEPT.items() for s in symbols], schema=["_sym_up", "concept"], orient="row"
)
load = lambda repo, kind="concept": (members, len(CONCEPT))  # noqa: E731
market_mainline._load_concept_map_df = load
rps_rotation._load_concept_map_df = load
LAST = DATES[-1]


class Repo:
    store = types.SimpleNamespace(data_dir=DATA)
    _enriched_history_cache = enriched

    def get_enriched_latest(self):
        return enriched.filter(pl.col("date") == LAST), LAST

    def get_enriched_range(self, start, end, columns):
        return enriched.filter(pl.col("date").is_between(start, end)).select(columns)


def phases():
    frame = market_phase.with_prev_consecutive(enriched)
    broken = (pl.col("raw_high") >= pl.col("limit_up_price")) & (pl.col("raw_close") < pl.col("limit_up_price"))
    daily = (
        frame.group_by("date")
        .agg(
            pl.col("consecutive_limit_ups").max().alias("max_consecutive"),
            pl.col("consecutive_limit_ups").ge(1).sum().alias("up"),
            broken.fill_null(False).sum().alias("broken"),
            *market_phase.ladder_daily_aggs(),
            *market_phase.ladder_promo_aggs(),
        )
        .sort("date")
    )
    rows = []
    for row in daily.iter_rows(named=True):
        total = row["up"] + row["broken"]
        rows.append(
            {
                "date": row["date"],
                "max_consecutive": row["max_consecutive"],
                "seal_rate": round(row["up"] / total, 4) if total else None,
                **market_phase.finalize_ladder_row(row),
            }
        )
    labelled = market_phase.classify_phase_series(pl.DataFrame(rows, infer_schema_length=None))
    return [{**row, "date": str(row["date"])} for row in labelled.iter_rows(named=True)]


def ladder(direction):
    consec = f"consecutive_limit_{'ups' if direction == 'up' else 'downs'}"
    today = enriched.filter(pl.col("date") == LAST).join(
        enriched.filter(pl.col("date") == DATES[-2]).select("symbol", pl.col(consec).alias("prev")),
        on="symbol",
        how="left",
    )
    close, up, down = pl.col("raw_close"), pl.col("limit_up_price"), pl.col("limit_down_price")
    if direction == "up":
        main, half, names = close >= up, (close < up) & (pl.col("raw_high") >= up), ("limit_up", "broken")
    else:
        main = close <= down
        half = (close > down) & (pl.col("raw_low") <= down) & (pl.col("close") > pl.col("open"))
        names = ("limit_down", "recovery")
    main, half, prev = main.fill_null(False), half.fill_null(False), pl.col("prev").fill_null(0)
    rows = today.select(
        "symbol",
        pl.when(main)
        .then(pl.lit(names[0]))
        .when(half)
        .then(pl.lit(names[1]))
        .when(prev > 0)
        .then(pl.lit("failed"))
        .alias("status"),
        pl.when(main).then(pl.col(consec)).when(half | (prev > 0)).then(prev + 1).otherwise(0).alias("boards"),
    ).filter(pl.col("status").is_not_null() & (pl.col("boards") > 0))
    return sorted(rows.rows(named=True), key=lambda r: (-r["boards"], r["symbol"]))


def mainline():
    rows = market_mainline.compute_mainline_range(
        Repo(), DATA, DATES[0], LAST, filter_cfg={"min_members": 4, "max_members": 16}, exclude_st=True
    )
    return [{**row, "date": str(row["date"])} for row in rows.drop("kind", "rank").rows(named=True)]


def edges():
    latest = enriched.filter(pl.col("date") == LAST)
    keep = ("symbol", "windows", "max_closeness", "status")
    return {
        "deviate": {r["symbol"]: [r[f"deviate_{n}d"] for n in (3, 10, 30)] for r in latest.iter_rows(named=True)},
        "rows": [{key: row[key] for key in keep} for row in abnormal_moves.build_overview(Repo())["rows"]],
    }


def rotation():
    matrix = rps_rotation.build_rps_rotation(Repo(), days=12)
    signals = _compute_rotation_signals(matrix["dates"], matrix["columns"])
    return {**matrix, "signals": {key: [row["concept"] for row in rows] for key, rows in signals.items()}}


REF = {"SH": "XSHG", "SZ": "XSHE", "BJ": "BJSE"}


def ref(symbol):
    code, venue = symbol.split(".")
    return f"{code}.{REF[venue]}"


# TSP 按「今天」判快照含不含今天；夹具的最后一天当今天。
abnormal_moves.cn_today = lambda: LAST
result = {
    "dates": [str(day) for day in DATES],
    "files": [
        {
            "date": str(day),
            "rows": [[ref(row[0]), row[1], *row[3:]] for row in ROWS if row[2] == day],
            "indices": [[ref(s), c, p] for s, d, c, p in INDEX if d == day],
        }
        for day in DATES
    ],
    "concept": [[ref(s), name] for name, symbols in CONCEPT.items() for s in symbols],
    "tsp": {
        "phase": phases(),
        "ladderUp": ladder("up"),
        "ladderDown": ladder("down"),
        "mainline": mainline(),
        "edge": edges(),
        "rotation": rotation(),
    },
}
OUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(OUT, OUT.stat().st_size)
