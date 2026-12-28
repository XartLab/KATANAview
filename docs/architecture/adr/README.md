# 架构决策记录

这里记的是应用**为什么**是这个形状。每条记录一个架构决定：背景、决定、取舍，以及这个决定留下的**不变量**。
用户确认过的决定按时间记在 [decisions.md](../../decisions.md)；其中架构上的决定再在这里写成一条记录。图表引擎的决策记录在
[packages/chart/docs/architecture/adr](../../../packages/chart/docs/architecture/adr/README.md)。

格式照 Vela 的 ADR。

## 约定

- **编号**：四位数字补零、只增不减，编号不重用，被取代的记录也不删。
- **文件名**：`NNNN-short-kebab-title.md`，标题写成决定本身。
- **结构**：标题、状态与来源、背景、决定、后果与取舍、不变量。
- **状态**可以是 `提议中`、`试行`、`已采纳`、`被 NNNN 取代`、`已废弃`。局部修订留在原条开头，点名条款和出处。按[领域指引](../../agents/domain.md)关联适用范围。

## 索引

| # | 标题 | 状态 |
|---|---|---|
| [0001](./0001-workspaces-are-templates.md) | 工作区是模板，不是固定标签 | 已采纳 |
| [0002](./0002-one-repo-many-packages.md) | 一个仓库多个包，图表包先独立 | 已采纳 |
| [0003](./0003-panels-talk-through-controller-and-host.md) | 面板修改只走控制器，面板只经 PanelHost 跟宿主打交道 | 已采纳 |
| [0004](./0004-layering-and-naming-enforced.md) | 应用分层与文件命名写成检查 | 已采纳 |
| [0005](./0005-no-fake-data.md) | 不画假数据 | 已采纳 |
| [0006](./0006-single-execution-gateway.md) | 下单只走唯一的 Execution Gateway 与全局交易锁 | 已采纳 |
| [0007](./0007-binance-public-data-first.md) | 第一个数据源用币安公开行情，只读 | 被 0009 取代 |
| [0008](./0008-desktop-follows-openalice-approach.md) | 桌面端跟 OpenAlice 的思路，前端不用 Rust | 已采纳 |
| [0009](./0009-own-backend-and-simulated-market.md) | 正式行情走自己的后端，开发与测试用模拟市场 | 已采纳 |
| [0010](./0010-account-data-has-its-own-channel.md) | 跟账户走的数据存在个人偏好里，改动走控制器的另一个入口 | 已采纳 |
| [0011](./0011-analysis-components-are-a2ui.md) | 分析组件用 A2UI 描述，数只来自平台函数 | 已采纳 |
| [0012](./0012-group-sync-uses-a-transient-channel.md) | 联动组内的十字线与可见时间范围走宿主的短暂通道，不进存档 | 已采纳 |
| [0013](./0013-logs-live-in-the-bottom-layer.md) | 日志的写入接口放在最下层，只存内存，面板只读 | 已采纳 |
| [0014](./0014-trade-ledger-has-its-own-layer-and-store.md) | 交易台账放在自己的一层，用 IndexedDB 存事实，改动走控制器的又一个入口 | 已采纳 |
| [0015](./0015-hotkeys-live-in-one-table-in-the-bottom-layer.md) | 快捷键收进最下层的一张表，按键匹配用 @tanstack/hotkeys 的纯函数 | 已采纳 |
| [0016](./0016-execution-gateway-lock-and-replay-venue.md) | Execution Gateway 放在台账之上的一层；交易锁、账户绑场所、回放撮合 | 已采纳 |
| [0017](./0017-replay-trading-account-and-report.md) | 回放交易：一次一个回放账户，报告与交易日志同一套统计 | 已采纳 |
| [0018](./0018-agent-permissions-and-single-gate.md) | Agent 按资源和工作区设权限，所有调用经唯一的 guard | 已采纳 |
| [0019](./0019-market-rules-follow-the-instrument.md) | 市场规则跟着品种走，工作区的市场只管做什么事 | 已采纳 |
| [0020](./0020-desktop-shell-and-local-service.md) | 开源下载版：Electron 外壳 + 自己的本机服务 | 已采纳 |
| [0021](./0021-risk-limits-in-the-gateway.md) | 风险限额在网关前的 risk 层；越限由 Gateway 下锁；放宽有冷却期 | 已采纳 |
| [0022](./0022-target-portfolios-live-in-prefs.md) | 目标组合是跟账户走的 Plans 层对象，存在个人偏好里 | 已采纳 |
| [0023](./0023-display-time-zone-has-one-entry.md) | 显示时区是一个全局偏好，所有时间的写法只经一个入口 | 已采纳 |
| [0024](./0024-binance-public-connector.md) | 币安公开行情连接器：放在本机服务里，按交易所分模块，开关就是连接偏好 | 已采纳 |
| [0025](./0025-packages-publish-and-sync-rules.md) | 包发布到 npm 的范围、构建与解析方式，图表包从 Console 单向同步到 KatanaViewChart | 已采纳 |
| [0026](./0026-perpetual-margin-and-leverage-in-the-gateway.md) | 永续合约的保证金模式和杠杆在执行层：设置记在账户上，改动只经 Gateway，下单按可用保证金校验 | 已采纳 |
| [0027](./0027-trips-are-derived-reviews-are-ledger-records.md) | 「一笔交易」从成交派生、不落盘；人写的复盘与错误类型是台账的两类新记录 | 已采纳 |
| [0028](./0028-one-window-one-workspace.md) | 多窗口：一个窗口一个工作区，存档按工作区合并，联动跨窗口 | 已采纳 |
| [0029](./0029-gateway-lock-and-risk-live-in-the-service.md) | 执行网关、交易锁、风控和场所都在本机服务里，前端只发下单意图 | 已采纳 |
| [0030](./0030-data-panels-are-analysis-tools.md) | 只读展示数据的面板做成分析工具：数据集契约、视图目录、联动通道 | 已采纳 |
| [0031](./0031-replay-real-history-through-the-service.md) | 回放真实历史：交易所的历史经本机服务按回放时钟放出来 | 已采纳 |
| [0032](./0032-replay-fills-estimated-from-bars.md) | 回放里没有逐笔的那一段，按已收盘的 K 线估算成交 | 已采纳 |
| [0033](./0033-replay-history-disk-cache.md) | 回放历史的磁盘缓存，内存合并请求仍见原条 | 已被 0045 取代 |
| [0034](./0034-i18n-with-lingui.md) | 界面语言用 Lingui：中文是源语言，文案留在代码里 | 已采纳 |
| [0035](./0035-web-edition-served-by-the-local-service.md) | 网页版：本机服务自己托管界面，固定端口，一次性登录链接换会话 | 已采纳 |
| [0036](./0036-indicator-scripts-compile-to-wasm.md) | 指标脚本编译成 WASM，按根推进，只碰得到递进去的数 | 已采纳 |
| [0037](./0037-workbench-is-a-host.md) | 工作台是宿主：照 Tern 的产品理念定 Agent 与扩展的位置；界面类的「先问」改成试穿 | 已采纳 |
| [0038](./0038-agents-are-deployed-separately-and-connect-by-protocol.md) | Agent 接入，OpenAlice 已改为可选后端，见原条修订 | 已采纳 |
| [0039](./0039-analysis-grammar-vega-lite-subset.md) | 分析组件加一套语法：Vega-Lite 子集的变换与图，Agent 可以写声明式表达式（试行，MVP 后复核） | 试行 |
| [0040](./0040-external-widgets-are-reference-only.md) | 外部小组件只做参考：常驻标来源，不进联动、告警、纪律规则与 Agent 判断 | 已采纳 |
| [0041](./0041-alerts-judged-in-local-service.md) | 价格告警在本机服务里判断，页面关着也触发；判定的纯核心是 `@katanaview/alerts`，推送默认桌面通知加日志、Webhook 可选 | 已采纳 |
| [0042](./0042-bot-instances-budgets-and-control-ops.md) | 下单策略按实例跑：额度与回撤线由本机服务在下单前校验，界面能暂停、恢复、只停开仓、改参数；Nautilus 改经网关下单 | 已采纳 |
| [0043](./0043-every-agent-number-cites-its-record.md) | Agent 说出的每个数都能点回出处：统一引用、引用快照、本机检索 | 已采纳 |
| [0044](./0044-data-interface-standard-v1.md) | 数据接口标准 v1：记录照 DBN 的 schema 体系，品种是「代码.场所」，数据源分 request 与 subscribe 两半 | 已采纳 |
| [0045](./0045-local-warehouse.md) | 本地数据仓库：行情落在数据目录的 DBN 文件里，先接 K 线；取代 0033 里 K 线那一半 | 已采纳 |
| [0046](./0046-data-check-command.md) | 数据体检命令：对真上游与本地仓库跑同一套契约，只读，装不下的记未核对 | 已采纳 |
| [0047](./0047-instrument-master-and-codes.md) | 品种主表与代码映射：品种 id 全面换成「代码.场所」，目录的交易所 id 就是场所代码，工作区存档版本加一 | 已采纳 |
| [0048](./0048-okx-demo-venue-via-gateway.md) | OKX 模拟盘场所：下单只经执行网关，结果只经回报写入路径回台账；发出没回话的单标待核实、按 clOrdId 核实 | 已采纳 |
| [0049](./0049-self-built-ui-framework.md) | 自建组件框架，归属与包名已改为独立的 KatanaUI，见原条修订 | 已采纳 |
| [0050](./0050-engines-plug-in-as-backends.md) | 引擎是接进来的后端：照 OpenBB 的自定义后端，后端声明数据集、工具、应用与运行，工作台不认具体引擎 | 已采纳 |
| [0051](./0051-alpaca-us-stock-market-data.md) | 美股行情走 Alpaca：上市所当场所、历史固定拆股调整、实时柱由成交拼、只有买一卖一；L2 与下单推迟 | 已采纳 |
| [0052](./0052-extension-packs-format-and-loader.md) | 扩展包格式与装载层：清单在 package.json 的 katana 字段，类别注册表登记，Cordis 管撤销 | 已采纳 |
| [0053](./0053-extension-widget-sandbox.md) | 扩展的前端代码部件跑在跨源 iframe 沙箱里：不透明源、nonce CSP、penpal 通道、心跳与洪泛闸 | 已采纳 |
| [0054](./0054-extension-runners-over-mcp.md) | 扩展的进程外运行器：经 stdio 上的 MCP 交数据集，一个调用一个进程 | 已采纳 |
| [0055](./0055-extension-packs-frontend.md) | 扩展包的前端接入：登记项并进现有目录，每项带来源，卸载后只坏自己那一格 | 已采纳 |
| [0056](./0056-everything-is-a-plugin.md) | 一切皆插件：内核只留宿主与契约，内置功能是随应用发的包，扩展点成表（58 行）；迁移分六步 | 提议中 |
| [0057](./0057-adaptive-attention-router.md) | 自适应注意力路由：推不推、用哪条渠道写成带打断预算的期望效用决策，隐式反馈学习，安全类必推，影子运行加离线评估才上线 | 已采纳 |
| [0058](./0058-views-hang-on-data-shapes.md) | 视图按数据形状挂：数据集声明形状（table / series / event / matrix），组件声明吃哪种形状，新功能先找形状，只有新形状或新交互才加组件 | 已采纳 |
| [0059](./0059-layout-grammar-regions-emphasis-intent.md) | 版式语法：看板格子写区域（报头、头条、次级、边栏）定分量，工具写意图（九类）定能画它的组件，坐标仍归网格 | 已采纳 |
| [0060](./0060-mcp-endpoint-relays-to-the-page.md) | 本机服务的 MCP：令牌按 Agent 发（`cli:<名字>`），工具调用转给开着的页面经 0018 的同一道 guard 执行，服务只转发 | 已采纳 |
| [0061](./0061-local-lake-parquet-ducklake-polars.md) | 本机历史数据层：Parquet 按交易日分区、DuckLake 目录（SQLite）、Rust 的 Polars，经 Node 原生模块进服务；ClickHouse 是可选后端 | 已采纳 |
| [0062](./0062-one-connection-flow.md) | 连接配置只有一个流程：先探测后询问，只问用户才知道的（密钥、身份、真钱限额），一处配置，后台进程由服务托管 | 已采纳 |
| [0063](./0063-anticipate-then-confirm.md) | 预判，再让人拍板：系统先知道、先备好，在用得着的地方给一个提议，一下确认；钱与不可逆的事仍要人明确拍板 | 已采纳 |
| [0064](./0064-service-runs-readonly-dataset-tools-headless.md) | 无人值守运行里四个只读数据集工具由本机服务直接执行，结果与页面版同一份纯函数（金样例钉住），来源选择照页面同步的；写操作仍只在页面进待确认 | 已采纳 |
| [0065](./0065-param-optimize-on-workbench-backtest.md) | 参数优化先跑工作台自己的回测：同一份请求只换参数，挑选只看样本内，样本外只给核对；引擎网格等有了可调用的接口再接 | 已采纳 |
| [0066](./0066-pine-margin-and-ruin.md) | Pine 回测按 TradingView 的保证金规则成交（不够的入场单不成交、跌破保证金按公式强平），权益到 0 就停 | 已采纳 |
