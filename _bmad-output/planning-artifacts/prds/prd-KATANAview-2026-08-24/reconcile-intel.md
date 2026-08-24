# Code Intel 与 BMAD 流程证据对账

## 1. 输入与证据路径

- **Draft 输入**：
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md`
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/addendum.md`
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/.memlog.md`
- **Code Intel 运行证据**：
  - `C:/Users/Administrator/AppData/Local/code-intel/artifacts/OpenTerminalUI-research/1787503433362-37020-core/run-complete.json`
  - manifest object：`objects/sha256/3b4cfa97753917e806e99e0f069de10567a7c4048a304c8a58996899f7d052a9`
  - anchor verification：`objects/sha256/c7e314ee535787428e37685d38fe529d948bad7d489f4991596218db8963c256`
  - repository snapshot：`objects/sha256/7fb6bcf6a686659e0316e8faa99bb6bc1cad05e516e19a332e0a222b2fe27abd`
  - hospital diagnosis：`objects/sha256/4680e73dadaeccadb0b9e013d37f51099a35adc991756429cfe6de496093f58f`
  - doctor observation：`objects/sha256/70385157a0dacef97d949e0157f44c557aa817de262c4350faa848ecd8b3384e`
  - Sentrux command observation：`objects/sha256/b0b2f1591da169a1c635d85d301d630a907508aac265be13c5ba5a79da6a1186`
- **既有 BMAD 规划/评审证据**：
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/prd.md`
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/addendum.md`
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/review-final-gate.md`
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/review-rubric.md`
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/review-product.md`
  - `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/review-ux-parity.md`
  - `_bmad-output/planning-artifacts/architecture/architecture-KATANAview-2026-08-23/ARCHITECTURE-SPINE.md`
  - `_bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md`
  - `_bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/EXPERIENCE.md`

Code Intel `run-complete.json` 的 `runIdentity` 是 `dag-v1:0813df30ba1ac8e17cd7bc548e3fa45a58d6898247adb0569ae498283d30dd65`，`snapshotIdentity` 是 `1131b5b524de34b5050c872498523f1144b035306d1dad625229d66e22d0f425`。snapshot 的 Git head 为 `fc16fd646405aec7a5525387be89c0cb376137c5`；working-tree policy 为 `explicit_overlay`，dirty overlay digest 为 `605803ee65bb7d91697bc5294543efa912affab1739fbe1c0d22673e8c8843a3`，唯一 tracked modified path 是 `frontend/src/fno/pages/OptionChainPage.tsx`。anchor verification 记录 `8829 verified`、`0 approximate`、`0 dropped`。

## 2. 已覆盖项目

| 对账项目 | Draft 中的覆盖 | 结论 |
|---|---|---|
| 静态导航与源码完整性 | PRD §0、FR-41、A-2/A-3；addendum A.1、A.7、A.8；Code Intel anchors/graph/inventory | 已明确 Code Intel 和源码清点只是 source-path、符号、依赖与覆盖导航，不是迁移完成证明。 |
| 静态证据与行为证明的区分 | PRD FR-42 明确要求固定 fixture/action sequence 的 success/empty/partial/error/timeout/recovery/权限/持久化证据，并拒绝“API 存在”、placeholder、primitive count；addendum A.4、A.8 要求 behavior/data/failure/security evidence | 产品契约已区分；不能把 8829 anchors、route 注册、组件存在或 Code Intel graph 当作 behavior parity。 |
| Artifact caveat | addendum A.1 记录 normal run、8829 anchors、hospital green 和 `OptionChainPage.tsx` dirty overlay；A.8 记录 mock/stub/synthetic/default-filled/zero-Greeks/未挂载 route 的拒绝规则；PRD A-10 保持 pending/fail-closed | 主要 caveat 已覆盖，但仍缺少可复算的 run/snapshot/head/digest 标识及 Sentrux 质量门禁说明（见 gaps）。 |
| 既有 42-panel/behavior/visual gate | PRD FR-42/43/44、§11；addendum A.1、A.8、A.9 继承 42 rows、behavior matrix、visual metadata 与 fail-closed；旧 review 明确所有 row/probe/theme/WebView/perf/recovery evidence 未通过前仍 BLOCKED | 方向一致，当前 PRD 没有把旧 pending 误报为 passed。 |
| BMAD 下游交接 | PRD §15 按 UX、Architecture、Epics/Stories、QA/Release 指定输入；addendum A.5、A.7、A.9 指定 manifest、oracle、contract、波次与 cutover | 交接结构已存在；但应显式带上旧评审的 blocker 清单及 assumption ledger，避免下游只接收抽象 FR。 |
| memlog/assumption 处理 | 当前 `.memlog.md` 记录主题边界、Code Intel 仅导航、42-panel pending、Windows-first 和 fallback 假设；PRD A-1..A-10、NFR 数值标 `[ASSUMPTION]`，并要求 architecture/UX/epics 确认 | 假设没有被伪装成事实；仍缺 owner、验证 artifact、截止波次和关闭状态的统一追踪。 |

