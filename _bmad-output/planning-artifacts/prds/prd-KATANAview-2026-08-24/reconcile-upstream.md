# 上游 OpenTerminalUI 能力证据对账

## 1. 输入与证据路径

- **输入集**：README、`frontend/package.json`、`frontend/src/App.tsx`、`frontend/src/pages/**`、`frontend/src/components/**`、`backend/api/router.py`、`backend/main.py`、`backend/api/routes/**`、`backend/services/**`，以及 drafted PRD 与 addendum。
- **上游证据**：
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/README.md`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/package.json`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/App.tsx`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/pages/`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/components/`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/backend/api/router.py`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/backend/main.py`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/backend/api/routes/`
  - `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/backend/services/`
- **项目输入**：`_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md`、`addendum.md`。
- **证据强度**：源码清点证明“存在文件、路由或启动 wiring”，不证明实现正确、生产可用、数据真实或已达到 KATANAview parity；README 的截图、版本、数量和“live/grade”描述均须视为 claims，不能直接转为 passed。

## 2. 已覆盖的主要层与输入 claims

| 层 | 观察到的证据 | 在 PRD/Addendum 中的覆盖 | 对账结论 |
|---|---|---|---|
| 产品目录/页面 | README 宣称全栈金融 terminal，覆盖 shell、市场/图表、Security Hub、筛选/因子、组合/风险、回测/Model Lab、F&O、跨资产、新闻/告警、AI、插件、Ops/Compliance、saved views | PRD §4.1 能力层 1-12、UJ-1~9、FR-1~44；addendum A.2/A.7 | 主要用户结果和安全边界已覆盖；仍需 capability-level 去重，不能按页面数验收。 |
| 前端路由/页面 | `App.tsx` 使用 lazy route；受保护的 `/equity`、`/fno`、`/backtesting`、`/account`，另有登录/注册/重置、legacy redirects、嵌套路由。页面覆盖 chart、DOM/tape、Security、screener/factors、portfolio/risk、F&O、quant、cross-asset、AI/ops 等 | PRD Shell/Workspace、FR-1~3 及各领域 FR；addendum A.1/A.7 要求页面/能力对账 | 已覆盖路由全景，但 `App.tsx` 的 route 存在只代表入口，不证明页面成功/空/错误/权限状态或 API 可用。 |
| 前端依赖/设计实现 | `package.json`：React 18、Vite 6、React Router、TanStack Query、Zustand、charts/Nivo/Recharts/Three、grid/mosaic、Playwright/Vitest 等 | PRD 明确 React/Vite/状态库不是产品契约；addendum A.1 记录为实现线索 | 已正确降级为实现线索；不得把依赖迁移或同库选择写成产品验收。 |
| 终端组件 | `components/terminal` 有 TerminalPanel/Table/Input/Badge/Button、Tabs、Toast、Tooltip 等；另有 watchlist、portfolio、risk、screener、notifications、ops 等组件 | PRD FR-1~3、FR-4~11 等通过 KATANA `PanelSpec`/`PanelInstance`/DataStatus 约束；addendum A.2 | 组件是共享 UI 证据，不是一项项 capability；组件使用 mock 或隐式状态仍需单独查明。 |
| API 路由注册 | `router.py` 观察到约 54 个 `include_router`；注释明确部分 router 自带 `/api` 前缀，且曾有 correlation/fixed-income/bonds 未挂载导致 405/404 的历史 caveat；Quant Feature Pack 标为 “Swarm 0 Stubs” | PRD §4.1 第 13 层；FR/API 与 parity/evidence gate；addendum A.1、A.8 | API 目录和挂载关系已纳入，但 logical module 数与源码文件数不同，未挂载/Stub 路由不能标为完成。 |
| API 文件与服务 | 实际清点约 77 个 `backend/api/routes/*.py`、约 53 个 `backend/services/*.py`；涵盖 auth/portfolio/paper/risk/alerts/news/options/fixed-income/quant/AI/plugins/ops 等 | PRD §4.1、FR-41~44/NFR；addendum A.1、A.3、A.7 | 已覆盖服务/API/数据平面主题；数量只是 inventory 输入，不能替代 schema、权限、失败、来源和性能证据。 |
| 生命周期与数据平面 | `main.py` lifespan 启动/停止 unified fetcher，并涉及 instruments loader、news ingestor、PCR snapshot、alert scheduler、prefetch；提供 `/health`、`/healthz`、`/metrics-lite`、SPA fallback；`router.py` 统一挂载 API | PRD DataStatus/Provenance、Provider Waterfall、Ops/治理、FR-41~44；addendum A.1/A.4/A.8 | 启停和健康入口得到记录，但健康返回不等于 provider/data quality/tenant 安全健康；需实测降级、恢复、取消和审计。 |
| README 数量/测试 claims | README 自述 51 pages、53 API route modules、48 services、409+ backend tests、234+ frontend unit tests、Playwright，并展示大量截图/seeded account screens | PRD §0/§4.1 将其标为待验证基线；addendum A.1/A.8 明确不直接 passed | 已明确区分 claim 与证据。实际文件清点（约 77 route files、约 53 service files）显示口径不一致，必须在 manifest 记录 logical/file/register 三种计数。 |
| 安全/边界 | 上游 auth、插件/script、webhook、AI/MCP、legacy tenancy、paper/OMS 行为存在风险或与 KATANA 语义冲突 | PRD PAPER/RiskGate/AI read-only、FR 安全要求；addendum A.2、A.6 | 安全冲突已被识别为 Adapt/Replace/Reject；未完成 runtime deny、tenant isolation、sandbox 和零副作用证据前不可 cutover。 |

