---
title: 'TradingView 主题中性黑灰配色'
type: 'feature'
created: '2026-08-24'
status: 'done'
review_loop_iteration: 0
baseline_commit: 'a277a56228413bcdc37dd5199dd70b2f6a9646f5'
context:
  - '_bmad-output/planning-artifacts/research/technical-tradingview-open-source-components-and-d-2026-08-24/research.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** 当前独立 `TradingView` 主题把蓝黑表面和蓝色状态扩散到 Shell、Panel、Theme Menu、DOM/TAPE 与图表控制，不符合已调研的中性黑灰层级。

**Approach:** 只重映射 `.tv` 和嵌入式 TV 图表预设；以中性黑灰构建界面层级，保留 `#22ab94/#f23645` 行情语义。彭博深浅主题、菜单结构、持久化和后端不变。

## Boundaries & Constraints

**Always:** `.tv` UI chrome 不使用蓝色；Base `#0f0f0f`，Popup `#1f1f1f`，Hover/Expanded `#2e2e2e` 或白色 8% State Layer，Theme Menu Selected 必须透明并用 `#dbdbdb` 文字/图标表达；Strong Divider `#4a4a4a`，Secondary `#8c8c8c`，Disabled `#636363`；Focus 使用高对比灰白轮廓；Up `#22ab94`，Down `#f23645`；联动组 B 改为非蓝紫色并保留文字标识。

**Never:** 不修改 `:root`、`.dark`、ThemeSelector、默认主题、本地存储协议、布局、字体、数据语义、后端或 Rust/native 主题；不把数据 Series 颜色当 UI Token；不按中文 locale 反转 up/down。

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| TV_THEME | 选择 TradingView | UI chrome 无蓝色；Theme Menu Selected 透明，Hover 才出现中性 State Layer | 缺失即验收失败，不改共享 fallback 掩盖 |
| ROUND_TRIP | TV→深色→浅色→TV 并重载 | 类名、持久化、菜单和颜色互相隔离 | 任一跨主题泄漏即失败 |
| EMBEDDED | 打开 TV终端/WEB | Frame、图表背景/网格无旧蓝黑；涨跌语义一致 | 保持既有 Widget 静默降级 |

</frozen-after-approval>

## Code Map

- `app/globals.css:137-202` -- `.tv` Material/Terminal/Series/Link Group Token 权威。
- `app/terminal.css:3361-3389`、`app/backtest.css:811-823` -- TV-only selected、divider、chart、disabled Chrome。
- `components/terminal/panels/web-embed.module.css:89-104` -- TV Frame 与 Go action。
- `public/tradingview-neutral.css` -- Advanced Charts Widgetbar/Toolbar/Popup 中性 Chrome。
- `packages/tv-chart/src/theme/presets.ts:38-63`、`components/terminal/panels/tv-terminal.tsx:57-67` -- 嵌入式 dark preset、标准 rising/falling 与 custom CSS。
- `lib/terminal-theme.ts:14-72`、`components/terminal/viz/theme.tsx:10-69` -- 无蓝 SSR fallback 与独立 Series Token。
- `components/terminal/panels/{dividends,financials,footprint,orderflow-chart}.tsx`、`components/terminal/viz/*` -- 数据 Series 不再借用 UI Primary。
- `app/globals-theme.test.ts`、`lib/{terminal-theme,tv-chart-presets}.test.ts`、`components/terminal/panels/tv-terminal.test.tsx` -- Cascade、Contrast、Preset 与 Widget 边界合同。
- `components/theme-selector.tsx:5-75` -- 只读主题切换/工作区持久化协议。

## Tasks & Acceptance

**Execution:**
- [x] `app/globals.css` -- 重映射 `.tv` Token、语义容器和独立 Series 色。
- [x] `app/terminal.css`、`app/backtest.css` -- Neutral selected/divider/chart/disabled Chrome。
- [x] `web-embed.module.css`、`public/tradingview-neutral.css` -- WEB 与 Widget Chrome 无蓝。
- [x] `presets.ts`、`tv-terminal.tsx` -- 标准 rising/falling、neutral preset、custom CSS。
- [x] Theme/Viz/Series consumers -- 分离 UI Primary 与数据 Series，并消除首帧蓝色 fallback。
- [x] 四组定向测试 -- 固化 Cascade、隔离、Contrast、Preset 与 Widget prop。

