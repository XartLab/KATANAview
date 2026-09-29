# FEATURE-SPEC：DOM ChaseTracker

## 1. Feature Overview

| 项目 | 内容 |
|------|------|
| Feature | DOM ChaseTracker — 报价追逐状态机 |
| User Story | Story 6 |
| Priority | P1 |
| Owner | lunnynight |

---

## 2. User Experience

### 2.1 场景描述

交易员在 67500 挂了大量 bid，系统检测到 best_bid 从 67480 快速向上移动到 67500——这就是 Chase（追逐）。

ChaseTracker 追踪这段追逐的过程：
- **Chasing**：价格持续向一个方向移动，连续 N 个 tick
- **Fading**：价格到达目标后开始横盘，不再继续移动
- **Idle**：没有追逐发生

### 2.2 三种状态

| 状态 | 触发条件 | 视觉 |
|------|----------|------|
| Idle | 无追逐发生，或追逐结束后等待超过 `max_interval` | DOM 无特殊标记 |
| Chasing | best_bid/ask 连续 N 个 tick 向同一方向移动 | 追逐方向高亮，动态箭头 |
| Fading | Chasing 结束后价格横盘 N 个 tick | alpha 衰减动画，颜色变淡 |

### 2.3 状态机转移图

```
                    ┌─────────────┐
                    │    Idle     │
                    └──────┬──────┘
                           │ best_bid 连续 4+ tick 同向移动
                           ▼
                    ┌─────────────┐
              ┌─────│  Chasing    │◄──────┐
              │     └──────┬──────┘        │
              │            │ best_bid 停止  │ 反向移动
              │            │ 移动超过       │
              │            │ max_interval   │
              │            ▼                │
              │     ┌─────────────┐          │
              │     │  Fading    │──────────┘
              │     └──────┬──────┘
              │            │ 超过 max_interval
              │            │ 或反向追逐开始
              │            ▼
              └──────► Idle
```

### 2.4 追逐区间可视化

Chasing 状态下，在 DOM 上显示追逐的起止价格区间：

```
         价格
  67503  │                        ▲ 当前位置
  67502  │                        │
  67501  │  ████████████████████  │ ← 追逐区间
  67500  │  ██ 追逐起点 ████████████
  67499  │
  67498  │
         ─────────────────────────────────
                时间 →
```

---

## 3. ChaseTracker 算法

### 3.1 数据输入

```rust
struct ChaseInput {
    best_bid: f64,      // 当前最优买价
    best_ask: f64,      // 当前最优卖价
    timestamp: i64,     // tick 时间戳
}
```

### 3.2 状态定义

```rust
enum ChaseState {
    Idle,
    Chasing {
        direction: Direction,      // Up / Down
        start_price: f64,        // 追逐起始价
        current_price: f64,      // 当前价
        end_price: f64,          // 追逐结束价（最后移动到的位置）
        consecutive: u32,         // 连续同向移动次数
        tick_count: u32,          // 总 tick 数
    },
    Fading {
        direction: Direction,
        start_price: f64,
        end_price: f64,
        start_consecutive: u32,   // Fading 开始前的 consecutive 数
        fade_steps: u32,          // Fading 持续 tick 数
        alpha: f32,              // 衰减后的透明度
    },
}
```

### 3.3 追逐检测逻辑

```
每收到一个新的 ChaseInput:
  1. 计算 direction = best_bid 相对上一 tick 的方向（Up / Down / Unchanged）
  2. 若 direction == Unchanged:
       - 若 state == Chasing → 转为 Fading
       - 若 state == Fading → fade_steps++
       - 若 state == Idle → 等待
  3. 若 direction == Up 或 Down:
       - 若 state == Idle 且 consecutive >= 4 → 转为 Chasing
       - 若 state == Chasing 且 direction == 当前 direction → consecutive++
       - 若 state == Chasing 且 direction != 当前 direction → 转为 Fading
       - 若 state == Fading → 重置为 Idle，开始新的追逐
```

