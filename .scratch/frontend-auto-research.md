# KATANAview 前端组件自动研究

日期：2026-09-01  
执行：当前 OMP 在线模型 mox1（研究产物；未修改业务代码）

## 结论摘要

当前主要问题不是缺少 UI kit，而是终端编排、领域状态、布局容器和面板展示边界重叠，导致一致性和验证成本高。首轮采用“展示壳垂直切片”而不是重写工作区：保留 RGL 与既有存档/交易语义，抽取并规范 `PanelShell` 的展示契约，迁移一个真实 quote-bound 面板（优先 `tape`；若其数据态难覆盖则 `order-book`）。

硬边界：不得修改行情连接、回放会话、交易账户、交易锁、Execution Gateway、workspace v2 存档及 legacy migration。任何面板 UI 只发出既有回调/命令，不在 shell 内复制或推断交易状态。

## 代码证据（现状）

- `components/terminal/terminal.tsx`（约 860 行）：工作区水合/迁移、localStorage、行情轮询、回放、热键、主题、GO bar、面板变更、执行网关和渲染编排集中在一个 client 组件。
- `components/terminal/dashboard.tsx`：同时处理 GO 命令解析、默认工作区模型、RGL 布局及 Dashboard 渲染；当前已消费 `workspace-transitions`，但编排与领域模型仍相邻。
- `components/terminal/panel-registry.tsx`：集中面板类型、元数据、命令别名和 renderer；`CUSTOM_PROPS`、`defaultProps`、`withSettingsProps` 暗示面板 props/状态契约尚未统一。
- `components/terminal/panel-container.tsx`：处理 tab 栈、portal 菜单、联动组徽章、品种选择和面板宿主；已有 `containerId`、A/B/C/D/独立组以及 overflow 修复，但 header/body/toolbar/status 没有统一宿主契约。
- `components/terminal/panel-shell.tsx`：已有最小壳（标题、图标、hint、headerExtra、关闭、body class），说明可增量深化；当前未显式表达面板类型、品种代码、联动组、数据状态、密度或 toolbar/status 槽位。
- `components/terminal/panels/` 已有 39 类面板及部分测试（例如 `tv-terminal.test.tsx`、`pokie-ticker.test.tsx`），可做真实迁移样本，不应先建假面板。
- `package.json` 仅提供 `next dev/build/start`、`vitest run` 和数据校验；没有终端真实交互或视觉回归门禁。依赖已有 React 19、Next 16、RGL 2、TanStack Table/Virtual、Material Web。

## UX/产品约束证据

`docs/ux/atas-capture/workspace-layout.md` 的黄金样本：RGL item = 容器，容器内为任意面板 tab 栈；tab 条必须极窄、不抢主图；面板头部显示品种/数据源、周期、动作/设置/全屏/关闭；空态需可行动；workspace 保存布局与 tab 叠放关系。文档已锁定：否决 Dockview，保留 RGL，采用自研 `PanelContainer`，v1 菜单操作优先，tab 自由拖拽后置；PanelSpec、联动组、设置抽屉语义不动。

`.scratch/frontend-design/component-library-research.md` 的约束：不引入大而全强视觉 UI kit；保留终端 token；行为原语可择一采用 Base UI；TanStack Table/Virtual 与图表/订单流由领域边界拥有；FlexLayout 延后至存档格式稳定。

## 一手资料与适用结论

