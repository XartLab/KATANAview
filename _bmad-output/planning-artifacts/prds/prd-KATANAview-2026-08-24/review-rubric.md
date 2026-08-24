# PRD Quality Review — KATANAview 完整吸收 OpenTerminalUI 产品能力

- **Reviewed:** PRD and addendum, current KATANAview semantics, migration parity baselines, upstream README, and the referenced Code Intel run
- **Finalization gate:** **BLOCKED**
- **Finding counts:** blocker 2 · high 2 · medium 3 · low 0

## Overall verdict

这份 PRD 的产品主轴、用户旅程、安全边界、非目标、证据哲学和分层能力范围明显强于通常的迁移 PRD：它明确保护 KATANAview 的 PanelSpec/PanelInstance、A/B/C/D、GO Bar、kd-feed、PAPER/RiskGate 语义，也没有把上游页面数、组件数或测试数冒充迁移完成度。Vision、用户、成功指标与 counter-metrics 能互相支撑，安全和 provenance 约束也足够具体。

但当前稿件**还不能 final**。最大缺口不是“再加一些文字”，而是三个尚未闭合的产品契约：完整能力清单仍被推迟为未来 FR，导致 capability_id 和逐项 Adopt/Adapt/Replace/Reject 决策不存在；21 个 Open Questions 中包含会改变租户、数据、兼容、安全和发布范围的阶段阻断决策；发布 gate、交付波次和既有 behavior parity gate 之间存在可执行层面的冲突。建议保持 frontmatter 的 implementation_gate: pending，先完成 blocker/high 修复，再做最终化。

## Explicit-requirement coverage

| Requirement | Judgment | Evidence / gap |
|---|---|---|
| Vision / users / success / non-goals | **strong** | §1 给出 Native Terminal thesis；§2 的 9 条具名旅程覆盖操作、研究、量化、组合、F&O、AI、运维；§6 明确非目标；§10 同时给出 success metrics 与 counter-metrics。 |
| All capability layers | **thin** | §4.1 的 13 层覆盖面广，addendum A.7 还列出 18 个 parent domain；但没有实际 Capability Records，无法证明 upstream 的每个用户结果已被纳入而非仅由 FR-41 承诺以后清点。 |
| Adopt / Adapt / Replace / Reject | **thin** | §4.2 规则清晰，addendum A.2 有高价值的 Replace/Reject 例子；但逐 capability 的 decision、reason、owner、dependency、wave 仍不存在。 |
| FR acceptance | **adequate** | FR-1..FR-44 连续且普遍带 testable consequences；具体能力接受度较好。全量覆盖与若干宽泛 NFR 仍依赖尚不存在的 manifest/预算。 |
| NFR | **thin** | 性能假设给了初始数值，但没有 canonical hardware/workload/measurement contract；RTO/RPO、长任务/AI、插件资源隔离预算仍未定。 |
| Safety | **strong** | PAPER 默认锁定、RiskGate 唯一边界、AI read-only、plugin/script default-deny、审计与 provenance 在 FR/NFR/guardrail/cutover 中一致出现。 |
| Parity / cutover | **thin** | Evidence 分类、fail-closed、42-panel 继承和回滚原则强；但 golden-slice 波次冲突，且主 PRD gate 没有显式继承现有 behavior-parity-matrix。 |
| Risks / dependencies / open questions / assumptions | **thin** | 风险表具体；但 21 个问题未按 phase blocker/owner/revisit condition 分流，Assumptions Index 也未完成一对一 roundtrip。 |
| Downstream handoff | **broken** | §15 要求每个 story 引用 capability_id，但当前 PRD/addendum 没有任何已分配的 capability_id；Architecture/Epics 无法按文档自身契约 source-extract。 |

## Decision-readiness — broken

§1 和 §4 的核心决策很明确：完整吸收用户结果，不复制上游 runtime；KATANAview 语义与安全边界优先；任何能力都必须以 evidence 通过。问题集中在 finalization gate：§13 的 21 个 NOTE FOR PM 没有状态、owner、决策期限或明确的“可安全留给 architecture”分类，其中租户模型、允许市场和数据许可、外部 API 兼容、数据保留、远程 AI 默认值、视觉 parity 策略和受控 WebView 都会改变 FR/NFR、威胁模型、数据模型或 release gate。

### Findings

