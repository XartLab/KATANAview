## Purpose

将 Flowsurface（GPL-3.0）和 TapeDelta 的高级订单流渲染算法内化到 KATANAview，扩展 Footprint 聚类模式、Naked POC 判断、TapeDelta 6 种信号检测、Cumulative Delta 指标和 DOM 追逐追踪，替换 KATANAview 现有基础算法。

**不做什么**：不复制 Flowsurface 的 iced UI 层；不改动 Execution Gateway；不引入 GPL 代码到 katana-app。

---

## ADDED Requirements

### Requirement: ClusterKind — 4 种 Footprint 聚类模式

系统 MUST 支持 4 种 Footprint 聚类模式，切换时不丢失 viewport、crosshair 和 config 状态。

#### Scenario: Render BidAsk cluster (现状)
- **GIVEN** FootprintPanel 配置为 `ClusterKind::BidAsk`，一个 bar 有 3 个价格 level
- **WHEN** 渲染器输出该 bar 的 footprint cell
- **THEN** 每个 cell 显示 bid_volume | ask_volume 双列数值，颜色按 delta 方向

#### Scenario: Render VolumeProfile cluster
- **GIVEN** FootprintPanel 配置为 `ClusterKind::VolumeProfile`
- **WHEN** 渲染器输出该 bar 的 footprint cell
- **THEN** 每个 cell 只显示合成总量 bar（不分 bid/ask），宽度按 total_volume 归一化

#### Scenario: Render DeltaProfile cluster
- **GIVEN** FootprintPanel 配置为 `ClusterKind::DeltaProfile`
- **WHEN** 渲染器输出该 bar 的 footprint cell
- **THEN** 每个 cell 只显示 delta 值（正=买主导，负=卖主导），方向用颜色或符号标记

#### Scenario: Render Table cluster
- **GIVEN** FootprintPanel 配置为 `ClusterKind::Table`
- **WHEN** 渲染器输出该 bar 的 footprint cell
- **THEN** 每个 cell 以混合表格形式展示 buy_qty、sell_qty、total、delta

#### Scenario: Change cluster kind without losing view state
- **GIVEN** FootprintPanel 处于第 7 个 bar，viewport.offset=6，crosshair 可见
- **WHEN** 用户切换 cluster kind
- **THEN** viewport.offset 保持 6，crosshair 保持可见，仅渲染输出改变

---

### Requirement: Naked POC — POC 是否被后续 bar 覆盖判断

系统 MUST 在 Footprint 中实现 Naked POC 判断：POC 被后续 bar 的价格范围覆盖时标记为 Filled，未被覆盖时标记为 Naked。

#### Scenario: POC is naked (not filled by subsequent bars)
- **GIVEN** Bar[5] 的 POC 价格 = 100.00；Bar[6].low=99.80，Bar[6].high=99.95（不覆盖 100.00）；Bar[7].low=99.90，Bar[7].high=100.05（覆盖 100.00）
- **WHEN** update_poc_status 对 Bar[5] 执行 Naked POC 判断
- **THEN** Bar[5].poc.status = `NPoc::Naked`，POC 行高亮显示

#### Scenario: POC is filled by subsequent bar
- **GIVEN** Bar[5] 的 POC 价格 = 100.00；Bar[6].low=99.95，Bar[6].high=100.10（覆盖 100.00）
- **WHEN** update_poc_status 对 Bar[5] 执行 Naked POC 判断
- **THEN** Bar[5].poc.status = `NPoc::Filled{at: Bar[6].time}`，POC 行不单独高亮

#### Scenario: Naked POC rendering
- **GIVEN** FootprintPanel 配置启用 Naked POC 显示，某个 bar 的 POC 状态为 Naked
- **WHEN** render_orderflow 输出该 bar 的 RenderFrame
- **THEN** 该 bar 的 POC 价格行有额外的背景高亮（不透明背景行），POC 单元格标 poc=true

---

### Requirement: ClusterScaling — 强度缩放策略

系统 MUST 支持 3 种 cluster 强度缩放策略，在 viewport 范围内动态调整 cell 透明度。

