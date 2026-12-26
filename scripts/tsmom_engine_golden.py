# SPDX-License-Identifier: AGPL-3.0-only
"""用 k-atana 的 crypto_tsmom 源码逐根算目标仓位，对着 src/panels/backtest/tsmom-engine.json 核对（#3198）。

界面的「时间序列动量」回测是照引擎规则另写的一份脚本，两边靠这份对照数据守着一致：
这里跑引擎的 ``on_bar``，``tsmom.test.ts`` 跑界面的脚本，同一串收盘价必须得出同一串仓位。
规则变没变只看跑出来的仓位和策略自己写的说明（``declared``），不看版本号：k-atana#3775 起版本号是代码指纹，
策略目录和一批共用引擎模块动一行就变，拿它当依据会天天误报。

    python scripts/tsmom_engine_golden.py --repo <k-atana 目录> --ref github/dev [--write]

只用 ``git show`` 读那个仓库，不写它。Nautilus 和 app 的依赖用空壳顶上，只换掉下单、查仓位和记决策几处。
"""

import argparse
import ast
import hashlib
import importlib.abc
import importlib.machinery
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
# 参数优化能调的四项，另对几组调过的（#1105）：窗口比回看长、回看比窗口长、最小窗口、杠杆封顶与不封顶。
TUNED = [
    {"lookback": 5, "vol_window": 10, "vol_target": "0.35", "max_leverage": "2"},
    {"lookback": 30, "vol_window": 7, "vol_target": "1", "max_leverage": "3"},
    {"lookback": 5, "vol_window": 2, "vol_target": "0.2", "max_leverage": "1"},
    {"lookback": 1, "vol_window": 60, "vol_target": "0.01", "max_leverage": "10"},
]
# OKX BTC-USDT-SWAP：一张 0.01 BTC，最小 0.01 张，步长 0.01 张。
MULTIPLIER, STEP = Decimal("0.01"), Decimal("0.01")


def closes() -> list[float]:
    """手写的边界（不动、跌、小涨、大涨、连涨减仓）接一段固定种子的随机走势。"""
    out = [100000.0, 100000.0, 100001.0, 100002.0, 100002.0, 99990.0, 100500.0, 110000.0, 121000.0, 121000.1, 120000.0]
    rng = random.Random(3198)
    for _ in range(200):
        out.append(round(out[-1] * (1 + rng.choice([0, 0.0001, 0.001, 0.02]) * rng.uniform(-1, 1.1)), 1))
    return out


class Shell(types.ModuleType):
    """空壳模块：要什么名字都给一个空类。"""

    __path__: list[str] = []

    def __getattr__(self, name: str):
        if name.startswith("__"):
            raise AttributeError(name)
        return type(name, (), {})


class Shells(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    """策略 import 的引擎模块一律给空壳：引擎多拆出一个模块，这里不用跟着加名字。"""

    def find_spec(self, name, _path=None, _target=None):
        known = name.split(".")[0] in ("polars", "nautilus_trader", "app")
        return importlib.machinery.ModuleSpec(name, self, is_package=True) if known else None

    def create_module(self, spec):
        return Shell(spec.name)

    def exec_module(self, module) -> None:
        from dataclasses import field

        given = {
            "app.engine.guarded": {"_guarded": lambda fn: fn},
            "app.engine.guarded_lifecycle": {"HISTORICAL_ENVS": ("golden",)},
            "app.engine.params": {
                "param": lambda title, unit="", help="", **kwargs: field(metadata={"text": [title, unit, help]}, **kwargs)
            },
            "app.engine.risk": {"utc_day": lambda _ns: "day"},
        }
        module.__dict__.update(given.get(module.__name__, {}))


def load(source: str) -> types.ModuleType:
    sys.meta_path.insert(0, Shells())
    module = types.ModuleType("crypto_tsmom")
    sys.modules["crypto_tsmom"] = module
    exec(compile(source, f"{SOURCE}/strategy.py", "exec"), module.__dict__)  # noqa: S102
    return module


def version(show, files: list[str], manifest: dict) -> str:
    """引擎报的策略版本：照 k-atana catalog 的 ``fingerprint``（策略目录加共用引擎模块的 sha256）取前 12 位。"""
    catalog = ast.parse(show("backend/app/catalog/__init__.py"))
    shared = next(
        ast.literal_eval(node.value)
        for node in catalog.body
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) == "SHARED_ENGINE_MODULES"
    )
    parts = {f"strategy/{name.removeprefix(SOURCE + '/')}": show(name).encode() for name in files if name.endswith(".py")}
    declared = {key: value for key, value in manifest.items() if key != "gate"}
    parts["strategy/strategy.toml"] = json.dumps(declared, sort_keys=True, ensure_ascii=False, default=str).encode()
    parts |= {f"engine_node/{name}": show(f"backend/app/engine/{name}").encode() for name in shared}
    digest = hashlib.sha256()
    for key in sorted(parts):
        digest.update(key.encode() + b"\0" + parts[key] + b"\0")
    return digest.hexdigest()[:12]


