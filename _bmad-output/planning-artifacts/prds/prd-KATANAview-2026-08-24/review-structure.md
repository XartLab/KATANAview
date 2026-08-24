# KATANAview PRD 结构与可追踪性审查

## 审查结论

**结论：需修订后再定稿（Not ready for finalization）。**

本文采用 **Strategic/Context（Pyramid）** 模型审查：这组文档的目的，是让 Product、UX、Architecture、Engineering、Data/Quant、Security/Compliance 与 QA/Release 对“完整吸收 OpenTerminalUI 能力”的范围、产品边界、验收证据和交付顺序形成同一份可追踪契约。主 PRD 的顶层结构、用户旅程、44 项 FR、21 项 NFR、安全护栏和分波次交付总体完整；§0.1 的 namespace 也已经解决了与 2026-08-23 kernel replacement PRD 的编号复用问题。当前仍有 3 个高影响矛盾/缺口与 3 个中等结构问题，尤其是 PAPER 模拟语义、来源冻结和 evidence schema 不一致，需在定稿前收口。

## 审查范围与证据

- 主 PRD：`_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md`
- Addendum：`_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/addendum.md`
- 当前语义权威：`CONTEXT.md`
- 既有门禁：`migration/baseline/panel-parity-matrix.json`、`behavior-parity-matrix.json`、`visual-baseline-manifest.json`
- 前一版 PRD：`prd-KATANAview-2026-08-23/prd.md`
- 上游 README 与当前 checkout；checkout 当前可解析到 commit `fc16fd646405aec7a5525387be89c0cb376137c5`，但该 revision 尚未写入 PRD/Addendum 的现行证据登记。

文档规模（Unicode word-like 分词，仅作结构密度参考）：主 PRD 约 12,051 个词元、95 个标题；Addendum 约 2,170 个词元、13 个标题。未提供长度目标；以下建议以归一权威、移动机制细节和消除矛盾为主，不建议为了缩短而删除产品约束。

## 通过项

1. **文档骨架符合产品 PRD：** 目的/愿景 → 用户/JTBD/UJ → 术语 → 能力范围与取舍 → FR/NFR → Non-goals/MVP → Metrics/Rollout/Risk → Open Questions/Assumptions → Downstream handoff，主线清楚。
2. **稳定 ID 已有 namespace：** §0.1 明确 `katana-otui-absorption` 与 `katana-kernel-replacement` 分离；本文内部 FR-1..44、UJ-1..9、NFR-1..21、SM-1..10/SM-C1..C5、A-1..14 均无缺号或重复。Addendum A.7 也包含 `prd_namespace` 与 `fr_refs[]`。
3. **scope 不再等同文件数量：** §4.1/§4.1.1 将页面入口族、API/service/data-plane 与用户能力分开，FR-41 明确要求能力级去重。
4. **KATANAview 产品身份清楚：** CONTEXT.md 中 PanelSpec/PanelInstance、A/B/C/D、GO Bar、Workspace、kd-feed、PAPER/RiskGate 被保留为权威语义，避免形成第二套壳。
5. **Addendum 的大方向合理：** runtime strategy、sandbox、transport、manifest tooling、evidence harness 等机制细节原则上应留在 Addendum/Architecture，而不是扩张主 PRD。

## Findings

### S-01 — HIGH — 统一 PAPER “无模拟副作用”与 F&O 模拟执行语义

**位置：** PRD §2.3 UJ-6（约第 98 行）、§5.6 FR-21（约第 426 行）；Addendum A.2（第 51 行）与 A.6（第 118 行）。  
**标签：QUESTION / MERGE**

主 PRD 的 Glossary、UJ-5、FR-15、§9 以及 Addendum 都把当前 KATANA PAPER 定义为“所有交易意图拒绝，既无真实副作用也无模拟状态副作用；可变更的隔离模拟 namespace 需要未来独立产品决策”。但 UJ-6 的路径仍写“进入 PAPER 模拟”，FR-21 又规定策略草案“经过 RiskGate 才能进入任何模拟执行”。后两处把 RiskGate 通过描述成当前可达路径，足以让 downstream story 实现虚拟 fill/仓位变更，直接冲突当前安全域。

**必须修正：** 当前 PRD 内只允许预览、固定历史 fixture、回测或 Research Artifact；将 UJ-6/FR-21 的“PAPER 模拟/模拟执行”改成上述只读结果。任何会写虚拟订单、fill、持仓或余额的隔离 namespace 必须引用新的产品决策 ID、授权角色和单独 FR，不能只写“经过 RiskGate”。

### S-02 — HIGH — 在定稿前冻结可复现的上游 source authority

**位置：** PRD §0（约第 17 行）、§4.1.1、FR-41；Addendum A.1、A.7、A.8。  
**标签：MOVE / QUESTION**

