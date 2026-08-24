# KATANAview 完整能力吸收 PRD Addendum

> 本文件保存下游 architecture/UX/epics 需要的机制级背景、证据索引和拒绝理由；主 PRD 只保留产品结果、约束和可验证验收。

## A.1 证据登记

| 证据 | 观察 | 解释边界 |
|---|---|---|
| `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/README.md` | MIT、全栈金融终端定位；能力目录覆盖 shell、chart、equity、screener、factor、portfolio/risk、backtest/model/portfolio lab、F&O、cross-asset、news/alerts、AI、plugins、ops/compliance、provider/cache；README 自述 51 page、53 API route module、48 service、409+ backend tests、234+ frontend unit tests、Playwright | 产品意图和上游自述；不能当作每项 capability 已完成、质量已验证或 KATANAview 已迁移 |
| 上游 `frontend/package.json` | React 18、Vite 6、Headless UI、Nivo、TanStack Query、lightweight-charts、react-grid-layout、react-mosaic、Recharts、Three、Zustand | 实现线索；不构成 KATANAview 依赖决策 |
| 上游 `frontend/src/App.tsx`、`frontend/src/pages`、`frontend/src/components` | 当前 tracked-path 确定性计数为 `frontend/src` 568 个 TS/TSX、`src/components` 194 个 TSX、`src/pages` 116 个 TS/TSX；早期约 399/182/18 的 preliminary scan 已被取代 | TSX/TS 文件、页面和组件不与产品能力一一对应；必须做 capability-level 去重和 route/service 对账 |
| 上游 `backend/main.py`、`backend/api/router.py`、`backend/api/routes`、`backend/services` | 生命周期启动 DB/fetcher/instruments/news/PCR/hub/alerts/paper/scheduler；源码观察到 54 个 include_router calls、约 77 route files、约 53 service files；README 的 53/48 是 logical module 口径 | 以实际源码清点为 manifest 输入；API 迁移以用户契约而非 Python 文件数为准 |
| 上游 `backend/adapters`、`backend/core`、`backend/realtime`、`backend/db` | provider registry、failover、WebSocket、bar aggregation、SQLite/Redis/DB/cache | Provider waterfall 和数据状态需要重建并补齐统一 provenance；不能照搬默认/mock 行为 |
| 上游 `backend/agent`、`backend/mcp`、`frontend/src/agent` | AI tool loop、SSE、debate、Strategy Lab、MCP read-only registry | “read_only” 不能只存在 prompt/metadata，必须运行时强制；外部 MCP 要有信任边界 |
| 上游 `backend/auth`、`backend/api/routes/auth.py`、`frontend/src/contexts/AuthContext.tsx` | JWT access/refresh、前端持久化 auth、账户路由 | 上游存在 localStorage token、reset/auth-exempt、dev bypass 等风险；只吸收可验证结果，不复制不安全默认 |
| 上游 `backend/plugins`、`backend/api/routes/scripting.py`、`backend/alerts/delivery.py` | 插件 import、脚本执行、webhook delivery | 当前进程内执行/SSRF/secret 暴露不是可接受安全边界，必须 sandbox/default-deny/secret 管理 |
| 当前 `CONTEXT.md`、`crates/katana-domain/src/lib.rs`、`docs/ux/UX_DECISION_LEDGER.md` | PanelSpec/PanelInstance、A/B/C/D、GO A-group、Workspace、DataStatus、PAPER locked、RiskGate 拒绝 | KATANAview 产品语义权威，不因吸收上游而改变 |
| 当前 `crates/katana-data` | DataMode/DataStatus/Provenance、fallback、kd-feed/HTTP transport/VBT 边界 | 当前是能力基线但并不覆盖上游全部 portfolio/risk/F&O/screener/cross-asset contract；需扩展 |
| `migration/baseline/panel-parity-matrix.json` | 42 known panels；owner/native_view/source/interaction/provenance/error/test/visual/evidence_status 是 cutover 字段；当前全 pending | 42 rows 必须继续 fail-closed，属于完整 capability manifest 的子集 |
| `migration/baseline/behavior-parity-matrix.json` | FR probe 与 behavior evidence 仍 pending | 现有 behavior gate 不是“已验证”证明 |
| `migration/baseline/visual-baseline-manifest.json`、`validate-visual-evidence.py` | canonical web raw 1280x900、product crop 1232x742、dark/light/tv、region/geometry thresholds；validator 主要检查 metadata/file/status，不能替代像素比较和内容审阅 | 视觉证据必须同时有截图、比较结果和人工/自动内容核验 |
| Code Intel artifact `C:/Users/Administrator/AppData/Local/code-intel/artifacts/OpenTerminalUI-research/1787503433362-37020-core` | normal run complete，8829 verified anchors，hospital green；snapshot 有 `OptionChainPage.tsx` dirty overlay | 仅作导航/完整性基线；不代表功能、API、视觉或安全 parity |

