# RENDERING-SPEC — 渲染效果规范（v2 · 以 TapeDelta Chart Terminal 为基准）

> v2 依据：TapeDelta Chart Settings dialog（默认值表）、Charting Library → Theming & Colors、Footprint Settings、
> 官方截图。v1 的"子面板固定布局（Delta 120 / CVD 150 / Volume 80）"改为 TapeDelta 的"主图 + 可选薄面板/指标面板"。

## 1. 渲染层序（自下而上）

```
背景（纯色/渐变）→ 网格 → 订单簿热图（含格子标量）→ 影线 → footprint chip（Basic / Advanced）→ 蜡烛实体外框
→ 堆叠失衡 tint / 括号 / retest ray → POC marker（glow / ticks）→ 信号标签 → 大单气泡 → VRVP / Side profile
→ 指标线（VWAP / EMA…）→ 现价线 / Session levels → 绘图 → 十字光标 + tooltip → 轴
```

## 2. 主题默认（Chart Settings，Dark）

| Token | 值 | 用途 |
|-------|----|------|
| bg | `#111111`（Pure Dark；可选 Charcoal / Navy / Midnight / Slate 及 6 种渐变） | 画布 |
| grid | `#262635`（横竖线可分别开关） | 网格 |
| crosshair | `#9598A1`，dashed，1px，Magnet Off/Weak/Strong | 十字光标 |
| candleUp / candleDown | `#089981` / `#F23645`（Green/Red 预设；Binance 预设 `#0ECB81 / #F6465D`；16 套预设） | 蜡烛 body/wick/border 各自可调 |
| lastPriceLine | 开，1px，dash 4 / gap 4，颜色随涨跌 | 现价线 |
| font general / legend / axis | 11 / 11 / 10 px（Quick Size S 9 · M 11 · L 13 · XL 15） | 文字 |
| watermark | `SYMBOL · TF`，opacity 6%（2–30%），size 100%（50–200%） | 画布水印 |
| axis text | `#9598A1` | 轴刻度 |

Footprint 专属色板见 `footprint-panel.md` §5；信号色见 `signal-markers.md` §2；热图调色板见 `orderbook-heatmap.md` §1。

## 3. Footprint chip 几何

| 参数 | 值 |
|------|----|
| chipMaxWidth | 96px（Basic 等宽 chip 宽 = min(barW − gap, 96)） |
| chipMinWidth（Advanced） | 14px |
| bar 间距 gap | ≥ 25% barW，且 ≥ 6px |
| 行高 | tick 像素高；< 13px 降 LOD |
| chip 内边距 | 3px 横 / 1px 纵 |
| 文字 | 等宽，`#F2F2F2`，默认 11px；Font Size XS 9 / S 10 / L 12.5 / XL 14 |
| 底色 alpha | Basic：0.18 + 0.72 × 量归一 × Intensity；Advanced：base 0.55 / hi 0.8 / POC 0.55 + 金色描边 |
| 影线 | 1px，蜡烛方向色，alpha 0.9 |
| 实体外框（Advanced） | 1px，蜡烛方向色，包住 open..close 范围内的 chip 列 |
| footer | 10px 等宽，两行，bar 最低 chip 下 6px |

## 4. LOD

| barW | 内容 |
|------|------|
| ≥ 64px | chip + 数字 + footer + 信号文字 + 括号 |
| 24–64px | chip 无数字；信号只画符号 |
| < 24px | 仅蜡烛 |

行高 < 13px 时强制降到"chip 无数字"。

## 5. 面板布局

```
┌──────────────────────────────────────────┐
│ 指标面板（已启用指标一行摘要 + focus + 齿轮） │
├──────────────────────────────────────────┤
│ 主图：热图 + 蜡烛/footprint + 叠加层        │  flex: 1
│   右缘：VRVP / Depth profile / Side profile（叠加，不缩绘图区，宽 ≤ 18%） │
├──────────────────────────────────────────┤
│ Delta strip（可选，默认关，72px，可拖）      │
├──────────────────────────────────────────┤
│ 指标子面板（CVD / RSI / OI…，各自可拖）      │
├──────────────────────────────────────────┤
│ Volume（可选，主图底部 20% 叠加，非独立面板） │
└──────────────────────────────────────────┘
```

- 分隔手柄 4px；拖动即时生效；双击复位。
- 子面板合计 ≤ 45% 画布高。

## 6. 热图渲染

- GPU 纹理 / 实例渲染优先，Canvas2D 离屏光栅回退（现有 `renderHeatLayer`）。
- 每帧只更新最后一列；列右对齐；线性插值避免色块。
- 性能目标：200×500 60fps（GPU）；200×2000 30fps。

## 7. 动画

| 动画 | 时长 | 缓动 |
|------|------|------|
| chart type 切换 | 即时（保留 viewport） | — |
| 分隔手柄拖动 | 即时 | — |
| 大单气泡 3D 高光 | 静态 | — |
| 十字光标 | 即时 | — |

不做淡入淡出：TapeDelta 文档没有任何过渡动画描述，v1 §7 的 150/200ms 动画删除。

## 8. 性能约束

| 场景 | 约束 |
|------|------|
| Footprint 可视 bar 数 | 500 max（超出自动降 LOD） |
| 热图最大 cell 数 | 250,000 / frame |
| 每帧 draw call | 1000（instancing） |
| 帧预算 | 16.7ms；Canvas2D 回退 33ms |