A.8 要求 Authority freeze 记录 upstream commit、README section、route registry、inventory artifact、Code Intel snapshot 与 dirty overlay；A.7 的建议 schema 也要求 `observed_sources[{path, anchor, hash}]`。实际 A.1 却只登记 `C:/Users/.../Temp/OpenTerminalUI-research` 和本机 Code Intel 绝对路径，没有 upstream commit、文件 hash、README section/anchor 或可移交的仓内 artifact。当前 checkout 的 commit 可取得，但 Code Intel 还明确存在 dirty overlay，因此“51 pages / 53 routes / 48 services / 具体安全风险”无法由另一位审阅者重放到同一 source state。

**必须修正：** 在 A.1 增加一个规范的 Source Authority 记录：仓库 URL、完整 commit SHA、dirty overlay 的 patch/hash、README section anchors、route/page/service inventory artifact 的仓内相对路径与 digest、Code Intel run/snapshot ID。绝对临时路径只能作为采集位置，不可作为最终引用。若初始 capability manifest 尚未产出，至少把它列为 PRD finalization gate，而不仅是未来 implementation deliverable。

### S-03 — HIGH — 归一唯一的 Capability Evidence taxonomy 与 schema

**位置：** PRD FR-41/FR-42、§11.1/§11.2；Addendum A.3/A.4/A.7/A.8。  
**标签：MERGE**

同一发布门禁目前有多套字段：FR-41 的 manifest 字段含 behavior/visual/data provenance，但没有明确 security/migration/operational evidence；FR-42 要求 behavior/data/visual/failure/security/provenance；§11.1 又加入 migration；A.3 列出 security 与 migration；A.4 把 Contract、Operational 也作为独立 evidence 类型；A.7 的 `evidence{behavior, visual, data, failure, release}` 反而省略 contract/security/operational/migration。实施 manifest 或 validator 时，任何一处都可能被当成“完整 schema”，产生不同的 `passed` 结果。

**必须修正：** 在主 PRD 只保留一张规范 evidence applicability 表，定义唯一类型集合、每种 surface 的 required/conditional/N/A 规则和 `evidence_status` 派生规则；FR-41、FR-42、§11 与 Addendum 只引用该表/版本。Addendum 的 matrix 示例必须逐字段与该规范相同，不能再维护第二个简化集合。

### S-04 — MEDIUM — 把实现/验证机制从产品 FR 移到 Addendum 或验证规范

**位置：** PRD FR-4、FR-38、FR-42、§11；Addendum A.5/A.8。  
**标签：MOVE / CONDENSE**

主 PRD 声明“不规定 Rust/GPUI 之外的实现方式”，但若干 Consequences 已越过可观察结果进入机制设计，例如“大数据列表只渲染可见窗口”、Dashboard 失败时必须用“health endpoint”、expected/actual normalized trace 的比较方式，以及完整截图 crop/region 实施参数。视觉 baseline 的产品阈值可以是验收约束，但具体 transport、rendering strategy、validator schema 和 harness 过程不应散落在 FR 中；A.5/A.8 已是更合适的机制承载位置。

**必须修正：** FR 保留用户可观察结果和指标，例如“5,000 行下滚动/选择保持且满足 p95 预算”“主 Dashboard 不可用时仍有独立诊断通道”“视觉 parity 必须满足 authority manifest 的版本化阈值”；把 virtualization、endpoint 形态、normalized trace 算法、crop 元数据字段和 validator 过程移入 Addendum/Architecture/QA evidence spec，并由稳定引用连接。预计可从主 PRD 移动/合并约 250–400 个词元而不损失产品契约。

### S-05 — MEDIUM — 将 Assumptions、Decisions、Facts 与 PM Notes 分开治理

**位置：** PRD §13、§14；Addendum 标题区、A.3、A.7、A.9。  
**标签：MERGE / QUESTION**

§14 将不同性质的内容混在 Assumptions Index：A-5（PAPER/RiskGate/AI guardrail）、A-6（全能力入 manifest）、A-7（CONTEXT/42-panel authority）是规范决策；A-2/A-3/A-10 是观察事实/当前状态；A-11/A-12/A-13 才是待验证假设。21 个 `[NOTE FOR PM]` 也都没有 owner、decision-by、默认值或阻断范围，其中租户模型、数据许可、保留期、监管签署和裁决人会阻断 scope 或 release，却与非阻断架构问题同级。Addendum 又没有 frontmatter、适用 PRD namespace/version、normative/informative 标识或冲突优先级，同时使用“必须/阻断”与“建议/推荐”。

**必须修正：** 拆成 Verified Facts、Product Decisions、Assumptions、Open Decisions 四个表；每个 assumption 记录 owner、验证证据、到期/退出条件，每个 open decision 记录 owner、decision-by、默认值、影响 FR/UJ/wave、是否阻断 PRD finalization/MVP/cutover。给 Addendum 增加 status、prd_namespace、compatible_prd_version、authority/precedence，并逐节标记 normative 或 informative。这样关键拒绝理由和 release blocker 不会因位于“建议”文件而被视为可选。

