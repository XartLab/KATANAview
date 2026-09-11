# Design: openalice-embedded

状态：**未验证草案**。D-010 只锁"内置 + 同一 Alice 架构 + 可回流"；下面的 seam、只读边界、分期是 agent 设计，待确认。

## 1. 三种 seam 对比

| seam                           | 同一 Alice 架构                                 | 回流                                   | 许可           | 结论                         |
| ------------------------------ | ----------------------------------------------- | -------------------------------------- | -------------- | ---------------------------- |
| A. iframe `ui/`                | 是（整个 OpenAlice 壳）                         | 差：改的是外仓 SPA 源码                | 进程边界清晰   | 短期演示可用，不作为产品形态 |
| B. 服务权威 + 共享 headless 层 | 是（Alice/UTA 原样运行；client/store 契约共享） | 后端能力 PR 上游；前端 UX 经共享层回流 | 共享层许可待审 | **推荐**                     |
| C. 包引入 agent core / UI      | 只有协议包可引；agent core / UI 未打包          | 需先重构上游                           | 引入即派生风险 | 不可行（本期）               |

## 2. 运行拓扑（B）

```
KATANAview (Next.js :3000)
  ├─ /api/alice/*    → Alice  http://127.0.0.1:<OPENALICE_PORT>   (REST 代理，鉴权 + allowlist)
  ├─ /api/account/*  → UTA    http://127.0.0.1:47333               (已有；补鉴权 + allowlist)
  └─ 会话流：复用 WebPi REST 轮询契约（§2.1），无 WS / SSE
OpenAlice
  ├─ src/  Alice：Workspace、ToolCenter、MCP export、provider presets
  └─ services/uta：stage→commit→push，readOnly=true（本期）
```

### 2.1 会话流传输（已按实码核实，不是 WS/SSE）

OpenAlice 的 WebPi 是 **REST 轮询**：`ui/src/components/workspace/WebPiView.tsx:43-64` 用 `getWebPiSession(wsId, sid, revision)`
按 350ms（working/compacting/retrying）/ 1500ms 轮询，服务端 `workspaces.ts:1547-1560` 以 `revision` 返回 `unchanged`；
prompt / abort 也是 REST（`/webpi/prompt`、`/webpi/abort`）。WS 只属于原始 PTY Terminal。

**能力边界**：`workspaces.ts:1500-1515` 写死 WebPi 只对 `record.agent === 'pi'` 开放（`unsupported_surface` 409）；
claude / codex / opencode 仍是 PTY Terminal 表面。因此首期 Alice 面板必须标为 **"Pi 会话"**，不得宣称通用 Alice / 全 provider。
多 CLI 内置需另行设计 PTY 表面或等上游统一会话协议——本 change 不做，也不做 WS 代理。

## 3. 回流的两个层次（诚实划界）

1. **后端能力**（工具、skill、Workspace 模板、UTA broker 适配器、MCP 端点）：在 openalice 仓提 PR，KATANAview 只提供端点。
2. **前端 UX**（会话流渲染、意图卡、可达性、面板交互）：只有做成**独立 headless 层**才能回流——
   Alice 传输客户端（REST/SSE/WS）、会话 store、消息模型、必要时无 chrome 的嵌入组件；KATANAview 只保留终端 chrome。
   - 候选存放：在 OpenAlice 提取内部 `@traderalice/alice-client`（+ 可选 `@traderalice/alice-embed`），OpenAlice UI 与
     KATANAview 共同消费，避免复制状态机与交互。
   - **license decision gap**：OpenAlice 是 AGPL-3.0-only，KATANAview 无 LICENSE、版权归属未建立；KATANAview 引入
     `@traderalice/*` 包会改变分发义务。存放仓、版权、双许可、NOTICE 都是产品/法律决策，不由本 change 决定。
   - **裁定前**：只定义该层的协议（接口形状、消息 schema、事件名），不复制 OpenAlice 代码，不承诺发布许可；
     KATANAview 第一版组件按协议写，届时可整体搬迁。

## 4. Alice 面板（KATANAview 原生 React，按 §3 协议）

- 单例面板类型 `alice`，**`quoteBound: false`**：首期没有把所选品种注入 Alice workspace/session 的契约，不加入 A/B/C/D 联动、
  不显示组色点；日后要 symbol context 时以显式、带 provenance 的工具/上下文接口接入。
- 区块：Pi 会话流（WebPi 快照直显，Markdown 走已装 `@tanstack/markdown`）、输入框、Workspace 选择、工具清单（`getInventory()`）、
  可达性徽章（Alice / UTA / agent CLI）——放面板局部 + 全局 `terminal-status` 连接抽屉，
  不进 `source-status-bar.tsx`（那里只表达行情来源 / 截至 / provenance）。
- Provenance：每条 Alice 输出标 provider / workspace / session id；按仓规只能作 hypothesis/review。
- 不提供任何下单按钮；Alice 若提出订单意图，只渲染为"意图卡"，点击进入 KATANAview 唯一 Execution Gateway 的
  Trade Ticket，由现有交易锁裁决。

## 5. 账户视图（不得混淆账户类型）

