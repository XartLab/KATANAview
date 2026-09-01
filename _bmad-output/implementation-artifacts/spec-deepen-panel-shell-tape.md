---
title: '深化 PanelShell 并迁移 Tape 垂直切片'
type: 'feature'
created: '2026-09-01'
status: 'done'
baseline_commit: 'e4c6819d4dcda34f6cfd6d118b4c2b1ea8110110'
context:
  - 'C:/Users/Administrator/orca/workspaces/KATANAview/处理合并项目分支/CONTEXT.md'
  - 'C:/Users/Administrator/orca/workspaces/KATANAview/处理合并项目分支/docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md'
  - 'C:/Users/Administrator/orca/workspaces/KATANAview/处理合并项目分支/docs/ux/atas-capture/smart-tape.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** 现有 `PanelShell` 只有标题、图标、提示、额外 header 和 body class，Tape 的品种、数据源、冻结、设置、速度和数据态因此由面板自行拼接，状态与密度契约难以复用和验收。

**Approach:** 保留已有 `PanelShell` 和全部领域回调，增加展示级 metadata/status/toolbar 槽位，并以 Tape 为唯一首轮迁移对象。壳层只负责统一语义、ARIA、主题 token 和布局，不读取行情、不持有交易状态。

## Boundaries & Constraints

**Always:** Tape 继续从既有 `useOrderflowTrades` / `subscribeLane` 获取数据；fixture 与真实来源保持 provenance 区分；冻结、聚合、过滤、速度、联动品种、设置持久化和关闭行为保持现有语义；所有交易动作仍只能经过既有 Execution Gateway 与交易锁；RGL、PanelContainer、PanelInstance、workspace v2 存档和 legacy migration 不变；改动只使用现有 terminal CSS token 和 `interactionTokens`。

**Never:** 不迁移 RGL/FlexLayout，不改 workspace 存档，不改行情连接、回放会话、交易账户、交易锁或 Execution Gateway；不引入第二套强视觉 UI kit；不让 PanelShell 订阅行情、复制 symbol/group/order/account state；不批量迁移其他面板；不新增 tape 自有轮询或随机数据。

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| fixture | 非实盘品种、正常 kd-feed | PanelShell 显示 `FIXTURE PLAYBACK`，Tape 正常显示行和现有统计 | 不伪装成实时数据 |
| live | 有真实 provider 的品种 | 显示真实 provider 状态；不消费 fixture 帧 | provider ERROR/STALE 时保留既有状态和可见数据，不回退 fixture |
| frozen | 用户点击冻结 | 可见行停止滚动，后台新增笔数只累计到待更新角标 | 解冻沿用现有 v1 跳过积压行为 |
| empty/error | 尚无数据或真实 provider 失败 | 保留统一表头与可读状态，错误不伪装为正常行情 | 只显示来源/状态/原因，不生成假行 |
| narrow/theme | 窄 RGL 容器或深浅主题 | header 不溢出；按钮保持 `no-drag`；只使用现有 token | 菜单继续使用现有 portal，避免 overflow 裁切 |

</frozen-after-approval>

## Code Map

- `components/terminal/panel-shell.tsx` -- 现有共享面板壳层；保留现有 props 兼容性，深化展示级 metadata/status/toolbar 插槽，不接入领域服务。
- `components/terminal/panels/tape.tsx:54-375` -- TapePanel 状态、数据订阅、聚合/过滤、冻结、速度指标和渲染入口；首轮唯一迁移面板。
- `components/terminal/panel-container.tsx:82-262` -- tab、联动组、品种选择、portal 菜单和 renderPanel 宿主；只验证 shell 与既有 host 回调边界，不改变布局/存档。
- `components/terminal/panel-registry.tsx:174-266` -- renderer 与 settings props 注入；确认 Tape 的 config/onConfigChange 仍经既有注册表传递。
- `app/terminal.css:686-1095,3910-3925` -- 现有 panel/header/body、Tape 状态和 lane badge token；新增样式必须复用 CSS variables，不重写全局主题。
- `components/terminal/panels/tape.test.tsx`（若不存在则定位现有 Tape 测试） -- 展示契约和边界状态测试归属；不得把测试改成源码字符串断言。
- `docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md` -- Tape 必须经过数据来源、视觉、交互、性能和用户锁定五道门。
- `docs/ux/atas-capture/smart-tape.md:68-111` -- Tape 交互、状态模型和验收标准；现有未明确处不得伪装成 ATAS 已确认语义。

## Tasks & Acceptance

**Execution:**
- [x] `components/terminal/panel-shell.tsx` -- 增加可选 display metadata、status 和 toolbar/header slots，统一 ARIA、`no-drag` 边界、壳层密度 class；保留所有现有调用方行为。
- [x] `components/terminal/panels/tape.tsx` -- 迁移到深化后的 shell 展示契约；保持现有数据订阅、聚合、冻结、设置、来源 badge 和既有回调不变；显式覆盖 fixture/live/empty/error/frozen 状态。
- [x] `app/terminal.css` -- 为新 shell/tape 状态契约补充窄容器、状态、密度和主题 token 样式；不得硬编码涨跌色或新增第二套颜色系统。
- [x] `components/terminal/panels/tape.test.tsx` -- 覆盖 metadata、来源状态、冻结角标、无 fixture 回退、错误/空态、关闭与设置回调；若现有测试文件路径不同，沿用实际归属。