- **[blocker] Resolve phase-blocking product decisions before finalization (§13 Open Questions)** — 当前把 21 个不同性质的问题放在同一个列表中。Q2/Q3/Q7/Q8/Q11/Q15/Q17/Q18/Q21 会直接决定租户隔离、合法数据范围、兼容责任、保留义务、AI 数据外发、视觉验收和 browser-bound surface；在它们未决时，Architecture 和 Epics 会被迫自行发明产品边界。*Fix:* 为每项增加 classification（phase blocker / architecture-owned / release-later）、owner、decision-by 或 revisit condition；在 final 前解决 phase blockers，把纯机制问题移动到 addendum 并保留不可违反的产品约束。

- **[high] Reconcile release-wide golden slices with staged waves (§5.13 FR-44; §7.1–§7.2)** — FR-44 写成任何“发布前”都必须完成 Shell/Market、Security/Screener、Backtest/Portfolio Risk、F&O、AI read-only、Ops/Auth 六类 golden slices；First Safe Release 只要求前四类链路，而 Wave 3 才交付 F&O、Wave 4 才交付 AI。按当前文字，早期 capability release 永远无法满足 FR-44，或团队会忽略 FR-44 来推进波次。*Fix:* 明确区分 per-wave release gate 与 final Native cutover gate；给每个 wave 列出必需 golden slices，并把六类全量集合明确限定为最终 cutover，或把 F&O/AI 提前纳入 First Safe Release。

## Substance over theater — strong

内容基本是 earned substance。用户角色均嵌入真实工作流并驱动具体 FR；Vision 与 Why now 特指 Native、状态诚实、证据和安全边界；NFR 没有使用“高性能/可扩展/安全”式空泛模板；成功指标刻意反优化组件数、页面可打开、AI 输出量和交易便利性。addendum 中的机制与安全研究被正确隔离，没有挤占主 PRD 叙事。

### Findings

无新增 finding。

## Strategic coherence — adequate

完整吸收与 KATANAview 语义优先形成清楚 thesis；FR、UJ、SM、Non-Goals 与 parity gate 大体沿同一主线展开。波次结构也遵循先语义/证据/安全、再市场与研究、再高风险能力的次序。主要损伤来自 FR-44 与 wave sequencing 的矛盾；解决上面的 high finding 后，本维度可提升到 strong。

### Findings

- **[medium] Separate feature priority from mandatory safety prerequisites (§7.1; §7.2; §12 Priority rule)** — §12 把 AI、plugin、Ops/governance 整体列为 P3，但 §7.1 又要求 AI read-only、权限、审计与数据质量先于便利功能，§9 也把对应隔离边界设为硬门槛。当前优先级可被解释为连 AI/plugin 的 deny boundary 与 Ops 可诊断能力也能后置。*Fix:* 将“用户可见的 AI/plugin/Ops 扩展能力”和“所有入口必须先具备的 AI/plugin deny boundary、审计、health/degraded、kill switch”拆开；后者明确为 P0 prerequisite，前者保留后续 wave 优先级。

## Done-ness clarity — thin

FR-1..FR-44 的编号连续，绝大多数 FR 都有成功、空、错误、权限和 provenance 后果，说明作者对“done”要求很认真。但“完整能力”的最关键验收单位——Capability Record——还不存在；FR-41 只是要求未来建立它。因而例如 cross-asset 的 FR-23/FR-24 只能证明通用 instrument/timezone 状态，不能直接证明 upstream README 中 ETF holdings/flow/overlap、mutual-fund SIP/category/overlap、crypto DeFi/derivatives、forex central-bank monitor、commodity seasonality 等具体用户结果都已获得 acceptance。

### Findings

- **[blocker] Materialize the capability inventory before downstream handoff (§5.13 FR-41; §15 Epics/Stories; addendum A.7)** — 文档要求每个 story 引用 capability_id，同时把逐项 inventory、去重、A/A/R/R 决策和 owner 全部留给未来建立的 manifest；addendum 只有建议 schema 和 parent domains，没有任何实际 row。于是“完整吸收”目前不可审计，Architecture/Epics 也无法遵守 handoff contract。*Fix:* 在 final 前冻结并附上最小可用 capability-parity-matrix：每个观察到的 page/route/service/plugin/AI tool/user outcome 至少有 capability_id、source refs、去重关系、decision+reason、owner、dependencies、wave、acceptance/evidence classes；未确认条目标 blocked/claimed-only，不要求实现 evidence 已 passed，但不得缺行。