## 3. 关键 claims-vs-code caveats

1. **页面数量不是能力数量**：README 的 51 page 与 `App.tsx` 的嵌套路由、redirect、同一组件多入口不等价；页面目录还有固定收益、F&O、screener 子目录和测试文件。应把多个页面/组件归并到 capability record，并保存每个 source ref。
2. **route registration 不是 endpoint contract**：`include_router` 的 prefix 组合、历史未挂载 router、重复/legacy 路由和 “Swarm 0 Stubs” 说明必须生成运行时 route inventory（方法、路径、状态码、权限、版本）；不能由 import 成功推断 200 或正确 payload。
3. **service 文件不是可用数据管线**：服务名覆盖 provider、cache、aggregation、AI、risk 等，但未由清单证明真实 provider、时间/单位/版本、fallback、超时、重试、取消和恢复。synthetic/mock/default/zero-Greeks 输出必须标记 claimed-only、blocked 或 rejected。
4. **生命周期 wiring 不是运营保证**：`main.py` 的 lifespan 和 health endpoints 只证明启动钩子/诊断入口。尚缺 kill switch、provider failover、队列取消、备份恢复、RTO/RPO、审计回放和权限隔离的行为证据。
5. **截图/依赖/测试数量不是 parity**：README 截图可能是 seeded 或 dirty overlay；package 中有测试工具不证明测试通过；视觉 validator 也不能代替像素、内容和状态审阅。必须按 addendum A.4 的 behavior/visual/contract/data/security/operational/migration 六类证据验收。

## 4. 可执行 gaps 与 disposition

### Gap 1：建立冻结版 capability-to-source 对账清单（P0）

- **缺口**：当前 PRD 的 13 层已覆盖领域，但尚未交付逐项 capability manifest，将 README claim、`App.tsx` route、page/component、route module、service/provider 与 KATANA surface 一一关联；数量口径也未固定。
- **动作**：在 S0 记录上游 commit、README section、App/router/main、文件清单、logical/file/register counts、Code Intel snapshot/dirty overlay；每行写 Adopt/Adapt/Replace/Reject、owner、状态和 evidence refs。
- **Disposition**：不改 PRD 的产品范围；向 addendum A.7 的 `capability-parity-matrix.json` 交付格式落地。
- **阶段 blocker**：**是**。没有冻结清单，无法证明“完整吸收”或发现静默遗漏。

