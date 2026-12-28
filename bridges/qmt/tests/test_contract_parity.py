# SPDX-License-Identifier: AGPL-3.0-only
"""Live cross-language wire contract parity tests for bridges/qmt.

Validates live BridgeCore emitted frames and shared golden fixtures directly
against contracts/json-schema/qmt-bridge-wire.schema.json.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path
from typing import Any

from katanaqmt import PROTOCOL_VERSION
from katanaqmt.audit import AuditLog
from katanaqmt.auth import AuthVerifier, sign
from katanaqmt.core import BridgeCore

REPO_ROOT = Path(__file__).resolve().parents[3]
SCHEMA_PATH = REPO_ROOT / "contracts" / "json-schema" / "qmt-bridge-wire.schema.json"
GOLDEN_PATH = REPO_ROOT / "contracts" / "fixtures" / "qmt-bridge-golden.json"
SECRET = "0123456789abcdef-contract-secret"


class _ContractFakeXt:
    def __init__(self) -> None:
        self.up = True

    def connected(self) -> bool:
        return self.up

    def asset(self) -> dict[str, Any]:
        return {"cash": "100000.00", "frozen": "0", "market_value": "10500.00", "total": "110500.00"}

    def positions(self) -> list[dict[str, Any]]:
        return [
            {
                "code": "600000.SH",
                "volume": 1000,
                "can_use": 1000,
                "avg_price": "10.50",
                "market_value": "10500.00",
            }
        ]

    def orders(self) -> list[dict[str, Any]]:
        return [
            {
                "order_id": "1001",
                "sysid": "S1",
                "code": "600000.SH",
                "side": "buy",
                "qty": 100,
                "price": "10.50",
                "traded": 0,
                "avg_price": "0",
                "status": "working",
                "status_msg": "",
                "remark": "kc1",
                "strategy_name": "katana",
                "time": 1700000000050,
            }
        ]

    def trades(self) -> list[dict[str, Any]]:
        return [
            {
                "trade_id": "T1",
                "order_id": "1001",
                "sysid": "S1",
                "code": "600000.SH",
                "side": "buy",
                "qty": 100,
                "price": "10.50",
                "amount": "1050.00",
                "remark": "kc1",
                "strategy_name": "katana",
                "time": 1700000000090,
            }
        ]

    def limits(self, code: str) -> dict[str, Any] | None:
        return {"up": "11.55", "down": "9.45", "pre_close": "10.50"} if code == "600000.SH" else None

    def order(self, code: str, side: str, qty: int, price: str, remark: str) -> str | None:
        return "1001"

    def cancel(self, order_id: str) -> bool:
        return True


def _is_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _is_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def validate_frame_against_schema(frame: Any, schema: dict[str, Any]) -> bool:
    if not isinstance(frame, dict) or not isinstance(frame.get("type"), str):
        return False
    defs = schema["$defs"]
    dec_re = re.compile(defs["decimalString"]["pattern"])
    sides = set(defs["side"]["enum"])
    statuses = set(defs["orderStatus"]["enum"])
    event_kinds = set(defs["eventFrame"]["properties"]["kind"]["enum"])
    expected_v = schema["x-protocol-version"]

    def is_dec(v: Any) -> bool:
        return isinstance(v, str) and bool(dec_re.match(v))

    def valid_asset(a: Any) -> bool:
        return isinstance(a, dict) and all(is_dec(a.get(k)) for k in ("cash", "frozen", "market_value", "total"))

    def valid_pos(p: Any) -> bool:
        return (
            isinstance(p, dict)
            and isinstance(p.get("code"), str)
            and _is_int(p.get("volume"))
            and _is_int(p.get("can_use"))
            and is_dec(p.get("avg_price"))
            and is_dec(p.get("market_value"))
        )

    def valid_order(o: Any) -> bool:
        return (
            isinstance(o, dict)
            and isinstance(o.get("order_id"), str)
            and isinstance(o.get("code"), str)
            and o.get("side") in sides
            and _is_int(o.get("qty"))
            and is_dec(o.get("price"))
            and _is_int(o.get("traded"))
            and is_dec(o.get("avg_price"))
            and o.get("status") in statuses
            and _is_num(o.get("time"))
        )

    def valid_trade(t: Any) -> bool:
        return (
            isinstance(t, dict)
            and isinstance(t.get("trade_id"), str)
            and isinstance(t.get("order_id"), str)
            and isinstance(t.get("code"), str)
            and t.get("side") in sides
            and _is_int(t.get("qty"))
            and is_dec(t.get("price"))
            and _is_num(t.get("time"))
        )

    ftype = frame["type"]
    if ftype == "hello":
        return (
            frame.get("v") == expected_v
            and isinstance(frame.get("account"), str)
            and frame.get("env") in ("sim", "live")
            and frame.get("xt") in ("connected", "disconnected")
            and _is_num(frame.get("time"))
        )
    if ftype == "snapshot":
        return (
            _is_num(frame.get("id"))
            and _is_num(frame.get("time"))
            and valid_asset(frame.get("asset"))
            and isinstance(frame.get("positions"), list)
            and all(valid_pos(p) for p in frame["positions"])
            and isinstance(frame.get("orders"), list)
            and all(valid_order(o) for o in frame["orders"])
            and isinstance(frame.get("trades"), list)
            and all(valid_trade(t) for t in frame["trades"])
        )
    if ftype == "ack":
        if not _is_num(frame.get("id")) or not isinstance(frame.get("ok"), bool):
            return False
        if frame["ok"]:
            oid = frame.get("order_id")
            return oid is None or isinstance(oid, str)
        return isinstance(frame.get("code"), str) and isinstance(frame.get("message"), str)
    if ftype == "limits":
        lim = frame.get("limits")
        lim_ok = lim is None or (isinstance(lim, dict) and all(is_dec(lim.get(k)) for k in ("up", "down", "pre_close")))
        return _is_num(frame.get("id")) and isinstance(frame.get("code"), str) and lim_ok
    if ftype == "pong":
        ident = frame.get("id")
        return (ident is None or _is_num(ident)) and _is_num(frame.get("time"))
    if ftype == "event":
        return (
            _is_int(frame.get("seq"))
            and frame["seq"] >= 1
            and frame.get("kind") in event_kinds
            and isinstance(frame.get("data"), dict)
        )
    if ftype == "error":
        msg = frame.get("message")
        return isinstance(frame.get("code"), str) and (msg is None or isinstance(msg, str))
    return False


class ContractParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
        cls.golden = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))

    def test_protocol_version_matches_schema(self) -> None:
        self.assertEqual(PROTOCOL_VERSION, self.schema["x-protocol-version"])

    def test_golden_fixtures_parity(self) -> None:
        for item in self.golden["validFrames"]:
            with self.subTest(valid=item["name"]):
                self.assertTrue(validate_frame_against_schema(item["frame"], self.schema))
        for item in self.golden["invalidFrames"]:
            with self.subTest(invalid=item["name"]):
                self.assertFalse(validate_frame_against_schema(item["frame"], self.schema))

    def test_live_bridge_core_frames_conform_to_schema(self) -> None:
        now = 1_700_000_000_000
        clock = lambda: now
        xt = _ContractFakeXt()
        core = BridgeCore(
            xt,
            token=SECRET,
            account="8800",
            env="sim",
            verifier=AuthVerifier(SECRET, clock),
            audit=AuditLog(None, clock),
            clock=clock,
        )

        hello = core.authenticate({"op": "auth", "token": SECRET})
        self.assertIsNotNone(hello)
        self.assertTrue(validate_frame_against_schema(hello, self.schema))

        snapshot = core.handle({"op": "snapshot", "id": 1})
        self.assertTrue(validate_frame_against_schema(snapshot, self.schema))

        pong = core.handle({"op": "ping", "id": 2})
        self.assertTrue(validate_frame_against_schema(pong, self.schema))

        limits_ok = core.handle({"op": "limits", "id": 3, "code": "600000.SH"})
        self.assertTrue(validate_frame_against_schema(limits_ok, self.schema))

        limits_miss = core.handle({"op": "limits", "id": 4, "code": "000001.SZ"})
        self.assertTrue(validate_frame_against_schema(limits_miss, self.schema))

        order_cmd = {"op": "order", "id": 5, "code": "600000.SH", "side": "buy", "qty": 100, "price": "10.50", "remark": "kc1"}
        ack_refused = core.handle(order_cmd)
        self.assertFalse(ack_refused["ok"])
        self.assertTrue(validate_frame_against_schema(ack_refused, self.schema))

        signed_order = {**order_cmd, "auth": sign(SECRET, "order", order_cmd, now)}
        ack_ok = core.handle(signed_order)
        self.assertTrue(ack_ok["ok"])
        self.assertTrue(validate_frame_against_schema(ack_ok, self.schema))

        cancel_cmd = {"op": "cancel", "id": 6, "order_id": "1001"}
        signed_cancel = {**cancel_cmd, "auth": sign(SECRET, "cancel", cancel_cmd, now)}
        cancel_ack = core.handle(signed_cancel)
        self.assertTrue(cancel_ack["ok"])
        self.assertTrue(validate_frame_against_schema(cancel_ack, self.schema))

        for kind, payload in (
            ("asset", xt.asset()),
            ("position", xt.positions()[0]),
            ("order", xt.orders()[0]),
            ("trade", xt.trades()[0]),
            ("xt", {"state": "connected"}),
        ):
            ev = core.next_event(kind, payload)
            self.assertTrue(validate_frame_against_schema(ev, self.schema))


if __name__ == "__main__":
    unittest.main()
