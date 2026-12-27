# SPDX-License-Identifier: AGPL-3.0-only
"""用 k-atana 的 crypto_tsmom 源码逐根算目标仓位，对着 src/panels/backtest/tsmom-engine.json 核对（#3198）。

界面的「时间序列动量」回测是照引擎规则另写的一份脚本，两边靠这份对照数据守着一致：
这里跑引擎的 ``on_bar``，``tsmom.test.ts`` 跑界面的脚本，同一串收盘价必须得出同一串仓位。
规则变没变只看跑出来的仓位和策略自己写的说明（``declared``），不看版本号：k-atana#3775 起版本号是代码指纹，
策略目录和一批共用引擎模块动一行就变，拿它当依据会天天误报。

``versions`` 反过来用这个指纹：引擎的清单里能认出它跑哪份代码的只有版本号（#3220），所以把 k-atana 历史上
每份代码都跑一遍，记下哪些跟现在的规则一样、哪些不一样。启动窗口拿引擎报的版本号来查。

    python scripts/tsmom_engine_golden.py --repo <k-atana 目录> --ref github/dev [--write]

只读那个仓库，不写它。Nautilus 和 app 的依赖用空壳顶上，只换掉下单、查仓位和记决策几处；年化用的
``warmup.py`` 跑真的。退出码：0 规则没变，1 规则变了，2 没法比（空壳不够用、读不到仓库，以及别的报错）。
"""

import argparse
import ast
import functools
import hashlib
import importlib.abc
import importlib.machinery
import json
import random
import subprocess
import sys
import tomllib
import traceback
import types
from decimal import Decimal
from pathlib import Path

GOLDEN = Path(__file__).parent.parent / "src/panels/backtest/tsmom-engine.json"
SOURCE = "backend/app/strategies/crypto_tsmom"
CATALOG, WARMUP = "backend/app/catalog/__init__.py", "backend/app/engine/warmup.py"
# 版本号从这个提交起是代码指纹（k-atana#3775）。
FINGERPRINTS_SINCE = "ae7765753"
# 同 tsmom.ts 的 TSMOM.params 加周期（单测查两边相等）。
PARAMS = {
    "bar": "1-MINUTE-LAST-EXTERNAL", "sides": "long", "lookback": 1, "vol_window": 2,
    "vol_target": "0.2", "max_leverage": "1", "capital": "1000",
}
# 参数优化能调的四项，另对几组调过的（#1105）：窗口比回看长、回看比窗口长、最小窗口、杠杆封顶与不封顶。
TUNED = [
    {"lookback": 5, "vol_window": 10, "vol_target": "0.35", "max_leverage": "2"},
    {"lookback": 30, "vol_window": 7, "vol_target": "1", "max_leverage": "3"},
    {"lookback": 5, "vol_window": 2, "vol_target": "0.2", "max_leverage": "1"},
    {"lookback": 1, "vol_window": 60, "vol_target": "0.6", "max_leverage": "10"},
]
# 年化跟 K 线周期走（k-atana#3895），所以每组参数在三个周期上都对。
BARS = ["1-MINUTE-LAST-EXTERNAL", "1-HOUR-LAST-EXTERNAL", "1-DAY-LAST-EXTERNAL"]
# OKX BTC-USDT-SWAP：一张 0.01 BTC，最小 0.01 张，步长 0.01 张。
MULTIPLIER, STEP = Decimal("0.01"), Decimal("0.01")


def closes() -> list[float]:
    """手写的边界（不动、跌、小涨、大涨、连涨减仓）接一段固定种子的随机走势。"""
    out = [100000.0, 100000.0, 100001.0, 100002.0, 100002.0, 99990.0, 100500.0, 110000.0, 121000.0, 121000.1, 120000.0]
    rng = random.Random(3198)
    for _ in range(200):
        out.append(round(out[-1] * (1 + rng.choice([0, 0.0001, 0.001, 0.02]) * rng.uniform(-1, 1.1)), 1))
    return out


class Anything(type):
    def __getattr__(cls, name: str):
        if name.startswith("__"):
            raise AttributeError(name)
        return lambda *_args, **_kwargs: cls()


