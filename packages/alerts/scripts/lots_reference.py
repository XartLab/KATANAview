# SPDX-License-Identifier: AGPL-3.0-only AND MIT
#
# 下面 _copied_* 几个函数按原样抄自 tick-stock-panel（shy3130/tick-stock-panel，提交 e86be45，2026-12-24 读）。原许可证：
#   MIT License
#   Copyright (c) 2026 tick-stock-panel contributors
#   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
#   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
#   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
#   persons to whom the Software is furnished to do so, subject to the following conditions:
#   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
#   Software.
#   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
#   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
#   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
#   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
"""持仓提醒 (#3067, TSP G06) 的参照脚本: 用 TSP 的 lot_to_rules 跑出期望值, 另按我们的口径算一份, 写金样例.

TS 实现 (packages/alerts/src/lots.ts 的 lotReminderPlan) 逐项对上: TSP 口径的价 (raw) 逐位相等;
我们有意不同的几处 (最小变动价位取整、到期按 A 股交易日) 在每个样例的 differences 里单列, 写原因.

口径出处 (shy3130/tick-stock-panel 提交 e86be45, MIT, 2026-12-24 读):
- backend/app/strategy/lots.py 的 lot_to_rules (批次 -> 止盈止损 OR 规则 + 到期规则) 与 validate_lot;
- backend/app/strategy/monitor_rules.py 的 date_rule_in_window (到期规则的自然日窗口 [到期日 - lead_days, 到期日]).
能 import 就直接用 TSP 的函数 (设环境变量 TSP_BACKEND 指向它的 backend 目录); 它的 app.strategy 包会连带 import polars 等依赖,
跑不起来时用下面按原样抄的函数体 (lot_to_rules 里拼提示文字的 MonitorRuleEngine._format_conditions_text 换成同样输出的本地函数,
提示文字不进金样例).

用法 (在仓库根目录):
    python3 packages/alerts/scripts/lots_reference.py
写 packages/alerts/src/lots.golden.json. 只用标准库.
"""
from __future__ import annotations

import json
import os
import sys
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
GOLDEN = HERE.parent / "src" / "lots.golden.json"
SOURCE = "tick-stock-panel (MIT) e86be45"


# ---- TSP 的函数: 能 import 就 import, 不能就用按原样抄的 ----
def _format_conditions_text(rule: dict, conditions: list[dict]) -> str:
    """抄自 backend/app/strategy/monitor.py MonitorRuleEngine._format_conditions_text (resolver 不传, 字段名原样)."""
    if not conditions:
        return ""
    logic_word = "且" if rule.get("logic", "and") == "and" else "或"
    parts = []
    for c in conditions:
        op_map = {"gte": "≥", "lte": "≤", "gt": ">", "lt": "<", "eq": "="}
        parts.append(f"{c.get('field', '')}{op_map.get(c.get('op'), c.get('op'))}{c.get('value')}")
    return f" {logic_word} ".join(parts)


