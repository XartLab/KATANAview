---
title: KATANAview 当前证据对账
status: draft
created: 2026-08-24
---

# KATANAview 当前证据对账

## 1. 输入与证据路径

本对账只记录当前证据与 PRD/addendum 的一致性，不修改 PRD 或 addendum。证据分为“已在仓库观察到的实现/基线”和“由 PRD/addendum 登记、仍需核验的外部输入”。

| 输入/证据 | 本次核对范围 | 证据边界 |
|---|---|---|
| `CONTEXT.md` | PanelSpec、PanelInstance、A/B/C/D、GO Bar、Workspace、kd-feed/lane、Evidence/PAPER 边界 | 当前产品词汇权威；不证明全量能力已迁移 |
| `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md` | FR-1..FR-44、UJ-1..UJ-9、NFR、PAPER/RiskGate、manifest/parity/cutover、下游交接 | 当前完整能力目标与验收契约；明确 pending 不能通过 |
| `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/addendum.md` | 上游证据索引、替换/拒绝边界、manifest 字段、证据波次、WebView/安全边界 | 机制背景和拒绝理由；不等于已执行的运行证据 |
| `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/prd.md`、`review-final-gate.md` | 既有 Rust/GPUI 最终 PRD、旧 cutover gate 与已知阻塞 | 既有交接仍有效；结论是证据 pending 时阻断 |
| `_bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/{DESIGN.md,EXPERIENCE.md,review-ux-spines.md}` | Native Shell、密度、状态、热数据权威、42 类型 IA、三主题和浏览器兼容边界 | UX 骨架/评审证据；视觉和状态证据仍有阻塞 |
| `_bmad-output/planning-artifacts/architecture/architecture-KATANAview-2026-08-23/ARCHITECTURE-SPINE.md` | `katana-app`/`katana-panels`/`katana-domain`/`katana-data` 分层、单一状态所有者、fail-closed gate | 架构边界；不替代 capability/行为/视觉 evidence |
| `crates/katana-domain/src/lib.rs` | 42 registry、PanelSpec/PanelInstance、Workspace/迁移、A/B/C/D/GO、Replay、PAPER/RiskGate | 可观察的 Rust 领域契约和单元级实现；不证明 shell 全部挂载 |
| `crates/katana-data/src/{lib.rs,modes.rs,fallback.rs,transport.rs}` | DataMode/DataStatus/Provenance、fixture/replay clock、fallback、HTTP transport | 数据语义基线；应用集成和全量上游数据边界仍需证据 |
| `crates/katana-panels/src/{lib.rs,market_panels.rs,orderflow_panels.rs,table_panels.rs,quant_panels.rs}` | 面板 lane、真实面板/状态投影、PanelSurface 分发 | 存在面板模块不等于 Native Shell 已挂载或 parity 通过 |
| `crates/katana-app/src/lib.rs` | 默认 Workspace 加载、实际 Native 挂载、fixture、GO、Replay、RiskGate | 当前 Native 可见范围是 golden slice，不是 42 面板全量 |
| `migration/baseline/{panel-parity-matrix.json,behavior-parity-matrix.json,visual-baseline-manifest.json,default-layout-manifest.json,inventory.json,validate-visual-evidence.py}` | 42 行、FR-1..FR-18、14 容器、视觉尺寸/阈值和 fail-closed 检查 | 当前冻结验收权威；大量字段明确 pending |
| 外部登记输入：`C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/` 与 `C:/Users/Administrator/AppData/Local/code-intel/artifacts/OpenTerminalUI-research/1787503433362-37020-core` | 上游 README、源码目录、Code Intel 导航和数量声明 | 仅按当前 PRD/addendum 登记；数量/claimed capability 仍须源码清点和行为核验 |

## 2. 已覆盖且必须保留的产品语义

