# SPDX-License-Identifier: AGPL-3.0-only AND MIT
"""桥的核心：协议命令怎么处理。不碰网络也不碰 xtquant（经 XtPort 接口），所以能用假对象单测。

桥默认可下单（decisions 2026-12-17：实盘直接连、不设默认锁）；只读锁是 KATANA 连接里的一项，由本机服务一侧拦，桥不再有开关。
每条命令要带网关签的一次性令牌（auth.py），先写审计日志再发给 QMT。
"""

from __future__ import annotations

import hmac
from typing import Any, Callable, Protocol

from . import PROTOCOL_VERSION
from .audit import AuditLog
from .auth import AuthVerifier


class XtPort(Protocol):
    """对 xtquant 的最薄一层（xt_adapter.py 实现；测试里用假对象）。所有返回值已经换成协议里的形状（snake_case、毫秒、小数字符串）。"""

    def connected(self) -> bool: ...
    def asset(self) -> dict[str, Any]: ...
    def positions(self) -> list[dict[str, Any]]: ...
    def orders(self) -> list[dict[str, Any]]: ...
    def trades(self) -> list[dict[str, Any]]: ...
    def order(self, code: str, side: str, qty: int, price: str, remark: str) -> str | None: ...
    def cancel(self, order_id: str) -> bool: ...
    def limits(self, code: str) -> dict[str, Any] | None: ...


class BridgeCore:
    def __init__(
        self,
        xt: XtPort,
        *,
        token: str,
        account: str,
        env: str,
        verifier: AuthVerifier,
        audit: AuditLog,
        clock: Callable[[], int],
    ):
        self.xt = xt
        self._token = token
        self.account = account
        self.env = env
        self._verifier = verifier
        self._audit = audit
        self._clock = clock
        self._seq = 0
        # 收下了、QMT 还没做完的下单（委托备注）；命令在线程里并发跑（server.py）
        self._placing: list[str] = []

    # ---- 连接 ----

    def authenticate(self, frame: dict[str, Any]) -> dict[str, Any] | None:
        """第一帧必须是 {op:'auth', token}。对了返回 hello，不对返回 None（调用方回错并断开）。"""
        given = frame.get("token")
        if frame.get("op") != "auth" or not isinstance(given, str):
            return None
        if not hmac.compare_digest(given.encode("utf-8"), self._token.encode("utf-8")):
            return None
        return {
            "type": "hello",
            "v": PROTOCOL_VERSION,
            "account": self.account,
            "env": self.env,
            "xt": "connected" if self.xt.connected() else "disconnected",
            # 桥的时钟：服务据此估两边的时钟差，按桥的时钟签令牌
            "time": self._clock(),
        }

    def next_event(self, kind: str, data: dict[str, Any]) -> dict[str, Any]:
        self._seq += 1
        return {"type": "event", "seq": self._seq, "kind": kind, "data": data}

    # ---- 命令 ----

    def handle(self, frame: dict[str, Any]) -> dict[str, Any]:
        op = frame.get("op")
        ident = frame.get("id")
        try:
            if op == "snapshot":
                # 先记下正在下的，再读委托：读的时候还没做完的，不能让服务当成没有
                placing = list(self._placing)
                return {
                    "type": "snapshot",
                    "id": ident,
                    "time": self._clock(),
                    "asset": self.xt.asset(),
                    "positions": self.xt.positions(),
                    "orders": self.xt.orders(),
                    "trades": self.xt.trades(),
                    "placing": placing,
                }
            if op == "ping":
                return {"type": "pong", "id": ident, "time": self._clock()}
            if op == "limits":
                # 只读：当天的涨停价、跌停价、前收盘（xtdata 的合约信息）；拿不到是 null，网关据此拒单并说明，不猜
                code = frame.get("code")
                return {"type": "limits", "id": ident, "code": code, "limits": self.xt.limits(code) if isinstance(code, str) else None}
            if op == "order":
                return self._order(frame)
            if op == "cancel":
                return self._cancel(frame)
        except Exception as error:  # xtquant 的任何异常都回成错误，不让桥崩
            return self._ack(ident, False, "xt_error", f"QMT 出错：{error}")
        return self._ack(ident, False, "invalid", f"不认识的命令：{op}")

    @staticmethod
    def _ack(ident: Any, ok: bool, code: str = "", message: str = "", **extra: Any) -> dict[str, Any]:
        reply: dict[str, Any] = {"type": "ack", "id": ident, "ok": ok, **extra}
        if not ok:
            reply["code"] = code
            reply["message"] = message
        return reply

    def _gate(self, op: str, frame: dict[str, Any]) -> dict[str, Any] | None:
        """令牌、审计：任何一道不过都不碰 QMT。通过返回 None。"""
        ident = frame.get("id")
        checked = self._verifier.verify(op, frame)
        if not checked.ok:
            self._try_audit("refused", op=op, reason=checked.code, command=_loggable(frame))
            return self._ack(ident, False, checked.code, checked.message)
        try:
            self._audit.write("accepted", op=op, command=_loggable(frame))
        except OSError as error:
            return self._ack(ident, False, "audit_failed", f"审计日志写不进去，没有下单：{error}")
        return None

    def _try_audit(self, kind: str, **fields: Any) -> None:
        try:
            self._audit.write(kind, **fields)
        except OSError:
            pass

    def _order(self, frame: dict[str, Any]) -> dict[str, Any]:
        problem = _validate_order(frame)
        if problem:
            return self._ack(frame.get("id"), False, "invalid", problem)
        remark = str(frame["remark"])
        # 验令牌之前就记上：验过以后才记，中间读全量会漏掉它
        self._placing.append(remark)
        try:
            return self._place(frame)
        finally:
            self._placing.remove(remark)

    def _place(self, frame: dict[str, Any]) -> dict[str, Any]:
        ident = frame.get("id")
        blocked = self._gate("order", frame)
        if blocked:
            return blocked
        if not self.xt.connected():
            return self._ack(ident, False, "xt_down", "QMT 客户端没连上")
        order_id = self.xt.order(
            frame["code"], frame["side"], int(frame["qty"]), str(frame["price"]), str(frame["remark"])
        )
        self._try_audit("sent", op="order", id=ident, order_id=order_id)
        if order_id is None:
            return self._ack(ident, False, "xt_error", "QMT 没有接受这张单（返回失败）")
        return self._ack(ident, True, order_id=order_id)

    def _cancel(self, frame: dict[str, Any]) -> dict[str, Any]:
        ident = frame.get("id")
        if not isinstance(frame.get("order_id"), str) or not frame["order_id"]:
            return self._ack(ident, False, "invalid", "撤单要带 order_id")
        blocked = self._gate("cancel", frame)
        if blocked:
            return blocked
        if not self.xt.connected():
            return self._ack(ident, False, "xt_down", "QMT 客户端没连上")
        accepted = self.xt.cancel(frame["order_id"])
        self._try_audit("sent", op="cancel", id=ident, order_id=frame["order_id"], accepted=accepted)
        if not accepted:
            return self._ack(ident, False, "xt_error", "QMT 没有接受这条撤单")
        return self._ack(ident, True)


