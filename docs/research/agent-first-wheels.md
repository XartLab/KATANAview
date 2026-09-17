# Agent-first 量化工作台逐层选型表

> 核验时点：2026-09-17。本文只选择五层的协议、证据、流程、校验和存储轮子；交易领域状态与动词仍由 KATANAview 定义。

## 口径与快速结论

许可证均核对仓库内 LICENSE 文件。GitHub 项目的活跃度用 commits API 在
`2025-09-17T00:00:00Z` 至 `2026-09-17T23:59:59Z` 窗口实测；OpenAlice 用本机 checkout 的
`git log -1` 与 `git rev-list --count --since=2025-09-17T00:00:00Z HEAD` 实测。提交数包含 merge commit。
“直接依赖”表示后续实现可引入或复用本仓已有依赖，不表示本次调研安装了依赖。

| 要查什么 | 结论 |
|---|---|
| agent 如何调用 | MCP Streamable HTTP；直接依赖官方 TypeScript SDK |
| 操作证据放什么 | Playwright 产截图；provenance envelope 无合规成品，自建 |
| 动词序列如何执行 | XState 执行状态机；调度和持久定义自建 |
| 动词如何校验、注册 | 复用本仓 Zod 4；一份注册表投影 MCP 与 CLI |
| 页面外状态放哪里 | 复用本仓 `better-sqlite3`；以自有 port 隔离存储 |

## 传输层：agent / 脚本调用工作台的协议

