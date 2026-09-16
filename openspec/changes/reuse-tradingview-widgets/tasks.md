## 1. Shared infrastructure (`lib/tradingview-widgets/**`)

- [x] 1.1 品种映射 `mapQuoteToTvSymbol`：NASDAQ/NYSE 直通，HKEX/SSE/SZSE 剥离内部后缀，PERP 仅 USDT 计价映射到显式标注 `assumedVenue` 的 Binance 现货对，其余市场（如 BSE 北交所）显式返回 `null`，不猜测兜底。
- [x] 1.2 主题解析 `resolveTvColorTheme`/`useTvColorTheme`：复用既有 `terminal-theme-change` 事件约定，`dark`/`tv` 两个终端主题都映射到 TradingView 的 `dark`。
- [x] 1.3 脚本加载 `mountIframeWidgetScript`：纯 DOM API 搭建官方 `tradingview-widget-container` / `__widget` / `tradingview-widget-copyright` / `script` 结构；`ensureWebComponentDefined`：按 scriptSrc 全局去重 + `customElements.whenDefined` 等待，失败可重试。
- [x] 1.4 `widget-catalog.ts`：10 个 widget 的脚本地址/字段名，逐条标注验证方式（见下方"验证方法"）。

## 2. Shared host components (`components/terminal/tradingview-widgets/**`)

- [x] 2.1 `TvIframeWidget`：pending/embedded/error 三态 + 重试按钮；有界高度；SSR 期不触发任何 DOM/网络副作用（`useEffect` 内才 mount）。
- [x] 2.2 `TvWebComponentWidget`：同状态机；`tv-link-open` 事件拦截能力（仅在调用方显式传入 `onLinkOpen` 时启用，未接线到跨面板品种联动——首批范围内没有必要，见「已知缺口」）。

## 3. Panels (10 个，`components/terminal/panels/tv-*.tsx`)

- [x] 3.1 Symbol Info（`tvsymbolinfo`，iframe）
- [x] 3.2 Company Profile（`tvcompany`，Web Component）
- [x] 3.3 Fundamental Data（`tvfundamental`，iframe）
- [x] 3.4 Top Stories（`tvnews`，iframe，`feedMode: 'symbol'` 固定，切换设置项本片未做）
- [x] 3.5 Economic Calendar（`tvcalendar`，iframe，全局单例）
- [x] 3.6 Market Overview（`tvmarketoverview`，iframe，全局单例，默认三个 tab：指数/美股/外汇）
- [x] 3.7 Stock Heatmap（`tvstockheatmap`，iframe，全局单例）
- [x] 3.8 Crypto Coins Heatmap（`tvcryptoheatmap`，iframe，全局单例）
- [x] 3.9 Ticker Tag（`tvtickertag`，Web Component）
- [x] 3.10 Mini Chart（`tvminichart`，**iframe**——官方文档标为 Web Component，但见「已知缺口」）
- [x] 3.11 未覆盖品种（`mapQuoteToTvSymbol` 返回 `null`）时，全部 quote-bound 面板显式展示"没有已知的 TradingView 交易所映射"，不渲染任何 widget。

## 4. Integration glue（最小接线，既有文件）

- [x] 4.1 `panel-registry.tsx`：追加 10 个 import + `PANEL_SPECS` 数组条目。
- [x] 4.2 `panel-registry.test.ts`：golden 表按既有"issue #N 补丁式追加"惯例扩容——`PANEL_SPECS.length` 51→61，`GOLDEN_PANEL_TYPES`/`GOLDEN_COMMAND_PANELS`/`EXPECTED_SINGLETON_TYPES` 同步追加。
- [x] 4.3 `command-bar.tsx`：10 个新面板类型分类进「市场」（市场概览/热力图/标签/迷你图）、「资产」（品种速览/公司概况/基本面）、「研究」（新闻/财经日历）三个既有 Launchpad 分组。
- [x] 4.4 `lib/workspace-template-catalog.test.ts`：同步 `PANEL_SPECS` 计数断言（51→61）。

## 验证方法（widget-catalog.ts 字段名怎么核实的）

官方 `widget-docs` 站点是 JS 渲染的 SPA，静态抓取拿不到配置生成器的字段名；改用两条一手证据：

1. 直接下载官方自己的配置向导 bundle
   `https://www.tradingview.com/widget-docs/widget-wizard-wc/widget-configs/<slug>.js`
   （gzip，需要 `curl --compressed`），在其中检索字段名逐一核对是否真的出现。
2. 用真实浏览器（`browse` headless Chromium）在本地终端里实际添加面板，用 `network` 命令抓取
   TradingView 自己发出的请求，核对查询参数/URL fragment 里的字段名和取值是否和我们发的一致。

Symbol Info / Fundamental Data / Top Stories / Economic Calendar / Market Overview / Stock Heatmap /
Crypto Coins Heatmap 的字段名两条证据都命中（bundle 检索 + 浏览器网络请求回放）。

