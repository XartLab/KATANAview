# 设计账户、行情与回放运行时

Type: grilling
Status: open
Blocked by: 01, 02, 03

## Question

如何把 D-007 的领域边界落实为可演进接口，使行情连接、模拟交易账户、回放账户、交易锁和运行证据相互独立，同时从当前 fixture/PAPER mock 平滑迁移？

## Answer


## Comments

- 2026-07-13 产品化评估发现 release-blocking candidate：`lib/risk-gate.ts` 拒绝全部 P0 意图，但 `packages/tv-chart/src/TradingTerminal.tsx` 未传受控 broker 时自动启用 `createMockBroker`，其 market order 会在内存成交。运行时设计必须建立唯一 Execution Gateway，并用 DOM、热键、Trade Ticket、TV Terminal 的跨表面测试证明无绕行路径。详见 `docs/PRODUCTIZATION_READINESS.md`。
