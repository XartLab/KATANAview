# SPDX-License-Identifier: AGPL-3.0-only
import json
import os
import tempfile
import unittest
from types import SimpleNamespace

from katanaqmt import xt_adapter
from katanaqmt.audit import AuditLog
from katanaqmt.auth import AuthVerifier, sign
from katanaqmt.core import BridgeCore

SECRET = "0123456789abcdef-secret"


class FakeXt:
    def __init__(self):
        self.up = True
        self.sent: list[tuple] = []
        self.cancelled: list[str] = []

    def connected(self): return self.up
    def asset(self): return {"cash": "1000", "frozen": "0", "market_value": "0", "total": "1000"}
    def positions(self): return []
    def orders(self): return []
    def trades(self): return []
    def limits(self, code): return {"up": "11", "down": "9", "pre_close": "10"}

    def order(self, code, side, qty, price, remark):
        self.sent.append((code, side, qty, price, remark))
        return "1001"

    def cancel(self, order_id):
        self.cancelled.append(order_id)
        return True


class Clock:
    def __init__(self, at=1_000_000): self.at = at
    def __call__(self): return self.at


def make(audit_path=None):
    clock = Clock()
    xt = FakeXt()
    core = BridgeCore(
        xt, token=SECRET, account="8800", env="sim",
        verifier=AuthVerifier(SECRET, clock), audit=AuditLog(audit_path, clock),
        clock=clock,
    )
    return core, xt, clock


def order_frame(**over):
    frame = {"op": "order", "id": 1, "code": "600000.SH", "side": "buy", "qty": 100, "price": "10.5", "remark": "kc1"}
    frame.update(over)
    return frame


def signed(clock, frame, **kw):
    return {**frame, "auth": sign(SECRET, frame["op"], frame, clock(), **kw)}


class AuthTests(unittest.TestCase):
    def test_missing_token_is_refused_and_xt_untouched(self):
        core, xt, _ = make()
        reply = core.handle(order_frame())
        self.assertEqual((reply["ok"], reply["code"]), (False, "missing_auth"))
        self.assertEqual(xt.sent, [])

    def test_valid_token_places_once(self):
        core, xt, clock = make()
        reply = core.handle(signed(clock, order_frame()))
        self.assertEqual(reply, {"type": "ack", "id": 1, "ok": True, "order_id": "1001"})
        self.assertEqual(xt.sent, [("600000.SH", "buy", 100, "10.5", "kc1")])

    def test_expired_token_is_refused(self):
        core, xt, clock = make()
        frame = signed(clock, order_frame(), ttl_ms=1000)
        clock.at += 1000 + 5_001
        reply = core.handle(frame)
        self.assertEqual(reply["code"], "expired")
        self.assertEqual(xt.sent, [])

    def test_replayed_token_is_refused(self):
        core, xt, clock = make()
        frame = signed(clock, order_frame())
        self.assertTrue(core.handle(frame)["ok"])
        again = core.handle(frame)
        self.assertEqual((again["ok"], again["code"]), (False, "replayed"))
        self.assertEqual(len(xt.sent), 1)

    def test_token_is_bound_to_command_fields(self):
        core, xt, clock = make()
        frame = signed(clock, order_frame())
        frame["qty"] = 10000
        self.assertEqual(core.handle(frame)["code"], "bad_auth")
        self.assertEqual(xt.sent, [])

    def test_token_signed_with_other_secret_is_refused(self):
        core, xt, clock = make()
        frame = order_frame()
        frame["auth"] = sign("another-secret-value-123", "order", frame, clock())
        self.assertEqual(core.handle(frame)["code"], "bad_auth")

    def test_order_token_cannot_cancel(self):
        core, xt, clock = make()
        token = sign(SECRET, "order", order_frame(), clock())
        reply = core.handle({"op": "cancel", "id": 2, "order_id": "1001", "auth": token})
        self.assertEqual(reply["code"], "bad_auth")
        self.assertEqual(xt.cancelled, [])

    def test_token_signed_before_bridge_started_is_refused(self):
        core, xt, clock = make()
        frame = signed(clock, order_frame())
        restarted = BridgeCore(
            xt, token=SECRET, account="8800", env="sim",
            verifier=AuthVerifier(SECRET, clock, started_at=clock.at + 20_000), audit=AuditLog(None, clock),
            clock=clock,
        )
        clock.at += 10_000
        self.assertEqual(restarted.handle(frame)["code"], "expired")


class VectorTests(unittest.TestCase):
    """与 packages/service/src/exchanges/qmt/token.test.ts 同一组向量：两种语言签出来逐字节一致。"""

    def test_vectors(self):
        order = {"op": "order", "code": "600000.SH", "side": "buy", "qty": 100, "price": "10.5", "remark": "kc1"}
        self.assertEqual(sign(SECRET, "order", order, 1_000_000, 30_000, nonce="aabbcc"),
                         "v1.aabbcc.1000000.1030000.a1a106130d31482bbf4d2e303d9aaeafc99e99fbdf47e1677fe94159775a2947")
        cancel = {"op": "cancel", "order_id": "1001"}
        self.assertEqual(sign(SECRET, "cancel", cancel, 1_000_000, 30_000, nonce="aabbcc"),
                         "v1.aabbcc.1000000.1030000.6ca59d6fccac3b3e41016b35a86d1359c4a1d7c88af9508dd0447311dfa35e0a")