1. **PanelSpec / PanelInstance**：`katana-domain` 明确定义 PanelSpec 的 `type/meta/commands/quoteBound/multiInstance/settings`，PanelInstance 的 `id/type/containerId/group/config`；singleton 规则由 `multi_instance=false` 派生。未知归档值可以迁移并报告，而不能使 Workspace 整体不可读。当前 PRD FR-2/FR-43 要求这些字段和每个 panel row 的证据继续保留。
2. **A/B/C/D 与 GO**：`LinkGroup` 固定 A、B、C、D；GO/bare symbol 的全局入口调用 A 组路由，独立面板使用实例级 symbol。PRD、addendum、UX 和 Rust 实现一致，不能被页面路由或新状态库改写。
3. **Workspace/迁移**：Rust Workspace 保存 panels、containers、layout、universe、case、groupQuotes；应用侧读取 v0/v1/v2 并在无法读取时回退到可用默认 Workspace。该恢复行为仍需迁移 evidence，不能以代码存在代替恢复报告。
4. **kd-feed / DataStatus / Provenance**：产品语义要求 kd-feed 是热点行情、DOM、Tape、Footprint、Liquidity 和 Replay 的统一来源/时钟；`katana-data` 提供 LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR、来源、时间、sequence、freshness 和 provenance，并禁止 fixture/replay 冒充 LIVE。此不变量必须继续是 UX、数据和 QA 的共同验收口径。
5. **PAPER / RiskGate**：默认 `PAPER + locked`；Rust `evaluate_intent` 无论锁定或解锁都返回 `REJECTED` 且 `side_effects` 为空，Replay 进一步静默交易快捷键。AI、插件、脚本、DOM/OMS 都不得旁路此边界。
6. **Native 目标范围**：主入口是 Windows-first Rust/GPUI Native Shell；Web/TV 只能是显式 allowlisted、隔离的 browser-bound surface，不能拥有 Shell、Workspace 或主 kd-feed。上游 React/FastAPI/SQLite/Redis/组件数量是实现线索，不是必须复用的产品契约。
7. **Evidence 与切换**：当前 PRD 明确“pending/planned/lane ready/primitive count/通用壳/接口存在”均不能通过；行为、视觉（适用时）、contract、data/provenance、failure/latency、安全和迁移证据缺一项即阻断 cutover。42-panel gate 仍是完整 capability gate 的固定子集。

## 3. 当前 Native 实际范围（不能扩大解释）

- `katana-domain` 的注册表由 `katana-panels` 暴露，测试断言为 **42 个 canonical PanelSpec、59 个 alias**；`default_workspace` 有 **14 个 PanelInstance/14 个 container**，布局坐标与 `default-layout-manifest.json` 的 12 列/五行结构一致。
- `katana-app::native_lane_view` 当前只创建五种实际 GPUI view：`watchlist`、`chart`、`orderbook`、`tape`、`footprint`；Shell 初始化也只遍历这五种类型。其余默认 Workspace 实例（如 liquidity、ai、screener、heatmap、news、options、order、prediction、alerts）不会因已注册或已分配 `PanelSurface` 就变成已挂载 Native view。
- `katana-panels::dispatch_panel` 对部分类型只完成 lane 选择，未渲染/未挂载的类型可落到 `Pending` 或由应用返回 `None`。因此当前证据应称为“Native golden slice / Wave 0-1 基础”，不能称为 42-panel 或完整上游能力已迁移。
- 上述五个 view 使用确定性 fixture，并有 Rust 面板状态/渲染模块；这能作为实现起点，但不替代矩阵要求的 source-specific 行为、空/错误/恢复、权限、视觉 artifact、`native_view_id` 和 passing result。

## 4. Gaps、处置和阶段阻塞

### Gap 1 — 42-panel 注册表与实际挂载范围尚未闭合

**证据：** 42 行 `panel-parity-matrix.json` 的 `native_view_id`、`test_path`、`visual_artifact` 均为 null，`evidence_status` 全为 `pending`；Rust 应用实际只挂载五种 panel，而领域默认 Workspace 仍含 14 个实例。

**判断：** 已有 PanelSpec/PanelInstance 语义和五面板 Native 起点，但“已注册/已分 lane/有模块”不能等同于真实 Native view。尤其不能以 `PanelSurface` 或 Pending 状态替代来源特定内容。

**建议 PRD/addendum 处置：** 保持 FR-2、FR-41、FR-43 的 fail-closed 文字；下游为每个 42 row 建立唯一 `capability_id/native_view_id`、source-specific fixture、交互/状态契约、owner/task、行为与视觉 artifact。将当前五面板明确标为 golden slice，其余记录为 `evidence_pending` 或 `blocked`，不得静默删掉。

**阶段阻塞：** **是**（阻断 42-panel cutover 和依赖其作为主入口的发布）；不阻断先做 Wave 0 证据工具和五面板实现，但不能以其通过推断全量通过。