## A.2 上游能力到 KATANAview 的边界

### KATANAview 拥有的语义

- `Workspace` 拥有 panels、containers、layout、universe、filters、theme、saved context。
- `PanelSpec` 是面板能力的注册和行为入口；`PanelInstance` 拥有实例级 symbol/link/config/Tab 状态。
- A/B/C/D/独立 link-group 语义不可被页面路由或全局状态库覆盖；GO bare symbol 只驱动 A。
- `kd-feed` 是热点行情和 Replay 的统一时钟；面板不可创建随机价格、独立 timer 或另一套数据真相。
- `DataStatus`/`Provenance` 是用户可见产品状态，不是内部 debug 字段。
- `PAPER`、`RiskGate` 和 AI read-only 是安全域边界；当前 KATANA 约束是交易意图始终拒绝且 side effects 为空。

### 上游可被吸收的产品契约

- 页面/工作流：用户从 Mission Control/Launchpad/Command Bar 到 Markets、Research、Quant、Portfolio、Intel、Workspace 的任务路径。
- 计算/数据结果：指标、筛选、基本面、risk、Greeks、backtest、model、alert、news/AI 输出及其状态、来源、时间和版本。
- 角色 preset：trader、quant、PM、risk、ops 等工作区初始化结果；它们必须映射为 KATANA Workspace preset，不复制页面壳。
- API 语义：请求输入、返回结果、事件流、错误、权限、任务状态、versioning 和 fallback；transport 可以不同。
- 管理能力：认证、设置、provider、storage、plugin、model、audit、ops 和 compliance 的用户可观察结果。

### 明确替换或拒绝的上游默认

- 前端 localStorage 保存 bearer access/refresh token；替换为平台安全存储/HttpOnly Secure SameSite 方案，具体选择由 architecture 决定。
- email-only 未验证密码重置、开发 auth bypass、宽泛 `/api/v1` exempt；替换为 verified challenge、default-deny、环境隔离和 scope/role 检查。
- 进程内 `importlib` 插件、进程内 Python exec、任意 webhook URL/secret；替换为签名、沙箱、allowlist、资源上限、出网代理和 secret redaction。
- 跨用户共享的 legacy Holding/TaxLot/Watchlist 读取；替换为每个资源的 user/tenant ownership 和 403/404 测试。
- 仅 prompt/metadata 声明 AI read-only；替换为 runtime tool registry deny write、不可访问订单/配置/插件管理的执行边界。
- provider 缺失时的 synthetic/mock/default/zero-Greeks fallback；替换为 PARTIAL/UNAVAILABLE/ERROR，并写入来源与缺失输入。
- 上游纸面 fills/OMS 模拟只有在未来独立产品决策允许时才可作为隔离 namespace；当前 KATANA PAPER 语义为无真实或模拟副作用。

## A.3 Capability Manifest 建议字段

以下是产品到 architecture/epics 的交接格式，不等于要求采用某个数据库表：

