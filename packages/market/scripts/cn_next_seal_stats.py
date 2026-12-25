# SPDX-License-Identifier: AGPL-3.0-only
"""涨停的票第二天又封住的比例 (#3124): 从同花顺每天的涨停池数出来, 给「明天谁容易接上」用.

一行一次涨停, 第二天的涨停池里还有它就算接上. 按三样东西分格数: 首封时刻、封单额占流通市值、几板 (连着几天在池子里),
另外把 20% 涨幅的 (创业板、科创板) 分开. 同一批数再拟合一个逻辑回归 (每格一个权重, 岭 2), 给单只票一个平滑的估计:
格子细, 直接用格子里的比例会被十来只票带偏.

试过、没用上的 (前 64% 的日子拟合, 后 36% 的日子验): 当天的晋级率、炸板次数、同题材几只、一字板、流通盘大小,
加进去后段的区分度都不升 (AUC 0.667 -> 0.651 ~ 0.667), 所以不放.

第二天赚亏多少: 成本是涨停价 (那天收盘), 看第二个交易日的开盘和收盘. 除权除息按交易所的参考价算, 不当成大跌.
第二天停牌、没有日线的不算进赚亏, 只数个数. 池子里只有收盘还封着的票, 盘中打进去后来炸板的不在内.

用法 (在仓库根目录, 要 numpy 与 duckdb):
    python3 packages/market/scripts/cn_next_seal_stats.py <存涨停池的目录> <存日线的目录> [--fetch 250]
日线用 tdxcli-rs 取 (先把 KATANA_ASHARE_LAKE_ROOT 指到一个临时目录, 不然它会改写本机湖的登记):
    tdx-cli scan-kline --out-dir <目录>/kline --market sh --market sz --equity-only --start <头一天> --end <末一天>
    tdx-cli xdxr-cache refresh --out-dir <目录>/xdxr --market sh --market sz --equity-only
--fetch N: 先把最近 N 个工作日里缺的池子取下来, 每天一个 <YYYYMMDD>.json, 一秒一次; 休市日是空表, 不存.
写 src/analysis/next-seal.stats.json, 写完跑一次 vp check --fix 排好格式. 池子本身不进仓库.
"""
from __future__ import annotations

import argparse
import bisect
import datetime as dt
import json
import time
import urllib.request
from pathlib import Path

import duckdb
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "src/analysis/next-seal.stats.json"
URL = (
    "https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool?page={page}&limit=200&field=199112,10,9001,330323,"
    "330324,330325,9002,330329,133971,133970,1968584,3475914,9003,9004&filter=HS,GEM2STAR&order_field=330324&order_type=0&date={date}"
)
# 首封时刻 (从零点数的分钟): 第一格是集合竞价就封上的. 午休并在 11:00 那一格里.
TIMES = [570, 575, 580, 585, 600, 615, 630, 660, 780, 810, 840, 870]
# 封单额占流通市值.
RATIOS = [0, 0.001, 0.0025, 0.005, 0.0075, 0.01, 0.015, 0.02, 0.03, 0.05, 0.1]
TIERS = 3
RIDGE = 2.0
# 第二天收盘涨跌分四档的分界: 大亏 | 亏 | 赚 | 大赚. 待定.
MOVES = [-0.05, 0.0, 0.05]
# 除权除息 (类别 1): 每 10 股派几元, 配股价, 送转几股, 配几股.
RIGHTS = """select distinct code, strftime(date, '%Y%m%d'), fh_qltp_i64 / 1e4, pgj_qzgb_i64 / 1e4, sg_hltp_i64 / 1e4, pg_hzgb_i64 / 1e4
from read_parquet('{folder}/**/*.parquet') where category = 1"""


