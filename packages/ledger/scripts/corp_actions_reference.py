# SPDX-License-Identifier: AGPL-3.0-only
"""A 股模拟盘除权与分红 (#2984, TSP P11) 的参考实现: 照 TSP 口径另写一份, 跑出金样例, TS 实现 (src/corp-actions.ts) 逐位对上.

口径出处 (shy3130/tick-stock-panel@2fcd39711319c5fe7eeefee65410eebd1597eb37, MIT, 2026-12-22 读):
- backend/app/strategy/paper_etf.py 的 apportion: 批次按累计股数分摊, 每批 = 累计 * 后 // 前 - 已分; 红利按分累计分摊, 总成本不变;
  opening_actions: 账户红利 = 登记股数 * 每股红利, 舍入到分 (ROUND_HALF_UP);
- backend/app/strategy/paper.py: 盘后管道幂等 (同一 symbol 同日只应用一次); 红利归除息日开盘前的持有人, 不分给当日新买的批次 (1603-1615 行);
- packages/tivelo-data/src/tivelo_data/adapters/cn_ex_rights.py: 参考价 = (前收 - 每股派现) / (1 + 每股送转), floor(ref / 价位 + 1/2) * 价位;
- packages/tivelo-contracts/src/tivelo_contracts/execution.py: split / dividend_accrual / dividend_payment 三种记录.
我们加的口径 (同 corp-actions.ts 文件头): 送转零碎股舍去; 红利税按财税〔2015〕101 号到账不扣, 卖出时按批次持有期补扣
(持有到卖出日前一日 <= 1 个月 20%, <= 1 年 10%, 否则 0; 月按自然月对日, 月末对齐); 现金红利发放日缺省同除权日.

用法 (在仓库根目录):
    python3 packages/ledger/scripts/corp_actions_reference.py
写 packages/ledger/src/corp-actions.vectors.json. 只用标准库. 除法按台账的十进制口径 (决策记录 0014: 18 位小数, 四舍六入五成双) 截一次,
样例的数都挑成除得尽或只在这一步截, 所以能逐位比.
"""
from __future__ import annotations

import calendar
import json
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_DOWN, ROUND_HALF_EVEN, ROUND_HALF_UP, Decimal, getcontext
from fractions import Fraction
from pathlib import Path

getcontext().prec = 60
HERE = Path(__file__).resolve().parent
VECTORS = HERE.parent / "src" / "corp-actions.vectors.json"
BJ = timezone(timedelta(hours=8))
Q18 = Decimal("1e-18")
CENT = Decimal("0.01")


def d(text) -> Decimal:
    return Decimal(str(text))


def canon(value: Decimal) -> str:
    """bignumber.js 的 toFixed(): 不带多余的零, 不写指数."""
    if value == 0:
        return "0"
    text = f"{value.normalize():f}"
    return text


def div(a: Decimal, b: Decimal) -> Decimal:
    """台账的除法: 18 位小数, 四舍六入五成双 (num.ts)."""
    return (a / b).quantize(Q18, rounding=ROUND_HALF_EVEN)


def ms(day: str, clock: str = "00:00") -> int:
    """北京时间的 'YYYY-MM-DD' + 'HH:MM' -> UTC 毫秒."""
    y, m, dd = map(int, day.split("-"))
    hh, mm = map(int, clock.split(":"))
    return int(datetime(y, m, dd, hh, mm, tzinfo=BJ).timestamp() * 1000)


def bj_day(time_ms: int) -> str:
    return datetime.fromtimestamp(time_ms / 1000, BJ).date().isoformat()


def add_months(day: str, months: int) -> str:
    y, m, dd = map(int, day.split("-"))
    total = y * 12 + (m - 1) + months
    y2, m2 = divmod(total, 12)
    last = calendar.monthrange(y2, m2 + 1)[1]
    return date(y2, m2 + 1, min(dd, last)).isoformat()


