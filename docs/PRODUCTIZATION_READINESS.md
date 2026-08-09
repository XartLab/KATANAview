# Productization Readiness Advisory

KATANAview 不是“把页面做得更像专业交易软件”的演示项目，而是面向主动交易、订单流研究和后续量化工作流的商业级前端。大型 change 在进入实现前，除代码健康检查外，还必须回答：产品承诺是否有权威、关键旅程是否闭环、状态与执行权威是否唯一、失败与恢复是否可验证、发布与运营证据是否成立。

这套检查最终归属 Code Intel Pipeline 的 `advisory.productization-review` Capability Atom。当前仓库是首个 consumer fixture；在 Atom 落地前，本文件和 `.scratch/product-readiness-pilot/` 只定义方法与验收契约，不另建扫描器或第二套任务系统。

## Boundary

```text
Goal Intake / approved product intent
            ↓
Engineering Evidence Set + specs + tests + runtime evidence
            ↓
productization-readiness Engineering Method
            ↓
advisory.productization-review
            ↓
gaps + hypotheses + handoffs + advisory readiness
            ↓
Wayfinder / Decision Gap / OpenSpec / Verification
```

- Code Intel 拥有确定性工程事实、证据引用和派生评估。
- LLM 只能提出带 provenance 的待验证假设；假设不能自动成为需求、事实或门禁。
- Advisory Atom 不能自动创建 OpenSpec change、Linear issue、GitHub project item 或 Committed Engineering Plan。
- 发布阻断必须能追溯到已批准的产品承诺、安全不变量或发布策略，不能由模型“想象”出来。
- 缺少产品意图或权威证据时结果是 `unknown`，不能推断为“不存在”或“已完成”。

## Generic method

通用 Productization Readiness Method 固定检查八个维度：

1. 产品目标、承诺与权威来源。
2. 关键端到端用户旅程及验收证据。
3. 领域语义、状态模型与安全不变量。
4. 参考产品行为、操作者心智和 UX 语义。
5. 性能、可靠性、恢复与长时间运行。
6. 安全、隐私、许可、数据权益与商业边界。
7. 可观测、发布、迁移、回滚与支持能力。
8. 所有权、协同边界和完成证据。

每个维度只允许 `proven`、`partial`、`unknown` 或 `not_applicable`。不得计算平均成熟度分数；一个关键交易安全或许可阻断项不能被其他维度的高分抵消。

评估输出使用 [`productization-assessment.v1.schema.json`](schemas/productization-assessment.v1.schema.json)。输入意图使用 [`productization-intent.v1.schema.json`](schemas/productization-intent.v1.schema.json)。这些是 KATANA pilot contract；Code Intel 原子运行时稳定后，由 Code Intel 仓库接管 canonical schema。

## CQFRM: KATANA profile

KATANA 使用 Commercial Quant Frontend Readiness Model（CQFRM）把通用方法展开为十二个产品检查面：

| 检查面 | 必须回答的问题 | 机器证据示例 |
| --- | --- | --- |
| 承诺与旅程 | 承诺是否链接到代码、测试和真实浏览器旅程 | 兼容矩阵、OpenSpec、Playwright、截图 |
| 行情/账户/PAPER/回放/实盘 | 状态是否独立，所有执行入口是否经过唯一 Gateway | 调用图、状态属性测试、执行 sink 清单 |
| 行情真实性与时间 | 所有面板是否共享品种、价格、seq 和时钟权威 | lane contract、gap/乱序/回补测试 |
| DOM/Footprint/Heatmap/Tape | schema、渲染、交互、失败态和专业语义是否闭环 | PanelSpec、handler、视觉与交互证据 |
| 失败与恢复 | 断连、缺口、损坏存档和重试是否安全恢复 | fault injection、恢复旅程、ErrorBoundary |
| 性能与长跑 | 高密度行情下是否有 FPS、heap、对象和订阅预算 | 2h/8h soak、RUM、Sentrux 热点 |
| 可访问性与操作者安全 | 键盘、焦点、对比度、reduced motion 和误触防护是否成立 | Playwright + axe、热键冲突测试 |
| 工作区与持久化 | 迁移、导入导出、损坏恢复和跨版本兼容是否成立 | schema migration、round-trip、恢复测试 |
| 观测、发布与运营 | 是否可构建、灰度、监控、回滚和值班支持 | CI、health、SLO、canary、runbook |
| 安全、许可与数据权益 | 凭据、CSP、鉴权、vendor、行情和依赖许可是否明确 | secret scan、SBOM、NOTICE、entitlement |
| 架构与可交付性 | change 是否避开高风险热点并有清晰 blast radius | Code Intel graph、Sentrux、owner map |
| 量化可复现 | 数据、seed、参数、commit、账户和结果是否可重放 | lineage、result hash、运行证据 |

