# KATANAview PRD 安全与 Cutover 对抗性审查

- **审查对象**：prd.md、addendum.md
- **证据对照**：CONTEXT.md；migration/baseline/panel-parity-matrix.json；behavior-parity-matrix.json；visual-baseline-manifest.json；上游 README；Code Intel run-complete/manifest；当前 crates/katana-domain Native PanelSpec 注册表
- **结论**：**NO-GO / 不应 finalise**。文档已建立正确的 PAPER/RiskGate、AI read-only、provenance 与 fail-closed 方向，但当前仍有可让错误证据通过、错误 42-panel 集合被继承、不可回滚迁移进入发布，以及 WebView/AI/plugin 边界漏检的阻断项。

## 阻断项

### B-1 — 旧 behavior matrix 的 FR 编号已与新 PRD 语义碰撞

- **位置**：prd.md §5 FR-1..FR-18、§5.13 FR-42/43；addendum.md A.1、A.7；migration/baseline/behavior-parity-matrix.json:1-244
- **证据**：旧矩阵把 FR-15 绑定到 visual-baseline-manifest-region-comparison、FR-16 绑定到 42-row-panel-parity-matrix-complete、FR-18 绑定到 native-cutover-runtime-scan-release-gate；新 PRD 的同名 FR-15/16/18 分别是 PAPER Trading、Backtest、Model Lab。addendum A.7 又明确新 capability matrix“不替换 behavior-parity-matrix.json”。
- **触发条件**：旧 probe 按原编号变成 passed，并被新 PRD 直接解释为同编号需求已通过。
- **后果**：视觉比较可以被误计为 PAPER 安全证据，42-panel 完整性可以被误计为 Backtest 证据，形成确定的 fail-open parity gate。
- **必须修复**：冻结旧需求命名空间（例如 LEGACY-FR-1..18），为新 PRD 分配不复用的稳定 ID；建立显式 old_probe → new_capability/FR 映射和语义哈希。任何 ID、probe 或语义哈希不匹配必须把 evidence_status 自动重置为 pending，而不是沿用 passed。

### B-2 — 声称继承的 42-panel 集合已经与 Native 注册表漂移

- **位置**：prd.md FR-43（约 733-740）；migration/baseline/panel-parity-matrix.json:3,321-345；crates/katana-domain/src/lib.rs:713-734
- **证据**：baseline 仍以 components/terminal/panel-registry.tsx PANEL_SPECS 为 authority，包含 positions 行而不含 ticket；当前 Native crates/katana-domain 的 42 个 PanelSpec 包含 ticket 而不含 positions。两边数量都为 42，因此仅检查 count 会漏掉集合差异。
- **触发条件**：按 FR-43 要求把现有 42 行全部置为 passed，但不先与 Native registry 做集合/契约对账。
- **后果**：不存在的 Native panel 可通过，真实的 Trade Ticket panel 完全没有 parity、安全或视觉证据；该 panel 又是订单意图入口，属于交易边界 blocker。
- **必须修复**：将 Native PanelSpec 冻结版本/哈希设为门禁 authority，做 type、commands、quote_bound、multi_instance、lane、settings 的双向集合比较；明确 positions 的 legacy/alias 迁移并新增 ticket row。任何增删/字段漂移均应令相关行 pending 并阻断 cutover。

### B-3 — 允许不可逆 schema migration 与“上一版本可读”回滚契约直接冲突

- **位置**：prd.md FR-36（约 657-660）、FR-44（约 743-750）、§11.3
- **证据**：FR-36 允许 migration“明确不可逆”；FR-44/§11.3 同时要求回滚至上一发行物不丢数据且上一发行物仍可读取最新兼容数据。
- **触发条件**：某 wave 携带 destructive/forward-only schema 变更后触发安全或数据回滚。
- **后果**：旧二进制无法读取新数据，或只能通过丢字段/恢复旧备份回滚，违反 Workspace、Research Artifact、Audit、Provenance 保全要求；当前 gate 仍可能签署 release。
- **必须修复**：cutover 范围内禁止不可逆迁移；要求 expand/contract、版本化 reader、回滚前向兼容窗口、备份校验与真实旧二进制 restore drill。若无法满足，则该 capability/release 必须 blocked，不能以“已标记不可逆”豁免。