def _loggable(frame: dict[str, Any]) -> dict[str, Any]:
    """审计里记命令，但不记令牌本身（只记 nonce，对账够用）。"""
    out = {key: value for key, value in frame.items() if key != "auth"}
    auth = frame.get("auth")
    if isinstance(auth, str) and auth.count(".") == 4:
        out["auth_nonce"] = auth.split(".")[1]
    return out


def _validate_order(frame: dict[str, Any]) -> str:
    """桥只做格式检查（防坏数据进 xtquant）；A 股规则（手数、涨跌停、T+1、时段）在网关里，不在这里重复。"""
    if frame.get("side") not in ("buy", "sell"):
        return "side 是 buy 或 sell"
    code = frame.get("code")
    if not isinstance(code, str) or len(code) != 9 or code[6] != "." or code[7:] not in ("SH", "SZ", "BJ"):
        return "code 要是 600000.SH 这样的写法"
    qty = frame.get("qty")
    if not isinstance(qty, int) or isinstance(qty, bool) or qty <= 0:
        return "qty 是正整数（股）"
    try:
        if float(frame.get("price", "")) <= 0:
            return "price 要大于 0"
    except (TypeError, ValueError):
        return "price 要是数字字符串"
    remark = frame.get("remark")
    if not isinstance(remark, str) or not remark:
        return "下单要带 remark（网关的委托标记）"
    return ""