**Acceptance Criteria:**
- Given TradingView 主题，when 打开 Theme Menu，then Selected 行为透明底与浅色文字/图标，Hover/Focus 独立可辨且不出现蓝色。
- Given 行情更新，when 正负数据变化，then `#22ab94/#f23645` 只承担正负语义且文字/符号不变。
- Given 三主题循环切换并重载，then 彭博深浅 computed Token 与变更前一致，TV 持久化为 `tv`。
- Given TV终端，when Widget ready，then使用新 dark preset，locale 不反转 rising/falling。
- Given 实现完成，when 运行定向测试、现有测试和生产构建，then 全部通过。

## Spec Change Log
- 2026-08-24 user correction: “Selected 为中性灰”不符合目标；依据实际 TradingView 控件测量，将常驻 Selected 从灰底改为透明，灰色只保留给 Hover/Expanded。

## Review Triage Log
- Dismissed duplicate: Edge Case WEB Go finding 与 Blind Hunter 同一缺口，已由同一 TV-only Go override 关闭。
- Dismissed duplicate: 两个 Verification Gap reviewer 的 TV Terminal prop finding 指向同一边界，已由渲染组件测试关闭。

## Design Notes

Canvas/Base 用 `#0f0f0f`；Popup 用 `#1f1f1f`；Hover/Expanded 可用 `#2e2e2e`，但 Theme Menu Selected 常驻透明；`#4a4a4a` 只做强分隔。`#636363` 不承载关键小字号信息。

## Verification

**Commands:**
- `pnpm vitest run app/globals-theme.test.ts lib/tv-chart-presets.test.ts lib/terminal-theme.test.ts components/terminal/panels/tv-terminal.test.tsx`
- `pnpm test`
- `pnpm build`

**Manual checks:**
- 在实际 Edge 页面执行 TV→深色→浅色→TV；检查 Theme Menu selected/hover/focus、Shell、Panel、Chart、DOM/TAPE、WEB、TV终端并截图、读取 computed Token。

## Suggested Review Order

**Palette authority**

- Start with the isolated `.tv` token map and semantic containers.
  [`globals.css:137`](../../app/globals.css#L137)

- Confirm chart/widget dark presets use standard rising/falling semantics.
  [`presets.ts:39`](../../packages/tv-chart/src/theme/presets.ts#L39)

**Interactive chrome**

- Verify Theme Menu Selected is transparent and Hover remains a transient state layer.
  [`terminal.css:305`](../../app/terminal.css#L305)

- Review neutral selected, divider, chart, and disabled states.
  [`terminal.css:3700`](../../app/terminal.css#L3700)

- Check `/lab` brand, active chip, and topbar parity.
  [`backtest.css:811`](../../app/backtest.css#L811)

- Check WEB frame and Go action isolation.
  [`web-embed.module.css:100`](../../components/terminal/panels/web-embed.module.css#L100)

- Verify proprietary widget chrome receives the neutral stylesheet.
  [`tv-terminal.tsx:62`](../../components/terminal/panels/tv-terminal.tsx#L62)
  [`tradingview-neutral.css:1`](../../public/tradingview-neutral.css#L1)

**Series and first render**

- Confirm UI Primary is separated from data-series accent.
  [`terminal-theme.ts:28`](../../lib/terminal-theme.ts#L28)
  [`theme.tsx:27`](../../components/terminal/viz/theme.tsx#L27)

**Verification**

- Browser cascade, isolation, contrast, and no-blue contracts.
  [`globals-theme.test.ts:108`](../../app/globals-theme.test.ts#L108)

- Embedded widget prop boundary and chart preset contracts.
  [`tv-terminal.test.tsx:20`](../../components/terminal/panels/tv-terminal.test.tsx#L20)
  [`tv-chart-presets.test.ts:42`](../../lib/tv-chart-presets.test.ts#L42)
