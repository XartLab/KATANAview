# 搬来的 TradingView 内置指标

这里的源码搬自 [lightweight-charts-indicators](https://github.com/deepentropy/lightweight-charts-indicators)
v0.30.0（提交 `33efa6f`，2026-12-16），MIT 许可证，Copyright (c) 2025 Odyssée，全文见同目录的 [LICENSE](LICENSE)。
每个文件开头写 `SPDX-License-Identifier: MIT` 和上游路径。它们的运行库是 `oakscriptjs`（MIT，同一作者），版本跟上游这一版要的一致（0.29）。

搬了什么：`src/standard/`（TradingView 内置指标 118 个）、`src/candlestick-port/`（K 线形态 44 个和「全部 K 线形态」）、
它们从 `src/` 根上引用到的公共文件（`chart-context.ts`、`live-run.ts`、`packed-series.ts`、`other-symbol.ts`、`alert-states.ts`、`anchor-period.ts`、`bar-time.ts`、`lower-tf-volume.ts`、`types.ts`）。没搬：社区指标、上游的画法（`render/`）、上游的总注册表（`index.ts`）。

本地改动（只这些，别的保持原样，方便以后对着上游升级）：

- 统一用仓库的 Oxfmt 格式化过（无分号、单引号、行宽 120）。
- `standard/ultimate-oscillator.ts`：返回类型原来写的是 `ReturnType<typeof import('../index.js').SMA.calculate>`，上游的总注册表没搬，改成 `IndicatorResult`。
- `live-run.ts`、`standard/lsma.ts`、`standard/median.ts`：构造函数的参数属性改写成字段赋值（本仓库开着 `erasableSyntaxOnly`）。

怎么接进图表：`../adapter.ts` 把上游的输出译成我们的指标输出，`../catalog.ts` 是中文名与分类，`../index.ts` 定哪些注册
（我们自己已经有的不重复注册）。

升级：上游新版本要的 `oakscriptjs` 版本装上后，按上面的范围整目录重新搬一遍，补上 SPDX 头、重做上面的本地改动，
再跑 `pnpm test`。这个目录不查死代码（`knip.json` 的 `ignore`）、不做 lint（`vite.config.ts` 的 `lint.ignorePatterns`），许可证检查认 MIT（`scripts/check-license.mjs` 的 `VENDORED`）。