成熟度仅用于描述单个 capability 的证据深度：

- `R0`：只有 schema、类型或占位 UI。
- `R1`：快乐路径可操作。
- `R2`：状态边界、安全不变量和确定性测试成立。
- `R3`：失败恢复、浏览器旅程、可访问性、性能与长跑成立。
- `R4`：可观测、可发布、可回滚、许可和数据合规成立。

商业级完成要求所有适用 capability 到达目标成熟度，并且不存在 release-blocking finding；不使用平均分。

## Deterministic rules

首版至少识别以下规则，并为每条输出维度、严重度、是否阻断发布、证据引用、影响旅程、机器验证、人类/多模型问题和推荐 frontier ticket：

- `unmediated_execution_path`
- `state_model_collision`
- `data_source_badge_mismatch`
- `schema_without_journey`
- `commitment_code_drift`
- `registered_panel_without_failure_state`
- `renderer_without_perf_telemetry`
- `browser_acceptance_missing`
- `accessibility_gate_missing`
- `release_observability_missing`
- `license_or_entitlement_unknown`
- `workspace_persistence_unvalidated`

`unmediated_execution_path`、资金/账户状态碰撞、数据源误标、明确许可冲突和不可回滚的发布路径默认是 hard-block candidates；最终 `releaseBlocking` 仍须引用已批准策略。

## Current pilot finding

首轮 pilot 发现的是 `unmediated_execution_path + state_model_collision`。当前修复状态拆分如下：

- `unmediated_execution_path` 已由 `openspec/changes/unify-execution-gateway` 建立 fail-closed 缓解：DOM、Trade Ticket 和全局热键共享每个 Terminal 唯一的 Execution Gateway；TV wrapper 未显式提供 broker 时不再创建 mock broker，并强制关闭 broker-backed features。
- generic `options` 不能注入 broker factory/config 或绕过 feature 禁用；内置 mock 只保留为显式 `brokerMode="mock"` 的隔离 demo/test 工具。
- 跨表面注入、锁转换、P0 拒绝、来源序号和有界审计已有确定性测试。
- `state_model_collision` 仍未闭环：DOM/Positions/TV mock 等 read model 尚未统一到一个账户与订单生命周期；因此正向 PAPER/Replay 执行和商业级交易能力完成声明继续被阻断。

这条缓解只消除了当前 KATANAview 挂载路径的隐式成交绕行，不代表已经实现模拟交易账户或 A-001。

## First vertical acceptance

首个产品级纵向切片是 `A-001：隔离的 Replay Account 限价单完整旅程`：

1. 打开包含 DOM、Tape、Footprint、Heatmap 和 TV Terminal 的已保存工作区。
2. 进入固定数据集回放；全部面板显示同一品种、时钟、价格锚点和 `REPLAY` 来源。
3. 绑定全新 Replay Account，PAPER Account 状态不变。
4. 交易锁开启时，从 DOM、热键、Trade Ticket、TV Terminal 尝试下单，全部由同一 Execution Gateway 拒绝并留下审计证据。
5. 显式解锁 Replay Account 后，从 DOM 下一个限价单；所有订单表面观察同一订单、成交、持仓、资金和费用状态。
6. 暂停、单步和 seek；同一 data/version/seed 的撮合结果确定。
7. 注入断连、序列缺口和恢复；不得重复成交，状态明确降级并可恢复。
8. 退出回放后，PAPER Account、实时连接和工作区不受污染。
9. 刷新后恢复工作区，并能查看 commit、数据版本、seed、账户、订单、成交和性能运行证据。

完成证据包括静态执行调用图、状态属性测试、Playwright + axe、视觉证据、长跑指标、测试/构建/Sentrux/Code Intel 结果、三类独立反证审查和 domain oracle 最终判定。

## Multi-model review

多模型不是共识投票，而是三个相互独立的反证角色：

1. Engineering reviewer：从代码、图和测试质疑事实覆盖。
2. Reference-product reviewer：用 ATAS / TradingView 官方语义寻找偏差。
3. Operator/adversarial reviewer：攻击关键旅程、失败恢复、噪声、密度和误操作风险。

每个结论必须标记为 fact、hypothesis 或 decision gap。模型不可把自己的建议写入 UX ledger；只有人类确认后，才进入 ADR、UX ledger 或批准的 OpenSpec change。
