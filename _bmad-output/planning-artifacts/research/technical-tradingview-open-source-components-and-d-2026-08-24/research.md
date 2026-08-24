---
title: 'TradingView 开源生态与深色配色调研'
type: technical
topic: 'TradingView open-source components and dark color system'
decision: '为 KATANAview 的独立 TradingView 主题建立颜色规范，不修改彭博深浅主题'
source: 'official repositories, official documentation, live-page computed styles and raster measurements'
status: complete
preset: standard
validation: normal
created: '2026-08-24'
updated: '2026-08-24'
claims_verified: 4
claims_unverified: 0
---

# TradingView 开源生态与深色配色调研

**本轮只调研，没有修改代码。**

## Executive Summary

- **最终方向：**KATANA 的 `.tv` 应采用中性黑灰界面；不改 `:root`、`.dark`、彭博浅色或主题选择结构。蓝色不进入 Background、Panel、Menu 选中项、普通边界或通用焦点。
- **蓝色边界：**两次对同一公开 dark chart 状态的独立采样中，蓝色像素约占 `0.257%–0.305%`，中性色约占 `86.865%–89.712%`。[4] 采样证据保存在 [`pixel-measurement.json`](evidence/pixel-measurement.json) 和 [`blue-role-r1-1.md`](digests/blue-role-r1-1.md)。`#2962ff` 确实存在于 Buy/瞬态 CTA 和官方可替换 blue slot，但它是稀疏动作/数据色，不是暗色基底。[4][7]
- **开源边界：**你说得对，TradingView 有官方开源组件库。核心是 Apache-2.0 的 Lightweight Charts v5.2.1；它提供 chart/layout/grid/crosshair/series 颜色接口，但自身不包含 TradingView.com 的 Toolbar、Menu、Watchlist 或 Dialog 组件。[1][2]
- **证据边界：**Lightweight Charts 默认值、官方教程示例、Advanced Charts 主题接口和 TradingView.com 页面采样是四层不同证据，不能互相冒充。尤其 `#131722` 只被开源源码证明为 crosshair label 默认背景，不能据此升级为整套产品背景。[2]

## KATANA `.tv` 决策规格

### UI chrome（界面外壳）：不使用蓝色

以下是基于 2026-08-24 公开 dark chart 单一状态采样形成的**候选值**，不是 TradingView 官方发布的完整 token 表。实施前应在用户指定的已登录目标页复测。[4]

| KATANA role | 候选值 | 用法 |
|---|---:|---|
| Canvas / platform | `#0f0f0f` | 窗口、chart、主 shell |
| Popup / dialog surface | `#1f1f1f` | Menu、Dialog、Popover |
| Hover / expanded surface | `#2e2e2e` 或 `on-surface 8%` state layer | 仅交互态，不常驻 |
| Selected menu item | `transparent` + `#dbdbdb` | 通过文字、图标、Focus/Indicator 表达，不铺灰底 |
| Strong divider | `#4a4a4a` | 强边界，不做大面积填充 |
| Primary text | `#dbdbdb` | 主要标签、值、图标 |
| Secondary text | `#8c8c8c` | 轴、次级元数据 |
| Disabled / tertiary text | `#636363` | 非关键弱化信息 |
| Focus outline | `#dbdbdb` | 2px 高对比轮廓，配合几何/状态，不使用蓝色 |
| Positive / up | `#22ab94` | 采样页面中的行情正向色 |
| Negative / down | `#f23645` | 采样页面中的行情负向色 |

Selected/Hover 修正证据：[`selected-state-measurement.json`](evidence/selected-state-measurement.json)。

### 明确禁止

- 不把 `#131722` 铺到 Background/Panel；官方开源证据只把它定义为 crosshair label 默认背景。[2]
- 不把 `#2962ff` 映射为全局 primary、Theme Menu 选中底、普通 active background 或 focus ring。
- 不把 LineSeries 默认蓝色误认为 UI 主题色。
- 不把 teal 当通用 accent；它应保留 positive/live 语义。
- 不因中文 locale 反转 up/down。在涨跌色语义中，locale 只影响格式化；`upColor` 始终表示 rising，`downColor` 始终表示 falling。[2]

### 可选数据 series

若某个图表序列需要区分色，应根据该图表的可读性和多序列区分需求，通过独立序列色板配置。根据当前产品决定，`.tv` 的 UI chrome 不提供蓝色 token。

### 许可条件

若采用 Lightweight Charts v5.2.1，需遵守 Apache-2.0、NOTICE、TradingView 归属和链接要求。[1]

## 实施前验证门槛

1. 在用户指定的已登录页面导出 DOM/computed styles，复测 Menu、选中项、Toolbar、Dialog、Tooltip、Trading/Order Panel。
2. 对 `.tv` 做 before/after screenshot 与 token dump；确认彭博深浅主题字节和截图未变化。
3. 蓝色 UI token 数量必须为 `0`；如数据 series 单独使用蓝色，必须列入 series-level 例外清单。

## 1. 官方开源生态

