## Why

KATANAview 当前的终端体验运行在 Next.js/React/TypeScript、Material Web 与 `react-grid-layout` 之上。产品已经具备金融终端所需的工作区、Dock 面板、订单流、行情表格、回放与快捷键语义，但浏览器 DOM/CSS 不是这些高频交互和高密度数据视图的最终运行内核。现在将视觉语言与领域语义固定下来，并把主客户端内核切换到 Rust + GPUI + `gpui-component`，可以在不牺牲 KATANAview 既有产品风格的前提下获得原生桌面渲染、虚拟化表格/列表、Dock 状态机和统一的高性能交互基础。

这是一项完整的运行时切换，不是重做一个相似产品：KATANAview 的视觉规范、面板契约、工作区语义、GO Bar、联动组、PAPER 风控锁、回放和数据协议必须保持可验证的一致性；最终主客户端不再依赖 Next/React 作为主运行时，TV Terminal/Web Embed 仅允许经过矩阵审查的隔离 browser-bound WebView 兼容边界。

## What Changes

- 新增 Rust workspace 与 GPUI 原生桌面应用入口，使用 `gpui-component` 提供组件行为、Dock、Tab、虚拟表格、虚拟列表、主题和窗口基础设施。
- 新增 KATANAview 自有 Rust 视觉层，将现有 CSS/Material Web 的颜色、字体、密度、边框、间距、主题和交互状态固化为主题 token；不得以 `gpui-component` 默认主题替换 KATANAview 视觉语言。
- 将 `PanelSpec`、`PanelInstance`、`Workspace`、容器布局、A/B/C/D 联动组、GO Bar 命令、Hotkey、Replay 和 RiskGate 迁移为 Rust 领域模型与状态机。
- 将现有终端 Shell、工作区 Dock、面板注册表、数据表格、行情面板、订单流面板、回测面板和设置/状态交互迁移为 GPUI View/Entity/Render 实现。
- 将 `lib/` 中仍属于前端运行时的行情、回放、订单流、持久化、命令与风险逻辑迁移到 Rust；保留既有服务 API 契约，使 Rust 客户端可以直接消费行情和 `vbt-service`。
- 将 Footprint、Liquidity Heatmap、Orderflow、Chart 等高频绘制路径迁移为 GPUI/Rust 绘制实现，并保持现有视觉语义。
- **BREAKING**：主客户端不再通过 Next.js/React/TypeScript/DOM 启动；完成切换后以 Rust GPUI 桌面应用作为唯一主 UI 与主状态运行时。
- **BREAKING**：移除主客户端对 Material Web、`react-grid-layout`、`@katana/ofc` TypeScript runtime 和主 Shell 的 JavaScript 依赖；`TV_TERMINAL_SPEC`/`WEB_EMBED_SPEC` 若使用受控 WebView，仅限对应 browser-bound 面板，不得成为主客户端运行时或主数据流；旧前端仅在迁移期间作为视觉/行为基线。
- 建立 Rust 单元测试、领域状态机测试、契约测试和视觉基线验收，确保迁移不是只完成编译而丢失现有行为。

## Capabilities

### New Capabilities

- `desktop-shell`: Rust/GPUI 原生窗口、应用启动、全局主题、主 Shell、Dock、工作区 Tab、状态栏与持久化布局。
- `terminal-domain`: 面板契约与注册表、PanelInstance、Workspace、容器、联动组、GO Bar 命令、Hotkey、Replay 和 RiskGate 的 Rust 领域模型。
- `terminal-panels`: Watchlist、Chart、Order Book、Tape、Footprint、Liquidity Heatmap、Screener、资讯、交易/风险、回测与可视化面板的 GPUI 实现。
- `market-data-contracts`: Fixture、kd-feed、Replay、实时行情、TDX/Sina/Binance 适配器以及 `vbt-service` 客户端在 Rust 侧的统一数据契约。
- `katana-visual-system`: 从现有前端提取并复刻的颜色、字体、密度、间距、边框、状态、主题和面板视觉规范。
- `native-cutover`: 主客户端从 Next/React/TypeScript 运行时切换到 Rust GPUI，并完成旧前端入口与运行时依赖的移除。

### Modified Capabilities

无。当前 `openspec/specs/` 没有可修改的既有能力规格；本变更创建新的能力规格。

## Impact

- 影响现有前端入口：`app/`、`components/`、`lib/`、`packages/tv-chart`、`packages/ofc`、Next 配置与 pnpm workspace。
- 新增 Rust/Cargo workspace、GPUI、`gpui-base`、`gpui-component` 及平台构建依赖，目标平台至少覆盖 Windows，并保留跨平台设计空间。
- 现有 `vbt-service`、TDX/Sina/Binance 及相关 API 契约作为数据服务边界保留；Rust 客户端替换当前 TypeScript 客户端。
- 需要把现有 CSS、Material Web 主题、组件状态和终端布局转化为 Rust Theme/Style/Render 层，而不是直接复用 CSS。
- 需要为图表、Footprint、Heatmap、Orderflow 建立 Rust 高性能绘制路径，并对现有视觉基线做对照验证。
- 最终发行物从浏览器 Web 应用转为 Rust 原生桌面应用；构建、打包、自动更新、窗口行为和平台测试均纳入迁移范围。
