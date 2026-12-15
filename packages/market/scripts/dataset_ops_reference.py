# SPDX-License-Identifier: AGPL-3.0-only
"""数据集操作（#2860）的金样例：只调 TSP（tick-stock-panel，MIT，提交 4f4cc5d）原文件里的函数与类。

模块本身带着重依赖（polars、SDK），所以不 import 整个模块：用 ast 从原文件里抠出那一个函数 / 类的源码原样 exec。
- backend/app/tickflow/scheduler.py 的 _Bucket（令牌桶；time.monotonic 换成脚本里的假钟）
- backend/app/services/extend_history.py 的 compute_offset（扩展历史的跨度）
用法（在仓库根目录）：python3 -I packages/market/scripts/dataset_ops_reference.py <tick-stock-panel 目录> packages/market/src/dataset-ops.golden.json
输出文件里已有的 syncWindow 一节（手算的，见 $comment）原样留着。
"""
import ast
import json
import sys
import types
from dataclasses import dataclass  # noqa: F401  （给抠出来的 _Bucket 用）
from datetime import date, timedelta

root, out = sys.argv[1], sys.argv[2]


def extract(path, name):
    source = open(f"{root}/{path}", encoding="utf-8").read()
    for node in ast.parse(source).body:
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)) and node.name == name:
            return ast.get_source_segment(source, node, padded=False)
    raise SystemExit(f"{name} not found in {path}")


class FakeClock:
    now = 0.0

    def monotonic(self):
        return self.now


clock = FakeClock()
fake_time = types.SimpleNamespace(monotonic=clock.monotonic)
scope = {"dataclass": dataclass, "time": fake_time, "timedelta": timedelta}
bucket_src = extract("backend/app/tickflow/scheduler.py", "_Bucket")
# ast 的类节点从 class 那一行起，装饰器 @dataclass 不在里面：照原文补上
exec("@dataclass\n" + bucket_src, scope)
Bucket = scope["_Bucket"]
exec(extract("backend/app/services/extend_history.py", "compute_offset"), scope)
compute_offset = scope["compute_offset"]

# 令牌桶：几组 (rpm, [(时刻秒, 要几个)])，记每一步的等待秒数与剩下的令牌
bucket_cases = []
for rpm, steps in [
    (60, [(0, 1), (0, 1), (0.5, 1), (10, 5)]),
    (2, [(0, 1), (0, 1), (0, 1), (15, 1), (30, 1), (90, 1)]),
    (30, [(0, 30), (0, 1), (1, 1), (2, 1), (61, 1)]),
    (400, [(0, 400), (0, 1), (0.15, 1), (0.3, 3)]),
]:
    clock.now = 0.0
    b = Bucket(capacity=rpm, tokens=rpm, last_refill=0.0)
    out_steps = []
    for at, n in steps:
        clock.now = float(at)
        wait = b.consume(n)
        out_steps.append({"at": at, "take": n, "wait": round(wait, 9), "tokens": round(b.tokens, 9)})
    bucket_cases.append({"rpm": rpm, "steps": out_steps})

# 扩展历史：最早日期往前推 value 个 unit
offset_cases = []
for earliest, value, unit in [
    ("2025-12-15", 1, "year"),
    ("2025-12-15", 6, "month"),
    ("2025-03-01", 1, "month"),
    ("2024-03-01", 1, "year"),
    ("2026-01-31", 36, "month"),
    ("2026-01-31", 10, "year"),
    ("2026-06-10", 7, "day"),
]:
    start = date.fromisoformat(earliest) - compute_offset(value, unit)
    offset_cases.append({"earliest": earliest, "value": value, "unit": unit, "start": start.isoformat()})

try:
    kept = json.load(open(out, encoding="utf-8")).get("syncWindow")
except FileNotFoundError:
    kept = None

json.dump(
    {
        "$comment": [
            "数据集操作（#2860）的金样例。bucket 与 offset 两节由 tick-stock-panel（MIT）提交 4f4cc5d 的参考实现跑出来，没有手改：",
            "python3 -I packages/market/scripts/dataset_ops_reference.py <tick-stock-panel> <本文件>（Python 3.13）；脚本用 ast 从原文件抠出",
            "backend/app/tickflow/scheduler.py 的 _Bucket（time.monotonic 换成假钟）与 backend/app/services/extend_history.py 的 compute_offset 原样执行。",
            "syncWindow 一节不是 TSP 跑出来的（TSP 的 15:30 判据写在路由里，抠不出独立函数）：按 api/kline.py 的收盘判据（北京时间 >= 15:30）与",
            "services/quote_service.py 的 _FINAL_DEADLINE close_final 15:30 手算，每条写了为什么。",
        ],
        "bucket": bucket_cases,
        "offset": offset_cases,
        **({"syncWindow": kept} if kept else {}),
    },
    open(out, "w", encoding="utf-8"),
    ensure_ascii=False,
    indent=2,
)
open(out, "a", encoding="utf-8").write("\n")
print("ok")