def tax_rate(buy_day: str, sell_day: str) -> Decimal:
    last = (date.fromisoformat(sell_day) - timedelta(days=1)).isoformat()
    if last <= add_months(buy_day, 1):
        return Decimal("0.2")
    if last <= add_months(buy_day, 12):
        return Decimal("0.1")
    return Decimal(0)


def reference(prev_close: str, cash_per_share: Decimal, bonus_per_share: Decimal, tick: str) -> str:
    exact = (Fraction(prev_close) - Fraction(cash_per_share)) / (1 + Fraction(bonus_per_share))
    step = Fraction(tick)
    ticks = int(exact / step + Fraction(1, 2))  # floor(x + 1/2), 正数
    return canon(Decimal(ticks) * d(tick))


def apportion(lots: list[dict], before: Decimal, after: Decimal, cash: Decimal) -> list[dict]:
    """TSP paper_etf.apportion 的写法: 累计分摊股数与分, 一批分到 0 股就把成本和红利并进下一批."""
    if before <= 0:
        return lots
    cents = int((cash * 100).to_integral_value(rounding=ROUND_DOWN))
    units = allocated = credited = 0
    carry_cost = carry_income = Decimal(0)
    out = []
    for lot in lots:
        units_d = Decimal(units) + lot["qty"]
        units = units_d
        target = int(units_d * after // before)
        accrued = int(units_d * cents // before)
        cost = carry_cost + lot["cost"]
        income = carry_income + lot["income"] + Decimal(accrued - credited) / 100
        credited = accrued
        if target == allocated:
            carry_cost, carry_income = cost, income
            continue
        out.append({**lot, "qty": Decimal(target - allocated), "cost": cost, "income": income})
        allocated = target
        carry_cost = carry_income = Decimal(0)
    if out and (carry_cost or carry_income):
        out[-1]["cost"] += carry_cost
        out[-1]["income"] += carry_income
    return out


def replay(trades: list[dict], flows: list[dict], until: float):
    """按 (时刻, 应收 < 送转 < 成交, seq, id) 重放, until 之前 (不含)."""
    items = [(f["time"], 0, 0, f["id"], "flow", f) for f in flows if f["corp"]["kind"] == "dividendAccrual"]
    items += [(t["time"], 1 if t.get("corp") else 2, t["seq"], t["id"], "trade", t) for t in trades]
    items.sort(key=lambda x: (x[0], x[1], x[2], x[3]))
    lots: list[dict] = []
    sells = []
    for time, _, _, _, what, item in items:
        if time >= until:
            break
        if what == "flow":
            before = d(item["corp"]["qtyBefore"])
            lots = apportion(lots, before, before, d(item["corp"]["cash"]))
            continue
        corp = item.get("corp")
        if corp:
            if corp["kind"] == "split":
                lots = apportion(lots, d(corp["qtyBefore"]), d(corp["qtyAfter"]), Decimal(0))
            continue
        qty = d(item["qty"])
        if item["side"] == "buy":
            lots.append({"id": item["id"], "time": item["time"], "qty": qty, "cost": qty * d(item["price"]), "income": Decimal(0)})
            continue
        left = qty
        use = {"sellId": item["id"], "time": item["time"], "lines": []}
        while left > 0 and lots:
            lot = lots[0]
            take = min(lot["qty"], left)
            whole = take == lot["qty"]
            income = lot["income"] if whole else div(lot["income"] * take, lot["qty"])
            cost = lot["cost"] if whole else div(lot["cost"] * take, lot["qty"])
            use["lines"].append({"openTime": lot["time"], "qty": take, "income": income})
            lot["qty"] -= take
            lot["cost"] -= cost
            lot["income"] -= income
            left -= take
            if lot["qty"] == 0:
                lots.pop(0)
        sells.append(use)
    return lots, sells


def blank(instrument, kind, key):
    return {
        "kind": kind, "key": key, "instrument": instrument, "recordDate": None, "exDate": None, "payDate": None,
        "bonusPer10": "0", "cashPer10": "0", "ratio": None, "qtyBefore": None, "qtyAfter": None, "cost": None,
        "cash": "0", "prevClose": None, "refPrice": None, "excluded": [], "plan": None, "source": None,
    }


def plan(case: dict) -> dict:
    instrument = case["instrument"]
    trades = [dict(t) for t in case["trades"]]
    flows = [dict(f) for f in case["flows"]]
    have = {(t["corp"]["kind"], t["corp"]["key"]) for t in trades if t.get("corp")}
    have |= {(f["corp"]["kind"], f["corp"]["key"]) for f in flows}
    out = {"trades": [], "flows": []}
    made = [0]

    def add_trade(item):
        out["trades"].append(item)
        made[0] += 1
        trades.append({"id": f"plan:{made[0]}", "side": item["side"], "qty": item["qty"], "price": item["price"],
                       "time": item["time"], "seq": 0, "corp": item["corp"]})
        have.add((item["corp"]["kind"], item["corp"]["key"]))

    def add_flow(item):
        out["flows"].append(item)
        made[0] += 1
        flows.append({"id": f"plan:{made[0]}", "time": item["time"], "amount": item["amount"], "corp": item["corp"]})
        have.add((item["corp"]["kind"], item["corp"]["key"]))

    now = case["now"]
    for event in sorted((e for e in case["events"] if e["instrument"] == instrument), key=lambda e: e["exDate"]):
        ex_at = ms(event["exDate"])
        key = f"{instrument}@{event['exDate']}"
        if ex_at > now or ("dividendAccrual", key) in have:
            continue
        lots, _ = replay(trades, flows, ex_at)
        before = sum((lot["qty"] for lot in lots), Decimal(0))
        excluded = [
            {"id": t["id"], "qty": t["qty"], "time": t["time"]}
            for t in sorted(trades, key=lambda t: (t["time"], t["seq"]))
            if not t.get("corp") and t["side"] == "buy" and ex_at <= t["time"] <= now
        ]
        if before == 0 and not excluded:
            continue
        bonus = d(event["bonusPer10"]) / 10
        ratio = d(event["ratio"]) if "ratio" in event else bonus + 1
        cash_per_share = d(event["cashPer10"]) / 10
        after = (before * ratio).to_integral_value(rounding=ROUND_DOWN)
        cash = (before * cash_per_share).quantize(CENT, rounding=ROUND_HALF_UP)
        prev = case.get("prevCloses", {}).get(event["exDate"])
        corp = {
            **blank(instrument, "dividendAccrual", key),
            "recordDate": event["recordDate"], "exDate": event["exDate"], "payDate": event["payDate"],
            "bonusPer10": canon(d(event["bonusPer10"])), "cashPer10": canon(d(event["cashPer10"])),
            "ratio": canon(ratio) if "ratio" in event else None,
            "qtyBefore": canon(before), "qtyAfter": canon(after),
            "cost": canon(sum((lot["cost"] for lot in lots), Decimal(0))),
            "cash": canon(cash), "prevClose": prev,
            "refPrice": None if prev is None else reference(prev, cash_per_share, ratio - 1, case["tickSize"]),
            "excluded": excluded, "plan": event["plan"], "source": event["source"],
        }
        add_flow({"time": ex_at, "amount": "0", "corp": corp})
        if after != before:
            add_trade({"time": ex_at, "side": "buy" if after > before else "sell", "qty": canon(abs(after - before)),
                       "price": "0", "corp": {**corp, "kind": "split"}})

    for flow in list(flows):
        corp = flow["corp"]
        if corp["kind"] != "dividendAccrual" or not d(corp["cash"]) > 0 or corp["payDate"] is None:
            continue
        pay_at = ms(corp["payDate"])
        if pay_at > now or ("dividendPayment", corp["key"]) in have:
            continue
        add_flow({"time": pay_at, "amount": corp["cash"], "corp": {**corp, "kind": "dividendPayment"}})

    _, sells = replay(trades, flows, now + 1)
    for sell in sells:
        key = f"{instrument}#{sell['sellId']}"
        if ("dividendTax", key) in have:
            continue
        sell_day = bj_day(sell["time"])
        lines = []
        total = Decimal(0)
        for line in sell["lines"]:
            if not line["income"] > 0:
                continue
            rate = tax_rate(bj_day(line["openTime"]), sell_day)
            tax = line["income"] * rate
            total += tax
            lines.append({"openTime": line["openTime"], "qty": canon(line["qty"]), "income": canon(line["income"]),
                          "rate": canon(rate), "tax": canon(tax)})
        rounded = total.quantize(CENT, rounding=ROUND_HALF_UP)
        if not rounded > 0:
            continue
        add_flow({"time": now, "amount": canon(-rounded),
                  "corp": {**blank(instrument, "dividendTax", key), "cash": canon(rounded),
                           "tax": {"sellId": sell["sellId"], "lines": lines}}})

    unavailable = case.get("unavailable")
    if unavailable:
        key = f"{instrument}!{bj_day(now)}"
        lots, _ = replay(trades, flows, now + 1)
        if any(lot["qty"] > 0 for lot in lots) and ("unchecked", key) not in have:
            add_flow({"time": now, "amount": "0",
                      "corp": {**blank(instrument, "unchecked", key), "source": unavailable["source"],
                               "reason": unavailable["reason"]}})
    lots, _ = replay(trades, flows, now + 1)
    out["lots"] = [{"id": lot["id"], "time": lot["time"], "qty": canon(lot["qty"]), "cost": canon(lot["cost"]),
                    "income": canon(lot["income"])} for lot in lots]
    return out


def applied(case: dict, result: dict, tag: str) -> dict:
    """把这次规划的记录加进台账 (id 是 tag:n), 给重跑用."""
    trades = list(case["trades"]) + [
        {"id": f"{tag}:t{i}", "side": t["side"], "qty": t["qty"], "price": t["price"], "time": t["time"],
         "seq": 1000 + i, "corp": t["corp"]} for i, t in enumerate(result["trades"])]
    flows = list(case["flows"]) + [
        {"id": f"{tag}:f{i}", "time": f["time"], "amount": f["amount"], "corp": f["corp"]}
        for i, f in enumerate(result["flows"])]
    return {**case, "trades": trades, "flows": flows}


# ---- 样例 ----

SOURCE = {"provider": "eastmoney", "dataset": "cn.events", "report": "RPT_SHAREBONUS_DET"}
FUND_SOURCE = {"provider": "eastmoney", "dataset": "cn.adjustFactors", "report": None}
STOCK = "600000.XSHG"
ETF = "510300.XSHG"


def buy(i, qty, price, day, clock="10:00", side="buy"):
    return {"id": f"f{i}", "side": side, "qty": str(qty), "price": str(price), "time": ms(day, clock), "seq": i}


def event(record, ex, bonus="0", cash="0", plan=None, pay=None, instrument=STOCK, **extra):
    return {"instrument": instrument, "asset": extra.pop("asset", "stock"), "recordDate": record, "exDate": ex,
            "payDate": pay or ex, "bonusPer10": bonus, "cashPer10": cash, "plan": plan,
            "source": extra.pop("source", SOURCE), **extra}


CASES = [
    {
        "name": "只送转：10 送 3",
        "note": "1000 股 → 1300 股，总成本 10000 不变、成本价 10 → 7.69…；前收 11.00 的参考价 11 ÷ 1.3 = 8.4615 → 8.46。只送转也记一条金额 0 的应收（方案的标记）。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 1000, "10", "2026-06-01")], "flows": [],
        "events": [event("2026-06-12", "2026-06-15", bonus="3", plan="10送3股")],
        "prevCloses": {"2026-06-15": "11.00"}, "now": ms("2026-06-15", "00:00"), "rerun": True,
    },
    {
        "name": "只派现：10 派 2.5 元，两个批次",
        "note": "500 + 300 = 800 股 × 0.25 = 200.00 元；按分累计摊：前一批 ⌊500 × 20000 ÷ 800⌋ = 12500 分，后一批 7500 分。到账日同除权日，一起记。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 500, "20", "2026-05-06"), buy(2, 300, "21", "2026-05-07")], "flows": [],
        "events": [event("2026-06-12", "2026-06-15", cash="2.5", plan="10派2.5元(含税)")],
        "prevCloses": {"2026-06-15": "22.50"}, "now": ms("2026-06-15", "00:00"), "rerun": True,
    },
    {
        "name": "送转加派现：10 送 3 派 2.5 元，部分卖出后除权",
        "note": "买 200、300，卖 95 → 批次 105、300（405 股）。送转后 ⌊405 × 1.3⌋ = 526（零碎 0.5 舍去）：前一批 ⌊105 × 526 ÷ 405⌋ = 136，后一批 390；红利 405 × 0.25 = 101.25：前一批 ⌊105 × 10125 ÷ 405⌋ = 2625 分。参考价 (12.30 − 0.25) ÷ 1.3 = 9.269 → 9.27。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 200, "10", "2026-05-06"), buy(2, 300, "11", "2026-05-07"),
                   buy(3, 95, "12", "2026-06-01", side="sell")], "flows": [],
        "events": [event("2026-06-12", "2026-06-15", bonus="3", cash="2.5", plan="10送3股派2.5元(含税)")],
        "prevCloses": {"2026-06-15": "12.30"}, "now": ms("2026-06-15", "00:00"), "rerun": True,
    },
    {
        "name": "登记日之后买入的批次不享有（盘后才补跑）",
        "note": "登记日 06-12 收盘持 1000 股；除权日 06-15 10:00 又买 500 股；管道在 06-15 15:05 才跑：只有 1000 股享有 10 送 2 派 1 元，500 股写进 excluded。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 1000, "8", "2026-06-01"), buy(2, 500, "7", "2026-06-15", "10:00")], "flows": [],
        "events": [event("2026-06-12", "2026-06-15", bonus="2", cash="1", plan="10转2股派1元(含税)")],
        "prevCloses": {"2026-06-15": "8.10"}, "now": ms("2026-06-15", "15:05"), "rerun": True,
    },
    {
        "name": "部分卖出后除权，登记日当天卖出不享有",
        "note": "买 1000，登记日 06-12 卖 400：登记日收盘剩 600 股享有 10 派 3 元 = 180.00 元。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 1000, "15", "2026-06-01"), buy(2, 400, "16", "2026-06-12", "14:00", side="sell")],
        "flows": [], "events": [event("2026-06-12", "2026-06-15", cash="3", plan="10派3元(含税)")],
        "prevCloses": {}, "now": ms("2026-06-15", "00:00"), "rerun": True,
    },
    {
        "name": "红利税：卖出时按批次持有期补扣",
        "note": "三批：2025-05-01（到卖出日前一日超过 1 年，0）、2026-03-02（1 个月到 1 年，10%）、2026-06-05（不到 1 个月，20%）各 100 股；10 派 5 元每批 50.00 元。06-20 卖 250：前两批全卖、第三批卖 50（红利 25.00），税 0 + 5.00 + 5.00 = 10.00。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 100, "10", "2025-05-01"), buy(2, 100, "11", "2026-03-02"), buy(3, 100, "12", "2026-06-05"),
                   buy(4, 250, "13", "2026-06-20", side="sell")],
        "flows": [], "events": [event("2026-06-12", "2026-06-15", cash="5", plan="10派5元(含税)")],
        "prevCloses": {}, "now": ms("2026-06-20", "15:05"), "rerun": True,
    },
    {
        "name": "红利税边界：持有恰好 1 个月按 20%，多一天按 10%",
        "note": "05-14、05-15 各买 100，10 派 10 元每批 100.00 元。06-15 卖 100（05-14 那批，到卖出日前一日 06-14 = 05-14 加 1 个月，含 1 个月 → 20%，税 20.00）；06-17 卖 100（05-15 那批，06-16 > 06-15 → 10%，税 10.00）。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 100, "10", "2026-05-14"), buy(2, 100, "10", "2026-05-15"),
                   buy(3, 100, "10", "2026-06-15", "10:00", side="sell"),
                   buy(4, 100, "10", "2026-06-17", "10:00", side="sell")],
        "flows": [], "events": [event("2026-06-08", "2026-06-09", cash="10", plan="10派10元(含税)")],
        "prevCloses": {}, "now": ms("2026-06-17", "15:05"), "rerun": True,
    },
    {
        "name": "ETF 拆分 1 拆 2，派现晚几天到账",
        "note": "ETF 按比例折算份额：1500 份 × 2 = 3000 份；每份派 0.02 元（每 10 份 0.2 元）按拆分前份额 1500 × 0.02 = 30.00 元，到账日 08-20 晚于除权日，现在 08-18 只记应收。参考价 (2.468 − 0.02) ÷ 2 = 1.224（价位 0.001）。",
        "instrument": ETF, "tickSize": "0.001",
        "trades": [buy(1, 1000, "2.4", "2026-08-03"), buy(2, 500, "2.45", "2026-08-10")], "flows": [],
        "events": [event("2026-08-14", "2026-08-17", cash="0.2", ratio="2", pay="2026-08-20", instrument=ETF,
                         asset="fund", plan="1拆2，每份派0.02元", source=FUND_SOURCE)],
        "prevCloses": {"2026-08-17": "2.468"}, "now": ms("2026-08-18", "15:05"), "rerun": True,
    },
    {
        "name": "ETF 折算比例小于 1（1:0.2803）",
        "note": "三批 100、100、300 份 × 0.2803：⌊500 × 0.2803⌋ = 140；累计 ⌊100 × 140 ÷ 500⌋ = 28、⌊200 × 140 ÷ 500⌋ = 56 → 28、140 − 56 = 84。份额变少记成一笔卖出方向的送转成交（不算平仓）。",
        "instrument": ETF, "tickSize": "0.001",
        "trades": [buy(1, 100, "3.5", "2026-08-03"), buy(2, 100, "3.6", "2026-08-04"), buy(3, 300, "3.7", "2026-08-05")],
        "flows": [], "events": [event("2026-08-14", "2026-08-17", ratio="0.2803", instrument=ETF, asset="fund",
                                      plan="份额折算 1:0.2803", source=FUND_SOURCE)],
        "prevCloses": {}, "now": ms("2026-08-17", "00:00"), "rerun": True,
    },
    {
        "name": "取不到方案：有持仓记一条没核对上，同一天重跑不再记",
        "note": "数据源报错时不静默跳过。",
        "instrument": STOCK, "tickSize": "0.01",
        "trades": [buy(1, 100, "10", "2026-06-01")], "flows": [], "events": [],
        "unavailable": {"reason": "东方财富 RPT_SHAREBONUS_DET 的格式不对，接口可能变了", "source": SOURCE},
        "prevCloses": {}, "now": ms("2026-06-15", "15:05"), "rerun": True,
    },
]


def main() -> None:
    scenarios = []
    for case in CASES:
        first = plan(case)
        entry = {k: v for k, v in case.items() if k not in ("rerun",)}
        entry["expected"] = first
        if case.get("rerun"):
            again = applied(case, first, "run1")
            entry["rerun"] = plan(again)
        scenarios.append(entry)
    VECTORS.write_text(json.dumps({
        "source": "packages/ledger/scripts/corp_actions_reference.py 跑出（#2984）：照 TSP（tick-stock-panel@2fcd397，MIT）paper_etf.apportion、"
                  "cn_ex_rights.event_ratios 与 paper.py 的口径另写的 Python 参考实现，不调用 TS；每个样例的算法写在 note 里。"
                  "rerun 是把第一次的记录写进台账后再跑一次的结果（幂等：应为空），lots 是记完之后的批次。",
        "scenarios": scenarios,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
