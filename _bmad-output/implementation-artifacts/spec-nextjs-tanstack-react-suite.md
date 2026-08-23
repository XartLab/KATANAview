---
title: 'Next.js TanStack React Suite Compatibility Lab'
type: 'feature'
created: '2026-08-24'
status: 'done'
baseline_commit: 'bfe8d3aa49409436fc42e3415d85555d9dc2d068'
review_loop_iteration: 0
context:
  - '_bmad-output/planning-artifacts/architecture/architecture-KATANAview-2026-08-23/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** KATANAview 的 Web oracle 仍是裸 Next.js/React 状态与请求实现，无法直接验证当前 TanStack 非路由 React 生态在 Next.js 16、React 19 下的可用性，拖慢 Web 快速试验。

**Approach:** 保留 Next.js Web oracle 与 Rust/GPUI 主产品边界，新增隔离的 TanStack compatibility lab；接入当前官方目录中全部非路由 React 运行时产品，并用真实、可操作的最小行为证明它们能在现有构建中共存。

## Boundaries & Constraints

**Always:** Rust/GPUI 继续拥有正式 Shell、Workspace、kd-feed、Replay 与 RiskGate；Web 只作快速开发/oracle。接入 Query、DB、Store、AI、Table、Charts、Form、Hotkeys、Markdown、Highlight、Virtual、Pacer、Devtools，并在 Lab 明示 v0/alpha/fresh 等成熟度。Query Provider 保持 Client Component 且尽量靠近 children；AI 密钥和 provider 调用只允许在服务端；kd-feed 仍是热行情唯一主时钟。

**Never:** 不引入 Vite、TanStack Start、TanStack Router、NestJS 或新的正式 Web Shell；不把安装成功冒充运行支持；不迁移现有 Terminal 领域状态，不让 Query/Pacer 再造行情轮询；不把 `tdx-serve` 等服务端模块打入客户端。Ranger 不属于当前官方产品目录且未声明 React 19 peer 支持，本次不接入。

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Query | Lab 请求现有 `/api/aquote` | 显示 loading、来源与缓存状态 | 上游失败显示可重试错误，不伪造 LIVE |
| Headless UI | 排序、表单校验、热键、虚拟滚动、debounce | 对应状态/DOM 可观察变化，10,000 行仅挂载窗口 | 无效输入不提交；快捷键不劫持输入框 |
| Local data/content | Store/DB 更新，Chart、Markdown、Highlight 渲染 | selector/live query 同步；内容确定性渲染 | v0 能力异常被 Lab 局部错误边界隔离 |
| AI transport | 无外部模型密钥的 compatibility 请求 | 验证 React client 与服务端流边界，明确标注非模型推理 | 缺少 provider 时不得泄密或宣称生成成功 |

</frozen-after-approval>

## Code Map

- `package.json` / `pnpm-lock.yaml` -- 根 Next.js 依赖与唯一 pnpm 锁；加入官方包并锁定当前兼容版本。
- `app/layout.tsx:26-55` -- Server RootLayout；只在 body 内挂客户端 providers，不能改成 Client Component。
- `components/material-web-loader.tsx` -- 既有客户端叶子；保持与 TanStack provider 职责分离。
- `components/terminal/terminal.tsx:82-309` -- Web Shell、本地持久化与轮询所有者；本次只读，不迁移状态。
- `lib/kd-feed.ts:1-183` / `lib/live-source.ts:38-81` -- 热数据单主时钟和现有 `/api/aquote` 轮询；本次只读，Lab 不启动第二条全局轮询。
- `app/api/aquote/route.ts:34-87` / `lib/tdx-serve.ts` -- 可复用真实 Query 路径与服务端边界；后者禁止客户端 value import。
- `vitest.config.ts:5-18` -- 当前 Node 测试环境；浏览器组件测试需文件级 jsdom 或独立配置，不能破坏既有纯 Node 测试。
- `app/lab/page.tsx` / `components/backtest/lab.tsx` -- 已有实验路由模式；新 Lab 复用 server page → client surface 结构，不改现有回测 Lab。

## Tasks & Acceptance

**Execution:**
- [x] `package.json`, `pnpm-lock.yaml` -- 加入当前官方非路由 React 运行时包、AI client/core 和仅开发期 Devtools/测试依赖；不加入 Ranger/Router/Start/Vite/NestJS。
- [x] `app/providers.tsx`, `app/layout.tsx` -- 建立单例 QueryClient 与开发期 Devtools 客户端边界，同时保留 Server Layout。
- [x] `app/lab/tanstack/page.tsx`, `components/tanstack-lab/{data-state,headless-ui,content-ai}-lab.tsx` -- 建立隔离 Lab，分区真实调用全部 13 项产品。
- [x] `app/api/tanstack-ai/route.ts` -- 提供无密钥 compatibility transport 并严格区分协议验证与真实模型推理。
- [x] `components/tanstack-lab/tanstack-lab.test.tsx` -- 覆盖 Query 错误、Store/DB 更新、排序、校验、debounce、虚拟窗口和内容渲染契约。