#### Scenario: VisibleRange scaling (default)
- **GIVEN** FootprintPanel 配置为 `ClusterScaling::VisibleRange`，可见 bar 范围内最大成交量 = 5000
- **WHEN** 渲染 bar i，其某 level 成交量 = 2500
- **THEN** 该 level 的 alpha = alpha_min + (2500/5000) × (alpha_max - alpha_min)

#### Scenario: Datapoint scaling
- **GIVEN** FootprintPanel 配置为 `ClusterScaling::Datapoint`，当前 bar 最大成交量 = 3000，某 level = 1500
- **WHEN** 渲染该 bar 的 cell
- **THEN** alpha = alpha_min + (1500/3000) × (alpha_max - alpha_min)，不考虑其他 bar

#### Scenario: Hybrid scaling
- **GIVEN** FootprintPanel 配置为 `ClusterScaling::Hybrid{weight: 0.3}`，visible_max=5000，datapoint_max=3000，level_qty=1500
- **WHEN** 渲染该 cell
- **THEN** effective = visible_max × 0.3 + datapoint_max × 0.7 = 1500 + 2100 = 3600；alpha = alpha_min + (1500/3600) × (alpha_max - alpha_min)

---

### Requirement: FootprintSummary — Bar 级统计扩展

系统 MUST 在每个 Footprint bar 的 summary 中暴露 buy、sell、total、delta、delta_pct 五个字段，供渲染和信号检测使用。

#### Scenario: FootprintSummary from trades
- **GIVEN** 一个 bar 的 `KlineTrades.trades` 包含 price=100.00(buy=500,sell=300) 和 price=100.05(buy=200,sell=400)
- **WHEN** `FootprintSummary::from_trades()` 被调用
- **THEN** 返回 buy=700, sell=700, total=1400, delta=0, delta_pct=0.0

#### Scenario: FootprintSummary with delta percentage
- **GIVEN** 一个 bar 的 buy=800, sell=400
- **WHEN** `FootprintSummary::new(buy, sell)` 被调用
- **THEN** delta=400, delta_pct=(400/1200)×100=33.33

---

### Requirement: TapeDelta Signals — 6 种订单流信号检测

系统 MUST 在 Footprint/OFC 面板中支持 6 种 TapeDelta 信号检测，每种信号有独立配置和可视化标记。

#### Scenario: ABS (Absorption) signal detection
- **GIVEN** FootprintPanel 启用 ABS 检测，abs_volume_ratio=2.0，abs_body_ratio=0.3
- **WHEN** Bar[i] 的成交量 > avg_vol(20) × 2.0 AND bar实体 < ATR × 0.3
- **THEN** 在该 bar 的对应价格 level 输出 `RenderPrimitive::SignalMarker { kind: ABS }`，颜色高亮买/卖侧

#### Scenario: IMB (Imbalance Stack) signal detection
- **GIVEN** FootprintPanel 启用 IMB 检测，threshold=3（bid/ask > 3:1），stacked_min=3 levels
- **WHEN** 连续 3+ 个 price level 的 bid_qty/ask_qty > threshold
- **THEN** 输出 `RenderPrimitive::SignalMarker { kind: IMB }`，颜色深度表示堆叠强度

#### Scenario: DIV (Delta Divergence) signal detection
- **GIVEN** FootprintPanel 启用 DIV 检测
- **WHEN** Bar[i] 价格创新高但 CVD 没有确认（价格新高 AND CVD <= CVD[n-1]）
- **THEN** 输出 `RenderPrimitive::SignalMarker { kind: DIV }`，在价格和 CVD 分叉处标记

#### Scenario: EXH (Exhaustion) signal detection
- **GIVEN** FootprintPanel 启用 EXH 检测，wick_body_ratio=2.0
- **WHEN** (wick_vol / body_vol > 2.0) AND 收盘方向与影线方向相反
- **THEN** 输出 `RenderPrimitive::SignalMarker { kind: EXH }`，在影线区域高亮

#### Scenario: UA (Unfinished Auction) detection
- **GIVEN** FootprintPanel 启用 UA 检测，auction_min_vol=某阈值
- **WHEN** Bar[i] 在 high 或 low 位置，且 bid_vol > min AND ask_vol > min，且价格未通过该位置
- **THEN** 输出 `RenderPrimitive::SignalMarker { kind: UA }`，在高低点画水平等待区域

