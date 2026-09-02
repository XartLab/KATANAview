## Design

### Interface Changes

#### katana-render RenderConfig (extended)

**文件**：`crates/katana-render/src/lib.rs`

新增字段（向后兼容，所有新字段有默认值）：

```rust
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RenderConfig {
    // ... existing fields (保持不变) ...

    // === Phase 1 新增字段， defaults via Default ===
    pub cluster_kind: ClusterKind,
    pub cluster_scaling: ClusterScaling,
    pub show_naked_poc: bool,
    pub signals_enabled: EnumSet<SignalKind>, // EnumSet 需要添加依赖或用 Vec<SignalKind>
    pub signal_thresholds: SignalThresholds,
}
```

默认值（向后兼容的核心保障）：
```rust
impl Default for RenderConfig {
    fn default() -> Self {
        Self {
            // ... existing defaults ...
            cluster_kind: ClusterKind::BidAsk,       // 与现状一致
            cluster_scaling: ClusterScaling::VisibleRange,
            show_naked_poc: false,                  // 默认关闭
            signals_enabled: EnumSet::new(),         // 默认全部关闭
            signal_thresholds: SignalThresholds::default(),
        }
    }
}
```

#### katana-render RenderPrimitive (extended)

**文件**：`crates/katana-render/src/lib.rs`

```rust
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum RenderPrimitive {
    // ... existing variants (保持不变) ...

    // === Phase 1 新增变体 ===

    /// Footprint cell in non-BidAsk cluster mode.
    /// 当 cluster_kind != BidAsk 时使用此变体替代 FootprintCell。
    ClusterCell {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        price: f64,
        bid_volume: f64,   // VolumeProfile 时使用
        ask_volume: f64,
        delta: f64,        // DeltaProfile 时使用
        total_volume: f64, // VolumeProfile 时使用
        alpha: f32,
        color: String,
        poc: bool,
    },

    /// Naked POC highlighted row — extra visual marker.
    NakedPocRow {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        price: f64,
        color: String,
    },

    /// TapeDelta signal marker overlay.
    SignalMarker {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        kind: SignalKind,
        side: TradeSide,
        intensity: f32,   // 0..1，用于颜色深度
    },

    /// High Volume Node — multi-bar POC cluster region.
    HVNRegion {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        price_lo: f64,
        price_hi: f64,
        total_volume: f64,
        color: String,
    },

    /// Cumulative Delta line point.
    CVDot {
        x: f32,
        y: f32,
        delta: f64,
        cumulative: f64,
        reliable: bool,
    },
}
```

#### katana-data 新增数据结构

**文件**：`crates/katana-data/src/`（新增文件或扩展 records.rs）

```rust
/// ClusterKind — 聚类模式
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub enum ClusterKind {
    #[default]
    BidAsk,
    VolumeProfile,
    DeltaProfile,
    Table,
}

/// ClusterScaling — 强度缩放策略
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub enum ClusterScaling {
    #[default]
    VisibleRange,
    Datapoint,
    Hybrid { weight: f32 },
}

/// NPoc — POC 覆盖状态（用于 Naked POC 判断）
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub enum NPoc {
    #[default]
    None,
    Naked,
    Filled { at: i64 }, // 填充发生的 bar 时间戳
}

/// TapeDelta 信号类型
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum SignalKind {
    Absorption,
    ImbalanceStack,
    DeltaDivergence,
    Exhaustion,
    UnfinishedAuction,
    HVN,
}

/// 信号检测阈值配置
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SignalThresholds {
    pub abs_volume_ratio: f64,      // default 2.0
    pub abs_body_ratio: f64,        // default 0.3
    pub imb_threshold: f64,         // default 3.0 (bid/ask ratio)
    pub imb_stacked_min: usize,     // default 3
    pub exh_wick_body_ratio: f64,  // default 2.0
    pub ua_min_vol: f64,           // default 0
    pub hvn_proximity_ticks: f64,  // default 5.0 (tick_size multiples)
}

impl Default for SignalThresholds {
    fn default() -> Self {
        Self {
            abs_volume_ratio: 2.0,
            abs_body_ratio: 0.3,
            imb_threshold: 3.0,
            imb_stacked_min: 3,
            exh_wick_body_ratio: 2.0,
            ua_min_vol: 0.0,
            hvn_proximity_ticks: 5.0,
        }
    }
}

/// FootprintSummary — Bar 级统计（扩展）
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct FootprintSummary {
    pub buy: f64,
    pub sell: f64,
    pub total: f64,
    pub delta: f64,
    pub delta_pct: f64,
}

impl FootprintSummary {
    pub fn new(buy: f64, sell: f64) -> Self {
        let total = buy + sell;
        let delta = buy - sell;
        let delta_pct = if total > 0.0 { (delta / total) * 100.0 } else { 0.0 };
        Self { buy, sell, total, delta, delta_pct }
    }
}

/// ChaseTracker — DOM 追逐状态
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ChaseState {
    pub direction: Option<TradeSide>,
    pub start_price: f64,
    pub end_price: f64,
    pub consecutive: u32,
    pub fade_steps: u32,
}

impl ChaseState {
    /// 从 consecutive 和 fade_steps 计算 alpha
    pub fn alpha(&self) -> f32 {
        let base = 1.0 - 1.0 / (1.0 + self.consecutive as f32);
        if self.fade_steps > 0 {
            base / (1.0 + self.fade_steps as f32)
        } else {
            base
        }
    }
}
```