def _copied_lot_to_rules(lot: dict) -> tuple[dict | None, dict | None]:
    """抄自 backend/app/strategy/lots.py lot_to_rules (e86be45), 只换了拼条件文字的那一个调用."""
    symbol = lot["symbol"]
    lot_id = lot["id"]
    cost = float(lot["cost_price"])
    target = float(lot.get("target_pct", 0))
    stop = float(lot.get("stop_pct", 0))
    qty = float(lot.get("qty", 0) or 0)
    qty_text = f" · {qty:g}股" if qty > 0 else ""

    conds: list[dict] = []
    if target > 0:
        conds.append({"field": "close", "op": ">=", "value": round(cost * (1 + target / 100), 4)})
    if stop > 0:
        conds.append({"field": "close", "op": "<=", "value": round(cost * (1 - stop / 100), 4)})
    price_rule = None
    if conds:
        msg = f"批次止盈止损 · 成本{cost:g}"
        if target > 0:
            msg += f" · 止盈{target:g}%"
        if stop > 0:
            msg += f" · 止损{stop:g}%"
        msg += qty_text
        cond_text = _format_conditions_text({"logic": "or"}, conds)
        if cond_text:
            msg += f" · {cond_text}"
        price_rule = {
            "id": f"{lot_id}_p",
            "name": f"批次止盈止损 · {symbol}",
            "type": "price",
            "asset_type": "stock",
            "scope": "symbols",
            "symbols": [symbol],
            "conditions": conds,
            "logic": "or",
            "cooldown_seconds": 86400,
            "severity": "warn",
            "message": msg,
            "enabled": True,
            "lot_id": lot_id,
        }

    date_rule = None
    if lot.get("remind_date"):
        lead = int(lot.get("lead_days", 1))
        date_rule = {
            "id": f"{lot_id}_d",
            "name": f"批次到期 · {symbol}",
            "type": "date",
            "asset_type": "stock",
            "scope": "symbols",
            "symbols": [symbol],
            "remind_date": lot["remind_date"],
            "lead_days": lead,
            "cooldown_seconds": 86400,
            "severity": "info",
            "message": f"批次到期提醒 · {lot['remind_date']}{qty_text}",
            "enabled": True,
            "lot_id": lot_id,
        }
    return price_rule, date_rule


def _copied_validate_lot(lot: dict) -> None:
    """抄自 lots.py validate_lot 里跟金样例有关的几条 (止盈/止损非负、至少设一项)."""
    for key, label in (("qty", "数量"), ("target_pct", "止盈%"), ("stop_pct", "止损%")):
        v = lot.get(key, 0)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0:
            raise ValueError(f"{label} 不能为负数")
    if not (lot.get("target_pct", 0) > 0 or lot.get("stop_pct", 0) > 0 or lot.get("remind_date")):
        raise ValueError("止盈% / 止损% / 到期日 至少设置一项 (否则无监控点)")


def _copied_date_rule_in_window(remind_date: str, lead_days: int, today: str) -> bool:
    """抄自 backend/app/strategy/monitor_rules.py date_rule_in_window."""
    try:
        remind = date.fromisoformat(remind_date)
        today_d = date.fromisoformat(today)
        lead = max(0, int(lead_days or 0))
    except (ValueError, TypeError):
        return False
    start = remind - timedelta(days=lead)
    return start <= today_d <= remind


lot_to_rules, validate_lot, date_rule_in_window = _copied_lot_to_rules, _copied_validate_lot, _copied_date_rule_in_window
IMPORTED = False
if os.environ.get("TSP_BACKEND"):
    sys.path.insert(0, os.environ["TSP_BACKEND"])
    try:
        from app.strategy.lots import lot_to_rules, validate_lot  # type: ignore  # noqa: F811
        from app.strategy.monitor_rules import date_rule_in_window  # type: ignore  # noqa: F811

        IMPORTED = True
    except ImportError as error:  # polars 等依赖没装
        print(f"TSP 的函数 import 不了 ({error}), 用抄的函数体", file=sys.stderr)


# ---- 交易日 (样例用 2026 年上交所休市安排的一段: 09-25 中秋, 10-01 至 10-07 国庆; 同 packages/market/src/rules-cn.ts) ----
HOLIDAYS = {"2026-09-25", *(f"2026-10-0{d}" for d in range(1, 8))}


def trading_days(start: str, end: str) -> list[str]:
    out, at = [], date.fromisoformat(start)
    while at <= date.fromisoformat(end):
        text = at.isoformat()
        if at.weekday() < 5 and text not in HOLIDAYS:
            out.append(text)
        at += timedelta(days=1)
    return out


DAYS = trading_days("2026-09-14", "2026-11-30")