1. React, *Thinking in React*: 先按视觉层级拆分组件，再识别最小完整 state；派生值不重复存储；state 放在读取/更新它们的最近公共父级，并通过单向数据流连接。<https://react.dev/learn/thinking-in-react>
2. React, *Managing State*: 复杂交互应集中 transition/reducer，避免互相矛盾的 state。<https://react.dev/learn/managing-state>
3. React, *Preserving and Resetting State*: key/组件位置决定 state 是否保留；切换面板实例时应由稳定 instance id 控制，避免错误复用局部交互状态。<https://react.dev/learn/preserving-and-resetting-state>
4. Next.js 16, *Server and Client Components*: App Router 默认 Server Component；需要 state、事件、effect、浏览器 API（localStorage）才建立 Client boundary；`use client` 会扩展整个导入图，边界应尽量深且窄。<https://nextjs.org/docs/app/getting-started/server-and-client-components>
5. TradingView, *Depth of Market*: DOM 展示 broker 提供的买卖流动性、价格、工作订单和仓位操作；下单/改单/撤单是明确动作，不应由显示行直接变异。<https://www.tradingview.com/support/solutions/43000516459-depth-of-market-dom-what-it-is-and-how-traders-can-use-it/>
6. TradingView, *Layouts*: layout 保存图表、设置、指标等工作区内容；不同同步范围应明确，不能把展示同步误当领域全局状态。<https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/>
7. ATAS, *Main windows/workspaces*: workspace 组织常用窗口和层，保存并恢复排列；支持多窗口类型组合。<https://help.atas.net/en/support/solutions/articles/72000602420-main-windows-of-atas>；模块概览：<https://atas.net/modules/workspaces/>
8. Base UI, composition/portal：可组合无强制视觉的行为原语；portal 适用于逃逸 overflow 裁切的菜单。<https://base-ui.com/react/overview/composition>、<https://base-ui.com/react/overview/portal>
9. TanStack Table / Virtual：表格行为与虚拟化可按领域组合；适用于高密度 rows，但不能替代面板状态模型。<https://tanstack.com/table/latest/docs/introduction>、<https://tanstack.com/virtual/latest/docs/introduction>

## 设计方案（首轮）

```text
PanelContainer (tab/menu/linking ownership)
  └─ PanelHost (instance renderer boundary)
      └─ PanelShell (display-only contract)
          ├─ PanelHeader (title/type/symbol/group/actions)
          ├─ PanelToolbar (optional, panel-local controls)
          ├─ PanelBody
          └─ PanelStatus (loading/empty/stale/error)
```

`PanelShell` 输入应是可序列化展示数据和 slots：标题/图标、面板类型标签、交易品种代码（由既有 context/instance 传入）、联动组徽章、密度 token、状态、关闭/菜单/toolbar；输出仅展示和回调。禁止 shell 持有行情连接、交易账户、交易锁、执行网关、workspace persistence，禁止复制 `selectedQuote` 或订单/持仓。

状态分层：workspace/controller 持有跨面板 transition；面板持有 hover、暂存输入、折叠等纯 UI state；行情/订单是权威外部状态；spread、imbalance、visible rows 等是纯派生值。订单动作继续走现有 gateway/交易锁路径。

## 工程风险与缓解

- **交易语义回归**：shell 误把展示 click 变成执行动作。缓解：只接已有回调；交易相关文件不改；交易锁相关场景做负向验收。
- **联动组复制状态**：header 自己维护 symbol 会与 context 漂移。缓解：symbol/group 只读 props，切换仍调用既有 `onChangeGroup/onSetGroupQuote`。
- **RGL drag 与按钮冲突**：header 可拖拽、关闭/菜单不可拖拽。沿用 `.panel-drag-handle` / `.no-drag`，测试 pointer 事件冒泡。
- **高频渲染抖动**：PanelShell 不订阅行情流；面板内部保留现有数据选择；必要时使用稳定 props 和 memo，而非提前引入新 store。
- **主题/token 分裂**：只使用现有 terminal CSS token（包括 link-group 与 up/down），不硬编码第二套颜色。
- **client bundle 扩大**：不把 route/layout 改成 client；遵循 Next 的窄边界原则。
- **状态复用错误**：列表/面板切换使用稳定 `instance.id` key，避免 React 错保留局部状态。
- **需求漂移**：不在本切片迁移 RGL/FlexLayout、重写 39 面板或增加 docking 手势。

## 首轮实施计划（可执行）

