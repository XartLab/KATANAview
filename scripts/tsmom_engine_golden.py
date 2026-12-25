# SPDX-License-Identifier: AGPL-3.0-only
"""用 k-atana 的 crypto_tsmom 源码逐根算目标仓位，对着 src/panels/backtest/tsmom-engine.json 核对（#3198）。

界面的「时间序列动量」回测是照引擎规则另写的一份脚本，两边靠这份对照数据守着一致：
这里跑引擎的 ``on_bar``，``tsmom.test.ts`` 跑界面的脚本，同一串收盘价必须得出同一串仓位。
引擎升版后跑一次；规则没变只会更新版本号，规则变了数据会变，单测跟着红。

    python scripts/tsmom_engine_golden.py --repo <k-atana 目录> --ref github/dev [--write]

只用 ``git show`` 读那个仓库，不写它。Nautilus 和 app 的依赖用空壳顶上，只换掉下单与查仓位两处。
"""

import argparse
import json
import random
import subprocess
import sys
import tomllib
import types
from decimal import Decimal
from pathlib import Path

GOLDEN = Path(__file__).parent.parent / "src/panels/backtest/tsmom-engine.json"
SOURCE = "backend/app/strategies/crypto_tsmom"
# 同 tsmom.ts 的 TSMOM.params（单测查两边相等）。
PARAMS = {
    "bar": "1-MINUTE-LAST-INTERNAL", "sides": "long", "lookback": 1, "vol_window": 2,
    "vol_target": "0.2", "max_leverage": "1", "capital": "1000",
}
# OKX BTC-USDT-SWAP：一张 0.01 BTC，最小 0.01 张，步长 0.01 张。
MULTIPLIER, STEP = Decimal("0.01"), Decimal("0.01")


def closes() -> list[float]:
    """手写的边界（不动、跌、小涨、大涨、连涨减仓）接一段固定种子的随机走势。"""
    out = [100000.0, 100000.0, 100001.0, 100002.0, 100002.0, 99990.0, 100500.0, 110000.0, 121000.0, 121000.1, 120000.0]
    rng = random.Random(3198)
    for _ in range(200):
        out.append(round(out[-1] * (1 + rng.choice([0, 0.0001, 0.001, 0.02]) * rng.uniform(-1, 1.1)), 1))
    return out


def load(source: str) -> types.ModuleType:
    class Shell(types.ModuleType):
        def __getattr__(self, name: str):
            if name.startswith("__"):
                raise AttributeError(name)
            return type(name, (), {})

    for name in (
        "polars", "nautilus_trader", "nautilus_trader.model", "nautilus_trader.trading", "app", "app.engine",
        "app.engine.alerts", "app.engine.guarded", "app.engine.params", "app.engine.risk", "app.engine.warmup",
        "app.portfolio", "app.portfolio.exceptions",
    ):
        sys.modules[name] = Shell(name)
    from dataclasses import field

    sys.modules["app.engine.guarded"]._guarded = lambda fn: fn
    sys.modules["app.engine.params"].param = lambda *_text, **kwargs: field(**kwargs)
    sys.modules["app.engine.risk"].utc_day = lambda _ns: "day"
    module = types.ModuleType("crypto_tsmom")
    sys.modules["crypto_tsmom"] = module
    exec(compile(source, f"{SOURCE}/strategy.py", "exec"), module.__dict__)  # noqa: S102
    return module


def lots(module: types.ModuleType, prices: list[float]) -> list[str]:
    """逐根跑引擎的 on_bar，返回每根收盘后的持仓（BTC）。"""
    net = Decimal(0)

    class Runner(module.TsmomStrategy):
        def __init__(self) -> None:
            self.tsmom = module.TsmomConfig.from_params({"strategy_id": "golden", "instrument_id": "BTC", **PARAMS})
            self.closes = module.deque(maxlen=self.tsmom.history)
            self.clock = types.SimpleNamespace(timestamp_ns=lambda: 0)
            self.book = types.SimpleNamespace(breached=lambda _day, _change: False)
            self.instrument = types.SimpleNamespace(
                multiplier=MULTIPLIER, size_increment=STEP, min_quantity=STEP, make_qty=lambda quantity: quantity
            )
            self.instrument_id, self._last_pnl, self._below_minimum = "BTC", None, False
            self.order_factory = types.SimpleNamespace(market=lambda **order: order)

        def _pnl(self, _close: Decimal) -> Decimal:
            return Decimal(0)

        def _net(self) -> Decimal:
            return net

        def submit_order(self, order: dict) -> None:
            nonlocal net
            net += order["quantity"] if order["order_side"] == "BUY" else -order["quantity"]

    module.OrderSide = types.SimpleNamespace(BUY="BUY", SELL="SELL")
    runner = Runner()
    out = []
    for price in prices:
        runner.on_bar(types.SimpleNamespace(close=price))
        out.append(str((net * MULTIPLIER).normalize() + 0))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--ref", default="github/dev")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()

    def git(*command: str) -> str:
        return subprocess.run(["git", "-C", args.repo, *command], check=True, capture_output=True, encoding="utf-8").stdout

    manifest = tomllib.loads(git("show", f"{args.ref}:{SOURCE}/strategy.toml"))
    prices = closes()
    fresh = {
        "source": f"k-atana {git('rev-parse', '--short=9', args.ref).strip()} {SOURCE}",
        "version": manifest["version"],
        "params": PARAMS,
        "engineParams": sorted(manifest["params"]),
        "closes": prices,
        "lots": lots(load(git("show", f"{args.ref}:{SOURCE}/strategy.py")), prices),
    }
    if args.write:
        GOLDEN.write_text(json.dumps(fresh, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        print(f"写好 {GOLDEN}：{fresh['version']}")
        return 0
    saved = json.loads(GOLDEN.read_text(encoding="utf-8"))
    changed = [key for key in ("params", "engineParams", "closes", "lots") if saved[key] != fresh[key]]
    print(f"对照数据 {saved['version']}，引擎 {fresh['version']}：{'规则变了 ' + '、'.join(changed) if changed else '规则没变'}")
    return 1 if changed else 0


if __name__ == "__main__":
    raise SystemExit(main())
