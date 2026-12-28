# 边界与不变量

能写成检查的都写成了检查，违反即门禁红；写不成检查的靠评审。

## 依赖方向（机器检查，`.dependency-cruiser.cjs`）

| 规则 | 内容 |
|---|---|
| `app-styles-is-base` | `styles/` 不依赖应用里的其他目录。 |
| `app-ui-is-base` | `ui/` 只依赖 `styles/` 与最底层的 `hotkeys/`（快捷键方块按平台显示键）；不知道面板、工作区、外壳。 |
| `app-hotkeys-is-base` | `hotkeys/`（快捷键表：动作、默认键、作用范围，加按键匹配与显示，决策记录 0015）跟 `styles/`、`logging/` 并列在最底层，不依赖应用里的其他目录；各层都能读它。 |
| `app-time-is-base` | `time/`（显示时区与唯一的时间格式化入口，决策记录 0023）跟 `styles/`、`logging/` 并列在最底层，只依赖图表包的出口、React，以及 `i18n/` 里两个不碰 Lingui 的纯函数（`intl-locale`、`names`，#1536），不依赖应用里的其他目录；谁都能用它写时间。 |
| `app-logging-is-base` | `logging/`（日志的写入接口与存放处，决策记录 0013）跟 `styles/` 并列在最底层，不依赖应用里的其他目录；谁都能往里写。 |
| `app-connections-standalone` | `connections/` 只依赖市场包与图表包的接口，和最底层的 `logging/`。 |
| `app-ledger-below-analysis` | `ledger/`（台账在浏览器里的部分：IndexedDB 存储、BroadcastChannel 多标签页同步、CSV 导入导出，决策记录 0014）只依赖最底层的 `logging/` 与包；不知道 `ui`、`analysis`、面板、工作区、Agent、外壳。台账的纯核心在 `@katanaview/ledger`。 |
| `risk-store-only-via-gateway` / `risk-guard-only-via-gateway` | 限额与越限状态的存储（`risk/store.ts`）只有 `risk-guard.ts` 引入，`risk-guard.ts` 只有 `gateway.ts` 引入（都在执行包 `packages/execution/src/` 里）：写入口只有一个；面板、Agent、工作区读服务推来的风控读数、经 `controller.riskAction` 发命令改。 |
| `app-execution-below-analysis` | `execution/`（前端这一侧：发命令给服务的执行客户端 `client.ts`、限额的名字与校验话 `risk.ts`、回放账户的接线 `replay-hints.ts`，决策记录 0029）只依赖 `connections/`、最底层的 `logging/`、`i18n/` 与包；不知道 `ui`、`analysis`、面板、工作区、Agent、外壳。Gateway 本身在服务里。 |
| `frontend-not-execution` | 前端（应用、图表包、市场包）不引入 `packages/execution`：网关、风控、场所只在服务里，前端的依赖图里没有它们，下单只能发「意图」给服务（决策记录 0029 第 5 节）。唯一的例外是测试用的出口（`test-port`、`test-host`：回放来源与内存里的交易主机），只给测试文件引（`no-test-data-in-product` 管着产品代码不许引）。这是「前端绕不过网关」的机器检查。 |
| `execution-venues-only-via-gateway` | 执行场所（`packages/execution/src/replay-venue.ts`）只有同包的 `gateway.ts` 引入；别处要下单只能走 Gateway。 |
| `no-test-data-in-product` | 台账的样本成交 `packages/ledger/src/test-data.ts`（出口 `@katanaview/ledger/testing`）、假回放端口 `test-port.ts` 与内存里的交易主机 `test-host.ts`（出口 `@katanaview/execution/testing`）、前端执行单测的共用环境 `src/execution/test-env.ts` 与测试用的 Agent 连接 `src/agent/test-agent.ts` 只给测试引入；产品代码不许引。 |
| `app-analysis-below-panels` | `analysis/`（分析组件的目录、平台函数与渲染）只依赖 `ui/`、`styles/`、`connections/` 与包；不知道面板、工作区、Agent、外壳。 |
| `app-panels-below-workspace` | 面板不依赖工作区、Agent、外壳与入口的实现。 |
| `app-kit-below-panels` | `panels/kit/` 不依赖具体面板（只能用 `panels/catalog.ts`）。 |
| `app-workspace-below-shell` | 工作区不依赖 Agent、外壳与入口。 |
| `app-agent-below-shell` | Agent 接口不依赖外壳与入口。 |
| `agent-entry-only-main` | `agent/`（`window.katana` 的唯一关口：操作表、权限判定、句柄，决策记录 0018）只有入口 `main.tsx` 能引入；界面、工作区、外壳都不引入它。 |
| `app-shell-below-entry` | 外壳不依赖路由与入口。 |
| `chart-standalone` / `market-not-app` / `market-chart-types-only` | 包之间只许 应用 → 市场包 → 图表包，市场包只用图表包的类型（例外有两处：`wire/order-tally.ts` 转出图表包的单笔大小算法，服务从存档建的历史柱和图表的实时柱用同一份；`studies.ts` 转出图表包的指标算法，服务判定指标提醒时跟图上画的用同一份）；图表包不依赖应用、市场包、台账包与执行包。 |
| `market-wire-pure` / `market-wire-no-node-builtins` | 线上约定（`packages/market/src/wire`，前端与本机服务共用，出口 `@katanaview/market/wire`）只依赖自己、品种的类型、图表包的类型和 zod，不引入 Node 内置模块与市场包别的目录（模拟市场等）；Node / DOM 的全局变量由 `scripts/market-wire-purity.test.ts` 扫。 |
| `no-wire-barrel` | 仓库内（`src/`、`packages/*/src`）不引线上约定的总出口 `@katanaview/market/wire`，只引子路径 `@katanaview/market/wire/<模块>`（与 `packages/market/src/wire` 下的文件路径一一对应，如 `.../wire/dataset`、`.../wire/cn/pools`）。总出口是几十个 `export *`，引了它的文件算依赖 wire 下的每一个文件，改一个文件 `vitest related` 就挑出几乎所有单测（#2233）；总出口只留给仓库外的使用方（发布的 `./wire`）。例外：`src/connections/sources/dataset-names.test.ts` 用 `import *` 遍历整个出口。子路径只在仓库内的开发用 exports 里，发布的包没有。已有的总出口引入用 `pnpm codemod:wire-subpaths` 改（别的 PR 合进来冲突了，在合并后的分支上跑一遍再 `vp check --fix`）。 |
| `no-market-barrel` | 仓库内（`src/`、`packages/*/src`）不引市场包的根出口 `@katanaview/market`，只引子路径 `@katanaview/market/<模块>`（与 `packages/market/src` 下根一层的文件一一对应，如 `.../catalog`、`.../rules`、`.../with-derivatives`；`wire/message` 走已有的 `wire/<模块>`；根出口转出的行情类型 `Bar`、`Trade` 等在 `.../datafeed`）。根出口是一串 `export *`，引了它的文件算依赖市场包下的每一个文件（含经 `with-derivatives` 进来的 `wire/crypto`），改一个文件 `vitest related` 就挑出几百个单测（#2248）；根出口只留给仓库外的使用方（发布的 `.`）。子路径只在仓库内的开发用 exports 里（`./*`，写在 `packages/market/vite.config.ts` 的 `customExports`，`vp pack` 会按它重写 package.json），发布的包没有。已有的根出口引入用 `pnpm codemod:market-subpaths` 改（别的 PR 合进来冲突了，在合并后的分支上跑一遍再 `vp check --fix`）。 |
| `ledger-standalone` / `execution-standalone` | 台账包（`packages/ledger`，决策记录 0029）是最底下的一层：不依赖应用、图表包、市场包、执行包、服务与外壳；执行包（`packages/execution`）只依赖台账包，市场包只许用 `@katanaview/market/wire`，不依赖应用、图表包、服务与外壳。依赖方向是 执行包 → 台账包。 |
| `alerts-standalone` / `alerts-no-node-builtins` | 告警包（`packages/alerts`，决策记录 0041）跟台账包一样在最底下：不依赖应用、图表包、市场包、台账包、执行包、服务与外壳，源码（测试除外）不引入 Node 内置模块；全局变量与外部依赖同样由 `scripts/execution-purity.test.ts` 扫。 |
| `ledger-execution-no-node-builtins` | 台账包与执行包的源码（测试除外）不引入 Node 内置模块；DOM / 浏览器存储 / Node 的全局变量与白名单之外的外部依赖由 `scripts/execution-purity.test.ts` 扫。 |
| `frontend-not-service` | 前端（应用、图表包、市场包、台账包、执行包）不引入 `packages/service`（本机服务）与 `packages/desktop`（桌面外壳，决策记录 0020）：服务的代码带着 `node:http` 与 Electron；前端只经 `src/connections/service/local-service.ts` 用 HTTP 跟服务说话。 |
| `service-standalone` / `desktop-standalone` | 服务不依赖应用、图表包与外壳（只经市场包的出口用市场包，线上约定走 `@katanaview/market/wire`）；外壳只经服务包的出口用服务的消息约定，不依赖应用与前端的包。 |
| `app-uses-package-entry` / `package-uses-package-entry` | 包外只从包的出口引入（市场包有三个：根出口（应用与服务引它的子路径 `<模块>`，不引根出口，见 `no-market-barrel`）、`wire`（应用与服务引它的子路径 `wire/<模块>`，不引总出口，见 `no-wire-barrel`）、模拟市场的 `sim`；台账包与执行包各有根出口和只给测试用的 `testing`；服务包的 `access`、`protocol` 两个子出口只含不带 `ws` 的东西，桌面主进程只从这两处取）。 |
| `service-trading-only-via-ops` / `service-sqlite-only-in-store` | 服务里只有 `trading/ops.ts`（和 `trading/test-support.ts`、`dev/` 这类测试与开发入口）引入 `@katanaview/execution` 与 `@katanaview/ledger`，只有 `trading/store.ts` 引入 `node:sqlite`：交易的一切写入经 `ops.ts` 里的网关，存储的细节不外漏（决策记录 0029 PR2）。 |
| `okx-api-behind-interface` | 第三方 SDK `okx-api` 只在 `packages/service/src/exchanges/okx/rest.ts`、`stream.ts` 和账户的 `exchanges/okx/account/rest.ts`、`exchanges/okx/account/stream.ts` 里引用，别处认我们自己的 `OkxRest` / `OkxStream` / `OkxPrivateRest` / `OkxPrivateStream` 接口（#404、#405）。账户目录没有下单代码由 `exchanges/okx/account/no-orders.test.ts` 读源码守着。 |
| `no-circular` | 不许运行时的循环依赖（只经过 `import type` 的环不算）。 |
| `no-test-in-product` / `no-dev-deps-in-product` / `no-unresolvable` | 产品代码不引入测试文件与开发依赖（外壳的 `electron` 是唯一的例外：electron-builder 要求它装成开发依赖）；引入的东西必须解析得到。 |

