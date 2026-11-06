# 架构总览

## 仓库里有什么

| 部分 | 位置 | 职责 |
|---|---|---|
| 应用 | `src/` | 外壳、工作区、面板、Agent 接口。 |
| `@katanaview/chart` | `packages/chart/` | 图表引擎；带历史拆到 KatanaViewChart 仓库，文档在 [packages/chart/docs](../../packages/chart/docs/index.md)。 |
| `@katanaview/market` | `packages/market/` | 品种身份、交易所目录、品种搜索、周期 id 的文法与周期的桶、数据源的周期合成（`withResample`：数据源只声明原生有哪些周期，别的周期从更小的原生周期合，见下面「周期合成」）、模拟市场（只给开发与测试，见决策记录 0009）。 |
| `@katanaview/ui` | `packages/ui/` | 组件库：组件卡的控件（按钮、输入、勾选、下拉、滑块、分段、开关）、覆层（对话框、菜单）、状态件（空态、统计头、滚动数字）与快捷键方块，只吃 props。皮肤在包里的 `ui.css`。内核不引它（规则 `kernel-not-frontend`）：键的显示在 `src/hotkeys/match.ts` 与包里的 `keys-format.ts` 各有一份。 |

| `@katanaview/ledger` | `packages/ledger/` | 交易台账的纯核心（决策记录 0029）：记录格式、十进制、`LedgerAction` 与校验、台账运行时 `createLedger`（存储与多标签页通知经端口接进来）、派生（持仓、开平仓配对、「一笔交易」分笔、MAE / MFE、交易日志统计）、持仓聚合（`portfolio/`：叶行、浮动盈亏、金额合计）。不碰 DOM、IndexedDB、React，前端与以后的本机服务共用。 |
| `@katanaview/execution` | `packages/execution/` | Execution Gateway 的纯核心（决策记录 0029）：下单网关、全局交易锁、待确认队列、风险限额引擎（`risk/`）、回放场所与撮合、保证金与强平价。只依赖台账包，不碰 Node 与 DOM；现在仍由前端在浏览器里运行，下一步搬进本机服务。 |
| `@katanaview/service` | `packages/service/` | 本机服务（决策记录 0020）：只听 127.0.0.1，过 Host / Origin / token 三关，现在只有健康检查；Node 里跑，不进前端。见[本机服务与桌面外壳](local-service.md)。 |
| `@katanaview/kernel` | `packages/kernel/` | 内核：不需要浏览器的那部分。数据源的形状（`DataSource`：数据源清单、连接窗、面板空态共用）与分析组件的平台函数、定义校验、数字写法、表格行。不碰 DOM、不碰 React；图表包与市场包只用类型。 |
| `@katanaview/desktop` | `packages/desktop/` | Electron 桌面外壳：主进程拉起并监管本机服务，用自定义协议 `katana://app` 载入打包好的界面。 |

包之间：应用 → 市场包 → 图表包；市场包只用图表包的类型（`Bar`、`Datafeed`）；包外只从包的出口引入。台账包与执行包（执行包 → 台账包）在这条链之外，不依赖图表包与市场包（执行包只用市场包的线上约定）。本机服务与桌面外壳在这条链之外：前端不引入它们，只经 `connections/local-service.ts` 用 HTTP 跟服务说话。

账户、网关、接入通道、外部引擎（Nautilus）怎么连成一条下单路径，见 [交易账户与网关](trading/README.md)（总览里有一张图）。

## 应用分层

