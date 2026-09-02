# PRD — KATANAview 高级订单流渲染

> 竞品基准：ATAS Platform Professional
> 状态：Phase 1 开发中
> 最后更新：2026-09-02

---

## 一句话目标

在 KATANAview 实现与 ATAS Professional 对等的 Footprint 面板、Delta/CVD 指标、订单簿热图和 TapeDelta 信号检测，用 Flowsurface（GPL-3.0）和 TapeDelta 的算法作为参考蓝本。

---

## 文档索引

```
PRD-高级订单流渲染.md          ← 本文件（总入口）
prd/高级订单流渲染/
├── SUMMARY.md                 ← 一页摘要（问题/目标/成功指标）
├── USER-STORIES.md            ← 9个用户场景
├── COMPARISON/atas-features.md ← ATAS 功能逐项对照表
├── FEATURE-SPECS/
│   ├── footprint-panel.md      ← Footprint 面板（含4种Cluster模式+Naked POC）
│   ├── delta-histogram.md      ← Delta Histogram 子面板
│   ├── cvd-indicator.md       ← CumulativeDelta 指标
│   ├── signal-markers.md       ← TapeDelta 6种信号标记
│   ├── orderbook-heatmap.md    ← 订单簿热图
│   ├── sub-pane-sync.md        ← 多面板同步机制
│   └── dom-chasetracker.md     ← DOM ChaseTracker
└── RENDERING-SPEC.md          ← 渲染效果规范（颜色/字体/布局/性能）
    （以上为用户视角 PRD）

openspec/changes/orderflow-advanced-rendering/
├── proposal.md                ← 技术背景 + 不做什么声明
├── design.md                 ← Rust 侧接口设计（RenderConfig/RenderPrimitive 扩展）
├── tasks.md                  ← T1-T11 任务分解 + 依赖关系 + 验收门
└── specs/orderflow-algorithms/spec.md ← 算法规格（场景/数据机构/验证条件）
    （以上为 OpenSpec 技术设计）
```

---

## Phase 1 交付范围

### P0 — 没有就别卖

| 功能 | Feature Spec | OpenSpec | 状态 |
|------|-------------|----------|------|
| 4种 Cluster 模式 | footprint-panel.md | T1 | 🔄 进行中（@katana/ofc 已完成，Rust GPUI 路径待做） |
| Delta Histogram 子面板 | delta-histogram.md | — | 📋 待开发 |
| Naked POC | footprint-panel.md | T2 | 📋 待开发 |
| Cluster Scaling | footprint-panel.md | T3 | 📋 待开发 |

### P1 — ATAS 差异化核心

| 功能 | Feature Spec | OpenSpec | 状态 |
|------|-------------|----------|------|
| CVD 指标 | cvd-indicator.md | T6 | 📋 待开发 |
| TapeDelta 6种信号 | signal-markers.md | T5 | 📋 待开发 |
| Orderbook Heatmap | orderbook-heatmap.md | T11 | 📋 待开发 |
| DOM ChaseTracker | dom-chasetracker.md | T8 | 📋 待开发 |

### P2 — 体验加分

| 功能 | 备注 | OpenSpec | 状态 |
|------|------|----------|------|
| Large Trades 气泡 | — | — | 📋 待定 |
| Synthetic Footprint | 高斯合成 | — | 📋 待定 |
| 自定义指标 API | TapeDelta AlphaTrend 示例 | T10 | 📋 待定 |

### 非交付范围（Phase 2+）

VPIN/TPO/VRVP/SMC、Iceberg Detection、Multi-window、Sound Effects、多交易所数据接入。

---

## T1-T11 任务板

| 任务 | 内容 | 状态 | 备注 |
|------|------|------|------|
| **T1** | ClusterKind 4种聚类模式 | 🔄 @katana/ofc完成，Rust GPUI路径待做 | Web端已实现4模式；Rust侧需添加ClusterCell变体 |
| **T2** | NPoc 状态机 + Naked POC | 📋 待开发 | 算法逻辑参考 `/tmp/flowsurface/data/src/aggr/time.rs` |
| **T3** | ClusterScaling 3种强度缩放 | 📋 待开发 | visibleRange/datapoint/hybrid |
| **T4** | FootprintSummary 扩展 | 📋 待开发 | +delta_pct 字段 |
| **T5** | TapeDelta 6种信号检测 | 📋 待开发 | ABS/IMB/DIV/EXH/UA/HVN |
| **T6** | CumulativeDelta 指标 | 📋 待开发 | |
| **T7** | TickAggr tick数量聚合 | 📋 待开发 | |
| **T8** | DOM ChaseTracker | 📋 待开发 | |
| **T10** | Custom Indicator API | 📋 待开发 | TapeDelta alphaTrend.js 参考 |
| **T11** | Orderbook Heatmap | 📋 待开发 | |
| **T9** | 向后兼容验证 | 📋 待开发 | 依赖 T1-T8,T10,T11 |

