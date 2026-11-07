# SPDX-License-Identifier: AGPL-3.0-only AND MIT
"""对 xtquant 的薄适配：连接、订阅、查询、下单、撤单、回调。对 xtquant 的所有调用都在这一个文件里。

出处：2233admin/qmtcli 的 gateway.py（MIT，https://github.com/2233admin/qmtcli）——SDK 路径发现、XtQuantTrader 的启动与订阅顺序；
回调的做法参考 vnpy/vnpy_xt（MIT）的 XtTdApi（2026-11-07 读，没有真机验证）。
没有真 QMT：下面凡是「待核对」的字段含义，来自 xtquant 官方文档页与上面两个开源实现，要在 Windows 真机上对一遍。
"""

from __future__ import annotations

import importlib
import random
import sys
from pathlib import Path
from typing import Any, Callable

# xtconstant 的委托状态（官方文档「委托状态」表，待核对）→ 协议里的状态
#   48 未报 49 待报 50 已报 51 已报待撤 52 部成待撤 53 部撤 54 已撤 55 部成 56 已成 57 废单 255 未知
_STATUS = {
    48: "working",
    49: "working",
    50: "working",
    51: "cancelling",
    52: "cancelling",
    53: "canceled",
    54: "canceled",
    55: "partial",
    56: "filled",
    57: "rejected",
}
# 买卖方向（xtconstant.STOCK_BUY = 23，STOCK_SELL = 24，待核对）
_SIDE = {23: "buy", 24: "sell"}


def money(value: Any) -> str:
    return f"{float(value):.4f}".rstrip("0").rstrip(".") or "0"


def to_ms(seconds: Any) -> int:
    """xtquant 的委托、成交时间是 epoch 秒（待核对）。"""
    return int(seconds) * 1000


def map_order(raw: Any) -> dict[str, Any]:
    return {
        "order_id": str(raw.order_id),
        "sysid": str(getattr(raw, "order_sysid", "") or ""),
        "code": raw.stock_code,
        "side": _SIDE.get(raw.order_type, "unknown"),
        "qty": int(raw.order_volume),
        "price": money(raw.price),
        "traded": int(raw.traded_volume),
        "avg_price": money(raw.traded_price),
        "status": _STATUS.get(raw.order_status, "unknown"),
        "status_code": int(raw.order_status),
        "status_msg": str(getattr(raw, "status_msg", "") or ""),
        "remark": str(getattr(raw, "order_remark", "") or ""),
        "strategy_name": str(getattr(raw, "strategy_name", "") or ""),
        "time": to_ms(raw.order_time),
    }


def map_trade(raw: Any) -> dict[str, Any]:
    return {
        "trade_id": str(raw.traded_id),
        "order_id": str(raw.order_id),
        "sysid": str(getattr(raw, "order_sysid", "") or ""),
        "code": raw.stock_code,
        "side": _SIDE.get(raw.order_type, "unknown"),
        "qty": int(raw.traded_volume),
        "price": money(raw.traded_price),
        "amount": money(getattr(raw, "traded_amount", 0)),
        "remark": str(getattr(raw, "order_remark", "") or ""),
        "strategy_name": str(getattr(raw, "strategy_name", "") or ""),
        "time": to_ms(raw.traded_time),
    }


def map_position(raw: Any) -> dict[str, Any]:
    return {
        "code": raw.stock_code,
        "volume": int(raw.volume),
        "can_use": int(raw.can_use_volume),
        "avg_price": money(raw.avg_price),
        "market_value": money(raw.market_value),
    }


def map_asset(raw: Any) -> dict[str, Any]:
    return {
        "cash": money(raw.cash),
        "frozen": money(raw.frozen_cash),
        "market_value": money(raw.market_value),
        "total": money(raw.total_asset),
    }


def add_sdk_path(userdata: str) -> None:
    """xtquant 不在当前环境里时，从 QMT 安装目录补上（追加，不抢环境里自己的 numpy / pandas；做法同 qmtcli）。"""
    try:
        importlib.import_module("xtquant")
        return
    except ImportError:
        pass
    root = Path(userdata)
    root = root.parent if root.name == "userdata_mini" else root
    site = root / "bin.x64" / "Lib" / "site-packages"
    if (site / "xtquant").exists() and str(site) not in sys.path:
        sys.path.append(str(site))


