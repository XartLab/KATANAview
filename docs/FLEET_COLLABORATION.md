# Fleet Collaboration Contract

本协议用于 Codex、5090 上的 Claude Code、ChatGPT、Orca、Gitea、GitHub 和 Linear 协同开发 KATANAview。目标是让多 Agent 提高吞吐，不制造第二个事实源、共享脏工作区或无法审计的聊天决策。

## One authority per state

| Surface | Owns | Does not own |
| --- | --- | --- |
| Gitea `origin` | canonical code、branch、commit、CI、release | 产品规格、聊天结论 |
| GitHub 私有镜像 | 外部协作、PR/Workspace 投影和灾备镜像 | 与 Gitea 同时成为可写主仓 |
| `.scratch/` | 跨 change 的可变任务状态、依赖和 claim | 长期产品规格 |
| OpenSpec OPSX | 已批准 change 的 proposal/spec/design/tasks/archive | Agent dispatch |
| `CONTEXT.md`、ADR、UX ledger | 领域语言和已接受决策 | 实现进度 |
| Code Intel | 工程事实、影响面、产品化与舰队就绪建议 | 产品优先级、任务状态 |
| Orca | 一次 dispatch、ask/reply、gate、`worker_done` | 持久 backlog、产品决策 |
| Linear | program、milestone 和人工审批状态的只读/单向投影 | 双向维护 `.scratch` task status |
| Codex coordinator | 分解、所有权分配、整合和最终验证 | 持久任务数据库 |
| Claude Code @ 5090 | 隔离 worktree 中的实现、研究或验证 | 自行改 scope、merge、deploy |
| ChatGPT / Liner AI | 带出处的研究、假设和反方审查 | 代码、任务或决策权威 |

若未来决定把 mutable task authority 从 `.scratch` 迁到 Linear，必须一次性迁移并停止本地状态写入；禁止双主同步。

## State flows

1. 任务：产品输入 → `.scratch open` → OpenSpec approved → Orca dispatched → `worker_done` → coordinator 验证 → `.scratch resolved`。
2. 代码：固定 `baseSha` → 独立 worktree/branch → worker commit → verifier receipt → Gitea merge → GitHub mirror sync。
3. 决策：聊天、Linear 或 Orca gate 只是候选 → 人类接受后写 ADR、UX ledger 或 OpenSpec → 后续 Agent 读取仓库版本。
4. 消息：Orca 消息只传 `taskId/changeId/path/SHA` 和短状态；长报告必须落仓库文件。

## Dispatch envelope

跨机器派发必须从 canonical Gitea 和精确 SHA 创建工作区，不复制本机脏目录。使用 [fleet-dispatch.v1.yaml](../.scratch/product-readiness-pilot/templates/fleet-dispatch.v1.yaml)；至少包含：

- `taskId`、`changeId`、source ticket。
- repo URL、`baseRef` 和不可变 `baseSha`。
- assignee、owned paths 和禁止触碰路径。
- code write、push、deploy、secrets 等显式权限。
- Code Intel artifact、OpenSpec 和产品化评估引用。
- acceptance、required checks 和输出 branch/report path。

完成时使用 [fleet-receipt.v1.yaml](../.scratch/product-readiness-pilot/templates/fleet-receipt.v1.yaml)，回报 `headSha`、修改文件、实际检查、发现、剩余风险和 handoff。只有带有效 `taskId + dispatchId` 的回执才能结束一次 dispatch。

## Ownership and concurrency

- 一任务一 assignee、一 branch、一隔离 worktree。
- 同一文件域同时只有一个写 owner；其他 Agent 只能只读审查。
- coordinator 拥有 scope、integration、merge 和 deploy 决定。
- 首期最多并行 2–3 条没有共享文件的 lane。
- 任何 scope expansion、共享文件冲突、基线漂移或缺少权限都必须回报 coordinator。
- 不能在另一个 Agent 正在实时修改的 dirty worktree 上追加实现。

## Runtime routing

- 同一 Codex 任务内的短小、独立子问题优先使用 native subagents。
- Orca runtime 可用时，用于需要 DAG、decision gate、远端 ask/reply 和 `worker_done` 的监督任务。
- Orca 不可用时，使用仓库内 dispatch envelope、独立 branch、Gitea PR 和 receipt 完成同一协议。
- ChatGPT 用于产品推演与反证；Claude Code 用于被约束的实现/验证；两者输出都先进入 hypothesis 或 review dossier。
- GitHub Workspace/Project 和 Linear 在 v1 只做可见性投影，不自动创建或回写本地任务。

## Cross-device dialogue

跨设备协作分成四层，不能把其中任何一层当作完整工作流：

1. NetBird 只提供设备间私网传输，不拥有 Agent 身份、任务或代码状态。
2. SSH 提供人工直接对话入口；每台设备用本机 SSH alias 保存 endpoint 与登录身份，仓库只引用逻辑主机名。
3. Orca 管理远端独立 worktree、Claude Code terminal 和需要追踪的 dispatch/ask/reply；terminal handle 只在当前 runtime 内有效。
4. Gitea `origin` 交换 commit/branch，`.scratch` 与 OpenSpec 交换任务和批准规格。

人工可以通过 SSH 进入专属 KATANA worktree 与 Claude Code 连续对话，也可以用非交互 `claude -p` 做连通性检查或短问答。直接聊天不自动授予代码写入、push、merge 或 deploy 权限；一旦进入实现，仍必须生成 dispatch envelope，固定 `baseSha`、owned paths、required checks 和 receipt。聊天中形成的长期结论必须回写 `.scratch`、OpenSpec、ADR 或 UX ledger，不能只留在远端会话历史里。

## Security boundary

- 凭据留在各自主机的 keyring/GCM，不通过 prompt、repo、消息或环境文件传递。
- Orca endpoint、pairing code、terminal handle 和主机拓扑不写入仓库。
- PAPER/fixture 可以进入 Agent context；实盘账户、broker token、行情供应商凭据、客户数据和受许可 vendor 内容禁止进入。
- 远端运行环境未验证传输与 ACL 前，不发送任何敏感交易或授权材料。
- 不复用带有过宽权限或无关上下文的现存 Claude 终端；KATANA worker 必须使用新建受限环境。

## Fleet-ready admission

一次 change 可以并行派发前，Code Intel 的 Fleet Readiness Advisory 至少需要产出：

- 可并行边界和依赖 DAG。
- 热点、循环、共享文件和 owner path 冲突。
- 每条 lane 的最小权限、主机能力和环境差异。
- 固定 base SHA、输入 artifact refs 和预期输出。
- 需要 coordinator/human 的 decision gates。

最大的分工原则是：Code Intel 提醒我们还没想到什么，OpenSpec 决定要做什么，Orca 决定这一次谁来做，Git 证明实际做成了什么。