| 层 | 内容 |
|---|---|
| `styles/` | 设计 token 与生成好的 CSS 变量、应用自己的样式表（组件皮肤不在这里，跟着组件库走）。 |
| `hotkeys/` | 快捷键表（决策记录 0015）：全应用键盘命令的动作 ID、中文名、分类、作用范围、默认键；按键匹配（`Mod` 在 macOS 是 ⌘、别处是 Ctrl）与键的显示。最底层，各处按键处理都查它；它不依赖前端包（组件库另有一份显示规则，给快捷键方块用）。 |
| `connections/` | 本机服务的发现与健康检查（`local-service.ts`，顶栏与连接窗显示状态）；数据源（连接窗里能开关的只读行情）与品种目录；行情回放（`replay.ts`：回放开着时，跟着回放的面板（单图只有发起的那张，全部图表时所有面板）接管回放的交易所，主线程改了发给两个 Worker）。数据源的形状 `DataSource` 在内核 `@katanaview/kernel`。 |
| `ledger/` | 交易台账在浏览器里的部分（决策记录 0014）：IndexedDB 存储与多标签页同步（`browser.ts` 把它们接给 `@katanaview/ledger` 的 `createLedger`）、CSV 导入导出。台账的记录格式、校验、配对与盈亏、分笔与 MAE / MFE（决策记录 0027）、持仓聚合（#338）都在 `@katanaview/ledger`，没有界面；四张表与交易日志面板读它。 |
| `execution/` | 前端这一侧的回放来源（`replay-port.ts`，决策记录 0016）：把数据源和回放时钟接成网关要的 `ReplayPort`，以及默认数量、品种规格的取法。Execution Gateway 本体（决策记录 0006、0016：唯一能下单、改单、撤单的地方；全局交易锁、账户绑场所、Agent 的待确认订单队列；回放场所按回放到的真实逐笔撮合，成交经台账的适配器写入口写进台账）、风险限额（决策记录 0021：限额模型、当前值、使用度、放宽的冷却、本机存储，只有 `risk-guard.ts` 能写它的存储）、永续合约的保证金模式与杠杆（决策记录 0026：`margin.ts` 的纯函数）都在 `@katanaview/execution`。没有界面。 |
| `analysis/` | 分析组件（决策记录 0011）：A2UI 的 katana 目录（组件用 UI 件画）与渲染面；平台函数、定义校验、数字写法、表格行在内核 `@katanaview/kernel`。按需加载，不进首屏。见 [分析组件](../user/analysis-components.md)。 |
| `panels/` | 面板目录（`catalog.ts`）、注册表（`registry.ts`）、面板契约 `kit/`（设置、列、工具条、模板、空态、`PanelHost`）、各面板（`chart/`）。 |
| `workspace/` | 工作区模型与存档、分格布局、控制器与 store、承载面板的画布（每个面板主体包一个错误边界，出错只坏它自己）。 |
| `agent/` | `window.katana`（决策记录 0018）：`ops.ts` 是全部调用的操作表，`gate.ts` 的 `guard` 是唯一关口（判权限、排进待确认、记日志），`bridge.ts` 装 `window.katana`（只有 `version` 和 `connect`）。权限的纯逻辑在 `connections/agent-permissions.ts`，待确认队列在 `workspace/proposals.ts`。 |
| `shell/` | 顶栏、主菜单、添加菜单、对话框、品种搜索。 |
| `router.tsx` / `main.tsx` | 入口：路由、挂控制器与 `PanelHostContext`、建画图 Worker 与 `PaintContext`、订单流 Worker 的 `FlowContext`、装 Agent 接口。 |
| `paint-worker.ts` | 画图 Worker 的入口：登记各面板的画家，加载字体，收主线程的消息（见下面「画图 Worker」）。 |
| `flow-worker.ts` | 订单流 Worker 的入口：从逐笔建非时间柱（见下面「订单流 Worker」）。 |

## 一次修改怎么走

1. 用户在界面上操作，或 Agent 经连上来的句柄调 `exec`（先过 `guard` 判权限）。
2. 都变成一个 `PanelAction`，交给 `controller.panelAction(widgetId, action)`。
3. 控制器按面板的 `PanelSpec` 校验、改工作区模型、存档，store 通知界面。
4. 面板主体只读自己的实例和 `PanelHost` 给的偏好来画；要改什么都 `ctx.dispatch` 回控制器（跟账户走的自选列表、价格告警经 `PanelHost.watchlistAction`、`alertAction`，见 ADR 0010；目标组合经 `targetAction`，见 ADR 0022）。
   少数面板要看见、改别的面板（告警面板开关各磁带的提醒）：读 `PanelHost` 给的各工作区面板清单，改经 `PanelHost.panelAction`，也就是第 2 步的同一个入口（ADR 0003）。
   联动组内同步十字线、可见时间范围与价格范围（链接价格轴）不是「一次修改」：它们是视图状态，不存档、不记撤销，经 `PanelHost.link` 的短暂通道发给同组别的面板，开关与分组由控制器定（ADR 0012）。

## 画图 Worker

照 Perspective 的 viewer-charts（图表包决策记录 [0006](../../packages/chart/docs/architecture/adr/0006-gpu-via-threejs-orderflow-first.md)）：
市场深度、磁带这类 Canvas2D 面板的画布用 `transferControlToOffscreen` 整块交给一个画图 Worker，行情也在 Worker 里收；
主线程只留 DOM（工具条、列头、状态）和输入转发。主线程忙的时候，靠数据推着走的帧照常出。

- **主线程**：`panels/kit/PaintSurface.tsx` 建画布交出去，报尺寸（按浏览器报的物理像素对齐，`paint-size.ts`）与可见性、转滚轮；画法参数（档位、颜色、字体）每次渲染重算，
  变了才发。`panels/kit/paint-client.ts` 是跟 Worker 说话的客户端，面板经 `usePaint()` 拿到它。