| 项目 / 仓库 | 许可证 | 活跃度 | 语言 / 运行时 | 覆盖该层什么 | 可抽取的形状/常量 | 接入成本 |
|---|---|---|---|---|---|---|
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk)（`@modelcontextprotocol/server`） | Apache-2.0 / MIT 许可迁移期，均为宽松许可——[LICENSE](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/LICENSE) | 2026-09-16 · 438 | TypeScript；Node、Web Standard Request/Response | MCP server、tool 注册、schema 输入和 Streamable HTTP handler | `new McpServer({ name, version })`、`registerTool(name, { inputSchema }, handler)`、`app.all('/mcp', handler.fetch)`；官方 Hono 示例见 [`server.ts:18-34`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/examples/hono/server.ts#L18-L34) | **直接依赖**：协议兼容、传输边界和 MCP 演进不值得自研；Node/TS 原生可接 |
| [TraderAlice/OpenAlice](https://github.com/TraderAlice/OpenAlice)（本机 `D:/projects/openalice/.mcp.json`、`src/server/mcp.ts`） | **AGPL-3.0，淘汰代码依赖**——本机 `D:/projects/openalice/LICENSE:1-2` | 2026-07-24 · 1963（本机 checkout） | TypeScript；Node + Hono | workspace-scoped MCP endpoint、服务端注入 workspace 身份、同一 tool catalog 暴露给 MCP | `.mcp.json:3-5` 的 `type: streamable-http` + URL；`src/server/mcp.ts:85-88` 的注册形状、`:96-99` 的 workspace closure、`:189-224` 的 `/mcp` 与 `/mcp/:wsId` 双入口 | **只作参照**：AGPL 不可进入产品依赖；保留“身份由服务端路由上下文注入、agent 不自报身份”的形状，独立实现 |

**结论：推荐官方 MCP TypeScript SDK v2。** 截至核验日，v2 已是稳定线，新项目应使用拆分后的
`@modelcontextprotocol/server`，不从 OpenAlice 当前使用的 v1 `@modelcontextprotocol/sdk` 起步（官方迁移说明见 [`README.md:3-9`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/README.md#L3-L9)）。传输协议、内容类型、
握手与兼容性全部交给 SDK；KATANAview 只定义自有 tool catalog。OpenAlice 的 AGPL 实现淘汰，但其
workspace-scoped endpoint 和服务端身份注入值得借形状。HTTP 入口必须仍经过 KATANAview 唯一 Execution Gateway，
MCP handler 不能成为绕过交易锁的新入口。

## 证据 L3：谁、哪次会话、结果是什么

| 项目 / 仓库 | 许可证 | 活跃度 | 语言 / 运行时 | 覆盖该层什么 | 可抽取的形状/常量 | 接入成本 |
|---|---|---|---|---|---|---|
| [microsoft/playwright](https://github.com/microsoft/playwright)（本仓已有 `@playwright/test`） | Apache-2.0——[LICENSE](https://github.com/microsoft/playwright/blob/main/LICENSE) | 2026-09-17 · 2630 | TypeScript；Node + Chromium/WebKit/Firefox | 无头截图、页面状态快照和可重放 UI 证据 | `ScreenshotOptions` 含 `type`、`quality`、`animations`、`mask`（[`screenshotter.ts:35-44`](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/screenshotter.ts#L35-L44)）；`screenshotPage()` 返回 `Buffer`（[`screenshotter.ts:201-207`](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/screenshotter.ts#L201-L207)） | **直接依赖**：本仓已装；只负责证据 artifact，不承担业务 provenance 索引 |
| [open-telemetry/opentelemetry-js](https://github.com/open-telemetry/opentelemetry-js) | Apache-2.0——[LICENSE](https://github.com/open-telemetry/opentelemetry-js/blob/main/LICENSE) | 2026-09-17 · 729 | TypeScript；Node + 浏览器 | trace/span、属性、事件和上下文传播 | `tracer.startSpan(name, options, context)` 并 `span.setAttribute()` / `span.end()`（[`tracer.ts:26-30`](https://github.com/open-telemetry/opentelemetry-js/blob/main/api/src/trace/tracer.ts#L26-L30)）；`startActiveSpan` 回调形状（[`tracer.ts:81-89`](https://github.com/open-telemetry/opentelemetry-js/blob/main/api/src/trace/tracer.ts#L81-L89)） | **只作参照**：可观测 span 可采样、过期且不等于产品审计；为 L3 引入 exporter/storage 栈比自建小型不可变记录更重 |
| [TraderAlice/OpenAlice](https://github.com/TraderAlice/OpenAlice)（本机 `docs/conversation-provenance.md`、`src/core/provenance-store.ts`） | **AGPL-3.0，淘汰代码依赖**——本机 `D:/projects/openalice/LICENSE:1-2` | 2026-07-24 · 1963（本机 checkout） | TypeScript；Node | 稳定 session 身份、单次 execution 身份、artifact/action/origin 边、反向查询 | `workspaceId` / `resumeId` / `taskId` 分层见文档 `:75-79`；`SessionOrigin` 见 `:120-137`；`ArtifactRef` + action + origin + at 见 `:143-153`；实现 schema 在 `src/core/provenance-store.ts:22-86`，更新合并窗口常量为 15 分钟 | **只作参照**：AGPL；只借“产品会话身份与运行时私有 session id 分离”“authoritative context 盖章”“artifact revision 可选 hash”三项形状 |

**结论：截图推荐直接用 Playwright；provenance 核心为「无合规候选，自建」。** OpenTelemetry 的目标是 telemetry，不保证完整、不可变、可追责的产品记录；OpenAlice 语义合适但 AGPL。自建一个追加式 `EvidenceRecord` 比硬套 telemetry 后端便宜：最小字段为 `workspaceId`、`sessionId`、`operationId`、`verb`、`inputHash`、`status`、`startedAt`、`finishedAt`、`resultRef`、`artifacts[]`，其中 screenshot 由 Playwright 产出，身份由服务端上下文盖章而非 tool 参数自报。

## 流程 L2：动词序列、条件与调度

| 项目 / 仓库 | 许可证 | 活跃度 | 语言 / 运行时 | 覆盖该层什么 | 可抽取的形状/常量 | 接入成本 |
|---|---|---|---|---|---|---|
| [statelyai/xstate](https://github.com/statelyai/xstate) | MIT——[LICENSE](https://github.com/statelyai/xstate/blob/main/LICENSE) | 2026-09-15 · 148 | TypeScript；Node + 浏览器 | 有限状态机、guard、action、actor 与显式 transition | `createMachine(config, implementations?)` 返回 `StateMachine`（[`createMachine.ts:76-153`](https://github.com/statelyai/xstate/blob/main/packages/core/src/createMachine.ts#L76-L153)）；适合把动词序列和条件编译为可检查 transition | **直接依赖**：只取确定性执行内核；不让 machine context 成为 L0 真源，不让 action 绕过 Execution Gateway |
| [temporalio/sdk-typescript](https://github.com/temporalio/sdk-typescript) | MIT——[LICENSE](https://github.com/temporalio/sdk-typescript/blob/main/LICENSE) | 2026-09-16 · 338 | TypeScript worker；另需 Temporal Service | durable workflow、activity retry、timer、signal、长时恢复 | `proxyActivities(options)`（[`workflow.ts:736-742`](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/workflow.ts#L736-L742)）和 `defineSignal(name)`（[`workflow.ts:1445-1451`](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/workflow.ts#L1445-L1451)） | **只作参照**：额外服务、worker 与部署运维远重于当前单工作台调度；其 retry/timeout 语义也不能默认套到交易动词 |
| [TraderAlice/OpenAlice](https://github.com/TraderAlice/OpenAlice)（本机 `docs/workspace-issues-and-scheduling.md`、`src/workspaces/issues/declaration.ts`） | **AGPL-3.0，淘汰代码依赖**——本机 `D:/projects/openalice/LICENSE:1-2` | 2026-07-24 · 1963（本机 checkout） | TypeScript；Node + Markdown/YAML | 一文件一 issue、可选 `when`、owner、状态/优先级、scanner 调度、同一 What 作为可见定义与运行输入 | `ISSUE_STATUSES`、`ISSUE_PRIORITIES`、终态见 `declaration.ts:60-70`；`at/every/cron` discriminated union 见 `:73-86`；默认 `status: todo`、`priority: none` 和可选 `when` 见 `:114-121`；`issueFirePrompt()` 直接返回 What 见 `:184-188` | **只作参照**：AGPL；借“一份可见定义，不再藏第二 prompt”“单个坏定义隔离失败”“终态关闭调度”的形状 |

**结论：推荐 XState 作为 L2 的状态机执行内核，调度和持久流程定义自建。** Temporal 在单用户工作台阶段引入独立服务和 worker，成本高于收益；OpenAlice 不能依赖。L2 只保存流程定义与运行游标，权威工作区状态仍在 L0；每个交易 action 调用 L1 动词并穿过 Execution Gateway，不在 XState action 内直连 broker。

## 动词 L1：工作区语义动作的契约校验与注册

| 项目 / 仓库 | 许可证 | 活跃度 | 语言 / 运行时 | 覆盖该层什么 | 可抽取的形状/常量 | 接入成本 |
|---|---|---|---|---|---|---|
| [colinhacks/zod](https://github.com/colinhacks/zod)（本仓已有 Zod 4） | MIT——[LICENSE](https://github.com/colinhacks/zod/blob/main/LICENSE) | 2026-09-13 · 595 | TypeScript；Node + 浏览器 | 动词 input/output schema、运行时 parse、静态类型推导和 schema registry | `safeParse(schema, value)` 返回 success/error union（[`parse.ts:22-27`](https://github.com/colinhacks/zod/blob/main/packages/zod/src/v4/classic/parse.ts#L22-L27)）；`$ZodRegistry` 用 WeakMap + id map（[`registries.ts:27-43`](https://github.com/colinhacks/zod/blob/main/packages/zod/src/v4/core/registries.ts#L27-L43)），`registry()` 构造器见 [`:90-92`](https://github.com/colinhacks/zod/blob/main/packages/zod/src/v4/core/registries.ts#L90-L92) | **直接依赖**：本仓已装；一套 schema 同时驱动运行时校验、TS 类型和 MCP input schema，避免第二套契约 |
| [open-circle/valibot](https://github.com/open-circle/valibot) | MIT——[LICENSE](https://github.com/open-circle/valibot/blob/main/LICENSE.md) | 2026-09-14 · 469 | TypeScript；Node + 浏览器 | 模块化 schema 与 safe parse | `safeParse(schema, input, config?)` 返回 `SafeParseResult`（[`safeParse.ts:20-26`](https://github.com/open-circle/valibot/blob/main/library/src/methods/safeParse/safeParse.ts#L20-L26)） | **只作参照**：能力合规但本仓已有 Zod；并存会制造两套错误格式、类型推导和 MCP schema 转换 |
| [TraderAlice/OpenAlice](https://github.com/TraderAlice/OpenAlice)（本机 `src/workspaces/cli/bin/openalice-cli.cjs`、`src/server/mcp.ts`） | **AGPL-3.0，淘汰代码依赖**——本机 `D:/projects/openalice/LICENSE:1-2` | 2026-07-24 · 1963（本机 checkout） | JavaScript/TypeScript；Node | 一份 manifest 映射为 `<group> <verb>` CLI、flag parser、help 与后端 invoke；同一 catalog 注册 MCP | CLI 从 manifest 取 group/verb/schema，再 `parseFlags` + `invoke`，见 `openalice-cli.cjs:64-100`、`:120-123`、`:201-315`；MCP 侧 `registerTool(name, { description, inputSchema }, execute)` 见 `src/server/mcp.ts:85-88` | **只作参照**：AGPL；借“一个动词描述同时投影 CLI 与 MCP、身份不进入业务参数”的形状，独立重写 |

**结论：推荐复用 Zod 4，淘汰 Valibot。** L1 应只有一个 `VerbDefinition` 注册表：稳定名称、说明、Zod input/output、风险级别、handler 和 capability；MCP 与 CLI 只是投影。Zod 已在 `package.json:59`，切换或并存 Valibot没有净收益。领域动词名称、交易前置条件与 handler 均为 KATANAview 自有，不能从 OpenAlice 复制。

## 状态 L0：页面外可读的工作区状态真源

| 项目 / 仓库 | 许可证 | 活跃度 | 语言 / 运行时 | 覆盖该层什么 | 可抽取的形状/常量 | 接入成本 |
|---|---|---|---|---|---|---|
| [WiseLibs/better-sqlite3](https://github.com/WiseLibs/better-sqlite3)（本仓已有） | MIT——[LICENSE](https://github.com/WiseLibs/better-sqlite3/blob/master/LICENSE) | 2026-08-10 · 84 | JavaScript/C++ native addon；Node | 单文件 SQLite、同步事务、WAL 可选、页面外查询和原子状态更新 | `new Database(path, options)`；锁等待 `timeout` 默认 5000ms（[`api.md:31-45`](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md#L31-L45)）；`db.transaction(fn)` 成功 commit、异常 rollback，并提供 deferred/immediate/exclusive（[`api.md:56-96`](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md#L56-L96)） | **直接依赖**：本仓已装；事务、索引和并发读取比手写 JSON 文件锁更可靠，且无需外部服务 |
| [typicode/lowdb](https://github.com/typicode/lowdb) | MIT——[LICENSE](https://github.com/typicode/lowdb/blob/main/LICENSE) | 2026-03-27 · 1 | TypeScript；Node ESM | JSON adapter、内存对象、显式 read/write/update | `new Low(adapter, defaultData)`，`write()` 整体交给 adapter，`update(fn)` 后立即 write（[`Low.ts:16-37`](https://github.com/typicode/lowdb/blob/main/src/core/Low.ts#L16-L37)） | **只作参照**：近一年仅 1 次提交；整对象写回、查询和跨进程并发不适合状态、证据、流程游标共同增长的工作台 |

**结论：推荐直接复用 `better-sqlite3`，淘汰 lowdb。** 自建的是 KATANAview 的 `WorkspaceStatePort` 与表结构，不是数据库引擎。现有 `MarketDataReadPort` 已证明 port 隔离方式：`lib/market-data-read-port.ts:470-477` 只暴露领域读能力，不泄漏 provider；L0 同理只暴露 snapshot/query/append/compare-and-set 等语义。SQLite 是页面外真源，React store 与 GUI 仅订阅投影；交易账户权威与交易锁仍由既有 Execution Gateway 管理，不能被通用 workspace 表替代。

## OpenAlice 可借清单

OpenAlice 本机 `D:/projects/openalice/LICENSE:1-2` 明确为 **AGPL-3.0**。因此下列 OpenAlice 自有代码均**不可作为产品代码依赖或复制来源**；这里只记录可 clean-room 重写的接口形状。第三方 `@modelcontextprotocol/*` SDK 许可独立，已在传输层单列为可直接依赖。

| OpenAlice 资产 | 定位 | 可借内容 | 使用边界 |
|---|---|---|---|
| `.mcp.json:3-5` | MCP 客户端配置 | `streamable-http` + workspace endpoint 配置形状 | **只能借形状**；不复制文件 |
| `src/server/mcp.ts:85-224` | MCP server | tool catalog 注册、每请求建 server、workspace 身份由路由上下文闭包注入 | **只能借形状**；基于官方 SDK 独立实现 |
| `docs/conversation-provenance.md:34-163` | provenance 设计 | workspace / product session / execution / artifact 四级身份；authoritative origin；可变 artifact 带 revision | **只能借形状**；KATANAview 自建 schema 与存储 |
| `src/core/provenance-store.ts:22-86` | provenance 实现 | discriminated artifact ref、action enum、append-only record、更新合并窗口 | **只能借形状**；不复制 Zod schema 或实现 |
| `docs/workspace-issues-and-scheduling.md` | issue + scheduler 说明 | 一文件一 work definition、可选 schedule、终态停调度、失败隔离 | **只能借形状**；不沿用其领域状态名作为交易语义 |
| `src/workspaces/issues/declaration.ts:58-188` | issue 契约 | 64 KiB 上限、状态/优先级、`at/every/cron` union、可见 What 即运行输入 | **只能借形状**；常量需由 KATANAview 自己裁定 |
| `src/workspaces/cli/bin/openalice-cli.cjs:64-315` | `alice-workspace` CLI | manifest → group/verb/help/flag parser/invoke；同一动词表投影人和 agent 表面 | **只能借形状**；不得复制 CLI payload |
| `default/skills/alice-workspace/SKILL.md:86-115` | agent 使用契约 | provenance/show/ask 的名词与可发现命令分组 | **只能借形状**；文案和命令由 KATANAview 自定义 |

## 主循环复核记录（2026-09-17）

由 OMP 实例（CERE-495）产出，主循环独立复核，不采信自述：

| 抽查项 | 声明 | 实测 | 结论 |
|---|---|---|---|
| OpenAlice 许可证 | AGPL-3.0（`LICENSE:1-2`） | 读 `D:/projects/openalice/LICENSE` 原文：GNU AFFERO GENERAL PUBLIC LICENSE v3 | ✅ 决定性发现：代码不可依赖 |
| MCP TypeScript SDK 许可证 | Apache-2.0 / MIT 迁移期 | 读 raw LICENSE：Apache-2.0 + MIT + CC-BY-4.0，含迁移声明；`gh api` 报 NOASSERTION（多许可证） | ✅ |
| zod / xstate / playwright / better-sqlite3 | MIT / MIT / Apache-2.0 / MIT | `gh api repos/*/license` 四条完全一致 | ✅ |
| 「本仓已有 Zod 4（`package.json:59`）」 | — | `"zod": "^4.5.4"` 确在第 59 行 | ✅ 行号精确 |
| 「本仓已有 better-sqlite3 / @playwright/test」 | — | `^13.0.3`（`:46`）/ `^1.63.0`（`:62`） | ✅ |
| 「推荐 v2 拆包 `@modelcontextprotocol/server`」 | 已是稳定线 | `npm view` → 2.0.0 存在；`@modelcontextprotocol/sdk` 1.30.0 | ✅ |
| markdownlint / TBD / 七字段行数 | — | 0 issue / 0 / 23 行（五层） | ✅ |

采纳的五项选型：传输 = `@modelcontextprotocol/server` 2.x；证据 = Playwright 截图 + 自建 append-only `EvidenceRecord`；
流程 = XState 执行内核 + 自建调度与持久定义；动词契约 = 本仓 Zod 4 单一注册表投影 MCP 与 CLI；状态 = 本仓
`better-sqlite3` + 自建 `WorkspaceStatePort`。**OpenAlice 全部只借形状，零代码复制。**

## 改判（D-014，2026-09-17）：OpenAlice 从「只借形状」改为「可直接复用」

用户裁定：OpenAlice 是共同开发的项目，KATANAview 可开源，AGPL-3.0 兼容——本表所有 OpenAlice 行的
「只作参照 / 只能借形状」**作废**，改为可依赖或搬入。实测可复用单元与耦合度见台账 D-014；
唯一保留的"不复用"是它的文件式状态存储（无事务/CAS），本表状态 L0 的 `better-sqlite3` 结论不变。
许可证后果：本仓对外分发须以 AGPL-3.0 兼容方式提供源码。
