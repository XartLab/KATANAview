---
title: 'TSP 概念成分数据接入与查看'
type: 'feature'
created: '2026-09-01'
status: 'done'
baseline_commit: 'd10f7a7d0b85b153c0d9ac5e4cb09b8694fbb718'
context: ['{project-root}/CONTEXT.md', '{project-root}/docs/ux/UX_DECISION_LEDGER.md', '{project-root}/docs/DEVELOPMENT_PIPELINE.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** KATANAview 当前的板块轮动和市场热力图主要依赖 fixture 或全市场快照，不能查看 TSP 提供的真实概念成分关系，无法从概念穿透到对应交易品种。

**Approach:** 接入 TSP `ths-concepts` 公开低频接口，建立独立的类型化读取与缓存边界，并新增一个可搜索、可排序的概念成分面板。面板只展示研究数据，不生成荐股或预测结论。

## Boundaries & Constraints

**Always:** 明确显示数据源、最近更新时间和低频状态；使用标准交易品种代码；接口失败时显示可解释的错误状态，不伪造为实时数据；点击成分仅通过既有 GO bar/主组联动入口；保留当前工作树已有改动。

**Never:** 不复制 TSP 私有实现；不把概念标签当作行业分类或投资建议；不绕过现有 PanelSpec、工作区、联动组和数据来源边界；不覆盖用户未提交文件；不在本切片同时实现行业、人气、资金流向。

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| HAPPY_PATH | 接口返回合法数组，包含 `symbol`、`name`、`concepts` | 面板显示概念索引及成员，支持搜索、排序和点击成员驱动主组 | 显示来源与更新时间 |
| EMPTY | 接口返回空数组 | 面板显示“暂无概念成分数据”，不回退成随机概念 | 保留来源状态 |
| MALFORMED | 缺字段、错误类型或非法品种代码 | 丢弃非法记录，保留合法记录 | 显示部分数据警告 |
| NETWORK_ERROR | 请求超时、非 2xx 或 JSON 解析失败 | 面板进入错误态，可重试 | 不显示旧数据为实时数据 |

</frozen-after-approval>

## Code Map

- `components/terminal/panels/sector-rotation.tsx` -- 现有无品种板块分析面板；可复用 `PanelShell`、`PanelSpec`、主题和板块展示密度，但当前数据来自 `generateSectorRotation()` fixture。
- `lib/quant-data.ts` -- 当前板块轮动确定性 fixture 生成器；概念成分读取不得继续放入随机生成逻辑。
- `components/terminal/panel-registry.tsx` -- 所有面板的集中注册入口；新增面板必须在 `PANEL_SPECS` 接线。
- `components/terminal/terminal.tsx` -- 现有主组品种选择和 `onSelect` 联动入口，点击成员应复用既有路由。
- `app/api/amarket/route.ts` -- 服务端行情代理的缓存、超时和 `no-store` 响应模式参考；概念接口应使用独立路径和有限缓存。
- `lib/market-data.ts` -- `Quote` 与标准品种代码约定；不得扩展为概念数据容器。
- `lib/data-management.ts` / `lib/data-management-client.ts` -- 扩展数据的类型与安全边界；本切片的固定 TSP 接口不开放任意 URL 配置。
- `components/terminal/panels/sector-rotation.tsx` -- 只读参考；不要修改其 fixture 语义，除非新面板明确复用其视觉结构。

## Tasks & Acceptance

**Execution:**
- [x] `lib/tsp-market-flow.ts` -- 定义概念记录、响应校验、有限缓存读取和来源状态 -- 形成唯一 TSP 概念数据契约。
- [x] `app/api/tsp/concepts/route.ts` -- 代理 TSP 概念接口并限制超时、响应形状和错误暴露 -- 避免浏览器直连与敏感错误泄露。
- [x] `components/terminal/panels/concept-membership.tsx` 与样式文件 -- 实现索引、搜索、排序、成员列表和状态徽章 -- 完成用户可见纵向切片。
- [x] `components/terminal/panel-registry.tsx` -- 注册概念成分面板和命令别名 -- 使面板可从现有工作区添加。
- [x] `lib/tsp-market-flow.test.ts`、`app/api/tsp/concepts/route.test.ts` 与面板/注册表测试 -- 覆盖合法、空、畸形、网络失败、重试、排序、分页、完整展开及成员联动边界 -- 防止数据伪装和回退错误。
- [x] `README.md` 或数据源文档 -- 记录 TSP 接口为个人维护的低频研究数据源 -- 明确非官方、非荐股语义。

**Acceptance Criteria:**
- Given 面板已添加且接口可用，when 用户打开概念成分面板，then 能看到概念列表、成员数量、成员名称/代码及来源更新时间。
- Given 用户输入概念名称或成员代码，when 搜索条件变化，then 结果只包含匹配记录且不阻塞其他面板。
- Given 用户点击成员，when 既有联动入口处理该品种，then 主组切换到该成员且不创建交易动作。
- Given 接口不可用或返回非法数据，when 面板刷新，then 显示错误/部分数据状态并提供重试，不将 fixture 标为 TSP 数据。

## Spec Change Log

## Review Triage Log

- Accepted and fixed: initial member cap lacked a complete browse path; each concept now has an explicit “展开全部/收起” control while retaining bounded initial rendering.
- Accepted and fixed: route HTTP boundary had no tests; added success/no-store and generic-502/no-store coverage.
- Accepted and fixed: concept panel lacked partial/network-retry, registry callback, sort, pagination, and expansion coverage; added focused jsdom and registry tests.
- Accepted and fixed: mixed-type concept arrays were silently filtered without a warning count; malformed records are now dropped and counted.
- Deferred: selecting a valid TSP symbol outside the current quote universe may still fall back to the local first quote in quote-bound panels; resolving that requires the separate data-extension/universe workstream, not this low-frequency membership slice.
- Deferred as pre-existing unrelated worktree findings: news empty-symbol/marker alignment/stale-error/response-guard/stable-association/PriceChart stale-response and chart-marker/NewsFeed event-linkage findings; these files were already dirty before this slice.
- Deferred as pre-existing unrelated worktree findings: GPU compositor feature downgrade/resource detach, liquidity heatmap coordinate conversion, footprint GPU buffer initialization, attached-canvas getter, auto-resize, and DPR findings; these files were already dirty before this slice.
- Deferred as pre-existing unrelated worktree finding: default `tvterminal` startup panel; this slice did not modify the dashboard default and the finding belongs to the existing dirty dashboard change.

## Design Notes

TSP 当前接口返回数组而非带元数据 envelope；KATANAview 代理层应补充本地 `fetchedAt`、`source` 和状态字段。概念记录允许一只交易品种对应多个概念，面板索引应在读取后建立概念到成员的反向索引，但原始成员关系仍保留，避免重复请求。概念索引按页渲染，成员默认限量并支持显式展开，避免一次挂载数千个 DOM 节点。

## Verification

**Commands:**
- `pnpm exec vitest run app/api/tsp/concepts/route.test.ts lib/tsp-market-flow.test.ts components/terminal/panels/concept-membership.test.tsx components/terminal/panel-registry.test.ts` -- observed: 4 files, 24 tests passed。
- `pnpm test` -- observed: 54 files, 661 tests passed。
- `pnpm build` -- observed: Next.js production build succeeded; `/api/tsp/concepts` is dynamic。

**Manual checks (if no CLI):**
- 启动终端，添加概念成分面板；确认来源徽章、搜索、成员点击和失败状态可见。

## Suggested Review Order

**TSP 数据边界**

- 固定上游、标准化 `.SH` 代码并统计丢弃记录，避免错误数据伪装。
  [`tsp-market-flow.ts:47`](../../lib/tsp-market-flow.ts#L47)

- 服务端代理统一超时与错误暴露，浏览器不直接访问 TSP。
  [`route.ts:10`](../../app/api/tsp/concepts/route.ts#L10)

**概念面板**

- 反向索引支持搜索排序，分页与显式展开控制渲染规模。
  [`concept-membership.tsx:78`](../../components/terminal/panels/concept-membership.tsx#L78)

- 成员点击只调用既有主组选中回调，不触发交易动作。
  [`concept-membership.tsx:207`](../../components/terminal/panels/concept-membership.tsx#L207)

- 注册表把全局选中回调注入概念面板。
  [`panel-registry.tsx:175`](../../components/terminal/panel-registry.tsx#L175)

**验证与文档**

- 契约测试覆盖合法、畸形、缓存、上海后缀与混合类型记录。
  [`tsp-market-flow.test.ts:17`](../../lib/tsp-market-flow.test.ts#L17)

- HTTP、面板状态、重试、排序、分页和展开行为均有回归测试。
  [`route.test.ts:12`](../../app/api/tsp/concepts/route.test.ts#L12)

- README 明确 TSP 数据源性质、低频状态和非荐股边界。
  [`README.md:19`](../../README.md#L19)
