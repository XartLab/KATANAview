# SPDX-License-Identifier: AGPL-3.0-only
"""模拟盘订单口径的金样例（#3044）：直接调用 tick-stock-panel（MIT）的 backend/app/strategy/paper.py 跑出期望值，
写成 packages/execution/src/paper-orders.golden.json，由 paper-orders.golden.test.ts 逐位对上。

用法（TSP 的 Python 依赖装在自己的虚拟环境里：polars、pydantic、tickflow，以及 TSP 仓库里的 tivelo-* 本地包）：
    python -I scripts/tsp/paper-orders-golden.py <TSP 仓库目录> > packages/execution/src/paper-orders.golden.json

读的 TSP 是提交 e86be45（2026-12-24 读）。行情的读取（日 K、前收、除权因子、ETF 权益、净值）在这里替换成场景里给的数，
其余照 TSP 原函数跑：create_account、create_order（资金预检与按金额折股）、settle_day（next_open / close 单撮合、
涨跌停排队顺延与过期、资金不够过期）、buy_fee / sell_fee、qty_from_amount、ETF 的滑点取整（tick_price）。
"""
from __future__ import annotations

import json
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "packages" / "tivelo-market-cn" / "src")]

from app.etf_rules import tick_price  # noqa: E402
from app.strategy import paper  # noqa: E402

CN = timezone(timedelta(hours=8))
SYMBOL = "600000.SH"

# 我们的 A 股默认费率（packages/execution/src/paper-defaults.ts）：佣金万 2.5、最低 5 元、卖出印花税万 5；TSP 没有过户费，比对时设 0。
COMMISSION = 0.00025
STAMP = 0.0005


def money(value: float) -> str:
    return f"{value:.2f}"


def run_scenario(scenario: dict) -> dict:
    """一个账户、一只股票，按天给开盘价、收盘价、前收；逐日 settle_day，记下每张单每天之后的状态。"""
    days = scenario["days"]
    bars = {day["day"]: day for day in days}
    clock = {"now": datetime.fromisoformat(f"{days[0]['day']}T07:00:00").replace(tzinfo=CN)}

    paper.read_daily_bar = lambda _d, _s, _a, day, include_high=False: (
        {"open": bars[day]["open"], "close": bars[day]["close"]} if day in bars and bars[day].get("open") else None
    )
    paper._prev_close = lambda _d, _s, _a, day: bars[day]["prevClose"] if day in bars else None
    paper._factor_on = lambda *_args, **_kw: None
    paper._etf_open = lambda *_args, **_kw: 0
    paper._book_etf = lambda *_args, **_kw: 0
    paper.paper_etf.payments = lambda *_args, **_kw: []
    paper.daily_nav = lambda *_args, **_kw: None
    paper.announced_weekday_closures = lambda: set()
    paper._now_iso = lambda: clock["now"].isoformat()

    with tempfile.TemporaryDirectory() as tmp:
        data = Path(tmp)
        paper.create_account(
            data,
            scenario["cash"],
            commission_pct=COMMISSION,
            stamp_tax_pct=STAMP,
            slippage_bps=0.0,
            queue_limit_orders=True,
        )
        out_days = []
        order_ids: dict[str, str] = {}
        for day in days:
            # 当天开盘前下单（08:00）：next_open 等当天开盘、close 等当天收盘
            clock["now"] = datetime.fromisoformat(f"{day['day']}T08:00:00").replace(tzinfo=CN)
            for placed in day.get("place", []):
                order, error = paper.create_order(
                    data,
                    SYMBOL,
                    placed["side"],
                    qty=placed["qty"],
                    order_type=placed["type"],
                    asset_type="stock",
                    ref_price=placed["ref"],
                )
                if error:
                    raise SystemExit(f"{scenario['name']}：下单被拒 {error}")
                order_ids[placed["key"]] = order["id"]
            cash_before = paper.get_account(data)["cash"]
            clock["now"] = datetime.fromisoformat(f"{day['day']}T15:30:00").replace(tzinfo=CN)
            paper.settle_day(data, day["day"])
            up, down = paper.limit_prices(day["prevClose"], SYMBOL, "stock")
            fills = {f["order_id"]: f for f in paper.load_fills(data) if f.get("date") == day["day"]}
            states = {}
            for key, oid in order_ids.items():
                order = paper.get_order(data, oid)
                fill = fills.get(oid)
                states[key] = {
                    "status": order["status"],
                    "postponed": order.get("postponed", 0),
                    **({"price": f"{fill['price']:.2f}", "fee": money(fill["fee"])} if fill else {}),
                }
            out_days.append(
                {
                    "day": day["day"],
                    "open": f"{day['open']:.2f}",
                    "close": f"{day['close']:.2f}",
                    "limits": {"up": f"{up:.2f}", "down": f"{down:.2f}"},
                    "cashBefore": money(cash_before),
                    "orders": states,
                }
            )
        placed = {
            item["key"]: {"side": item["side"], "qty": str(item["qty"]), "type": item["type"]}
            for day in days
            for item in day.get("place", [])
        }
        return {"name": scenario["name"], "cash": money(scenario["cash"]), "orders": placed, "days": out_days}