class Blank(metaclass=Anything):
    """空类：什么参数都收，``X.from_str(...)`` 这类构造给一个空实例。实例上没有的字段照样报错，不悄悄放过。"""

    def __init__(self, *_args, **_kwargs) -> None:
        pass


class Shell(types.ModuleType):
    """空壳模块：要什么名字都给一个空类。"""

    __path__: list[str] = []

    def __getattr__(self, name: str):
        if name.startswith("__"):
            raise AttributeError(name)
        return type(name, (Blank,), {})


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


def load(source: str, warmup: str) -> types.ModuleType:
    if not any(isinstance(finder, Shells) for finder in sys.meta_path):
        sys.meta_path.insert(0, Shells())
    for name, path, code in (("app.engine.warmup", WARMUP, warmup), ("crypto_tsmom", f"{SOURCE}/strategy.py", source)):
        module = types.ModuleType(name)
        sys.modules[name] = module
        exec(compile(code, path, "exec"), module.__dict__)  # noqa: S102
    return module


def version(show, files: list[str], manifest: dict) -> str:
    """引擎报的策略版本：照 k-atana catalog 的 ``fingerprint``（策略目录加共用引擎模块的 sha256）取前 12 位。"""
    catalog = ast.parse(show(CATALOG))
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
        """策略自己的字段由它自己的 ``__init__`` 建，这里只补引擎基类和 Nautilus 给的那些。"""

        def __init__(self) -> None:
            config = module.TsmomConfig.from_params({"strategy_id": "golden", "instrument_id": "BTC", **params})
            super().__init__(config, limits=None, book=types.SimpleNamespace(breached=lambda _day, _change: False))
            self.errors, self.last_decision, self.venue_env = [], None, "golden"
            self.book = types.SimpleNamespace(breached=lambda _day, _change: False)
            self.log = types.SimpleNamespace(warning=print, error=print)
            self.clock = types.SimpleNamespace(timestamp_ns=lambda: 0)
            self.instrument = types.SimpleNamespace(
                multiplier=MULTIPLIER, size_increment=STEP, min_quantity=STEP, make_qty=lambda quantity: quantity
            )
            self.instrument_id = "BTC"
            self.order_factory = types.SimpleNamespace(market=lambda **order: order)

        def own_quantity(self, _instrument: str) -> Decimal:
            return net

        def _net(self) -> Decimal:
            return net

        venue_quantity = own_quantity

        # 盈亏只喂给日亏线，对照里日亏线关着；新旧代码算它的函数名不同。
        def _pnl(self, *_args) -> Decimal:
            return Decimal(0)

        _change_since_checked = _change_without_baseline = _pnl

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
            raise RuntimeError(f"引擎在第 {len(out)} 根报错，对照数据不可信: {runner.errors}")
        out.append(str((net * MULTIPLIER).normalize() + 0))
    return out


def runs(module: types.ModuleType, prices: list[float]) -> list[dict]:
    """每个周期、每组参数各跑一遍。仓位写成一行，用空格隔开。"""
    sets = [{"bar": bar} | tuned for bar in BARS for tuned in [{}, *TUNED]]
    return [{"params": params, "lots": " ".join(lots(module, prices, PARAMS | params))} for params in sets]


def differs(saved: list[dict], fresh: list[dict]) -> list[str]:
    """仓位不同的那几组，写明从哪根收盘开始不同。"""
    out = []
    before = {json.dumps(run["params"], sort_keys=True): run["lots"].split() for run in saved}
    for run in fresh:
        old, new = before.get(json.dumps(run["params"], sort_keys=True)), run["lots"].split()
        label = " ".join(f"{key}={value}" for key, value in run["params"].items())
        if old is None or len(old) != len(new):
            out.append(f"  {label}：对照数据里没有这一组")
            continue
        bars = [index for index, pair in enumerate(zip(old, new, strict=True)) if pair[0] != pair[1]]
        if bars:
            first = bars[0]
            out.append(f"  {label}：从第 {first + 1} 根开始不同（对照 {old[first]}，引擎 {new[first]}），共 {len(bars)}/{len(new)} 根")
    return out


