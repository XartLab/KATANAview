# SPDX-License-Identifier: AGPL-3.0-only
"""限频令牌桶的参考实现 (#3002, TSP X06): 照 TSP 的 _Bucket 的算术另写一份, 跑出金样例, TS 实现 (src/exchanges/rate-meter.ts) 逐条对上.

口径出处 (shy3130/tick-stock-panel@2fcd397, MIT, 2026-12-23 读):
- backend/app/tickflow/scheduler.py 的 _Bucket.consume: 按经过的秒数匀速补 (每秒 capacity / 60 个), 不超过容量;
  够 n 个就扣掉, 回 0; 不够回「还要等几秒」= 差的个数 / 每秒补的个数, 不预扣 (留给下一次再抢).
- 同文件 Scheduler.acquire: 回的等待秒数 > 0 就睡那么久, 醒来再 consume 一次, 直到回 0.
TSP 的桶容量就是 rpm, 每分钟也补 rpm 个; 这里把「容量」与「每分钟补几个」分开写 (capacity, per_minute),
TSP 的口径是两者相等. 我们的请求口 (http.ts) 是容量 1 的桶, 也在这里跑一组.
time.monotonic 换成场景里给定的时刻 (秒), 其余算术的先后次序同 _Bucket.

用法 (在仓库根目录):
    python3 packages/service/scripts/rate_bucket_reference.py
写 packages/service/src/exchanges/rate-bucket.vectors.json. 只用标准库.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
VECTORS = HERE.parent / "src" / "exchanges" / "rate-bucket.vectors.json"


class Bucket:
    """同 _Bucket: tokens 起始满, last_refill 是建桶的时刻."""

    def __init__(self, capacity: float, per_minute: float, start: float) -> None:
        self.capacity = capacity
        self.per_minute = per_minute
        self.tokens = float(capacity)
        self.last_refill = start

    def consume(self, now: float, n: int = 1) -> float:
        elapsed = now - self.last_refill
        refill = elapsed * (self.per_minute / 60.0)
        self.tokens = min(self.capacity, self.tokens + refill)
        self.last_refill = now
        if self.tokens >= n:
            self.tokens -= n
            return 0.0
        deficit = n - self.tokens
        return deficit / (self.per_minute / 60.0)


def run_calls(capacity, per_minute, start, calls):
    """一串单独的 consume: 每条 (时刻, n), 记回的等待秒数与之后桶里剩几个."""
    bucket = Bucket(capacity, per_minute, start)
    steps = []
    for at, n in calls:
        wait = bucket.consume(at, n)
        steps.append({"at": at, "n": n, "wait": wait, "tokens": bucket.tokens})
    return steps


def run_acquire(capacity, per_minute, start, arrivals):
    """照 Scheduler.acquire: 每个请求在 arrival 时刻来, 拿不到就睡回的秒数再试; 请求一个接一个 (前一个拿到才轮到下一个).
    记每个请求拿到令牌的时刻和试了几次."""
    bucket = Bucket(capacity, per_minute, start)
    clock = start
    granted = []
    for arrival in arrivals:
        clock = max(clock, arrival)
        tries = 0
        while True:
            tries += 1
            wait = bucket.consume(clock, 1)
            if wait == 0:
                break
            # 浮点下补出来的可能差一丁点 (0.9999999999999998 个), 回的等待比时钟的精度还小: clock + wait == clock 会原地打转.
            # 真的 time.monotonic 睡过以后总会往前走, 这里就往前走到下一个能表示的时刻.
            later = clock + wait
            clock = later if later > clock else math.nextafter(clock, math.inf)
        granted.append({"arrival": arrival, "granted": clock, "tries": tries, "tokens": bucket.tokens})
    return granted


SCENARIOS = [
    # TSP 口径: 容量 = 每分钟 = 60, 同一刻连着要 62 个: 前 60 个不等, 后面的回 1 秒 (不预扣, 所以回的一样)
    {"name": "tsp-rpm60-burst", "capacity": 60, "perMinute": 60, "start": 0.0,
     "calls": [[0.0, 1]] * 62},
    # TSP 口径, rpm 6 (10 秒补一个): 隔开的请求、半途补了一部分、补满后不再多
    {"name": "tsp-rpm6-spaced", "capacity": 6, "perMinute": 6, "start": 100.0,
     "calls": [[100.0, 1], [100.0, 1], [100.0, 1], [100.0, 1], [100.0, 1], [100.0, 1], [100.0, 1],
               [103.5, 1], [110.0, 1], [110.25, 1], [125.0, 2], [400.0, 1], [400.0, 6], [400.0, 1]]},
    # 一次要多个 (n > 1), 不够时等的是差的那几个
    {"name": "tsp-rpm30-multi", "capacity": 30, "perMinute": 30, "start": 0.0,
     "calls": [[0.0, 25], [0.0, 10], [1.0, 10], [12.0, 10], [12.0, 1]]},
    # 我们的请求口: 容量 1, 每分钟 400 个 (腾讯行情 150 毫秒一个)
    {"name": "ours-burst1-gap150ms", "capacity": 1, "perMinute": 400, "start": 0.0,
     "calls": [[0.0, 1], [0.0, 1], [0.05, 1], [0.15, 1], [0.2, 1], [1.0, 1], [1.0, 1]]},
]

ACQUIRE = [
    # TSP 的 acquire 循环: rpm 6, 9 个请求同一刻来, 前 6 个立刻拿到, 后面每 10 秒放一个
    {"name": "tsp-acquire-rpm6", "capacity": 6, "perMinute": 6, "start": 0.0,
     "arrivals": [0.0] * 9 + [95.0]},
    # 容量 1 (最小间隔 1.2 秒, 东方财富): 5 个同时来
    {"name": "ours-acquire-gap1200ms", "capacity": 1, "perMinute": 50, "start": 0.0,
     "arrivals": [0.0, 0.0, 0.0, 0.0, 0.0, 10.0]},
]


def main() -> None:
    out = {
        "source": "shy3130/tick-stock-panel@2fcd397 backend/app/tickflow/scheduler.py (_Bucket.consume, Scheduler.acquire)",
        "calls": [
            {**{k: v for k, v in s.items() if k != "calls"},
             "steps": run_calls(s["capacity"], s["perMinute"], s["start"], [tuple(c) for c in s["calls"]])}
            for s in SCENARIOS
        ],
        "acquire": [
            {**{k: v for k, v in s.items() if k != "arrivals"},
             "granted": run_acquire(s["capacity"], s["perMinute"], s["start"], s["arrivals"])}
            for s in ACQUIRE
        ],
    }
    VECTORS.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {VECTORS}")


if __name__ == "__main__":
    main()