## 已知缺口（诚实记录，不是待办清单凑数）

1. **Company Profile / Ticker Tag（Web Component）在本环境浏览器实测里加载失败**：
   `<script type="module" src="https://www.tradingview-widget.com/w/en/tv-*.js">` 被该 CDN
   （BunnyCDN）返回 403，浏览器侧表现为 CORS 报错（`curl` 用各种 Referer 测试同样 403，
   疑似域名白名单或反爬策略，不确定是不是仅在非生产域名/headless 环境触发）。这两个 widget
   的官方配置向导 bundle 里完全没有 `embed-widget-` 引用，没有 iframe 兜底可切换，因此保留
   Web Component 路径 + 明确的失败/重试 UI（已用真实浏览器验证会正确进入 error 态，不会卡死
   或崩溃）。**上线前必须从注册过的正式域名 + 非 headless 浏览器复测**，确认是否是环境限定问题。
2. **Mini Chart 改走 iframe 而非官方标注的 Web Component**：`tv-mini-chart.js` 同样被上述 CDN
   拒绝；改用其经典 iframe 版本，脚本名是历史命名 `mini-symbol-overview`（不是 `mini-chart`），
   实测 200 且能正确渲染（浏览器截图证据见 receipt）。
3. **Top Stories 的 feedMode 切换（symbol/market/all_symbols）未做设置项**，固定 `symbol`；
   如需切换需要走 `FieldSpec` + `SettingsPopover`（仓内已有该机制，本片未接）。
4. **`tv-link-open` 自定义链接事件未接线到跨面板品种联动**：首批 Web Component 都是单品种展示
   widget（点击自身链接跳到 TradingView 官方页），没有"点击换标的"的场景，因此
   `TvWebComponentWidget` 提供了拦截能力但没有面板实际传入 `onLinkOpen`。
5. **加密永续品种映射是 best-effort 假设**（`assumedVenue: true`，假设挂在 Binance 现货），
   不是任何品种的权威交易所口径。
6. **北交所（BSE）等 TradingView 未覆盖的市场**：`mapQuoteToTvSymbol` 显式返回 `null`，
   面板渲染"没有已知的 TradingView 交易所映射"，不猜测兜底到别的品种。

## Verification Evidence

- `pnpm exec vitest run` — 全量 2534 tests passed（含新增 lib/tradingview-widgets 与
  components/terminal/panels/tv-* 的 20 个聚焦测试：symbol-map 5、script-loader 8、
  tv-symbol-info 5、tv-ticker-tag 2）。
- `pnpm build` — `tsc --noEmit` 与 `next build` 均编译通过，无类型错误。
- 浏览器实测（`gstack browse` headless Chromium，`pnpm dev` @ localhost:3001，真实终端入口，
  非 mock）：
  - 10 个面板全部通过 GO bar 命令（TVSYM/TVCO/TVFUND/TVNEWS/TVCAL/TVMKT/TVHEAT/TVCRYPTO/
    TVTAG/TVMINI）添加成功；8 个 iframe 面板全部渲染出真实 TradingView iframe（`network`
    命令确认真实请求到 `s3.tradingview.com` 与 `www.tradingview-widget.com` 且 200/内容正确，
    含公司 logo、真实（延迟）报价）；2 个 Web Component 面板正确落入 error+重试态（非崩溃）。
  - 主题切换：触发 `terminal-theme-change` 事件后，iframe widget 以新 `colorTheme` 重新挂载
    （src 里的 `colorTheme` 从 `dark` 变成 `light`，实测确认）。
  - resize（`viewport 1440x900`）后无新增错误。
  - 关闭面板 tab → DOM 节点数从 10 降到 9，无 `NotFoundError`；重新用 GO bar 命令添加同一
    面板 → 回到 10，无脚本重复、无崩溃（验证了 outerHTML-replacement 坑的修复，见下）。
  - 过程中定位并修复一个真实 bug：TradingView 经典 iframe 脚本会把
    `.tradingview-widget-container__widget` 整个节点 outerHTML 替换成 `<iframe>`——如果这层
    交给 React 通过 ref 管理，后续卸载会对着已被换掉的"幽灵节点"调用
    `removeChild` 而抛错。修复：这一整棵子树完全不进 JSX，只用纯 DOM API 构建/清理，
    `lib/tradingview-widgets/script-loader.test.ts` 里补了一条用真实 outerHTML 替换模拟这个
    坑的回归测试。

## Deferred / 显式排除（不在本片范围）

- Top Stories feedMode 设置项、跨面板品种联动接线（见「已知缺口」3、4）。
- 从注册域名 + 非 headless 浏览器复测 Web Component 三个 widget（见「已知缺口」1）。
- `docs/research/tradingview-widgets/**` 目录下的完整目录评估——由另一独立 Sonnet agent 负责，
  本片未等待其产出、也未改动该目录。
