#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Mutation testing harness for packages/pine-engine/src/broker.rs against proof parity tests."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import List, Optional


@dataclass(frozen=True)
class Mutant:
    id: str
    category: str
    function: str
    description: str
    line_hint: int
    old: str
    new: str


MUTANTS: List[Mutant] = [
    # ── A. Comparison / Boundary Flips (12) ──
    Mutant("M01", "boundary", "PriceTick::snap", "半跳取整边界 >= 改 >", 56,
           "let ticks = if quotient - whole >= threshold {",
           "let ticks = if quotient - whole > threshold {"),
    Mutant("M02", "boundary", "PriceTick::snap", "半跳上取整丢 +1", 57,
           "            whole + 1.0\n        } else {\n            whole",
           "            whole\n        } else {\n            whole"),
    Mutant("M03", "boundary", "risk_limit_reached", "现金风控限额 >= 改 <", 95,
           "RiskLimit::Cash(amount) => loss >= amount - EPSILON,",
           "RiskLimit::Cash(amount) => loss < amount - EPSILON,"),
    Mutant("M04", "boundary", "risk_limit_reached", "百分比风控限额 >= 改 <", 97,
           "peak > 0.0 && loss / peak * 100.0 >= percent - EPSILON",
           "peak > 0.0 && loss / peak * 100.0 < percent - EPSILON"),
    Mutant("M05", "boundary", "can_afford", "保证金可负担校验 <= 改 >", 594,
           "if needed <= available + 1e-9 * needed.max(1.0) {",
           "if needed > available + 1e-9 * needed.max(1.0) {"),
    Mutant("M06", "boundary", "can_afford", "保证金比例免检 <= 0 改 >= 0", 583,
           "if ratio <= 0.0 || added <= EPSILON {",
           "if ratio >= 0.0 || added <= EPSILON {"),
    Mutant("M07", "boundary", "check_ruin", "破产判定 <= 改 >=", 657,
           "if self.equity(price) <= RUIN_SHARE * self.settings.initial_capital {",
           "if self.equity(price) >= RUIN_SHARE * self.settings.initial_capital {"),
    Mutant("M08", "boundary", "go_broke", "破产缺口判定 left < 0 改 left > 0", 669,
           "        if left < 0.0 {\n            short = -left;\n        }",
           "        if left > 0.0 {\n            short = -left;\n        }"),
    Mutant("M09", "boundary", "consider", "触发候选择近 <= 改 >=", 1651,
           "(current.distance, current.sequence) <= (candidate.distance, candidate.sequence)",
           "(current.distance, current.sequence) >= (candidate.distance, candidate.sequence)"),
    Mutant("M10", "boundary", "consider", "同距平局先来优先 <= 改 <", 1651,
           "(current.distance, current.sequence) <= (candidate.distance, candidate.sequence)",
           "(current.distance, current.sequence) < (candidate.distance, candidate.sequence)"),
    Mutant("M11", "boundary", "reach", "向上触达起点边界 >= 改 >", 1661,
           "        if p0 >= level {\n            return Some((p0, 0.0));\n        }",
           "        if p0 > level {\n            return Some((p0, 0.0));\n        }"),
    Mutant("M12", "boundary", "reach", "向下触达终点边界 <= 改 <", 1671,
           "        if p1 <= level {\n            return Some((level, p0 - level));\n        }",
           "        if p1 < level {\n            return Some((level, p0 - level));\n        }"),

    # ── B. Commission & Accounting Math (12) ──
    Mutant("M13", "accounting", "commission", "百分比手续费漏乘数量", 1136,
           "CommissionType::Percent => quantity * price * self.settings.commission_value / 100.0,",
           "CommissionType::Percent => price * self.settings.commission_value / 100.0,"),
    Mutant("M14", "accounting", "commission", "百分比手续费漏乘价格", 1136,
           "CommissionType::Percent => quantity * price * self.settings.commission_value / 100.0,",
           "CommissionType::Percent => quantity * self.settings.commission_value / 100.0,"),
    Mutant("M15", "accounting", "commission", "按合约手续费漏乘数量", 1137,
           "CommissionType::CashPerContract => quantity * self.settings.commission_value,",
           "CommissionType::CashPerContract => self.settings.commission_value,"),
    Mutant("M16", "accounting", "commission", "按单手续费忽视 charges_order 重复收取", 1139,
           "                if charges_order {\n                    self.settings.commission_value\n                } else {\n                    0.0\n                }",
           "                let _ = charges_order;\n                self.settings.commission_value"),
    Mutant("M17", "accounting", "open_profit", "未平仓浮盈多空方向反转", 514,
           "        for trade in &self.open_trades[..self.open_len] {\n            let dir = if trade.is_long { 1.0 } else { -1.0 };\n            sum += dir * (price - trade.entry_price) * trade.quantity;",
           "        for trade in &self.open_trades[..self.open_len] {\n            let dir = if trade.is_long { -1.0 } else { 1.0 };\n            sum += dir * (price - trade.entry_price) * trade.quantity;"),
    Mutant("M18", "accounting", "open_profit", "未平仓浮盈漏乘数量", 515,
           "sum += dir * (price - trade.entry_price) * trade.quantity;",
           "sum += dir * (price - trade.entry_price);"),
    Mutant("M19", "accounting", "equity", "权益未平仓入场手续费减号改加号", 522,
           "        self.settings.initial_capital + self.net_profit + self.open_profit(price)\n            - self.open_entry_commission()",
           "        self.settings.initial_capital + self.net_profit + self.open_profit(price)\n            + self.open_entry_commission()"),
    Mutant("M20", "accounting", "margin_equity", "保证金权益误扣未平仓入场手续费", 578,
           "    fn margin_equity(&self, price: f64) -> f64 {\n        self.settings.initial_capital + self.net_profit + self.open_profit(price)\n    }",
           "    fn margin_equity(&self, price: f64) -> f64 {\n        self.equity(price)\n    }"),
    Mutant("M21", "accounting", "settle", "平仓结算多空方向反转", 1448,
           "let direction = if trade.is_long { 1.0 } else { -1.0 };",
           "let direction = if trade.is_long { -1.0 } else { 1.0 };"),
    Mutant("M22", "accounting", "settle", "平仓结算漏扣出场手续费", 1450,
           "(price - trade.entry_price) * direction * closing - entry_share - exit_commission;",
           "(price - trade.entry_price) * direction * closing - entry_share;"),
    Mutant("M23", "accounting", "settle", "平仓结算漏扣入场手续费", 1450,
           "(price - trade.entry_price) * direction * closing - entry_share - exit_commission;",
           "(price - trade.entry_price) * direction * closing - exit_commission;"),
    Mutant("M24", "accounting", "settle", "多笔平仓按单手续费每笔重复扣", 1447,
           "            let exit_commission = self.commission(closing, price, !charged_order);\n            charged_order = true;",
           "            let exit_commission = self.commission(closing, price, true);\n            charged_order = true;"),

    # ── C. Intrabar Ordering & Stop-vs-Limit (12) ──
    Mutant("M25", "intrabar", "price_path", "柱内路径先高后低与先低后高反转", 988,
           "let toward_high_first = (bar.open - bar.high).abs() < (bar.open - bar.low).abs();",
           "let toward_high_first = (bar.open - bar.high).abs() > (bar.open - bar.low).abs();"),
    Mutant("M26", "intrabar", "price_path", "柱内路径等距平局先低改先高", 988,
           "let toward_high_first = (bar.open - bar.high).abs() < (bar.open - bar.low).abs();",
           "let toward_high_first = (bar.open - bar.high).abs() <= (bar.open - bar.low).abs();"),
    Mutant("M27", "intrabar", "next_trigger", "同距触发先止损改成先止盈", 1522,
           """                        if let Some(stop) = stop
                            && let Some(hit) = stop_hit(
                                stop,
                                !trade.is_long,
                                from,
                                to,
                                opening
                                    .filter(|&bar| trade.entry_bar < bar)
                                    .and_then(|_| self.last_close),
                            )
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, trade_index, true),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }
                        if let Some(limit) = limit
                            && let Some(hit) = reach(limit, trade.is_long, from, to)
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, trade_index, false),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }""",
           """                        if let Some(limit) = limit
                            && let Some(hit) = reach(limit, trade.is_long, from, to)
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, trade_index, false),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }
                        if let Some(stop) = stop
                            && let Some(hit) = stop_hit(
                                stop,
                                !trade.is_long,
                                from,
                                to,
                                opening
                                    .filter(|&bar| trade.entry_bar < bar)
                                    .and_then(|_| self.last_close),
                            )
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, trade_index, true),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }"""),
    Mutant("M28", "intrabar", "next_trigger", "出场止损触发方向反转", 1525,
           "                            && let Some(hit) = stop_hit(\n                                stop,\n                                !trade.is_long,",
           "                            && let Some(hit) = stop_hit(\n                                stop,\n                                trade.is_long,"),
    Mutant("M29", "intrabar", "next_trigger", "出场止盈触发方向反转", 1544,
           "&& let Some(hit) = reach(limit, trade.is_long, from, to)",
           "&& let Some(hit) = reach(limit, !trade.is_long, from, to)"),
    Mutant("M30", "intrabar", "next_trigger", "开仓当根柱误用前收价触发止损", 1529,
           ".filter(|&bar| trade.entry_bar < bar)",
           ".filter(|&bar| trade.entry_bar <= bar)"),
    Mutant("M31", "intrabar", "stop_hit", "跳空缺口忽略前收价 prior 触发", 1680,
           "if prior.is_some_and(|close| reach(level, buy, close, close).is_some()) {",
           "if false && prior.is_some_and(|close| reach(level, buy, close, close).is_some()) {"),
    Mutant("M32", "intrabar", "reach", "向上触达距离写成负值 p0 - level", 1665,
           "return Some((level, level - p0));",
           "return Some((level, p0 - level));"),
    Mutant("M33", "intrabar", "entry_trigger", "入场止损单触发方向反转", 1696,
           "&& let Some(hit) = stop_hit(stop, order.is_long, from, to, prior)",
           "&& let Some(hit) = stop_hit(stop, !order.is_long, from, to, prior)"),
    Mutant("M34", "intrabar", "entry_trigger", "止损限价入场单误直接市价成交", 1701,
           "        } else {\n            TriggerAction::Activate(order_index)\n        };",
           "        } else {\n            TriggerAction::FillEntry(order_index, true)\n        };"),
    Mutant("M35", "intrabar", "exit_levels", "profit_ticks 方向加减号反转", 1734,
           ".map(|ticks| trade.entry_price + dir * ticks * tick.size)",
           ".map(|ticks| trade.entry_price - dir * ticks * tick.size)"),
    Mutant("M36", "intrabar", "exit_levels", "loss_ticks 方向加减号反转", 1739,
           ".map(|ticks| trade.entry_price - dir * ticks * tick.size)",
           ".map(|ticks| trade.entry_price + dir * ticks * tick.size)"),

    # ── D. Order Placement, Cancellation & OCA (12) ──
    Mutant("M37", "orders_oca", "cancel", "撤单只删第一张同名挂单（撤单漏一张）", 913,
           """        let mut w = 0;
        for r in 0..self.order_len {
            if self.orders[r].id != id {
                if w != r {
                    self.orders[w] = self.orders[r];
                }
                w += 1;
            }
        }
        self.order_len = w;""",
           """        let mut w = 0;
        let mut removed_one = false;
        for r in 0..self.order_len {
            if !removed_one && self.orders[r].id == id {
                removed_one = true;
                continue;
            }
            if w != r {
                self.orders[w] = self.orders[r];
            }
            w += 1;
        }
        self.order_len = w;"""),
    Mutant("M38", "orders_oca", "cancel", "撤单失效不删任何挂单", 915,
           "if self.orders[r].id != id {",
           "if true || self.orders[r].id != id {"),
    Mutant("M39", "orders_oca", "cancel_all", "cancel_all 漏清空挂单", 926,
           "    pub fn cancel_all(&mut self) {\n        self.order_len = 0;\n    }",
           "    pub fn cancel_all(&mut self) {\n        let _ = self.order_len;\n    }"),
    Mutant("M40", "orders_oca", "place", "同名出场单覆盖不同 from_entry 的出场单", 855,
           "                        && other.id == order.id\n                        && other.from_entry == order.from_entry",
           "                        && other.id == order.id"),
    Mutant("M41", "orders_oca", "place", "同名入场挂单不替换导致重复堆积", 850,
           "other.kind.is_entry_like() && other.id == order.id",
           "false && other.kind.is_entry_like() && other.id == order.id"),
    Mutant("M42", "orders_oca", "place", "破产后仍允许新下挂单", 839,
           "if self.halt != Halt::Running || self.ruin.is_some() {",
           "if self.halt != Halt::Running {"),
    Mutant("M43", "orders_oca", "apply_oca", "OCA Cancel 只撤同组第一张（撤单漏一张）", 1310,
           """                let mut w = 0;
                for r in 0..self.order_len {
                    let in_group = self.orders[r].kind.is_entry_like()
                        && self.orders[r].oca_kind.is_some()
                        && self.orders[r].oca_name == name;
                    if !in_group {
                        if w != r {
                            self.orders[w] = self.orders[r];
                        }
                        w += 1;
                    }
                }
                self.order_len = w;""",
           """                let mut w = 0;
                let mut removed_one = false;
                for r in 0..self.order_len {
                    let in_group = self.orders[r].kind.is_entry_like()
                        && self.orders[r].oca_kind.is_some()
                        && self.orders[r].oca_name == name;
                    if in_group && !removed_one {
                        removed_one = true;
                        continue;
                    }
                    if w != r {
                        self.orders[w] = self.orders[r];
                    }
                    w += 1;
                }
                self.order_len = w;"""),
    Mutant("M44", "orders_oca", "apply_oca", "OCA Cancel 失效不撤同组挂单", 1315,
           "                    if !in_group {",
           "                    if true || !in_group {"),
    Mutant("M45", "orders_oca", "apply_oca", "OCA Cancel 误撤其他 OCA 组挂单", 1314,
           "&& self.orders[r].oca_name == name;",
           "&& (true || self.orders[r].oca_name == name);"),
    Mutant("M46", "orders_oca", "apply_oca", "OCA Reduce 减仓数量写成加仓", 1341,
           "let left = qty - filled;",
           "let left = qty + filled;"),
    Mutant("M47", "orders_oca", "apply_oca", "OCA Reduce 减至零以下未删挂单", 1342,
           "if left <= EPSILON {",
           "if false && left <= EPSILON {"),
    Mutant("M48", "orders_oca", "finish_batch", "绑定失效后漏清理僵尸出场单", 1103,
           "            if bw == 0 {\n                self.remove_order(i);\n            }",
           "            if false && bw == 0 {\n                self.remove_order(i);\n            }"),

    # ── E. Margin, Margin Call & Ruin (10) ──
    Mutant("M49", "margin_ruin", "margin_call", "强平倍数 4.0 改成 2.0", 15,
           "const MARGIN_CALL_MULTIPLE: f64 = 4.0;",
           "const MARGIN_CALL_MULTIPLE: f64 = 2.0;"),
    Mutant("M50", "margin_ruin", "margin_call", "强平覆盖量向下取整改成向上取整", 619,
           "let cover = ((loss.abs() / price) / step).floor() * step;",
           "let cover = ((loss.abs() / price) / step).ceil() * step;"),
    Mutant("M51", "margin_ruin", "margin_call", "强平可用保证金减号改成加号", 613,
           "let available = self.margin_equity(price) - value * ratio;",
           "let available = self.margin_equity(price) + value * ratio;"),
    Mutant("M52", "margin_ruin", "margin_ratio", "多空保证金比例读取互换", 568,
           "        let percent = if is_long {\n            self.settings.margin_long\n        } else {\n            self.settings.margin_short\n        };",
           "        let percent = if is_long {\n            self.settings.margin_short\n        } else {\n            self.settings.margin_long\n        };"),
    Mutant("M53", "margin_ruin", "can_afford", "加仓保证金校验漏算已有持仓", 592,
           "let needed = (held + added) * price * ratio;",
           "let needed = added * price * ratio;"),
    Mutant("M54", "margin_ruin", "can_afford", "保证金已有持仓未按同方向过滤", 588,
           "            if trade.is_long == order.is_long {\n                held += trade.quantity;\n            }",
           "            let _ = trade.is_long;\n            held += trade.quantity;"),
    Mutant("M55", "margin_ruin", "ruin_price", "破产价计算负号丢失", 649,
           "Some(-base / size)",
           "Some(base / size)"),
    Mutant("M56", "margin_ruin", "go_broke", "破产后漏清空挂单", 665,
           "    fn go_broke(&mut self, price: f64, context: &BarContext) {\n        self.order_len = 0;",
           "    fn go_broke(&mut self, price: f64, context: &BarContext) {\n        let _ = self.order_len;"),
    Mutant("M57", "margin_ruin", "go_broke", "破产后净盈亏未封顶至 -initial_capital", 679,
           "            self.net_profit -= left;",
           "            let _ = left;"),
    Mutant("M58", "margin_ruin", "go_broke", "破产缺口 short 未记录", 670,
           "            short = -left;",
           "            short = 0.0;"),

    # ── F. Partial Close, Slippage, Sizing, Pyramiding, Risk (14) ──
    Mutant("M59", "partial_slip_risk", "settle", "分批平仓按整笔而非比例分摊入场手续费", 1445,
           "let entry_share = trade.entry_commission * (closing / trade.quantity);",
           "let entry_share = trade.entry_commission;"),
    Mutant("M60", "partial_slip_risk", "settle", "分批平仓后剩仓漏扣已分摊入场手续费", 1497,
           "                self.open_trades[index].entry_commission -= entry_share;",
           "                let _ = entry_share;"),
    Mutant("M61", "partial_slip_risk", "settle", "全平误走分批分支保留零数量残仓", 1493,
           "if closing >= trade.quantity - EPSILON {",
           "if closing > trade.quantity + EPSILON {"),
    Mutant("M62", "partial_slip_risk", "exit_quantity", "strategy.exit 忽略 qty_percent 总是全平", 204,
           ".or_else(|| self.quantity_percent.map(|p| trade.quantity * p / 100.0))",
           ".or_else(|| self.quantity_percent.map(|_| trade.quantity))"),
    Mutant("M63", "partial_slip_risk", "apply_exit", "分批出场漏标记 reduced 导致重复触发", 1638,
           "                        b.reduced = true;",
           "                        let _ = b;"),
    Mutant("M64", "partial_slip_risk", "apply_exit", "出场平一笔后漏回插出场单影响剩余加仓笔", 1643,
           "            self.push_order(order);",
           "            let _ = order;"),
    Mutant("M65", "partial_slip_risk", "execute_close", "strategy.close 忽略 qty_percent 总是全平", 1379,
           ".or_else(|| order.quantity_percent.map(|p| total * p / 100.0))",
           ".or_else(|| order.quantity_percent.map(|_| total))"),
    Mutant("M66", "partial_slip_risk", "slipped", "滑点方向写反（买入减滑点卖出加滑点）", 1112,
           "        if buying {\n            price + amount\n        } else {\n            price - amount\n        }",
           "        if buying {\n            price - amount\n        } else {\n            price + amount\n        }"),
    Mutant("M67", "partial_slip_risk", "slipped", "滑点计算归零失效", 1111,
           "let amount = self.settings.slippage as f64 * mintick;",
           "let amount = 0.0 * (self.settings.slippage as f64 * mintick);"),
    Mutant("M68", "partial_slip_risk", "apply_exit", "限价止盈误施加滑点", 1607,
           "        let price = if via_stop {\n            self.slipped(trigger_price, !trade.is_long, context.mintick)\n        } else {\n            trigger_price\n        };",
           "        let price = self.slipped(trigger_price, !trade.is_long, context.mintick);"),
    Mutant("M69", "partial_slip_risk", "execute_entry", "加仓上限 pyramiding 越界多开一笔", 1194,
           "if same_side >= self.settings.pyramiding.max(1) {",
           "if same_side > self.settings.pyramiding.max(1) {"),
    Mutant("M70", "partial_slip_risk", "execute_entry", "strategy.order 反手漏扣减平仓数量", 1236,
           "                    remaining -= reduce;",
           "                    let _ = reduce;"),
    Mutant("M71", "partial_slip_risk", "default_quantity", "按权益百分比下单误用初始资金而非实时权益", 1128,
           "self.equity(price).max(0.0) * self.settings.quantity_value / 100.0 / price",
           "self.settings.initial_capital * self.settings.quantity_value / 100.0 / price"),
    Mutant("M72", "partial_slip_risk", "execute_entry", "max_position_size 最大持仓风控上限失效", 1209,
           "quantity = quantity.min((most - held).max(0.0));",
           "let _ = (most, held);"),
]


