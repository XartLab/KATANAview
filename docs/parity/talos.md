# Talos 算法交易工作台对照

2026-12-30（UTC）读取六个公开产品页及补充材料。按 [#3528] 的工作流拆成 50 项。名称沿用产品术语，问题和缺口是我们的验收口径。每节链接对应该节各行，单行另附更具体的资料。范围与旧清单不同，不作进度百分比。

## 从原工作台查一笔账

1. 运行中心 → 执行分析 → 策略盈亏。先选币种，查贡献和日报。日报按 UTC 日，不包含隔夜仓。持仓浮盈对到同一帧的账户总额，不能再加到日报。
2. 从损耗最高的实例切到场所、品种、时段。点成交看母子单，或在订单追踪切到「策略基准」，按母单去重比较每一笔的原始基准、区间 VWAP 和 TWAP。相同数量的市场成交 99、100、103，限价买入 100 只比较前两笔，均价 99.50。成交在 100，每单位多付 0.50，手续费另计。
3. 看异常订单和机器人待处理原因。回报慢、交易所拒单、行情停更、引擎风控暂停要分开。订单和账户核对均能返回原追踪。
4. 组合资产 → 跨账户敞口，点成分回到持仓。持仓比例偏离目标时再看未成交委托，避免把尚在执行的数量漏掉。

实测入口见[多市场脚本](../../e2e/run-center-cost-app.spec.ts)、[复盘脚本](../../e2e/journeys/j06-plan-and-order.spec.ts)、[委托进度](../../src/agent/order-progress.test.ts)和[成本计算边界](../product/talos-cost-path.md)。脚本用独立模拟账户。源码和脚本能定位实现，不能据此认定真实通道已验收。无操作证据的外围能力只列边界。

原图按[执行分析][手册13]和[组合管理][手册19]核对同一屏应回答的问题。[客户案例]里合规检查、交易和净值交接相连，我们只核对工作台拿得到的委托与成交。[年度回顾]另列跨设备交易和交易所[评分]。本机观测的回报耗时和可用率不能充当该评分。

## 1 交易与算法

[Trading][产品1]

| # | 能力 | 能回答什么，急不急，还缺哪一步 | 状态 | 我们这边 | issue | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| T01 | Order Management | 委托、回报和成交归在同一张单下。它被谁受理了？ 委托表 → 订单追踪。急，外部回报漏单号时不能猜归属。 | 部分 | [OrderTraceDialog.tsx](../../src/panels/ledger-tables/OrderTraceDialog.tsx) | [#1992] | [产品页][产品1] |
| T02 | Time-based execution | 按时间切分订单。哪些拆单由场所执行？ 单型与间隔。之后，现成拆单范围由场所决定。 | 部分 | 见[功能表](../product/features.md)「算法拆单」 | [#1992] | [产品页][产品1] |
| T03 | Execution progress | 执行中看算法单表现。母单还差多少，哪张子单停了？ 委托表 → 母单。急，需外部回报提供真实父号、目标量和时间。 | 部分 | 见[功能表](../product/features.md)「母子单进度」 | [#1992] | [产品页][产品1]、[分析] |
| T04 | Algorithm calibration | 调整算法参数。能按市场行情校准吗？ 交易前试算 → 历史校准，从可核对委托取满足历史覆盖目标的时长与参与上限，末段独立核对。只回填试算，不改策略。 | 部分 | 见[功能表](../product/features.md)「执行参数校准」 | [#2627] | [产品页][产品1] |
| T05 | Liquidity aggregation | 跨交易场所聚合报价。当前可成交多少？ 盘口可选场所。急，观察到的深度还要与账户可动资金区分。 | 部分 | [book-venues.ts](../../src/panels/kit/market/book-venues.ts) | [#1992] | [产品页][产品1] |
| T06 | Smart order router | 综合费用、价格和资金限制选择场所。哪条路径成本最低？ 已有场所适配。之后，缺统一可执行报价和路由决策记录。 | 等后端 | [venues.ts](../../packages/execution/src/venues.ts) | [#2627] | [产品页][产品1] |
| T07 | Historical Market Data | 取回历史逐笔。下单时市场发生了什么？ 订单追踪 → 合格逐笔、下单时盘口。急，真实通道要能证明无缺口，盘口按时间点核对。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品1] |
| T08 | Synthetic Crossing | 合成兑换路径。没有直接交易对时如何完成订单？ 现货订单簿 → 合成兑换试算，查看两段费用、深度、未换出余额和反向路径。仍缺原子执行、补偿和风险限额。 | 部分 | 见[功能表](../product/features.md)「合成兑换试算」 | [#3528] | [产品页][产品1] |
| T09 | Options trading | 从期权链选到期日和行权价并执行。能直接走完整流程吗？ 本轮不做，超出算法单回报和归因范围。 | 不做 | — | [#3528] | [产品页][产品1] |
| T10 | Prediction markets | 交易事件合约。能核对事件结算吗？ 本轮不做，结算条件不属于当前策略工作流。 | 不做 | — | [#3528] | [产品页][产品1] |

## 2 执行分析

[Analytics][产品2]

| # | 能力 | 能回答什么，急不急，还缺哪一步 | 状态 | 我们这边 | issue | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| A01 | Arrival slippage | 相对到达价衡量滑点和费用。多付了多少钱？ 成交与成本 → 批次 → 订单。急，缺到达价只列有来源的其他基准或费用。缺费用不比较损耗。 | 部分 | 见[功能表](../product/features.md)「按品种下钻成交成本」 | [#2627] | [产品页][产品2]、[基准] |
| A02 | Post-trade analytics | 按场所、品种、策略核对每日活动。哪些母单相对各自执行期多付最多？ 策略盈亏 → 损耗分组 → 执行方式 → 订单追踪 → 策略基准 → 按限价分组。急，对手价采样未覆盖的时段不判定为全程可成交。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2] |
| A03 | In-flight TCA | 执行中比较区间均价和滑点。剩余量不变时市场还在成交吗？ 订单执行偏差 → 在途。急，须有同场所逐笔覆盖和完整限价历史。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#1992] | [产品页][产品2]、[基准] |
| A04 | Latency | 比较场所回报耗时。慢在确认、首次成交、全成还是拒单？ 场所分析 → 慢确认 → 耗时类型 → 框选单笔。急，缺事件时间不以报价年龄代替。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#1992] | [产品页][产品2]、[交互] |
| A05 | Pre-trade estimates | 预测不同规模与时长的执行代价。下单前如何权衡等待和冲击？ 策略基准 → 交易前试算，逐笔校准滑点和手续费，末段留出检验。未分离反事实冲击。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2]、[预测] |
| A06 | Volume by market | 场所成交量随时间变化。异常集中在哪段？ 场所分析 → 框选时段。急，历史只覆盖已取到的成交。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2]、[交互] |
| A07 | Symbol by market | 交叉核对市场和品种。哪种资产在哪个场所成本高？ 场所分析 → 月 → 场所月对比，按品种和月份横向比较加权损耗与笔数，点格子查看成交。只覆盖实例已返回的月份。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2]、[交互] |
| A08 | Availability | 客户观察到哪些行情中断，期间有哪些委托？ 场所分析 → 行情可用率 → 观测记录 → 查看时段委托。急，按所选时段与本窗口记录的交集核算，跨设备或未观察的历史仍缺。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#1992] | [产品页][产品2]、[交互] |
| A09 | Child order outcomes | 比较子单回报。撤单、拒单与全成各占多少？ 场所分析 → 低成交率 → 子单与独立单结果。急，母单不重复计入分母，缺父号需核实。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#1992] | [产品页][产品2]、[手册13] |
| A10 | Markouts | 从子单成交往后看。后续价格向哪边走？ 策略基准 → 成交后观察价，或查单笔成交后表现。急，时点对照可看成交后 500 毫秒、1 秒、5 秒、30 秒与 60 秒的价差和覆盖笔数，缺同源时点、跨市休或逐笔缺口不插值。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2]、[交互] |
| A11 | Realized spread | 含费价差花费多少？ 成交明细 → 手续费、价差、时机、冲击。急，前后盘口和成交号都要对应；中价变化不证明因果。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2]、[交互] |
| A12 | Quoted spreads | 按已成量在下单时直接成交，价格差多少？ 订单执行偏差 → 下单时盘口 → 对手盘均价。按[执行研究]对照同源限价内挂单。之后，缺跨规模的逐日价差分布和资金约束。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2]、[交互] |
| A13 | Participation | 订单占同期成交量多少？ 订单执行偏差 → 总量与限价内参与率。急，区分市场总量与满足限价的量，未知合约单位不算。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2627] | [产品页][产品2]、[基准] |
| A14 | Real-time pricing | 比较含手续费、余额与信用的即时可成交价。可真正动用多少流动性？ 之后，已有账户余额和盘口，缺统一的实时费率等级和信用报价。 | 等后端 | [book-venues.ts](../../src/panels/kit/market/book-venues.ts) | [#2627] | [产品页][产品2] |

## 3 组合构建

[Portfolio Construction][产品3]

| # | 能力 | 能回答什么，急不急，还缺哪一步 | 状态 | 我们这边 | issue | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| P01 | Portfolio optimization | 在约束下求目标权重。如何兼顾风险和交易成本？ 组合资产 → 权重试算，结合跟踪误差、波动、换手成本和锁定项求解，按交易规则复算。未在求解中直接纳入整数约束。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3] |
| P02 | Tracking error | 控制相对基准的跟踪误差。主动风险来自哪些持仓？ 区间归因用相同端点的账户收益，权重试算按同步收盘日收益分别核算目标与取整后偏差。支持日跟踪误差硬上限，复算超过上限会警示，缺可直接约束整手的联合求解。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3] |
| P03 | Strategy backtesting | 回放策略并验证。换参数后结果稳定吗？ 已有参数优化结果。之后，需明确仿真假设和样本外区间。 | 部分 | [OptimizeResults.tsx](../../src/panels/backtest/OptimizeResults.tsx) | [#2025] | [产品页][产品3] |
| P04 | Portfolio rebalancer | 由目标到再平衡。已有挂单会抵消多少缺口？ 组合资产 → 试算缺口。急，按可卖量、整手和账户分配核对剩余偏离，试算不发单。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3] |
| P05 | Return attribution | 收益贡献来自哪里？ 策略盈亏 → 贡献、持仓、账户浮盈核对。急，同一账户的未知差额单列，缺完整期间现金流归因。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3] |
| P06 | Risk decomposition | 分解共同因子和特有风险。集中风险是哪些因子带来的？ 权重试算 → 风险拆分，按组合目标或指定品种拆解单一基准解释的方差和剩余波动。仍缺多因子暴露历史，剩余部分不能都算个股风险。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3] |
| P07 | Capacity | 研究策略容量。规模放大后哪些成本会吃掉利润？ 交易前试算 → 规模与时长对照，比较参与上限、可覆盖窗口和假设毛收益扣费后的余量。历史覆盖不代表未来成交概率，缺全策略资金扩容回测。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3] |
| P08 | Alpha validation | 验证预测信号。预测和后续回报是否一致？ 运行中心 → 时间带 → 信号验证，将已记录的策略权重、模型回答分开与后续分钟收益核对，末段留出。只覆盖引擎保留的信号，缺完整预测流。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3] |
| P09 | Risk attribution | 量化各持仓对组合风险的贡献，哪笔最需要减？ 权重试算 → 风险拆分，按当前、求解与按交易规则调整的权重比较边际风险、波动与尾部损失贡献。未覆盖跨币种衍生品。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品3]、[手册19] |