- `positions-orders.tsx` 当前标签是 PAPER（本地 `paper-broker.ts` fixture）。UTA 可能返回实盘 / 模拟 / demo 多类账户；
  fixture、模拟交易账户、回放账户、实盘交易账户不得混为一个 read model（AGENTS.md、D-007）。
- **不从传输状态推断语义**：`alice-uta-client.ts` 的 `status: LIVE | UNAVAILABLE` 只表示请求可用性，不证明账户是实盘或行情实时。
  `accountKind` / `environment` 只能来自 UTA 账户元数据的权威字段，`sourceMode` 只能来自行情连接；拿不到就显示 `unknown`。
- 显式账户选择器；账户与数据/读模型来源正交：
  `accountKind: paper | replay | live | not_applicable`（现有 `paper-broker.ts` fixture **不是**模拟交易账户——兼容矩阵明确
  PAPER 链路只拒单、无模拟成交，故为 `not_applicable`，用 `readModelSource: fixture` 单独标识，直到真正的模拟交易账户
  状态机存在）、`provider: none | uta`、`environment: demo | live`（仅 provider=uta）、`accountId`、
  `sourceMode: fixture | live | replay`（行情连接，独立于账户）、`provenance`。
- 各自独立 read model：fixture 演示、Replay、UTA 各走各的；徽章分别表达账户与数据/读模型来源（D-001 / D-007）。
- **fail closed**：未选中或未授权账户时不显示任何 UTA 数据，也不把 UTA 状态灌进 PAPER 标签下。
- "Broker: 未连接" 改为按所选账户 provider 的 `getHealth()` 实测；只有 UTA 真的是所选 provider 时才在账户区显示其健康。
- Bot Activity tab：读 Alice workspace 事件流，替换"即将上线"占位。

## 6. 安全契约（代理与输入链路）

`/api/alice/*` 与 `/api/account/*` 代理的是本机高权限 Workspace / agent CLI / 真实账户数据：

- **现有缺口**：`app/api/account/route.ts` 与 `[accountId]/route.ts` 无 session 检查即返回 UTA balances/positions/orders/fills。
  任何 UI 消费前先补：KATANAview 会话鉴权（`better-auth` 已在依赖）+ 账户授权（accountId 属于该会话可见集合）+
  resource allowlist；测试未登录 / 越权 accountId 拒绝。
- **route / method allowlist**：代理只放行显式枚举的路径与方法；无任意 URL 转发；upstream 固定 loopback。
- **Origin / CSRF**：mutating 请求与实时流校验 Origin；SSE 只读。
- **两种"写"分开**：
  - 交易写：本期为零（`rejectWrite`、`createUnavailableOrderRepository()`、UTA `readOnly`）。
  - agent 副作用：Phase 2 输入会触发 ToolCenter / MCP / CLI 工具。代理层只能限路由，**限不了 CLI 会调哪些工具**；
    能力 allowlist 与审计的 owner 是 OpenAlice 的专用 Workspace template / profile，KATANAview 代理只校验
    workspace / profile id 属于允许集合。"不可绕过"的验收在 OpenAlice 侧落地（PR 上游）。
  - "无交易写" ≠ "agent 无副作用"，文档与徽章分开表述。

## 7. 执行边界（明确不裁）

- 两套"gateway"：KATANAview `lib/execution-gateway.ts`（前端唯一意图入口 + 交易锁）与 UTA stage/commit/push
  （外部账户权威）。可以是入口 / 汇关系，但需独立决策：Gateway 的 order repository 是否换成 UTA client。
  本 change 保持 `createUnavailableOrderRepository()` 与 `rejectWrite` 不变。

## 8. 跨仓协作

- 按 `docs/FLEET_COLLABORATION.md`：固定 KATANAview 与 openalice 两仓 base SHA、只读 / owned paths、权限、验收回执；
  每个 worker 独立 worktree/branch；不在脏 worktree 上建共享包基线。

## 9. 分期

- Phase 1：服务发现 + 可达性 + `/api/account` 鉴权补齐 + 账户选择器 + Alice 面板只读会话流 + §2.1 spike + §6 代理契约。
- Phase 2：输入 / Workspace 切换 / 工具清单（OpenAlice profile allowlist + 审计）+ KATANAview MCP 端点回流（openalice 侧 PR）。
- Phase 3（独立票）：UTA 作为 Execution Gateway 汇；§3 headless 层的存放与许可裁定。

## 10. 失败态 / 回滚 / 证据边界

- 失败态：Alice / UTA 不可达、未授权、profile 不在允许集合 → 面板明示，不伪装，不回退到 fixture 假装连接。
- 回滚：`alice` 面板是新增类型；`positions-orders.tsx` 默认仍选 fixture 读模型，UTA provider 需显式选择。
- 证据：鉴权/allowlist/fail-closed 各有 route 测试；真实 UTA 契约测试（当前只有单测，未验过真服务）。

## 11. 风险

- Alice 在 Windows 上的 PTY / agent CLI 依赖——KATANAview 只消费，不负责启动；启动脚本归 openalice 仓 / k-atana-runtime。
- 上游 fork 已领先官方 23 个版本；回流目标默认是 fork（D:/projects/openalice），官方另议。