def versions(git, ref: str, prices: list[float], fresh: list[dict]) -> dict[str, list[str]]:
    """k-atana 历史上每份代码的版本号，按仓位跟 ``fresh`` 一不一样分两堆。"""
    blobs: dict[str, str] = {}
    same_rules: dict[tuple[str, str], bool] = {}
    out: dict[str, set[str]] = {"same": set(), "different": set()}
    paths = [f"{SOURCE}/", CATALOG, "backend/app/engine/"]
    # 带路径的 git log 默认略过内容最后没留下的分支，那些提交也可能被人跑着，要 --full-history。
    for commit in git("log", "--full-history", "--format=%H", f"{FINGERPRINTS_SINCE}^..{ref}", "--", *paths).split():
        tree = {}
        for line in git("ls-tree", "-r", commit, "--", *paths).splitlines():
            meta, path = line.split("\t")
            tree[path] = meta.split()[2]

        def show(path: str, tree: dict[str, str] = tree) -> str:
            sha = tree[path]
            if sha not in blobs:
                blobs[sha] = git("cat-file", "blob", sha)
            return blobs[sha]

        # 这条历史里有的分支还没合进 #3775，版本号是 1.0.x，不是指纹。
        if 'lambda: fingerprint(self)[:12]' not in show(CATALOG):
            continue
        key = (tree[f"{SOURCE}/strategy.py"], tree[WARMUP])
        if key not in same_rules:
            same_rules[key] = runs(load(show(f"{SOURCE}/strategy.py"), show(WARMUP)), prices) == fresh
        files = [path for path in tree if path.startswith(f"{SOURCE}/")]
        name = version(show, files, tomllib.loads(show(f"{SOURCE}/strategy.toml")))
        out["same" if same_rules[key] else "different"].add(name)
    if both := out["same"] & out["different"]:
        raise RuntimeError(f"同一个版本号跑出两种仓位，不能拿它认规则：{'、'.join(sorted(both))}")
    return {key: sorted(names) for key, names in out.items()}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--ref", default="github/dev")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()

    def git(*command: str) -> str:
        return subprocess.run(["git", "-C", args.repo, *command], check=True, capture_output=True, encoding="utf-8").stdout

    @functools.cache
    def show(path: str) -> str:
        return git("show", f"{args.ref}:{path}")

    manifest = tomllib.loads(show(f"{SOURCE}/strategy.toml"))
    prices = closes()
    module = load(show(f"{SOURCE}/strategy.py"), show(WARMUP))
    fresh_runs = runs(module, prices)
    fields = module.TsmomConfig.__dataclass_fields__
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
        "runs": fresh_runs,
    }
    if args.write:
        fresh["versions"] = versions(git, args.ref, prices, fresh_runs)
        GOLDEN.write_text(json.dumps(fresh, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        same, different = (len(fresh["versions"][key]) for key in ("same", "different"))
        print(f"写好 {GOLDEN}：{fresh['version']}；历史版本规则一样的 {same} 个，不一样的 {different} 个。再跑 pnpm exec vp check --fix src/panels/backtest/tsmom-engine.json 排版")
        return 0
    saved = json.loads(GOLDEN.read_text(encoding="utf-8"))
    names = {"params": "参数", "declared": "策略说明", "closes": "收盘价", "runs": "仓位"}
    changed = [name for key, name in names.items() if saved.get(key) != fresh[key]]
    print(f"对照数据 {saved['version']}，引擎 {fresh['version']}：{'规则变了（' + '、'.join(changed) + '）' if changed else '规则没变'}")
    print("\n".join(differs(saved.get("runs", []), fresh_runs)))
    return 1 if changed else 0


if __name__ == "__main__":
    # Python 自己报错退出也是 1，会跟「规则变了」混在一起。
    try:
        code = main()
    except Exception as error:  # noqa: BLE001
        traceback.print_exc()
        print(f"没法比：{error}。引擎用到空壳里没有的东西时，规则可能也变了，先在这个脚本里补上再跑。")
        code = 2
    raise SystemExit(code)
