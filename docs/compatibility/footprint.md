# Compatibility Spec · Footprint

## 三种显示模式

| 模式 | 内容 |
|---|---|
| BidAsk | 每档 `[bidVolume \| askVolume]`（主动卖 \| 主动买） |
| Delta | `askVolume - bidVolume` |
| Volume | `askVolume + bidVolume` |

## 聚合（`@katana/ofc` aggregate.ts + orderflow-live.ts）

- 分桶键 = `barTime(对齐周期)` + `priceIndex = floor(price/tick)` 整数索引 → 防浮点漂移。
- `isBuyerMaker` 语义已核验：`m=true → 主动卖 → bidVolume`；`m=false → 主动买 → askVolume`。
- POC = `argmax(total)` 的桶心。
- imbalance 为**参数化**实现（非上游固定值）：`imbalanceRatio`（默认 3.0，是我们的默认）、
  `minVolume`、`showPoc`、`showImbalance`、`imbalanceMethod`（diagonal|horizontal）、
  `stackedImbalanceMinCount`、`imbalanceMaxAge`。

## LOD（按 barWidth 分级，阈值是我们自己的性能策略）

```
barWidth < 10px   → 简化成 candle
10–34px           → candle + delta shading
>= 34px           → 完整 footprint text cells
```

## 已知差距（→ status.md）

- live/回放路径当前全量重建（`trades.slice().reverse()` + 每事件重算）；升级为**增量累加器**
  （持久 per-bar Map，逐笔并入，滚出窗口才整根淘汰）。
- footprint 面板双轨：footprint.tsx 走 lightweight-orderflow-charts（MIT custom series）；
  orderflow-chart 面板走 ofc 自研引擎（GPU 实例化 + 热图集成，外部库无此能力，属刻意分工）。
