## Why

当前回放控制只挂在 `lib/kd-feed.ts` 的订单流 lane 上，而终端报价、指数、新闻和价格图仍由 `components/terminal/terminal.tsx` 的独立定时器、`Date.now()` 或独立状态推进。结果是用户看到 `REPLAY` 后，订单流可以暂停/步进，价格图和行情带却继续变化；seek 也只能按 `seq` 单调快进，无法恢复到历史位置。现在需要先建立一个统一的回放会话时间线，才能在进入 Replay Account、订单流性能治理或更多历史数据接入前，保证前端所有观察面板消费同一品种、同一时钟、同一来源和同一可复现状态。

本变更兑现 `CONTEXT.md` 与 UX ledger D-007 的回放会话语义：回放会话是独立时钟和数据连接，不能与行情连接、模拟交易账户、实盘交易账户或交易锁混为单一模式。

## What Changes

- 建立 Web 前端唯一的 `ReplaySession` 状态契约，统一管理 session identity、数据集/seed、品种、时间游标、起止边界、`seq`、倍速、播放状态、来源质量和可复现 provenance。
- 将现有 `kd-feed` replay 控制从“只控制订单流 tick”收敛为会话时钟入口；DOM、Tape、Footprint、Liquidity、Summary、Price Chart、报价带及其状态展示在 Replay 中消费同一时间线。
- 移除或隔离 Replay 路径上的终端独立行情推进，禁止价格图在回放暂停、单步或 seek 后继续由 `terminal.tsx` 的独立 interval/`Date.now()` 推进；日常 fixture playback 与真实行情路径保持现有语义。
- 完善回放控制：进入即暂停、播放/暂停、单步、倍速、前进/回退 seek、退出恢复；回退必须从会话起点重建确定性快照，而不是把当前 `seq` 当作只能增长的游标。
- 保持 `REPLAY` 来源徽章、数据质量、会话游标和交易热键静默语义；回放期间不得创建订单、修改持仓或污染 PAPER/实盘状态。
- 回放游标变化只更新数据，不重置工作区布局、面板设置、图表 viewport、drawings 或当前面板实例身份；切换品种/周期时明确清空并重建会话绑定的数据缓存。
- 增加纯逻辑、feed 集成和终端消费测试，覆盖暂停冻结、单步一致性、前后 seek、重复播放、退出无残留、跨面板同游标、确定性重建和交易无副作用。
- 不新增图表或订单流依赖：主价格图继续使用 `lightweight-charts@5.2.0` adapter，基础 Footprint 继续使用 `lightweight-orderflow-charts@0.2.0`，订单簿热图/DOM/tick stream 继续使用 `@katana/ofc` 与现有自研 renderer。

**Non-goals:** 本变更不接入真实历史行情服务、Binance 全深 diff、REST 重同步或数据供应商许可；不实现 Replay Account、订单撮合、订单/成交/持仓/资金持久化或正向交易；不处理 `FootprintChart.tsx` 的 Canvas2D 合并、VRVP/imbalance 冗余、热图 `dataVersion`/ImageData 性能改造、WebGPU renderer 选型或其他独立重构；不迁移 Rust/GPUI 原生客户端。

## Capabilities

### New Capabilities

- `historical-replay-session`: 定义统一回放会话的状态、时间线、确定性数据源、播放控制、seek 重建、来源标识和生命周期。
- `replay-surface-synchronization`: 定义终端 Shell、价格图、行情带、订单流面板和状态栏如何消费同一回放会话，并保持工作区/视图状态不被时间游标重置。

### Modified Capabilities

- 无。当前仓库没有已发布的 main capability spec；已有 `openspec/changes/*` 中的回放条款只作为兼容基线，本变更不静默改写其他 change 的要求。

## Impact

- 回放与数据时钟：`lib/kd-feed.ts`、`lib/replay-control.ts`、必要时新增同目录的纯逻辑 session 模块。
- 终端状态接线：`components/terminal/terminal.tsx`、`components/terminal/replay-control-bar.tsx`、`components/terminal/source-status-bar.tsx`。
- 图表与数据消费：`components/terminal/price-chart.tsx`、报价带相关终端组件，以及现有 DOM/Tape/Footprint/Liquidity/Summary 的 replay 订阅接线。
- 行为测试：`lib/kd-feed-replay.test.ts`、`lib/replay-control.test.ts`、`lib/replay-hotkey-integration.test.ts`，并按实际消费链补充定向测试；必要时补充 `tests/visual/` 的确定性数据级回归，不伪造像素级能力。
- 兼容与安全：继续遵守 `docs/ux/UX_DECISION_LEDGER.md#D-001`、`#D-007`、`docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md` Gate A/B/C/D，以及唯一 Execution Gateway；Replay 不改变交易锁或账户类型。
- 验证门槛：相关测试、`pnpm exec tsc --noEmit`、`pnpm build`；前端表面还需用当前 `pnpm dev` 实际端口清理 localStorage 后验证进入/暂停/单步/seek/回退/退出和跨面板状态一致性。