---

### State Model

```
katana-data: katana-domain  ←  ←  ←  ←  ←  ←  ←  ←
                                              ↑
                                    OrderflowDelta
                                    (bars, prints, liquidity,
                                     order_book, status)
                                              |
katana-render: render_orderflow() → RenderFrame
                                    (primitives: Vec<RenderPrimitive>)
                                              |
katana-panels: GpuiPanel::view()    (GPUI adapter, 调用 katana-render)
```

**数据流**：
1. `katana-data` 下发 `OrderflowDelta` 携带 `FootprintBar` 序列
2. `katana-render` 的 `render_orderflow()` 按 `RenderConfig.cluster_kind` 选择渲染分支
3. Naked POC 的 `NPoc` 状态通过 `FootprintBar` 下发（计算在 `katana-data`，不在渲染层）
4. TapeDelta 信号在 `render_orderflow()` 内检测（纯渲染计算，不改数据模型）
5. CVD 曲线通过独立的 `RenderPrimitive::CVDot` 序列下发

---

### Key Algorithms (复刻要点)

#### 1. update_poc_status（来源：`/tmp/flowsurface/data/src/aggr/time.rs`）

```rust
pub fn update_poc_status(bars: &mut [FootprintBar], tick_size: f64) {
    for (i, bar) in bars.iter().enumerate() {
        let Some(poc_price) = bar.poc_price else { continue };
        let mut npoc = NPoc::default();

        // 检查后续 bar 是否覆盖 POC
        for next_bar in bars.iter().skip(i + 1) {
            let next_low = (next_bar.low / tick_size).floor() * tick_size;
            let next_high = (next_bar.high / tick_size).ceil() * tick_size;
            if next_low <= poc_price && poc_price <= next_high {
                npoc = NPoc::Filled { at: next_bar.time };
                break;
            } else {
                npoc = NPoc::Naked;
            }
        }
        bar.npoc_status = npoc;
    }
}
```

#### 2. ClusterCell alpha 计算（来源：`/tmp/flowsurface/data/src/chart/kline.rs` + `ClusterScaling`）

```rust
fn effective_alpha(
    cluster_scaling: ClusterScaling,
    level_qty: f64,
    visible_max: f64,
    datapoint_max: f64,
    config: &HeatmapConfig,
) -> f32 {
    let effective = match cluster_scaling {
        ClusterScaling::VisibleRange => visible_max.max(1.0),
        ClusterScaling::Datapoint => datapoint_max.max(1.0),
        ClusterScaling::Hybrid { weight } => {
            visible_max * weight as f64 + datapoint_max * (1.0 - weight as f64)
        }
    };
    let ratio = (level_qty / effective).sqrt().min(1.0) as f32;
    config.alpha_min + ratio * (config.alpha_max - config.alpha_min)
}
```

