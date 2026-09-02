# FEATURE-SPEC：CVD 指标

## 1. Feature Overview

| 项目 | 内容 |
|------|------|
| Feature | Cumulative Volume Delta（CVD）指标 |
| User Story | Story 5 |
| Priority | P1 |
| Owner | lunnynight |

---

## 2. User Experience

### 2.1 面板定位

- CVD 作为独立 sub-pane 显示在 Delta Histogram 下方（可调顺序）
- 也可作为 **overlay** 叠加在主图上（可配置）
- 面板高度默认 150px

### 2.2 CVD 计算公式

```
delta[i] = buy_volume[i] - sell_volume[i]
CVD[i]   = Σ(delta[0..i])
```

### 2.3 可靠性标记（Reliable Segment）

**触发条件**：连续 2+ 个非零 delta bar

- **Reliable 段**：连续 2+ 个非零 delta 之后的 CVD 部分，用 **实线** 表示
- **Unreliable 段**：不满足上述条件的部分，用 **虚线** 或 **半透明（alpha=0.4）** 表示

```
Bar:    1    2    3    4    5    6    7
delta: +100  -50  +200  +0  +300  +0  +100
        ✗    ✗    ✓    ✓    ✓    ✓    ✓
CVD:   100   50  250  250  550  550  650
              ↑
        从 Bar 3 开始 reliable（与 Bar 2 连续非零 ≥ 2）
```

### 2.4 Delta Divergence（DIV）信号

- **触发条件**：价格创 N 周期新高 AND CVD 未创新高 → 看跌背离
- **触发条件**：价格创 N 周期新低 AND CVD 未创新低 → 看涨背离
- **视觉**：在分叉位置画一条垂直虚线，并显示 DIV 图标

### 2.5 Tooltip

Hover CVD 曲线任意点，显示：
```
CVD: +550
Delta: +300
Reliable: Yes
Bar: #42
Time: 12:35
```

---

## 3. Visual Design

### 3.1 颜色规范

| 用途 | 颜色 |
|------|------|
| CVD 上涨线（delta > 0）| `#26a69a`（绿）|
| CVD 下跌线（delta < 0）| `#ef5350`（红）|
| Reliable 段 | 原色，实线，alpha=1.0 |
| Unreliable 段 | 原色，虚线，alpha=0.4 |
| 零线 | `#555` 虚线 |
| DIV 标记 | `#ffc107`（黄）三角 |
| 子面板背景 | `#0d0d0d` |

### 3.2 线条规范

| 用途 | 线宽 | 线型 |
|------|------|------|
| CVD 实线 | 1.5px | solid |
| CVD 虚线 | 1.5px | dash(4,4) |
| 零线 | 1px | dash(8,4) |
| DIV 标记线 | 1px | dash(2,2) |

### 3.3 布局规范

- 左轴：delta 值刻度
- 右轴：CVD 值刻度（与左轴同步缩放）
- 零线水平居中
- 上方空间允许 CVD 曲线超出零线

---

## 4. Interaction

| 操作 | 行为 |
|------|------|
| Hover CVD 线 | 显示 tooltip |
| 点击 CVD 面板 | 同步主图 crosshair |
| 右键 CVD 面板 | 打开 CVD 配置菜单（显示模式、可靠性阈值）|
| 配置项：显示模式 | 切换：Cumulative（累计）/ Delta（单根柱体）|
| 配置项：可靠性阈值 | 连续 N 个非零 bar 才标记 reliable（默认 N=2）|

---

## 5. Data Requirements

| 数据 | 来源 | 备注 |
|------|------|------|
| taker_buy_volume | Binance aggTrade stream | 计算 delta 的必要输入 |
| total_volume | Binance aggTrade stream | |
| reliable_indices | katana-render 计算 | |

---

## 6. ATAS 对照

| ATAS 功能 | KATANAview 实现 |
|-----------|----------------|
| CVD 曲线 | ✅ |
| Reliable/Unreliable 区分 | ✅ |
| Delta 直方图叠加 | ✅ |
| DIV 信号 | ✅ |
| CVD 子面板 | ✅ |
| CVD overlay 模式 | 待实现 |

---

## 7. Dependencies

- T4（FootprintSummary.delta）
- T6（CumulativeDeltaIndicator）
- T5（DIV 信号检测）
- 数据管道：taker_buy_volume 接入