def fetch(folder: Path, count: int) -> None:
    day = dt.date.today()
    while count > 0:
        day -= dt.timedelta(days=1)
        if day.weekday() >= 5:
            continue
        count -= 1
        path = folder / f"{day:%Y%m%d}.json"
        if path.exists():
            continue
        rows: list[dict] = []
        page = 1
        while True:
            request = urllib.request.Request(URL.format(page=page, date=f"{day:%Y%m%d}"), headers={"User-Agent": "Mozilla/5.0"})
            data = json.loads(urllib.request.urlopen(request, timeout=20).read())["data"] or {}
            rows += data.get("info") or []
            time.sleep(1)
            pages = data.get("page") or {"count": 1, "total": 0}
            if page >= pages["count"]:
                break
            page += 1
        if len(rows) != pages["total"]:
            raise SystemExit(f"{day:%Y%m%d} 取到 {len(rows)} 只, 接口说有 {pages['total']} 只")
        if rows:
            path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf8")


def seals(folder: Path) -> list[dict]:
    """一行一次涨停; hit 是第二个交易日还在池子里没有 (最后一天不知道, 不要)."""
    days = sorted(path.stem for path in folder.glob("[0-9]" * 8 + ".json"))
    pools = [json.loads((folder / f"{day}.json").read_text(encoding="utf8")) for day in days]
    streak: dict[str, int] = {}
    out = []
    for index, pool in enumerate(pools[:-1]):
        streak = {row["code"]: streak.get(row["code"], 0) + 1 for row in pool}
        after = {row["code"] for row in pools[index + 1]}
        for row in pool:
            clock = time.gmtime(int(row["first_limit_up_time"]) + 8 * 3600)
            cap = row["currency_value"] or 0
            out.append(
                {
                    "day": days[index],
                    "time": bisect.bisect_right(TIMES, clock.tm_hour * 60 + clock.tm_min),
                    "ratio": bisect.bisect_right(RATIOS, (row["order_amount"] or 0) / cap if cap else 0) - 1,
                    "tier": min(streak[row["code"]], TIERS) - 1,
                    "wide": int(row["code"][:2] in ("30", "68")),
                    "hit": int(row["code"] in after),
                    "code": row["code"],
                    "next": days[index + 1],
                }
            )
    return out


def bars(folder: Path) -> dict[str, dict[str, tuple[float, float]]]:
    """每只票每天的 (开盘, 收盘) 相对前一个交易日收盘的涨跌; 前收按除权除息调过."""
    kline = duckdb.sql(
        f"""select code, strftime(date, '%Y%m%d'), open_i64 / 1e4, close_i64 / 1e4
        from read_parquet('{(folder / "kline").as_posix()}/market=*/**/*.parquet') where volume > 0 order by code, date"""
    ).fetchall()
    rights: dict[str, list[tuple]] = {}
    for code, *event in duckdb.sql(RIGHTS.format(folder=(folder / "xdxr").as_posix())).fetchall():
        rights.setdefault(code, []).append(tuple(event))
    out: dict[str, dict[str, tuple[float, float]]] = {}
    last = ("", "", 0.0)
    for code, day, opened, closed in kline:
        if last[0] == code:
            before = last[2]
            for when, cash, price, bonus, allot in rights.get(code, []):
                if last[1] < when <= day:
                    before = (before * 10 - cash + price * allot) / (10 + bonus + allot)
            out.setdefault(code, {})[day] = (opened / before - 1, closed / before - 1)
        last = (code, day, closed)
    return out


def move_of(closed: float) -> int:
    """收盘涨跌归哪一档: 跌 5% 以上 (含)、跌或平、涨、涨 5% 以上 (含)."""
    closed = round(closed, 4)
    return 0 if closed <= MOVES[0] else 1 if closed <= MOVES[1] else 2 if closed < MOVES[2] else 3


def features(rows: list[dict]) -> np.ndarray:
    sizes = (len(TIMES) + 1, len(RATIOS), TIERS, 2)
    out = np.zeros((len(rows), 1 + sum(sizes)))
    out[:, 0] = 1
    for i, row in enumerate(rows):
        at = 1
        for size, key in zip(sizes, ("time", "ratio", "tier", "wide")):
            out[i, at + row[key]] = 1
            at += size
    return out


