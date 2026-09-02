# Compatibility Spec · Interaction Contract

## 指针（ofc 引擎）

- pointerdown/move/up/leave + pointercancel（mouse 语义全部并入口径）。
- canvas `touch-action: none`；双指捏合 → pinch 状态机，锚点 = 双指中点。
- 单指 = 平移；wheel = 缩放（见下方偏差）；双击 = 复位。

## 已知偏差（冻结）

| 交互 | 上游语义（推测） | ofc 现状 | 结论 |
|---|---|---|---|
| wheel 缩放 | 以光标为锚 | **以右边缘为锚**（`onWheel` 只改 `barW`） | 冻结为已知偏差，roadmap 修 |
| pinch 缩放 | — | 以双指中点为锚 ✅ | 与 wheel 不一致，roadmap 统一 |
| draw-mode 命中 | — | 命中测试**锁在 draw-mode 内**；非 draw-mode 点选中不可 | 冻结；roadmap 移出 |

## 状态机

- 平移/缩放/draw-mode 为显式互斥模式。draw-mode 激活时压制 pan/zoom（Esc 取消）。

## tooltip

- tooltip 由应用层 DOM overlay 绘制（十字光标/坐标轴同）；canvas 只输出绘制指令。
- 交互节流：tooltip 更新受 rAF 合并 + 最小间隔约束，避免每 mousemove 重建 DOM。

## 数据更新路径

- `pushPrints` / `pushDepth` / `pushWalls` / `appendHeatmapColumn` 走 `invalidate()`；
  数据事件不直接同步画，合并到下一帧。