class CommandTests(unittest.TestCase):
    def test_cancel_with_token(self):
        core, xt, clock = make()
        cancel = {"op": "cancel", "id": 3, "order_id": "1001"}
        self.assertTrue(core.handle(signed(clock, cancel))["ok"])
        self.assertEqual(xt.cancelled, ["1001"])

    def test_read_only_ops_need_no_token(self):
        core, _, _ = make()
        self.assertEqual(core.handle({"op": "snapshot", "id": 5})["type"], "snapshot")
        self.assertEqual(core.handle({"op": "limits", "id": 6, "code": "600000.SH"})["limits"]["up"], "11")

    def test_snapshot_names_orders_qmt_has_not_finished(self):
        core, xt, clock = make()
        seen = []

        def slow(*args):
            seen.append(core.handle({"op": "snapshot", "id": 6})["placing"])
            return "1001"

        xt.order = slow
        core.handle(signed(clock, order_frame(remark="km-slow")))
        self.assertEqual(seen, [["km-slow"]])
        self.assertEqual(core.handle({"op": "snapshot", "id": 7})["placing"], [])

    def test_ping_answers_with_bridge_time(self):
        core, _, _ = make()
        self.assertEqual(core.handle({"op": "ping", "id": 9}), {"type": "pong", "id": 9, "time": 1_000_000})

    def test_bad_format_is_refused_before_auth(self):
        core, xt, clock = make()
        for over in ({"qty": 0}, {"side": "hold"}, {"code": "600000"}, {"price": "x"}, {"remark": ""}):
            self.assertEqual(core.handle(signed(clock, order_frame(**over)))["code"], "invalid", over)
        self.assertEqual(xt.sent, [])

    def test_xt_down_is_refused(self):
        core, xt, clock = make()
        xt.up = False
        self.assertEqual(core.handle(signed(clock, order_frame()))["code"], "xt_down")


class AuditTests(unittest.TestCase):
    def test_order_is_audited_before_it_is_sent_and_token_is_not_logged(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "audit.jsonl")
            core, xt, clock = make(audit_path=path)
            seen_at_send: list[int] = []
            original = xt.order

            def spying(*args):
                seen_at_send.append(len(open(path, encoding="utf-8").read().splitlines()))
                return original(*args)

            xt.order = spying
            frame = signed(clock, order_frame())
            core.handle(frame)
            self.assertEqual(seen_at_send, [1])  # 发给 QMT 时 accepted 那一行已经在文件里
            text = open(path, encoding="utf-8").read()
            self.assertNotIn(frame["auth"], text)
            lines = [json.loads(line) for line in text.splitlines()]
            self.assertEqual([line["kind"] for line in lines], ["accepted", "sent"])
            self.assertEqual(lines[0]["command"]["auth_nonce"], frame["auth"].split(".")[1])

    def test_unwritable_audit_means_no_order(self):
        core, xt, clock = make(audit_path="/nonexistent-dir/audit.jsonl")
        reply = core.handle(signed(clock, order_frame()))
        self.assertEqual(reply["code"], "audit_failed")
        self.assertEqual(xt.sent, [])


class HelloTests(unittest.TestCase):
    def test_wrong_token_gets_no_hello(self):
        core, _, _ = make()
        self.assertIsNone(core.authenticate({"op": "auth", "token": "nope"}))
        hello = core.authenticate({"op": "auth", "token": SECRET})
        self.assertEqual((hello["env"], hello["time"]), ("sim", 1_000_000))
        self.assertNotIn("trading", hello)


class AdapterMappingTests(unittest.TestCase):
    def test_order_mapping(self):
        raw = SimpleNamespace(order_id=7, order_sysid="S1", stock_code="600000.SH", order_type=23, order_volume=200,
                              price=10.5, traded_volume=100, traded_price=10.49, order_status=55, status_msg="",
                              order_remark="kc1", strategy_name="katana", order_time=1_700_000_000)
        mapped = xt_adapter.map_order(raw)
        self.assertEqual((mapped["side"], mapped["status"], mapped["price"], mapped["time"]),
                         ("buy", "partial", "10.5", 1_700_000_000_000))
        self.assertEqual(mapped["remark"], "kc1")

    def test_status_table(self):
        raw = lambda status: SimpleNamespace(order_id=1, stock_code="x", order_type=24, order_volume=1, price=1,
                                             traded_volume=0, traded_price=0, order_status=status, order_time=1)
        self.assertEqual([xt_adapter.map_order(raw(code))["status"] for code in (50, 51, 54, 56, 57, 255)],
                         ["working", "cancelling", "canceled", "filled", "rejected", "unknown"])


if __name__ == "__main__":
    unittest.main()
