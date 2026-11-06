# 边界与不变量

能写成检查的都写成了检查，违反即门禁红；写不成检查的靠评审。

## 依赖方向（机器检查，`.dependency-cruiser.cjs`）

| 规则 | 内容 |
|---|---|
| `app-styles-is-base` | `styles/` 不依赖应用里的其他目录。 |
| `app-ui-is-base` | `ui/` 只依赖 `styles/` 与最底层的 `hotkeys/`（快捷键方块按平台显示键）；不知道面板、工作区、外壳。 |
| `app-hotkeys-is-base` | `hotkeys/`（快捷键表：动作、默认键、作用范围，加按键匹配与显示，决策记录 0015）跟 `styles/`、`logging/` 并列在最底层，不依赖应用里的其他目录；各层都能读它。 |
| `app-logging-is-base` | `logging/`（日志的写入接口与存放处，决策记录 0013）跟 `styles/` 并列在最底层，不依赖应用里的其他目录；谁都能往里写。 |
| `app-connections-standalone` | `connections/` 只依赖市场包与图表包的接口，和最底层的 `logging/`。 |
| `app-ledger-below-analysis` | `ledger/`（台账在浏览器里的部分：IndexedDB 存储、BroadcastChannel 多标签页同步、CSV 导入导出，决策记录 0014）只依赖最底层的 `logging/` 与包；不知道 `ui`、`analysis`、面板、工作区、Agent、外壳。台账的纯核心在 `@katanaview/ledger`。 |
| `risk-store-only-via-gateway` / `risk-guard-only-via-gateway` | 限额与越限状态的存储（`risk/store.ts`）只有 `risk-guard.ts` 引入，`risk-guard.ts` 只有 `gateway.ts` 引入（都在执行包 `packages/execution/src/` 里）：写入口只有一个，面板、Agent、工作区经 Gateway 读、经 `controller.riskAction` 改。 |
| `app-execution-below-analysis` | `execution/`（前端这一侧：回放来源的接线 `replay-port.ts`，把数据源和回放时钟接给网关，决策记录 0016）只依赖 `connections/`、最底层的 `logging/` 与包；不知道 `ui`、`analysis`、面板、工作区、Agent、外壳。Gateway 的纯核心在 `@katanaview/execution`。 |
| `execution-venues-only-via-gateway` | 执行场所（`packages/execution/src/replay-venue.ts`）只有同包的 `gateway.ts` 引入；别处要下单只能走 Gateway。 |
| `no-test-data-in-product` | 台账的样本成交 `packages/ledger/src/test-data.ts`（出口 `@katanaview/ledger/testing`）、假回放端口 `packages/execution/src/test-port.ts`（出口 `@katanaview/execution/testing`）与测试用的 Agent 连接 `src/agent/test-agent.ts` 只给测试引入；产品代码不许引。 |
| `kernel-standalone` / `kernel-market-chart-types-only` | 内核（`packages/kernel`，不需要浏览器的那部分）不依赖应用，也不依赖组件库、台账、执行、服务与外壳；图表包与市场包只用类型。它不带浏览器全局变量，外部依赖钉死在 `package.json` 里，由 `scripts/execution-purity.test.ts` 扫。 |
| `kernel-not-frontend` | 内核与纯核心不引前端组件库：最底层的 `styles`、`hotkeys`、`logging`、`connections`，浏览器侧的 `ledger`，以及台账、执行、市场、图表、服务、外壳六个包，都不许 `import` `@katanaview/ui`。这条按包名拦，因为其余规则写的是 `^src/` 与具体包名，组件库搬成包之后从缝里过去了（快捷键表就漏过一次）。键的显示因此两边各有一份：`src/hotkeys/match.ts` 与 `packages/ui/src/keys-format.ts`。 |
| `ui-standalone` / `ui-market-types-only` | 组件库（`packages/ui`）能单独成仓库：只有第三方依赖与自己的 `ui.css`，不依赖应用、图表包、台账包、执行包、服务与外壳；市场包只许用它的类型（`Venue`），不调用它的代码。应用从它的出口引入，皮肤走第二个出口 `@katanaview/ui/ui.css`。 |
| `app-analysis-below-panels` | `analysis/`（分析组件的目录、平台函数与渲染）只依赖组件库、`styles/`、`connections/` 与包；不知道面板、工作区、Agent、外壳。 |
| `app-panels-below-workspace` | 面板不依赖工作区、Agent、外壳与入口的实现。 |
| `app-kit-below-panels` | `panels/kit/` 不依赖具体面板（只能用 `panels/catalog.ts`）。 |
| `app-workspace-below-shell` | 工作区不依赖 Agent、外壳与入口。 |
| `app-agent-below-shell` | Agent 接口不依赖外壳与入口。 |
| `agent-entry-only-main` | `agent/`（`window.katana` 的唯一关口：操作表、权限判定、句柄，决策记录 0018）只有入口 `main.tsx` 能引入；界面、工作区、外壳都不引入它。 |
| `app-shell-below-entry` | 外壳不依赖路由与入口。 |
| `chart-standalone` / `market-not-app` / `market-chart-types-only` | 包之间只许 应用 → 市场包 → 图表包，市场包只用图表包的类型；图表包不依赖应用、市场包、台账包与执行包。 |
| `market-wire-pure` / `market-wire-no-node-builtins` | 线上约定（`packages/market/src/wire`，前端与本机服务共用，出口 `@katanaview/market/wire`）只依赖自己、品种的类型、图表包的类型和 zod，不引入 Node 内置模块与市场包别的目录（模拟市场等）；Node / DOM 的全局变量由 `scripts/market-wire-purity.test.ts` 扫。 |
| `ledger-standalone` / `execution-standalone` | 台账包（`packages/ledger`，决策记录 0029）是最底下的一层：不依赖应用、图表包、市场包、执行包、服务与外壳；执行包（`packages/execution`）只依赖台账包，市场包只许用 `@katanaview/market/wire`，不依赖应用、图表包、服务与外壳。依赖方向是 执行包 → 台账包。 |
| `ledger-execution-no-node-builtins` | 台账包与执行包的源码（测试除外）不引入 Node 内置模块；DOM / 浏览器存储 / Node 的全局变量与白名单之外的外部依赖由 `scripts/execution-purity.test.ts` 扫。 |
| `frontend-not-service` | 前端（应用、图表包、市场包、台账包、执行包）不引入 `packages/service`（本机服务）与 `packages/desktop`（桌面外壳，决策记录 0020）：服务的代码带着 `node:http` 与 Electron；前端只经 `src/connections/local-service.ts` 用 HTTP 跟服务说话。 |
| `service-standalone` / `desktop-standalone` | 服务不依赖应用、图表包与外壳（只经市场包的出口用市场包，线上约定走 `@katanaview/market/wire`）；外壳只经服务包的出口用服务的消息约定，不依赖应用与前端的包。 |
| `app-uses-package-entry` / `package-uses-package-entry` | 包外只从包的出口引入（市场包有三个：根出口、`wire`、模拟市场的 `sim`；台账包与执行包各有根出口和只给测试用的 `testing`；服务包的 `access`、`protocol` 两个子出口只含不带 `ws` 的东西，桌面主进程只从这两处取）。 |
| `okx-api-behind-interface` | 第三方 SDK `okx-api` 只在 `packages/service/src/okx/rest.ts`、`stream.ts` 和账户的 `okx/account/rest.ts`、`okx/account/stream.ts` 里引用，别处认我们自己的 `OkxRest` / `OkxStream` / `OkxPrivateRest` / `OkxPrivateStream` 接口（#404、#405）。账户目录没有下单代码由 `okx/account/no-orders.test.ts` 读源码守着。 |
| `no-circular` | 不许运行时的循环依赖（只经过 `import type` 的环不算）。 |
| `no-test-in-product` / `no-dev-deps-in-product` / `no-unresolvable` | 产品代码不引入测试文件与开发依赖（外壳的 `electron` 是唯一的例外：electron-builder 要求它装成开发依赖）；引入的东西必须解析得到。 |