def lots(module: types.ModuleType, prices: list[float], params: dict) -> list[str]:
    """逐根跑引擎的 on_bar，返回每根收盘后的持仓（BTC）。"""
    net = Decimal(0)

    class Runner(module.TsmomStrategy):
        def __init__(self) -> None:
            self.tsmom = module.TsmomConfig.from_params({"strategy_id": "golden", "instrument_id": "BTC", **params})
            self.closes = module.deque(maxlen=self.tsmom.history)
            self.errors, self.last_decision, self.venue_env = [], None, "golden"
            self.log = types.SimpleNamespace(warning=print, error=print)
            self.clock = types.SimpleNamespace(timestamp_ns=lambda: 0)
            self.book = types.SimpleNamespace(breached=lambda _day, _change: False)
            self.instrument = types.SimpleNamespace(
                multiplier=MULTIPLIER, size_increment=STEP, min_quantity=STEP, make_qty=lambda quantity: quantity
            )
            self.instrument_id, self._last_pnl, self._below_minimum = "BTC", None, False
            self.order_factory = types.SimpleNamespace(market=lambda **order: order)

        def _pnl(self, _close: Decimal) -> Decimal:
            return Decimal(0)

        def own_quantity(self, _instrument: str) -> Decimal:
            return net

        venue_quantity = own_quantity

        def own_held_for_user(self, _instrument: str) -> bool:
            return False

        def _decide(self, *_args, **_kwargs) -> None:
            pass

        def submit_order(self, order: dict) -> bool:
            nonlocal net
            net += order["quantity"] if order["order_side"] == "BUY" else -order["quantity"]
            return True

    module.OrderSide = types.SimpleNamespace(BUY="BUY", SELL="SELL")
    runner = Runner()
    out = []
    for price in prices:
        runner.on_bar(types.SimpleNamespace(close=price, ts_event=0))
        if runner.errors:
            raise SystemExit(f"引擎在第 {len(out)} 根报错，对照数据不可信: {runner.errors}")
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

    def show(path: str) -> str:
        return git("show", f"{args.ref}:{path}")

    manifest = tomllib.loads(show(f"{SOURCE}/strategy.toml"))
    module = load(show(f"{SOURCE}/strategy.py"))
    fields = module.TsmomConfig.__dataclass_fields__
    prices = closes()
    fresh = {
        "source": f"k-atana {git('rev-parse', '--short=9', args.ref).strip()} {SOURCE}",
        "version": version(show, git("ls-tree", "-r", "--name-only", args.ref, f"{SOURCE}/").split(), manifest),
        "params": PARAMS,
        # 引擎清单里能看到的规则说明：界面启动前拿它跟引擎现在的比，单测查跟 tsmom.ts 抄的一样。
        "declared": {
            "summary": manifest["summary"],
            "params": {key: fields[key].metadata["text"] for key in sorted(manifest["params"])},
        },
        "closes": prices,
        "lots": lots(module, prices, PARAMS),
        "tuned": [{"params": tuned, "lots": lots(module, prices, PARAMS | tuned)} for tuned in TUNED],
    }
    if args.write:
        GOLDEN.write_text(json.dumps(fresh, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        print(f"写好 {GOLDEN}：{fresh['version']}")
        return 0
    saved = json.loads(GOLDEN.read_text(encoding="utf-8"))
    changed = [key for key in ("params", "declared", "closes", "lots", "tuned") if saved.get(key) != fresh[key]]
    print(f"对照数据 {saved['version']}，引擎 {fresh['version']}：{'规则变了 ' + '、'.join(changed) if changed else '规则没变'}")
    return 1 if changed else 0


if __name__ == "__main__":
    raise SystemExit(main())