def fit(rows: list[dict]) -> np.ndarray:
    x, y = features(rows), np.array([row["hit"] for row in rows], float)
    ridge = np.eye(x.shape[1]) * RIDGE
    ridge[0, 0] = 0
    w = np.zeros(x.shape[1])
    for _ in range(40):
        p = 1 / (1 + np.exp(-x @ w))
        w += np.linalg.solve((x * (p * (1 - p))[:, None]).T @ x + ridge, x.T @ (y - p) - ridge @ w)
    return w


def check(rows: list[dict]) -> None:
    """前 64% 的日子拟合, 后 36% 的日子验: 估的跟实际的差多少, 每天挑前 5 只比全部强多少. 只看开盘后才封的."""
    days = sorted({row["day"] for row in rows})
    cut = days[int(len(days) * 0.64)]
    w = fit([row for row in rows if row["day"] < cut])
    late = [row for row in rows if row["day"] >= cut and row["time"] > 0]
    p = 1 / (1 + np.exp(-features(late) @ w))
    hit = np.array([row["hit"] for row in late], float)
    for low, high in ((0, 0.1), (0.1, 0.15), (0.15, 0.2), (0.2, 0.3), (0.3, 1)):
        mask = (p >= low) & (p < high)
        print(f"  估 {p[mask].mean():.0%} 实 {hit[mask].mean():.0%} ({mask.sum()})")
    by_day: dict[str, list[tuple[float, int]]] = {}
    for row, value in zip(late, p):
        by_day.setdefault(row["day"], []).append((value, row["hit"]))
    top = np.mean([np.mean([h for _, h in sorted(v, reverse=True)[:5]]) for v in by_day.values()])
    rest = np.mean([np.mean([h for _, h in v]) for v in by_day.values()])
    print(f"  后 {len(by_day)} 天每天挑前 5 只: 接上 {top:.0%}, 全部 {rest:.0%}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("bars", type=Path)
    parser.add_argument("--fetch", type=int, default=0)
    args = parser.parse_args()
    if args.fetch:
        fetch(args.folder, args.fetch)
    rows = seals(args.folder)
    check(rows)
    w = fit(rows)
    moves = bars(args.bars)
    # 一格: 次数, 接上次数, [没接上的, 接上的] 各 [有日线的次数, 开盘涨跌合计, 收盘涨跌合计 (都是万分之一), 四档各几次].
    cells: dict[tuple[int, int, int, int], list] = {}
    absent = 0
    for row in rows:
        cell = cells.setdefault((row["tier"], row["wide"], row["time"], row["ratio"]), [0, 0, [0] * 7, [0] * 7])
        cell[0] += 1
        cell[1] += row["hit"]
        row["move"] = moves.get(row["code"], {}).get(row["next"])
        if row["move"] is None:
            absent += 1
            continue
        opened, closed = row["move"]
        part = cell[2 + row["hit"]]
        part[0] += 1
        part[1] += round(opened * 1e4)
        part[2] += round(closed * 1e4)
        part[3 + move_of(closed)] += 1
    known = [row for row in rows if row["move"]]
    at = np.cumsum([1, len(TIMES) + 1, len(RATIOS), TIERS, 2])
    parts = [[round(float(v), 3) for v in w[a:b]] for a, b in zip(at[:-1], at[1:])]
    OUT.write_text(
        json.dumps(
            {
                "from": min(row["day"] for row in rows),
                "to": max(row["day"] for row in rows),
                "days": len({row["day"] for row in rows}),
                "absent": absent,
                "moves": MOVES,
                "times": TIMES,
                "ratios": RATIOS,
                "weights": {"base": round(float(w[0]), 3), **dict(zip(("time", "ratio", "tier", "wide"), parts))},
                "cells": [[*key, *cells[key]] for key in sorted(cells)],
            },
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf8",
    )
    print(f"没有第二天日线的 {absent} 次; 接上的第二天收盘平均 {np.mean([r['move'][1] for r in known if r['hit']]):+.2%}")
    print(f"{len(rows)} 次涨停, 接上 {np.mean([row['hit'] for row in rows]):.1%}, {len(cells)} 格 -> {OUT}")


if __name__ == "__main__":
    main()
