## Why

Web 端工作区模板目前是扁平、规模不一致的面板数组，缺少家族、主题、来源和筛选元数据，目录也无法证明所有布局都能由现有面板注册表安全渲染。现在需要先把 KATANAview 自有的 Web 工作区收敛为可维护、可校验的产品目录，让用户能从一致的设计语言中选择模板并可靠保存其选择，而不是复刻任何外部产品页面。

## What Changes

- 将 Web 工作区模板定义为八个产品家族：`market-monitor`、`capital-flow`、`momentum`、`review-auction`、`orderflow`、`research`、`quant-risk`、`multi-asset`。
- 只发布 18 个 KATANAview 自有模板：A股盯盘、盘中综合、全球指数、盘中资金动向、题材资金、连板天梯、涨停晋级、每日复盘、集合竞价、Crypto订单流、期货订单流、DOM Scalp、Footprint Focus、Liquidity Hunter、研究桌、题材雷达、回测实验室、多股对比；空白工作区保持为目录外的独立入口。
- 扩展 `WorkspaceTemplate`，要求每个模板声明 `family`、`theme`、`source`，并可声明初始 `containers` 与 `filters`；公开家族目录、扁平模板目录、空白模板和目录校验函数。
- 仅复用现有 42 个 `PanelType`/`PanelSpec`、`PanelInstance`、12 列 React Grid Layout 和现有 Material/terminal CSS tokens；不新增平行面板模型，不复制外部代码、素材、品牌、文案、色板或数据 API。
- 为模板目录增加确定性校验：家族和模板集合准确、ID 唯一、面板及容器引用完整、布局边界合法，并且每个布局项满足对应 `PANEL_META.minW/minH`。
- 将模板的 `templateId`、`templateFamily`、`theme`、`filters` 写入 Web `Workspace` 并随现有 localStorage 工作区存档一起水合和持久化。
- 将新建工作区菜单改为按八个家族浏览 18 个模板，保留空白工作区入口，并以 KATANAview 的 Material/terminal 令牌统一目录和激活工作区的视觉层级。
- 增加目录契约测试、Workspace 创建/持久化测试和真实浏览器验收场景，覆盖家族导航、模板实例化、布局、主题、筛选元数据与刷新恢复。
- 原生工作区 change 仅作为后续端口；本变更 Web-first，既不依赖原生实现，也不修改原生代码。

## Capabilities

### New Capabilities

- `web-workspace-template-catalog`: 定义八家族、18 个 curated KATANAview 模板、既有面板组合、目录校验及新建工作区的浏览器可见行为。
- `web-workspace-template-persistence`: 定义模板身份、家族、主题和筛选元数据在 Web Workspace 创建、水合及持久化中的行为。

### Modified Capabilities

- 无。

## Impact

- Web 模板领域模型与目录：`lib/workspace-templates.ts`、`lib/orderflowPresets.ts` 及对应定向测试。
- Web Workspace 模型、模板实例化和 localStorage：`components/terminal/dashboard.tsx`、`components/terminal/terminal.tsx`、`components/terminal/workspace-migration.ts` 及对应定向测试。
- Web 模板选择与视觉令牌：`components/terminal/workspace-tabs.tsx`、`app/terminal.css`、`app/globals.css`、`lib/terminal-theme.ts`、`components/theme-selector.tsx`。
- 依赖保持不变：继续使用 React、Next.js、Material Web、react-grid-layout 和现有面板注册表；不引入外部模板运行时、外部品牌资产或外部数据服务。
- `openspec/changes/unify-native-workspace-templates/` 不在本变更实施范围内，原生端后续仅移植已经稳定的领域契约与策展结果。