## 4 持仓与风控

[Portfolio & Risk Management][产品4]

| # | 能力 | 能回答什么，急不急，还缺哪一步 | 状态 | 我们这边 | issue | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| R01 | Transaction tracking | 统一跟踪多处交易。哪笔和账户记录没对上？ 异常订单 → 账户成交核对 → 差异订单 → 追踪。急，缺单号保留账户差异，不能凑单。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#1992] | [产品页][产品4] |
| R02 | P&L tracking | 统一估值盈亏。多个市场能按一个币种看吗？ 策略盈亏按原币核对，敞口可换算。急，缺历史汇率的部分不并表。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品4] |
| R03 | Aggregation | 按策略和资金层级看风险。谁接近回撤线？ 策略盈亏 → 限额与回撤 → 实例监控。急，名义上限不能作实缴本金。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品4] |
| R04 | Greeks | 看期权敏感度。组合对波动率变化有多敏感？ 本轮不做，期权不在执行核对范围。 | 不做 | — | [#3528] | [产品页][产品4] |
| R05 | Historical P&L | 交互查看历史收益。最深回撤时发生了什么？ 实例复盘 → 回撤区间 → 成交。急，已平仓结果不含完整权益和出入金。 | 部分 | [InstanceReturns.tsx](../../src/panels/run-center/strategy/InstanceReturns.tsx) | [#2025] | [产品页][产品4] |
| R06 | Portfolio view | 统一看不同资产的仓位。多空相抵后还暴露多少？ 组合资产 → 跨账户敞口 → 标的、市场、品种、资产类别、原计价币、策略。急，缺价格、汇率、单位要可追查。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品4] |
| R07 | Reporting horizons | 跨期间比较收益。日、月、指定期间能否用同一口径对比？ 有策略日报及历史净值。之后，缺策略级历史本金和现金流序列。 | 部分 | [performance.ts](../../packages/ledger/src/portfolio/performance.ts) | [#2025] | [产品页][产品4] |
| R08 | Multi-level P&L | 组合、账户和策略分层核对。两台机器人同持一只股票时各占多少？ 策略持仓归属 → 账户浮盈核对。急，旧引擎缺逐腿价格时不复制汇总浮盈。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品4] |

## 5 资金与结算

[Treasury & Settlement][产品5]

| # | 能力 | 能回答什么，急不急，还缺哪一步 | 状态 | 我们这边 | issue | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| S01 | Working capital | 盘中可用多少资金？ 已有账户余额。之后，跨托管机构的占用、可用信用和日内在途款不齐。 | 部分 | [AccountStrip.tsx](../../src/panels/ledger-tables/AccountStrip.tsx) | [#2025] | [产品页][产品5] |
| S02 | Settlement | 能发起资产转移和交收吗？ 本轮不做，不涉及资金划拨和托管操作。 | 不做 | — | [#3528] | [产品页][产品5] |
| S03 | Sub-accounts | 分账户管理仓位。如何区分权限、市场范围和上限？ 账户和限额分开显示。之后，缺跨机构的权限配置与分配。 | 部分 | [RiskBoardBody.tsx](../../src/panels/risk-board/RiskBoardBody.tsx) | [#2025] | [产品页][产品5] |
| S04 | Roll-ups | 从持仓到子账户核对实时盈亏。总额与明细差多少？ 按账户、引擎与币种核对。急，未映射到引擎的账户只能按台账查看。 | 部分 | 见[功能表](../product/features.md)「算法执行分析」 | [#2025] | [产品页][产品5] |
| S05 | Credit usage | 按对手方查信用使用与未结算量。今天还有哪些应收应付？ 本轮不做，没有场外信用与托管结算通道。 | 不做 | — | [#3528] | [产品页][产品5] |

## 6 询价

[RFQ Platform][产品6]

| # | 能力 | 能回答什么，急不急，还缺哪一步 | 状态 | 我们这边 | issue | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| Q01 | RFQ | 多家报价可否统一比较？ 本轮不做，没有真实做市商报价。 | 不做 | — | [#3528] | [产品页][产品6] |
| Q02 | Basket | 能按篮子询价吗？ 本轮不做，已有篮子下单不提供做市商报价。 | 不做 | — | [#3528] | [产品页][产品6] |
| Q03 | Leg-level metrics | 能按腿拆分询价结果吗？ 本轮不做，缺真实逐腿成交和报价身份。 | 不做 | — | [#3528] | [产品页][产品6] |
| Q04 | Spread-to-fix | 能按参考指数加点成交吗？ 本轮不做，缺场外报价与定盘协议。 | 不做 | — | [#3528] | [产品页][产品6] |

[分析]: https://www.talos.com/our-solutions/analytics
[交互]: https://www.talos.com/insights/interactive-post-trade-analytics-with-tca
[执行研究]: https://www.talos.com/insights/execution-cost-savings-by-the-numbers-the-talos-quant-execution-insights-report-2026
[基准]: https://www.talos.com/insights/execution-insights-through-transaction-cost-analysis-tca-benchmarks-and-slippage
[预测]: https://www.talos.com/insights/before-the-first-fill-quantitative-pre-trade-analytics-and-the-agentic-future-of-digital-and-multi-asset-execution
[手册13]: https://go.talos.com/rs/545-ATY-448/images/TalosBrochureq224.pdf#page=13
[手册19]: https://go.talos.com/rs/545-ATY-448/images/TalosBrochureq224.pdf#page=19
[客户案例]: https://www.talos.com/insights/t-rowe-price-streamlines-active-multi-token-etp-workflows-with-talos-infrastructure
[年度回顾]: https://www.talos.com/insights/seasons-greetings-from-team-talos-2026
[评分]: https://www.talos.com/insights/talos-exchange-scorecard
[产品1]: https://www.talos.com/our-solutions/trading
[产品2]: https://www.talos.com/our-solutions/analytics
[产品3]: https://www.talos.com/our-solutions/portfolio-construction
[产品4]: https://www.talos.com/our-solutions/portfolio-and-risk-management
[产品5]: https://www.talos.com/our-solutions/treasury-and-settlement
[产品6]: https://www.talos.com/our-solutions/rfq-platform
[#1992]: https://github.com/XartLab/KATANAview/issues/1992
[#2627]: https://github.com/XartLab/KATANAview/issues/2627
[#3528]: https://github.com/XartLab/KATANAview/issues/3528
[#2025]: https://github.com/XartLab/KATANAview/issues/2025