# ---- 我们的口径 (独立按定义算, 不调 TS) ----
def tick_round(cost: str, pct: float, sign: int, tick: str) -> float:
    value = Decimal(cost) * (Decimal(100) + sign * Decimal(str(pct))) / Decimal(100)
    return float((value / Decimal(tick)).quantize(Decimal(1), rounding=ROUND_HALF_UP) * Decimal(tick))


def ours_due(buy_day: str, due: dict | None, lead: int) -> dict | None:
    if due is None:
        return None
    first = next(i for i, d in enumerate(DAYS) if d >= buy_day)
    bought = first if DAYS[first] == buy_day else first - 1
    if "holdDays" in due:
        at = bought + due["holdDays"]
    else:
        at = max(i for i, d in enumerate(DAYS) if d <= due["date"])
    remind = max(bought, 0, at - lead)
    return {"day": DAYS[at], "remindOn": DAYS[remind], "lead": at - remind}


# ---- 样例 ----
CASES = [
    {"name": "成本整数, 止盈止损都正好落在分上", "cost": "10", "tick": "0.01", "target": 10, "stop": 5},
    {"name": "成本带分, 止盈止损落在分之间", "cost": "10.37", "tick": "0.01", "target": 8, "stop": 3},
    {"name": "ETF 三位小数", "cost": "3.456", "tick": "0.001", "target": 5, "stop": 2.5, "symbol": "510300.XSHG"},
    {"name": "只设止损", "cost": "25.6", "tick": "0.01", "target": 0, "stop": 7},
    {"name": "只设止盈, 半分处四舍五入", "cost": "12.5", "tick": "0.01", "target": 4.12, "stop": 0},
    {"name": "什么都没设", "cost": "10", "tick": "0.01", "target": 0, "stop": 0, "error": True},
    {"name": "到期日在工作日, 提前 1 天, 中间没有休市", "cost": "10", "tick": "0.01", "target": 0, "stop": 0,
     "due": {"date": "2026-10-21"}, "lead": 1},
    {"name": "到期日在周一, 提前 1 天跨周末", "cost": "10", "tick": "0.01", "target": 0, "stop": 5,
     "due": {"date": "2026-10-19"}, "lead": 1},
    {"name": "到期日落在国庆休市, 提前 2 天", "cost": "10", "tick": "0.01", "target": 6, "stop": 0,
     "due": {"date": "2026-10-05"}, "lead": 2},
    {"name": "持有 10 个交易日, 提前 0 天 (TSP 没有这种写法)", "cost": "8.88", "tick": "0.01", "target": 0, "stop": 0,
     "due": {"holdDays": 10}, "lead": 0},
    {"name": "持有 3 个交易日跨国庆, 提前 1 天", "cost": "8.88", "tick": "0.01", "target": 15, "stop": 8,
     "due": {"holdDays": 3}, "lead": 1},
]
BUY_DAY = "2026-09-28"
WHY_TICK = "价格按最小变动价位四舍五入 (股票 0.01、ETF 0.001): 挂不出 4 位小数的价, 提醒价要是能成交的价"
WHY_DAYS = "到期与提前几天按 A 股交易日数: 休市日不算; TSP 按自然日, 窗口落在休市日里就一次也报不出来"


def tsp_of(case: dict) -> dict:
    lot = {
        "id": "lot_golden",
        "symbol": case.get("symbol", "600519.XSHG"),
        "cost_price": float(case["cost"]),
        "qty": 300,
        "target_pct": case["target"],
        "stop_pct": case["stop"],
        "remind_date": case.get("due", {}).get("date"),
        "lead_days": case.get("lead", 1),
    }
    try:
        validate_lot(lot)
    except ValueError as error:
        return {"error": str(error)}
    price_rule, date_rule = lot_to_rules(lot)
    out: dict = {"target": None, "stop": None, "logic": None, "cooldownSeconds": None, "date": None}
    if price_rule:
        for cond in price_rule["conditions"]:
            out["target" if cond["op"] == ">=" else "stop"] = cond["value"]
        out["logic"] = price_rule["logic"]
        out["cooldownSeconds"] = price_rule["cooldown_seconds"]
    if date_rule:
        remind, lead = date_rule["remind_date"], date_rule["lead_days"]
        window = [d for d in DAYS if date_rule_in_window(remind, lead, d)]
        out["date"] = {
            "remindDate": remind,
            "leadDays": lead,
            "windowStart": (date.fromisoformat(remind) - timedelta(days=lead)).isoformat(),
            "firstTradingDayInWindow": window[0] if window else None,
        }
    return out


