# FEATURE-SPEC：订单簿热图（Orderbook Heatmap）

## 1. Feature Overview

| 项目 | 内容 |
|------|------|
| Feature | Orderbook Heatmap — price × time 深度矩阵 |
| User Story | Story 7 |
| Priority | P1 |
| Owner | lunnynight |

---

## 2. User Experience

### 2.1 视觉描述

热图叠加在主图底部（K 线下方），是一个 **price（Y 轴）× time（X 轴）** 的二维矩阵：

```
                Time →
        ┌─────┬─────┬─────┬─────┬─────┐
  67600 │  0  │  5  │ 12  │  3  │  0  │
  67550 │  2  │ 18  │  9  │  0  │  4  │
  67500 │  7  │  3  │  0  │ 15  │ 22  │  ← bid depth 墙
  67450 │  1  │  0  │  8  │  6  │  2  │
  67400 │  0  │  1  │  3  │  0  │  1  │
        └─────┴─────┴─────┴─────┴─────┘
```

- **颜色深浅** = 深度大小
- **蓝色系** = bid depth（买方挂单）
- **红色系** = ask depth（卖方挂单）

### 2.2 热图与 K 线对齐

- X 轴：时间轴，每列 = 1 根 K 线的周期（5min/15min/1h 等）
- Y 轴：价格轴，每行 = 1 个 tick_size
- 热图列数 = 可视 K 线数（最多显示 500 列）
- 热图行数：固定 200 行（可配置）

### 2.3 实时更新

- 每个新 depth snapshot 到达，更新最后一列
- 如果 snapshot 时间戳跨越 K 线边界，自动 append 新列
- 热图向左滚动（最右侧 = 最新）

---

## 3. Visual Design

### 3.1 颜色映射

**Bid（买方，蓝色系）：**
```
depth = 0       → 透明
depth = min     → #0d47a1（浅蓝）
depth = max/2   → #1565c0（中蓝）
depth = max     → #0a2f6e（深蓝）
```

**Ask（卖方，红色系）：**
```
depth = 0       → 透明
depth = min     → #ef5350（浅红）
depth = max/2   → #c62828（中红）
depth = max     → #7f0000（深红）
```

### 3.2 单元格渲染

- 每个 cell = 1 个矩形，无边框，紧密拼接
- 渲染使用 **GPU 加速**（纹理贴图或 instanced rendering）
- 颜色插值使用 linear 或 nearest（可配置）

### 3.3 布局规范

| 参数 | 默认值 | 可配置 |
|------|--------|--------|
| 热图高度 | 主图高度的 30% | ✅ |
| 热图行数（price levels）| 200 | ✅ |
| 热图列数（time buckets）| 500（最大）| ✅ |
| Y 轴价格范围 | 自动跟随价格移动 | ✅ |
| X 轴时间步 | = K 线周期秒数 | 自动 |

---

## 4. Interaction

| 操作 | 行为 |
|------|------|
| 滚轮（横向）| 滚动时间轴，历史热图加载 |
| 滚轮（纵向）| 平移价格轴 |
| Hover cell | 显示 tooltip："Price: 67500 | Time: 12:35 | Depth: 250 BTC" |
| 右键 | 配置菜单：颜色映射、行数、Y 轴范围 |
| 价格大幅移动 | 自动重新居中热图矩阵 |

---

## 5. Configuration

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `heatmap.enabled` | `false` | 默认关闭，需要手动开启 |
| `heatmap.rows` | `200` | 价格级别数 |
| `heatmap.y_start` | 自动 | 最低价格（可手动设置）|
| `heatmap.y_step` | `tick_size` | 价格步进 |
| `heatmap.x_step` | `kline_interval` | 时间步进（秒）|
| `heatmap.range_min` | `auto` | 颜色映射最小值 |
| `heatmap.range_max` | `auto` | 颜色映射最大值 |
| `heatmap.prefetch` | `200` | 预取列数 |

---

## 6. Data Requirements

| 数据 | 来源 | 备注 |
|------|------|------|
| L2 depth snapshot | Binance `btcusdt@depth` WebSocket | bids + asks |
| 每列 timestamp | K 线 timestamp | 对齐用 |

---

## 7. ATAS 对照

| ATAS 功能 | KATANAview 实现 |
|-----------|----------------|
| Price × Time 热图 | ✅ |
| Bid/Ask 分色 | ✅ |
| 实时深度更新 | ✅ |
| Range Clamp | ✅ |
| 历史回放 | 待实现 |
| GPU 加速 | 待确认 |
| 预取 | ✅ |

---

## 8. Dependencies

- T11（Orderbook Heatmap 渲染）
- 数据管道：L2 depth snapshot 接入