#### 3. `_buildSyntheticFootprint` — 高斯体积分布（来源：`/tmp/tapedelta-kline/demo/src/composables/useChart.js`）

```rust
/// 从 OHLCV kline 构建合成 Footprint（无真实成交数据时使用）
/// 高斯分布：中心（open+close)/2 权重最高，向两端衰减
fn build_synthetic_footprint(
    kline: &Kline,
    tick_size: f64,
) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    // prices, bids, asks
    let range = kline.high - kline.low;
    let steps = ((range / tick_size).round() as usize).max(1);
    let mid = (kline.open + kline.close) / 2.0;
    let buy_ratio = (kline.close - kline.low) / range.max(1.0);

    let mut prices = Vec::with_capacity(steps + 1);
    let mut bids = Vec::with_capacity(steps + 1);
    let mut asks = Vec::with_capacity(steps + 1);

    for s in 0..=steps {
        let price = kline.low + (s as f64) * tick_size;
        let dist = (price - mid).abs() / range.max(1.0);
        let weight = (-dist * dist * 4.0).exp(); // Gaussian, σ=0.5
        let vol = kline.volume * weight / ((steps + 1) as f64);
        prices.push(price);
        bids.push(vol * (1.0 - buy_ratio));  // 买方Maker量 = 卖方主动性
        asks.push(vol * buy_ratio);            // 卖方Maker量 = 买方主动性
    }
    (prices, bids, asks)
}
```

> 注意：此算法用于无真实 aggTrade 流时合成 Footprint 数据。KATANAview 在有真实成交数据时应使用 Flowsurface 的 TickAggr 聚合路径。

#### 4. TapeDelta 信号检测伪代码

```rust
// ABS — Absorption
fn detect_abs(bar: &FootprintBar, avg_vol: f64, atr: f64, thresholds: &SignalThresholds) -> bool {
    bar.total_volume > avg_vol * thresholds.abs_volume_ratio
    && bar.body_size() < atr * thresholds.abs_body_ratio
}

// IMB — Imbalance Stack
fn detect_imb(bar: &FootprintBar, thresholds: &SignalThresholds) -> Vec<usize> {
    bar.levels
        .iter()
        .enumerate()
        .filter(|(_, l)| {
            let ratio = l.bid_volume / l.ask_volume.max(1.0);
            ratio > thresholds.imb_threshold
        })
        .collect::<Vec<_>>()
}
// 连续3+个这样的 level 即为 stacked

// EXH — Exhaustion
fn detect_exh(bar: &FootprintBar, thresholds: &SignalThresholds) -> bool {
    let wick = bar.high - bar.low - bar.body_size();
    wick / bar.body_size().max(0.001) > thresholds.exh_wick_body_ratio
    && bar.close_opposite_wick()
}
```

---

### Migration / Rollback

- 所有新字段有默认值，向后兼容：现有面板加载旧配置时使用默认值
- `RenderPrimitive` 新增变体，GPUI adapter 层需要对未知变体做 `unreachable!()` 或 log+skip，防止旧 adapter 遇到新变体 panic
- `ClusterKind::BidAsk` 默认值保证 Phase 1 交付后，现有面板无需配置变更即可运行
- Rollback：删除新增的 RenderPrimitive 分支，回退 RenderConfig 默认值，GPUI adapter 无需改

---

### Crate Boundaries

```
crates/katana-data/      新增 SignalThresholds, NPoc, FootprintSummary, ChaseState
                           修改 OrderflowDelta 携带 NPoc
crates/katana-render/    新增 ClusterKind, ClusterScaling, SignalKind, RenderPrimitive 变体
                           修改 RenderConfig, render_orderflow(), render_liquidity_heatmap()
crates/katana-panels/    适配新 RenderPrimitive 变体的 GPUI 投影（GpuiPanel::view）
                           配置面板透传到 RenderConfig
```

**不涉及**：`katana-domain`（无改动）、`katana-app`（无改动）、`katana-theme`（无改动）
