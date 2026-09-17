# AI 导航图 —— 看懂 / 调用 / 组合 / 修改

本仓最大的工程问题不是功能缺口，是**一个没见过这个仓的 agent 能不能在四步里跑通**：
看懂 → 调用 → 组合 → 修改。这份文件就是那四步的地图，**每条都给可执行入口，不给概念**。

写这份文件的当天实测（2026-09-17）：源文件 317 个（不含测试），全量单测 **3684 条 14s**，
`tsc --noEmit` **4s**。也就是说「修改」这一步的反馈环已经很好；卡的是「看懂」。

## 0. 先知道哪些代码是活的

**`crates/`（Rust/GPUI，19,551 行）是冻结档案** —— ADR-0001 / 台账 D-012 裁定：Web（Next/React）
是唯一产品运行时。**勿读、勿改、不得作为现状判断依据**；它不出现在下面的子系统入口表里，
因为它不是任何子系统的入口。改动它会让 `docs/frozen-archive.test.ts` 变红。

## 0.5 产品方向：agent-first（ADR-0002 / D-013）

终端 = 状态 L0 + 动词 L1 + 流程 L2 + 证据 L3；agent 是一等客户端，GUI 是投影。颗粒度契约在
`docs/agent-first/L1-verbs.md`（30 条原子动词）与 `docs/agent-first/L0-state.schema.json`；
闸在 `docs/agent-first/l1-verbs.test.ts`。**新增任何 GUI 手势前，先在动词表加一行。**

## 1. 四步的当前体检

| 步骤 | 现状 | 证据 | 主要障碍 |
|---|---|---|---|
| 看懂 | ⚠ 部分 | 28 个 god file（`.sentrux/baseline.json`）；最大 `packages/ofc/src/engine.ts` **4410 行**单类 | 要改订单流引擎必须读 4000+ 行；没有"东西在哪"的索引（本文件即为补救） |
| 调用 | ✅ 可用 | `packages/ofc` 导出 62 个、`packages/tv-chart` 30 个；`lib/` 关键子系统各有单一入口（见 §2） | 入口存在但过去没被集中列出 |
| 组合 | ✅ 好 | 加一个面板 = 改 **3 个文件**（lib 元数据 + 组件注册表 + 面板本体），可选第 4 个 API route | — |
| 修改 | ✅ 好 | 单测 14s / tsc 4s / markdownlint 全仓 / 结构闸 `pnpm lint:structure` | 结构闸此前**没接进任何脚本**，已于本次接入 |

## 2. 先跑这三条命令，再动手

```bash
npx tsc --noEmit                 # 4s，类型
npx vitest run                   # 14s，3779 条
pnpm lint:structure              # code-intel sentrux check .，结构不许更差
pnpm lint:code                   # oxlint（-c oxlintrc.json），层间边界门，退出码 1 = 越界
```

`pnpm lint` 现在包含 `lint:structure` 与 `lint:code`。结构闸是**棘轮**：以 `.sentrux/baseline.json` 为准，
god file 数、耦合分、环数只许持平或下降。**新加一个 800 行以上的文件会让它变红**，这是刻意的。

层间边界门在 `oxlintrc.json`（`no-restricted-imports` overrides），**不在** `.sentrux/rules.toml`——那里的
`[[boundaries]]` 只评估 Rust crate 边，对 TS import 从不触发（实测：注入 lib→components import 后边数 2418→2419 仍放行）。
规则：`lib/**`、`app/api/**` 不得 import `components/**`；`packages/tv-chart/**` 不得 import `app/**`、`components/**`；
`*.test.*` 豁免。工作区形状（`Workspace` / `PanelInstance` / `ContainerState` / `LinkGroup`）从 `@/lib/workspace-model` 取。
面板类型与布局元数据从 `@/lib/panel-meta` 取；组件注册表保留 UI 组件与设置 schema。

## 3. 子系统 → 唯一入口（调用这一步只需要看这张表）