### B-4 — passed 证据没有规范性地绑定到代码、配置、fixture 与 oracle 摘要

- **位置**：prd.md FR-41/42（约 715-731）、NFR-20；addendum.md A.3、A.7、A.8
- **证据**：主 PRD 必填字段只有 upstream source path 和一般 evidence 引用；last_verified_commit_or_version、observed source hash、dirty overlay 等只出现在 addendum 的“建议格式/实施注意事项”，不是 release gate 的必需派生输入。
- **触发条件**：实现、Native registry、route、模型参数、provider mapping、fixture、validator 或上游 checkout 在 evidence 生成后改变，但 artifact 文件仍存在。
- **后果**：过期证据仍可导出 passed；FR-42 所说“过期阻断”没有可计算定义，cutover 会 fail-open。
- **必须修复**：规定 evidence_status 只能由不可变 evidence bundle digest 派生，digest 至少覆盖 upstream commit/tree、dirty diff、KATANA commit/build、contract/schema、fixture/clock、validator version、model/provider config、platform 和全部 artifact hashes。任一输入变化自动失效并回到 pending。

### B-5 — Browser-bound TV/Web surface 未纳入零旁路安全契约

- **位置**：prd.md §11.3、FR-15、SM-5、Open Question 18；addendum.md A.5、A.7、A.9
- **证据**：PRD 允许受控 TV/Web WebView，但 FR-15 和 SM-5 的零旁路枚举只覆盖 Replay、AI、plugin、script/OMS；没有 WebView navigation、network、custom protocol、download、cookie/credential、clipboard 或 host-bridge 的 deny contract。当前 Native registry 实际包含 web 与 tvterminal 两类 surface。
- **触发条件**：隔离 WebView 加载可发起外部请求、携带登录态、调用 host bridge，或导航到上游 paper/OMS/券商功能。
- **后果**：真实/模拟订单、数据外传或配置写入可绕过 RiskGate 与 Native audit；按验收约定，这是 blocker。
- **必须修复**：WebView 默认 deny 全部网络/外部导航/自定义协议/下载/credential sharing；仅签名 allowlist 和 typed read-only host bridge 可用。任何 order/portfolio/config/secret capability 必须不可暴露，且以恶意页面、重定向、弹窗、协议跳转、cookie 注入和 host-message fuzz 的零副作用证据作为 cutover gate。

### B-6 — 聚合数据没有定义 provenance lineage 与 DataStatus 归约规则

- **位置**：prd.md FR-13/14/20/31-34、NFR-5/8、SM-4；addendum.md A.3/A.4
- **证据**：文档要求单条数据携带 source/time/quality/version，并要求结果可追溯，但没有规定多源组合、因子、回测、Portfolio/Risk、F&O 多腿和 AI 结论如何保留逐输入 lineage，也没有规定 LIVE/STALE/FIXTURE/PARTIAL 混合时顶层状态如何归约。
- **触发条件**：primary quote 与 fallback fundamentals、fixture Greeks、stale FX 或 replay bar 被组合成一个研究/风险结果。
- **后果**：顶层结果可错误继承 LIVE/verified，掩盖其中的 fixture/stale/unverified 输入，构成 provenance mislabel blocker。
- **必须修复**：要求 provenance DAG/输入快照清单、逐字段或逐腿 source/as-of/version、统一 as-of cut；顶层 DataStatus 必须按最弱/最旧输入 fail-closed 归约，任何 fixture/replay/unverified 参与均不得显示 LIVE/verified。添加 mixed-source/mixed-status evidence fixtures。

### B-7 — RiskGate 自身故障的 fail-closed 行为没有验收合同