def apply_mutant(source: str, m: Mutant) -> str:
    count = source.count(m.old)
    if count != 1:
        raise ValueError(f"{m.id} ({m.function}): expected 1 match for snippet, found {count}")
    return source.replace(m.old, m.new, 1)


def main() -> int:
    ap = argparse.ArgumentParser(description="Run mutation testing against broker.rs")
    ap.add_argument("--repo", default=str(Path(__file__).resolve().parents[4]),
                    help="Path to KATANAview repository root")
    ap.add_argument("--test-target", default="vectors_parity",
                    help="Cargo integration test target name (or comma-separated list)")
    ap.add_argument("--dry-run", action="store_true",
                    help="Only verify all mutant anchors match uniquely")
    ap.add_argument("--only", default="", help="Comma-separated mutant IDs to run")
    ap.add_argument("--out", default="", help="Optional JSON output report path")
    args = ap.parse_args()

    repo = Path(args.repo)
    broker_path = repo / "packages/pine-engine/src/broker.rs"
    engine_dir = repo / "packages/pine-engine"
    original = broker_path.read_text(encoding="utf-8")

    selected = MUTANTS
    if args.only:
        want = {x.strip() for x in args.only.split(",") if x.strip()}
        selected = [m for m in MUTANTS if m.id in want]

    # Verify all anchors before touching disk
    for m in selected:
        _ = apply_mutant(original, m)
    print(f"Verified {len(selected)}/{len(MUTANTS)} mutant anchors uniquely in {broker_path}")
    if args.dry_run:
        return 0

    test_targets = [t.strip() for t in args.test_target.split(",") if t.strip()]
    env = os.environ.copy()
    env["PATH"] = f"{os.path.expanduser('~')}/.cargo/bin:{env.get('PATH', '')}"

    def run_suite() -> tuple[str, str]:
        cmd = ["cargo", "test", "--quiet"]
        for t in test_targets:
            cmd.extend(["--test", t])
        try:
            p = subprocess.run(
                cmd,
                cwd=str(engine_dir),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=30,
            )
        except subprocess.TimeoutExpired:
            return "KILLED", "timeout (30s, infinite loop / hang)"
        combined = (p.stdout + "\n" + p.stderr).strip()
        if p.returncode == 0:
            return "SURVIVED", ""
        if "error[E" in combined or "could not compile" in combined:
            return "COMPILE_ERROR", combined[-400:]
        # Find first failing test name
        failed = [ln.strip() for ln in combined.splitlines() if "FAILED" in ln or "panicked at" in ln]
        return "KILLED", " | ".join(failed[:3])[:260]

    # Baseline check
    t0 = time.time()
    base_status, base_detail = run_suite()
    if base_status != "SURVIVED":
        print(f"ERROR: baseline test suite did not pass ({base_status}): {base_detail}", file=sys.stderr)
        return 2
    print(f"Baseline passed in {time.time() - t0:.2f}s for targets={test_targets}")

    results = []
    killed = 0
    survived = 0
    compile_err = 0

    try:
        for idx, m in enumerate(selected, 1):
            mutated = apply_mutant(original, m)
            broker_path.write_text(mutated, encoding="utf-8")
            mt0 = time.time()
            status, detail = run_suite()
            dt = time.time() - mt0
            if status == "KILLED":
                killed += 1
            elif status == "SURVIVED":
                survived += 1
            else:
                compile_err += 1
            results.append({
                **asdict(m),
                "status": status,
                "elapsed_s": round(dt, 2),
                "detail": detail,
            })
            print(f"[{idx:02d}/{len(selected):02d}] {m.id} {status:13s} ({dt:4.1f}s) [{m.category}:{m.function}] {m.description}")
            sys.stdout.flush()
    finally:
        broker_path.write_text(original, encoding="utf-8")

    valid = killed + survived
    rate = (100.0 * killed / valid) if valid else 0.0
    print("\n=== SUMMARY ===")
    print(f"Targets : {','.join(test_targets)}")
    print(f"Total   : {len(selected)} (valid={valid}, compile_err={compile_err})")
    print(f"Killed  : {killed}/{valid} ({rate:.1f}%)")
    print(f"Survived: {survived}/{valid}")

    by_cat = {}
    for r in results:
        c = r["category"]
        by_cat.setdefault(c, [0, 0])
        if r["status"] == "KILLED":
            by_cat[c][0] += 1
        if r["status"] in ("KILLED", "SURVIVED"):
            by_cat[c][1] += 1
    for c, (k, v) in by_cat.items():
        print(f"  {c:20s}: {k:2d}/{v:2d} ({100.0*k/v if v else 0:.1f}%)")

    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(json.dumps({
            "targets": test_targets,
            "total": len(selected),
            "valid": valid,
            "killed": killed,
            "survived": survived,
            "compile_err": compile_err,
            "kill_rate_pct": round(rate, 2),
            "by_category": by_cat,
            "results": results,
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
