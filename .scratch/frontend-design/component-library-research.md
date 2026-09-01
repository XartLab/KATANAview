# KATANAview 组件库与布局库调研

日期：2026-09-01

## Decision

不引入一个大而全、带强视觉意见的 UI kit 来重写终端。采用分层策略：

1. **Base UI**：新建菜单、弹层、对话框、Tabs、Tooltip 等交互原语。它是无样式、可组合、tree-shakable 的 React 组件，应用保留现有 terminal token 和视觉语言。
2. **TanStack Table + TanStack Virtual**：继续用于 watchlist、screener、订单和逐笔数据。仓库已安装；它是 headless，焦点、ARIA、键盘导航仍由 KATANAview 明确实现。
3. **Lightweight Charts + 现有 orderflow renderer**：继续保留。图表与盘口渲染不是通用组件库应该接管的领域。
4. **FlexLayout**：作为后续终端壳层迁移目标，替代当前仅解决网格摆放的 RGL，实现 tabs、split、dock、maximize、popout 和移动端布局语义。本次首屏重排不同时引入，避免把视觉问题和布局引擎迁移绑在一个高风险改动中。

## 缝合原则

组件库不是全局皮肤，也不是一次性替换方案。每个库只拥有一个明确边界：

| Product surface | Library / existing code | Ownership |
|---|---|---|
| 菜单、弹层、Dialog、Tooltip | Base UI | 交互状态、focus、portal |
| 复杂 Combobox / Listbox / advanced keyboard semantics | React Aria（按需） | 仅在 Base UI 语义不足时使用，不与 Base UI 重叠 |
| 自选股、筛选、订单、逐笔表格 | TanStack Table + Virtual（已有） | 行列模型、虚拟化；KATANAview 负责交易密度与数据语义 |
| K 线、DOM、Footprint | Lightweight Charts + 现有 renderer（已有） | 图表和订单流绘制 |
| Tabs、split、dock、popout | FlexLayout（后续） | 工作区结构；不决定面板内部样式 |
| 颜色、间距、边框、状态色 | KATANAview token/CSS | 唯一视觉语言，不由组件库接管 |

因此“采用 Base UI”只代表采用一组行为原语，不代表全站 Base UI 化；React Aria 也只作为局部语义增强，不与 Base UI、TanStack 互相替代。

## Candidate matrix

| Candidate | Strength | Cost / risk | Decision |
|---|---|---|---|
| Base UI | 无样式、可组合、React/Next 兼容；适合把行为与 terminal 视觉分离 | 仍需自己定义 token、表格交互和数据密度 | Adopt for new primitives |
| React Aria | 无样式且有成熟的 focus/国际化/collection 语义 | API 面更宽；当前首屏不需要完整 collection 重写 | Alternative for advanced a11y |
| Radix Primitives | 稳定的无样式 primitives、`asChild`、focus 管理 | 与 Base UI 重叠；不解决 dock/layout/table | Do not add both |
| MUI X Data Grid | 内置行列虚拟化、键盘导航和较强表格无障碍 | 强 Material 视觉/主题模型；会与 terminal 风格及已有 Material Web 混用 | Not primary UI kit |
| AG Grid | 功能完整、虚拟化和企业表格能力强 | 重量、主题与授权/复杂度不适合当前只需 headless 表格 | Not needed |
| TanStack Table + Virtual | 仓库已有；headless、可精准控制交易数据密度 | 键盘/ARIA/视觉全部由应用负责 | Keep |
| FlexLayout | tabs、resizable split、dock、maximize、popout、mobile support、ARIA keyboard operation；MIT | 引入新的布局模型和状态迁移成本 | Follow-up shell migration |
| Material Web | 仓库已有 Web Components | 官方站标记 maintenance mode；自定义 terminal 视觉需要额外覆盖；跨 shadow DOM 输入交互较脆弱 | Keep temporarily, phase down |

## Why not a giant kit

KATANAview 的核心差异是行情、盘口、足迹和状态来源，而不是按钮形状。MUI X/AG Grid 会把表格能力和一套强视觉层绑定；Radix、Base UI、React Aria 都要求应用自己定义视觉，这更符合当前 token 化 terminal CSS，也避免再次制造“组件库风格 + TradingView 风格 + 调试标签”三套语言。

## Migration order

1. 先修首屏信息架构：图表/DOM/TAPE 首行，watchlist 下移；桌面不无谓换行；移动端单列。
2. 抽取 shared primitives：`CommandField`、`StatusBadge`、`PanelTabs`、`PanelMenu`，优先采用 Base UI 的行为层。
3. 统一数据表格的 focus/ARIA/virtualization contract；不改变行情数据来源和 provenance。
4. 在工作区持久化格式稳定后，再以 FlexLayout 替换 RGL；保留桌面 dock 与移动单列的明确模式，不让布局引擎决定产品语义。

## Official sources

- Base UI：<https://base-ui.com/react/overview/quick-start>
- Base UI composition：<https://base-ui.com/react/overview/composition>
- Base UI portal：<https://base-ui.com/react/overview/portal>
- React Aria：<https://react-aria.adobe.com/> 
- Radix Primitives：<https://www.radix-ui.com/primitives/docs/overview/introduction>
- TanStack Table：<https://tanstack.com/table/latest/docs/introduction>
- TanStack Virtual：<https://tanstack.com/virtual/latest/docs/introduction>
- MUI X virtualization：<https://mui.com/x/react-data-grid/virtualization/>
- MUI theming：<https://mui.com/material-ui/customization/theming/>
- AG Grid keyboard interaction：<https://www.ag-grid.com/angular-data-grid/keyboard-navigation/>
- FlexLayout README：<https://github.com/caplin/FlexLayout>
- Material Web status：<https://github.com/material-components/material-web>