#### Scenario: HVN (High Volume Node) detection
- **GIVEN** FootprintPanel 启用 HVN 检测
- **WHEN** 多个 bar 的 POC 聚集在同一价格区域（距离 < tick_size × 某系数）
- **THEN** 输出 `RenderPrimitive::HVN { price_range: (lo, hi), total_volume }`，宽区域高亮，不是单行

---

### Requirement: Cumulative Delta Indicator (CVD)

系统 MUST 提供 CumulativeDelta 指标，显示每个 bar 的 delta 和累计 CVD 曲线，可靠段和不可靠段有视觉区分。

#### Scenario: CVD calculation
- **GIVEN** Bar[1] delta=+100，Bar[2] delta=-50，Bar[3] delta=+200，MIN_DIRECTIONAL_RUN=2
- **WHEN** CumulativeDeltaIndicator 计算
- **THEN** Bar[1]: delta=+100, cumulative=+100, reliable=false（无连续前置）；Bar[2]: delta=-50, cumulative=+50, reliable=false；Bar[3]: delta=+200, cumulative=+250, reliable=true（与 Bar[2] 连续非零≥2）

#### Scenario: CVD reliable vs unreliable rendering
- **GIVEN** reliable bar 的 CVD 曲线段和 unreliable 段
- **WHEN** render CVD
- **THEN** reliable 段用实线显示；unreliable 段用虚线或半透明显示，hover tooltip 显示"requires 2+ consecutive bars"

#### Scenario: CVD line tooltip
- **WHEN** 用户 hover CVD 曲线某点
- **THEN** tooltip 显示 "CVD: {累计值}\nDelta: {当期值}"

---

### Requirement: Tick-based Aggregation

系统 MUST 支持按固定 tick 数量（不是时间）聚合 K 线，tick 数量可配置（10/20/50/100/200/500/1000/2000/5000/10000）。

#### Scenario: TickAggr aggregation
- **GIVEN** TickAggr 配置 interval=100 ticks，tick_size=0.01
- **WHEN** 第 100 个 tick 到达
- **THEN** 创建一个新的 TickAccumulation bucket，开始累积下一个 bar

#### Scenario: Tick bar full load resets viewport
- **GIVEN** FootprintPanel 当前显示 tick bar index=50，viewport.offset=10，crosshair 可见
- **WHEN** set_snapshot 被调用（symbol 或 timeframe 改变）
- **THEN** viewport.offset=0，crosshair.clear()

---

### Requirement: DOM Chase Tracker

系统 MUST 在 DOM/Ladder 面板中实现追逐检测（Chase Tracker），检测价格是连续向一个方向移动还是停滞/反转。

#### Scenario: Chase state — chasing
- **GIVEN** DOM best_bid 从 100.00 连续上涨到 100.03（4 个连续 update，direction=Up）
- **WHEN** ChaseTracker.segment() 被调用
- **THEN** 返回 Some((start=100.00, end=100.03, alpha))，alpha = 1 - 1/(1+4)

#### Scenario: Chase state — fading
- **GIVEN** best_bid 从 100.00 涨到 100.03（chasing），然后保持 100.03 不动（5 个 unchanged update）
- **WHEN** ChaseTracker.segment() 被调用
- **THEN** alpha 衰减：base = 1 - 1/(1+4) = 0.8；fade_alpha = 0.8 / (1 + 5) = 0.133；返回 Some((start=100.00, end=100.03, 0.133))

#### Scenario: Chase state — idle
- **GIVEN** best_bid 在 100.00 保持不动超过 max_interval
- **WHEN** ChaseTracker.update(current_best=None) 或超时
- **THEN** state = Idle，segment() = None

---

### Requirement: Synthetic Footprint — 高斯体积分布

系统 MUST 支持从 OHLCV kline 数据合成 Footprint（无真实 aggTrade 流时使用），使用高斯分布将成交量分配到各价格级别。

#### Scenario: Synthetic footprint from OHLCV
- **GIVEN** kline: low=100.00, high=100.50, open=100.20, close=100.35, volume=1000, tick_size=0.10
- **WHEN** `_buildSyntheticFootprint` 被调用
- **THEN** 生成 6 个 price level: [100.00, 100.10, 100.20, 100.30, 100.40, 100.50]
- **AND** buy_ratio = (100.35 - 100.00) / (100.50 - 100.00) = 0.7
- **AND** 每个 level 的 vol = volume × weight / 6（高斯权重在中间最高）