```text
capability_id
parent_layer
user_outcome
upstream_source_paths[]
upstream_page_or_route_refs[]
upstream_service_or_provider_refs[]
katana_surface_or_panel_refs[]
decision: Adopt | Adapt | Replace | Reject
reason
priority: P0 | P1 | P2 | P3
owner
status: discovered | specified | contracted | implementing | evidence_pending | passed | blocked | rejected
inputs_schema_ref
outputs_or_events_schema_ref
permission_and_safety_class
provenance_fields
empty_failure_latency_contract
behavior_evidence[]
visual_evidence[]
data_evidence[]
security_evidence[]
migration_evidence[]
release_wave
last_verified_commit_or_version
```

规则：一个 capability 可映射到多个页面、route、service 或 PanelInstance；这些来源不能各自产生独立产品需求。一个 panel 截图也不能覆盖它承载的多个 capability records。

## A.4 证据波次模板

| 证据类型 | 最低输入 | 必须证明 |
|---|---|---|
| Behavior | deterministic fixture + action sequence | 成功、空、部分、错误、超时、恢复、排序/重复、持久化或该能力适用的边界 |
| Visual | fixed window/theme/font/fixture/crop | 布局、层级、状态 badge、关键数据、焦点、空/错误/延迟态；不能只截到壳 |
| Contract | schema + version + compatibility test | 输入输出/事件、权限、单位/时区、错误码、任务状态、fallback |
| Data | provider/cache/replay/fixture trace | source、event/retrieved time、freshness、quality、sequence、version、as-of |
| Security | role matrix + deny/abuse fixtures | 401/403、tenant isolation、RiskGate、AI/tool/plugin/script boundary、audit |
| Operational | health/degraded/rollback run | kill switch、provider failover、queue/cancel、restore、RTO/RPO、日志/trace |
| Migration | old/new record + recovery | Workspace/Saved View/Research Artifact/审计可恢复，未知能力不会静默丢失 |

## A.5 需要 architecture 具体化但不改变产品契约的事项

- Native View、后台 service、受控 WebView 和兼容 API 的拆分；WebView 只能用于显式 browser-bound surface。
- Windows-first 的窗口/字体/资源打包、进程模型和更新/回滚机制。
- DataTransport、kd-feed、cold/research data、cache、provider adapter、task queue、SSE/WebSocket 的部署边界。
- Auth/session/secret vault/tenant/storage/backup/audit 具体机制。
- 量化计算、Greeks、risk、backtest、AI provider 的实现、参考值和资源预算。
- Plugin signing/sandbox/marketplace、OpenScript interpreter、MCP trust boundary。
- 视觉比较引擎、行为 harness、contract test、Code Intel 更新和 capability manifest tooling。

## A.6 关键安全证据（作为下游审查起点）

上游研究暴露的安全问题不能直接迁移为实现任务而不先做产品决策：

- auth：localStorage token、未验证 reset、dev auth bypass、宽泛 exempt path、部分 mutator 缺少 role；
- tenancy：legacy portfolio/holding/tax lot/watchlist/risk/audit 查询可能跨用户；
- code execution：plugin import 和 scripting 在服务进程内运行，不能视为 sandbox；
- integrations：webhook URL/secret delivery 有 SSRF/泄露风险；
- AI：prompt injection、外部 provider 数据边界、runtime read-only 未强制、MCP trust 未定义；
- operations：默认 DB credential、公开 Redis/Postgres、健康信息过度暴露、进程级 rate limit 和缓存 pickle 完整性风险；
- trading：上游 paper/OMS fill 逻辑与 KATANA 当前“所有 PAPER order 拒绝、无模拟副作用”冲突。

这些问题在主 PRD 中被映射为 FR/NFR/Security Guardrails；具体修复次序和技术机制由 Architecture/Security 交付，但任何未解决的 P0 安全项都阻断 cutover。

## A.7 Capability Manifest / crosswalk（非发布 authority）

