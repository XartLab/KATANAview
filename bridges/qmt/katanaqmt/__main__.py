# SPDX-License-Identifier: AGPL-3.0-only
"""启动：python -m katanaqmt --path <userdata_mini> --account <资金账号> --token <token> [--host 127.0.0.1] [--port 47720]

默认只读（锁住）。要下单：加 --enable-trading，并且设环境变量 KATANA_QMT_ALLOW_TRADING=1，两样都要。
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
import time

from .audit import AuditLog
from .auth import AuthVerifier
from .core import BridgeCore
from .server import BridgeServer
from .xt_adapter import XtAdapter


def now_ms() -> int:
    return int(time.time() * 1000)


def trading_allowed(flag: bool, environ: dict[str, str]) -> bool:
    return flag and environ.get("KATANA_QMT_ALLOW_TRADING") == "1"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="katanaqmt")
    parser.add_argument("--path", required=True, help="miniQMT 的 userdata_mini 目录")
    parser.add_argument("--account", required=True, help="资金账号")
    parser.add_argument("--token", default=os.environ.get("KATANA_QMT_TOKEN"), help="连接口令（也可用环境变量 KATANA_QMT_TOKEN）")
    parser.add_argument("--env", choices=("sim", "live"), default="live", help="这个账号是模拟（sim）还是实盘（live）；只是标签，QMT 不告诉我们")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址；桥在另一台机器时用局域网地址")
    parser.add_argument("--port", type=int, default=47720)
    parser.add_argument("--audit-log", default="katanaqmt-audit.jsonl", help="审计日志路径；下单前先写这里")
    parser.add_argument("--enable-trading", action="store_true", help="第一道开关；第二道是环境变量 KATANA_QMT_ALLOW_TRADING=1")
    args = parser.parse_args(argv)
    if not args.token or len(args.token) < 16:
        print("token 至少 16 个字符（--token 或 KATANA_QMT_TOKEN）", file=sys.stderr)
        return 2
    enabled = trading_allowed(args.enable_trading, dict(os.environ))
    if args.enable_trading and not enabled:
        print("只有 --enable-trading 不够，还要环境变量 KATANA_QMT_ALLOW_TRADING=1：桥保持锁住", file=sys.stderr)
    holder: dict[str, BridgeServer] = {}
    adapter = XtAdapter(args.path, args.account, lambda kind, data: holder["server"].push_from_thread(kind, data))
    core = BridgeCore(
        adapter,
        token=args.token,
        account=args.account,
        env=args.env,
        verifier=AuthVerifier(args.token, now_ms),
        audit=AuditLog(args.audit_log, now_ms),
        clock=now_ms,
        trading_enabled=enabled,
    )
    holder["server"] = BridgeServer(core)
    adapter.start()
    print(f"katanaqmt: 账号 {args.account}（{args.env}），{'可下单' if enabled else '只读（锁住）'}，监听 {args.host}:{args.port}")
    asyncio.run(holder["server"].serve(args.host, args.port))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
