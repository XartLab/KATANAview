# Behaviors — cn.tradingview.com/chart/UkpUJ5dZ/（布局名 QWQ）

两轮采集：2026-09-17 10:5x 合成事件（多数项测不到），11:2x 改用 **CDP 可信事件**（Browser Bridge
`executionMode: "cdp"`）复测，原先的 `unknown` 大部分已补齐。规则不变：每项要么给出来源，要么标
`unknown` 并写明为什么没测到。

采集副作用控制与复核（量测结束时逐项核对，全部一致）：

| 项 | 采集前 | 量测后 |
|---|---|---|
| 可见区间 | `from 1783584000 / to 1789891200` | 同值（`match: true`） |
| barSpacing | 6.7363 | 6.7363 |
| 视口 | 1920×855 | 1920×855 |
| 绘图对象 / 指标数 | 3 / 4 | 3 / 4 |
| 残留菜单 / tooltip | 0 | 0 |

过程中一次 `ShowWindow(SW_RESTORE)` 把 Chrome 从最大化还原成 1008×478，已改回最大化并确认视口复原；
可见区间由 `TimeScale.scrollToRealtime()` 回到右边缘（站点版 `setVisibleRange` 抛 `Not implemented`，
`scrollChartByBar` 无效）。

## 已测到

| 行为 | 值 | 来源 |
|---|---|---|
| 滚轮缩放步长 | **每格 ×1.1 放大 / ×0.9 缩小**（等比） | barSpacing 6.7363→7.4099→8.1509→8.9660 与回落三档，比值恒定；`WheelEvent{deltaY:±100}` |
| 缩放锚点 | 以光标位置为锚 | 缩放后可见区间两端非对称变化 |
| **拖拽惯性** | **没有惯性**：松手即停 | 两次 CDP 可信拖拽（-300px / -420px）。`onVisibleRangeChanged` 记到 8 次与 6 次变更，分别集中在 48ms 与 49ms 内（≈7ms 一帧），**松手后 1.5s 内零次新事件**。TV 的平移是逐帧跟手，不带 fling 衰减 |
| **hover 出现延迟** | **≈510ms**，随后 **150ms 透明度淡入** | 右栏图标按钮（首次 hover，指针先在图表上停 3s 避免复显路径）：tooltip 节点在 mouseover 后 0ms 就插入但带 `common-tooltip--hidden` 且 `opacity:0`；rAF 逐帧采样到 513ms 时 opacity 0.0468，659ms 到 1.0；计算样式 `transition: opacity 0.15s` |
| 右键菜单动效 | **无动画**（瞬现） | `.context-menu` 计算样式 `transition: all 0s`、`animation: none` |
| pane 控件淡入淡出 | **0.4s ease**（opacity + visibility） | 计算样式 `opacity, visibility 0.4s, 0.4s ease`；`transitionend` 的 `elapsedTime` 实测 0.4 |
| Esc 关闭菜单 | 有效 | CDP `Input.dispatchKeyEvent{key:"Escape"}` 后 `.context-menu` 计数归 0 |

## 仍是 unknown

| 行为 | 状态 | 原因 |
|---|---|---|
| 顶栏按钮的 tooltip 延迟 | `unknown` | Browser Bridge 的可操作性检查判顶栏按钮 `hidden`（`hitTest: none`），CDP hover 送不进去；右栏按钮可以，故上表的 510ms 是**右栏图标按钮**的值，未验证顶栏是否同一档 |
| 右栏 / 底栏面板开合动效 | `unknown` | 开合会改用户已保存布局的 UI 状态，没做。pane 控件的 0.4s 不能直接外推到面板 |
| 快捷键清单 | `unknown` | 只验证了 Esc。其余常用键（Alt+H 画水平线、Ctrl+Z 撤销等）都会改用户图表内容，拒绝在真实布局上试；TV 的快捷键表在帮助弹窗内，打开同样改 UI 状态 |
| 十字线磁吸 | `unknown` | 需要贴着 K 线做精确移动并读十字线落点，本轮未做 |

## 对 KATANAview 的直接含义

1. 平移**不要**做 fling 惯性——目标页是跟手即停，加惯性反而不像。
2. tooltip 延迟按 **500ms 档**、淡入 **150ms**；本仓若用更短延迟会显得"毛躁"。
3. 缩放走**等比 1.1**、以光标为锚，不要线性步长。
4. 菜单**不做入场动画**；只有 pane 上的悬浮控件用 400ms 淡入淡出。