`capability-parity-matrix.json` 可保留为 source inventory、semantic dedup、产品 disposition 与 evidence crosswalk 的派生规划 artifact；文件名不赋予其独立门禁权。唯一 release authority 仍是既有 `panel-parity-matrix.json`、`behavior-parity-matrix.json` 和 `visual-baseline-manifest.json`。Manifest 一行代表一个用户可观察能力，不代表一个 TSX/Python 文件：

```text
manifest_version
prd_namespace: katana-otui-absorption
oracle { upstream_commit, README_path/section, route_registry_path,
         source_inventory_artifact, code_intel_run/snapshot, dirty_overlay }
rows [{
  capability_id, parent_id, domain, priority, fr_refs[],
  layer: ui-primitive|page-composite|domain-service|infrastructure|test-evidence,
  surface_kind: shell|page|panel|api|service|data-plane|workflow|browser-bound,
  upstream_claim, observed_sources[{path, anchor, hash}],
  current_katana_refs{panel_types, FRs, domain/data crates},
  owner, task,
  decision{Adopt|Adapt|Replace|Reject, reason},
  release_slice,
  runtime_strategy{native|katana-service|isolated-webview|external},
  preservation_invariants, route_or_command_contract, interaction_contract,
  states_and_failure_contract,
  data_contract{fixtures, normalized_schema, provenance, status_transitions},
  visual_contract{themes, viewport/crop, regions, reference},
  performance_budget, security_boundary, dependencies, rollback_unit,
  authority_crosswalk{
    panel_rows[], behavior_probes[], visual_regions[]
  },
  evidence_refs{behavior, visual, data, failure, release},
  projected_evidence_status: derived_read_only,
  last_verified_at
}]
```

`projected_evidence_status` 只能只读投影三项 authority 的结果；不得人工填写，也不得在对应 panel row、behavior probe 或 visual region 缺失/pending/failed 时显示 `passed`。Manifest 与 authority 的 ID、namespace、集合或 hash 漂移即阻断 release。

建议的 18 个 parent domain：shell/navigation；chart/technical analysis；security/equity research；screener/stock picking；AI research agent；F&O；portfolio/risk/PAPER；backtest/model lab；portfolio lab；cockpit/workspaces/intelligence；cross-asset/macro；alerts/scanner；OMS/ops/compliance；news/sentiment；plugins/scripting；realtime data plane/provider waterfall；auth/account；browser-bound TV/Web。页面别名和 legacy route 归并为一行逻辑能力，再用 child source/contract refs 保留来源；release evidence 必须落到上述三项 authority。

## A.8 Evidence gate 的实施注意事项

- Authority freeze 必须记录上游 commit、README section、`frontend/src/App.tsx`、`backend/api/router.py`、package/test inventory、Code Intel run/snapshot、fixture、clock、platform 和 dirty overlay。
- README claims、mock/stub、synthetic fallback、default-filled/zero-Greeks 和只存在于 route registry 的条目不得直接 `passed`。上游已有 `Swarm 0 Stubs`、未挂载 route、mock ETF fallback、time/hash-dependent chart fallback 等例外，必须分别标记 `claimed-only`、`blocked` 或 `rejected`。
- `validate-visual-evidence.py` 当前主要检查 metadata/file/status，不能代替像素差异、artifact 内容和截图审阅；单一 gate tooling 必须读取实际 diff、expected/actual trace、payload digest 和 failure side effects。
- 42-panel rows、既有 FR probes，以及 authority-linked 新增 panel rows/behavior probes/visual regions 均 fail-closed；Manifest row 不独立通过。任一 required authority entry pending、artifact 过期、fixture/replay 被标为 LIVE、状态转换不一致或安全 side effect 非零，阻断 release。
- 纯 API/data-plane 能力可以标视觉 N/A，但必须在 behavior authority 中有 data/provenance、failure 和 security evidence；有用户可见页面的能力必须在 visual authority 中补齐证据。