SCENARIOS = [
    {
        "name": "次日开盘买入按开盘价成交，今日收盘卖出按收盘价成交、收印花税",
        "cash": 100000.0,
        "days": [
            {"day": "2026-12-21", "prevClose": 10.00, "open": 10.23, "close": 10.41,
             "place": [{"key": "buy", "side": "buy", "qty": 1000, "type": "next_open", "ref": 10.00}]},
            {"day": "2026-12-22", "prevClose": 10.41, "open": 10.37, "close": 10.62,
             "place": [{"key": "sell", "side": "sell", "qty": 1000, "type": "close", "ref": 10.41}]},
        ],
    },
    {
        "name": "一字涨停顺延两天，第三天开盘成交",
        "cash": 100000.0,
        "days": [
            {"day": "2026-12-21", "prevClose": 10.00, "open": 11.00, "close": 11.00,
             "place": [{"key": "buy", "side": "buy", "qty": 500, "type": "next_open", "ref": 10.00}]},
            {"day": "2026-12-22", "prevClose": 11.00, "open": 12.10, "close": 12.10},
            {"day": "2026-12-23", "prevClose": 12.10, "open": 12.55, "close": 12.80},
        ],
    },
    {
        "name": "一字涨停连续四天：顺延三次后过期",
        "cash": 100000.0,
        "days": [
            {"day": "2026-12-21", "prevClose": 10.00, "open": 11.00, "close": 11.00,
             "place": [{"key": "buy", "side": "buy", "qty": 300, "type": "next_open", "ref": 10.00}]},
            {"day": "2026-12-22", "prevClose": 11.00, "open": 12.10, "close": 12.10},
            {"day": "2026-12-23", "prevClose": 12.10, "open": 13.31, "close": 13.31},
            {"day": "2026-12-24", "prevClose": 13.31, "open": 14.64, "close": 14.64},
        ],
    },
    {
        "name": "收盘单碰收盘封涨停：转次日开盘成交",
        "cash": 100000.0,
        "days": [
            {"day": "2026-12-21", "prevClose": 20.00, "open": 20.40, "close": 22.00,
             "place": [{"key": "buy", "side": "buy", "qty": 200, "type": "close", "ref": 20.40}]},
            {"day": "2026-12-22", "prevClose": 22.00, "open": 21.87, "close": 21.50},
        ],
    },
    {
        "name": "一字跌停卖不出顺延一天，次日开盘卖出",
        "cash": 100000.0,
        "days": [
            {"day": "2026-12-21", "prevClose": 8.00, "open": 8.06, "close": 8.10,
             "place": [{"key": "buy", "side": "buy", "qty": 2000, "type": "next_open", "ref": 8.00}]},
            {"day": "2026-12-22", "prevClose": 8.10, "open": 7.29, "close": 7.29,
             "place": [{"key": "sell", "side": "sell", "qty": 2000, "type": "next_open", "ref": 8.10}]},
            {"day": "2026-12-23", "prevClose": 7.29, "open": 7.13, "close": 7.02},
        ],
    },
    {
        "name": "开盘大幅高开，资金不够：过期",
        "cash": 10300.0,
        "days": [
            {"day": "2026-12-21", "prevClose": 10.00, "open": 10.36, "close": 10.50,
             "place": [{"key": "buy", "side": "buy", "qty": 1000, "type": "next_open", "ref": 10.00}]},
        ],
    },
]


