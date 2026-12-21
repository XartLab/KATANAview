# SPDX-License-Identifier: AGPL-3.0-only
"""板块成分的状态, 龙头与汇总的参考实现 (#2692): 照口径另写一份, 跑出金样例, TS 实现 (src/cn-board-members.ts) 逐位对上.

口径 (#2692 定稿的设计):
- 停牌: 开盘以后有价, 没有成交量. 停牌不进平均涨幅, 也不算平盘. 没有行情的另外数.
- 封住: 在涨停池里, 或现价到了交易所口径的涨停价 (大于 0 才算有). 两样都没有就判不了.
- 连板: 封住的读涨停池, 池里没有的不知道 (ST 与北交所); 没封住的是 0.
- 龙头: 只在上涨的票里挑, 依次比连板 (封住但不知道几板的按 1), 封没封住, 涨跌幅, 成交额, 代码.

写法有意跟 TS 不同: 状态用一张决策表, 龙头用一次排序再回头找第一处不同, 不是逐项筛.

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_board_members_reference.py
读 packages/market/scripts/cn-board-members-scenario.json, 写 packages/market/src/cn-board-members.vectors.json.
只用标准库; 平均按输出的行序累加, 跟 TS 一致, 所以能逐位比.
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-board-members-scenario.json"
VECTORS = HERE.parent / "src" / "cn-board-members.vectors.json"
QUOTE = ["symbol", "last", "changePercent", "amount", "volume", "limitPrice"]
MEMBER = ["symbol", "changePercent", "amount", "limitUp", "streak"]
CRITERIA = ["streak", "limitUp", "changePercent", "amount", "symbol"]


def member(quote, pool, is_open):
    symbol, last, change, amount, volume, limit = (quote[key] for key in QUOTE)
    if is_open and last is not None and (volume is None or volume <= 0):
        return dict(symbol=symbol, changePercent=None, amount=None, limitUp=False, streak=0, suspended=True)
    has_limit = last is not None and limit is not None and limit > 0
    in_pool = pool is not None and symbol in pool
    if in_pool:
        sealed, streak = True, pool[symbol]
    elif has_limit and last >= limit:
        sealed, streak = True, None
    elif has_limit or pool is not None:
        sealed, streak = False, 0
    else:
        sealed, streak = None, None
    return dict(symbol=symbol, changePercent=change, amount=amount, limitUp=sealed, streak=streak, suspended=False)


def low(value):
    return float("-inf") if value is None else value


def leader(members):
    rising = [m for m in members if m["changePercent"] is not None and m["changePercent"] > 0]
    if not rising:
        return None

    def key(m):
        height = m["streak"] if m["streak"] is not None else int(m["limitUp"] is True)
        return (-height, -int(m["limitUp"] is True), -m["changePercent"], -(m["amount"] or 0), m["symbol"])

    ranked = sorted(rising, key=key)
    if len(ranked) == 1:
        return dict(symbol=ranked[0]["symbol"], by="only")
    first, second = key(ranked[0]), key(ranked[1])
    where = next(at for at in range(len(CRITERIA)) if first[at] != second[at])
    return dict(symbol=ranked[0]["symbol"], by=CRITERIA[where])


def summary(members):
    live = [m for m in members if not m["suspended"]]
    changes = [m["changePercent"] for m in live if m["changePercent"] is not None]
    judged = [m["limitUp"] for m in members if m["limitUp"] is not None]
    total = 0
    for change in changes:
        total += change
    return dict(
        count=len(members),
        rising=len([c for c in changes if c > 0]),
        flat=len([c for c in changes if c == 0]),
        falling=len([c for c in changes if c < 0]),
        suspended=len(members) - len(live),
        unquoted=len(live) - len(changes),
        limitUp=sum(judged) if judged else None,
        averageChange=total / len(changes) if changes else None,
        leader=leader(members),
    )


def main():
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    cases = []
    for case in scenario["cases"]:
        quotes = [dict(zip(QUOTE, row)) for row in case["quotes"]]
        rows = [member(quote, case["pool"], case["open"]) for quote in quotes]
        rows.sort(key=lambda m: (-low(m["changePercent"]), -low(m["amount"]), m["symbol"]))
        cases.append({**case, "quotes": quotes, "members": rows, "summary": summary(rows)})
    leaders = []
    for case in scenario["leaders"]:
        rows = [{**dict(zip(MEMBER, row)), "suspended": False} for row in case["members"]]
        leaders.append({"name": case["name"], "members": rows, "leader": leader(rows)})
    vectors = {"generator": "packages/market/scripts/cn_board_members_reference.py", "cases": cases, "leaders": leaders}
    VECTORS.write_text(json.dumps(vectors, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