| 资产 | 开源/访问状态 | 与 `.tv` 主题的关系 |
|---|---|---|
| Lightweight Charts 5.2.1 | Apache-2.0；2026-08-12 发布当前 release | 官方可复用图表组件；提供 chart/theme APIs 和系列默认值。[1][2] |
| Advanced Charts / Charting Library | 通过受限/私有访问分发；本轮未取得开源许可证据 | 文档可用于理解角色模型；不能当作公开源码组件库。[3] |
| 官方通用 Web UI / Design Tokens 包 | 本轮有限官方组织检索未发现；低置信度负面发现 | 不据此声称完全不存在公开或内部私有设计系统；KATANA 仍需自有 UI token 层。 |

## 2. 四层颜色证据必须分开

### A. Lightweight Charts 开源默认值

当前官方源码/5.2 API 暴露：[2]

| Role | 官方默认 |
|---|---:|
| Layout background | `#ffffff` |
| Layout text | `#191919` |
| Pane separator | `#e0e3eb` |
| Grid | `#d6dcde` |
| Crosshair line | `#9598a1` |
| Crosshair label background | `#131722` |
| Scale border | `#2b2b43` |
| Candlestick up | `#26a69a` |
| Candlestick down | `#ef5350` |
| Histogram default | `#26a69a` |
| LineSeries default | `#2196f3` |

这些是库默认，不是 TradingView.com 当前 dark UI。`#2196f3` 是 LineSeries 数据色；`#131722` 是 crosshair label 背景。

### B. 官方教程示例

官方 dark customization 教程用过 `#222`、`#444`、`#ddd`、`#71649c`，另一 series 示例用蓝红组合。这些是自定义示例，不是默认 token。[2]

### C. Advanced Charts 主题接口

Advanced Charts 的 Custom Themes API 提供 light/dark palette override；`CustomThemeColors.color1` 对应 TradingView blue，并可随整组色板替换，另外还有 grey、red、green、orange、purple、yellow、black、white slots。[5][7] Legacy CSS API 则把 platform、pane、toolbar、popup、hover、active、divider 等角色分开；这些是 Advanced Charts widget 角色，不是 TradingView.com 产品默认 token。[6]

### D. 当前公开 dark chart 采样

采样页面显示大面积近黑/中性灰，主文字为浅灰；蓝色覆盖低于 `0.4%`。[4] 可复算证据见 [`pixel-measurement.json`](evidence/pixel-measurement.json)。这些结论只对所测页面、Viewport 和控件状态成立。页面未公开完整 dark token 表，因此不能把候选值描述为官方全局默认。

## 3. 蓝色角色审计

### 支持“蓝色不定义色板”的证据

- 未发现蓝色承担采样状态的 chart background、shell、panel 或普通 structural border。[4]
- 受测的 Indicators 控件在 normal、hover、focus-visible 以及 Dialog 打开状态下均未使用蓝色。[4]
- 可见 `#2962ff` 主要出现在 Buy 控件和短暂 Trading CTA；这是动作/语义状态。[4]
- Advanced Charts 允许整体替换 blue slot，证明它不是不可替换的 dark-theme 结构。[5][7]

### 最强反证

“TradingView 完全没有蓝色”不准确。官方 blue slot、Buy 控件和 LineSeries 默认都使用蓝色。[2][4][7] 本报告的结论更窄：**蓝色不进入 KATANA `.tv` 的 UI chrome。**

## Source Appendix

| Ref | Supports | Publisher | Published / updated | Accessed | Confidence |
|---|---|---|---|---|---|
| [1] | Lightweight Charts license、v5.2.1、release、归属要求 | [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) | 2026-08-12 | 2026-08-24 | high |
| [2] | 精确 layout/grid/crosshair/scale/candlestick/histogram/line defaults 与 localization 边界 | [TradingView Lightweight Charts source](https://github.com/tradingview/lightweight-charts/tree/master/src) | current master | 2026-08-24 | high |
| [3] | Advanced Charts restricted/private package boundary | [TradingView Package Content](https://www.tradingview.com/charting-library-docs/latest/getting_started/Package-Content/) | current docs | 2026-08-24 | high for access boundary; license terms not fully characterized |
| [4] | 公开 dark chart 的 sampled palette、pixel coverage 与 tested interaction states | [TradingView live dark chart](https://cn.tradingview.com/chart/?theme=dark) | live build observed 2026-08-21 | 2026-08-24 | medium; direct sampled observation, not published defaults |
| [5] | Custom themes override palette | [TradingView Custom themes API](https://www.tradingview.com/charting-library-docs/latest/customization/styles/custom-themes/) | current docs | 2026-08-24 | high for Advanced Charts |
| [6] | Advanced Charts platform/pane/toolbar/popup semantic roles | [TradingView CSS Color Themes](https://www.tradingview.com/charting-library-docs/latest/customization/styles/CSS-Color-Themes/) | current docs | 2026-08-24 | high for Advanced Charts roles only |
| [7] | Blue/gray/red/green 等为独立可替换 slots | [TradingView CustomThemeColors](https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.CustomThemeColors/) | current docs | 2026-08-24 | high for Advanced Charts |

## Staleness Map

| Claim | Re-check by |
|---|---|
| Lightweight Charts v5.2.1 current version | 2026-09-12 |
| Advanced Charts access/distribution boundary | 2026-09-24 |
| Live dark sampled palette and blue coverage | 2026-09-24 |
| Lightweight Charts open-source/license posture | 2027-02-12 |
| No official public general UI package found in limited search | 2027-02-24 |

Earliest re-check: **2026-09-12**.