- **Worker**：`panels/kit/paint-host.ts` 按面板种类建「画家」（例：`panels/dom/dom-painter.ts`），交给 `paint-scheduler.ts`：
  全局一个帧回调（跟着屏幕刷新走，最高 240 帧，`kit/frame-cap.ts`），同一帧的重画请求合并，只画标了脏、看得见的面板。数据源按 id 在 Worker 里另建一份（`connections/sources.ts`），
  两个线程各订各的。
- 消息与画家的接口在 `panels/kit/paint-protocol.ts`。Worker 看不到页面用 CSS 加载的字体，Inter 在 Worker 里再加载一次。
- 改画布尺寸会清空画布：Worker 收到尺寸变化先记下，到这块画布重画的那一刻才改，清空与重画在同一帧里。
- **GPU**（热力图这类面板）：Worker 里只有一个 three.js 渲染器（图表包的 `GpuStage`），画在一块不显示的画布上，第一次有画家要画
  GPU 层时才建。画家 `env.gpu.draw()` 一层，渲染器画完马上拷进这个面板自己的画布，坐标轴、线、文字接着画在同一块画布上：
  GPU 那层跟文字层一起随面板变，拖分隔条、最大化时不会错开（决策记录 0006）。
  three.js 只进 Worker 的包：主线程入口经任何引用链都摸不到 `@katanaview/chart/gpu`（依赖规则 `app-gpu-in-paint-worker-only`）。

## 订单流 Worker

非时间柱（Tick、Volume、Delta、Range、Renko、Reversal）要从逐笔建（图表包决策记录
[0011](../../packages/chart/docs/architecture/adr/0011-trade-bars-and-ordinal-bars.md)）：模拟行情一天的逐笔要算好几秒，
放在主线程会卡，放在画图 Worker 会挤掉别的面板的帧，所以单独一个 Worker，第一次用到时才建。

- **主线程**：`panels/kit/flow-client.ts` 是客户端，面板经 `useFlow()` 拿到它；图表面板的 `panels/chart/trade-feed.ts` 开一条柱序列，
  建好的柱放到图的主序列上（今天的整份 `setData`，实时的按序号 `update(bar, 'append' | 'replace')`，更早的一天 `prependData`）。
- **Worker**：`panels/kit/flow-host.ts` 按序列 id 管开关，`panels/kit/trade-series.ts` 是服务本身：先订实时，再按一分钟的时间窗取今天
  0 点（UTC）到现在的逐笔建柱、报进度，建完接上排着的实时成交（按最后一毫秒的成交 id 去重），再一天一天往前补到「加载天数」。
  一天超过 2 万根就停下来报「柱太密」。数据源跟画图 Worker 一样按 id 在 Worker 里另建一份。
- 消息在 `panels/kit/flow-protocol.ts`。柱的价位明细是平铺的 `Float64Array`，一天的柱传过来主线程不卡（实测帧间隔 p95 16.8ms）。

## 周期合成

数据源只给部分原生周期时，别的时间柱周期由市场包的 `withResample(feed, { native })` 从更小的原生周期合出来（#225，图表包不动）。
`connections/sources.ts` 的 `DataSource.feed()` 都套了它，主线程与画图 Worker 都经这里取数据源。

- **数据源声明**：`native(symbol)` 返回这个品种原生有哪些周期 id；`'all'` 表示任何合法周期都原生给（模拟市场本来就能算任意桶，包装透传）。
  原生就有的周期直接透传，不合成；合不出来的周期，`getBars` 报错、`subscribeBars` 报未连接并不订阅。
- **选底**（`pickBase`）：秒 / 分 / 时用能整除目标、又整除一天的最大原生周期（桶从每个 UTC 日 0 点起算，整除就嵌得上；秒只能从秒合，不拿分钟凑）；
  日以上只从日以上合，N 日只从 1 日，N 周先 1 周再 1 日，N 月（含年）先 1 月再 1 日，绝不从日内合。
- **历史**：从右往左一页一页向底取、按页折叠，只留合好的桶（内存与输出成正比）；最老那个桶残缺就继续往左取到桶开头，数据源没有更早的了才吐。
  语义同原生：开盘时间在 `[start, end]` 里最近的 `limit` 根，`end` 落在桶中间时这个桶是整桶。
- **实时**：订阅底周期，第一条更新到了先补出这个桶里已收线的底柱（补的时候到的更新排队），之后每次更新重算当前桶推给 `onBar`；
  底柱开盘到了下一个桶就换桶。底周期缺柱时开盘取桶里第一根存在的，不补空柱。

## 面板契约

每个面板只声明 `PanelSpec`：设置字段与分页、列、工具条、图层、对话框、主体组件、给 Agent 的状态。设置对话框、模板九动作、
列与工具条定制、右键菜单、空态和 Agent 接口都由 `kit` 统一提供，面板不各写一套。