图表包内部的规则见 [图表的边界与不变量](../../packages/chart/docs/architecture/boundaries.md)。文件命名由 ls-lint 与
`scripts/check-components.mjs` 检查，见 [代码规范](../contributing/code-style.md)。

## 产品底线（评审把关）

- **不画假数据。** 没有连接就显示空态（未选品种 / 未连接 / 未实装），不放样本 K 线、样本盘口、演示品种。
- **面板的任何修改都走 `controller.panelAction`**（界面与 `window.katana` 共用），不另开旁路。
- **交易台账的任何修改都走 `controller.ledgerAction`**（界面与 `window.katana.ledger` 共用）；台账只记已经发生的事，Agent 的补录先进待确认批次（决策记录 0014）。
- **下单只走唯一的 Execution Gateway 与全局交易锁**（`controller.execution`，决策记录 0016）。面板不得直连券商或 mock broker；fixture、模拟、回放、实盘账户不得混为一个模式。
  回放、实盘账户的委托与成交只有服务里的 Gateway 经台账的适配器写入口写得了（`packages/execution/src/single-entrance.test.ts` 与运行期检查守着），前端的台账只读镜像它们（`claimMirror`，本机写碰到镜像的记录会被拒）；台账的手工录入与导入记的是已经发生的事，不是下单，不经 Gateway、不受交易锁约束，只能写手工和导入账户。
  每个账户绑一个场所，现在只有回放；来源与场所对不上就拒。Agent 只能提交待确认的订单，人接受后才进 Gateway；锁在服务里，只许减仓（决策记录 0029）。
  永续合约的杠杆与保证金模式同理（决策记录 0026）：设置记在账户上，只有 Gateway 经适配器写入口改（`setLeverage` / `setMarginMode`，受交易锁与 actor 约束），Agent 只能提交待确认的请求；
  有持仓或挂单时不能切模式，开仓要押的保证金超过可用保证金就拒（`RejectCode: 'margin'`），减仓与平仓不被保证金拦；现货、A 股没有杠杆，行为不变。
- **Agent 对应用的每一次读写都经 `agent/gate.ts` 的 `guard`**（决策记录 0018）：句柄由 `agent/ops.ts` 的操作表生成，每个调用声明资源，权限每次调用现读；
  `window.katana` 上只有 `version` 和 `connect`；权限只经界面（`controller.setAgentGrant`）改，Agent 一侧没有这个入口（`agent/single-gate.test.ts` 守着）。订单和台账补录没有「允许」档。
- **模型 / Agent 输出只能作为带来源的建议**，人工接受后才生效。
- **分析组件只描述界面，显示的数只来自目录里的平台函数**；组件里没有下单动作，不执行 Agent 写的代码（决策记录 0011）。
- **不提交 TradingView 受许可限制的 vendor bundle。**
- **不保留兼容层。** 存档版本变了就直接换，不写迁移；接口改了直接改调用方。
- **性能数字不上界面。**

五层验证栈（TLA+ 形式规约、架构适应度棘轮与产品量化记分卡）见[分层验证栈与产品量化度量](verification-and-metrics.md)。