- **[medium] Complete measurable NFR budgets and test conditions (§8; §13 Q9)** — NFR-1..3 给出假设值，却没有 canonical hardware、workspace/panel/data volume、sample window、warm/cold start 和测量点；NFR-9 要求 RTO/RPO 但没有数值或服务等级；长任务/AI 响应、plugin/script resource isolation 也只有“可见/不影响 Shell”。这些条件不能稳定地产生 pass/fail。*Fix:* 为每类 NFR 指定 baseline environment、workload、metric definition、threshold、evidence method 和 owner；至少定义 critical-state RTO/RPO 与允许数据损失，未确认值保留为带 revisit condition 的明确 assumption。

## Scope honesty — adequate

§6 的 Non-Goals 做了实质工作；MVP 被描述为安全波次而非偷删最终 scope；README 数量、mock/stub、fixture/replay 与 LIVE 的边界均诚实。frontmatter 也明确 implementation_gate: pending。主要机械问题是 Assumptions Index 没有按 rubric 要求一对一 roundtrip，而且把部分硬决策当成 assumption。

### Findings

- **[medium] Repair the Assumptions Index roundtrip (§1.1; §8; §10; §14)** — 当前正文有 8 个 ASSUMPTION 标签，索引有 A-1..A-14；A-1/A-11 重复同一 Fast-path 推断，A-5/A-7 更像已确认的产品决策，A-2/A-3/A-6/A-8/A-10/A-14 等没有对应 inline tag。下游无法区分“已决定”“源事实”“待验证推断”。*Fix:* 给每个正文 assumption 使用稳定形式 ASSUMPTION A-x，并保证索引一对一；合并 A-1/A-11；把 KATANA authority、PAPER/RiskGate 等已确认项移到 Decisions，把来源统计移到 Evidence/Facts；每个仍未决 assumption 增加 owner/revisit condition。

## Downstream usability — broken

Glossary 完整，UJ-1..UJ-9、FR-1..FR-44、NFR-1..NFR-21、SM-1..SM-10 连续且无重复；命名总体稳定。阻断点是 capability_id 不存在，以及主 PRD 的 release gate 没有显式保留 addendum 已声明 fail-closed 的 behavior-parity-matrix。

### Findings

- **[high] Keep the legacy behavior parity rows in the main release gate (§11.2; addendum A.7–A.8)** — §11.2 只要求 current-wave records、dependencies、42-panel rows 和 golden slices passed；addendum 则明确 capability matrix 不替换 behavior-parity-matrix，且“既有 FR probe”继续 fail-closed。现有 behavior baseline 的 authority 仍指向旧 FR-1..FR-18。若只执行主 PRD gate，18 个 pending behavior rows 可以被遗漏；若执行 addendum，又没有新 FR/capability 映射可遵循。*Fix:* 在 FR-43 和 §11.2 显式加入 legacy behavior rows；要求每行在 cutover 前 passed，或以有审计的映射迁移到新 capability_id/FR 并更新 authority，禁止静默作废。

## Shape fit — strong

这是 brownfield、Windows-first、多角色、chain-top 的完整能力吸收 PRD，采用 capability spec + 具名 UJ + evidence gate 的形状是合适的。9 条旅程虽多，但每条承载不同的安全、数据或工作流边界，不是 persona furniture；addendum 也正确承接 architecture 机制、拒绝理由和建议 manifest schema。

### Findings

无新增 finding。

## Mechanical notes

- ID continuity verified: UJ-1..UJ-9、FR-1..FR-44、NFR-1..NFR-21、SM-1..SM-10 均连续且无重复。
- Assumption roundtrip is not valid: 8 inline tags versus 14 indexed entries；见 medium finding。
- Glossary terms PanelSpec、PanelInstance、Workspace、Link Group、DataStatus、Provenance、PAPER、RiskGate 与 CONTEXT.md 语义总体一致。
- Upstream authority is not yet portable/frozen: PRD §0 引用临时 checkout 和机器绝对路径；addendum A.8 要求记录 upstream commit、README/router/App inventory、Code Intel snapshot 和 dirty overlay，但当前没有 commit/hash-backed inventory artifact。建议在 capability manifest blocker 修复中同时落盘 authority freeze。
- Existing visual baseline geometry/crop/thresholds are quoted accurately；文档也正确声明 metadata validator 不能替代实际 pixel/content review。
- Low findings: 0。