class XtAdapter:
    """实现 core.XtPort。on_event(kind, data) 在 xtquant 的回调线程里被调，调用方负责切回自己的线程。"""

    def __init__(self, userdata: str, account: str, on_event: Callable[[str, dict[str, Any]], None]):
        self._userdata = userdata
        self._account_id = account
        self._on_event = on_event
        self._trader: Any = None
        self._account: Any = None
        self._xtconstant: Any = None
        self._up = False

    def start(self) -> None:
        add_sdk_path(self._userdata)
        xttrader = importlib.import_module("xtquant.xttrader")
        xttype = importlib.import_module("xtquant.xttype")
        self._xtconstant = importlib.import_module("xtquant.xtconstant")
        adapter = self

        class Callback(xttrader.XtQuantTraderCallback):  # type: ignore[misc]
            def on_disconnected(self) -> None:
                adapter._up = False
                adapter._on_event("xt", {"state": "disconnected"})

            def on_stock_asset(self, asset: Any) -> None:
                adapter._on_event("asset", map_asset(asset))

            def on_stock_position(self, position: Any) -> None:
                adapter._on_event("position", map_position(position))

            def on_stock_order(self, order: Any) -> None:
                adapter._on_event("order", map_order(order))

            def on_stock_trade(self, trade: Any) -> None:
                adapter._on_event("trade", map_trade(trade))

            def on_order_error(self, error: Any) -> None:
                adapter._on_event(
                    "order_error",
                    {"order_id": str(error.order_id), "remark": str(getattr(error, "order_remark", "") or ""),
                     "message": str(error.error_msg)},
                )

            def on_cancel_error(self, error: Any) -> None:
                adapter._on_event("cancel_error", {"order_id": str(error.order_id), "message": str(error.error_msg)})

        session = random.randint(1, 2_147_483_647)
        trader = xttrader.XtQuantTrader(self._userdata, session)
        trader.register_callback(Callback())
        trader.start()
        if trader.connect() not in (0, None):
            raise RuntimeError("QMT connect failed：miniQMT 没开、没登录，或路径不对")
        account = xttype.StockAccount(self._account_id)
        if trader.subscribe(account) not in (0, None):
            raise RuntimeError("QMT account subscribe failed")
        self._trader, self._account, self._up = trader, account, True
        self._on_event("xt", {"state": "connected"})

    def connected(self) -> bool:
        return self._up

    def asset(self) -> dict[str, Any]:
        return map_asset(self._trader.query_stock_asset(self._account))

    def positions(self) -> list[dict[str, Any]]:
        return [map_position(item) for item in self._trader.query_stock_positions(self._account) or []]

    def orders(self) -> list[dict[str, Any]]:
        return [map_order(item) for item in self._trader.query_stock_orders(self._account) or []]

    def trades(self) -> list[dict[str, Any]]:
        return [map_trade(item) for item in self._trader.query_stock_trades(self._account) or []]

    def order(self, code: str, side: str, qty: int, price: str, remark: str) -> str | None:
        const = self._xtconstant
        kind = const.STOCK_BUY if side == "buy" else const.STOCK_SELL
        # 限价（FIX_PRICE）；strategy_name 固定 katana：QMT 客户端里看得见这是 KATANA 下的
        result = self._trader.order_stock(self._account, code, kind, qty, const.FIX_PRICE, float(price), "katana", remark)
        return None if result in (None, -1) else str(result)

    def cancel(self, order_id: str) -> bool:
        return self._trader.cancel_order_stock(self._account, int(order_id)) == 0

    def limits(self, code: str) -> dict[str, Any] | None:
        """当天的涨跌停价与前收盘：xtdata.get_instrument_detail 的 UpStopPrice、DownStopPrice、PreClose（字段名来自官方文档，待核对）。"""
        xtdata = importlib.import_module("xtquant.xtdata")
        detail = xtdata.get_instrument_detail(code)
        if not detail:
            return None
        up, down, pre = detail.get("UpStopPrice"), detail.get("DownStopPrice"), detail.get("PreClose")
        if not up or not down or not pre:
            return None
        return {"up": money(up), "down": money(down), "pre_close": money(pre)}
