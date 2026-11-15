# SPDX-License-Identifier: AGPL-3.0-only AND MIT
"""下单授权令牌：网关经 qmt 场所对每条下单、撤单命令签一个一次性令牌，桥逐条验。

出处与动机：2233admin/qmtcli（MIT，https://github.com/2233admin/qmtcli）2026-10-19 出过一次没有逐笔授权的测试单，
10-23 的提交（ad500c6）把它改成只读；这里把「每笔单要有授权」做进桥的协议里，而不是靠调用方自觉。
安全边界：桥和服务共享一个密钥（连接卡片里的 token），令牌是对命令字段的 HMAC。它防的是「没有经过网关的命令」
（别的程序连上桥、重放抓到的命令、qmtcli 式的随手测试），不防能读到密钥的人。

令牌格式：``v1.<nonce>.<iat毫秒>.<exp毫秒>.<hmac十六进制>``。签名的内容是命令的全部字段（op、账户、品种、方向、数量、价格、委托备注或委托号），
改任何一个字段令牌就作废。时间用桥自己的时钟：服务从桥的 hello 里估出两边时钟的差，签发时按桥的时钟写 iat 与 exp。
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from typing import Callable, Mapping

# 令牌最长有效期（毫秒）。依据：服务签发后立刻发出，局域网往返远小于一秒；留给 xtquant 慢响应和排队的余量，取 60 秒（自定，待实测调整）。
MAX_TTL_MS = 60_000
# 桥与签发方时钟允许的偏差（毫秒）：服务按桥的时钟签，偏差只来自 hello 之后的漂移，取 5 秒（自定）。
SKEW_MS = 5_000

_KEY_LABEL = b"katana-qmt-order-v1"


def derive_key(secret: str) -> bytes:
    """订单令牌的密钥由连接 token 派生，不直接用 token（token 另外用来认连接）。"""
    return hashlib.sha256(_KEY_LABEL + secret.encode("utf-8")).digest()


def fields_of(op: str, command: Mapping[str, object]) -> str:
    """参与签名的字段，固定次序；缺的字段按空串。"""
    if op == "order":
        keys = ("code", "side", "qty", "price", "remark")
    elif op == "cancel":
        keys = ("order_id",)
    else:
        raise ValueError(f"unsupported op: {op}")
    return "|".join([op, *(str(command.get(key, "")) for key in keys)])


def sign(secret: str, op: str, command: Mapping[str, object], now_ms: int, ttl_ms: int = 30_000,
         nonce: str | None = None) -> str:
    """签发一个令牌（服务一侧的 TypeScript 实现与它逐字节一致；这个函数给测试和调试用）。"""
    nonce = nonce or secrets.token_hex(12)
    iat, exp = now_ms, now_ms + ttl_ms
    body = f"{fields_of(op, command)}|{nonce}|{iat}|{exp}"
    mac = hmac.new(derive_key(secret), body.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"v1.{nonce}.{iat}.{exp}.{mac}"


@dataclass(frozen=True)
class AuthResult:
    ok: bool
    code: str = ""  # missing_auth / bad_auth / expired / replayed
    message: str = ""


class AuthVerifier:
    """验令牌：签名对、没过期、没用过。已用过的 nonce 留到它过期。桥重启后，签发早于桥启动的令牌一律作废（内存里的 nonce 表丢了）。"""

    def __init__(self, secret: str, clock: Callable[[], int], started_at: int | None = None):
        self._key = derive_key(secret)
        self._clock = clock
        self._started_at = clock() if started_at is None else started_at
        self._used: dict[str, int] = {}

    def verify(self, op: str, command: Mapping[str, object]) -> AuthResult:
        token = command.get("auth")
        if not isinstance(token, str) or not token:
            return AuthResult(False, "missing_auth", "命令没有带授权令牌")
        parts = token.split(".")
        if len(parts) != 5 or parts[0] != "v1":
            return AuthResult(False, "bad_auth", "授权令牌格式不对")
        _, nonce, iat_text, exp_text, mac = parts
        try:
            iat, exp = int(iat_text), int(exp_text)
        except ValueError:
            return AuthResult(False, "bad_auth", "授权令牌格式不对")
        body = f"{fields_of(op, command)}|{nonce}|{iat}|{exp}"
        expected = hmac.new(self._key, body.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, mac):
            return AuthResult(False, "bad_auth", "授权令牌与命令内容对不上")
        now = self._clock()
        if exp - iat > MAX_TTL_MS or iat > now + SKEW_MS:
            return AuthResult(False, "bad_auth", "授权令牌的时间不合法")
        if now > exp + SKEW_MS or iat < self._started_at - SKEW_MS:
            return AuthResult(False, "expired", "授权令牌已过期")
        self._purge(now)
        if nonce in self._used:
            return AuthResult(False, "replayed", "授权令牌已经用过")
        self._used[nonce] = exp
        return AuthResult(True)

    def _purge(self, now: int) -> None:
        for nonce in [key for key, exp in self._used.items() if now > exp + SKEW_MS]:
            del self._used[nonce]
