# ATAS 功能对照表

> 基准：ATAS Platform（Professional 版本）。参考：TigerBot Pro、Botcamp。

---

## 1. Footprint Chart（订单流格子图）

| 功能 | ATAS | TigerBot | Botcamp | KATANAview | 备注 |
|------|------|----------|---------|------------|------|
| Bid/Ask 双列显示 | ✅ | ✅ | ✅ | ✅ 基础 | 现状有，精度不足 |
| Volume Profile 模式 | ✅ | ✅ | ✅ | ❌ | 总量条形，不分 bid/ask |
| Delta Profile 模式 | ✅ | ✅ | ❌ | ❌ | 只显示净 delta |
| Table 混合表格 | ✅ | ❌ | ❌ | ❌ | buy/sell/total/delta 同格 |
| Cluster Scaling（强度缩放） | ✅ | 部分 | ❌ | ❌ | VisibleRange/Datapoint/Hybrid |
| Tick Size 精度 | ✅ 0.01 | ✅ 0.01 | ✅ 0.1 | 待确认 | BTC 通常 0.01-1 |
| Naked POC 高亮 | ✅ | ✅ | ❌ | ❌ | POC 未被后续 bar 覆盖时 |
| POC 状态（F-filled/Naked）| ✅ | ✅ | ❌ | ❌ | |
| Trade Tape（逐笔流水）| ✅ | ✅ | ✅ | 待确认 | 格子右侧成交明细 |
| Delta Histogram 子面板 | ✅ | ✅ | ✅ | ❌ | bar 级 delta 统计面板 |
| Buy/Sell Volume Bar | ✅ | ✅ | ✅ | ✅ 基础 | 每个 cell 的 bid/ask 量 |
| Imbalance 标记 | ✅（红蓝箭头）| ✅ | ❌ | ❌ | bid/ask 比例 > 3:1 |
| 最大可视 bar 数 | 500+ | 200 | 100 | 待确认 | 影响性能 |

---

## 2. 订单簿热图（Orderbook Heatmap）

| 功能 | ATAS | TigerBot | Botcamp | KATANAview | 备注 |
|------|------|----------|---------|------------|------|
| Price × Time 矩阵背景 | ✅ | ✅ | ❌ | ❌ | 热图叠加在主图底部 |
| 实时 depth 更新 | ✅ | ✅ | ❌ | ❌ | 流式更新最后一列 |
| 颜色映射（bid/ask 分色）| ✅ | ✅ | ❌ | ❌ | bid=蓝，ask=红 |
| 颜色强度 = 深度量 | ✅ | ✅ | ❌ | ❌ | 颜色深浅表示 depth 大小 |
| 预取范围配置 | ✅ | ❌ | ❌ | ❌ | prefetch ahead columns |
| Range Clamp（颜色范围）| ✅ | ✅ | ❌ | ❌ | min/max 映射 |
| 盘口快照（Snapshot）| ✅ | ✅ | ✅ | 待确认 | 实时接收还是轮询 |
| 历史热图回放 | ✅ | 部分 | ❌ | ❌ | 需要历史 depth 数据 |

---

## 3. Delta / CVD 指标

| 功能 | ATAS | TigerBot | Botcamp | KATANAview | 备注 |
|------|------|----------|---------|------------|------|
| Cumulative Delta（CVD）| ✅ | ✅ | ✅ | ❌ | 买-卖累计曲线 |
| Per-bar Delta | ✅ | ✅ | ✅ | ✅ 基础 | 每个 bar 的净 delta |
| CVD 可靠性标记 | ✅ | ❌ | ❌ | ❌ | 连续 2+ 非零 bar 才可靠 |
| Delta Divergence 信号 | ✅ | ✅ | ❌ | ❌ | 价格 vs CVD 背离 |
| CVD 子面板 | ✅ | ✅ | ✅ | ❌ | 独立面板与主图同步 |
| Taker Buy Volume 数据 | ✅ | ✅ | 待确认 | 待确认 | 计算 CVD 的必要输入 |
| Delta% 统计 | ✅ | ✅ | ❌ | ❌ | delta / total × 100 |

---

## 4. TapeDelta 6 种信号

