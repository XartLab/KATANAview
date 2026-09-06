# CERE-357 交付回执 — TradingView 官方 widget 首批复用

- Multica: CERE-357 / `01a06fea-b7d1-735c-902e-86ed50c7b9bc`（父票，本片不标记其为 done，只追加本回执）
- Base: `d9580a8cb2a569ec6198ba461e726ad2996808a3`（origin/main，已核对，无漂移）
- Head: `1753e657271ac4e872c3ac4f2a7e0a09ec2b484f`
- 分支/worktree: `cere-357-tv-widget-integration`
- OpenSpec: `openspec/changes/reuse-tradingview-widgets/`

## 交付了什么

首批 10 个 TradingView 官方 widget 面板，全部以自描述 `PanelSpec` 接入既有面板清单
（`panel-registry.tsx`，"加面板 = 写一个文件" 惯例，仅追加，不改渲染器逻辑）：

| 面板类型 | 名称 | 形态 | 状态 |
|---|---|---|---|
| `tvsymbolinfo` | Symbol Info | iframe | ✅ 浏览器实测渲染正确 |
| `tvfundamental` | Fundamental Data | iframe | ✅ |
| `tvnews` | Top Stories | iframe | ✅ |
| `tvcalendar` | Economic Calendar | iframe | ✅ |
| `tvmarketoverview` | Market Overview | iframe | ✅ |
| `tvstockheatmap` | Stock Heatmap | iframe | ✅ |
| `tvcryptoheatmap` | Crypto Coins Heatmap | iframe | ✅ |
| `tvminichart` | Mini Chart | iframe（官方标 Web Component，改走经过实测可用的 iframe，见缺口 2） | ✅ |
| `tvcompany` | Company Profile | Web Component | ⚠️ 本环境加载失败，见缺口 1 |
| `tvtickertag` | Ticker Tag | Web Component | ⚠️ 本环境加载失败，见缺口 1 |

共享基础设施（新文件，均为首次创建）：

- `lib/tradingview-widgets/{types,symbol-map,theme,script-loader,widget-catalog}.ts`
- `components/terminal/tradingview-widgets/{TvIframeWidget,TvWebComponentWidget,index,tv-widget-chrome.module.css}`
- `components/terminal/panels/tv-shared.tsx`（未覆盖品种的兜底展示）

最小接线（既有文件，仅追加）：

- `components/terminal/panel-registry.tsx`：+10 import / +10 数组条目
- `components/terminal/panel-registry.test.ts`：golden 表按既有惯例扩容 51→61
- `components/terminal/command-bar.tsx`：10 个新类型分入既有市场/资产/研究 Launchpad 分组
- `lib/workspace-template-catalog.test.ts`：同步计数断言

## 用了什么已存在的轮子（没有重复造）

- `lib/panel-spec.ts` 的 `PanelSpec` 自描述契约 + `panel-registry.tsx` 的推导机制——直接复用，
  没有绕过或新建平行的面板注册路径。
- `lib/terminal-theme.ts` 的 `terminal-theme-change` 事件约定——`useTvColorTheme` 复用同一套
  主题切换通知机制，不新造事件总线。
- `components/terminal/panel-shell.tsx` 的 `PanelShell`（标题/关闭/状态徽章）——所有 10 个面板
  沿用，没有自建面板外壳。
- 保留既有的通用三方 iframe 逃生舱 `components/terminal/panels/web-embed.tsx` 不变，本片是专用
  官方 widget 封装，不是替代品，也没有删减其功能。
- 未新增任何 npm 依赖。

## 品种映射与联动边界

`lib/tradingview-widgets/symbol-map.ts` 把内部 `Quote.market/symbol` 映射到 TradingView
交易所限定符号（如 `AAPL@NASDAQ → NASDAQ:AAPL`，`0700.HK@HKEX → HKEX:0700`）；
查不到就返回 `null`，面板显式渲染"没有已知的 TradingView 交易所映射"，绝不猜测兜底选错标的
（对照仓内 30+ 支样例品种验证，测试见 `symbol-map.test.ts`）。加密永续（PERP）走
best-effort 假设映射（`assumedVenue: true`，假设挂在 Binance 现货），不是权威口径，不用于
执行或账户语义。