### 3.4 alpha 衰减公式

```
Chasing 状态:
  alpha = 1.0

Fading 状态:
  base = 1 - 1 / (1 + consecutive)   // 追逐强度
  alpha = base / (1 + fade_steps)     // 每横盘一个 tick，alpha 衰减
```

**示例**：
- best_bid 从 67480 → 67500（4 个连续 tick 上移）：consecutive=4
- 达到 67500 后横盘 5 个 tick：fade_steps=5
- alpha = (1 - 1/5) / 6 = 0.16 / 6 ≈ 0.027
- DOM 显示几乎透明 → 追逐结束

---

## 4. Visual Design

### 4.1 追逐区间显示

| 元素 | 样式 |
|------|------|
| 追逐区间背景 | 从 start_price 到 end_price 的矩形 |
| Chasing 背景色 | 绿色 `rgba(38, 166, 154, 0.4)` |
| Fading 背景色 | 绿色 + alpha 衰减 |
| 追逐起点标记 | 水平虚线 |
| 追逐终点标记 | 水平实线 |
| 当前价格位置 | 动态箭头 ▲ |

### 4.2 DOM Ladder 标记

在 DOM 的 best_bid / best_ask 行添加追逐指示：

```
  价格  │  Bid Size │  标记
  67503 │   12.5   │       ← 当前 best_bid
  67502 │    8.3   │       ▲ 追逐向上箭头（Chasing 时）
  67501 │   25.0   │
  67500 │   45.2   │  ─ ─ ─ 追逐起点（虚线）
  67499 │   18.7   │  — — — 追逐终点（实线）
```

### 4.3 状态颜色

| 状态 | 颜色 | 透明度 |
|------|------|--------|
| Chasing（活跃）| `#26a69a` | alpha = 1.0 |
| Fading（衰退）| `#26a69a` | alpha 按公式衰减 |
| Idle | 无 | — |

### 4.4 Chase Panel（可选）

右侧浮动面板显示当前追逐状态：

```
┌─────────────────────┐
│ 🔴 CHASE ACTIVE     │
│ Direction: UP       │
│ Range: 67480→67500  │
│ Consecutive: 4      │
│ Duration: 2.3s     │
└─────────────────────┘
```

---

## 5. Configuration

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `chase.min_consecutive` | `4` | 触发追逐的最少连续 tick 数 |
| `chase.max_interval` | `5000` | ms，超过后状态重置为 Idle |
| `chase.fade_threshold` | `3` | Fading 开始前的最大 unchanged tick 数 |
| `chase.show_panel` | `true` | 显示追逐状态面板 |
| `chase.show_range` | `true` | 在 DOM 上显示追逐区间 |

---

## 6. Interaction

| 操作 | 行为 |
|------|------|
| Hover 追逐区间 | 显示 tooltip："Chase UP \| 67480→67500 \| 4 ticks \| 2.3s" |
| 点击追逐面板 | 主图 crosshair 跳转到该价格区域 |
| 配置项调整 | 实时生效，不重置状态机 |

---

## 7. Data Requirements

| 数据 | 来源 | 备注 |
|------|------|------|
| best_bid 更新 | Binance depth WebSocket | L2 盘口最优买价 |
| best_ask 更新 | Binance depth WebSocket | L2 盘口最优卖价 |
| tick timestamp | WebSocket 消息时间 | 毫秒精度 |

---

## 8. ATAS 对照

| ATAS 功能 | KATANAview 实现 |
|-----------|----------------|
| ChaseTracker 状态机 | ✅ Idle / Chasing / Fading |
| 追逐方向显示 | ✅ |
| 追逐区间可视化 | ✅ |
| alpha 衰减 | ✅ |
| Chase Panel | 待实现 |
| DOM 追逐动画 | 待实现 |

---

## 9. Dependencies

- T8（DOM ChaseTracker）
- 数据管道：L2 depth snapshot 接入（best_bid / best_ask 实时更新）