#### Scenario: Synthetic footprint Gaussian distribution
- **GIVEN** kline mid = (open+close)/2 = 100.275，range = 0.50
- **WHEN** level at price = mid（中间价格）
- **THEN** dist = 0, weight = exp(0) = 1.0（最高权重）
- **WHEN** level at price = mid ± range/2（两端价格）
- **THEN** dist = 0.5, weight = exp(-0.5²×4) = exp(-1) ≈ 0.368（两端衰减）

---

### Requirement: Custom Indicator API（AlphaTrend 示例）

系统 MUST 支持 TapeDelta 风格的 `compute` + `render` 自定义指标插件接口，并在 `katana-render` 中提供 AlphaTrend 指标作为参考实现。

#### Scenario: AlphaTrend trailing stop — uptrend ratchet
- **GIVEN** ATR[2] = 50, params.coef = 1.0, prev trend[2] = 100.00
- **WHEN** Bar[3] bullish（close >= open），upT = low - coef × ATR = 100.20 - 50 = 100.20
- **THEN** trend[3] = max(100.20, 100.00) = 100.20（只收紧不放松）

#### Scenario: AlphaTrend trailing stop — downtrend ratchet
- **GIVEN** ATR[5] = 60, params.coef = 1.0, prev trend[5] = 100.80
- **WHEN** Bar[6] bearish（close < open），downT = high + coef × ATR = 100.90 + 60 = 100.150
- **THEN** trend[6] = min(100.150, 100.80) = 100.80（只收紧不放松）

#### Scenario: AlphaTrend BUY signal detection
- **GIVEN** trend[9] = 100.20, trend[7] = 100.00, trend[8] = 100.10, trend[6] = 100.15
- **WHEN** trend[9] > trend[7] AND trend[8] <= trend[6]（crossover above）
- **THEN** 触发 BUY 信号（markerUp at bar 9）

#### Scenario: AlphaTrend SELL signal detection
- **GIVEN** trend[9] = 99.80, trend[7] = 100.00, trend[8] = 99.90, trend[6] = 99.70
- **WHEN** trend[9] < trend[7] AND trend[8] >= trend[6]（crossover below）
- **THEN** 触发 SELL 信号（markerDown at bar 9）

#### Scenario: Custom indicator compute + render lifecycle
- **GIVEN** chart setKlines 后数据发生变化
- **WHEN** compute(ohlcv, params) 被调用
- **THEN** 结果被缓存，直到下一次数据或参数变化才重新计算
- **AND** render(draw, computed, ohlcv) 每帧调用，使用缓存的 computed 结果

---

### Requirement: Orderbook Heatmap（price×time 矩阵）

系统 MUST 支持将 L2 orderbook 快照聚合为 price×time 热图矩阵，在图表背景层渲染。

#### Scenario: Heatmap matrix layout
- **GIVEN** ROWS=200, COLS=500, matrix[row*COLS+col] = depth at price
- **WHEN** `setHeatmap(matrix, ROWS, COLS, xStart, xStep, yStart, yStep)` 被调用
- **THEN** y轴 = price levels（yStart + row × yStep），x轴 = time buckets（xStart + col × xStep）

#### Scenario: Heatmap streaming update
- **GIVEN** 当前 heatmap 有 500 列，最新 column timestamp = T
- **WHEN** 新 depth snapshot 到达，timestamp 属于同一 bucket（T / xStep 相同）
- **THEN** `updateLastHeatmapColumn(values, yStart, yStep)` 就地更新
- **WHEN** 新 snapshot 属于新 bucket（T' / xStep 不同）
- **THEN** `appendHeatmapColumn(values, colTimestamp, yStart, yStep)` 添加新列

---

## Data Structures

### ClusterKind
```rust
pub enum ClusterKind {
    BidAsk,        // 左右双边独立（现状）
    VolumeProfile, // 只显示总量
    DeltaProfile,  // 只显示 delta
    Table,         // 混合表格
}
```