**Acceptance Criteria:**
- Given 默认工作区加载 Tape，when 面板渲染，then 标题、品种、来源状态、冻结/设置动作和主体列在统一 shell 内显示，且 RGL tab/菜单行为不变。
- Given 选择真实 provider 品种并返回 ERROR 或 STALE，when Tape 更新，then 显示真实状态和原因，既有可见数据按现有语义保留，绝不注入 fixture 行。
- Given 用户点击冻结并收到新成交，when 面板保持冻结，then 可见行不滚动、待更新角标递增；解冻遵循现有 v1 丢弃积压行为。
- Given 聚合开启，when 打开 Tape 设置，then separated prints fieldset 仍 disabled 且提示官方约束；聚合逻辑输出不改变。
- Given 窄容器与深浅主题，when 进行截图/DOM 检查，then header 不溢出、交互按钮不触发拖动，颜色和间距来自既有 token。
- Given 交易锁开启，when 进行所有 Tape 面板交互，then 不产生下单/撤单/平仓旁路，既有 Execution Gateway 入口未改变。

## Design Notes

PanelShell 的职责是展示边界，不是领域控制器。Tape 继续拥有 `frozen`、`settingsOpen` 等纯 UI state；行情与来源状态来自既有 adapter/store；品种和联动组由上层 context/既有回调提供。新插槽应允许渐进迁移，不要求 39 个面板同时修改。

首轮只做 `tape`，因为它同时覆盖高频行、来源 provenance、fixture/live 分界、冻结、聚合和密度；若测试 fixture 无法稳定构造真实错误态，用确定性 store/adapter fixture，不在面板内添加随机或轮询逻辑。

## Verification

**Commands:**
- `pnpm exec vitest run components/terminal/panels/tape.test.tsx` -- 目标测试全部通过；若路径不存在，运行实际 Tape 测试文件。
- `pnpm exec vitest run components/terminal/panel-registry.test.ts` -- registry 契约通过。
- `pnpm build` -- Next 编译、TypeScript、静态生成全部成功。

**Manual checks:**
- 启动 `pnpm dev`，打开默认工作区；检查 Tape 的 fixture/live/error/frozen 状态、设置 disabled 约束、窄容器和深浅主题；检查 RGL 拖动与 header actions 的交互不回归。
- 用 Chrome/浏览器 DOM 或截图确认来源状态和空/error 文案可见，且没有新增 fixture fallback 或交易旁路。
</Verification>

## Spec Change Log

## Review Triage Log

| Finding | Decision | Reason |
|---|---|---|
| PanelShell legacy headerExtra wrapper may break child auto-margin | 已修复 | 为 wrapper 增加 header-level alignment 与 overflow 规则，并保留既有调用接口。 |
| Shared toolbar may scroll with panel body | 已修复 | 增加带 toolbar body class，使 toolbar 固定、Tape scroll 独立。 |
| Tape toolbar divider 无样式 | 已修复 | 增加 divider token 样式。 |
| Tape 冻结计数在实时环形缓冲封顶后低估 | 已修复 | 改为按成交 id 集合计算新增项，并补充 240 行上限回归测试。 |
| Tape 设置经过 renderPanel 的 instance-scoped persistence 缺测试 | 已修复 | 增加 registry 测试，验证 config 和 instance id 回调。 |
| PanelContainer Base UI add/move/split 菜单缺消费者测试 | 延期 | 来自基线既有菜单迁移，不是本轮 PanelShell/Tape 变更；已记录到 deferred-work.md。 |
| Base UI `data-disabled`、嵌套菜单键盘/role、菜单互斥与焦点恢复 | 延期 | 相关代码不属于本轮修改范围，避免扩大到 PanelContainer 菜单迁移。 |
| 实时 eventTime 去重、ID、混合精度汇总、L2 stale/时间戳/空值防护 | 延期 | 属于既有实时适配器与数据模型改动，Tape 本轮只消费既有状态。 |
| registry 静态 lane metadata 可能与真实 provider 状态冲突 | 延期 | 需要独立定义 lane metadata 的动态语义，不在展示壳切片内猜测。 |
| 毫秒缺失时显示 `.000` 是否会造成精度暗示 | 驳回 | 本规格明确要求开启毫秒时输出三位格式；当前 helper 仅做格式补齐，不推断日期/时区，真实精度语义仍由来源状态标识。 |
| 缺少 30 分钟真实截图 | 驳回 | 本轮验收使用真实终端 DOM/交互烟测和确定性组件测试；长时 soak 已列为独立延期工作，不将其伪装为已完成。 |

## Suggested Review Order

**面板展示边界**

- 先看共享壳层如何保持领域状态在面板外部。
  [`panel-shell.tsx:14`](../../components/terminal/panel-shell.tsx#L14)

- 查看统一状态组件如何表达来源而不拥有数据。
  [`terminal-status.tsx:49`](../../components/terminal/terminal-status.tsx#L49)

**Tape 垂直切片**

- 查看 Tape 如何把 metadata、状态和操作映射到 shell。
  [`tape.tsx:175`](../../components/terminal/panels/tape.tsx#L175)

- 查看实时环形缓冲封顶后的新增成交计数。
  [`tape.tsx:130`](../../components/terminal/panels/tape.tsx#L130)

- 查看时间精度配置与聚合逻辑保持在纯函数层。
  [`smart-tape.ts:67`](../../lib/smart-tape.ts#L67)

**验证与视觉契约**

- 查看组件级状态、冻结、来源和 host persistence 测试。
  [`tape.test.tsx:64`](../../components/terminal/panels/tape.test.tsx#L64)

- 查看 toolbar 固定、窄容器和 divider 的 token 样式。
  [`terminal.css:662`](../../app/terminal.css#L662)