**Acceptance Criteria:**
- Given 正常 Next.js 启动，when 访问 `/lab/tanstack`，then 页面列出全部 13 个当前官方非路由 React 产品且每项有真实运行状态，不是静态“已安装”徽章。
- Given React 19 与 Server Components，when 生产构建，then 无 peer/SSR/hydration 错误，Devtools 不进入产品交互面。
- Given Rust/GPUI 架构约束，when Lab 运行和交互，then Terminal、kd-feed、Workspace、Replay 与 RiskGate 的所有权和行为不变。
- Given 外部行情或 AI provider 不可用，when 请求失败，then Lab 显示诚实、可重试且隔离的错误，不回退为伪 LIVE 或伪模型输出。

## Spec Change Log

## Review Triage Log
- Dismissed — “只增加依赖、没有应用接入”：`app/providers.tsx`、`components/tanstack-lab/*` 与 `/api/tanstack-ai` 均真实调用对应包；543 项测试、生产构建和浏览器 13 卡片交互已验证。
- Dismissed — “未记录 pre-1.0 风险和版本策略”：所有 TanStack 依赖均精确锁版，Lab 按 stable/alpha/fresh/v0/pre-1.0 显示成熟度，Design Notes 明确实验能力不得直接进入产品面。
- Dismissed — “迁移清单没有可执行 TanStack 切片”：该发现混入并误读了另一条 Rust 迁移工作；本规格交付的是隔离 Web compatibility lab，其源文件、行为测试和可访问路由均已存在并运行。

## Design Notes

Compatibility lab 是依赖风险隔离层，不是第二套产品壳。稳定能力可在后续 Web 试验中复用；v0/alpha 能力只有在真实页面采用并补齐领域验收后，才能离开 Lab。

## Verification

**Commands:**
- `pnpm test` -- expected: 既有测试和新增 compatibility 契约全部通过。
- `pnpm build` -- expected: Next.js 16/React 19 生产构建成功，无客户端/服务端越界。
- `pnpm dev` -- expected: `/lab/tanstack` 可操作；浏览器控制台无 hydration/runtime 错误，Network 无密钥泄露。

## Suggested Review Order

**入口与运行边界**

- 从隔离路由理解 13 项能力如何组成，不形成第二套产品壳。
  [`page.tsx:13`](../../app/lab/tanstack/page.tsx#L13)

- 深层客户端 Provider 保持 RootLayout 的 Server Component 边界。
  [`providers.tsx:24`](../../app/providers.tsx#L24)

- 服务端只验证 AG-UI/SSE 协议，明确拒绝畸形输入和模型冒充。
  [`route.ts:43`](../../app/api/tanstack-ai/route.ts#L43)

**数据与交互**

- 行情边界先验证来源、时间和结构，再交给 Query 缓存。
  [`data-state-lab.tsx:37`](../../components/tanstack-lab/data-state-lab.tsx#L37)

- Query、Store、DB 各自展示远端、本地和 reactive 状态职责。
  [`data-state-lab.tsx:53`](../../components/tanstack-lab/data-state-lab.tsx#L53)

- Table 与 Form 用真实排序和有限数值校验证明 headless 行为。
  [`headless-ui-lab.tsx:43`](../../components/tanstack-lab/headless-ui-lab.tsx#L43)

- Virtual 仅挂载窗口行，Pacer 不创建第二条行情时钟。
  [`headless-ui-lab.tsx:166`](../../components/tanstack-lab/headless-ui-lab.tsx#L166)

**内容与开发工具**

- Charts、Markdown、Highlight 以确定性内容验证 React 适配器。
  [`content-ai-lab.tsx:40`](../../components/tanstack-lab/content-ai-lab.tsx#L40)

- AI client 消费协议流；生产环境明确排除 Devtools 交互面。
  [`content-ai-lab.tsx:82`](../../components/tanstack-lab/content-ai-lab.tsx#L82)

**验证与依赖**

- 边界、失败、排序、虚拟化和协议流由同一行为套件覆盖。
  [`tanstack-lab.test.tsx:55`](../../components/tanstack-lab/tanstack-lab.test.tsx#L55)

- 全部实验依赖精确锁版，稳定与 pre-1.0 能力不混淆。
  [`package.json:18`](../../package.json#L18)