图表包内部的规则见 [图表的边界与不变量](../../packages/chart/docs/architecture/boundaries.md)。文件命名由 ls-lint 与
`scripts/check-components.mjs` 检查，见 [代码规范](../contributing/code-style.md)。

## 产品底线（评审把关）

- **不画假数据。** 没有连接就显示空态（未选品种 / 未连接 / 未实装），不放样本 K 线、样本盘口、演示品种。
- **面板的任何修改都走 `controller.panelAction`**（界面与 `window.katana` 共用），不另开旁路。
- **交易台账的任何修改都走 `controller.ledgerAction`**（界面与 `window.katana.ledger` 共用）；台账只记已经发生的事，Agent 的补录先进待确认批次（决策记录 0014）。
- **下单只走唯一的 Execution Gateway 与全局交易锁**（`controller.execution`，决策记录 0016）。面板不得直连券商或 mock broker；fixture、模拟、回放、实盘账户不得混为一个模式。
  回放、实盘账户的委托与成交只有 Gateway 经台账的适配器写入口写得了（`single-entrance.test.ts` 与运行期检查守着）；台账的手工录入与导入记的是已经发生的事，不是下单，不经 Gateway、不受交易锁约束，只能写手工和导入账户。
  每个账户绑一个场所，现在只有回放；来源与场所对不上就拒。Agent 只能提交待确认的订单，人接受后才进 Gateway。
  永续合约的杠杆与保证金模式同理（决策记录 0026）：设置记在账户上，只有 Gateway 经适配器写入口改（`setLeverage` / `setMarginMode`，受交易锁与 actor 约束），Agent 只能提交待确认的请求；
  有持仓或挂单时不能切模式，开仓要押的保证金超过可用保证金就拒（`RejectCode: 'margin'`），减仓与平仓不被保证金拦；现货、A 股没有杠杆，行为不变。
- **Agent 对应用的每一次读写都经 `agent/gate.ts` 的 `guard`**（决策记录 0018）：句柄由 `agent/ops.ts` 的操作表生成，每个调用声明资源，权限每次调用现读；
  `window.katana` 上只有 `version` 和 `connect`；权限只经界面（`controller.setAgentGrant`）改，Agent 一侧没有这个入口（`agent/single-gate.test.ts` 守着）。订单和台账补录没有「允许」档。
- **模型 / Agent 输出只能作为带来源的建议**，人工接受后才生效。
- **分析组件只描述界面，显示的数只来自目录里的平台函数**；组件里没有下单动作，不执行 Agent 写的代码（决策记录 0011）。
- **不提交 TradingView 受许可限制的 vendor bundle。**
- **不保留兼容层。** 存档版本变了就直接换，不写迁移；接口改了直接改调用方。
- **性能数字不上界面。**
