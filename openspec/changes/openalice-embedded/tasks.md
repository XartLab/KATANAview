## 0. 裁定（门）

- [ ] 0.1 用户确认 seam = B（服务权威 + 共享 headless 层）；否则回到 design §1 重选。验证：`docs/ux/UX_DECISION_LEDGER.md` 追加记录。
- [ ] 0.2 用户确认本期 Alice 无交易写路径；UTA 作 Gateway 汇另立票。验证：同上。
- [ ] 0.3 headless 复用层的存放仓与许可（design §3）——产品/法律决策，裁定前只定协议不复制代码。验证：同上。
- [ ] 0.4 按 `docs/FLEET_COLLABORATION.md` 固定 KATANAview / openalice 两仓 base SHA、owned paths、验收回执。验证：`.scratch/tv-alice-program/map.md` 记录两仓 SHA。

## 1. 鉴权、伴生服务与代理安全（req: `alice-satellite` / routes authenticated）

- [ ] 1.1 test-first：`app/api/account/route.test.ts` + `[accountId]/route.test.ts` —— 未登录 401、越权 accountId 403、非法 resource 404，均不打上游；然后补鉴权 + 授权 + allowlist。`pnpm vitest run app/api/account`
- [ ] 1.2 test-first：`lib/alice-uta-client.live.test.ts` 对真实 UTA（:47333）做契约测试（鉴权、响应 schema、失败态），无服务时 skip 并标注。`OPENALICE_UTA_URL=http://127.0.0.1:47333 pnpm vitest run lib/alice-uta-client.live.test.ts`
- [ ] 1.3 test-first：`app/api/alice/health/route.test.ts`；然后加 `OPENALICE_URL` 配置与 health route；可达性进 Alice 面板局部与 `terminal-status` 连接抽屉，不进 `source-status-bar.tsx`（`terminal-status.test.tsx` 断言 source bar 不变）。`pnpm vitest run app/api/alice components/terminal/terminal-status.test.tsx`
- [ ] 1.4 test-first：`app/api/alice/[...path]/route.test.ts` —— allowlist 外路径 404、非 loopback upstream 拒绝、无会话 401、Origin 不符 403、无任意 URL 转发；然后实现无状态 REST 代理（含 WebPi `open/get/prompt/abort`），`revision`/`unchanged` 原样透传，非 Pi 会话 `unsupported_surface` 原样透出。`pnpm vitest run app/api/alice`
- [ ] 1.5 test-first：headless client/store 的轮询节奏（350/1500ms）与 `unchanged` 短路在客户端，卸载 / 切 session 取消 timer；代理不持有会话状态。`pnpm vitest run lib/alice-client`

## 2. 账户读模型（req: `alice-satellite` / Account read models stay separate）

- [ ] 2.1 test-first：`positions-orders.test.tsx` —— 默认 fixture 读模型（`accountKind: not_applicable`, `readModelSource: fixture`）；未选中 / 未授权 UTA 账户不渲染任何 UTA 数据；`status: LIVE` 不推断 environment，缺失显示 `unknown`；然后实现账户选择器与正交字段。`pnpm vitest run components/terminal/panels/positions-orders.test.tsx`
- [ ] 2.2 test-first：所选 provider 的 `getHealth()` 驱动 "Broker" 文案；Bot Activity tab 读 Alice 事件流；然后实现。`pnpm vitest run components/terminal/panels/positions-orders.test.tsx`

## 3. Alice 面板（req: `alice-satellite` / session surface、hypothesis not execution、agent side effects）

- [ ] 3.1 定义 headless 协议：`lib/alice-client/protocol.ts`（传输接口、会话 store 形状、消息 schema、事件名）+ 类型测试；不复制 OpenAlice 代码。`pnpm exec tsc --noEmit && pnpm vitest run lib/alice-client`
- [ ] 3.2 test-first：`panel-registry.test.ts` 断言 `alice` 单例、`quoteBound: false`、不入联动组；然后注册面板。`pnpm vitest run components/terminal/panel-registry.test.ts`
- [ ] 3.3 test-first：`alice.test.tsx` —— WebPi 快照只读渲染、provenance 标注、面板明标"Pi 会话"、`unsupported_surface` 与不可达原样显示不回退 fixture；然后实现。`pnpm vitest run components/terminal/panels/alice.test.tsx`
- [ ] 3.4 test-first：prompt 只能发往获准 profile（代理校验 profile id ∈ allowlist，否则 403）；OpenAlice 侧 profile 的 tool allowlist + 审计以跨仓回执证明（4.2）；徽章分开"无交易写"与"agent 有副作用"；然后实现输入 / Workspace 切换 / 工具清单。`pnpm vitest run app/api/alice components/terminal/panels/alice.test.tsx`
- [ ] 3.5 test-first：意图卡只能打开 Trade Ticket，经 gateway source `trade_ticket` 拒绝，`rejectWrite` 从不被调用；然后实现。`pnpm vitest run lib/execution-gateway.test.ts components/terminal/panels/alice.test.tsx`
- [ ] 3.6 `ai-analysis.tsx`（seededRand）下架或明标 fixture。验证：`pnpm vitest run components/terminal/panels/research-panels.test.tsx`。

## 4. 回流通道

- [ ] 4.1 KATANAview MCP 端点：行情读模型 port、证据包、工作区状态；test-first `app/api/mcp/*.test.ts`。`pnpm vitest run app/api/mcp`
- [ ] 4.2 在 D:/projects/openalice 提 PR：专用 Workspace template / profile（tool allowlist + 审计 + UTA `readOnly` 不可绕过）+ ToolCenter 注册 KATANAview 端点。验证回执：openalice 仓 `pnpm test` 通过 + profile 测试证明 allowlist / audit；固定 base SHA、owned paths 记入 map。

## 5. 验收

- [ ] 5.1 Alice 面板在真实 Alice + UTA 服务下端到端跑通；服务不可达 / 未授权 / 非 Pi 会话时面板明示、不伪装。验证：浏览器冒烟截图入 `.scratch/tv-alice-program/`。
- [ ] 5.2 `pnpm test`、`pnpm build`、`code-intel sentrux check .`、`code-intel . --mode normal`（CERE-455 转绿后）；更新 `TRADING_PLATFORM_WHEELS.md` §1/§10；map Decisions 追加；Multica 投影回执。
