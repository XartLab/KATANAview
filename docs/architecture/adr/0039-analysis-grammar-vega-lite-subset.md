# 0039 — 分析组件加一套语法：Vega-Lite 子集的变换与图，Agent 可以写声明式表达式

**状态：** 试行，MVP 后复核 · **来源：** 2026-10-26，用户定方向（#1016 父规格）；先做 #1026 这条竖切，拿真需求试过再定 #1017–#1025 哪些照做、哪些改。
**修订：** [0011](./0011-analysis-components-are-a2ui.md) 的「渲染只用我们的 UI 件」「v0 不执行 Agent 写的代码」两条（其余照旧）。

## 背景

分析组件的积木是一份固定菜单：8 个视图、11 个平台函数，函数各回各的形状。稍超出预设的需求（散点、热力格、按星期几分组的胜率、仓位计算器）做不出来，
每多一种就要我们加视图、加函数、走一遍开发。Agent 只能拼我们给的几块。根子是积木不是一套能组合的语法。

候选（2026-10-26 查 npm）：

| 候选 | 许可证 | 取舍 |
|---|---|---|
| vega 6.4.0 + vega-lite 6.5.0 + vega-interpreter 2.3.2 | BSD-3-Clause | JSON 规格，Agent 写得最熟；表达式有不用 eval 的解释器；数据流增量；一套语法同时管变换和图 |
| @observablehq/plot 0.6.17 | ISC | JS API，不是 JSON 规格，函数式选项 Agent 交不出来；渲染是 SVG |
| arquero 8.0.3 | BSD-3-Clause | 表达式靠生成 JS 函数，等于 eval |
| @finos/perspective 3.8.0 | Apache-2.0 | 增量计算最强，但 wasm 体积以 MB 计，没有图形语法 |

## 决定

- **语法用 Vega-Lite 的子集。** 变换（`transform` 函数）和图（`Plot` 组件）都是它；输入控件把值写到 `/params/<名字>`，函数参数、变换表达式、`Plot` 的 `params` 都能读。
- **Agent 可以写声明式表达式**：Vega 表达式，只经 `vega-interpreter` 求值，函数按白名单放行（数学、字符串、日期、`if`），没有 `eval`，碰不到网络与 DOM。它算的是平台函数给的数。
- **数据仍然只从平台函数进来。** `Plot` 的规格里写死的数据（`data.values`、`data.url`、`data.sequence`、`datasets`）、`image` 标记、`href`、`usermeta`、外部加载器、`config` 一律拒绝；`Plot` 的 `data` 把规格里的 `data.name` 映射到平台函数的输出。
- **渲染**：图形用 Vega 的 canvas 渲染器，主题由我们 token 生成的 Vega `config`，随主题切换；其余组件仍用我们的 UI 件。
- **体积**：vega + vega-lite + vega-interpreter 约 268 KB gzip（2026-10-26 尖刺），放进分析组件那个按需加载的块，不进首屏。
- **不变量改写为：数据只从平台函数进；Agent 写的只能是结构、参数和白名单内的声明式表达式；没有下单动作；不执行 Agent 写的命令式代码。**

## MVP 做哪些，不做哪些

做：`transform`（filter、calculate、aggregate、window、bin、timeUnit、fold、pivot）、`field`、`Plot`、`NumberInput`、`Select`、三个内置示例工具。
不做：统一数据形状（#1017）、多品种多周期 bars（#1022）、流函数（#1023）、选择写回与联动筛选（#1021）、性能预算进门禁（#1024）、给 Agent 的完整说明与自动纠错（#1025）。
现有函数的返回形状不动。

## 后果与取舍

- Vega 图的观感靠主题配置贴近控制台样式；大版本升级可能改行为，靠金样例兜底，版本钉死。
- 表达式白名单是我们自己的一层：词法上挡住白名单外的函数调用，解释器再兜一道（它只认 Vega 的表达式文法）。
- 试行：MVP 后拿真需求复核，复核时更新这条的状态。