---

## 当前实现状态（2026-09-02）

### @katana/ofc（Web端，TypeScript）

**已完成 ✅**

`packages/ofc/src/types.ts`：
- `ClusterKind = 'bidAsk' | 'volume' | 'delta' | 'table'`
- `ClusterScaling = 'visibleRange' | 'datapoint' | { hybrid: number }`
- `NPocStatus = 'none' | 'naked' | 'filled'`
- `ClusterCell` 类型（含 cellContent 四模式payload）

`packages/ofc/src/options.ts`：
- `OfcOptions` 新增 `clusterKind / clusterScaling / showNakedPoc` 字段
- `OFC_DEFAULT_OPTIONS` 默认值
- 修复 `ImbalanceMethod` 导入错误

`packages/ofc/src/engine.ts`：
- `setOptions()` 支持三种新选项
- `draw()` 完整重写，支持：
  - 4种 clusterKind 模式（bidAsk 双列/volume 单总量/delta 单差值/table 四列）
  - 3种 ClusterScaling 强度缩放（visibleRange 全局/datapoint 每bar/hybrid 混合）
  - Naked POC 状态机（逐bar扫描后续bars的[low,high]覆盖判断）
  - GPU 实例渲染路径（向后兼容 InstancedFootprintCell 8-float格式）
  - Canvas2D 回退（bidAsk/table 模式文本渲染，naked POC 高亮背景）

**待完成 🔄**
- GPUI 桌面端适配器（`crates/katana-render/src/lib.rs`）添加 `ClusterCell` / `NakedPocRow` / `SignalMarker` 变体
- `render_orderflow()` 按 `cluster_kind` 分支渲染

### 编译验证

```bash
cd packages/ofc && npx tsc --noEmit  # ✅ 零错误通过
```

---

## 算法参考来源

```
/tmp/flowsurface/（GPL-3.0，GitHub ~1.4K stars）
├── data/src/chart/kline.rs           ← ClusterKind/NPoc/FootprintSummary
├── data/src/aggr/time.rs             ← update_poc_status（Naked POC算法）
├── data/src/aggr/ticks.rs            ← TickAggr
├── data/src/panel/ladder.rs          ← ChaseTracker
└── src/chart/indicator/kline/cumulative_delta.rs ← CumulativeDelta

/tmp/tapedelta-kline/（商业库，已购）
├── demo/src/indicators/alphaTrend.js ← AlphaTrend trailing stop + ratchet
├── docs/guides/footprint-chart.md    ← 3种模式/信号/子面板
├── docs/guides/orderbook-heatmap.md  ← price×time矩阵/流式更新
└── docs/guides/custom-indicators.md  ← compute + render 插件接口
```

---

## 关键架构决策（OpenSpec design.md）

1. **GPU 可用时走 WebGPU 实例渲染**（`@katana/ofc` 的 `FootprintInstancedRenderer`，65,536 cells，8 floats/cell），Canvas2D 兜底
2. **Rust GPUI 路径**：`katana-render/src/lib.rs` 添加 `ClusterCell` + `NakedPocRow` + `SignalMarker` 变体；`render_orderflow()` 按 `cluster_kind` 分支
3. **不混用 GPUI 与 WebGL**：两条渲染管线各自独立
4. **GPUI 已知限制**（issue）：`GpuiPanel::view()` 的 `filter_map` 只处理 `FootprintCell`，`HeatCell` 完全丢弃；需单独修复

---

## 验收门

```bash
cargo build -p katana-render -p katana-data   # 必须通过
cargo test -p katana-render                   # 必须通过
cargo test -p katana-data                     # 必须通过
```

视觉审查（需要人工确认）：
- FootprintPanel 在 4 种 cluster mode 下渲染正确
- Naked POC 在后续 bar 未覆盖时高亮显示
- TapeDelta 6 种信号在 fixture 数据下触发
- AlphaTrend trailing line 在 up/down trend 时正确变色并 ratchet
- Orderbook Heatmap 在 price×time 矩阵下正确渲染热力图

---

## 如何继续（新 Session）

1. 读本文件（`PRD-高级订单流渲染.md`）建立上下文
2. 看 `openspec/changes/orderflow-advanced-rendering/tasks.md` 确认 T1-T11 任务状态
3. 看 `openspec/changes/orderflow-advanced-rendering/design.md` 了解 Rust 侧接口设计
4. T1 Web端已完成，从 Rust GPUI 路径继续：
   - `crates/katana-render/src/lib.rs` 添加 `ClusterCell` / `NakedPocRow` 变体
   - 或跳到 T2（T4/T3 可以并行）