def fee_vectors() -> list[dict]:
    """TSP 舍入到分用 Python 的 round（浮点，半分处不确定），所以不取正好落在半分上的成交额。"""
    rows = []
    for qty, price in [(100, 10.0), (1000, 10.23), (3700, 15.88), (200, 1234.56), (100, 3.21), (48000, 7.77)]:
        rows.append(
            {
                "qty": str(qty),
                "price": f"{price}",
                "buy": money(paper.buy_fee(qty, price, COMMISSION)),
                "sell": money(paper.sell_fee(qty, price, COMMISSION, STAMP)),
            }
        )
    return rows


def amount_vectors() -> list[dict]:
    rows = []
    for amount, ref in [(10000, 10.0), (10000, 10.01), (9999.99, 10.0), (50, 10.0), (123456.78, 3.21), (1e6, 1789.0), (100, 0.99)]:
        rows.append({"amount": f"{amount}", "ref": f"{ref}", "qty": str(paper.qty_from_amount(amount, ref))})
    return rows


def precheck_vectors() -> list[dict]:
    """create_order 的买入资金预检：通过与否（我们多算过户费，比对时过户费设 0）。"""
    rows = []
    with tempfile.TemporaryDirectory() as tmp:
        for cash, qty, ref, bps in [
            (10030.0, 1000, 10.0, 5.0),
            (10004.0, 1000, 10.0, 5.0),
            (10010.0, 1000, 10.0, 0.0),
            (10004.9, 1000, 10.0, 0.0),
            (20000.0, 1900, 10.5, 10.0),
            (19990.0, 1900, 10.5, 10.0),
        ]:
            data = Path(tmp) / f"a{len(rows)}"
            paper.create_account(data, cash, commission_pct=COMMISSION, stamp_tax_pct=STAMP, slippage_bps=bps)
            order, error = paper.create_order(
                data, SYMBOL, "buy", qty=qty, order_type="next_open", asset_type="stock", ref_price=ref
            )
            rows.append({"cash": money(cash), "qty": str(qty), "ref": f"{ref}", "bps": f"{bps:g}", "ok": order is not None})
    return rows


def slippage_vectors() -> list[dict]:
    """滑点按最小价位 ROUND_HALF_UP 取整：TSP 的 ETF 路径（_fill_order 788–791 行，tick_price，0.001 元）；
    股票按同一个公式取 0.01 元（TSP 股票留 4 位小数，我们按交易所价位取整，见 paper-orders.ts）。"""
    rows = []
    for raw, side, bps in [(1.234, "buy", 5), (1.234, "sell", 5), (3.0, "buy", 200), (0.501, "sell", 37), (2.718, "buy", 0.5)]:
        slip = Decimal(str(bps)) / 10000
        price = tick_price(Decimal(str(raw)) * (1 + slip if side == "buy" else 1 - slip))
        rows.append({"tick": "0.001", "raw": f"{raw}", "side": side, "bps": f"{bps:g}", "price": f"{price:.3f}"})
    for raw, side, bps in [(10.0, "buy", 5), (10.0, "sell", 5), (25.37, "buy", 12), (6.66, "sell", 200), (100.0, "buy", 49)]:
        slip = Decimal(str(bps)) / 10000
        price = (Decimal(str(raw)) * (1 + slip if side == "buy" else 1 - slip)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        rows.append({"tick": "0.01", "raw": f"{raw}", "side": side, "bps": f"{bps:g}", "price": f"{price:.2f}"})
    return rows


def main() -> None:
    out = {
        "_source": "tick-stock-panel（MIT）提交 e86be45 backend/app/strategy/paper.py，由 scripts/tsp/paper-orders-golden.py 直接调用原函数跑出（2026-12-24，#3044）",
        "_rates": {"commissionRate": str(COMMISSION), "commissionMin": "5", "stampRate": str(STAMP), "transferRate": "0"},
        "fees": fee_vectors(),
        "amounts": amount_vectors(),
        "prechecks": precheck_vectors(),
        "slippage": slippage_vectors(),
        "scenarios": [run_scenario(s) for s in SCENARIOS],
    }
    json.dump(out, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")


main()
