---
title: '迁移 OpenTerminalUI 前端界面与组件系统'
type: 'feature'
created: '2026-09-02'
status: 'done'
baseline_commit: 'dca2a8bbadaeb957c3394103435cecb8026a6820'
review_loop_iteration: 0
context:
  - 'CONTEXT.md'
  - 'AGENTS.md'
  - 'DESIGN.md'
  - 'MOTION.md'
  - 'docs/PRODUCTIZATION_READINESS.md'
---

<frozen-after-approval reason="人类确认的迁移目标；未经重新协商不得扩大或缩小">

## Intent

**Problem:** KATANAview 现有 Web 终端缺少 OpenTerminalUI 已经具备的完整工作台、市场分析、筛选、回测、风险、ETF、期权和研究类可视化组件，无法覆盖用户要求的模板丰富度与信息密度。

**Approach:** 迁移 OpenTerminalUI 的全部前端页面、组件、布局、导航和工作区交互到现有 Next.js Web 应用中，保留 KATANAview 的行情连接、回放会话、交易账户、交易锁、Execution Gateway、Workspace 持久化和领域数据权威。Vite/React Router 页面必须适配为 Next App Router 页面或现有面板，不直接替换 KATANAview 的运行时边界。

## Boundaries & Constraints

**Always:** 以 OpenTerminalUI 仓库 MIT 许可为迁移依据并保留归属记录；优先迁移可复用组件和视觉结构，再接入 KATANAview 数据契约；所有行情、订单、持仓和交易动作继续经过既有权威状态与 Execution Gateway；保留数据来源、回放/演示身份和 unavailable/stale/error 状态；组件使用 KATANAview 主题令牌并支持键盘、窄屏和 reduced-motion。

**Never:** 不把 OpenTerminalUI 的 FastAPI 后端、数据库、认证体系或 Python 业务服务直接复制进本次 Web 前端迁移；不覆盖或绕过 KATANAview 的交易锁、账户边界、回放语义、存档格式和 Rust 渲染核心；不复制第三方品牌、远程接口、受许可限制的 vendor bundle 或截图作为运行时内容；不以静态占位卡片宣称功能已迁移。

## I/O & Edge-Case Matrix

| 场景 | 输入 / 状态 | 预期行为 | 错误处理 |
|---|---|---|---|
| 打开工作台 | 用户访问既有 Web 入口 | 显示迁移后的导航、市场工作台和工作区入口 | 路由加载失败显示可恢复错误，不白屏 |
| 创建模板 | 选择市场、研究、回测或交易模板 | 模板创建真实面板、布局、主题和筛选状态 | 未支持数据明确显示 unavailable，不伪造实时值 |
| 数据不可用 | API、行情连接或回放源断开 | 面板保留结构并显示 source/status/error | 不回退成未标记的随机数据 |
| 交易动作 | 从 DOM、订单或持仓界面触发动作 | 继续经过 Execution Gateway 和全局交易锁 | 锁定时显示拒绝原因且无副作用 |
| 刷新恢复 | 修改布局、模板和主题后刷新 | Workspace 状态完整恢复 | 旧存档走现有 migration，不丢失未知字段 |

</frozen-after-approval>

## Code Map

- `app/` -- 现有 Next App Router 路由与页面边界，迁移页面的最终宿主。
- `components/terminal/` -- 现有面板注册表、PanelShell、PanelContainer、RGL 工作区和模板实例化入口。
- `components/terminal/panels/` -- 现有行情、图表、订单流、筛选、资讯、回测和可视化面板，迁移时优先复用并扩展。
- `lib/market-data.ts`、`lib/market-breadth.ts`、`lib/short-term-market.ts` -- 行情和短线组件数据契约，禁止由 UI 复制权威状态。
- `lib/execution-gateway.ts`、`lib/risk-gate.ts`、`lib/workspace-migration.ts` -- 交易安全和存档迁移边界，只能通过现有接口消费。
- `app/globals.css`、`app/terminal.css`、`DESIGN.md`、`MOTION.md` -- KATANAview 视觉、密度和动效令牌。
- 外部来源 `Hitheshkaranth/OpenTerminalUI/frontend/src/` -- MIT 前端组件、页面、工作区、图表、分析和导航实现的迁移来源；迁入前做 Next/数据契约适配。

## Tasks & Acceptance

**Execution:**
- [x] `packages/ofc/`、现有类型错误文件 -- 先恢复基线构建，避免迁移错误被既有冲突掩盖。
- [x] `components/terminal/`、`app/` -- 建立 OpenTerminalUI 页面到 Next 路由/面板的映射并迁移共享壳、导航和工作区交互。
- [x] `components/terminal/panels/`、`lib/short-term-market.ts` -- 迁移市场总览、指数条、扫描、ETF、热力图、板块、连板、资讯和研究组件。
- [x] `lib/workspace-template-catalog.ts` -- 用迁移后的组件组合完整模板并保留来源、主题、筛选和持久化元数据。
- [x] `tests/`、`lib/*.test.ts` -- 覆盖模板创建、数据状态、交易安全、布局恢复和关键组件交互。

**Acceptance Criteria:**
- Given 用户访问 Web 终端，when 打开工作区入口，then 能浏览并创建迁移后的市场、研究、回测、风险、ETF、期权和交易类界面。
- Given 任一迁移页面，when 它消费行情或账户数据，then 数据来源和状态可见，且不绕过既有领域边界。
- Given 用户创建并修改模板，when 刷新页面，then 布局、面板、主题、筛选和联动关系保持一致。
- Given 交易锁开启，when 用户从迁移后的交易界面发起动作，then Execution Gateway 返回拒绝结果且没有账户副作用。
- Given 桌面和窄屏视口，when 执行浏览器烟测，then 关键导航、面板内容和操作控件无重叠、裁切或不可达状态。

## Design Notes

OpenTerminalUI 是 MIT 许可的 React 18/Vite/React Router 应用，KATANAview 是 Next 16/React 19/RGL 应用；迁移的是前端产品能力，不是把两套运行时强行合并。页面级能力优先通过现有 Next 路由承载，能与 Workspace/PanelSpec 对齐的能力进入组件库，交易和数据逻辑只接 KATANAview 的权威适配层。

## Verification

**Commands:**
- `pnpm exec tsc --noEmit` -- 类型检查通过。
- `pnpm build` -- Next 生产构建通过。
- `pnpm exec vitest run` -- 129 个测试文件、1196 个测试通过。
- `cargo clippy --workspace --all-targets -- -D warnings` -- 通过；仅有 `proc-macro-error2` future-incompatibility warning。
- `ruff check services/vbt-service` -- 通过。

**Smoke gate:**
- `components/terminal/panels/asset-panels.test.tsx`、`research-panels.test.tsx`、`stress-test.test.tsx`、`components/backtest/lab.test.tsx`、`components/terminal/workspace-tabs.test.tsx` 在 1440px 与 390px 视口循环执行交互烟测；另由 `panel-registry.test.ts` 覆盖全部迁移页面族、面板注册和选择回调。
- Workspace、回放和 Execution Gateway 边界由 `workspace-tabs.test.tsx`、`workspace-transitions.test.ts`、`kd-feed-replay.test.ts`、`replay-control.test.ts`、`replay-hotkey-integration.test.ts`、`execution-gateway.test.ts` 及注册表交易面板注入测试覆盖。

**Visual limitation:**
- 已尝试启动实际浏览器进行桌面/窄屏视觉检查，但当前浏览器探针被阻断；本次以确定性的 1440/390 jsdom 行为烟测作为仓库 smoke gate，未把未执行的像素级视觉结论写成已验证事实。
