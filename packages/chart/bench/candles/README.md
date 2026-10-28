# K 线缩放与实时更新基准

量图表在 1 万、10 万、100 万根 K 线上缩放和实时更新时每帧的成本（KatanaConsole #1407）。场景照 2026-10-28 的 Vela 对比基准：
画布 1600×900，缩放 100 根 → min(总数, 3000) → 100 根（300 帧，按对数等比），实时更新是最后一根每 16 ms 改一次收盘价（300 次），平移看 200 根、每帧往历史挪 3 根（对照：不该随总数据量涨）。

```sh
pnpm --filter @katanaview/chart bench:candles                       # 三种根数 × 三个场景 × 3 轮，约 15 分钟
pnpm --filter @katanaview/chart bench:candles --sizes=10000,100000 --scenarios=zoom --rounds=1 --label=试一下
```

- **JS 时间**：动作的同步部分加上它引出的全部 `requestAnimationFrame` 回调的执行时间，不含等垂直同步；p50、p95、超过 16.7 ms 的帧数。
- **帧间隔**：连续驱动、每帧一个动作，相邻两次 `requestAnimationFrame` 的 timestamp 差，含提交、合成、光栅化，是用户看到的流畅度。
- 表里取各轮的中位数；原始结果写到 `results/<日期>-<名字>.json`。数据是固定种子的合成随机游走，只用来量画法与计算。
- 软件渲染的 Chromium、2 核机器上跑；数字只能跟同一台机器上的另一次对照，别跨机器比。
