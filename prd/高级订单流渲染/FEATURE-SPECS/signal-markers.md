# FEATURE-SPEC：TapeDelta 6 种信号标记

## 1. Feature Overview

| 项目 | 内容 |
|------|------|
| Feature | TapeDelta 6 种信号检测 + 视觉标记 |
| User Story | Story 3, 4 |
| Priority | P1 |
| Owner | lunnynight |

---

## 2. Signal Overview

| 信号 | 全称 | 含义 | 默认阈值 |
|------|------|------|----------|
| ABS | Absorption | 主力在某价位吸收流动性 | vol > 2× avg(20)，body < 0.3× ATR |
| IMB | Imbalance Stack | 多空失衡堆积 | bid/ask > 3:1，连续 3+ levels |
| DIV | Delta Divergence | 价格与 CVD 背离 | 价格新高，CVD 未确认 |
| EXH | Exhaustion | 趋势衰竭 | wick/body > 2×，反向收盘 |
| UA | Unfinished Auction | 未完成拍卖 | 高低位双向大量，价格未推动 |
| HVN | High Volume Node | 高成交量节点 | 多 bar POC 聚集同一价格区 |

---

## 3. 视觉规范（每种信号）

### 3.1 ABS（Absorption）

**检测条件**：
```
bar.total_volume > avg_vol(20) × abs_volume_ratio (默认 2.0)
AND bar.body_size < ATR × abs_body_ratio (默认 0.3)
```

**视觉**：
- 在对应 price level 左侧（bid side）显示红色边框
- 在 bid/ask imbalance 最大的 cell 显示红色三角标记（向下）
- ABS 强度 = `(actual_vol / threshold_vol)`，用于 alpha 映射

### 3.2 IMB（Imbalance Stack）

**检测条件**：
```
level.bid_volume / level.ask_volume > imb_threshold (默认 3.0)
连续 3+ 个 level 满足条件 → stacked
```

**视觉**：
- 在失衡堆叠区域显示蓝色上箭头（▲），表示向上扫筹
- 失衡 ask > bid 显示红色下箭头（▼），表示向下扫筹
- 颜色深度表示堆叠强度（3 level = 浅蓝，5+ level = 深蓝）

### 3.3 DIV（Delta Divergence）

**检测条件**：
```
价格创 20 周期新高 AND CVD <= CVD[n-20]
→ 看跌背离

价格创 20 周期新低 AND CVD >= CVD[n-20]
→ 看涨背离
```

**视觉**：
- 在价格和 CVD 分叉处显示黄色虚线连接
- 显示 DIV 图标（类似TradingView 的 ⟂ 符号）
- 分叉方向用颜色表示：看跌背离 = 红色，看涨背离 = 绿色

### 3.4 EXH（Exhaustion）

**检测条件**：
```
wick_volume / body_volume > exh_wick_body_ratio (默认 2.0)
AND bar.close 方向与 wick 方向相反
```

**视觉**：
- 在 wick 区域（high 或 low 端）显示蓝色边框
- 衰竭点显示蓝色三角标记
- 例如：上影线很长 + 收盘在中间以下 = 看跌衰竭

### 3.5 UA（Unfinished Auction）

**检测条件**：
```
bar 在 high 或 low 位置
AND bid_vol > ua_min_vol AND ask_vol > ua_min_vol
AND 价格未通过该 high/low
```

**视觉**：
- 在 high / low 位置画水平虚线区域
- 区域宽度 = 该 bar 的 bid+ask 总量
- 颜色：黄色，alpha = 0.3

### 3.6 HVN（High Volume Node）

**检测条件**：
```
多个 bar 的 POC 聚集在同一价格区域
distance(poc[i], poc[j]) < tick_size × hvn_proximity_ticks (默认 5.0)
bar 数量 >= 3
```

**视觉**：
- 渲染为一个 **价格区间矩形**（不是单行）
- 区间高度 = max_poc_price - min_poc_price
- 宽度 = 参与 HVN 的 bar 数量 × bar_width
- 颜色：紫色（`#7c4dff`），alpha = 0.3

---

## 4. 信号面板（Signal Panel）

- 浮动面板或右侧边栏，列出所有激活信号
- 每条信号显示：
  - 信号类型图标 + 名称
  - 触发 bar 的时间戳
  - 价格水平
  - 触发条件的具体数值
- 点击信号 → 主图 crosshair 跳转到对应 bar

---

## 5. 颜色总览

| 信号 | 主色 | 辅助色 |
|------|------|--------|
| ABS | `#ef5350`（红）| `#ffcdd2` |
| IMB（买）| `#26a69a`（绿）| `#a7f3d0` |
| IMB（卖）| `#ef5350`（红）| `#fecaca` |
| DIV 看跌 | `#f44336`（深红）| — |
| DIV 看涨 | `#4caf50`（深绿）| — |
| EXH | `#2196f3`（蓝）| `#90caf9` |
| UA | `#ffc107`（黄）| `#fff8e1` |
| HVN | `#7c4dff`（紫）| `#ede7f6` |

---

## 6. ATAS 对照

| ATAS 信号 | KATANAview 实现 |
|-----------|----------------|
| Absorption | ✅ ABS |
| Imbalance Stack | ✅ IMB |
| Delta Divergence | ✅ DIV |
| Exhaustion | ✅ EXH |
| Unfinished Auction | ✅ UA |
| HVN | ✅ HVN |

---

## 7. Dependencies

- T5（TapeDelta 6 种信号检测）
- T4（FootprintSummary.delta_pct）
- T6（CVD）
- 数据管道：ATR 数据（可计算）
