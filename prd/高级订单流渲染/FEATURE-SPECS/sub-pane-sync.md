# FEATURE-SPEC：多面板同步机制

## 1. Feature Overview

| 项目 | 内容 |
|------|------|
| Feature | Sub-pane Synchronized Scrolling + Crosshair |
| User Story | Story 5, 9 |
| Priority | P0 |
| Owner | lunnynight |

---

## 2. 同步范围

以下面板必须与主图同步：

| 面板 | 同步内容 |
|------|----------|
| Footprint Panel | viewport.offset, scroll, zoom |
| Delta Histogram | viewport.offset, scroll, zoom, crosshair |
| CVD Indicator | viewport.offset, scroll, zoom, crosshair |
| Volume Pane | viewport.offset, scroll, zoom |
| Orderbook Heatmap | viewport.offset, scroll |

---

## 3. Crosshair 同步

### 3.1 行为

- 主图 crosshair 移动 → 所有子面板 crosshair 同时跳转到对应 bar
- 子面板 crosshair 移动 → 主图 crosshair 同步跳转
- Crosshair 显示：垂直虚线 + 时间标签 + 所有面板对应的数据 tooltip

### 3.2 实现要求

```
主图 crosshair [bar_index = 42]
         ↓ notify
Delta pane: render crosshair at bar 42
CVD pane:   render crosshair at bar 42
Heatmap:    render crosshair at column 42
```

---

## 4. Viewport 同步

### 4.1 行为

- 主图横向滚动 → 所有面板同步滚动相同 bar 偏移
- 主图缩放（bar 宽度）→ 所有面板同步缩放
- 纵向滚动（价格轴）→ Footprint + Heatmap 同步

### 4.2 性能要求

- 同步事件通过统一状态管理，不直接调用渲染
- 滚动时 60fps，子面板重绘在下一帧批量执行

---

## 5. 状态保留

| 操作 | 状态保留 |
|------|----------|
| 切换 timeframe | viewport.offset 保留，cluster mode 保留 |
| 切换 symbol | 提示用户确认，数据结构可能不同 |
| 切换 cluster mode | viewport.offset、crosshair 保留 |
| 切换 timeframe | crosshair 位置（bar_index）保留 |
| 面板展开/折叠 | 布局配置保留 |

---

## 6. Interaction

| 操作 | 行为 |
|------|------|
| 点击子面板 | 激活子面板 crosshair，同步到主图 |
| 滚轮（主图）| 所有面板同步滚动 |
| 滚轮（子面板）| 所有面板同步滚动 |
| Ctrl + 滚轮 | 缩放（仅主图）|

---

## 7. Dependencies

- katana-panels 统一状态管理
- 主图和子面板共享 `ViewportState`