## 3. Gaps（缺口）

### Gap 1 — Code Intel authority freeze 没有保存可复算的精确身份

- **观察**：PRD §0 和 addendum A.1 只写 artifact 目录、`8829 verified anchors`、hospital green 和 dirty overlay 文件名；没有写 `runIdentity`、`snapshotIdentity`、Git head、manifest/anchor object SHA、dirty overlay digest。hospital diagnosis 的 finding 是 `clean snapshot`，但 repository snapshot 明确 `dirtyOverlay.present=true` 且包含 `OptionChainPage.tsx`，两者若不加限定容易被误读为 clean baseline。
- **动作**：在 addendum A.1/A.8 及 capability matrix `oracle` 固定上述身份、对象哈希、overlay policy、modified path 和 `last_verified_at`；将所有受 overlay 影响的 source anchor 标为 overlay-qualified，或对 committed clean snapshot 重跑并以新 run 作为 canonical authority。不得仅引用“hospital green”。
- **PRD disposition**：不改变完整吸收范围；继续把 Code Intel 定位为导航/完整性输入，`implementation_gate` 保持 pending。
- **Addendum disposition**：补充精确 provenance 与“hospital clean finding 不等于 working tree clean”的解释。
- **阶段 blocker**：**是**，阻断 S0 inventory/authority freeze 以及受 `OptionChainPage.tsx` 影响的 capability 进入 `passed`；不阻断编写产品范围本身。

### Gap 2 — Code Intel/Sentrux 的结构性结果没有明确标出“质量未门控、无行为运行”

- **观察**：Code Intel graph/sentrux admission 是 `observed/admitted`，可证明静态结构输入；但 Sentrux `gate .` 以 exit code 1 返回 baseline 缺失，`check .` 虽成功，却输出 `No .sentrux/rules.toml found`、`Quality: not gated`。这些事实没有出现在当前 addendum 的证据表。artifact 也没有 UI action、API response、fixture 状态转移或安全 side-effect 证明。
- **动作**：在证据登记中记录 gate 失败/quality-not-gated caveat；将 Code Intel evidence class 固定为 `static-navigation`，将行为、数据、失败、视觉和安全结果分别引用 deterministic harness/contract/runtime artifact。Sentrux/graph 结果不得自动提升任何 Capability Record 的 `evidence_status`。
- **PRD disposition**：FR-42、FR-44、§11 已足够严格，保持行为证据为独立 required evidence，不新增“代码扫描通过即可发布”的路径。
- **Addendum disposition**：补充 command observation、exit code、baseline/rules 缺失和行为 evidence 的独立性。
- **阶段 blocker**：**是（cutover blocker）**。不阻断静态 inventory 导航，但任何 required capability 在行为/数据/安全 evidence 缺失时必须继续 `pending/blocked`。

### Gap 3 — 既有 BMAD review 的“静态评审、证据仍 BLOCKED”结论没有进入新交接索引

