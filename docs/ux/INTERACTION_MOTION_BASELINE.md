# 交互与动效基线（引用式，非原创设计）

裁定依据：`UX_DECISION_LEDGER.md` **D-011**——动效/交互标准**分层取现成参照**，不从零设计：

- **A 层 图表手势**：取开源图表库源码常量 + 竞品实测值
- **B 层 UI 壳层动效**：取通用设计系统 spec

每条都必须能指回一个可核对的出处（本仓 `node_modules` 内的源码行，或本仓 targets 目录里的实测记录）。
**没有出处的数字不许进这份文件**，更不许进 `lib/interactionTokens.ts`。

## 参照源清单

| 层 | 源 | 版本 / 许可 | 本机位置 |
|---|---|---|---|
| A | TradingView **lightweight-charts** | 5.2.1 · Apache-2.0 | `node_modules/lightweight-charts/dist/lightweight-charts.development.mjs` |
| A | 目标页实测（TradingView Web，Trading Terminal v31.2.0 同源缩放律） | 2026-09-17 采集 | `openspec/changes/tv-chart-page-parity/targets/cn-tradingview-com-chart-ukpuj5dz/research/behaviors.md` |
| B | **Material 3 motion tokens**（`@material/web`） | v0_192 · Apache-2.0 | `node_modules/@material/web/tokens/versions/v0_192/_md-sys-motion.scss` |
| B | 目标页壳层实测（tooltip / 菜单 / pane 控件） | 2026-09-17 采集 | 同上 `behaviors.md` |
| B | **Apple SwiftUI Animation**（spring 模型） | 文档 2026-09-17 取 | `developer.apple.com/documentation/swiftui/animation/spring(duration:bounce:blendduration:)` |

## A 层：图表手势（源码常量 + 实测互证）

### A1 滚轮缩放 —— 等比 ×1.1 / ×0.9，以光标为锚

lightweight-charts 的缩放律（`lightweight-charts.development.mjs:6309`）：

```js
const newBarSpacing = barSpacing + scale * (barSpacing / 10);
```

`scale` 来自滚轮（`:11111`）：

```js
const zoomScale = Math.sign(deltaY) * Math.min(1, Math.abs(deltaY));
```

其中 `deltaY = -(scrollSpeedAdjustment * event.deltaY / 100)`，`scrollSpeedAdjustment` 按
`deltaMode` 取 `DOM_DELTA_PAGE → 120`、`DOM_DELTA_LINE → 32`（`:11082-11087`），像素模式取 1；
**Windows Chromium 额外乘 `1 / devicePixelRatio`** 以抹平该平台的滚动速度 bug。

标准一格滚轮（pixel 模式 `deltaY = ±100`，dpr = 1）→ `scale = ±1` → `newBarSpacing = barSpacing × (1 ± 0.1)`，
即 **×1.1 / ×0.9**。这与目标页 CDP 实测逐格比值（6.7363→7.4099→8.1509→8.9660 与回落三档）**完全一致**——
两边同源的缩放律，不是巧合，可以直接采信为基线。

锚点：缩放后按 `rightBarStaysOnScroll` 决定是否把光标下的 bar 索引拉回原坐标（`:6302`、`:6312`），
库默认 `rightBarStaysOnScroll: false`（`:12426`）= **以光标为锚**。目标页实测同为光标锚。

**基线取值**：每格 ×1.1 / ×0.9 等比；锚点 = 光标；`deltaMode` 三档按上表换算；Windows 上按 dpr 归一。

### A2 平移 —— 鼠标无惯性，触摸有

lightweight-charts 默认（`:12490`）：

```js
kineticScroll: { mouse: false, touch: true }
```

目标页实测同样：两次可信拖拽，可见区间变更事件集中在 48ms / 49ms 内，松手后 1.5s 零事件。

**基线取值**：鼠标拖拽跟手、松手即停，**不做 fling**；触摸端可保留惯性（本仓当前无触摸目标，先不实现）。

### A3 bar 间距边界

库默认 `barSpacing: 6`、`minBarSpacing: 0.5`（`:12420-12421`）。目标页采集时 `barSpacing = 6.7363`，
同一量级。**基线取值**：默认 6，下限 0.5，上限不设硬值（由可见 bar 数与画布宽度决定）。

## B1 层：离散状态切换用 Material 3 档位（+ 目标页实测校准）

Material 3 时长档（`_md-sys-motion.scss:17-32`）：
`short1 50ms` / `short2 100ms` / `short3 150ms` / `short4 200ms` /
`medium1 250ms` / `medium2 300ms` / `medium3 350ms` / `medium4 400ms` /
`long1 450ms` … `long4 600ms` / `extra-long1 700ms` … `extra-long4 1000ms`。

缓动（`:33-41`）：`emphasized cubic-bezier(0.2, 0, 0, 1)`、
`emphasized-accelerate cubic-bezier(0.3, 0, 0.8, 0.15)`、`emphasized-decelerate cubic-bezier(0.05, 0.7, 0.1, 1)`、
`legacy cubic-bezier(0.4, 0, 0.2, 1)`。

把目标页实测值落到最近的 M3 档位：