def build() -> list[dict]:
    out = []
    for case in CASES:
        symbol = case.get("symbol", "600519.XSHG")
        tsp = tsp_of(case)
        item = {
            "name": case["name"],
            "input": {
                "lot": {"account": "a1", "trade": "t1", "symbol": symbol, "cost": case["cost"], "buyDay": BUY_DAY},
                "tick": float(case["tick"]),
                "targetPct": case["target"],
                "stopPct": case["stop"],
                "due": case.get("due"),
                "leadDays": case.get("lead", 1),
                "tradingDays": DAYS,
            },
            "tsp": tsp,
        }
        if case.get("error"):
            assert "error" in tsp
            item["expect"] = {"ok": False}
            out.append(item)
            continue
        ours = {
            "target": tick_round(case["cost"], case["target"], 1, case["tick"]) if case["target"] else None,
            "stop": tick_round(case["cost"], case["stop"], -1, case["tick"]) if case["stop"] else None,
            "due": ours_due(BUY_DAY, case.get("due"), case.get("lead", 1)),
            "roles": [r for r, on in (("target", case["target"]), ("stop", case["stop"]), ("due", case.get("due"))) if on],
            "repeat": "once",
        }
        item["expect"] = {"ok": True, **ours}
        diffs = []
        for key in ("target", "stop"):
            if ours[key] is not None and ours[key] != tsp[key]:
                diffs.append({"field": key, "tsp": tsp[key], "ours": ours[key], "why": WHY_TICK})
        due = case.get("due")
        if due and "holdDays" in due:
            diffs.append({"field": "due", "tsp": None, "ours": ours["due"],
                          "why": "TSP 只能写到期日; 我们还能写持有 N 个交易日 (买入日之后第 N 个交易日)"})
        elif due and ours["due"]["remindOn"] != tsp["date"]["windowStart"]:
            diffs.append({"field": "due", "tsp": tsp["date"], "ours": ours["due"], "why": WHY_DAYS})
        if tsp.get("logic") == "or" and ours["target"] is not None and ours["stop"] is not None:
            diffs.append({"field": "split", "tsp": "一条 OR 规则", "ours": "止盈、止损各一条",
                          "why": "告警簿一条只有一个条件; 拆开以后哪一边触发的、图上的两条线各自看得清"})
        if tsp.get("cooldownSeconds"):
            diffs.append({"field": "repeat", "tsp": "冷却 86400 秒, 条件成立期间每天再报", "ours": "触发一次",
                          "why": "触发后在告警面板里看得到「已触发」, 要再盯就恢复; 不每天重复推同一件事"})
        item["differences"] = diffs
        out.append(item)
    return out


if __name__ == "__main__":
    golden = {
        "_source": f"{SOURCE} backend/app/strategy/lots.py lot_to_rules / validate_lot, monitor_rules.py date_rule_in_window;"
        f" 由 packages/alerts/scripts/lots_reference.py 生成 ({'import 自 TSP' if IMPORTED else '用抄的函数体'})",
        "_rules": "tsp 是 TSP 跑出来的; expect 是我们的口径; differences 逐条列出有意不同的地方和原因, 没列的项两边相等",
        "cases": build(),
    }
    GOLDEN.write_text(json.dumps(golden, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"写了 {GOLDEN} ({len(golden['cases'])} 个样例)")
