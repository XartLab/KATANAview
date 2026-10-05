# 决策记录

只记用户确认过的决定。每条写日期与来源。

## 2026-10-05 · 模块拆分与图表系统单独开项目（用户确认，暂不执行）

- 工作区：总览 / Desk / Lab / 组合 / 运行中心不做成固定标签，改成「新建工作区」时可选的模板；蓝图的「工作区 × 台面 × 面板」表就是模板目录。
- 仓库：先一个仓库多个包，以后哪块需要单独维护再挂出去。预定包名 `@katanaview/chart`（图表系统：引擎 + 工具条 / 图例 / 设置 / 指标库 / 绘图 / 品种搜索）、`@katanaview/ui`（组件库：tokens、基础件、自有件）、`@katanaview/market`（品种目录、交易所、搜索词）；应用放 `apps/console`。
- 第一个单独开的项目是图表系统，定位为 OpenAlice 的衍生项目。功能大体对齐 TradingView 与 Vela（LuxAlgo），不逐项严格对齐。做成可直接用的模板，别人在配置上定制（参照 TradingView Charting Library 的 disabled_features / enabled_features / overrides / studies_overrides / 主题 / 存取状态）。
- 协议：图表库与组件库用 AGPL-3.0，按第 7(b) 条附加署名要求（保留版权声明，在「关于 / 法律声明」写明来源；不要求图上水印）。
- 不着急开：现在只记下这件事，等用户说开再动。

## 2026-10-06 · 图表先补全，第一个数据源用加密货币公开行情（用户确认）

- 图表包从第一行起按独立包写（`packages/chart`），市场目录与数据源在 `packages/market`；仍在本仓库，暂不单独挂出去。
- 第一个数据源：币安公开行情（现货走 data-api.binance.vision，U 本位永续走 fapi），只读、不需要账号；在「连接」里开关。
- 顺序（Claude 提议，用户未逐条确认）：引擎 + 真实数据 → 技术指标与副图 → 常用绘图 → 订单流（从 KATANAview 的 ofc 移植）→ 告警、回放、对比、多图同步。
- KATANAview 里 TapeDelta 的闭源引擎、逆向脚本与依赖删除（分支 chore/remove-tapedelta）；仓库公开前清理 git 历史。