1. 盘点 `panel-shell.tsx` 当前调用点，定义小而稳定的展示 props；保留现有 props 兼容迁移期间，但不新增领域依赖。
2. 抽出 `PanelHeader`/`PanelStatus`（优先同文件，避免过早文件膨胀），统一 aria label、按钮 no-drag、密度和主题 token。
3. 在 `panel-container.tsx` 的 host 路径注入只读 metadata（类型、品种代码、联动组）和状态；继续使用现有 menu/portal/transition 回调。
4. 迁移一个真实 `tape` 或 `order-book` 面板，覆盖实时、回放、空、stale、error 五类展示态；不改其数据获取和交易命令。
5. 加针对展示契约的 Vitest/组件测试：metadata 渲染、关闭/菜单回调、组徽章、状态互斥、主题 token class、`instance.id` 切换；测试必须在真实 DOM 行为层失败而非测试源码层。
6. 启动终端做一次人工烟测并记录截图/交互证据；再运行 `pnpm build` 与相关 Vitest（由集成负责人执行），之后才决定批量迁移。
7. 首轮稳定后另立 change 评估批量迁移与布局优化；FlexLayout/docking 必须单独决策。

## 测试门禁与验收场景

- **静态契约**：目标面板显示标题、面板类型、品种代码、联动组；无额外 symbol/order/account state。
- **交互不变**：关闭、tab 激活、增加/移动/拆分、菜单 portal、RGL 拖动/缩放均沿用既有结果；header action 不触发拖动。
- **联动**：GO bar 或 A/B/C/D 组切换后，目标面板从既有 context 得到新交易品种；shell 不复制旧值。
- **数据态**：loading/empty/stale/error 互斥且可读；回放与实时明确区分；空数据不得伪装正常行情。
- **安全负向**：交易锁开启时任何展示层动作不得绕过现有 gateway；PanelShell 不直接调用下单 API。
- **主题/密度**：深浅主题均只用既有 terminal token；窄格子下 tab/header 一行内且菜单不被 overflow 裁切。
- **回归门禁**：目标组件测试 + `pnpm build` + 启动真实终端交互烟测；不以全量格式化/lint/test 替代上述场景证据。

## 非目标

- 不迁移 RGL 到 FlexLayout，不重提已否决 Dockview。
- 不修改 PanelInstance、workspace v2 存档形状、legacy migration 或持久化语义。
- 不修改行情连接、回放会话、交易账户、交易锁、Execution Gateway。
- 不同时引入 Base UI、Material Web、Radix、React Aria；不新增强视觉 UI kit。
- 不全面重写 39 个面板，不在首轮实现 tab 自由拖拽、多窗口、多显示器。
- 不为了“整洁”重构 terminal.tsx 的业务逻辑；只建立可验证的展示边界。

## 决策记录

- **D1：保留 RGL + PanelContainer**。理由：UX 文档与用户真机样本锁定该模型，且迁移布局会把存档风险与视觉问题耦合。
- **D2：先 PanelShell 垂直切片**。理由：已有最小 shell，可低风险验证密度、状态和 metadata 契约。
- **D3：展示壳不拥有领域状态**。理由：遵循 React 最小 state/单向流，也避免交易终端最危险的状态漂移。
- **D4：面板库采取择一行为原语、保留领域渲染**。理由：现有 Material Web/token 与 TanStack 依赖足够；大规模 kit 会引入视觉和 bundle 风险。
- **D5：先 tape/order-book**。理由：最能暴露实时高频、联动、空/错误态和高密度布局；若样本数据不可控，改选另一者但不扩大切片。

## 开发体验（DX）建议

- 为 PanelShell props 建立类型级注释和一份最小 story-like fixture（若项目已有 fixture 机制则复用，不新增框架）。
- 每个面板迁移 PR 只包含一个面板及其契约测试；PR 描述列出状态矩阵、交易边界和人工烟测步骤。
- 增加可复制的 dev 测试数据入口来稳定 empty/stale/error 验收，但不得冒充实时或改变生产行情语义。
- 将“shell 展示状态”和“领域 transition”在命名上分开，减少新贡献者误接交易 callback 的概率。
- 视觉证据优先使用真实终端截图/窄容器检查；不能用通过 build 代替交互证据。

## 研究限制

本轮依据仓库源码/UX 文档以及 React、Next.js、TradingView、ATAS、Base UI、TanStack 的一手网页资料完成；未运行全量 formatter/linter/test，未修改业务代码。成熟交易终端的公开资料主要描述工作区和 DOM 行为，具体 KATANAview 的联动/锁/存档规则以本仓库 CONTEXT.md 与现有实现为准。
