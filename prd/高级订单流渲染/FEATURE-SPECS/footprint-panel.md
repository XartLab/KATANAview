# FEATURE-SPEC：Footprint Panel

## 1. Feature Overview

| 项目 | 内容 |
|------|------|
| Feature | Footprint Panel — 订单流格子图 |
| User Story | Story 1, 2, 3, 4, 8 |
| Priority | P0 |
| Owner | lunnynight |

---

## 2. User Experience

### 2.1 四种 Cluster 模式

用户点击面板工具栏的 Cluster Mode 按钮，切换 4 种渲染模式：

| 模式 | 快捷键 | 视觉描述 |
|------|--------|----------|
| BidAsk（双边） | `1` | 左侧 bid 量，右侧 ask 量，双列显示 |
| VolumeProfile（总量） | `2` | 单一水平条，宽度 = total_volume，方向色 |
| DeltaProfile（净差） | `3` | 单一水平条，正负表示 delta 方向 |
| Table（混合表格）| `4` | 同格显示 buy / sell / total / delta 四列数字 |

**BidAsk 模式细节：**
- bid 数值左对齐，绿色系；ask 数值右对齐，红色系
- 每个 cell 宽度 = 固定 px（可配置，默认 60px）
- 每个 cell 高度 = tick_size × price_to_pixel（可配置）
- POC 行用不同背景色（浅黄/浅蓝）标记

**VolumeProfile 模式细节：**
- 每个 bar 的 cell 变成一条水平线段
- 线段宽度 = `(level_volume / bar_max_volume) × max_bar_width`
- 线段颜色：delta > 0 绿色，delta < 0 红色，delta = 0 灰色
- POC 位置用竖线标记

**DeltaProfile 模式细节：**
- 每个 cell 显示 delta 值（正数绿色，负数红色）
- 0 线居中，正负向两侧延伸
- 数值用文字显示

**Table 模式细节：**
- 四列同格：bid | ask | total | delta
- 字体 9px，等宽
- POC 行用粗体

### 2.2 Cluster Scaling（强度缩放）

三种策略，控制 cell 透明度：

| 策略 | 行为 | 使用场景 |
|------|------|----------|
| VisibleRange | 可见 bar 范围内 max_volume = 1.0 | 看全局相对强度 |
| Datapoint | 当前 bar 内 max_volume = 1.0 | 看单个 bar 内部结构 |
| Hybrid (weight) | visible × weight + datapoint × (1-weight) | 平衡两者 |

### 2.3 Naked POC

- **触发条件**：POC 价格未被后续任意 bar 的 [low, high] 区间覆盖
- **视觉**：POC 行使用不透明背景色（橙/黄）填充，并加粗边框
- **Hover**：显示 tooltip "POC: 67500 | Naked | Total: 2500"
- **Filled 状态**：显示 "Filled at: 12:35" 并降低背景不透明度

### 2.4 Tick Size

- 配置项：`footprint_tick_size`，默认 10（BTC 5min）
- 影响：决定每个 price level 的高度
- 建议：BTC 10-50，ETH 1-5，altcoins 0.001-0.01

---

## 3. Visual Design

### 3.1 颜色规范

| 用途 | 颜色 |
|------|------|
| Bid 文字 | `#26a69a`（绿色） |
| Ask 文字 | `#ef5350`（红色） |
| Bid cell 背景（低量）| `rgba(38, 166, 154, 0.1)` |
| Ask cell 背景（低量）| `rgba(239, 83, 80, 0.1)` |
| Bid cell 背景（高量）| `rgba(38, 166, 154, 0.8)` |
| Ask cell 背景（高量）| `rgba(239, 83, 80, 0.8)` |
| POC 背景 | `rgba(255, 193, 7, 0.3)` |
| Naked POC 背景 | `rgba(255, 152, 0, 0.5)` |
| Delta > 0 文字 | `#26a69a` |
| Delta < 0 文字 | `#ef5350` |

### 3.2 字体规范

| 用途 | 字体 | 大小 |
|------|------|------|
| Cell 数值 | JetBrains Mono / monospace | 9px |
| POC 标签 | 同上 | 10px bold |
| Tooltip | 系统默认 | 11px |

### 3.3 间距规范

- Cell 内边距：4px horizontal，2px vertical
- Cell 之间分隔线：1px `#333`
- POC 行分隔线：2px `#ffc107`

---

## 4. Interaction

| 操作 | 行为 |
|------|------|
| 点击 Cluster Mode 按钮 | 切换 4 种模式，保留 viewport |
| 滚轮 | 横向滚动 bar，纵向滚动价格 |
| Ctrl + 滚轮 | 缩放 bar 宽度 |
| Hover cell | 显示 tooltip（bid / ask / delta / price / volume）|
| Hover POC 行 | 显示 POC 详情 + Naked/Filled 状态 |
| Hover Trade Tape | 显示成交明细（时间、价格、量、方向）|

---

## 5. Data Requirements

| 数据 | 来源 | 备注 |
|------|------|------|
| FootprintBar（含 levels）| aggTrade WebSocket 聚合 | |
| POC price + status | katana-data 计算 | `update_poc_status` |
| Cluster scaling max | katana-render 实时计算 | |

---

## 6. ATAS 对照

| ATAS 功能 | KATANAview 实现 |
|-----------|----------------|
| BidAsk 双列 | ✅ BidAsk ClusterKind |
| Volume Profile | ✅ VolumeProfile ClusterKind |
| Delta Profile | ✅ DeltaProfile ClusterKind |
| Table Mode | ✅ Table ClusterKind |
| Cluster Scaling | ✅ 三种 ClusterScaling |
| Naked POC | ✅ NPoc::Naked + 视觉高亮 |
| POC 状态 Filled | ✅ NPoc::Filled{at} |
| Tick Size | ✅ 配置项 |
| Trade Tape | ✅ 右侧成交流（Story 8）|
| Max 500 bar | 待确认 |

---

## 7. Dependencies

- T1（ClusterKind 4模式）
- T2（NPoc + Naked POC）
- T3（ClusterScaling）
- T4（FootprintSummary）
- 数据管道：aggTrade 流接入
