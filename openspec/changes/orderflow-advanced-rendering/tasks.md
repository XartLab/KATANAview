## Tasks

### T1 — ClusterKind 4种聚类模式
- [ ] 在 `katana-render/src/lib.rs` 添加 `ClusterKind` 枚举（BidAsk / VolumeProfile / DeltaProfile / Table）
- [ ] 扩展 `RenderConfig` 添加 `cluster_kind: ClusterKind` 和 `cluster_scaling: ClusterScaling`
- [ ] 在 `render_orderflow()` 中新增 ClusterCell RenderPrimitive，按 cluster_kind 分支渲染
- [ ] BidAsk 行为与现有 FootprintCell 逐位兼容（向后兼容）
- [ ] 添加 `katana_render` 测试：`render_orderflow` 在 VolumeProfile 模式下输出 ClusterCell

### T2 — NPoc 状态机 + Naked POC 判断
- [ ] 在 `katana-data` 或 `katana-render` 实现 `NPoc` 枚举（None / Naked / Filled）
- [ ] 复刻 Flowsurface `update_poc_status` 算法（`/tmp/flowsurface/data/src/aggr/time.rs`）
- [ ] 扩展 `FootprintBar` 或 `OrderflowDelta` 携带 `NPoc` 状态
- [ ] 在 `RenderPrimitive` 添加 `NakedPocRow` 变体
- [ ] 添加 `katana_data` 测试：已知 3-bar 序列，POC 状态与 Flowsurface 输出一致

### T3 — ClusterScaling 3种强度缩放
- [ ] 实现 `ClusterScaling` 枚举（VisibleRange / Datapoint / Hybrid）
- [ ] 在 `render_orderflow` 的 cell alpha 计算中应用 scaling 策略
- [ ] 添加测试：Hybrid{weight: 0.3} 的 alpha 值与公式计算一致

### T4 — FootprintSummary 扩展
- [ ] 扩展 `katana-render` 的 `FootprintSummary`（已有 buy/sell/total/delta，新增 delta_pct）
- [ ] `delta_pct = (delta / total) × 100`，total=0 时返回 0.0
- [ ] 添加测试：已知 buy=800, sell=400，delta_pct=33.33

### T5 — TapeDelta 6种信号检测
- [ ] 添加 `SignalKind` 枚举（ABS / IMB / DIV / EXH / UA / HVN）
- [ ] 在 `katana-render` 添加 `SignalMarker` 和 `HVNRegion` RenderPrimitive
- [ ] 实现 ABS 检测算法：vol > avg_vol(20) × 2.0 AND body < ATR × 0.3
- [ ] 实现 IMB 检测：bid/ask > threshold（默认 3:1）连续 3+ levels
- [ ] 实现 DIV 检测：价格创新高/低但 CVD 未确认
- [ ] 实现 EXH 检测：wick_vol/body_vol > threshold AND 收盘与影线反向
- [ ] 实现 UA 检测：high/low + 双方量都大 + 未推动价格
- [ ] 实现 HVN 检测：相邻 bar POC 聚集（距离 < tick_size × k）
- [ ] 添加测试：fixture 数据下 6 种信号全部触发对应 RenderPrimitive

### T6 — CumulativeDeltaIndicator
- [ ] 在 `katana-render` 添加 `CumulativeDeltaSeries` 数据结构
- [ ] 实现 CVD 计算：delta[bucket] = buy - sell；CVD[n] = Σ delta[i]
- [ ] 实现 reliable_indices：连续 ≥2 个非零 delta 才标记可靠
- [ ] 在 `render_orderflow` 或作为独立指标渲染 CVD 折线
- [ ] 添加测试：已知 bar 序列，CVD 值与手工计算一致

### T7 — TickAggr tick数量聚合
- [ ] 在 `katana-data` 添加 `TickAggr` 和 `TickCount` 枚举（10/20/50/100/200/500/1000/2000/5000/10000）
- [ ] 实现 `TickAccumulation`：按 tick 数量聚合，is_full(interval) 判断
- [ ] 修改 `katana-data` 的数据管道支持 tick 周期模式（不只是时间）
- [ ] 添加测试：TickAggr{interval: 100} 正确分桶

### T8 — DOM ChaseTracker
- [ ] 在 `katana-data` 或 `katana-render` 实现 `ChaseTracker`
- [ ] 实现 `ChaseProgress` 状态机（Idle / Chasing / Fading）
- [ ] 实现 `consecutive_to_alpha`：1 - 1/(1+n)
- [ ] 在 `katana-render` 的 `RenderPrimitive` 添加 DOM 追逐可视化
- [ ] 添加测试：已知 best_bid 序列，segment() 与 Flowsurface 输出一致

### T10 — Custom Indicator API 插件接口（AlphaTrend 示例）
- [ ] 在 `katana-render` 添加 `CustomIndicator` 数据结构（`name`, `params`, `compute_fn`, `render_fn`）
- [ ] 复刻 TapeDelta `alphaTrend.js` 的 trailing stop 算法（ratchet 机制：只收紧不放松）
- [ ] 实现 `AlphaTrend` 指标：`upT = low - coef × ATR`，`downT = high + coef × ATR`
- [ ] 实现 crossover 信号检测：trend[i] > trend[i-2] 为买入，trend[i] < trend[i-2] 为卖出
- [ ] 在 `katana-panels` 的 GPUI 层添加 `GpuiIndicatorPlugin` trait，供面板注册自定义指标
- [ ] 添加测试：已知 OHLCV 序列，AlphaTrend trailing line 值与 `simpleATR` + ratchet 逻辑手工计算一致

### T11 — Orderbook Heatmap 渲染
- [ ] 在 `katana-render` 添加 `HeatmapMatrix` 数据结构（`Float64Array` row-major, rows=price, cols=time）
- [ ] 实现 `render_orderbook_heatmap()`：接受 `matrix, rows, cols, xStart, xStep, yStart, yStep`
- [ ] 实现 `appendHeatmapColumn()` 流式更新（最后一个 column 就地更新）
- [ ] 实现 `setHeatmapRange(min, max)` 颜色映射 clamp
- [ ] 添加测试：已知 200×500 矩阵，渲染 primitive 数量与矩阵面积成正比

### T9 — 向后兼容验证
- [ ] 现有 FootprintPanel 在 BidAsk 模式下渲染 primitive 数量与 T1 前相同
- [ ] `cargo build -p katana-render -p katana-data` 无编译错误
- [ ] `pnpm test` 通过（KATANAview 为 Rust 项目，验证 cargo test）
- [ ] 所有新增 RenderPrimitive 变体在 GPUI adapter 层有对应的映射

### Dependencies
- T1, T2, T3, T4 可并行（各自独立扩展 RenderConfig / RenderPrimitive）
- T5 依赖 T4（FootprintSummary.delta_pct 是 IMB 和 DIV 的输入）
- T6 依赖 T4
- T7 独立
- T8 独立
- T10 独立（在 T1 完成后可开始）
- T11 独立
- T9 依赖 T1-T8, T10, T11

### Verification Gates
- `cargo build -p katana-render -p katana-data`
- `cargo test -p katana-render`
- `cargo test -p katana-data`
- Visual review: FootprintPanel 在 4 种 cluster mode 下渲染正确
- Visual review: Naked POC 在后续 bar 未覆盖时高亮显示
- Visual review: TapeDelta 6 种信号在 fixture 数据下触发
- Visual review: AlphaTrend trailing line 在 up/down trend 时正确变色并 ratchet
- Visual review: Orderbook Heatmap 在 price×time 矩阵下正确渲染热力图
