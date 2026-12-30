# 0040 — 外部小组件只做参考：常驻标来源，不进联动、告警、纪律规则与 Agent 判断

**状态：** 已采纳 · **来源：** 用户 2026-10-23 提（「TradingView 的 widget 是现成的，能直接用就直接用」），#727 的实现决定。
编号：#727 写的是 0038，那时 0038、0039 已被占用，取下一个空号 0040。

> 2026-12-06 修订（#2746，TSP D13）：看板多了「网页」格，嵌任意 https 网页，同样只做参考；它读联动品种来填网址（第 3 条的例外），
> 应用与桌面壳的 CSP 不用放宽（三处都没有 CSP）。见文末「修订」。

## 背景

「看看市场」的参考类东西（热力图、筛选器、经济日历、新闻、品种的基本面）TradingView 都有现成的官方小组件：免费、带 TradingView 标识，
数据是 TradingView 的，不接受我们自己的数据（[TradingView 小组件](https://cn.tradingview.com/widget/)）。
自己从头做这些要数据源（#173、#466、#634、#636），短期接不上。目录里本来就有 ATAS「网页」一格（`web`），一直是未实装卡。

问题在于这些数不是我们的：不经数据集、不带 `asOf` / `availableAt`，Agent 读不到，0005（不画假数据）、0011（数只来自平台函数）、
0030（数据集契约）、0037（增强不替换、点得到的程序也能做）都管不到它们。它们只能看，不能拿来做判断。

## 决定

1. **只做参考。** 目录的 `web` 一格做成「外部小组件」面板：在格子里嵌一个 TradingView 官方小组件。
   内置 13 种（照小组件页的名字）：股票热力图、加密热力图、ETF 热力图、外汇交叉汇率、外汇热力图、筛选器、加密市场筛选器、
   经济日历、头条新闻、品种信息、公司简介、基本面、技术分析。设置里选一种。
2. **常驻标来源。** 面板头一直写「TradingView 数据 · 只做参考」，连得上连不上都在。
3. **不参与联动、告警、纪律规则、Agent 判断。** 面板没有联动组，不读别的面板的品种，也不往外发；品种类小组件用自己的 TradingView 代码。
   告警、纪律规则、Agent 的数据接口都不读它（小组件的数在别家的 iframe 里，本来也读不到）。
   面板本身的增删改照旧走 `controller.panelAction`（0003），Agent 能像别的面板一样摆它、换小组件，但拿不到里面的数。
4. **要联网。** 用 TradingView 的 iframe 格式：容器里放一个加载脚本（`s3.tradingview.com/external-embedding/embed-widget-*.js`），
   它把自己换成指向 `www.tradingview-widget.com` 的 iframe。脚本运行时从 TradingView 加载，**不进仓库**
   （AGENTS.md：不提交 TradingView 受许可限制的 vendor bundle）。连不上（脚本加载失败、浏览器离线）显示空态「连不上 TradingView」，不白屏；
   恢复联网自动重试，也能手点重试。
5. **配置是纯函数。** 每种小组件的配置（语言 `zh_CN`、深色主题、市场、能对上的颜色取我们的 token）由纯函数生成，单测逐项对 TradingView 认的参数名。
   参数名的出处写在 `src/panels/external-widget/external-widget-model.ts` 的注释里，文档与加载脚本都没写明的值标「待核对」。
6. **不嵌的。** 跑马灯、报价单、高级图表、迷你图不做成嵌入：它们要显示的是我们自己的行情和成交，由 #707 与自家图表负责。

## 后果与取舍

- 很快有了一批参考视图，不用等数据源；代价是这些视图跟工作台的其余部分是隔开的：不能联动、不能翻回原数、不能告警。
- 依赖 TradingView 的服务与条款：小组件改参数、改地址或下线，这个面板跟着坏，坏了只坏这一格（0037 原则 4）。
- 选 iframe 格式而不是 Web Component 格式：iframe 与我们的页面完全隔开（不进我们的 DOM 与样式，0037 原则 2 的「扩展不带自己的 CSS」不受影响），
  失败的边界清楚。Web Component 格式的参数只在文档的配置向导里，没有成文的参数表。
- 加载脚本到了、iframe 里的页面却打不开（只封了 `tradingview-widget.com`）时，格子里是 iframe 自己的错误页，面板识别不出来；来源行照样在。
- 桌面版把外链交给系统浏览器（0020），小组件里的链接点了会出应用。

## 不变量

- 面板头一定带「TradingView 数据 · 只做参考」（单测逐个小组件查，连得上与连不上两种状态都查）。
- TradingView 的脚本与资源不进仓库，只在运行时加载。
- 外部小组件的数不进数据集、告警、纪律规则与 Agent 的读取接口；面板没有联动组工具。
- 连不上时是空态，不是空白。

## 修订

### 2026-12-06：看板的「网页」格（#2746）

TSP 的看板能嵌任意网址（`frontend/src/components/dashboard/ExternalLinkWidget.tsx`，提交 51f09291 读），我们的外部小组件只能嵌 TradingView。
看板的组件库里加「网页」格（工具编号 `web-page`，`src/analysis/web-page.ts` 与 `src/panels/analysis/WebPageTile.tsx`），照本记录「只做参考」：

1. **只做参考不变。** 这一格没有数据集，告警、纪律规则与 Agent 的数据接口都读不到它（别家 iframe 里的东西本来也读不到）；
   格子的地址条常驻域名与「只做参考」，相当于面板头的来源行。格子的增删改与网址照旧走 `controller.panelAction`，Agent 能摆它、改网址。
2. **第 3 条的例外：读联动品种，只用来填网址。** 网址里可写 `{code}`、`{exchange}`、`{EXCHANGE}`，换成看板所在联动组的品种
   （A 股拼得出 sh600519、SH600519、600519.SH 三种写法）；格子不往联动组发任何东西，网页里点了什么也不回到工作台。
3. **只收 https。** 开发构建另收 `http://localhost` / `127.0.0.1` / `[::1]`；不收别的协议、带账号密码的、跟本应用同源的网址
   （同源页面配 `allow-same-origin` 等于没有 sandbox，照 TSP 的 `sanitizeExtUrl`）。不能嵌的写中文原因。
4. **sandbox 与头。** iframe 给 `allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox`，不给
   `allow-top-navigation`、`allow-modals`、`allow-downloads`；`referrerpolicy="no-referrer"`、`loading="lazy"`。对方的 X-Frame-Options 与
   CSP 的 frame-ancestors 照原样生效，不剥，桌面壳里也不绕（`scripts/frame-src-policy.test.ts` 查桌面壳不改写响应头）。
5. **拒嵌读不出来，出路常驻。** 对方拒嵌时浏览器照样触发 load，格子里是空白或错误页，读不到原因：地址条常驻带字的「在浏览器打开」；
   载入 10 秒（看板格子统一的超时，`tile-status.ts`）还没完给提示与重试；已知拒嵌的预设（上交所，2026-12-06 读到 frame-ancestors）直接给出路，不放 iframe。
6. **CSP。** 本记录写的时候查了页面（`index.html`）、网页版（`packages/service/src/site.ts`）、桌面壳（`packages/desktop/src/main.ts`）：三处都没有 CSP，
   frame-src 不设就是全放，所以不用「为这格放宽到 https:」。以后加 CSP，管框架的指令要收 `https:`（同一个测试查）；给应用加 CSP 要连本机服务的部件页一起想，另开票。

### 2026-12-29：加高级图表等 5 种（2026-12-30 用户确认）

用户 2026-12-29：「TradingView 那边好多功能和很多能力你也没有直接拿过来用啊，这样我们就可以减少开发了呀」。据此内置小组件加到 18 种：
高级图表、品种走势、市场总览、行情表、涨跌榜，改第 6 条里「高级图表不嵌」一项。这跟 2026-11-14「不嵌 TradingView 小组件，做自己的」
（decisions.md，#1884）相反；2026-12-30 问过用户，答「嵌，合进去」，以这次为准。

其余不变：只在「外部小组件」面板里，数据是 TradingView 的，不含持仓和下单，不替换主图，不进联动、告警、策略与下单，用户不打开就不向
TradingView 发请求。面板头的来源行链到 TradingView 官网。
