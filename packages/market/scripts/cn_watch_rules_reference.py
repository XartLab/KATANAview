# SPDX-License-Identifier: AGPL-3.0-only
"""A 股异动规则的参考实现 (#3038): 照 TSP 的判定思路另写一份, 跑出金样例, TS 实现 (src/cn-watch-rules.ts) 逐条对上.

口径出处 (shy3130/tick-stock-panel@e86be45, MIT, 2026-12-24 读):
- backend/app/services/sector_monitor.py
  _dimension_snapshot (313-344 行): 成分里有涨跌幅的算有效; valid = 成分总数 >= 5 且 覆盖率 >= 0.8;
  板块涨跌幅 = 有效成分涨跌幅的等权平均 (sum / len); 领涨是涨跌幅最大的那只.
  _index_snapshot (296-311 行): 指数有涨跌幅就有效, 覆盖 1.
  build_snapshots (123-128 行): 有效时把 (now, change) 记进历史, 只留 31 分钟 (_HISTORY_SECONDS, 24 行).
  _window_change (347-361 行): 从新往旧找第一个 <= now - 窗口 的样本, 比那一刻早出 90 秒 (_WINDOW_TOLERANCE_SECONDS, 25 行) 以上是 None.
- backend/app/strategy/monitor.py
  _evaluate_sector_rule (864-937 行): 快照无效就跳过 (不动上升沿状态); 条件 = 涨 value >= 阈值, 跌 value <= -阈值;
  上一轮状态是 None (第一次) 或 True 或这一轮不成立就不报, 只有 False -> True 才报; 冷却键 (rule_id, target, event_type).
  _evaluate_ladder (1666-1743 行): 封单 > 0 且 比较值 <= 阈值 才报; 冷却键 (rule_id, symbol, "ladder").
我们的单位与 TSP 不同 (见 src/cn-watch-rules.ts 文件头): 涨跌幅是百分数; 封单额阈值是万元, 量是手 (股 / 100); 多一种「相对首封」(%).
冷却按交易日清 (#3038 定的), 只判开着的规则, 封单只看还封在板上的 (real / fake).

用法 (在仓库根目录):
    python3 packages/market/scripts/cn_watch_rules_reference.py
读 packages/market/scripts/cn-watch-rules-scenario.json, 写 packages/market/src/cn-watch-rules.vectors.json.
只用标准库; 浮点运算的先后次序跟 TS 一致 (逐个累加再除), 所以能逐位比.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCENARIO = HERE / "cn-watch-rules-scenario.json"
VECTORS = HERE.parent / "src" / "cn-watch-rules.vectors.json"

BEIJING = timezone(timedelta(hours=8))
MIN_VALID = 5
MIN_COVERAGE = 0.8
HISTORY_MS = 31 * 60_000
TOLERANCE_MS = 90_000


def millis(text: str) -> int:
    return int(datetime.fromisoformat(text).replace(tzinfo=BEIJING).timestamp() * 1000)


def member_snapshot(key: str, changes: list) -> dict:
    quoted = [value for value in changes if value is not None]
    total = len(changes)
    valid_count = len(quoted)
    coverage = valid_count / total if total else 0.0
    total_sum = 0.0
    for value in quoted:
        total_sum += value
    return {
        "key": key,
        "change": total_sum / valid_count if valid_count else None,
        "valid": total >= MIN_VALID and coverage >= MIN_COVERAGE,
        "validCount": valid_count,
        "total": total,
        "coverage": coverage,
    }


def index_snapshot(key: str, symbol: str, rows: list) -> dict | None:
    for row_symbol, change in rows:
        if row_symbol == symbol and change is not None:
            return {"key": key, "change": change, "valid": True, "validCount": 1, "total": 1, "coverage": 1}
    return None


def window_change(history: list, now: int, window: int, current: float | None) -> float | None:
    if current is None:
        return None
    cutoff = now - window * 60_000
    for time, previous in reversed(history):
        if time <= cutoff:
            if time < cutoff - TOLERANCE_MS:
                return None
            return current - previous
    return None


class Engine:
    def __init__(self) -> None:
        self.last_fire: dict[tuple, int] = {}
        self.edges: dict[tuple, bool] = {}
        self.history: dict[str, list] = {}
        self.day: str | None = None

    def cooled(self, key: tuple, minutes: int, now: int) -> bool:
        last = self.last_fire.get(key)
        return not (last is not None and minutes > 0 and now - last < minutes * 60_000)

    def poll(self, rule: dict, poll: dict) -> dict:
        now = millis(poll["at"])
        day = poll["at"][:10]
        if day != self.day:
            self.last_fire.clear()
            self.edges.clear()
            self.history.clear()
            self.day = day
        if rule["kind"] == "sector":
            return self.sector(rule, poll, now)
        return self.seal(rule, poll, now)

    def sector(self, rule: dict, poll: dict, now: int) -> dict:
        hits, states = [], []
        for target in rule["targets"]:
            key = f"{target['kind']}:{target['code']}"
            if target["kind"] == "index":
                snapshot = index_snapshot(key, target["code"], poll.get("indices", []))
                if snapshot is None:
                    continue
            else:
                snapshot = member_snapshot(key, poll["members"][key])
            if snapshot["valid"] and snapshot["change"] is not None:
                samples = self.history.setdefault(key, [])
                samples.append((now, snapshot["change"]))
                while samples and samples[0][0] < now - HISTORY_MS:
                    samples.pop(0)
            if not snapshot["valid"]:
                states.append("coverage")
                continue
            value = (
                snapshot["change"]
                if rule["trigger"] == "change"
                else window_change(self.history.get(key, []), now, rule["window"], snapshot["change"])
            )
            condition = value is not None and (
                value >= rule["percent"] if rule["direction"] == "up" else value <= -rule["percent"]
            )
            edge = (rule["id"], key)
            previous = self.edges.get(edge)
            self.edges[edge] = condition
            if previous is None or (value is None and rule["trigger"] == "momentum"):
                states.append("waiting")
                continue
            if previous and condition:
                states.append("holding")
                continue
            if not condition:
                continue
            cool_key = (rule["id"], key, f"sector_{rule['trigger']}_{rule['direction']}")
            if not self.cooled(cool_key, rule["cooldownMinutes"], now):
                states.append("cooldown")
                continue
            self.last_fire[cool_key] = now
            states.append("fired")
            hits.append({
                "subject": key,
                "value": value,
                "change": snapshot["change"],
                "validCount": snapshot["validCount"],
                "total": snapshot["total"],
                "coverage": snapshot["coverage"],
            })
        return {"at": poll["at"], "state": pick(states), "hits": hits}

    def seal(self, rule: dict, poll: dict, now: int) -> dict:
        hits, states = [], []
        for symbol, side, status, qty_shares, amount, first in poll["seals"]:
            if side != rule["side"] or status == "none":
                continue
            # 没法判断的行记 blind（不当「条件未到」）。
            if status not in ("real", "fake") or amount is None or qty_shares is None:
                states.append("blind")
                continue
            qty = qty_shares / 100
            # 板价上没有排队的单：按 0 算、照报（跟 TSP 不同，TSP 是封单 > 0 才报）。
            if qty <= 0 or amount <= 0:
                value = 0
            elif rule["metric"] == "amount":
                value = amount / 10_000
            elif rule["metric"] == "qty":
                value = qty
            else:
                value = amount / first * 100 if first else None
            if value is None:
                states.append("blind")
                continue
            if value > rule["threshold"]:
                continue
            event = "seal_up" if rule["side"] == "up" else "seal_down"
            cool_key = (rule["id"], symbol, event)
            if not self.cooled(cool_key, rule["cooldownMinutes"], now):
                states.append("cooldown")
                continue
            self.last_fire[cool_key] = now
            states.append("fired")
            hits.append({"subject": symbol, "value": value, "amount": amount, "qty": qty, "first": first})
        return {"at": poll["at"], "state": pick(states), "hits": hits}


RANK = ["fired", "cooldown", "coverage", "nodata", "blind", "waiting", "holding", "quiet"]


def pick(states: list) -> str:
    return min(states, key=RANK.index) if states else "quiet"


def main() -> None:
    scenario = json.loads(SCENARIO.read_text(encoding="utf-8"))
    cases = []
    for case in scenario["cases"]:
        engine = Engine()
        expected = [engine.poll(case["rule"], poll) for poll in case["polls"]]
        cases.append({**case, "expected": expected})
    out = {
        "source": "packages/market/scripts/cn_watch_rules_reference.py 照 tick-stock-panel e86be45 的 sector_monitor.py 与 monitor.py（MIT）的判定思路另写，2026-12-24 跑出；输入见 cn-watch-rules-scenario.json。",
        "cases": cases,
    }
    VECTORS.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {VECTORS.relative_to(HERE.parent.parent.parent)}: {len(cases)} cases")


if __name__ == "__main__":
    main()
