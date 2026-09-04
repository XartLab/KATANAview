# KATANAview Development Pipeline

本管线用于持续兑现 ATAS / TradingView 对齐承诺，再扩展量化前端能力。它把“当前事实、未知决策、批准规格、执行状态”分开管理，避免多个系统同时成为权威。

## Authority model

| Surface | Owns | Does not own |
| --- | --- | --- |
| Code Intel Pipeline | 当前代码结构、热点、图、健康度与结构门禁证据 | 产品承诺、任务状态、未来规格 |
| Productization Readiness Advisory | 基于已批准意图和工程证据给出覆盖、缺口、假设与 handoff | 自动创建需求、任务、发布决定 |
| `CONTEXT.md` + ADR + UX ledger | 领域语言和已确认决策 | 实现进度 |
| Wayfinder + `.scratch/` | 大项目未知项、依赖图和任务状态 | 长期产品规格 |
| OpenSpec OPSX | 已批准变更的 proposal、behavior specs、design、tasks 与 archive | 仓库现状扫描、跨项目任务看板 |
| Fleet dispatch / Orca | 一次执行的 assignee、权限、路径所有权、gate 与回执 | 持久 backlog、产品决策 |
| 测试与构建 | 行为和交付是否可验证 | 产品优先级 |

Mutable task state 只存在于 `.scratch/`。OpenSpec task checkbox 是单个已批准 change 的执行清单，不替代跨 change 的任务图。

## Stage 0 — Intake

1. 读取 `CONTEXT.md`、相关 ADR、`docs/ux/UX_DECISION_LEDGER.md` 和兼容矩阵。
2. 明确目标、已承诺范围、明确不做项、验收证据和停止条件。
3. 大于单次开发会话的工作先进入 Wayfinder；不得直接创建巨型实现分支。

## Stage 1 — Code Intel admission

在每个大型 effort 和每个高风险 change 开始前运行：

```powershell
$env:CODE_INTEL_HOME = 'D:\projects\_tools\code-intel-pipeline'
& "$env:CODE_INTEL_HOME\check-code-intel-tools.ps1" -RepoPath $PWD
& "$env:CODE_INTEL_HOME\invoke-code-intel.ps1" -RepoPath $PWD -Mode normal
```

按 `summary.md → hospital.md → understanding.md` 阅读。出现失败时按分类处理：

- `local_tool_error`：先修本地管线，不解释为项目缺陷
- `graph_missing`：刷新内置架构图，再重跑
- `sentrux_fail`：区分新回归、已知债务和缺失基线
- `provider_quota`：仅影响依赖模型的语义文档，不阻止确定性本地扫描

Admission 完成条件：架构图存在、Repowise 有同步点、Sentrux rules/baseline 可用，且 artifact 能明确给出下一步。

## Stage 2 — Productization readiness admission

大型产品 change 在 Code Intel 结构准入后，按 [`PRODUCTIZATION_READINESS.md`](PRODUCTIZATION_READINESS.md) 生成或人工演练 `productization-assessment`：

1. 输入必须引用已批准的产品意图、关键旅程、参考产品、NFR、风险和禁止事项。
2. 只消费 Engineering Evidence Set、规格、测试、运行与发布证据；模型联想单独记录为 hypothesis。
3. 输出维度覆盖、finding、证据、unknown、decision gap 和推荐 handoff，不计算可刷分的总分。
4. 缺少权威时返回 `unknown`；明确安全、许可或执行权威冲突时标记 release-blocking candidate。
5. Advisory 不创建 `.scratch` ticket、OpenSpec change、Linear issue 或 GitHub item；coordinator 审核后才写入唯一任务权威。

Code Intel Atom 尚未落地期间，使用 `.scratch/product-readiness-pilot/` 的 schema 和方法人工生成 fixture，不新增项目私有扫描器。Atom 稳定后，仓库只保留 consumer intent、fixture 和验收证据。

## Stage 3 — Wayfinding

建立 `.scratch/<effort>/map.md`，先解决以下问题：承诺的权威来源、参考产品行为、当前实现差距、架构缝、缺失轮子和验收方式。

Wayfinder 只产出决策。路线清晰后停止 Wayfinder，进入 OpenSpec；不得在调查票里顺手实现最终功能。

## Stage 4 — OpenSpec OPSX change

