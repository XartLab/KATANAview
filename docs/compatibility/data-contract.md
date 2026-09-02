# Compatibility Spec · Data Contract

冻结的输入/内部数据契约。时间戳一律 **Unix seconds**（引擎内 `Date.now()/1000`）。

## Kline（主图 / 回放）

平行数组语义（ofc 内部 `bars: FootprintBar[]`，回放窗口上限 ~1000）：

```
setKlines(ts, o, h, l, c, v)   // 全量
appendKline / updateLastKline / popLastKline
setCandleInterval(seconds)
setPrecision(decimals)
```

- 时间戳 **Unix seconds**，严格升序；OHLCV 有限数、volume ≥ 0。
- Binance kline REST 返回 ms → 适配层 `/1000` 转秒（`lib/orderflow-live.ts`）。

## Heatmap 矩阵（row-major）

```
index = row * cols + col        // rows=价格档位, cols=时间桶
xStart + col*xStep → 时间; yStart + row*yStep → 价格
```

- 会话内 `yStart/yStep/rows` 固定；`xStep` 对齐 candle interval。
- 内部存储 = `HeatmapRingBuffer` 环形列（circular-column 是生产形态，非每列复制整矩阵）。
- 归一化（`IntensityScaler`）：`value <= min → 0`，`value >= max → 1`，线性插值；`setHeatmapRange(min,max)`。

## Footprint 批量契约（aggTrades）

```
flat Float64Array: [barIdx, price, qty, isBuyerMaker, ...] 每 4 个元素一笔
isBuyerMaker: 1 = 买方是 maker（主动卖/sell aggressor）; 0 = 买方是 taker（主动买/buy aggressor）
levels[]{ price, bidVolume, askVolume, delta }   // bidVolume=主动卖, askVolume=主动买
```

## Binance L2（**修正后契约**）

现状流：`@depth<levels>@100ms` = **top-N 部分快照流**（每包是自洽完整 top-N），
`onmessage` 整表替换对显示语义**正确**。已知缺口与升级路径（官方 9 步流程，已核验）：

| 层 | 现状 | 缺口 / 升级 |
|---|---|---|
| 显示层（DOM 阶梯/深度曲线，top-20） | 整表替换 ✅；u 单调性（`lastUpdateId`/`u` 容忍读取，乱序/迟到/重复丢弃）✅；指数退避+jitter（1000ms×2 封顶 30s，+0-25%）✅ | 无（2026-09 冻结） |
| 全深热图（Bookmap 语义 mid±30 档） | 20 档天花板，60 行网格 2/3 恒空 | 需升级 `@depth@100ms` **全深 diff 流** + U/u/pu + REST 重同步 |

官方 U/u/pu 对账流程（升级时执行）：
1. WS diff 事件**先入缓冲**；
2. 拉 REST `/depth?limit` 得 `lastUpdateId` 快照；
3. 丢弃 `u < lastUpdateId` 的缓冲事件；
4. 首应用事件须满足 `U <= lastUpdateId <= u`（期货变体）；
5. 每个新事件的 `pu` 必须 == 前一事件的 `u`，否则丢本地簿、回第 1 步（REST 重同步）；
6. diff 事件每档量为**绝对值**，`qty=0` = 删档；按 update-ID（u/pu）顺序应用，非到达序；
7. Spot 与期货连续性校验方式不同（Spot 查 `U != last+1`，期货查 `pu != last`）；
8. 注意：delete-on-0 必要但不充分（ghost level 现象）；Binance/OKX 无历史深度端点，历史 L2 需自录。

> 红线：清算数据不前端直连 Binance WS（走 `/api/aliquidation`）。L2 深度当前由 `use-binance-l2` 直连
> fstream（非红线内），升级到全深流时若需 REST snapshot，优先经自有代理避免浏览器直打交易所 REST。

## tick size

- 现状：`inferTickFromPrice(price)` 按价格档启发式推断（liq/liquidity heatmap、footprint 由 quote 推导）。
- 已知偏差：真实品种可能错位（BTC 推断 0.5 vs 实际 0.10；DOGE 推断 0.0001 vs 实际 0.00001）。
- 升级项：exchangeInfo `PRICE_FILTER.tickSize` 经服务端代理下发（见 `status.md`）。