### NPoc
```rust
pub enum NPoc {
    None,
    Naked,           // 后续 bar 未覆盖 POC 价格
    Filled { at: u64 }, // 被后续 bar 覆盖
}
```

### FootprintSummary
```rust
pub struct FootprintSummary {
    pub buy: f64,
    pub sell: f64,
    pub total: f64,
    pub delta: f64,
    pub delta_pct: f64,
}
```

### ClusterScaling
```rust
pub enum ClusterScaling {
    VisibleRange,
    Datapoint,
    Hybrid { weight: f32 },
}
```

### SignalKind (新增)
```rust
pub enum SignalKind {
    Absorption,
    ImbalanceStack,
    DeltaDivergence,
    Exhaustion,
    UnfinishedAuction,
    HVN,
}
```

### ChaseProgress (新增)
```rust
pub enum ChaseProgress {
    Idle,
    Chasing { direction: Direction, start: f64, end: f64, consecutive: u32 },
    Fading { direction: Direction, start: f64, end: f64, start_consecutive: u32, fade_steps: u32 },
}
```

---

## Interface Additions

### katana-render RenderPrimitive 扩展
```rust
pub enum RenderPrimitive {
    // ... existing variants ...

    /// Footprint cell in VolumeProfile or DeltaProfile mode
    ClusterCell { ... },

    /// Naked POC highlighted row
    NakedPocRow { x, y, width, height, price, color },

    /// TapeDelta signal marker
    SignalMarker { x, y, kind: SignalKind, side: TradeSide, intensity: f32 },

    /// High Volume Node region (multi-bar POC cluster)
    HVNRegion { x, y, width, height, price_lo, price_hi, total_volume },
}
```

### katana-render RenderConfig 扩展
```rust
pub struct RenderConfig {
    // ... existing fields ...

    pub cluster_kind: ClusterKind,
    pub cluster_scaling: ClusterScaling,
    pub show_naked_poc: bool,
    pub signals_enabled: EnumSet<SignalKind>,
    pub signal_thresholds: SignalThresholds,
}
```

### katana-data 新增数据转换
```rust
impl FootprintSummary {
    pub fn from_trades(footprint: &KlineTrades) -> Option<Self>;
    pub fn new(buy: f64, sell: f64) -> Self;
}
```

### katana-render 新增自定义指标接口
```rust
/// 自定义指标注册参数（对应 TapeDelta bridge.addIndicator）
pub struct CustomIndicatorParams {
    pub name: String,
    pub params: HashMap<String, f64>,
    // compute_fn, render_fn — 在 katana-render 内部实现，不暴露到公共 API
}

/// AlphaTrend 指标配置
pub struct AlphaTrendConfig {
    pub period: u32,      // default 14
    pub coef: f64,       // default 1.0
    pub up_color: String,
    pub down_color: String,
    pub line_width: f32,
    pub show_signals: bool,
}

/// HeatmapMatrix — Orderbook 热图数据结构
pub struct HeatmapMatrix {
    pub data: Vec<f64>,        // row-major: data[row * cols + col]
    pub rows: usize,           // price levels
    pub cols: usize,           // time columns
    pub x_start: f64,          // first column timestamp (Unix s)
    pub x_step: f64,           // seconds per column
    pub y_start: f64,          // lowest price level
    pub y_step: f64,           // price increment per row
}
```

---

## Verification

- `pnpm test` 通过所有现有测试
- FootprintPanel 的 `render_frame` 在 ClusterKind::BidAsk 模式下输出与 Phase 1 前相同 primitive 数量（向后兼容）
- FootprintPanel 的 `render_frame` 在 ClusterKind::VolumeProfile 模式下，每个 cell 只有 ClusterCell 变体（不含 FootprintCell）
- Naked POC 判断：给定 3 个 bar 的序列，POC 状态与 Flowsurface 算法输出逐位一致
- ABS/IMB/EXH/DIV/UA/HVN 信号在 fixture 数据下输出对应 RenderPrimitive
- CVD 指标在已知 fixture 下输出累计值与手工计算一致
- ChaseTracker 在已知 best_bid 序列下输出 segment 与手工计算一致
- `cargo build -p katana-render -p katana-data` 无编译错误