| 信号 | ATAS | TigerBot | Botcamp | KATANAview | 检测条件 |
|------|------|----------|---------|------------|----------|
| ABS（Absorption）| ✅ | ✅ | ❌ | ❌ | vol > 2× avg(20) AND body < 0.3× ATR |
| IMB（Imbalance Stack）| ✅ | ✅ | ❌ | ❌ | bid/ask > 3:1，连续 3+ level |
| DIV（Delta Divergence）| ✅ | ✅ | ❌ | ❌ | 价格新高但 CVD 未确认 |
| EXH（Exhaustion）| ✅ | ✅ | ❌ | ❌ | wick/body > 2× AND 反向收盘 |
| UA（Unfinished Auction）| ✅ | ✅ | ❌ | ❌ | 高低位双方量大但未推动价格 |
| HVN（High Volume Node）| ✅ | ✅ | ❌ | ❌ | 多 bar POC 聚集在同一价位 |

---

## 5. DOM / Ladder 面板

| 功能 | ATAS | TigerBot | Botcamp | KATANAview | 备注 |
|------|------|----------|---------|------------|------|
| 报价 ladder（价格行）| ✅ | ✅ | ✅ | ✅ | |
| Chase Tracker | ✅ | ✅ | ❌ | ❌ | 价格追逐检测与可视化 |
| Chase 状态机（Idle/Chasing/Fading）| ✅ | 部分 | ❌ | ❌ | |
| chase.alpha 衰减 | ✅ | ❌ | ❌ | ❌ | 追逐后不动则 alpha 衰减 |
| DOM 追逐动画 | ✅ | 静态 | ❌ | ❌ | 视觉上的追逐指示 |
| Best Bid/Ask 高亮 | ✅ | ✅ | ✅ | ✅ | |

---

## 6. 其他高级指标

| 功能 | ATAS | TigerBot | Botcamp | KATANAview | 备注 |
|------|------|----------|---------|------------|------|
| VPIN | ✅ Enterprise | ❌ | ❌ | ❌ | Volume-synchronized PIN |
| TPO（Market Profile）| ✅ Enterprise | ❌ | ❌ | ❌ | 字母分布图 |
| VRVP（Visible Range VP）| ✅ Enterprise | ❌ | ❌ | ❌ | 可见范围成交量分布 |
| Large Trades（大单标记）| ✅ | ✅ | ❌ | ❌ | 鲸鱼气泡叠加 |
| Liquidation Heatmap | ✅ | ❌ | ❌ | ❌ | 清算水平热图 |
| Open Interest（OI）| ✅ | ✅ | ❌ | ❌ | 未平仓合约 |
| Funding Rate | ✅ | ❌ | ❌ | ❌ | 资金费率 |
| EMA Structure + BOS | ✅ Enterprise | ❌ | ❌ | ❌ | 多周期 EMA + 结构突破 |
| Smart Ranges（SMC）| ✅ Enterprise | ❌ | ❌ | ❌ | Order Blocks / FVG |
| Iceberg Detection | ✅ Enterprise | ❌ | ❌ | ❌ | 冰山订单检测 |
| Forex Signals | ✅ | ❌ | ❌ | ❌ | 外汇信号 |

---

## 7. 渲染质量

| 效果 | ATAS | TigerBot | Botcamp | KATANAview | 备注 |
|------|------|----------|---------|------------|------|
| 热图 GPU 加速 | ✅ | ✅ | ❌ | 待确认 | GPU 渲染 vs Canvas |
| Instanced Rendering | ✅ | 待确认 | ❌ | 待确认 | 大量 cell 批处理 |
| Sub-pane 同步滚动 | ✅ | ✅ | 部分 | 待确认 | crosshair + viewport 同步 |
| 字体渲染精度 | 高 | 中 | 低 | 待确认 | 价格数字清晰度 |
| 动画流畅度 | 60fps | 30fps | 20fps | 待确认 | |
| 多屏/多窗口 | ✅ | ❌ | ❌ | ❌ | |

---

## 8. 数据接入

| 数据源 | ATAS | TigerBot | Botcamp | KATANAview | 备注 |
|--------|------|----------|---------|------------|------|
| Binance aggTrade | ✅ | ✅ | ✅ | 待确认 | 逐笔成交 |
| Binance depth snapshot | ✅ | ✅ | ✅ | 待确认 | L2 盘口 |
| Binance OI | ✅ | ❌ | ❌ | 待确认 | |
| Binance funding rate | ✅ | ❌ | ❌ | 待确认 | |
| 多交易所支持 | ✅ | 部分 | ❌ | ❌ | |
