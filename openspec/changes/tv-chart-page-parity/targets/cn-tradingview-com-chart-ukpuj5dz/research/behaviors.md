# Behaviors — cn.tradingview.com/chart/UkpUJ5dZ/（布局名 QWQ）

采集 2026-09-17 11:0x UTC+8，Browser Bridge 在用户已登录 tab 上量测。规则：每项要么给出来源，
要么标 `unknown` 并写明为什么没测到。**不许用「TV 一般是这样」补空。**

采集副作用控制：所有会改状态的量测都先存后复原。滚轮缩放量测后 `barSpacing` 复原到
`6.7363`（与量测前逐位相同），可见区间复原为 `from=1783584000 to=1789891200`（同量测前）。
量测结束时该布局状态与量测前一致。

## 已测到

| 行为 | 值 | 来源 |
|---|---|---|
| 滚轮缩放步长 | **每格 ×1.1 放大 / ×0.9 缩小**（等比，非线性） | 连续 3 次放大：barSpacing 6.7363→7.4099→8.1509→8.9660，比值恒 1.1；连续 3 次缩小：8.9660→8.0694→7.2624→6.5362，比值恒 0.9。`WheelEvent{deltaY:±100, deltaMode:0}` 打在图表 canvas 上 |
| 缩放锚点 | 以光标位置为锚（事件带 `clientX/clientY`，缩放后可见区间两端非对称变化） | 同上 |
| 外壳区域开合动效 | **0s**：`.layout__area--{top,left,right}` 与 `[data-name="widgetbar-wrap"]` 的 `transition-duration` 全是 `0s` | 计算样式 |

## unknown（附原因，不得当成「没有该行为」）

| 行为 | 状态 | 为什么没测到 |
|---|---|---|
| 拖拽惯性 | `unknown` | 合成事件驱动不动图表：`MouseEvent` 与 `PointerEvent`（pointerdown→8×pointermove→pointerup，打在 `canvas` 与 `div.chart-markup-table` 上）两轮都是可见区间零位移，TV 的手势层不吃不可信事件。要么真人操作录屏，要么用 CDP `Input.dispatchMouseEvent` 发可信事件 |
| hover 出现延迟 | `unknown` | 唯一测到的 28ms 来自账号头像按钮，且判定依据是 `[class*="tooltip"]` 节点计数变化，很可能命中的是常驻节点而非新弹出的 tooltip。图表工具栏按钮的真实延迟未测，该数字不可用 |
| 面板开合动效时长 | `unknown` | 区域容器 transition 是 0s，但 TV 把动画放在内层元素上；没打开/关闭面板（会写回用户布局）就采不到内层元素 |
| 快捷键 | `unknown` | DOM 里 `title` 属性无一条带修饰键提示（筛 `(Alt|Ctrl|Shift|⌘` 命中 0 条）；TV 的快捷键表在帮助弹窗里，打开会改 UI 状态，本次没开 |
| 十字线跟随 / 磁吸 | `unknown` | 同拖拽，需要可信指针事件 |

## 下一步（要真值就得二选一）

1. **CDP 可信事件**：用 `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` 重测拖拽惯性、hover 延迟、
   磁吸与快捷键。Browser Bridge 有 debugger 通道，属本次未用的能力，不需要用户额外配合。
2. **用户 20 秒录屏**：滚轮缩放一次、快速拖一次甩手、鼠标悬停工具栏按钮不动 2 秒、开合一次右栏。
   我从帧间隔反推时长。