### Gap 2 — 行为矩阵仍是待执行计划，而不是行为证据

**证据：** `behavior-parity-matrix.json` 的 FR-1..FR-18 每行 `test_path`、`visual_artifact`、`evidence_status` 都是 `pending`，22 个 child probe 只有名称；`validate-visual-evidence.py` 只检查状态字段，不能生成行为结果。Rust 单元测试覆盖若干纯函数（如 A 路由、Replay、RiskGate、fixture 数量），但尚未回填 FR probe 的 trace/result。

**判断：** 代码存在只能证明局部契约可编译/可单测，不能证明 UJ-1..UJ-9 的端到端交互、持久化、重复/排序、失败/恢复和权限拒绝。

**建议 PRD/addendum 处置：** 保持 FR-42 与 addendum A.4 的 deterministic fixture + action sequence 要求；每个 FR/child probe 回填 expected trace、actual normalized trace、失败原因、恢复动作、side effects 和 owner，并将适用视觉 artifact 关联回 panel/capability row。不能把旧 Web 测试数量迁移为 KATANAview 已验证质量。

**阶段阻塞：** **是**（阻断当前行为 gate 和任何宣称 parity 的 release）；可并行补充 scoped probes，但在回填前状态必须仍为 pending。

### Gap 3 — kd-feed 单一数据源在应用集成层尚未被证明

**证据：** `katana-data` 已实现 `DataFeed` 的 fixture/replay clock、DataStatus/Provenance 和 primary/backup/previous fallback；但 `katana-app` 的 golden slice 直接分别调用 `fixture_quotes`、`fixture_order_book`、`fixture_ticks`，并由面板各自接收数据，应用入口没有可引用的 kd-feed 发布/订阅 trace。`orderflow_panels` 有 fixture 构造和状态映射，但没有由当前 Shell 证明 quote/DOM/Tape/Footprint/Liquidity 共享同一 sequence/clock。

**判断：** 数据语义“写进 crate”已覆盖，跨面板同源、单调 seq/clock、断线后 STALE/DISCONNECTED、恢复收到新鲜 frame 才回 LIVE 的产品要求仍属未证实的 integration evidence；独立 fixture 构造也可能掩盖跨面板漂移。

**建议 PRD/addendum 处置：** 不削弱 kd-feed 这一产品权威。下游补充一个可重放的统一 SymbolState/lane frame contract，记录 instrument/source/event time/retrieved time/quality/sequence/version/freshness 和状态转换；为 UJ-1/UJ-2/UJ-4 提供同一 fixture 的跨面板 trace，并证明 fallback 不伪称 primary/LIVE。若某研究/冷数据不走 kd-feed，须在 capability contract 明确边界，而不是另造热点真相。

**阶段阻塞：** **是**（阻断市场/订单流/Replay golden slice 的数据 parity）；不阻断纯领域函数和数据解析器的独立开发。

### Gap 4 — 视觉三主题和 canonical threshold 证据尚未闭合

**证据：** `visual-baseline-manifest.json` 已冻结 raw **1280×900**、product crop **1232×742**（x=48,y=96），dark/light/tv 和区域清单；阈值是几何关键点误差 **≤2px**、语义色精确匹配、required region 变化像素比例 **≤2%**、全产品变化 **≤5%**，缺参考图、采集错误或尺寸不匹配均失败。但 light/tv reference 仍为 `pending-capture`，每个区域 comparison command 仍 pending，`visual-comparison-report.json` 和规范命名的 native raw/crop artifacts 不存在；现有 `native-golden-1552x903.png` 等文件不是 canonical comparison geometry。

**判断：** dark reference 及尺寸基线可作为 oracle；不能据此宣称三主题、五面板或 42 面板视觉 parity。validator 主要校验 metadata/file/status，不能替代像素差异、区域内容和人工审阅。

**建议 PRD/addendum 处置：** 保持 PRD FR-42、NFR-18 和视觉门禁原值；补齐 dark/light/tv 固定窗口、字体/资源、fixture、DataStatus、raw/crop、逐区域 diff 和 whole-product report，确保生成物引用 1280×900/1232×742 且主题/fixture一致。任何尺寸、参考图或内容审阅缺失仍标为 pending/failed。

**阶段阻塞：** **是**（阻断需要视觉 parity 的面板和 cutover）；不阻断无视觉表面的 contract/data-only 工作，但后者仍须提供可读 trace/report。