| 壳层行为 | 目标页实测 | 取 M3 档 | 本仓 token |
|---|---|---|---|
| tooltip 出现延迟 | ≈510ms（opacity 513ms 起跳、659ms 到 1.0） | 延迟不是动效，不套档，直接取实测 **500ms** | `motion.hoverDelayMs = 500` |
| tooltip 淡入 | 150ms（`transition: opacity 0.15s`） | `duration-short3 = 150ms` ✅ 正好同档 | `motion.tooltipFadeMs = 150` |
| 菜单入场 | 0ms（`transition: all 0s` / `animation: none`） | 不套档：**瞬现** | `motion.menuEnterMs = 0` |
| 图表悬浮控件淡入淡出 | 400ms ease | `duration-medium4 = 400ms` ✅ 同档 | `motion.paneControlFadeMs = 400` |
| 面板移动/拆分/关闭 | 目标页无等价操作 | `duration-short4 = 200ms` + `emphasized` | `motion.panelTransitionMs = 200` |

三处「✅ 同档」说明：目标页的壳层时长本来就落在 M3 档位上，两个参照源互相印证，不需要我们发明中间值。

## B2 层：直接操纵用 Apple 的弹簧模型（时长仍走 M3 档）

M3 给的是「时长 + 三次贝塞尔」，适合**离散状态切换**（菜单开合、tooltip、面板过渡）。
Apple 给的是**弹簧物理**（`duration` + `bounce`），适合**直接操纵后的落位**——拖拽松手、吸附回弹、
面板拖放归位这类「物体有质量」的场景。两者不是二选一，按场景分工。

### Apple 侧可核实的数字（只收文档里写死的）

`Animation.spring(duration:bounce:blendDuration:)` 的签名默认值：

```swift
static func spring(duration: TimeInterval = 0.5, bounce: Double = 0.0, blendDuration: Double = 0) -> Animation
```

`bounce` 的语义（文档原文）：

> "How bouncy the spring should be. A value of 0 indicates no bounces (a critically damped spring),
> positive values indicate increasing amounts of bounciness up to a maximum of 1.0 (corresponding to
> undamped oscillation), and negative values indicate overdamped springs with a minimum value of -1.0."

`smooth(duration:extraBounce:)` / `snappy(duration:extraBounce:)` / `bouncy(duration:extraBounce:)`
三个可调变体的签名默认同为 `duration = 0.5`、`extraBounce = 0.0`。

**未收的数字**：`snappy` / `bouncy` 这两个预设各自**内含**多少 bounce（社区常说 0.15 / 0.3），
Apple 文档里查不到——按本文件的红线，**不收**。要用就只用 `bounce: 0`（临界阻尼），它有文档定义。

### 本仓取值：模型取 Apple，时长不取

Apple 默认 `duration = 0.5`（500ms）。目标页壳层实测最长的一档是 pane 控件 400ms，菜单是 0ms；
500ms 放进密集量化终端偏慢（D-011 已裁定我们要比目标页**更密**，动效只会更短不会更长）。
所以：

| 项 | 取值 | 出处 |
|---|---|---|
| 落位曲线族 | 弹簧，`bounce = 0`（临界阻尼，不过冲） | Apple `spring(duration:bounce:)` 文档定义 |
| 落位时长 | **300ms** | M3 `duration-medium2`（`_md-sys-motion.scss:26`） |
| 偏离 Apple 默认 500ms 的理由 | 密集终端 + 目标页壳层最长档 400ms | 本文件与 D-011 |

这是**组合取值**：模型来自 Apple，数值来自 M3，偏离项写明理由——仍然满足「每个数字带出处」。

### Web 侧怎么落地

CSS 没有弹簧原语。两条路，都不需要新依赖：

1. `linear()` 缓动（Chrome 113+、本仓目标浏览器满足）——把临界阻尼弹簧采样成多点 `linear()`，
   写进 CSS 变量，纯 CSS 可用
2. 需要可打断的连续手势时走 JS（`Web Animations API` 或既有 GSAP 接线），不要用 CSS transition 硬凑

**不要**用一条拍脑袋的 `cubic-bezier` 去"像"弹簧——那既不是 Apple 的模型，也不在 M3 档位上，
两个出处都对不上。

### 什么场景用哪个

| 场景 | 用哪套 | 理由 |
|---|---|---|
| tooltip 出现/消失、菜单开合、dialog | **B1 / M3**（150ms / 0ms / short4 档） | 离散状态切换，目标页实测本来就落在 M3 档上 |
| 面板拖放归位、吸附回弹、拖拽松手落位 | **B2 / Apple 弹簧模型**（bounce 0，300ms） | 直接操纵，需要物体感 |
| 图表内的缩放/平移/十字线 | **都不用**——走 A 层 | 图表手势是即时跟手，没有"动效时长"这回事 |

## 密度（D-011：目标页密度不够）

用户裁定 KATANAview 首屏**要比目标页更密**。目标页实测密度供对照，不作为上限：

| 指标 | 目标页实测（1920×855） |
|---|---|
| 首屏图表数 | 1（3 pane：491 / 136 / 117px） |
| 顶栏高 | 38px |
| 右栏宽 | 370px + 44px 图标条 |
| 价格轴宽 | 66px |
| 基础字号 | 14px |

具体密度档位（行高、列宽、首屏面板数）另行给证据再定，本文件不拍数字。

## 红线

1. 本文件里的每个数字都带出处；新增数字必须同时给出源码行或实测记录，否则不收。
2. 手势类常量**不自创**：先在 lightweight-charts / 其他开源图表库源码里找；找不到再看竞品实测；
   两者都没有才允许提案，并在提案里显式标注「无参照」。
3. 实测值与源码常量冲突时，以**实测**为准并在此记录冲突（目前 0 处冲突）。
4. `lib/interactionTokens.ts` 是本文件的机器可读投影；改 token 必须同步改这里，反之亦然。