10 个面板都是"外部参考视图"：数据来自 TradingView 官方 widget（延迟/免费层数据，见 FAQ 调查），
不冒充本终端的实时行情连接、回放时钟、账户权益或执行价格；每个面板头部状态徽章固定显示
`TradingView · 外部`，widget 内部还带官方品牌链接。跨面板品种联动（点击换标的）本片未接线——
首批 widget 都是"展示当前品种"型，没有需要联动的多品种交互场景（`TvWebComponentWidget` 已提供
`tv-link-open` 拦截能力供后续接，见 tasks.md 缺口 4）。

## 官方文档验证方法（避免编造 tag/attribute）

`widget-docs` 站点是 JS 渲染 SPA，静态抓取拿不到配置生成器字段名。改用两条一手证据：

1. 直接下载官方自己的配置向导 bundle（`.../widget-wizard-wc/widget-configs/<slug>.js`，
   gzip，需 `curl --compressed`），逐一核对字段名是否真的出现在里面。
2. 真实浏览器（`gstack browse` headless Chromium）在本地跑起来的终端里实际添加面板，用
   `network` 命令抓 TradingView 自己发出的请求，核对查询参数/URL fragment 和我们发的配置
   是否一致——这一步直接证伪了两个假设（见下方"过程中发现的问题"）。

## 测试

```
pnpm exec vitest run
```
→ 2534 tests passed, 0 failed（含新增：`lib/tradingview-widgets/symbol-map.test.ts` 5 条，
`lib/tradingview-widgets/script-loader.test.ts` 8 条，
`components/terminal/panels/tv-symbol-info.test.tsx` 5 条，
`components/terminal/panels/tv-ticker-tag.test.tsx` 2 条；
另修正两处因面板数量变化而需要同步的既有 golden 计数断言
`lib/workspace-template-catalog.test.ts`、`components/terminal/command-bar.test.ts`）。

```
pnpm build
```
→ `tsc --noEmit` 与 `next build` 均通过，Compiled successfully，无类型错误。
（`sync-tv-vendor.mjs` 的 vendor 缺失警告是仓库既有状态，与本片无关，不阻塞。）

## 浏览器实测证据（真实终端入口，非 mock）

`pnpm dev` @ `http://localhost:3001/`（根路由即终端主界面），通过 GO bar 命令逐一添加全部
10 个面板类型（`TVSYM/TVCO/TVFUND/TVNEWS/TVCAL/TVMKT/TVHEAT/TVCRYPTO/TVTAG/TVMINI`）：

- **8 个 iframe 面板全部渲染出真实 TradingView 内容**：`network` 命令确认真实请求命中
  `s3.tradingview.com/external-embedding/embed-widget-*.js`（200）与
  `www.tradingview-widget.com/embed-widget/*/`（200），Symbol Info 面板截图显示真实
  "APPLE INC · Nasdaq Stock Market"、价格、涨跌幅、市场开闭状态和 TradingView logo。
- **主题切换**：触发应用真实的 `terminal-theme-change` 事件后，iframe 以新 `colorTheme`
  重新挂载（实测 src 里 `colorTheme` 从 `dark` 变为 `light`）。
- **resize**（`viewport 1440x900`）：无新增错误。
- **关闭/重开（unmount/remount）**：面板 DOM 计数 10→9→10，无 `NotFoundError`，无脚本重复。
- **未覆盖品种**：`symbol-map.test.ts` 覆盖了这条路径；浏览器里对当前默认品种集合未触发
  （默认品种集合里没有 BSE 品种被选中过），单测已充分覆盖该分支。
- **2 个 Web Component 面板**：确认落入 error+重试 UI（非崩溃、非空白卡死），见下方缺口。

## 过程中发现并修复的真实 bug（不是理论推测）