- **位置**：prd.md FR-15、FR-39、FR-42、§9.1-3、§11.2
- **证据**：所有交易意图必须获得 verdict，但故障注入列表没有明确 RiskGate timeout/crash/restart/schema mismatch；也未规定 verdict 缺失、过期或无法验证时必须原子拒绝。
- **触发条件**：RiskGate 不可用、请求超时、进程重启、缓存了旧 verdict，或 audit 写入失败。
- **后果**：实现可以在“没有 verdict”时继续调用 side-effect path，或者先产生副作用后记录失败；这是 unguarded order path/fail-open blocker。
- **必须修复**：规定 no-valid-verdict = REJECTED，verdict 与 intent/payload/account/environment/nonce/expiry 绑定，check 与 effect 原子化；注入 timeout/crash/restart/replay/audit-failure 后必须证明外部调用、订单、持仓、模拟 fill 和数据流 side effects 全为零。

### B-8 — AI “read-only” 与启动回测/产出关联的权限类别未分离

- **位置**：prd.md UJ-8、FR-25、FR-27、§9.4-5
- **证据**：AI 被定义为只读且不得写数据库/外部系统，同时 Strategy Lab 要启动回测、记录每轮、关联 Model Lab/Backtest/Journal。启动持久化 job、消耗资源、创建 run/audit/artifact 都不是纯读取。
- **触发条件**：实现者为满足 FR-27 给 AI 一个通用写权限或直接复用用户的 task/DB credential。
- **后果**：AI 可越权创建/修改治理状态、耗尽队列，甚至通过复用命令总线接触订单/配置；read-only evidence 也会因术语含混而误判。
- **必须修复**：拆分 read_data、execute_bounded_compute、persist_research、mutate_governance、trade 等 capability class。AI 仅可持有 scoped、短时、tenant-bound 的前两类；持久化由显式用户动作完成，保存目标和差异可见；所有 job 有配额、取消、审计和不可触达订单/配置的证据。

### B-9 — Prompt injection 已被识别，却没有成为规范性安全证据

- **位置**：prd.md FR-25-28、NFR-13-15、§11.1；addendum.md A.6:116
- **证据**：addendum 列出 prompt injection/MCP trust 风险，但 PRD 的 required security evidence 只写一般的 AI read-only 和数据发送范围，没有要求将新闻、网页、Research Artifact、tool output 视为不可信输入并做攻击测试。
- **触发条件**：新闻/网页内容指示 agent 读取更宽数据、调用不同 symbol/account、泄露 prompt/secret，或诱导远程 provider 接收未批准字段。
- **后果**：即使所有工具名义上“只读”，仍可发生跨租户读取、敏感研究/持仓外传和未经授权的数据范围扩大；属于 AI bypass blocker。
- **必须修复**：每次 tool call 服务端重新执行 tenant/role/scope/argument 授权；不信任模型生成参数和 tool output；远程 egress 做字段 allowlist/redaction；加入 indirect prompt injection、cross-tenant ID、tool-argument smuggling、MCP server impersonation 和 remote fallback 的 deny evidence。

### B-10 — 插件停用/回滚没有规定即时撤销存量能力

- **位置**：prd.md FR-29、FR-30、FR-40、§9.7；addendum.md A.6
- **证据**：生命周期覆盖 enable/disable/upgrade/rollback，但没有要求终止已启动 worker/job、撤销 capability token、关闭出网代理连接、清除缓存授权及重启后保持 revoked。
- **触发条件**：管理员因风险停用或回滚插件时，旧进程、排队任务或已发 token 仍在运行。
- **后果**：被禁插件继续读取数据、执行脚本或尝试 side-effect path，形成 plugin bypass；按验收约定属于 blocker。
- **必须修复**：disable/quarantine/rollback 必须原子撤销新调用、吊销 token、取消队列、终止沙箱并验证无子进程/网络/句柄；重启后不得复活。将 race、crash-recovery、queued-job 与 stale-token 测试纳入安全 evidence。

## 高优先级问题

### H-1 — 量化 gate 证明可重复，但不足以证明数值正确

