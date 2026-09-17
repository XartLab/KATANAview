# 手感 A/B：目标 TV 页 vs KATANAview 本地（真实 OS 输入）

方法：用 Orca computer-use（`orca computer click/scroll/drag`，Windows провider，真实系统级鼠标事件，
非页面内合成事件）在同一台机器、同一个 Chrome 窗口里分别操作两边；页面侧用 Browser Bridge 挂
`wheel` / `pointerdown` / `scroll` 捕获监听与 rAF 采样读回真实反应。
本地被测：`http://localhost:3000/` 默认工作区（14 个面板），2026-09-17。

注意：`orca computer scroll --x/--y` 只决定目标窗口，**不移动指针**；滚轮落在指针当前位置。
必须先 `click` 定位指针（或先把 Chrome 前置）再滚，否则事件落到上一次的位置——第一轮测量就是这么
把滚轮打到了 AI 面板上。另外 `get-app-state --restore-window` 会把最大化窗口还原成 1024×663，
坐标全错；测量期间不要带这个参数。

## 逐项对照

| 手势 | 目标 TV 页 | KATANAview 本地 | 判定 |
|---|---|---|---|
| 图表滚轮缩放 | 每格 ×1.1 / ×0.9 等比，以光标为锚 | 原为 ×1.18 / ×0.85 且**无光标锚点**（缩放时内容从光标下滑走）；**已修**为基线取值 + 锚点回正 | ✅ 2026-09-17 修复（`56b6c4b`） |
| 图表拖拽平移 | 跟手，松手即停，无惯性 | 引擎已有单指/鼠标拖拽平移，`onPointerUp` 无动量残留 | ✅ 本来就一致 |
| DOM 盘口滚轮 | （TV 无等价面板） | 原约 1s 后被自动居中拽回（`scrollTop` 0 → 33 反复）；**已修**为用户接管态 + 显式回中手势解除 | ✅ 2026-09-17 修复（`56b6c4b`） |
| 逐笔成交滚动 | （TV 时间与销售可自由回溯） | 原 3s 内 184 → 118 自行漂移；**已修**为回溯态按新增高度补偿 `scrollTop` | ✅ 2026-09-17 修复（`56b6c4b`） |
| 面板内滚轮是否冒泡成整页滚动 | — | 不冒泡，工作区不动 | ✅ 与预期一致 |
| tooltip 出现延迟 | ≈510ms，随后 150ms 淡入 | token 原为 300ms，且尚无 UI 消费者 | ⚠ 已改 token，待接线 |
| 菜单入场 | 瞬现（`transition: all 0s`） | 无等价菜单 | — |
| 悬浮控件淡入淡出 | 0.4s ease | 无等价控件 | — |

## 更正：第一版把「订单流图不响应滚轮」写错了

第一轮量测的结论是「wheel 事件抵达 canvas 但 `defaultPrevented:false`，图表毫无反应」。**这条是错的**，
原因是我的监听挂在**捕获阶段**——那时引擎自己的冒泡监听还没跑，`defaultPrevented` 当然是 false，
而我又没有回读图表状态就下了结论。复核（在同一页面直接 `dispatchEvent` 后读 `defaultPrevented`）得到
`true`：引擎一直在处理滚轮。

真实缺陷是另外两条，都已修：缩放律用的是无出处的 ×1.18 / ×0.85（且不可逆），以及缩放时**不做光标锚点回正**。

教训写在这里给后来的人：**「事件没被 preventDefault」不等于「没人处理」**；捕获阶段读 `defaultPrevented`
永远是 false。判定有没有反应，要回读被测对象的状态（这里是 `engine.barWidth` / `engine.viewOffset`），
不能只看事件。

## 已落地的修正

`lib/interactionTokens.ts` 的 motion 段按实测值对齐，并写清出处：

- `hoverDelayMs` 300 → **500**
- 新增 `tooltipFadeMs: 150`、`menuEnterMs: 0`、`paneControlFadeMs: 400`
- 三个新字段都进 reduced-motion 钳位（`hoverDelayMs` 仍不钳——延迟不是动效）
- `lib/interactionTokens.test.ts` 增一条断言锁住这四个值，注释指回本目录的 `behaviors.md`

这些 token 目前**没有 UI 消费者**（全仓只有 token 文件与其测试引用），所以这次改动只是把「对齐目标」
钉成可测的常量，不改变任何现有交互。接线属 §3。

## 三条都已修（2026-09-17，提交 `56b6c4b`）

| 缺陷 | 修法 | 断言 |
|---|---|---|
| 缩放律无出处 + 无光标锚点 | 改为基线 A1 引用的 lightweight-charts 缩放律，并按 `offset' = offset + d * (1/prevW - 1/nextW)` 回正锚点 | `packages/ofc/src/engine.wheel-zoom.test.ts`（5 条：进/出比值、deltaMode 归一、锚点方向、右缘不动、可逆性 ≤1%） |
| 盘口自动居中抢滚动 | 真实输入（wheel/pointerdown/keydown）进入接管态；只有工具栏 Center 或双击价格列解除 | `components/terminal/panels/order-book.test.tsx` 接管用例 |
| 逐笔成交不锚定 | 回溯态（`scrollTop > 0`）插入新行时 `scrollTop += 新增高度` | `components/terminal/panels/tape.test.tsx` 两条（补偿 / 顶部不补偿） |

为什么盘口没有用「空闲 N 秒自动恢复」：那个 N 没有任何参照来源，按
`docs/ux/INTERACTION_MOTION_BASELINE.md` 的红线不许拍脑袋。改用 ATAS 文档里本来就有的显式回中手势，
零魔法数字。

## Headless 覆盖表

| 行为 | 测试文件 | `it` 名称 |
|---|---|---|
| 鼠标拖拽平移 | `packages/ofc/src/engine.gestures.test.ts` | `mouse drag pans by rounded bar delta` |
| 松手即停、无惯性 | `packages/ofc/src/engine.gestures.test.ts` | `pointerup stops panning without inertia`（**守护性断言**：引擎本无定时器，此条钉的是「以后也不许加惯性」的不变量，不是验证动量逻辑） |
| 平移钳位 | `packages/ofc/src/engine.gestures.test.ts` | `pan clamps at both history bounds` |
| 触摸捏合缩放 | `packages/ofc/src/engine.gestures.test.ts` | `touch pinch scales within bounds and pans by midpoint` |
| draw-mode 压制手势 | `packages/ofc/src/engine.gestures.test.ts` | `draw mode suppresses wheel zoom and drag pan` |
| 分隔手柄拖高不平移 | `packages/ofc/src/engine.gestures.test.ts` | `divider drag resizes pane without panning` |
| 统计面板标题点击折叠 | `packages/ofc/src/engine.gestures.test.ts` | `stats title click toggles collapse without panning` |
| 鼠标 hover 跟随 | `packages/ofc/src/engine.gestures.test.ts` | `mouse hover follows pointer and clears on leave` |

复核记录（主循环，2026-09-17）：以上 8 条由 OMP 实例（CERE-483）产出。OMP 在提交后进入 thinking loop
未交最终报告，验尸全部由主循环独立完成——范围 3 文件 / +296 / −0；`engine.ts` 仅 +5 行只读 getter
`hoverPoint`；已有测试零改动；ofc 包 769/769、全量 3753 passed / 0 failed / 3 pre-existing skips；
`tsc` 0 error；结构闸 no degradation。**变红实验四条**（拖拽期望 +1、捏合下限 10→11、分隔手柄 +30→+31、
hover 点 123→124）各自恰好 1 failed，回滚后 8/8 passed。
