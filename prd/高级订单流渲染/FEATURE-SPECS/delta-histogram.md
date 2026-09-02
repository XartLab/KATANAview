# FEATURE-SPEC：Delta Histogram 子面板

## 1. Feature Overview

| 项目 | 内容 |
|------|------|
| Feature | Delta Histogram Sub-pane |
| User Story | Story 1, 5 |
| Priority | P0 |
| Owner | lunnynight |

---

## 2. User Experience

### 2.1 面板定位

- Delta Histogram 面板位于主图下方，独立 sub-pane
- 高度可配置（默认 120px），可拖动调整
- 与主图 **同一 x 轴**（时间轴），crosshair 同步

### 2.2 视觉规范

**每个 bar 的 delta 渲染为垂直柱状图：**

| delta 符号 | 颜色 | 方向 |
|------------|------|------|
| delta > 0（多头主导）| `#26a69a`（绿）| 向上 |
| delta < 0（空头主导）| `#ef5350`（红）| 向下 |
| delta = 0 | `#666` | 无显示 |

**柱体高度 = |delta| / visible_max × panel_height**

### 2.3 与主图同步

- 当主图 crosshair 移动到 bar[i]，Delta 面板对应柱体高亮
- 当主图横向滚动，Delta 面板同步滚动
- Hover Delta 柱体，显示 tooltip："Bar 42 | Delta: +250 | Buy: 800 | Sell: 550"

### 2.4 子面板标签

- 左上角显示 "DELTA" 标签
- 右侧 y 轴显示 delta 值刻度（自动缩放）

---

## 3. Visual Design

### 3.1 颜色规范

| 用途 | 颜色 |
|------|------|
| 多头 delta 柱 | `#26a69a` |
| 空头 delta 柱 | `#ef5350` |
| 零线 | `#444` 虚线 |
| 高亮柱体 | 原色 + 边框 |
| 子面板背景 | `#121212` |
| 标签文字 | `#aaa` |

### 3.2 间距规范

- 子面板上边框：1px `#333`
- 柱体之间间隔：1px
- 标签与边缘：8px

---

## 4. Interaction

| 操作 | 行为 |
|------|------|
| Hover 柱体 | 显示 tooltip（delta 明细）|
| 点击子面板 | 同步主图 crosshair 到该 bar |
| 拖动子面板下边框 | 调整子面板高度 |
| 双击子面板 | 重置为默认高度 |
| Ctrl + 点击 | 打开 Delta 配置菜单 |

---

## 5. Data Requirements

| 数据 | 来源 | 备注 |
|------|------|------|
| delta per bar | katana-data FootprintSummary | buy - sell |
| visible_max_delta | katana-render 实时计算 | 用于归一化 |

---

## 6. ATAS 对照

| ATAS 功能 | KATANAview 实现 |
|-----------|----------------|
| Delta 直方图 | ✅ |
| 与主图同步 | ✅ |
| 零线 | ✅ |
| 高亮 | ✅ |
| Tooltip | ✅ |
| 可调高度 | 待实现 |

---

## 7. Dependencies

- T4（FootprintSummary，含 delta）
- katana-panels sub-pane 同步机制
