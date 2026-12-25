# 参考图号与产品出处

2026-12-24 核对。图号稳定，按本机目录 `images/` 下的文件名取图。原厂界面图只在本地研究使用。链接提供出处，日常比对直接打开本机文件。移动端只看字段和状态，不决定桌面布局。

## 按业务回查 OpenMarket

[官方文档首页](https://openmarket.xyz/docs)分出[用户指南](https://openmarket.xyz/learn/getting-started/introduction)、[wrun](https://openmarket.xyz/wrun/getting-started/introduction) 与 [数据 API](https://openmarket.xyz/docs/introduction)。下面按问题直达原文。日期为 2026-12-25，入口来自原厂站点。右列指向本仓库的规则与原图编号，不代表全部已经实现。

| 业务问题 | 原厂资料 | KATANA 规则或原图 |
| --- | --- | --- |
| 新用户先做什么，第二天如何接着看 | [第一张图](https://openmarket.xyz/learn/getting-started/first-chart) · [工作区与保存](https://openmarket.xyz/learn/charting/workspaces-and-widgets) | [工作区](01-workspace.md) · OM-01、OM-02 |
| 如何发现品种、持续跟踪 | [终端](https://openmarket.xyz/learn/core/terminal/overview) · [自选](https://openmarket.xyz/learn/core/terminal/watchlist) · [筛选](https://openmarket.xyz/learn/faq/screener-watchlist/scanner-and-etf-screener) | [选品种与联动](01-workspace.md) · OM-03 |
| 这个价位是挂单变化还是已经成交 | [订单流选用指南](https://openmarket.xyz/learn/order-flow) · [盘口变化](https://openmarket.xyz/learn/core/terminal/order-book-delta) · [成交差与累计差](https://openmarket.xyz/learn/order-flow/cvd-and-delta) · [热力图](https://openmarket.xyz/learn/order-flow/order-book-heatmap) | [订单流](02-order-flow.md) · OM-04 至 OM-13 |
| 如何把分析变成提醒 | [指标](https://openmarket.xyz/learn/indicators) · [绘图](https://openmarket.xyz/learn/charting/drawing-tools) · [指标和脚本提醒](https://openmarket.xyz/learn/faq/alerts/alerts-on-indicators-and-scripts) | [数据分析](06-analysis.md) · 先核对输出与触发时间 |
| 期权和永续合约分别需要什么 | [期权总览](https://openmarket.xyz/learn/options) · [波动率与风险指标](https://openmarket.xyz/learn/options/concepts) · [永续保证金、强平与资金费](https://openmarket.xyz/wrun/strategies/perps) | [数据口径](06-analysis.md) · 按合约和来源核实，不能从基础 K 线推断 |
| 如何验证一套策略 | [策略](https://openmarket.xyz/wrun/strategies/overview) · [撮合](https://openmarket.xyz/wrun/strategies/fill-simulation) · [滑点与费用](https://openmarket.xyz/wrun/strategies/slippage-and-costs) · [报告](https://openmarket.xyz/wrun/strategies/reading-the-tester) · [指标定义](https://openmarket.xyz/wrun/strategies/stats-reference) | [研究](04-research.md) · 先确定样本、规则与成本 |
| 哪一步会触发交易 | [自动化边界](https://openmarket.xyz/learn/faq/trading-brokers/trading-bots-and-automation) · [连接经纪商](https://openmarket.xyz/learn/faq/trading-brokers/trade-or-connect-a-broker) · [模拟账户](https://openmarket.xyz/learn/faq/trading-brokers/paper-trading) | [运行](05-execution.md) · OM-14 只作 Agent 入口参考 |
| 委托、保护、账户和复盘如何衔接 | [下单](https://openmarket.xyz/learn/faq/trading-brokers/place-an-order) · [保护单](https://openmarket.xyz/learn/faq/trading-brokers/stop-loss-and-take-profit) · [持仓与历史](https://openmarket.xyz/learn/faq/trading-brokers/see-positions-orders-and-history) · [日志](https://openmarket.xyz/learn/faq/trading-brokers/trading-journal) | [管仓](03-orders.md) · [复盘](07-review.md) |
| 数据从哪里来，怎么区分历史与实时 | [接入](https://openmarket.xyz/docs/quickstart) · [市场和品种发现](https://openmarket.xyz/docs/rest/metadata) · [历史 K 线](https://openmarket.xyz/docs/rest/candles) · [实时逐笔](https://openmarket.xyz/docs/ws/trades) · [实时盘口](https://openmarket.xyz/docs/ws/orderbook) | [KATANA 接入](../../user/getting-started.md#快速接入) · 原厂接口仅作行为参考 |

## OpenMarket

本机目录 `images/openmarket/`。

| 图号 | 画面和来源 | 原图文件 | 证据类型 |
| --- | --- | --- | --- |
| OM-01 | [主图与右侧数据区](https://openmarket.xyz/learn/charting/workspaces-and-widgets) | `chart-workspace.png` | 产品界面原图 |
| OM-02 | [工作区全景与订单簿](https://openmarket.xyz/chart/YxUvClo7) | `workspace-book.jpg` | 用户所选工作区实拍 |
| OM-03 | [自选搜索与行情列](https://openmarket.xyz/learn/core/terminal/watchlist) | `watchlist.png` | 产品界面原图 |
| OM-04 | [订单簿与累计深度](https://openmarket.xyz/learn/core/terminal/order-book) | `order-book.png` | 官方盘口视频第 1 秒 |
| OM-05 | [盘口增减与时间窗](https://openmarket.xyz/learn/core/terminal/order-book-delta) | `order-book-delta.png` | 官方盘口视频第 1 秒 |
| OM-06 | [价梯与成交列](https://openmarket.xyz/learn/core/terminal/order-book-dom) | `dom.png` | 产品界面原图 |
| OM-07 | [同一盘口的 Delta 视图](https://openmarket.xyz/chart/YxUvClo7) | `workspace-delta.jpg` | 用户所选工作区实拍 |
| OM-08 | [价位分档与热力图样式](https://openmarket.xyz/chart/YxUvClo7) | `book-settings.jpg` | 用户所选工作区实拍 |
| OM-09 | [盘口变化的时间窗](https://openmarket.xyz/chart/YxUvClo7) | `delta-settings.jpg` | 用户所选工作区实拍 |
| OM-10 | [DOM 显示与价格锚点](https://openmarket.xyz/chart/YxUvClo7) | `dom-display.jpg` | 用户所选工作区实拍 |
| OM-11 | [DOM 列、预设和次序](https://openmarket.xyz/chart/YxUvClo7) | `dom-columns.jpg` | 用户所选工作区实拍 |
| OM-12 | [DOM 的颜色层级](https://openmarket.xyz/chart/YxUvClo7) | `dom-colors.jpg` | 用户所选工作区实拍 |
| OM-13 | [挂撤、补单与时段成交](https://openmarket.xyz/chart/YxUvClo7) | `dom-signals.jpg` | 用户所选工作区实拍 |
| OM-14 | [底栏算法页的实际对象](https://openmarket.xyz/chart/YxUvClo7) | `workspace-algo.jpg` | 用户所选工作区实拍 |

2026-12-24 补读官方文档。以下编号对应操作说明，和上面的实拍分开记录。

- OM-15　[工作区与部件](https://openmarket.xyz/learn/charting/workspaces-and-widgets)。参照主图、侧栏与底部明细的分工。KATANA 的面板去向仍由工作区布局树决定。
- OM-16　[订单簿热力图](https://openmarket.xyz/learn/order-flow/order-book-heatmap)。历史盘口按时刻着色，当前盘口按价格显示。区分服务端提供的历史与打开视图后的实时采样。
- OM-17　[策略说明](https://openmarket.xyz/wrun/strategies/overview)和[读回测报告](https://openmarket.xyz/wrun/strategies/reading-the-tester)。参照图下报告、权益与回撤、成交明细和成本口径。回测样本和运行实例各用自己的数据。

## ATAS

本机目录 `images/atas/`。

| 图号 | 画面和来源 | 原图文件 | 证据类型 |
| --- | --- | --- | --- |
| AT-01 | [窗口联动选择器](https://help.atas.net/en/articles/17216706-windows-linking) | `window-group-menu.png` | 产品界面原图 |
| AT-02 | [图表与成交带联动](https://help.atas.net/en/articles/17216706-windows-linking) | `linked-tape.png` | 产品界面原图 |
| AT-03 | [盘口逐价比较](https://help.atas.net/en/articles/17216906-smart-dom-window-overview) | `smart-dom.png` | 产品界面原图 |
| AT-04 | [图上挂单与账户](https://help.atas.net/en/articles/17216760-trading-from-chart) | `chart-trading.png` | 产品界面原图 |
| AT-05 | [足迹失衡筛选](https://help.atas.net/en/articles/17216730-footprint-settings) | `footprint-imbalance.png` | 产品界面原图 |

## TradingView

本机目录 `images/tradingview/`。

| 图号 | 画面和来源 | 原图文件 | 证据类型 |
| --- | --- | --- | --- |
| TV-01 | [图表右键取价](https://www.tradingview.com/support/solutions/43000765410-how-to-view-chart-data-as-a-table/) | `price-context-menu.png` | 产品界面原图 |
| TV-02 | [价格轴快捷菜单](https://www.tradingview.com/support/solutions/43000645256-how-to-enable-the-plus-button-on-the-price-scale/) | `price-plus.png` | 产品界面原图 |
| TV-03 | [订单线旁改数量](https://www.tradingview.com/support/solutions/43000736178-chart-trading-order-projection/) | `quantity-editor.png` | 产品界面原图 |
| TV-04 | [从挂单线进入改单](https://www.tradingview.com/support/solutions/43000664282-can-i-add-stop-loss-take-profit-levels-on-the-chart/) | `modify-order.png` | 产品界面原图 |
| TV-05 | [图票对照止盈止损](https://www.tradingview.com/support/solutions/43000664282-can-i-add-stop-loss-take-profit-levels-on-the-chart/) | `bracket-order.png` | 产品界面原图 |
| TV-06 | [侧栏核对订单](https://www.tradingview.com/support/solutions/43000784804-what-is-an-order-ticket/) | `order-ticket.png` | 产品界面原图 |

2026-12-24 补读 [TradingView 的图表同步](https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/)与[策略报告](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/)。联动范围按对象区分，策略结果从概览进入交易明细。星期与小时的分组参考 [Arc Activity Terrain](https://uiarc.dev/components/blocks/activity-terrain)，使用 KatanaUI 的 MatrixHeat 表现本策略的已平仓数据。

## OKX

本机目录 `images/okx/`。

| 图号 | 画面和来源 | 原图文件 | 证据类型 |
| --- | --- | --- | --- |
| OK-01 | [合约下单区（网页与移动端）](https://www.okx.com/en-eu/help/how-to-trade-x-perps-account-funding) | `ticket.png` | 产品界面原图 |
| OK-02 | [持仓与委托切换（网页与移动端）](https://www.okx.com/en-eu/help/how-to-trade-x-perps-account-funding) | `positions.png` | 产品界面原图 |
| OK-03 | [止盈止损编辑](https://www.okx.com/en-gb/learn/how-to-set-a-take-profit-and-stop-loss-on-x-perps) | `take-profit-stop-loss.webp` | 产品界面原图 |
| OK-04 | [条件触发与执行方式（移动端）](https://www.okx.com/en-us/help/how-do-i-trade-with-different-order-types) | `trigger.png` | 产品界面原图 |
| OK-05 | [单条件与 OCO 选择（移动端）](https://www.okx.com/en-us/help/how-do-i-trade-with-different-order-types) | `conditional-oco.png` | 产品界面原图 |
| OK-06 | [模拟交易入口](https://www.okx.com/en-us/help/how-do-i-use-demo-trading) | `demo-trading.png` | 产品界面原图 |

## QuantConnect

本机目录 `images/quantconnect/`。

| 图号 | 画面和来源 | 原图文件 | 证据类型 |
| --- | --- | --- | --- |
| QC-01 | [研究单元与输出](https://www.quantconnect.com/docs/v2/cloud-platform/research/getting-started) | `notebook-cells.jpg` | 产品界面原图 |
| QC-02 | [回测报告与回撤](https://www.quantconnect.com/docs/v2/cloud-platform/backtesting/results) | `backtest-report.png` | 产品界面原图 |
| QC-03 | [历史运行横向比较](https://www.quantconnect.com/docs/v2/cloud-platform/backtesting/results) | `backtests.png` | 产品界面原图 |
| QC-04 | [部署前核对](https://www.quantconnect.com/docs/v2/cloud-platform/live-trading/deployment) | `deployment.png` | 产品界面原图 |
| QC-05 | [运行表现与主机状态](https://www.quantconnect.com/docs/v2/cloud-platform/live-trading/results) | `live-results.png` | 产品界面原图 |
| QC-06 | [价格曲线上的订单事件](https://www.quantconnect.com/docs/v2/cloud-platform/live-trading/results) | `order-events.png` | 产品界面原图 |

## Polymarket

本机目录 `images/polymarket/`。

| 图号 | 画面和来源 | 原图文件 | 证据类型 |
| --- | --- | --- | --- |
| PM-01 | [同一事件的多条曲线](https://polymarket.com/zh/event/fed-decision-in-january-20260729233815502) | `event.png` | 公开事件页实拍 |
| PM-02 | [历史读数与当前值](https://polymarket.com/zh/event/fed-decision-in-january-20260729233815502) | `history.png` | 公开事件页实拍 |
| PM-03 | [分项盘口与价差](https://polymarket.com/zh/event/fed-decision-in-january-20260729233815502) | `book.png` | 公开事件页实拍 |
| PM-04 | [事件动态与过滤](https://polymarket.com/zh/event/fed-decision-in-january-20260729233815502) | `activity.png` | 公开事件页实拍 |
| PM-05 | [展开规则与原始出处](https://polymarket.com/zh/event/fed-decision-in-january-20260729233815502) | `rules.png` | 公开事件页实拍 |

## Virtu

本机目录 `images/virtu/`。

| 图号 | 画面和来源 | 原图文件 | 证据类型 |
| --- | --- | --- | --- |
| VA-01 | [场所分析与汇总明细](https://www.virtu.com/wp-content/themes/virtu-2019/microsite/documents/virtu-multiasset-tca-august-2020.pdf#page=1) | `venue-analysis.png` | 厂商原始界面插图 |
| VA-02 | [成交、基准与参与率](https://www.virtu.com/wp-content/themes/virtu-2019/microsite/documents/virtu-multiasset-tca-august-2020.pdf#page=1) | `fills-timeline.jpg` | 厂商原始界面插图 |
| VA-03 | [执行列表与异常分析](https://www.virtu.com/uploads/2021/05/Virtu_Triton_April2021.pdf#page=1) | `triton.jpg` | 厂商原始界面插图 |
| VA-04 | [异常点与成本估计](https://www.virtu.com/uploads/2021/05/Virtu_Triton_April2021.pdf#page=1) | `outliers.jpg` | 厂商原始界面插图 |
| VA-05 | [多种基准并列核对](https://www.virtu.com/uploads/2021/05/Virtu_Triton_April2021.pdf#page=1) | `benchmarks.jpg` | 厂商原始界面插图 |
| VA-06 | [选择行与操作范围](https://www.virtu.com/uploads/2021/05/Virtu_Triton_April2021.pdf#page=1) | `order-scope.jpg` | 厂商原始界面插图 |

## 机构业务资料

2026-12-25 核对。先按要做的判断找手册。原厂入口、公开范围和本地验证分开记录。

- **交易员查单。** 从 TT 的[交易培训](https://tradingtechnologies.com/resources/learning/tt-learning/)和[订单管理原始手册](https://www.tradingtechnologies.com/wp-content/uploads/2020/05/TT-Order-Management-200527.pdf#page=1)入手。查委托和部分成交用 [Orders and Fills](https://library.tradingtechnologies.com/trade/order-management/orders-and-fills/description-orders-and-fills/orders-and-fills-overview/)，查动作和时间用 [Audit Trail](https://library.tradingtechnologies.com/trade/order-management/audit-trail/description-audit-trail/audit-trail-overview/)。后两篇本次打开到登录页，只确认官方索引摘要与入口。KATANA 的对应入口是[订单追踪](../../user/trace-an-order.md)。
- **做市团队查风险。** 先区分理论定价、对外报价、净库存和对冲。报价变化不能当作持仓变化。Broadridge 的 [Tbricks 产品说明](https://www.broadridge.com/capability/front-office-solutions/principal-trading-market-making)和[结构化产品案例](https://www.broadridge.com/insights/enhancing-structured-product-market-making-with-broadridges-tbricks)有业务依据，未取得可核对交互的完整操作手册。KATANA 的设计范围见[机构职能](../institutional-map.md)。
- **执行分析师查成本。** Virtu 的[多资产 TCA](https://www.virtu.com/wp-content/themes/virtu-2019/microsite/documents/virtu-multiasset-tca-august-2020.pdf#page=2)区分交易前估计、交易中观察和交易后分析。[Triton](https://www.virtu.com/uploads/2021/05/Virtu_Triton_April2021.pdf#page=2)展示按订单核对基准和异常的方式，本地见 VA-01 至 VA-06。用在[复盘](07-review.md)时，先问基准是哪一刻的价格、覆盖哪些成交、是否已含费用。

**同一笔交易怎么查。** 一张开仓委托分两次成交。订单管理回答还剩多少没成交，审计回答谁在什么时候改过单，库存只随已成交的数量变化。到了成本分析，仍要保留两次成交各自的价格和费用。缺少基准价时，可核对成交均价与费用，不能据此补出滑点。

职能全貌可按[数据平台](../institutional-map.md#21-数据平台)、[研究](../institutional-map.md#22-研究)、[组合与资金](../institutional-map.md#23-组合与资金)、[执行](../institutional-map.md#24-执行)、[账务与对账](../institutional-map.md#25-账务与对账)、[运行与监督](../institutional-map.md#26-运行与监督)、[平台](../institutional-map.md#27-平台)和[市场专用](../institutional-map.md#28-市场专用)进入已有设计。票的当前状态看原票。

已有的 [ATAS X](../../parity/atas-x.md)、[TradingView](../../parity/tradingview.md)、[OpenMarket](../../parity/openmarket.md)、[机构终端](../../parity/institutional.md)、[A 股行情](../../parity/ashare-depth.md) 深表保留原编号和核对日期。不同产品、版本和账户的原图不能拼接成一次已验证的下单记录。
