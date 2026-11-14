# DSA 对齐表

daily_stock_analysis（DSA，ZhuLinsen/daily_stock_analysis，LLM 驱动的多市场自选股分析与推送）的功能逐行对 KATANA：AI 报告与大盘复盘、决策信号、Agent 问股、选股、回测、告警、持仓、数据源、资讯、模型、通知渠道、Bot、调度与部署、网页工作台、开放接口。

- 来源：DSA 仓库 commit ac9c33d（2026-11-14 15:25 +0800），读了 `README.md`、`docs/`（`full-guide.md`、`alerts.md`、`decision-signals.md`、`screening-engine.md`、`notifications.md`、`bot-command.md` 等）与 `src/`、`data_provider/`、`bot/`、`api/`、`apps/dsa-web/` 的目录与入口。没有把 DSA 跑起来；DSA 的行为读自它的文档与代码，「我们这边」读自 KATANAview main f3f2287 与 k-atana master d5a74b8 的代码与文档，没有逐项在浏览器里跑过。
- 范围：用户 2026-11-14 定「TSP 与 DSA 有的功能我们都要支持，做得比它们好、性能比它们高，KATANA 是两者的超集」（[decisions.md](../decisions.md) 同日条目）。本表的「我们这边」因此不写「建议不做」，只写怎么覆盖、归哪个模块；DSA 的限制或套餐分级本身不是功能，这类行记「不做」并写理由。
- **跟 TSP、QMT 表不同的一点：「我们这边」同时判 KATANAview（面板与本机服务）和 k-atana（内核）。** 开头的【模块】标记指这一行归哪个超集模块（模块表见 #1642 的规格评论，K = 内核 k-atana，V = KATANAview）。只有内核有、面板还看不到的，记「部分」。
- **定位约束**（decisions.md 2026-11-14「独立的分析工具」）：我们不给投资建议、不发交易信号。DSA 里模型给买卖点位、数买入 / 卖出的那几行（R01、R02、Q01、Q05、Q06、Q10、B01、K02）改成「模型只写分析与证据，结论来自用户自己的规则」，能力不少，形态照定位。
- **界面不照 DSA。** DSA 只当功能清单；每一行落进 ATAS、TradingView、OpenBB、OpenMarket 里对应的位置（用户 2026-11-14「方向还是没变」）。面板经「引擎后端」连接拿内核的东西（[0050](../architecture/adr/0050-engines-plug-in-as-backends.md)，提议中），下文「读内核」「调内核」都指经这条连接，不是直接引入 k-atana。
- 「出处」的路径都在 DSA 仓库根下；`docs/` 是它的文档目录。没写行号的只到文件。
- 缺口行的 issue 列暂归跟踪票 [#1642]（照 QMT 表的做法）；各模块的父 issue 开出来后，批量换成模块票。
- 状态口径见 [对齐表说明](README.md#状态怎么定)。

## 统计

| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|
| 1. AI 报告与大盘复盘 | 16 | 0 | 5 | 11 | 0 | 0 |
| 2. 决策信号 | 10 | 0 | 3 | 7 | 0 | 0 |
| 3. Agent 问股 | 12 | 0 | 3 | 9 | 0 | 0 |
| 4. 选股 | 8 | 0 | 2 | 6 | 0 | 0 |
| 5. 回测 | 5 | 0 | 1 | 4 | 0 | 0 |
| 6. 告警 | 10 | 1 | 3 | 6 | 0 | 0 |
| 7. 持仓与组合风险 | 6 | 0 | 2 | 4 | 0 | 0 |
| 8. 数据源与数据中心 | 16 | 0 | 6 | 9 | 1 | 0 |
| 9. 资讯与舆情 | 4 | 0 | 0 | 4 | 0 | 0 |
| 10. 模型 | 6 | 0 | 1 | 5 | 0 | 0 |
| 11. 通知渠道 | 13 | 0 | 5 | 8 | 0 | 0 |
| 12. Bot | 5 | 0 | 0 | 5 | 0 | 0 |
| 13. 调度与部署 | 10 | 0 | 6 | 3 | 0 | 1 |
| 14. 网页工作台 | 10 | 1 | 3 | 6 | 0 | 0 |
| 15. 开放接口 | 3 | 0 | 1 | 2 | 0 | 0 |
| **合计** | **134** | **2** | **41** | **89** | **1** | **1** |

## 1. AI 报告与大盘复盘

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| R01 | AI 决策报告 | 单只股票一份报告：核心结论、评分、趋势判断、买卖点位、风险警报、催化因素、操作检查清单 | 没有 | 【M1 K】照定位改形态（decisions.md 2026-11-14「独立的分析工具」）：报告写数据、证据与出处，模型只写分析（`auxiliary_notes`），不给买卖建议；评分、趋势、关键价位由用户选定的规则算，规则看得见、改得了，报告里写明用的是哪条规则。比 DSA 多：每个数能点回出处（decisions.md 2026-11-05） | [#1642] | `src/analyzer.py`；`src/stock_analyzer.py`；`README.md` |
| R02 | 决策仪表盘推送 | 一批股票的汇总：买入 / 观望 / 卖出计数，每只的评分、倾向、舆情、业绩预期、风险点、利好与最新动态 | 部分 | 【M1 K】照定位改形态：汇总的是「命中你哪几条规则、各几只」，不是「买入 / 观望 / 卖出」计数。内核 `desk.digest` 已能把数据可信度、扫描候选与持仓台面合成一份摘要（`contracts/verbs/registry.v1.json`）；没推到通知渠道 | [#1642] | `README.md`；`src/notification.py`；`src/formatters.py` |
| R03 | 大盘复盘 | 主要指数涨跌、涨跌家数、涨停跌停数、领涨领跌板块 | 部分 | 【M1 K / M8 V】内核 `market.environment`（宽度与指数，预览）；面板有 `cn.breadth`、`cn.sentiment`、`cn.boards`、`cn.indices` 数据集（TSP 表 D03–D08）；没有成文的复盘报告 | [#1642] | `src/core/market_review.py`；`src/market_analyzer.py` |
| R04 | 多市场大盘复盘 | A 股、港股、美股、日股、韩股各自复盘，一次可选单个或多个市场 | 没有 | 【M1 K】跟 R03 同一作业，按市场分；港美日韩数据见 D05–D09 | [#1642] | `src/core/market_review_runtime.py`；`docs/market-support.md` |
| R05 | 大盘红绿灯 | 每次复盘出一个结构化的红绿灯快照，按市场存，供告警消费 | 没有 | 【M1 K】情绪分已照 TSP 搬（`packages/market/src/emotion-score.ts`）；红绿灯做成同一份快照的派生档位，写进 PIT 湖，告警见 L06 | [#1642] | `src/services/market_light_service.py`；`docs/alerts.md` |
| R06 | 市场阶段感知 | 按盘前、盘中、午休、收盘竞价、盘后、非交易日调整分析口径与信号时效 | 没有 | 【M1 K】交易时段已在品种规则里（`packages/market/src/rules-cn.ts`）；内核作业按时段取口径 | [#1642] | `src/market_phase_summary.py`；`src/phase_decision_guardrail.py` |
| R07 | 分析上下文包 | 报告附一份输入数据块清单：每块的来源、质量状态、缺失原因与降级摘要，网页默认折叠显示 | 部分 | 【M1 K】面板的原数视图写来源、数据时点与拿得到的时刻（#660）；内核每条数据带 `available_at`（PIT 契约）；没有逐份报告的上下文清单。比 DSA 好的做法：清单直接由 PIT 字段生成，不另起一套质量枚举 | [#1642] | `src/analysis_context_pack_overview.py`；`docs/analysis-context-pack.md` |
| R08 | 结构化研究产物 | 报告的论点、证据、失效条件、下一步、数据质量五段结构化 | 没有 | 【M1 K】内核决策台账已有失效线与回执（hold / exit / revise）；报告按同一套字段落成结构，失效条件直接变成可监控的告警（L05） | [#1642] | `docs/research-artifact.md`；`src/services/research_artifact_service.py` |
| R09 | 报告语言 | 报告与问股按中文、英文、韩文输出，跟界面语言分开设 | 部分 | 【M1 K】界面有中英（lingui）；报告语言没有 | [#1642] | `src/report_language.py` |
| R10 | 分享图 | Markdown 转图片；个股卡、大盘卡模板，网页一键分享 | 没有 | 【M9 V】面板导出图片；照组件卡的样子做，不用 DSA 的表情符号模板 | [#1642] | `src/md2img.py`；`src/share_image.py`；`docs/share-images.md` |
| R11 | 飞书云文档 | 报告写成飞书文档 | 没有 | 【M1 K】经通知适配器（C02）多一个「文档」目的地 | [#1642] | `src/feishu_doc.py` |
| R12 | 历史报告 | 历史报告列表、完整 Markdown、复制、同股历史、两份报告对比 | 没有 | 【M9 V】报告是内核产物文件（「所有产物是文件，可事后重算」，k-atana ADR 2026-11-06），经引擎后端当数据集给面板，报告格子列、读、比 | [#1642] | `src/services/history_service.py`；`src/services/history_comparison_service.py` |
| R13 | 市场位置卡 | A 股报告里显示大盘主线、主关联题材、题材阶段、个股位置与缺失证据 | 没有 | 【M9 V】题材数据要 `cn.themes`（#632 开着） | [#1642] | `src/market_context.py`；`src/services/market_structure_service.py` |
| R14 | 指数分析 | 已登记的显式指数代码（如 `sh000016`）单独出分析报告，与个股隔离 | 部分 | 【M1 K】图表能看指数日 K 与分钟线（TSP 表 D17）；没有指数报告 | [#1642] | `docs/full-guide.md`（指数一次性分析）；`src/core/pipeline.py` |
| R15 | ETF 分析 | ETF 与个股同一条分析链 | 没有 | 【M1 K】同 R01；ETF 日线见 TSP 表 S04 | [#1642] | `docs/full-guide.md`（ETF 与指数分析） |
| R16 | 选股解释 | 每只入选股写「为什么选它、为什么是现在」，由后端确定性生成，带来源与缺失值 | 没有 | 【M3 K】扫描候选带命中条件与数值（确定性，不经模型），模型只补说明 | [#1642] | `docs/screening-explanations.md` |

## 2. 决策信号

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| Q01 | 决策信号资产 | 把 AI 建议存成可查的信号：八态动作、置信度、评分、时效、入场区间、止损、目标价、来源报告 | 部分 | 【M2 K】照定位改形态：信号是台账里的条目，来源只有两种——用户自己的规则与策略的输出、用户自己的决定；模型只给分析，不产出动作。内核已有 append-only 决策台账（`decision_ledger.jsonl`，在 k-atana-book）与回执；没有规则来源的信号 | [#1642] | `src/services/decision_signal_service.py`；`docs/decision-signals.md` |
| Q02 | 生命周期与去重 | 生效 / 过期、读时懒过期、同源键去重、续期 | 没有 | 【M2 K】台账 append-only，状态由事件推出来；冷却见 `backend/app/posttrade/cooldown.py` | [#1642] | `docs/decision-signals.md`（生命周期、去重与状态） |
| Q03 | 后验评估 | 按 1 / 3 / 5 / 10 根日线算信号之后的实际表现，出整体统计 | 部分 | 【M2 K】内核有决策复盘与周复盘（`backend/app/posttrade/review/`、`weekly_review.py`）；没有固定窗口的后验统计。比 DSA 好：后验收益按 PIT 湖、含费用与 T+1 算，不用日线收盘直接比 | [#1642] | `src/services/decision_signal_outcome_service.py` |
| Q04 | 有用 / 没用反馈 | 每条信号记人的反馈与原因 | 没有 | 【M2 K】回执多一种 | [#1642] | `docs/decision-signals.md`（后验评估与反馈） |
| Q05 | 决策风格与校准 | 保守 / 平衡 / 激进三种风格，按风格、动作、时效、阶段、数据质量分组校准 | 没有 | 【M2 K】照定位改形态：「保守 / 平衡 / 激进」做成用户的规则集，后验按规则集、动作、时效、阶段、数据质量分组；不是产品替用户定的风格 | [#1642] | `src/services/decision_profile_policy.py`；`docs/decision-signals.md` |
| Q06 | 重评预览与确认落库 | 对一条信号重评，先预览，用户确认后才写入 | 没有 | 【M2 K】对一条信号按新数据重算规则、先预览，用户确认才写入；模型只在旁边写分析 | [#1642] | `src/services/decision_signal_reassess_service.py` |
| Q07 | 单票复盘摘要 | 同一只股票的历次信号与结果汇总 | 部分 | 【M2 K / M9 V】面板有按一笔交易的复盘（决策记录 0027）；内核有决策复盘；没有按标的汇总信号 | [#1642] | `docs/decision-signals.md`（单票复盘摘要） |
| Q08 | 信号联动 | 告警触发时附上同标的最新信号；持仓页显示每只持仓的最新信号；防御型信号进组合风险旗标 | 没有 | 【M2 K / M6 K】告警与风险板读台账 | [#1642] | `docs/decision-signals.md`（告警、通知与组合风险） |
| Q09 | 自选的变化与下一步 | 自选每行显示变化、状态、下一步三段 | 没有 | 【M11 V】自选列读引擎后端的信号数据集 | [#1642] | `docs/watchlist-next-action.md` |
| Q10 | 策略观点的表现与权重 | 每个策略 skill 的观点记样本、算后验表现，按表现调权重 | 没有 | 【M2 K】照定位：评的是用户的规则与策略的后验表现，调权重只出预览，改要用户确认 | [#1642] | `src/services/skill_opinion_weight_service.py`；`docs/multi-strategy-contract.md` |

## 3. Agent 问股

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| K01 | 问股对话 | 网页对话页问某只股票 | 部分 | 【M12 V】对话面板（assistant-ui）在；自带后端（TanStack AI，跑在本机服务）按 #1915 在做 | [#1642] | `apps/dsa-web/src/pages/ChatPage.tsx`；`src/agent/` |
| K02 | 内置策略 | 15 种：均线金叉、缠论、波浪、多头趋势、箱体、缩量回踩、放量突破、底部放量、龙头、情绪周期、热点题材、事件驱动、成长质量、预期重估、一阳三阴 | 没有 | 【M12 V / M3 K】照定位：做成分析技能——技能调内核扫描算出确定性的指标与命中条件，模型解读证据，不给买卖结论；用户能把技能的条件存成自己的规则 | [#1642] | `strategies/*.yaml`；`strategies/README.md` |
| K03 | 自定义策略文件 | 用户写 YAML 加自己的问股策略 | 没有 | 【M12 V】同 K02，技能目录可加 | [#1642] | `strategies/README.md` |
| K04 | Agent 工具 | 实时行情、K 线、技术指标、新闻、风险、回测、宏观 | 部分 | 【M12 V / M15 K】工具与 `window.katana` / MCP（#451）同一张表；内核有 10 个 verb（`data.health`、`scan.*`、`desk.*`、`market.environment`、`backtest.*`）；没有新闻与宏观工具 | [#1642] | `src/agent/tools/` |
| K05 | 多轮与主讨论对象 | 多轮追问；服务端记住当前讨论的股票，明确切股才换 | 部分 | 【M12 V】多轮有；没有主讨论对象。做法：讨论对象就是联动组当前品种，跟图表同一个 | [#1642] | `src/agent/chat_object_decision.py` |
| K06 | 会话持久化、导出与推送 | 会话存服务端、刷新恢复；导出；发到通知渠道 | 没有 | 【M12 V】 | [#1642] | `src/services/agent_chat_session_service.py` |
| K07 | 后台执行 | 问股任务在后台跑，关页面不断 | 没有 | 【M12 V】自带后端在本机服务里跑，页面经 SSE 收流（#1915）；断线恢复要做 | [#1642] | `README.md`（Agent 策略问股） |
| K08 | 多 Agent 编排 | 技术、情报、风险、组合、决策五个 Agent 分工（实验） | 没有 | 【M12 V】 | [#1642] | `src/agent/agents/`；`src/agent/orchestrator.py` |
| K09 | 多策略合议 | 多个策略观点分成支持与反对阵营，算共识度，模型调解、自审、可配多轮 | 没有 | 【M12 V】 | [#1642] | `docs/multi-strategy-contract.md`；`src/agent/skills/deliberation.py` |
| K10 | 流式事件 | 分析与问股的进度、消息按 SSE 推给页面 | 没有 | 【M12 V】#1915 定了 SSE，没做完 | [#1642] | `docs/agent-stream-events.md`；`src/agent/stream_events.py` |
| K11 | Agent 轨迹评估 | 冻结的金样例与指标，跑真实模型看 Agent 调了哪些工具、对不对 | 没有 | 【M12 V】进门禁之外的评测集 | [#1642] | `evals/agent_trajectory/`；`docs/agent-trajectory-eval.md` |
| K12 | 网页、Bot、API 同一入口 | 问股在网页、Bot、REST 三处都能用 | 没有 | 【M15 K】Bot 见 12 节，接口见 15 节 | [#1642] | `README.md`；`bot/commands/ask.py` |

## 4. 选股

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P01 | 选股流水线 | 全市场快照 → 过滤 → 评分 → 风险 → 模型重排 → 新闻增强（照 AlphaSift，Apache-2.0） | 部分 | 【M3 K】alphasift 已定做成 katana 插件、管开盘扫描（用户 2026-11-13）；内核有 `scan.latest`、`scan.deep`；面板的筛选器只有加密（#705） | [#1642] | `src/services/screening/pipeline.py`；`docs/screening-engine.md` |
| P02 | 选股策略 | 随版本发的策略 YAML | 没有 | 【M3 K】跟 TSP 的 25 个策略合成一个策略目录（TSP 表 S02） | [#1642] | `src/services/screening/strategies/` |
| P03 | 热点题材 | 热点题材榜、题材路线、成分股与核心股，按需搜近期消息 | 部分 | 【M3 K / M8 V】面板有 `cn.boards`（概念、行业板块行情）；`cn.themes` 没有（#632） | [#1642] | `src/services/screening/hotspot.py` |
| P04 | 单股条件检查 | 给一条快照，逐项查策略的硬过滤条件 | 没有 | 【M3 K】 | [#1642] | `docs/screening-engine.md`（单股条件检查） |
| P05 | 后台任务与恢复 | 选股在后台跑，分阶段报进度，切页回来恢复 | 没有 | 【M3 K】运行有 run id、进程隔离（TSP 表 B 节同一套） | [#1642] | `apps/dsa-web/src/pages/StockScreeningPage.tsx` |
| P06 | 选股历史 | 按策略、市场查历史运行；快照源命中、错误与降级次数 | 没有 | 【M3 K】运行产物是文件 | [#1642] | `docs/screening-engine.md`（API 契约） |
| P07 | 近分候选变体 | 每次运行生成有界的近分候选组合 | 没有 | 【M3 K】 | [#1642] | `src/services/screening/selection_variant.py` |
| P08 | 美股选股 | 美股快照选股 | 没有 | 【M3 K】美股数据见 D06 | [#1642] | `src/services/screening/snapshot_us.py` |

## 5. 回测

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| B01 | AI 建议的事后回测 | 过了冷却期（14 天）的分析记录，看之后 10 个交易日：方向准确率、胜率、平均收益、含止盈止损的模拟收益、止盈止损触发率 | 没有 | 【M2 K】照定位：评的是用户自己的规则信号与决定，不是产品的建议；这是信号后验（Q03），策略回测见 TSP 表 B 节（M4）。比 DSA 好：人的决定、规则信号、策略信号用同一套后验，能放在一起比 | [#1642] | `src/core/backtest_engine.py`；`docs/full-guide.md`（回测功能） |
| B02 | 整体与单股表现 | 两个维度汇总 | 没有 | 【M2 K】 | [#1642] | `api/v1/endpoints/backtest.py` |
| B03 | 按日期与强制重跑 | 指定股票、日期范围、强制重跑 | 没有 | 【M2 K】结果可重算（k-atana ADR 2026-10-24 可复现等级） | [#1642] | `docs/full-guide.md`（API 接口） |
| B04 | ETF 双动量轮动 | 规则化：相对动量排名、绝对动量过滤、换仓缓冲、只在组合变化时交易、按换手扣成本、参数平原，不调模型 | 没有 | 【M4 K】放进策略库（`execution/strategies/<id>/`），用同一个回测引擎和稳健评估 | [#1642] | `src/core/etf_rotation.py`；`docs/etf-rotation.md` |
| B05 | 回测页 | 网页看回测结果 | 部分 | 【M10 V】内核 `backtest.list` / `backtest.get` 给结果包、权益曲线与成交；面板有运行中心与回放交易统计，没有回测页 | [#1642] | `apps/dsa-web/src/pages/BacktestPage.tsx` |

## 6. 告警

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| L01 | 价格穿越 | 实时价上破或下破固定价 | 有 | 价格告警的穿越、上穿、下穿（`packages/alerts/src/types.ts`） | — | `docs/alerts.md`（当前基线） |
| L02 | 涨跌幅达到 | 实时涨跌幅到某个百分比 | 部分 | 【M6】有 `upPct` / `downPct`，口径是窗口内从最低 / 最高起算；没有相对昨收的涨跌幅 | [#1642] | `docs/alerts.md`（当前基线） |
| L03 | 放量 | 最新成交量超过近 20 日均量的倍数 | 没有 | 【M6】跟 TSP 表 M08 一起做 | [#1642] | `docs/alerts.md`（当前基线） |
| L04 | 技术指标规则 | 按技术指标设规则 | 没有 | 【M6】跟 TSP 表 M03 一起做 | [#1642] | `docs/alerts.md`（P5 技术指标规则）；`src/services/alert_indicators.py` |
| L05 | 持仓与自选联动 | 规则作用于持仓、自选；持仓风险规则；先跑一遍看会触发什么 | 没有 | 【M6】跟 TSP 表 M07 一起做；失效线（R08）自动成规则 | [#1642] | `docs/alerts.md`（P6）；`src/services/portfolio_alerts.py` |
| L06 | 大盘红绿灯告警 | 红绿灯档位变化时告警 | 没有 | 【M6】消费 R05 的快照 | [#1642] | `docs/alerts.md`（P7）；`src/services/market_light_alerts.py` |
| L07 | 后台 worker | 告警在服务里按轮评估，页面不开也判 | 没有 | 【M6】决策记录 0041 已定判定搬进本机服务，没做（decisions.md 2026-11-09） | [#1642] | `src/services/alert_worker.py` |
| L08 | 冷却与通知结果 | 持久化冷却；每次触发记通知发没发成 | 部分 | 【M6】有「只一次 / 每次 / 每分钟最多一次」；冷却不持久化，没有通知结果 | [#1642] | `docs/alerts.md`（P4） |
| L09 | 告警中心页 | 规则管理、触发记录、试跑 | 部分 | 【M6】告警面板与触发记录页在；没有试跑 | [#1642] | `apps/dsa-web/src/pages/AlertsPage.tsx` |
| L10 | 告警附信号 | 触发时附同标的最新 AI 信号摘要 | 没有 | 【M6】同 Q08 | [#1642] | `docs/decision-signals.md`（告警、通知与组合风险） |

## 7. 持仓与组合风险

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| H01 | 持仓管理 | 多账户持仓、成本、市值，按基准币折算 | 部分 | 【M14 V】交易台账、持仓与账户面板在（决策记录 0014，#1660）；多币种折算待核对 | [#1642] | `src/services/portfolio_service.py`；`apps/dsa-web/src/pages/PortfolioPage.tsx` |
| H02 | 富途持仓导入 | 读富途真实持仓当分析列表 | 没有 | 【M14 V】照 QMT 桥的做法接富途 OpenAPI，只读 | [#1642] | `src/brokers/futu/portfolio.py`；`docs/full-guide.md`（Futu 持仓导入配置） |
| H03 | 持仓文件导入 | 从文件导入持仓 | 没有 | 【M14 V】 | [#1642] | `src/services/portfolio_import_service.py` |
| H04 | 风险旗标 | 个股集中、行业集中、回撤、止损、防御型 AI 信号、价格缺失或过期 | 部分 | 【M14 V】风险板与亏损限额在，限额里有最大持仓占比（`topConcentration`）；没有行业集中、AI 信号、价格质量旗标 | [#1642] | `docs/portfolio-risk-exposure-dashboard.md` |
| H05 | 市场与币种暴露 | 按市场、币种聚合持仓权重 | 没有 | 【M14 V】风险板是否已有待核对 | [#1642] | `docs/portfolio-risk-exposure-dashboard.md`（暴露看板） |
| H06 | 组合 Agent | 专门看组合的 Agent | 没有 | 【M12 V】 | [#1642] | `src/agent/agents/portfolio_agent.py` |

## 8. 数据源与数据中心

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| D01 | A 股免费源 | AkShare、Baostock、Efinance、腾讯，零配置能跑 | 部分 | 【M13】本机服务有 A 股公开数据（东财、腾讯、新浪、同花顺、通达信包，`packages/service/src/exchanges/ashare/`）；内核有 akshare、adata、baostock 源；Efinance 没有 | [#1642] | `data_provider/akshare_fetcher.py`；`data_provider/baostock_fetcher.py`；`data_provider/efinance_fetcher.py`；`data_provider/tencent_fetcher.py` |
| D02 | Tushare | token 型 A 股源 | 没有 | 【M13】按决策记录 0044 写一个源，过同一套一致性测试 | [#1642] | `data_provider/tushare_fetcher.py` |
| D03 | TickPlus、TickFlow | DSA 首选的 A 股 / ETF 源；TickFlow 也是 TSP 的内置源 | 没有 | 【M13】同 D02 | [#1642] | `data_provider/tickplus_fetcher.py`；`data_provider/tickflow_fetcher.py`；`docs/tickplus.md` |
| D04 | 通达信 | Pytdx | 部分 | 【M13】本机服务有通达信包（`tdx-package.ts`）；内核有 `tdx_*` 与 tdxcli-rs；没有 pytdx 这一路的实时 | [#1642] | `data_provider/pytdx_fetcher.py` |
| D05 | 港股 | 港股行情、量比、换手、PE | 没有 | 【M13】 | [#1642] | `docs/full-guide.md`（港股支持）；`data_provider/longbridge_fetcher.py` |
| D06 | 美股 | YFinance、Alpha Vantage、Finnhub | 没有 | 【M13】本机服务只有纳斯达克交易日历（`exchanges/nasdaq/calendar.ts`） | [#1642] | `data_provider/yfinance_fetcher.py`；`data_provider/alphavantage_fetcher.py`；`data_provider/finnhub_fetcher.py` |
| D07 | 长桥 | 港美股，补量比、换手、PE | 没有 | 【M13】 | [#1642] | `data_provider/longbridge_fetcher.py` |
| D08 | 富途行情与基本面 | 富途行情与基本面适配 | 没有 | 【M13】跟 H02 同一个连接 | [#1642] | `data_provider/futu_fetcher.py`；`data_provider/futu_fundamental_adapter.py` |
| D09 | 日股、韩股、台股 | 后缀代码（`7203.T`、`005930.KS`、`2330.TW`）；台湾三大法人 | 没有 | 【M13】品种 id 已是「代码.场所」（ISO MIC，#1638），加场所即可 | [#1642] | `docs/market-support.md`；`data_provider/tw_institutional_fetcher.py` |
| D10 | 妙想 | 东财妙想源 | 没有 | 【M13】 | [#1642] | `data_provider/miaoxiang_fetcher.py` |
| D11 | 源优先级与降级 | 每个场景的源顺序，失败按链降级 | 部分 | 【M13】决策记录 0044 定了 request / subscribe 两半与能力声明；降级链与优先级配置待核对 | [#1642] | `docs/data-source-stability.md`；`data_provider/base.py` |
| D12 | 数据中心页 | 每个源的能力与精确的数据集 × 市场支持；数据集质量七态（好、降级、部分、未配置、不可用、未知、过期）；路由优先级 | 部分 | 【M13 V】本机服务有体检命令报缺哪些交易日（决策记录 0046）；内核有 `data.health`（fresh / stale / unknown）；没有数据中心页 | [#1642] | `docs/data-center-diagnostics.md`；`apps/dsa-web/src/pages/DataCenterPage.tsx` |
| D13 | 基本面 | PE、财报、业绩预期，带超时语义 | 等后端 | 【M13】同 TSP 表 F11，要带公告日（PIT） | [#1642] | `data_provider/fundamental_adapter.py`；`docs/full-guide.md` |
| D14 | 交易日历 | A 股、港股、美股节假日，非交易日不跑 | 部分 | 【M13】有 A 股与纳斯达克日历；港股没有 | [#1642] | `src/core/trading_calendar.py` |
| D15 | 名称解析 | 名称、拼音、别名转代码 | 部分 | 【M13】能按代码与中文简称搜；拼音与别名没有 | [#1642] | `src/services/name_to_code_resolver.py` |
| D16 | 宏观数据 | FXMacroData 汇率与宏观 | 没有 | 【M13】跨市场监控要的外汇数据（decisions.md 2026-11-09）一起做 | [#1642] | `docs/FXMACRODATA.md`；`src/agent/tools/fxmacrodata_tools.py` |

## 9. 资讯与舆情

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| N01 | 新闻搜索 | SerpAPI、Anspire、Tavily、博查、Brave、MiniMax、自建 SearXNG，按序降级 | 没有 | 【M17】做成 Agent 工具（K04），key 只在服务里 | [#1642] | `src/search_service.py`；`README.md` |
| N02 | 资讯源 | RSS / Atom 与 NewsNow（财联社、雪球、华尔街见闻、金十、格隆汇），模板、启停、按 URL 去重、按标的 / 市场 / 板块作用域、保留期 | 没有 | 【M17】采集归 tradinghot（RSS、Discord、指定推特、pagesift），经接口写进来（decisions.md 2026-11-09「通过接口进来」） | [#1642] | `docs/intelligence-sources.md`；`src/services/intelligence_service.py` |
| N03 | 社交舆情 | Reddit、X、Polymarket（仅美股） | 没有 | 【M17】同 N02 | [#1642] | `src/services/social_sentiment_service.py` |
| N04 | 新闻可解释排序 | 检索结果按可解释的规则排序 | 没有 | 【M17】 | [#1642] | `docs/full-guide.md`（新闻检索可解释排序） |

## 10. 模型

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| M01 | 多服务商 | Gemini、Claude、OpenAI 兼容（DeepSeek、通义）、Ollama、聚合网关 | 部分 | 【M12 V】OpenAlice 后端能接；自带后端（#1915）在做 | [#1642] | `src/llm/`；`docs/LLM_CONFIG_GUIDE.md` |
| M02 | 模型路由 | 多 key 轮换、429 自动换 key、跨模型降级（LiteLLM） | 没有 | 【M12 V】 | [#1642] | `src/llm/litellm_backend.py`；`docs/full-guide.md`（高级模型路由） |
| M03 | 本地 CLI 后端 | 把 Claude Code、Codex CLI 当生成后端（选用） | 没有 | 【M12 V】 | [#1642] | `src/llm/local_cli_backend.py` |
| M04 | 用量看板 | 当日模型用量与费用 | 没有 | 【M12 V】 | [#1642] | `apps/dsa-web/src/pages/TokenUsagePage.tsx`；`src/llm/usage.py` |
| M05 | 模型诊断 | 配置层级、可用性判断、错误分类 | 没有 | 【M12 V】 | [#1642] | `docs/llm-providers.md`；`docs/bot-command.md`（/status） |
| M06 | 图片识别 | 从截图识别股票 | 没有 | 【M11 V】跟 TSP 表 W03 一起做，走多模态模型 | [#1642] | `src/services/image_stock_extractor.py`；`docs/image-extract-prompt.md` |

## 11. 通知渠道

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| C01 | 企业微信 | 群机器人 Webhook | 没有 | 【M7 K】见模块 M6 的渠道做法 | [#1642] | `src/notification_sender/wechat_sender.py` |
| C02 | 飞书 | 群机器人，签名校验 | 部分 | 【M7 K】本机服务有飞书预设（`packages/service/src/alerts/webhook.ts`，没接到触发、不做签名）；内核有 `notify_lark.py` | [#1642] | `src/notification_sender/feishu_sender.py` |
| C03 | Telegram | Bot 发消息 | 部分 | 【M7 K】本机服务有 Telegram 预设，没接线 | [#1642] | `src/notification_sender/telegram_sender.py` |
| C04 | Discord | Webhook | 部分 | 【M7 K】本机服务有 Discord 预设，没接线 | [#1642] | `src/notification_sender/discord_sender.py` |
| C05 | Slack | Bot | 没有 | 【M7 K】 | [#1642] | `src/notification_sender/slack_sender.py` |
| C06 | 邮件 | SMTP，分组邮件 | 没有 | 【M7 K】 | [#1642] | `src/notification_sender/email_sender.py` |
| C07 | 钉钉 | 群机器人 | 没有 | 【M7 K】 | [#1642] | `src/notification_sender/dingtalk_sender.py` |
| C08 | 其他推送 | Pushover、PushPlus、Server 酱 3、ntfy、Gotify、AstrBot | 没有 | 【M7 K】 | [#1642] | `src/notification_sender/` |
| C09 | 自定义 Webhook | 自定义 URL 与 Body 模板 | 部分 | 【M7 K】本机服务有通用 JSON 预设；没有 Body 模板 | [#1642] | `src/notification_sender/custom_webhook_sender.py`；`docs/notifications.md` |
| C10 | 通知路由 | 报告、告警、系统错误分路到不同渠道 | 没有 | 【M7 K】 | [#1642] | `src/notification_routing.py` |
| C11 | 降噪与失败隔离 | 进程内去重降噪；聚合报告逐渠道失败互不影响 | 部分 | 【M7 K】本机服务的 Webhook 一个目的地失败不影响别的（`webhook.ts`）；没有降噪 | [#1642] | `src/notification_noise.py`；`docs/notifications.md` |
| C12 | 一键测试与诊断 | 网页逐渠道发测试消息；命令行诊断 | 没有 | 【M7 K】 | [#1642] | `src/services/notification_diagnostics.py` |
| C13 | 长消息分片 | 按渠道上限分片发 | 没有 | 【M7 K】 | [#1642] | `docs/notifications.md`（报告渲染与分片） |

## 12. Bot

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| T01 | 飞书机器人 | 事件订阅 / 长连接收命令 | 没有 | 【M15 K】用户的 Foreman（白铃）就是飞书助手，接内核 verb，不另写 | [#1642] | `bot/platforms/feishu_stream.py` |
| T02 | 钉钉机器人 | 应用机器人、Stream | 没有 | 【M15 K】 | [#1642] | `bot/platforms/dingtalk.py`；`bot/platforms/dingtalk_stream.py` |
| T03 | Discord 机器人 | 收命令 | 没有 | 【M15 K】用户已有 Discord CLI 机器人，接内核 verb | [#1642] | `bot/platforms/discord.py` |
| T04 | Bot 命令 | `/analyze`、`/market`、`/batch`、`/ask`、`/chat`、`/research`、`/history`、`/strategies`、`/status`、`/help` | 没有 | 【M15 K】每个命令是一个内核 verb 的薄壳，命令与 MCP 工具同名 | [#1642] | `bot/commands/`；`docs/bot-command.md` |
| T05 | 外部 Agent 接入 | Grok Bot、OpenClaw Skill 调 REST | 没有 | 【M15 K】走 MCP（#451） | [#1642] | `docs/grok-bot-integration.md`；`docs/openclaw-skill-integration.md` |

## 13. 调度与部署

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| Y01 | GitHub Actions 定时 | Fork 后配 Secrets，工作日 18:00 自动跑，非交易日跳过，可强制运行、断点续传 | 没有 | 【M16 K】内核每日作业多一个运行位置：给一份 Actions 工作流模板，同一条命令；主路径仍是 iii（k-atana AGENTS.md 第 5 节） | [#1642] | `README.md`；`docs/full-guide.md`（GitHub Actions 定时） |
| Y02 | 本地定时 | `--schedule` 每天定点跑 | 部分 | 【M1 K】内核用 iii 定时（ADR `ARCHITECTURE_DECISION_III_ORCHESTRATION.md`）；本机服务每个交易日 15:05 后存档 | [#1642] | `src/scheduler.py`；`src/services/runtime_scheduler.py` |
| Y03 | Docker | 官方镜像，Web 与定时两种模式 | 部分 | 【M16 K】内核有 `deploy/` 与 `compose_deploy.py`；没有公开镜像 | [#1642] | `docker/`；`docs/DEPLOY.md` |
| Y04 | 命令行参数 | `--debug`、`--dry-run`、`--stocks`、`--market-review`、`--serve-only`、`--etf-rotation` | 部分 | 【M1 K】内核 CLI 有 verb、`--json` 信封与 0 / 1 / 2 退出码；没有一次性分析与复盘命令 | [#1642] | `main.py`；`docs/full-guide.md`（命令行参数） |
| Y05 | 桌面客户端 | Electron 安装包 | 部分 | 【M16 V】有 `packages/desktop`（electron-builder）；Rust 桌面壳放后（decisions.md 2026-11-09） | [#1642] | `apps/dsa-desktop/`；`docs/desktop-package.md` |
| Y06 | 云服务器网页 | 云服务器上开网页、Zeabur、反向代理路径前缀 | 部分 | 【M16 K】内核本来就在 Linux 主机上常驻（k-atana ADR 2026-10-30）；面板「不做服务器部署」（产品设计）没变，远程看用桌面端连远端内核 | [#1642] | `docs/deploy-webui-cloud.md`；`docs/docker/zeabur-deployment.md` |
| Y07 | 管理员登录 | 网页与 API 的管理员会话 | 没有 | 【M16 V】登录页先搁置（2026-10-28），对外开放时随 #451 一起定 | [#1642] | `src/auth.py`；`api/middlewares/` |
| Y08 | 运行诊断 | 每次运行的阶段预算、超时、失败点 | 部分 | 【M1 K】内核有 `status`、`doctor`、日回执（`daily_receipt.py`）；没有逐次运行的阶段预算 | [#1642] | `src/services/run_diagnostics.py`；`docs/run-diagnostics-p0.md` |
| Y09 | 数据库写入稳态 | SQLite 写入参数 | 没有 | 【M1 K】内核用 DuckLake 与 Parquet（k-atana ADR 2026-10-31），不用 SQLite；这一行按同等的写入可靠性验收 | [#1642] | `docs/full-guide.md`（SQLite 写入稳态配置） |
| Y10 | 赞助渠道默认推荐 | README 与配置里推荐赞助方的模型网关与数据源 | 不做 | 是 DSA 的商业安排，不是功能 | — | `README.md`（赞助商） |

## 14. 网页工作台

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W01 | 首页三视图 | 历史、自选、今日三个视图 | 没有 | 【M9 V】不照搬：「今日」是自选的变化列（M11），「历史」是报告格子的页签，按 OpenBB 应用「个股研究」摆 | [#1642] | `apps/dsa-web/src/pages/HomePage.tsx` |
| W02 | 任务面板 | 分析任务的排队、进行中、完成，实时进度，可折叠 | 没有 | 【M9 V】不另做任务面板：分析是引擎后端的一次运行（0050），进度在运行中心与格子标题上 | [#1642] | `docs/full-guide.md`（功能特性） |
| W03 | 手动分析 | 网页上点一下分析某只股票或跑大盘复盘 | 没有 | 【M9 V】经引擎后端发起一次运行（0050） | [#1642] | `docs/full-guide.md`（快速分析） |
| W04 | 智能导入 | 图片、CSV / Excel、剪贴板导入自选 | 没有 | 【M11 V】跟 TSP 表 W02、W03 一起做 | [#1642] | `src/services/import_parser.py`；`src/services/stock_list_parser.py` |
| W05 | 代码补全 | 代码、名称、拼音、别名补全 | 部分 | 【M11 V】同 D15 | [#1642] | `src/services/name_to_code_resolver.py` |
| W06 | 浅色 / 深色主题 | 两套主题 | 部分 | 【M16 V】有 Console、Graphite 两套；浅色待核对 | [#1642] | `README.md` |
| W07 | 界面语言 | 中文、英文切换，与报告语言分开 | 有 | lingui，`zh-CN` 与 `en`（英文缺译不进门禁，decisions.md 2026-11-14） | — | `docs/full-guide.md`（与本变更相关的产品行为） |
| W08 | 系统设置页 | 模型、通知、数据源、草稿保护、设置帮助 | 部分 | 【M16 V】设置栏在（#1832）；没有模型与通知渠道的设置页 | [#1642] | `apps/dsa-web/src/pages/SettingsPage.tsx`；`docs/settings-draft-protection.md`；`docs/settings-help.md` |
| W09 | 首次配置提示 | 缺模型、缺自选时提示并引到设置 | 没有 | 【M16 V】 | [#1642] | `docs/full-guide.md`（首次配置提示） |
| W10 | 移动端 | 抽屉与触摸滚动适配 | 没有 | 【M16 V】 | [#1642] | `docs/full-guide.md`（首页三视图） |

## 15. 开放接口

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| O01 | REST API 与文档 | FastAPI，`/docs` 的 Swagger | 部分 | 【M15 K】内核对外只有 CLI 与 bridge（MCP / verbs，`contracts/verbs/registry.v1.json`）；本机服务对外开放等 #451 的决策记录 | [#1642] | `api/v1/`；`docs/architecture/api_spec.json` |
| O02 | 给外部 Agent 的技能文件 | 仓库根的 `SKILL.md` 教外部 Agent 怎么调 | 没有 | 【M15 K】从 verb 注册表生成 | [#1642] | `SKILL.md` |
| O03 | 个股研究聚合接口 | 一个接口给一只股票的全部研究数据，分块带质量状态 | 没有 | 【M15 K】 | [#1642] | `docs/stock-profile-api.md` |

[#1642]: https://github.com/XartLab/KATANAview/issues/1642