KATANAview 是持续演进的 brownfield，使用 OpenSpec OPSX 管理每个可审阅变更。每个 change 必须包含：

1. `proposal`：为什么做、兑现哪项承诺、明确不做什么
2. `specs`：按 capability 编写 SHALL + GIVEN/WHEN/THEN 行为场景
3. `design`：接口、状态模型、数据流、复用轮子与迁移/回滚方案
4. `tasks`：纵向切片、依赖、测试和验收映射

一个 change 应能在有限数量的 PR/会话内完成。大型 program 必须拆成多个 change，不能用一个 OpenSpec change 包住整个产品。

## Stage 5 — Fleet dispatch and implementation

1. 从 `.scratch/` frontier 领取一个无阻塞任务。
2. 读取对应 OpenSpec change 和 Code Intel 局部证据。
3. 单 Agent 工作直接执行；多 Agent 或跨 5090 工作先按 [`FLEET_COLLABORATION.md`](FLEET_COLLABORATION.md) 固定 base SHA、owned paths、权限、验收和回执。
4. 每个 worker 使用独立 worktree/branch；禁止共享 dirty worktree，禁止两个 Agent 同时拥有同一文件域写权限。
5. 用测试先锁住行为，再完成一个纵向切片。
6. 新增功能优先复用成熟轮子；只有 Footprint、Heatmap、DOM 等确无合适轮子且已在 `RENDERING_DOCTRINE.md` 获准的层级才自研渲染器。
7. 不在功能票中顺带清理无关历史债；如果触及热点，至少不能提高复杂度、循环数或 blast radius。

## Stage 6 — Verification

每个 change 至少需要：

```powershell
pnpm test
pnpm build
& "$env:CODE_INTEL_HOME\Invoke-SentruxAgentTool.ps1" session_end $PWD
```

订单流和交互改动还必须通过 `docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md`，提供 fixture/PAPER 边界、视觉证据和长时间运行数字。

实现 Agent 报告完成后，coordinator 必须启动一次独立的 post-execute verification（EVL）。验证 Agent 使用新上下文，按对应 OpenSpec change / 计划中列出的**全部**命令重新执行，不得把实现 Agent 的自报结果当作证据；至少包含 `pnpm exec tsc --noEmit`、相关定向测试、`pnpm test` 和 `pnpm build`。涉及订单流、交互、渲染或长时间运行时，还必须执行对应的浏览器、视觉或 soak gate。

每一轮 EVL 都要在关联 `.scratch/<effort>/issues/<NN>-<slug>.md` 的 `## Comments` 中追加 receipt：轮次、实际命令、通过/失败、关键输出、未覆盖 gate、剩余风险和下一步。若没有对应 issue 文件，则追加到该 effort 的现有 `map.md` 并链接 OpenSpec change；不得把聊天或外部看板作为证据权威。验证失败时，只修复已确认的失败项并重新执行完整 gate 集，最多 5 轮；达到上限、出现回归或证据不足时保持未完成并升级人工，不得缩短、跳过或伪造 gate。

产品级 change 还必须重新生成 Productization Readiness Advisory。只有 release-blocking finding 已清零或由明确权威接受，跨 Agent receipt 与实际 commit 对得上，且独立 EVL receipt 明确所有必需 gate 已通过，才可进入归档。

## Stage 7 — Close and archive

1. `openspec validate` 通过后 archive change，使规格反映已交付现实。
2. 更新 `ATAS_COMPATIBILITY_MATRIX.md` 和 UX ledger；不得只改代码不改承诺状态。
3. 解决 `.scratch/` 任务，并把结论链接回 Wayfinder map。
4. 重跑 Code Intel Pipeline。只有没有新结构回归、测试和构建通过时，change 才完成。

Linear、GitHub Workspace/Project 或其他外部表面只投影完成状态和证据链接；除非明确执行一次 authority migration，否则不得反向覆盖 `.scratch`。

## Program order

1. 先核定“已经承诺”的唯一清单，解决旧计划、矩阵和代码状态冲突。
2. 完成交易账户 / 模拟交易 / 回放的基础运行时模型。
3. 完成 Smart DOM、Footprint、Heatmap、Smart Tape 的承诺项。
4. 完成工作区、模板、导入导出与跨面板联动承诺。
5. 完成 TradingView 图表集成、量化分析和缺失复用轮子。
6. 最后才进入未承诺的新功能扩张。