- **位置**：prd.md FR-13/14/16-22、§12 Quant 风险、Open Question 5
- **证据**：Risk/Backtest 多数验收只要求固定 seed/version 可重复；只有 Greeks 明确提到参考值和容差。独立 oracle、公式版本、舍入/NaN/overflow、跨币种与日历参考向量仍被留给后续 owner 决定。
- **触发条件**：算法稳定地使用错误公式、单位、年化基数、收益定义、VaR 尾部、交易费用或合约 multiplier。
- **后果**：错误结果可完全 deterministic 并通过现有 gate，误导组合、F&O 和风险判断。
- **必须修复**：每个 quantitative capability 的 passed 条件必须引用独立 trusted oracle/reference vectors、容差与不变量，并由 Quant/Risk 独立签署；覆盖 NaN/Inf、极端值、单位/币种、calendar/day-count、corporate action、fees/slippage、multiplier 和随机分布检验。

### H-2 — 回测/因子缺少 survivorship 与 universe-as-of 的硬门禁

- **位置**：prd.md FR-6、FR-9、FR-16-19
- **证据**：文档强调 point-in-time fundamentals 和 look-ahead，但未要求 universe membership as-of、delisted symbols、ticker/identifier history、IPO entry、corporate-action-adjusted total return 和退市退出处理。
- **触发条件**：回测使用今天仍存在的成分股或当前 symbol master 回放历史。
- **后果**：无显式未来字段也会产生 survivorship/selection bias，显著夸大因子、screener 和 backtest 表现。
- **必须修复**：将 point-in-time universe/symbol master、delisting/IPO/corporate-action fixtures、total-return 规则和 invalidation evidence 加入 FR-9/16/19 及 Quant gate。

### H-3 — 上游 oracle 尚未实际冻结，dirty overlay 不能复现

- **位置**：prd.md §0；addendum.md A.1:22、A.8
- **证据**：事实输入仍是本机 Temp checkout 和本地 artifact 路径；A.1 只说 Code Intel snapshot 有 OptionChainPage.tsx dirty overlay，没有记录 upstream commit/tree、dirty diff 内容/哈希或该 overlay 是纳入还是排除 oracle。
- **触发条件**：临时 checkout 被清理、更新或重建，或其他审查者按干净 upstream commit 对账 F&O。
- **后果**：README claim-vs-code、route/service count、Option Chain/F&O 能力和 evidence hash 得到不同结果，无法重现最终范围。
- **必须修复**：finalization 前登记 upstream remote+commit+tree、README hash、route registry hash、package/test inventory hash、Code Intel run/snapshot identity、dirty diff hash与明确 include/exclude 决策；把可移植 inventory/artifact 引用放入仓内，而不是依赖 Temp 绝对路径。

### H-4 — Audit 仅防普通用户篡改，无法证明管理员/服务不可改写

- **位置**：prd.md FR-39、NFR-16、§11.3
- **证据**：规范只明确“普通用户”不能删除/修改审计；没有 append-only、tamper-evident 链、外部锚定、职责分离或恢复后完整性验证要求。
- **触发条件**：管理员凭证、后台服务或迁移工具被滥用，或 rollback/restore 重写 audit store。
- **后果**：交易意图、权限、plugin/model/kill-switch 证据可以被有权限主体改写，安全签署失去可信基础。
- **必须修复**：要求 append-only/tamper-evident audit、hash chain/签名或独立只增存储、写读职责分离、privileged access 审计；备份恢复和回滚必须验证连续性并对缺口 fail closed。

## 已确认的正向约束

- 当前 PRD 已将 PAPER 修改为“仅构建/预览/校验订单意图，当前不产生虚拟 fill 或模拟状态副作用”，与 CONTEXT/addendum 的 KATANA 语义一致。
- fixture/replay 不得标 LIVE、fallback 不得冒充 primary、required evidence 任一缺失即阻断，这些方向正确。
- 上游 README 数量被正确标记为待验证 claim，Code Intel green 被正确限制为导航/完整性证据而非功能证明。
- 42-panel gate 被声明为不可被新 manifest 替换；问题在于当前集合和 legacy probe 已漂移，必须先修复 authority 与 ID 继承。

## Finalization gate

只有 B-1 至 B-10 均被转化为 PRD/addendum 的规范性、可测试要求并关闭，且 H-1 至 H-4 有 owner、明确答案和阻断条件后，才建议把文档从 draft/implementation_gate=pending 转为可下游实施状态。