### S-06 — MEDIUM — 为不同状态域建立互斥术语表

**位置：** PRD Glossary DataStatus、FR-3、FR-5/FR-11/FR-23/FR-33、§11.3。  
**标签：MERGE**

Glossary 只定义 DataStatus（LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR/EMPTY/DISCONNECTED），正文同时使用 UNAVAILABLE、LOCKED、ALERT_DEGRADED、QUARANTINED、INVALID、UNVERIFIED、QUEUED/RUNNING/SUCCEEDED/FAILED/CANCELLED、BLOCKED 等状态。FR-3 还把 LOCKED 与 DataStatus 值并列，SM-8 把 UNAVAILABLE 与 DataStatus 值一起统计。它们显然分属数据、任务、RiskGate、插件、能力 readiness 和研究结果等不同状态机；当前写法会使 schema/visual badge/验收断言无法判断同名 ERROR/PARTIAL 属于哪个域。

**必须修正：** 在 Glossary 或 Addendum 增加状态域表（至少 DataStatus、TaskStatus、CapabilityStatus、RiskGateVerdict、PluginStatus、ResearchValidity、AlertStatus），列出允许值、owner、转换与 UI label；FR 中使用限定名或明确域。不要扩大单一 DataStatus 枚举来吸收所有状态。

## 结构与追踪矩阵审计

| 审计项 | 结果 | 说明 |
|---|---|---|
| FR/UJ/NFR/SM ID 唯一性 | PASS | FR 44、UJ 9、NFR 21、SM 10 + 5 counter-metrics；本文内无重复/缺号。 |
| 跨 PRD ID 稳定性 | PASS WITH FOLLOW-THROUGH | §0.1 namespace 解决了旧 FR-1..18/UJ-1..5 的碰撞；实际 capability matrix 和所有 downstream story 必须保存 qualified ID。 |
| UJ → FR | PARTIAL | 每个 Feature section 有 UJ 列表，但多为组级映射；尚无每个 capability row 的具体 UJ/FR 交叉表。 |
| FR → SM | PARTIAL | Primary SM 有若干 FR 引用，SM-3 用 FR-1..44 兜底；Secondary SM-8..10 未给精确 FR/capability 映射。 |
| Upstream source → capability_id → FR/UJ/SM | NOT YET INSTANTIATED | §4.1.1 是入口族清单，A.7 是建议 schema；现文没有任何具体 capability_id row 或 immutable source anchor。 |
| 42-panel gate 继承 | PASS AT PRD LEVEL | FR-43 明确 fail-closed 和双向追踪；现有 matrix 仍全 pending，文档没有误报完成。 |
| Evidence gate 单一权威 | FAIL | 见 S-03。 |

## 缺失或需要重构的章节

1. **缺失：Source Authority / Revision Freeze（规范章节）** — 应绑定完整 upstream SHA、dirty overlay、inventory artifact 与 digest。
2. **缺失：Product Decisions Register** — 当前只有 Open Questions 与混合性质的 Assumptions Index。
3. **缺失：Canonical Evidence Applicability Matrix** — 应成为 FR-41/42、§11 和 Addendum schema 的唯一权威。
4. **缺失：Addendum metadata and precedence** — 需声明 namespace、兼容版本、规范性和冲突处理。
5. **建议新增或附加：首版 capability traceability rows** — 至少覆盖 §4.1.1 每个入口族的 canonical workflow，并映射 source → capability_id → qualified FR/UJ/SM → decision。

## Addendum 放置判断

- **应保留在 Addendum：** runtime strategy、DataTransport/queue/SSE/WebSocket 部署边界、auth/session/secret vault 机制、plugin sandbox/marketplace、visual/behavior harness、Code Intel tooling、matrix 示例。
- **应提升为主 PRD 的规范引用或决策：** PAPER 无模拟副作用、Reject/Replace 的产品理由、evidence 类型及 release-blocking 规则、source authority version、Addendum precedence。
- **应避免双写：** FR-42、§11、A.3/A.4/A.7/A.8 对 evidence schema 的重复；保留一个规范表，其余只引用。

## 定稿前最小修复顺序

1. 先修 S-01，封闭 PAPER/F&O 模拟执行歧义。
2. 冻结 S-02 的 upstream source authority；将当前 commit 与 dirty overlay 纳入可移交 evidence。
3. 合并 S-03 的唯一 evidence schema，并让 FR-41/42、§11、A.3/A.7 完全一致。
4. 完成 S-05 的决策/假设/PM note 分流和 Addendum authority。
5. 再处理 S-04/S-06 的机制下沉与状态术语表；两项不改变 scope，但会显著降低下游误实现风险。

完成以上 1–4 后，文档可进入 PM/Architecture/Security 联合定稿；S-04/S-06 最迟应在 epics/stories 切分前完成。
