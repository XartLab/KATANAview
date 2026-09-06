## Why

CERE-357 授权把官方 TradingView Widgets 目录接入 KATANAview 终端，覆盖首批候选（Symbol Info / Company Profile / Fundamental Data / Top Stories / Economic Calendar / Market Overview / 股票与加密热力图 / Ticker Tag / Mini Chart），作为整机现代化项目（父票 CERE-357）下的一个可独立交付的纵切片。仓内此前没有任何 TradingView 官方 widget 的复用封装，只有一个通用的三方逃生舱（`components/terminal/panels/web-embed.tsx`，纯 iframe URL 输入框，不带品种映射/主题/生命周期）——本片新增专用的官方 widget 宿主组件，不是替换它。

## What Changes

- 新增 `lib/tradingview-widgets/**`：品种映射（内部 `Quote.market/symbol` → TradingView 交易所限定符号，查不到显式返回 `null`，绝不猜测兜底）、明暗主题解析、iframe/Web Component 两种脚本加载工具（SSR 安全，client-only 副作用）、逐 widget 的官方配置目录（`widget-catalog.ts`，每个字段名都标注验证方式与置信度）。
- 新增 `components/terminal/tradingview-widgets/**`：两个共享宿主组件——`TvIframeWidget`（经典 iframe embed-widget 脚本）与 `TvWebComponentWidget`（`<tv-xxx>` 自定义元素）；统一 pending/embedded/error+重试状态机、有界渲染（固定高度）、品牌链接、SSR 期零网络副作用。
- 新增 10 个面板文件（`components/terminal/panels/tv-*.tsx`），每个导出自描述 `PanelSpec`，覆盖 Symbol Info / Company Profile / Fundamental Data / Top Stories / Economic Calendar / Market Overview / Stock Heatmap / Crypto Heatmap / Ticker Tag / Mini Chart。
- 最小接线：`components/terminal/panel-registry.tsx`（追加 10 个 import + 数组条目）、`components/terminal/panel-registry.test.ts`（golden 表按既有"补丁式追加"惯例扩容 51→61）、`components/terminal/command-bar.tsx`（把 10 个新面板类型分类进现有市场/资产/研究三个 Launchpad 分组）、`lib/workspace-template-catalog.test.ts`（同步计数断言）。
- 不新增依赖，不改动 `docs/research/tradingview-widgets/**`（catalog worker 所有），不改动 `packages/ofc`、`packages/tv-chart`、执行网关或账户/回放相关代码。

## Non-goals

- 不承诺"全部 iframe 面板都能驱动联动组"——本片只用官方文档记录的事件/属性（`symbol-url`、`tv-link-open`），且首批未实际接线跨面板品种联动的自动导航（详见 tasks.md 缺口记录）。
- 不用 TradingView widget 数据冒充执行价格、账户权益或回放时钟——所有面板显式标注 `TradingView · 外部`，与内部 fixture/回放/执行权威严格分离。
- 股票/加密热力图是市值涨跌树状图，不是订单簿流动性热力图，面板文案已显式区分。
- Company Profile 与 Ticker Tag 目前在浏览器实测中被 `tradingview-widget.com` 的 CDN 拒绝（见 tasks.md「已知缺口」），本片不为此发明未文档化的绕过方案，只提供诚实的失败态 + 重试。

## Capabilities

### New Capabilities

- `reuse-tradingview-widgets`：官方 TradingView Widgets 首批复用面板家族——品种映射、加载生命周期、10 个面板类型。

### Modified Capabilities

无。既有面板注册表推导机制（`lib/panel-spec.ts` 契约）未变，只是新增了符合该契约的面板文件。

## Impact

- `lib/tradingview-widgets/**`（新增）
- `components/terminal/tradingview-widgets/**`（新增）
- `components/terminal/panels/tv-*.tsx`、`tv-shared.tsx`（新增）
- `components/terminal/panel-registry.tsx`、`panel-registry.test.ts`、`command-bar.tsx`（最小接线）
- `lib/workspace-template-catalog.test.ts`（计数断言同步）
- `.scratch/tv-widget-integration/receipt.md`（交付回执）
