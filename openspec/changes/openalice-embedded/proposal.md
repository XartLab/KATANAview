## Why

用户裁定（D-010 第 2 条）：OpenAlice 内置进 KATANAview，采用同样的 Alice 架构，KATANAview 里做出来
觉得不错的东西要能回流复用到 OpenAlice。审计（CERE-454）证实当前只有一个悬空的只读 UTA 适配器
（`lib/alice-uta-client.ts` + `app/api/account/*`，components/ 零消费者，且这些 route **没有 session 检查**），
没有任何 Alice 对话 / 工作区 / 工具 / 证据能力；名为"AI 分析"的面板是 seededRand 打分。

## Alice 架构事实（权威仓 D:/projects/openalice，v0.84.0-beta，AGPL-3.0-only）

- Alice = `src/`（Hono 服务）：Workspace 生命周期、`ToolCenter`（Vercel AI SDK `Tool` 注册表）、MCP export、
  AI provider presets。**没有进程内 agent loop**——模型循环跑在原生 CLI（claude / codex / opencode / pi），
  Alice 通过 PTY / WebPi JSON-RPC 托管。
- UTA = `services/uta`（Hono，:47333）：唯一 broker 写路径，`stagePlaceOrder → commit → push`，`readOnly` 可拒 push。
- UI = `ui/`（React 19 + Zustand SPA，`private:true`，不可作包引入）；传输 = REST + SSE + WebSocket(终端)。
- 可引入的包只有 `packages/uta-protocol` 等协议/适配层；agent core 与 UI 均未打包。
- 上游 AGENTS.md：Alice `src/` 管工作区/工具/UTA client，交易写入只归 `services/uta/`；新 agent 能力以
  Workspace 模板 / skills / 卫星仓交付，不在 `src/` 长平行引擎。

## What Changes（提案，接入方式待用户确认）

- KATANAview 嵌入**同一 Alice client / workspace contract**：Alice + UTA 作为伴生服务运行，KATANAview 不再造
  agent loop，也不把 UTA 状态机搬进前端。
- 回流分两层（design §3）：后端能力（工具 / skill / Workspace 模板 / UTA 适配器）直接 PR 到 openalice；
  前端 UX 要回流须有独立 headless 层（Alice client / 会话 store / 消息模型），候选存放是在 OpenAlice 提取
  `@traderalice/*` 内部包、由 OpenAlice UI 与 KATANAview 共同消费——**其许可与版权归属未决**，裁定前只定协议。
- 新增 `alice` 面板类型（单例）：会话流、Workspace 切换、工具清单、Alice 可达性（面板局部 + 全局连接抽屉，
  不进 `source-status-bar.tsx`）。
- 账户视图：显式账户选择器，账户与数据/读模型来源正交（`accountKind / provider / environment / sourceMode / readModelSource`），
  fixture 演示、Replay、UTA 各自独立 read model，未选中/未授权 fail closed。
- 安全：`/api/account/*` 与新 `/api/alice/*` 一并加 KATANAview 会话鉴权、账户授权、route/resource allowlist、
  loopback-only upstream、Origin/CSRF；agent 副作用的能力 allowlist 由 OpenAlice Workspace profile 拥有，
  KATANAview 代理只校验 profile id。
- 假"AI 分析"面板下架或明标 fixture。

**Non-goals（本期）**：不给 Alice 任何交易写路径（`rejectWrite`、`createUnavailableOrderRepository()` 不变）；
UTA 是否成为 Execution Gateway 汇是独立决策票；不 iframe OpenAlice UI；不复制 `ui/` 或 `src/` 源码进本仓。

## Capabilities

### New Capabilities

- `alice-satellite`：Alice / UTA 伴生服务发现、鉴权代理、只读会话流、独立账户读模型。

### Modified Capabilities

无。Alice 意图卡只能进入 Trade Ticket 的要求写在 `alice-satellite` 内，并**依赖** `unify-execution-gateway` 拥有的
`execution-authority`（尚未归档为 canonical spec，不写 MODIFIED delta）。

## Impact

- `app/api/account/*`：补鉴权与 allowlist（当前无 session 检查即暴露真实 UTA 数据）；`lib/alice-uta-client.ts` 从孤儿变为面板真源。
- 新增 `app/api/alice/*` 代理、`components/terminal/panels/alice.tsx`、`terminal-status` 连接抽屉；
  `positions-orders.tsx` 账户选择器；`ai-analysis.tsx` 处置。
- `docs/architecture/TRADING_PLATFORM_WHEELS.md` §1 / §10 已加 D-010 部分取代注。
- 许可：**待审**。HTTP 进程边界是否足以让 KATANAview 免于 AGPL 义务、共享 headless 包的版权/双许可/NOTICE，
  都是产品/法律决策，本 change 不下结论。
- 跨仓：任何 openalice 侧改动按 `docs/FLEET_COLLABORATION.md` 固定 base SHA、owned paths、验证回执。