## A.9 推荐验证波次

1. **S0 Inventory/freeze**：清点并对账上游 claims、真实 source、route/service、测试、dirty overlay 与 KATANA mapping。
2. **S1 Golden Slice**：五个现有 Native 热点面板 + Shell 完成 behavior/data/visual/failure/security 四类证据。
3. **S2 Lane slices**：market/data、research/quant、portfolio/safety、cross-asset、AI、ops/alerts、browser-bound 各完成一条端到端链路，使用同一 deterministic fixtures。
4. **S3 Windows internal canary**：签名发行物、按 capability/role feature flag、telemetry、resource/runtime scan、恢复和 rollback 演练。
5. **S4 Progressive cohorts**：按角色和环境扩大，预先定义 observation window、失败阈值和自动回退。
6. **S5 Native cutover**：全部 42 rows、目标 capability rows、build/resource/runtime/visual/data/failure gate 通过后，Native 成为唯一主入口；Web 仅保留为回滚 artifact，隔离 WebView 例外必须在 manifest 中单独记录。

立即回滚条件：启动崩溃、任何交易/插件/AI side effect、provenance 误标 LIVE、数据损坏、必需行为/视觉/失败回归、runtime scan 违规、不可恢复的 Workspace/审计迁移。回滚必须保留 Workspace 兼容性、导出备份、Research Artifact、审计和来源链；不得把未通过能力静默 fallback 到旧 Web。

## A.10 Canonical evidence bundle 与适用性

`FR-42` 的唯一规范证据模型是 `EvidenceBundle v1`。其他章节只能引用它，不能减少 required fields：

```text
EvidenceBundle {
  bundle_id, capability_id, prd_namespace, status: derived,
  oracle_digest { upstream_tree, dirty_diff, katana_commit, build_id,
                  schema_contract, fixture_hash, clock, validator_version,
                  model_provider_config, platform },
  evidence_hashes { behavior, visual, data, failure, security,
                    migration, operational, artifact_content },
  applicability {
    behavior: required,
    visual: required_if_user_visible_else_na_with_reason,
    data_provenance: required_if_data_or_computation,
    failure: required,
    security: required_if_identity_or_side_effect_or_external_data,
    migration: required_if_persistent_or_versioned,
    operational: required_if_service_or_long_running_or_admin
  },
  expected_actual_digests, last_verified_at, invalidation_reasons[]
}
```

`status=passed` 只能由所有适用项通过且 `oracle_digest` 与当前 source/build/schema/fixture/clock/provider/model/platform 完全一致派生。任一输入、source hash、PanelSpec/API/contract、validator、fixture、clock 或 artifact 内容改变，自动令该 bundle 失效并回到 `pending`。纯 API/data-plane 能力可以 `visual=NA`，但仍必须通过 behavior/data/failure，且按适用性通过 security/migration/operational。

## A.11 Phase-blocking decisions 与默认值

在 PM 作出最终确认前，以下默认值是本 PRD 的安全边界，不是实现团队可自行改变的开放设计：

- 第一安全发布为 `local-single-user` Windows Native；team/multi-user 网络模式在 auth/tenant/audit evidence 通过前保持 BLOCKED。
- 只使用已许可或 fixture/replay 数据；provider、市场、AI 远程外发、监管和数据保留的具体清单在外部发布前由 Product/Security/Legal/Compliance 签署。
- 不承诺上游 FastAPI endpoint 的路径兼容；只承诺 capability-level contract，除非另行批准兼容包。
- 当前 KATANA 不开放真实执行或可变更 PAPER simulation；任何变化需要独立 PRD、风险评审和新 namespace。
- 视觉 parity 以每个用户可见 capability 的 canonical workflow/crop 为必需证据，非每个实现文件逐像素；关键 Shell/panel regions 仍沿用 canonical thresholds。
- WebView 默认关闭，只有 manifest allowlist、typed read-only bridge、零旁路 fuzz evidence 通过后才可启用。