### Gap 5 — 上游完整能力与安全边界尚未形成可执行 manifest/下游记录

**证据：** 当前 `migration/baseline/inventory.json` 是既有 Web terminal/42-panel 基线；仓库没有 addendum 建议格式的 `capability-parity-matrix.json`。上游 README/Code Intel 路径登记了 51 page、53 route module、48 service、测试数量等 claimed baseline，但 addendum 已说明源码口径可能是 54 include_router/约77 route files/约53 service files，且 mock/stub、dirty overlay、默认 provider/AI/plugin 行为不能直接通过。当前 Rust app/data/domain 尚未提供认证、租户存储、插件沙箱、AI tool runtime、完整 portfolio/risk/F&O/cross-asset/Ops/API 等全量 cutover evidence。

**判断：** PRD 的“完整能力目标”与当前 Native 五面板范围并不矛盾，因为 PRD 将其分波次并要求全量 manifest；但没有 capability-level 对账时，不能证明没有静默漏项，也不能把安全/上游自述数量当成完成度。

**建议 PRD/addendum 处置：** 保持 Adopt/Adapt/Replace/Reject 规则和 `capability_id` 字段；先冻结 upstream commit、source inventory、dirty overlay 和真实 route/service/provider 清点，再为每项建立用户结果、KATANA mapping、contract、状态/失败/延迟、provenance、安全、迁移、owner、release wave 和 evidence_status。认证、AI、插件、脚本、webhook、tenant isolation、OMS 等 P0 安全项在相应 wave 前必须有 deny/abuse/audit evidence；不能以“API 存在”或 README 数量通过。

**阶段阻塞：** **是**（阻断全量能力宣称、相应能力 wave 的 cutover 和最终主入口发布）；不阻断先做 manifest inventory，但未列入 manifest 的能力不得被视为 Reject 或完成。

## 5. PRD/Addendum 与下游 handoff 结论

- **PRD disposition：** 继续作为产品结果、边界和 gate 的权威；不缩减“完整能力”目标，不放宽 42-panel 子 gate、PAPER/RiskGate、kd-feed、provenance 或视觉阈值。当前实现只能标为分波次交付和 evidence pending。
- **Addendum disposition：** 继续作为证据索引、机制背景和上游拒绝理由；把本对账中的实际 Native 范围、统一数据集成缺口和 capability matrix 缺口传给后续 architecture/epics/QA，不把观察到的代码模块直接升级成通过证据。
- **UX handoff：** 使用 UJ-1..UJ-9、Shell/Workspace/PanelSpec/PanelInstance/A/B/C/D/GO、Saved View、焦点/键盘、DataStatus/Provenance、空/错/降级、浏览器隔离和三主题 canonical crops；不可重新发明第二套 Shell，也不能以通用卡片覆盖缺失 panel。
- **Architecture handoff：** 按 Adopt/Adapt/Replace/Reject 建立 capability records；保持 `katana-domain` 为 Workspace/link/replay/RiskGate 唯一状态所有者，`katana-data` 为状态/provenance/热点数据边界，`katana-panels` 只发 intent，`katana-app` 负责 Shell/生命周期/持久化；Web/TV 只保留隔离 browser-bound 例外。
- **Epics/Stories handoff：** 每个 story 必须引用稳定 `capability_id`、FR、UJ、owner、release wave 和 evidence 类型（behavior/visual/contract/data/failure/security/migration/operational），并保留 pending/blocked 原因；不能只按 TSX/page/route/service 数量拆任务。
- **QA/Release handoff：** 以 FR-41..FR-44、NFR、SM、42-panel matrix、behavior matrix、visual manifest 和 golden slices 为门禁；任何 pending、伪 LIVE、side effect 非零、跨面板 seq/clock 漂移、尺寸/主题不匹配或不可恢复迁移均 fail closed。下游签署须覆盖 Product、UX、Engineering、Data/Quant、Security/Compliance、Operations。

**总裁决：** 语义保存方向正确，Rust 领域/数据契约和五面板 Native golden slice 已提供可复用基础；但当前证据状态仍为“实现基线 + 多项 pending”，不是可 cutover 的 parity。所有上述阶段阻塞必须在相应 wave 的 manifest、行为、数据、安全和视觉 evidence 中闭合后，才能扩大 Native 主入口范围。