1. **outerHTML 替换坑**：TradingView 经典 iframe 脚本不是把 iframe append 进
   `.tradingview-widget-container__widget` 子节点里，而是直接用 outerHTML 把整个节点换掉。
   最初实现让 React 通过 ref 管理这个节点，导致组件卸载时对着"已被外部脚本换掉的幽灵节点"调用
   `removeChild` 而抛错。修复：这一整棵子树完全不进 JSX，只用纯 DOM API 构建/清理
   （`mountIframeWidgetScript`），React 侧永远只持有一个空的外层 div。
   `script-loader.test.ts` 补了用真实 outerHTML 替换模拟这个坑的回归测试。
2. **CSS class 名字漏配**：第一版 widget host div 没有加官方要求的字面量 class
   `tradingview-widget-container__widget`（只有自己的 CSS Module class），导致 TradingView
   脚本找不到注入目标，widget 完全空白（无报错，纯静默失败）——浏览器截图对比前后状态确认。

## 已知缺口（诚实记录）

1. **Company Profile / Ticker Tag（Web Component）在本环境浏览器实测里加载失败**：
   `www.tradingview-widget.com/w/en/tv-*.js` 被该 CDN（BunnyCDN）用 403 拒绝，浏览器侧表现为
   CORS 报错；`curl` 换各种 Referer 测试同样 403。这两个 widget 官方配置向导 bundle 里完全
   没有 `embed-widget-` 引用，没有 iframe 兜底可切，因此保留 Web Component 路径 +
   已验证生效的失败/重试 UI。**上线前必须从注册域名 + 非 headless 浏览器复测**，确认是否为
   环境限定问题（本地开发域名/headless UA 被反爬策略挡）而非官方彻底停用该分发渠道。
2. **Mini Chart 改走经典 iframe（脚本名 `mini-symbol-overview`），未用官方标注的 Web Component
   形态**：同一 CDN 问题导致 `tv-mini-chart.js` 同样加载失败；iframe 版本经浏览器实测可用。
3. Top Stories 的 feedMode（symbol/market/all_symbols）切换未做设置项，固定 `symbol`。
4. `tv-link-open` 事件拦截能力已在共享组件里提供，但本片没有任何面板需要跨品种联动场景，
   因此未实际接线到联动组切换。
5. 加密永续品种映射是 best-effort 假设（Binance 现货），非权威口径。
6. 北交所（BSE）等 TradingView 未覆盖的市场，面板显式提示不支持，不猜测兜底。
7. `docs/research/tradingview-widgets/**` 完整目录评估由另一独立 Sonnet agent 负责——本片
   未等待其产出、也未改动该目录。

## Multica 更新阻塞（记录事实，未编造）

按任务要求应向 CERE-357（`01a06fea-b7d1-735c-902e-86ed50c7b9bc`）追加本回执评论并把状态设为
`in_review`，但本次执行期间 Multica 自托管服务器（`http://100.80.110.105:3010`）不可达：

```
$ curl -s -o /dev/null -w "%{http_code}" --max-time 5 http://100.80.110.105:3010
000   # 连接超时，非鉴权/4xx/5xx
$ ~/.multica/bin/multica issue get 01a06fea-b7d1-735c-902e-86ed50c7b9bc
Could not reach the Multica server. Check your network connection.
```

`multica --version` 正常（0.4.39，二进制存在且可执行），说明是网络层不可达（本 worktree/会话
未接入 NetBird mesh 或类似路由问题），不是凭据或 CLI 本身的问题——按 fleet-ops 边界，网络基建
故障不在本片范围内自行修复。**本回执文件与 git 提交是本次交付的权威记录；一旦 Multica 网络恢复，
需要把本文件内容追加为 CERE-357 的评论，并将状态设为 `in_review`（不得设为 `done`——那是负责人
的判断）。**

## 命令记录

```
git rev-parse origin/main            # d9580a8cb2a569ec6198ba461e726ad2996808a3（核对 base 无漂移）
pnpm exec vitest run                 # 2534 passed / 0 failed
pnpm build                           # tsc --noEmit + next build 均通过
pnpm dev                             # localhost:3001，浏览器实测（见上）
```
