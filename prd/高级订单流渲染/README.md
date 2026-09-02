# PRD — KATANAview 高级订单流渲染

> 竞品基准：ATAS Platform Professional
> 参考：TigerBot Pro、Botcamp

---

## 目录

```
prd/
├── README.md                          # 本文件
├── SUMMARY.md                         # 一页摘要
├── USER-STORIES.md                    # 用户故事（9 个场景）
├── COMPARISON/
│   └── atas-features.md               # ATAS 功能逐条对照表
├── FEATURE-SPECS/
│   ├── footprint-panel.md             # Footprint 面板（含 4 种 Cluster 模式）
│   ├── delta-histogram.md             # Delta 直方图子面板
│   ├── cvd-indicator.md               # CVD 指标
│   ├── signal-markers.md              # 6 种 TapeDelta 信号标记
│   ├── orderbook-heatmap.md           # 订单簿热图
│   └── sub-pane-sync.md              # 多面板同步机制
└── RENDERING-SPEC.md                 # 渲染效果规范（颜色/字体/布局/性能）
```

---

## 快速索引

### P0 功能（没有就别卖）

| 功能 | Feature Spec | OpenSpec Tasks |
|------|-------------|----------------|
| 4 种 Cluster 模式 | footprint-panel.md | T1 |
| Delta Histogram 子面板 | delta-histogram.md | — |
| Naked POC | footprint-panel.md | T2 |
| Cluster Scaling | footprint-panel.md | T3 |
| 多面板同步 | sub-pane-sync.md | — |

### P1 功能（ATAS 差异化核心）

| 功能 | Feature Spec | OpenSpec Tasks |
|------|-------------|----------------|
| CVD 指标 | cvd-indicator.md | T6 |
| 6 种 TapeDelta 信号 | signal-markers.md | T5 |
| Orderbook Heatmap | orderbook-heatmap.md | T11 |
| DOM ChaseTracker | dom-chasetracker.md | T8 |

### P2 功能（体验加分）

| 功能 | Feature Spec | OpenSpec Tasks |
|------|-------------|----------------|
| Large Trades 气泡 | — | — |
| Synthetic Footprint | — | — |
| 自定义指标 API | — | T10 |

### P2 功能（体验加分）

| 功能 | Feature Spec | OpenSpec Tasks |
|------|-------------|----------------|
| Large Trades 气泡 | — | — |
| Synthetic Footprint | — | — |
| 自定义指标 API | — | T10 |

---

## 交付前提

1. **数据管道必须先行**：Binance `aggTrade` WebSocket + `depth snapshot` 接入 `katana-data`
2. **渲染管线确认**：热图 GPU 加速路径需在 Phase 1 启动前确认 GPUI 支持情况
3. **OpenSpec SDD**：`../openspec/changes/orderflow-advanced-rendering/` 是技术设计和任务分解的源头

---

## 当前状态

| 文档 | 状态 |
|------|------|
| SUMMARY.md | ✅ 完成 |
| USER-STORIES.md | ✅ 完成（9 stories）|
| COMPARISON/atas-features.md | ✅ 完成 |
| FEATURE-SPECS/footprint-panel.md | ✅ 完成 |
| FEATURE-SPECS/delta-histogram.md | ✅ 完成 |
| FEATURE-SPECS/cvd-indicator.md | ✅ 完成 |
| FEATURE-SPECS/signal-markers.md | ✅ 完成 |
| FEATURE-SPECS/orderbook-heatmap.md | ✅ 完成 |
| FEATURE-SPECS/sub-pane-sync.md | ✅ 完成 |
| RENDERING-SPEC.md | ✅ 完成 |

**全部完成** — 所有 Feature Spec 均已写作。