### Gap 2：验证 API/服务的真实运行契约（P0）

- **缺口**：已知挂载 prefix/历史 404/405 和 Stub 注释，但尚无 endpoint schema、权限、错误、任务状态、WebSocket/SSE、provider fallback 的统一证据；README 的 53/48 数量与源码清点不一致。
- **动作**：生成运行时 route inventory，逐 capability 补 deterministic fixture 的 success/empty/partial/error/timeout/recovery、provenance、单位/时区、版本和 cancel/duplicate 断言；将未挂载、Stub、mock 或 synthetic fallback 标为 blocked/claimed-only/rejected。
- **Disposition**：API runtime 可 Replace；用户可观察结果和 contract 必须 Adapt/保留，不能迁移 Python 文件数量。
- **阶段 blocker**：**是**。任何 required API/data capability 缺 contract 或错误状态证据均阻断 cutover。

### Gap 3：前端页面的可达性、状态和工作流证据（P1）

- **缺口**：lazy route、ProtectedRoute、legacy redirect、ErrorBoundary/Suspense 只证明导航结构；尚未证明页面在真实或 deterministic fixture 下显示关键数据、来源、焦点、空/错误/延迟/权限状态，也未证明跨页面 Workspace/Link Group 恢复。
- **动作**：按 capability 去重路由，补页面入口矩阵与端到端 action sequence；覆盖 Shell、Security Hub、Chart、Screener、Portfolio/Risk、F&O、AI、Ops 等 lane 的行为和视觉证据；失败时不得静默回首页或显示壳成功。
- **Disposition**：页面壳 Adapt 到 KATANA Native Shell/PanelSpec，不复制 React 路由形状。
- **阶段 blocker**：**是（required 页面）**；纯 API/data-plane 可视觉 N/A，但必须有行为/数据/失败/安全证据。

### Gap 4：安全与生命周期 cutover 证据（P0）

- **缺口**：上游 auth token、reset/bypass、跨租户 legacy 读取、进程内 plugin/script、webhook SSRF/secret、AI read-only 仅声明、paper/OMS fills 与 KATANA 无副作用语义存在冲突；`main.py` health/lifespan 不覆盖这些边界。
- **动作**：为 role/tenant、401/403、RiskGate、AI tool registry、插件/脚本 sandbox、webhook allowlist、secret redaction、provider kill switch、启动/关闭/恢复建立 deny/abuse/rollback fixtures；任何 side effect 非零均失败。
- **Disposition**：不吸收不安全默认；采用 Replace/Reject，并以 KATANA PAPER/RiskGate/最小权限为权威。
- **阶段 blocker**：**是，P0 安全项全部阻断**。

## 5. 最终结论

- **覆盖确认**：README 产品目录、前端依赖与路由/页面/组件、后端 API 注册与 route/service 文件、生命周期/健康/data-plane、数量 claims、测试/截图 caveats 以及安全/交易冲突均已在本对账和 drafted PRD/addendum 中表示。
- **未证明事项**：没有任何上述源码存在性、README 数量、截图或 package 测试脚本可单独证明 KATANAview parity、真实数据、生产质量或安全完成度。
- **Disposition 总则**：用户工作流、数据结果、失败状态、来源、权限、审计和恢复契约保留并映射到 KATANA；React/FastAPI/文件数量、默认 provider/cache/auth/plugin/OMS 实现按 Adopt/Adapt/Replace/Reject 逐项决定。
- **Cutover 判断**：当前应保持 `implementation_gate: pending`。Gap 1、2、4 及 required 页面证据未闭合前，不得将能力标记 `passed`，不得以旧 Web、mock、空卡片或 silent fallback 宣称完成。