- **观察**：旧 `review-final-gate.md` 明确是 static contract/evidence review、没有执行 build/test/runtime，并列出 42 rows、FR probes、dark/light/tv、浏览器边界、性能/恢复等 pending blocker；`review-rubric.md`、`review-product.md`、`review-ux-parity.md` 还要求完整 layout、逐行 owner/task、FR-to-scenario traceability、PARTIAL/provenance、WebView allowlist。当前 PRD/addendum 在规范层面覆盖大部分要求，但未列出这些 review artifact 作为下游必读/继承清单，容易把“规范已写”误当“证据已通过”。
- **动作**：在 addendum 增加 BMAD review inheritance 表：每个旧 review finding 映射到 FR/addendum gate、artifact owner、验证命令/路径和状态；在 UX/Architecture/Epics/QA handoff 中强制携带该表。保留“review 仅静态，不代表运行验证”的声明。
- **PRD disposition**：不回退旧 PRD 的范围；沿用当前 FR-41..44、§11 和 `implementation_gate: pending`，把旧 review 视为过程证据与未闭合风险，而非新产品需求。
- **Addendum disposition**：增加显式 review traceability 与 pending blocker 继承规则。
- **阶段 blocker**：**是（下游 handoff/release blocker）**；不是产品愿景 blocker，但在 review blocker 没有逐项映射和关闭证据前不能进入 cutover。

### Gap 4 — memlog 假设尚未形成可关闭的下游 assumption ledger

- **观察**：`.memlog.md` 与 PRD A-1..A-10 已记录长期 Native 目标、Windows-first、README 数量待核验、Code Intel 仅导航、fallback 拒绝和性能/监管未知项；但没有统一的 assumption ID → owner → validation artifact → target wave → status 关系。NFR-1..NFR-3/NFR-9、SM-3 的数值仍是假设，Open Questions 也没有逐项绑定责任人和关闭条件。
- **动作**：在 addendum/manifest handoff 中要求每个 `[ASSUMPTION]` 引用 `A-*` 或独立 ID，并填写 owner、决策期限、验证 fixture/benchmark/合规 artifact、受影响 FR/NFR、未关闭时的 `pending/blocked` 行为；Architecture/UX/Epics 不得把假设数值改写成已承诺事实。
- **PRD disposition**：保留当前假设索引、Open Questions 和“确认前作为发布上限”的措辞；不擅自决定平台、监管或真实执行范围。
- **Addendum disposition**：把 memlog 作为决策历史输入而非通过证据，补 assumption ledger 的交接格式和关闭规则。
- **阶段 blocker**：**是（受影响交接的 blocker）**；不应阻断不依赖该假设的静态盘点，但未关闭的性能、可用性、安全/合规或执行边界假设阻断对应 wave/cutover。

## 4. Proposed PRD/Addendum disposition 与下游 handoff

1. **PRD 保持产品契约不变**：继续以用户结果、KATANA 语义、Capability Record 和 FR-41..44 为权威；Code Intel、README、源码计数和旧 review 只能作为输入/导航或风险记录。`implementation_gate: pending` 不变。
2. **Addendum 做证据索引增强**：补 Code Intel run/snapshot/head/anchor count/object hash/dirty digest，Sentrux baseline/rules 缺失记录，BMAD review inheritance 表和 assumption ledger；不把这些过程记录写成 capability passed。
3. **Capability manifest 必须采用两条独立证据链**：`observed_sources[].anchor` 可来自静态 Code Intel/源码；`evidence.behavior|visual|data|failure|security|release` 必须引用可复现运行 artifact。`evidence_status` 继续派生且 fail-closed。
4. **UX/Architecture/Stories/QA 交接**：UX 接收 UJ、状态/失败/焦点和旧 UX review blockers；Architecture 接收 authority freeze、runtime boundary、provenance 和 assumption owner；Epics/Stories 为每个 capability 引用 FR、UJ、证据类型、owner 与 assumption ID；QA/Release 继承 42-panel、behavior/visual、Sentrux caveat、回滚和安全零副作用 gate。

## 5. 阶段结论

- **已证明**：Code Intel run 可作为上游源码结构/导航和 anchor 完整性基线；当前 PRD/addendum 已在原则上区分静态导航与行为证明，并保持 42-panel/behavior/visual evidence fail-closed。
- **未证明**：任何用户行为、API 正确性、视觉 parity、数据真实性、性能、恢复或安全边界；尤其不能因 `8829 verified`、hospital green 或 Sentrux check 成功而标记 `passed`。
- **当前结论**：静态对账可继续进行；Gap 1–4 的相应记录、owner 和 artifact 未闭合前，不能完成 S0 authority freeze、下游完整交接或任何受影响能力的 cutover。