| 子系统 | 入口（公共 API） | 说明 | 测试 |
|---|---|---|---|
| 面板元数据 / 组件注册表 | `lib/panel-meta.ts` —— `PanelType` / `PANEL_META` / 纯数据 `PANEL_SPECS`；`components/terminal/panel-registry.tsx` —— 组件 `PANEL_SPECS` / `renderPanel()` | lib 入口不加载 React；组件层保留既有导出路径，按纯数据表绑定组件 | `panel-registry.test.ts` |
| 行情读模型 | `lib/market-data-read-port.ts` —— `getMarketDataReadPort()`（`:480`） | quote / bars / depth 的唯一读口，带 origin 与 capability | `market-data-read-port.test.ts` |
| fixture / 回放数据面 | `lib/kd-feed.ts` —— `FeedLane`（`:27`）、`registerLaneGenerator()`（`:355`）、`subscribeLane()` | 五条 lane：`dom` / `tape` / `footprint` / `liquidity` / `quote` | `kd-feed-replay.test.ts`、`kd-feed-determinism.test.ts` |
| 执行权威 | `lib/execution-gateway.ts` —— `createExecutionGateway()`（`:108`） | **唯一**下单入口，交易默认锁定；面板/vendor 不得绕过 | `execution-gateway.test.ts` |
| 指标 | `lib/indicators/catalog.ts` —— `INDICATOR_CATALOG`（`:327`）；实现走 `lib/indicators/ixjb94-adapter.ts` | `@ixjb94/indicators` 的唯一包装层 | `catalog.test.ts`、`ixjb94-adapter.test.ts` |
| 工作区模板 | `lib/workspace-template-catalog.ts` —— `WORKSPACE_TEMPLATES`（`:536`） | 首屏布局与面板组合 | `workspace-template-catalog.test.ts` |
| 订单流引擎 | `packages/ofc/src/index.ts`（62 个导出） | Canvas 引擎，**别整读 `engine.ts`**，见 §4 | `packages/ofc/src/engine.*.test.ts` |
| TV 终端 | `packages/tv-chart/src/index.ts`（30 个导出） | Trading Terminal 封装；datafeed / broker / save-load 都是注入式 | `packages/tv-chart/src/**/*.test.ts` |
| 交互与动效常量 | `lib/interactionTokens.ts` | 是 `docs/ux/INTERACTION_MOTION_BASELINE.md` 的机器可读投影 | `interactionTokens.test.ts` |

## 4. 组合：四条 recipe（文件清单实测，不是推测）

### 加一个面板

1. 新建 `components/terminal/panels/<name>.tsx`（导出一个组件，props 见同目录邻居）
2. 在 `lib/panel-meta.ts` 的 `PANEL_SPECS` 加纯数据条目；在 `components/terminal/panel-registry.tsx`
   的 `COMPONENT_SPECS` 绑定组件 spec（含 UI 设置 schema），特殊 props 在 `CUSTOM_PROPS` 中适配
3. 需要服务端数据时再加 `app/api/<domain>/<name>/route.ts`

命令面板、热键与联动组继续消费组件注册表的 `PANEL_SPECS`；模板目录只消费 lib 纯数据。
面板文件既有 spec 保留，注册表合成时以 `lib/panel-meta.ts` 的类型、尺寸、别名与实例策略为准。

### 加一个指标

1. `lib/indicators/ixjb94-adapter.ts` 加计算函数（只有这里允许调 `@ixjb94/indicators`）
2. `lib/indicators/catalog.ts` 的 `INDICATOR_CATALOG` 加一条（含 `paramsSchema` 默认值）

### 加一条 fixture lane

1. `lib/kd-feed.ts` 的 `FeedLane` 联合类型加成员
2. `registerLaneGenerator(lane, gen)` 注册生成器；生成器**必须**接受注入时钟
   （见 `lib/orderflow-data.ts` 的 `nowMs` 约定），否则确定性回归会红

### 改图表手势

先读 `docs/ux/INTERACTION_MOTION_BASELINE.md`：手势常量取自 lightweight-charts 源码 + 目标页实测，
**不许自创数字**。落点是 `packages/ofc/src/engine.ts` 的 `onWheel` / `onPointerDown`（§4 给了行号锚点）。

## 5. God file：不要整读，按锚点跳

`packages/ofc/src/engine.ts` 4410 行、单个 `OrderflowChartEngine` 类。内部分区锚点：

| 区段 | 起始行 | 内容 |
|---|---|---|
| 数据面 | `:1265` | `setBars` / `pushBookSample` / `pushPrints` |
| 绘图 API | `:1873` | Phase 4.1 图形对象 |
| 交互 | `:2023` | `onWheel` / `onPointerDown` / `onPointerMove` / 捏合 |
| 布局 | `:2352` | 主图 + Delta/CVD 子面板 + 分隔手柄 |
| Tick·Heatmap | `:2967` | CERE-342 |
| 热力层 | `:3568` | Phase 1.4 |
| Depth Profile / Wall / Magnifier | `:3970` | CERE-338 |
| 绘图渲染 | `:4135` | Phase 4.1 |

其余大文件同理，按 `.sentrux/baseline.json` 的 `godFiles` 查当前清单。**拆分计划见 Multica 票**，
在拆完之前，改这些文件请只读所需区段 + 对应测试。

## 6. 这份文件会不会过期

`docs/ai-navigation.test.ts` 逐条校验本文件里出现的仓内路径真实存在，路径删改会让测试变红。
行号不校验（会正常漂移），**行号只是锚点，不是契约**。
