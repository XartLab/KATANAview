# RENDERING-SPEC — 渲染效果规范

## 1. 渲染模式

| 渲染层 | 技术 |
|--------|------|
| 主渲染管线 | GPUI 2D Canvas |
| 热图背景 | GPU 加速纹理贴图（待确认 GPUI 支持） |
| Footprint Cells | Instanced rendering（每个 cell 一个 instance） |
| CVD / Delta 曲线 | Path rendering（贝塞尔或折线）|
| 信号标记 | Sprite 或 Path（三角/箭头）|

---

## 2. 颜色系统

### 2.1 基础色板

```rust
// 交易方向色
BUY_COLOR  = "#26a69a"   // 绿色（多头主导）
SELL_COLOR = "#ef5350"   // 红色（空头主导）
NEUTRAL    = "#666666"   // 中性灰

// 信号色
ABS_COLOR  = "#ef5350"   // 吸收（红）
IMB_BUY    = "#26a69a"   // 失衡买（绿）
IMB_SELL   = "#ef5350"   // 失衡卖（红）
DIV_BEAR   = "#f44336"   // 看跌背离（深红）
DIV_BULL   = "#4caf50"   // 看涨背离（深绿）
EXH_COLOR  = "#2196f3"   // 衰竭（蓝）
UA_COLOR   = "#ffc107"   // 未完成拍卖（黄）
HVN_COLOR  = "#7c4dff"   // 高成交量节点（紫）

// 面板色
PANEL_BG    = "#121212"   // 子面板背景
CHART_BG    = "#0d0d0d"   // 主图背景
ZERO_LINE   = "#444444"   // 零线
GRID_LINE   = "#2a2a2a"   // 网格线
LABEL_TEXT  = "#aaaaaa"   // 标签文字
```

### 2.2 Alpha 映射

| 用途 | alpha 范围 |
|------|------------|
| Cell 背景（低量）| 0.1 – 0.3 |
| Cell 背景（高量）| 0.6 – 0.9 |
| Naked POC 背景 | 0.5 |
| HVN 区域 | 0.3 |
| CVD unreliable 段 | 0.4 |
| Signal Marker | 0.7 – 1.0 |

---

## 3. 字体规范

| 用途 | 字体 | 大小 | 字重 |
|------|------|------|------|
| Footprint Cell 数值 | JetBrains Mono | 9px | 400 |
| POC 标签 | JetBrains Mono | 10px | 700 |
| 子面板标签 | System UI | 10px | 500 |
| Tooltip 正文 | System UI | 11px | 400 |
| Tooltip 标题 | System UI | 12px | 600 |
| CVD / Delta 值 | JetBrains Mono | 10px | 400 |
| 信号面板文字 | System UI | 11px | 400 |
| 右轴标签 | JetBrains Mono | 9px | 400 |

---

## 4. Footprint Cell 渲染规范

### 4.1 BidAsk 模式

```
┌──────────────────────────────┐
│  45.2      │      42.1      │  ← bid | ask
│  绿色文字  │      红色文字  │
└──────────────────────────────┘
Cell 宽: 60px（可配置）
Cell 高: tick_size × price_to_pixel
```

### 4.2 VolumeProfile 模式

```
┌─────────────────────────────────────┐
│  ████████████████████░░░░░░░░░░░░  │  ← 线段宽度 = volume
└─────────────────────────────────────┘
最大宽度 = 80px，最小 = 4px
```

### 4.3 DeltaProfile 模式

```
┌─────────────────────────────────────┐
│     ←─────── 0 ───────→            │
│  +250  ←───────│───────→  -100    │
└─────────────────────────────────────┘
零线居中，正负向延伸
```

### 4.4 Table 模式

```
┌──────────────────────────────┐
│ 45.2  │ 42.1 │ 87.3 │ +3.0  │  ← bid | ask | total | delta
└──────────────────────────────┘
四列等宽，字体 9px
```

---

## 5. Sub-pane 布局规范

```
┌─────────────────────────────────────┐
│           主图（K线 + Footprint）     │  flex: 1
├─────────────────────────────────────┤
│  Delta Histogram          [120px]   │  可拖动调整
├─────────────────────────────────────┤
│  CVD Indicator            [150px]   │  可拖动调整
├─────────────────────────────────────┤
│  Volume Pane             [80px]     │  可拖动调整
└─────────────────────────────────────┘
```

- 子面板间分隔线：4px 可拖动手柄
- 拖动时显示高度预览
- 双击分隔线重置为默认高度

---

## 6. 热图渲染规范

### 6.1 GPU 加速

- 热图数据存储为 `Float32Array` 纹理
- 每帧更新最后一列（texture subimage upload）
- 使用 `gl.LINEAR` 插值避免色块

### 6.2 性能目标

| 配置 | 目标 |
|------|------|
| 200×500 cell | 60fps |
| 200×1000 cell | 60fps |
| 200×2000 cell（滚动预取）| 30fps minimum |

---

## 7. 动画与过渡

| 动画 | 时长 | 缓动 |
|------|------|------|
| Cluster mode 切换 | 150ms | ease-out |
| Naked POC 高亮出现 | 200ms | ease-in |
| ChaseTracker Fading alpha | 连续衰减 | linear |
| Signal marker 出现 | 100ms | ease-out |
| 子面板展开/折叠 | 250ms | ease-in-out |
| Crosshair 跳转 | 即时 | — |

---

## 8. 性能约束

| 场景 | 约束 |
|------|------|
| Footprint 可视 bar 数 | 500 max |
| 热图最大 cell 数 | 250,000 / frame |
| 每帧 draw call 上限 | 1000（用 instancing 减少）|
| Delta Histogram 柱体数 | = 可视 bar 数 |
| CVD 点数 | = 可视 bar 数 |
