# 测试

- **先补测试再改行为。** 交付前 `pnpm test`、`pnpm typecheck`、`pnpm build` 都要过；动了图表或画布上画的面板再跑 `pnpm test:e2e`。
- **开发中用快门禁 `pnpm test:quick`**（`scripts/test-quick.mjs`，#1008）：取相对 `origin/main` 的改动（含未提交与未跟踪），只对改动文件跑 `vp check`，
  跑便宜的结构检查，再用 `vp test related` 只跑 import 图上碰得到改动的单测，每项打印耗时；没有改动就只跑全仓库的 `vp check`。
  不跑 knip、文档链接、许可证、内部名、国际化、包打包。**推送前仍要跑一次全量 `pnpm test`**，CI 也跑全量。
  `TEST_QUICK_BASE=HEAD pnpm test:quick` 把基准换成 HEAD（只看还没提交的改动）。
- **单测的隔离**：`vite.config.ts` 的 `test.projects` 分两个 project。`shared` 不隔离（同一 worker 里的文件共用已求值的模块，全量约省三分之一时间），
  `isolated` 每个文件一个全新环境。依赖全局单例、`vi.mock` 状态或端口的测试放进 `ISOLATED` 列表；新测试若在 `shared` 里被别的文件带红，把它加进去，别靠放宽断言。
- **结构检查**（`pnpm lint:structure`，`pnpm test` 会先跑）：命名、组件文件与组件同名、依赖方向。规则改动要单独提交、写明理由。
- **单元测试**（Vitest，Node）：面板契约（设置、列、工具条、模板）、工作区模型、控制器、Agent 接口、市场包解析都直接测；
  组件用 `react-dom/server` 渲染成字符串测结构（例：`src/ui/Toggle.test.tsx`）。
- **图表的浏览器测试**见 [图表的测试](../../packages/chart/docs/contributing/testing.md)。
- **测试要能分辨对错**：新加的测试临时把对应功能关掉，确认它会失败。
- **测试数据**用模拟市场并固定时间（K 线、逐笔、盘口都是时间的纯函数），不依赖网络；产品里不画任何样本数据，前端也没有内置的模拟行情（#324 PR5 删了进程内那套）。
  纯逻辑的单测直接调 `@katanaview/market/sim` 的纯函数（`createSimFeed`、`loadSimDirectory`，时钟可注入）；
  要经「数据源」这一层的单测（解析品种、回放、告警监视……）用 `src/connections/test-service.ts`：它用 `@katanaview/market/wire` 的内存传输把一个服务端和前端的链路接起来，
  数据源清单来自 sim 包的纯函数，全局的服务数据源单例用 `vi.mock('../connections/service-sources', …)` 换成接在这条链路上的实例（例：`src/workspace/store.test.ts`）。
  不要再起一套进程内的假 Datafeed。面板的浏览器测试一律经本机服务的测试车道收行情（下面「面板的浏览器测试」）。
  图表包自己的浏览器测试仍用它录下的 K 线（见图表的测试）。
- **真的验证过才说做完**：界面改动要在浏览器里跑一遍（`pnpm dev:all` 起界面和本机服务，打开它打印的界面地址，
  连上「模拟行情」、选品种、看图；纯 `build` + `vp preview` 的页面没有服务，见下），看过截图（给自己看的，不进仓库）、控制台与网络没有报错、axe 没有新违规，才算完成；不能只凭单测通过就说界面没问题。

## 面板的浏览器测试

画在画布上的面板（磁带、所有价格……）在 `e2e/` 里读画布像素断言（Playwright，`pnpm test:e2e` 跟图表包的一起跑，没有路径参数时参数原样交给两套配置，见下面「分片」）：

- 测试台 `e2e/harness/panel.tsx` 照应用一样挂一个面板的主体（列头、空态这些 DOM 都在），画家跟画图 Worker 用同一张表
  （`src/painters.ts`）、同一个宿主与调度器，只是跑在页面这个线程里：`page.clock` 管得到这里的时间。
- **浏览器测试默认跑在打包产物上**（#1678）：开发服务器一页要拉约 1500 个不打包的模块，渲染进程约 1.2 GB，同一页连开几次就 `Page crashed`；`playwright.config.ts` 的 webServer 命令是
  `node scripts/e2e-build.mjs <harness|app> && vp preview …`：先打包（面板测试台 `e2e/vite.config.ts`、整个应用 `e2e/vite.app.config.ts`，产物在 `node_modules/.cache/katana-e2e/`），再用预览服务器给页面。
  源码哈希没变就跳过打包（旁边的 `.stamp`，`E2E_REBUILD=1` 强制重打），所以本地每跑一个 spec 不必等；冷打一份约 20 秒（2 核机器）。
  本机服务的交接中间件（`scripts/service-handoff-plugin.ts`）在预览服务器里也有（`configurePreviewServer`），只在测试 / 预览的服务进程里，正式打包产物里没有（决策记录 0020）。
  两份测试打包把 `import.meta.env.DEV` 写成 true（`scripts/e2e-env-define.ts`）：测试要验的是开发服务器下的行为（未完成的面板、模拟 Agent 等只在开发里露出）。
  **本地改一点跑一个 spec：设 `E2E_DEV=1`**，改连开发服务器（不打包，改完直接测；代价是上面的内存与模块数）。
  打包产物里没有开发服务器的 `/@fs/…` 路径，页面里不能动态引源码：要在页面里用的源码模块，在测试台（`e2e/harness/panel.tsx`）里静态引入、挂到 `window` 上（例：`harnessDomDraw`）。
- 开发服务器（`E2E_DEV=1`）下，测试台不给浏览器发 source map（一页少传约 40 MB，指标脚本的编译器那一个文件从 123 MB 降到 13.6 MB，#1401）：测试读画布像素和界面，用不到。打包产物本来就没有 source map。
  要在浏览器里调试，起测试前设 `E2E_DEV=1 E2E_SOURCEMAPS=1`。
- **WebGPU（#1900）**：默认的 Playwright Chromium 拿不到 WebGPU 适配器，分析组件里 ChartGPU 画散点的用例（`e2e/analysis-scatter-gpu.spec.ts`）按适配器有没有跳过，回落到 Vega 的用例照跑。
  本地要跑 ChartGPU 的那条：`E2E_WEBGPU=1`，改用本机装的 Chrome 并带 `--enable-unsafe-webgpu`。
- **行情经本机服务的测试车道**（#324）：`playwright.config.ts` 的第二个 webServer 起服务的开发 / 测试入口（模拟市场 + 车道的控制接口，端口 `E2E_SERVICE_PORT`，默认页面端口加一），
  一个服务进程跑完整个 e2e，两个缩放项目、所有 worker 共用；管理 token 由配置随机生成，经环境变量交给服务与测试进程。`openPanel` 给每个页面建一条车道（`e2e/lanes.ts`：自己的 token、手动拨的时钟，页面一关就清理），
  把服务的地址和车道的 token 放进页面的 `window.katanaDiscover`，测试台的连接是 `service:sim`，健康检查、换票据、WebSocket 都是真的；`openPanel` 等链路连上、数据源清单到了才返回。
  **拨时间用 `setTime(page, t)`（`e2e/support.ts`）**，不要直接 `page.clock.setFixedTime`：它先拨服务这条车道的时钟（等该推的帧写出去才返回），再拨浏览器的 `Date.now()`
  （告警的创建时间、回放的墙钟对齐读的是浏览器的）。`connect: false` 不建车道、不接行情（测试台的 `connect=off`）。
  进程内的模拟行情在 PR5 删了，现在车道就是唯一的来源。
- `e2e/support.ts` 的 `openPanel(page, { kind, symbol, settings, columns, layers, connect, time })` 固定时间（默认 `FIXED_TIME`，要别的时刻传 `time`）后打开测试台；
  要让时间往前走（例：冻结后有新成交），再调一次 `setTime(page, t)`；
  读像素前先 `await page.evaluate(() => window.panelHarness.settle())` 等字体到齐、重画一遍。浏览器时区固定 UTC，测试台的全局显示时区也固定在 UTC（`openPanel` 的 `displayZone` 改它，页面里用 `window.panelHarness.setDisplayZone`），时间列才不随机器变；要测别的时区就传 `displayZone: 'Asia/Shanghai'`。
  要让模拟数据集（`sim.movers`）取不到，用 `setDatasetFault(page, { code: 'format_changed', text: '…' })`（`null` 恢复）：车道的控制接口让这条车道上模拟源的 query 抛该原因，下一次重取就失败（`e2e/panel-stale-on-error.spec.ts`，决策记录 0037）。
  测面板渲染时抛错：测试台里 `window.harnessCrash` 为真（所有面板）或面板 id 的列表（例 `['harness']`，只那个）时主体渲染抛错。
- 要测联动组里两张图的配合（例：组内同步十字线与时间），`openPanel` 再给 `peer`（第二张图，id 是 `harness2`：`symbol`、`settings`、`group`，
  没给的跟第一张一样，`settings` 叠在第一张的设置上）与 `sync`（工作区的同步开关）；`window.panelHarness.chart(id)` 取各张图的引擎，`setSync(patch)` 在页面里改开关。
  两张图经测试台里的 `PanelHost.link` 通信，规则跟控制器一样（同组、开关开着）。例子：`e2e/chart-group-sync.spec.ts`。
- 要测导出的文件（CSV 这类）：点导出前 `page.waitForEvent('download')`，用 `download.path()` 读出内容跟图上的数据比（行数、首末行、文件名）；
  测试台只挂面板的主体、没有工具条，入口在右键菜单里的，就测右键菜单。例子：`e2e/chart-export-data.spec.ts`。
- 要测本机服务（真服务进程 + 开发服务器插件 + 页面里的找服务与健康检查）：`e2e/harness/local-service.html` 挂真的顶栏状态与它的弹出层，检查间隔缩到 300 毫秒；
  测试自己起、杀、重起服务进程（`packages/service/src/standalone.ts`），交接文件路径由 `playwright.config.ts` 统一设（`e2e/local-service-support.ts`），所以这个 spec 共用一个文件，
  只在 `dpr-1` 里串行跑一遍。例子：`e2e/local-service.spec.ts`。外壳本身（Electron）的验证见[桌面外壳与本机服务](desktop.md#验证外壳)。
- 要测行情经本机服务（#324 PR3，真服务进程 + 真 WebSocket + 真的画图 Worker）：`e2e/service-feed-support.ts` 起服务进程（开发 / 测试入口，带测试车道的控制接口）、建车道、拨车道的时间；
  `openViaService(page, endpoint, { kind, paintWorker, peer })` 打开测试台的 `connect=service`：连接是 `service:sim`，服务的地址与 token 经 `window.katanaDiscover` 交给页面的找服务
  （不走开发服务器的交接文件，那个文件本机服务的另一组用例在用），其余——健康检查、换票据、WebSocket、断线重连——都是真的；`paintWorker` 让成交带这类画家跑在真的画图 Worker 里，自己连服务。
  **不装 `page.clock`**：假时钟管不到 Worker 里的时间，车道的时钟（`lane(now)`、`setTime`）才是数据的时间，`Date.now()` 只当「现在」。
  断线用 `page.routeWebSocket` 在浏览器一侧掐（服务还在、token 没变，同一个 token 重新换票据就能连回来），掐了以后先不放新连接过去，断着时拨车道的时间，放开以后看按 `since` 补的柱有没有断档。断得比续传上限（2000 根）还久的那条，车道时间拨 2500 分钟，看服务的 `reset` 帧让图整张重取（柱时间连续、最早一根晚于断线前最后一根）。
  `window.serviceHarness` 给出链路状态、找服务的监视器和画图 Worker 里没接住的错。`window.katanaPaint.stats()` 在测试台里也有（量「标脏到画完」用）。
  这个 spec 各自起服务进程，只在 `dpr-1` 里串行跑一遍。例子：`e2e/service-feed.spec.ts`。
- 要测服务本身（真 WebSocket）：`packages/service/src/test-support.ts` 起真服务、换票据、连上，并把这条 ws 接成前端一侧的链路（`connectLink`，和以后浏览器里的 service-link 同一个核心）；
  握手矩阵、背压、限流、心跳、关闭码见 `ws-handshake.test.ts`、`ws-connection.test.ts`、`outbound.test.ts`；测试车道的隔离见 `dev/lanes.test.ts`（两条车道不同时钟并发互不影响）。
  这些测试在 `packages/service`，用 `vp test run` 跑，不要浏览器。
- 要测交易所连接器（币安，#325）：沙箱和 CI 连不上交易所，一律对着本机的假交易所 `packages/service/src/dev/fake-binance.ts`（HTTP + WebSocket：按路径登记 REST 响应，往某个流推消息，断开、拒绝握手、回错误），
  回放 `exchanges/binance/fixtures/` 里 2026-10-17 的真实抓取（来源见那里的 README）；样本里没有的（长历史）照真实样本的形状合成，并在测试里写明。共用的夹具在 `dev/binance-test-support.ts`（快的重连参数、登记好样本响应的假交易所、合成的 K 线与逐笔）。
  订单簿对齐是纯状态机，`book-sync.test.ts` 用真实快照与差量回放，另外造缺口与过旧的快照；服务级的整条路见 `binance/service.test.ts`；浏览器里 `e2e/binance.spec.ts` 起服务进程指向假币安（环境变量 `KATANA_BINANCE`），共用的 e2e 服务设成 `off`，不碰外网。
  **真连接**测不了，由人在自己电脑上验证（步骤写在 PR 里）。
- 要走完整界面（菜单、路由、跳到别的页面）：整个应用组的 webServer 起整个应用的打包产物预览（根目录的 vite 配置加 `e2e/vite.app.config.ts`，端口 `E2E_APP_PORT`，默认页面端口加二），不连本机服务；
  spec 里 `test.use({ baseURL: APP_ORIGIN })`（`e2e/local-service-support.ts`），文件会被自动归进整个应用组（`e2e/app-specs.ts` 扫 spec 算出，不用手写名单；要在 `scripts/e2e-groups.test.ts` 的期望名单里加一行，不加会红），只在 `dpr-1` 里跑一遍，没有截图。例子：`e2e/training.spec.ts`（菜单 › 帮助 › 训练场，#395）。
- 要测没有界面的东西（交易台账）：`e2e/harness/ledger.html` 挂真的 IndexedDB、BroadcastChannel 和 `window.katana`（`window.agent` 是测试台连好的 Agent 句柄，每项资源开到最宽；`window.ledgerHarness.controller` 扮演「人」去接受 Agent 的补录和待确认）；
  每个用例是全新的浏览器上下文，刷新页面验证真的存进了库里，开两个标签页验证互相通知。例子：`e2e/ledger.spec.ts`。
- **不比截图，读像素**（用户 2026-10-28 定：截图基线让 CI 太慢、带宽不够；审 diff 看画法）。画在画布上的东西要断言用户看得见的：颜色、位置、长度，不断言「元素在」「画布非空」。
  - 图表上的画法（足迹、TPO、成交量剖面……）：`chart.screenshot()` 拿到画布，用 `priceToCoordinate` / `logicalToCoordinate` 算出该落在哪，读那里的像素；
    共用的件在 `e2e/chart-pixels.ts`（`scan` 数符合颜色的像素与它们围成的框，`footprintColumns` 按柱数足迹的涂色，`imbalanceBoxes`、`bodyTones` 等）。
  - 画在画布上的面板（磁带、所有价格、订单簿 Delta、统计小图）：画布在离屏线程里，页面读不到它的像素（`getContext` 会抛错），所以先截下这块画布再解码：`e2e/pane-pixels.ts`
    的 `paneScan(page, 规则, { selector, box })` 数符合规则的像素（个数、框、重心、连着的最长一段），`paneChange` 比较指针悬停前后哪些像素变了。
  - 颜色用明确的通道差，不比整张图（例：涨 `g − r > 50 && g − b > 30`；半透明的底色块门槛更低）；个数留合理的比例阈值（取观察值的一半上下），别设成刚好等于现在的值。
  - 空态与读数写在 DOM 里的（「没有行情」、状态行、表格单元格）直接断言文字，不用像素。
  - 每条像素断言都要过「正面证明」：临时把对应的画法关掉（改产品代码让它不画，或把颜色改掉），确认这条会红，再恢复；PR 里写下是怎么关的。
  - 看自己的眼睛：边改边看画面，用 `page.screenshot({ path })` 存到自己的草稿目录（不进仓库、不比对）。

### 分片

`pnpm test:e2e` 是 `scripts/e2e.mjs`，依次跑三组：图表包、面板、整个应用（#1171）。面板和整个应用是同一份 `playwright.config.ts`，用环境变量 `E2E_GROUP`（`panel` / `app`）选组，
每组只起自己要的服务器：面板组起面板测试页和本机服务；整个应用组起整个应用和本机服务。默认两个都是打包产物的预览服务器（很省内存）；`E2E_DEV=1` 时是开发服务器，两个 vite 各占约 2GB，同时起会把 6GB 内存的机器撑爆（chrome 渲染进程被杀，`page.goto: Page crashed`）。
分组名单由 `e2e/app-specs.ts` 从 spec 本身算出：直接或经共用夹具间接引用 `APP_ORIGIN` / `APP_PORT` 的 spec 属于整个应用组，其余属于面板组；`scripts/e2e-groups.test.ts` 拿算出来的结果核对一份写死的期望，新写要走完整界面的 spec 时只在期望里加一行。
`a11y-regression`、`text-contrast` 里各有一组「面板测试台」用例要用面板测试页：它们留在面板组（面板组多一个 `dpr-1-harness` 项目只跑这两组），整个应用组跳过。
直接 `playwright test`（不设 `E2E_GROUP`）三个服务全起（两个都要先打包），只适合临时跑一两个 spec，全量别这样跑。

CI 把浏览器测试固定分成 4 片并行（三组都按 Playwright 的 `--shard` 切，每个用例只属于一片）。没有路径参数时参数原样交给每一组，所以本地复现 CI 里的某一片：

```sh
CI=1 pnpm test:e2e --shard=2/4   # 第 2 片，8 个 worker，blob-report/ 与 blob-report/app/、packages/chart/blob-report/ 里各有 report-2.zip
pnpm test:e2e --shard=2/4 --workers=2   # 核数少的机器降并行度；不设 CI 就只在终端出报告
```

想只跑某个 spec 或目录，直接把路径写在命令里：`pnpm test:e2e e2e/chart-drawings.spec.ts`（`e2e/` 下属于面板）、`pnpm test:e2e packages/chart/e2e/drawings.spec.ts`（`packages/chart/` 下属于图表包，脚本会改成相对 `packages/chart` 的路径）。
有路径时只跑它所属的那一组（`e2e/` 下的路径按 `e2e/app-specs.ts` 分到面板组或整个应用组；`a11y-regression`、`text-contrast` 和整个 `e2e` 目录两组都跑），几边的路径都给就各跑各的；`--grep`、`--workers`、`--list` 这些其余参数交给要跑的每一套（分派规则在 `scripts/e2e-route.mjs`）。
路径要写成仓库根目录起的 `e2e/…` 或 `packages/chart/…`，只写文件名片段（如 `chart-drawings`）不算路径，仍然每组都跑。
CI 里怎么汇总 blob 报告、为什么并行数写死 8、必需检查该写哪个名字，见 [CI 的自托管 runner](ci-runner.md#浏览器测试固定分-4-片再汇总)。

**不用固定等待（#1858）。** 浏览器测试里不写 `page.waitForTimeout`（`pnpm lint:browser-practice` 查）：等的是状态出现或变化，就用可重试断言（`expect(locator)`、`expect.poll`）、`waitForFunction`、`waitForResponse`；
等动画（弹簧、缓动、颜色渐变）走完再量，用 `e2e/settle.ts` 的 `stable`（隔几帧读一次，连续几次一样才算停稳），要让一拍渲染先走完用 `waitFrames`（图表包用 `packages/chart/e2e/support.ts` 里同内容的一份）。
证明「X 毫秒内没有发生某事」的负向断言、模拟人手停顿的悬停与长按、组件里写死的定时器，没有状态可等，才保留并在上一行写 `// browser-practice-allow fixed-wait: <理由>`，理由要说清为什么没有状态可等。

## 视觉回归（pixelgate 试点，只报告）

2026-11-17 的试用例外（[decisions.md](../decisions.md)）：应用外壳的 5 张 DOM 截图（工作区首屏、主菜单、连接窗、设置窗、账户空态），用 pixelgate 比对，不含行情，不拦合并。
画布上画的东西仍然只用像素断言，不进这里。

- **文件**：`e2e/visual/shell.visual.ts`（后缀是 `.visual.ts`，默认的 testMatch 与 CI 的 4 个分片不跑它）；`playwright.config.ts` 的 `E2E_GROUP=visual` 起整个应用与本机服务，只有一个项目 `visual`。
- **跑**：`pnpm test:visual`（参数原样交给 `playwright test`，例如 `--grep 主菜单`）。本地第一次跑会把本机平台的基线写进 `e2e/visual/pixelgate/baseline/visual-win32/`（或 `-darwin`），报告在 `e2e/visual/pixelgate/report/index.html`；这些与 `current/`、`diff/` 都被 git 忽略。CI 环境变量下 pixelgate 不写基线。
- **基线只提交 Linux 的**：`baseline/visual-linux/`，来自 `.github/workflows/visual.yml` 的容器（跟浏览器测试同一个 Playwright 镜像，字体光栅化一致）。你本机的截图跟它对不上，不要拿本机的当基线。
- **接受一次变化**（或第一次生成基线）：等 Visual 工作流跑完，从那次运行下载产物，再批准：

  ```sh
  d=$(mktemp -d) && gh run download <run-id> -R XartLab/KATANAview -n pixelgate-visual -D "$d"
  pnpm visual:approve --from "$d"
  ```

  它把产物里 `changed` 与 `added` 的截图拷进 `baseline/visual-linux/`；逐张看过 `report/index.html` 再提交。
- **加一张截图**：在 `shell.visual.ts` 里照已有的写，`pixelgate.screenshot('<唯一的名字>')`；会随时间或版本变的文字用 `mask` 盖住。新加的在 CI 上第一次报 `added`，照上面批准。

## 无障碍回归（axe）

`e2e/a11y-regression.spec.ts` 在主要场景里对整页跑 axe-core（`@axe-core/playwright`，WCAG 2.0 / 2.1 的 A 与 AA 规则，覆盖名字、角色、嵌套、ARIA 合法性、颜色对比度），
新出现的违规让用例失败（#475，审计 #470）。场景：默认工作区（连上测试车道的模拟行情）、主菜单、「新建 › 新面板」目录、连接窗口、设置窗口、图表设置栏、品种选择器、下单面板（有回放账户的表单）、分析组件。
前七个走完整界面（`APP_ORIGIN`，桥交出测试车道的地址；配置里把它加进了服务的来源白名单），后两个在面板测试台里（完整界面里下单面板只有「没有在回放」的空态，分析组件要先联动品种）。没有截图，只在 `dpr-1` 里跑。

```sh
pnpm exec playwright test e2e/a11y-regression.spec.ts --workers=2   # 在仓库根目录；端口被占就设 E2E_PORT
```

失败信息每条一行：场景、规则、影响程度、axe 给的节点选择器和原因。

**为什么用 axe，而不是接着扩 `e2e/contrast.ts`。** axe 是 Deque 官方维护的规则引擎，官方的 Playwright 集成很薄（只负责在页面里注入并跑、取回结果）；它的规则比我们自己量的两样（名字、对比度）多得多，
规则随它升级。`contrast.ts` 当初没用 axe，只是不想为两项检查加依赖（注释里没有别的理由）；现在要覆盖的场景和规则多了，自己写不如用现成的。
`contrast.ts` 的 `lowContrast` 保留：设置栏（`e2e/settings-a11y.spec.ts`）与 OKX 一节要把每一页、每个图层都量一遍，量法按 WCAG 公式，跟 axe 一致，不必改。
包是开发依赖，写死确切版本（AGENTS.md）；升级时看一眼新版本的规则变动，新规则报出来的老问题按下面的办法处理。
axe 看不到的（画布里画的内容、读屏的真实播报、键盘走查、非文字对比度）不在这道检查里，见 #470 与 #474 的调研。

**文字间距（#572）。** `e2e/text-spacing.spec.ts` 注入 WCAG 1.4.12 的四项间距（`e2e/text-spacing.ts`，行高 1.5、段距 2、字距 0.12em、词距 0.16em，出处写在文件头），
在默认工作区、主菜单、连接窗口、设置窗口、品种选择器里找出被省略号或行数截掉的文字，逐个悬停，断言自己或祖先有含全文的 `title` / `aria-label`。
全文提示由 `src/ui/truncation-title.ts` 全应用共用一处写（鼠标进入时才写，被截才有）；弹层打开时只扫弹层，背后的页面是惰性的。

**文字对比度（#473）。** `e2e/text-contrast.spec.ts` 用 `lowContrast` 在默认工作区、菜单、品种选择器、下单面板、分析组件、图表图例里量每一段文字（禁用态豁免），Console 与 Graphite 各量一遍，断言没有低于 4.5:1 的；
画在画布上的文字 axe 与 `lowContrast` 都量不到，市场深度另有 `e2e/dom-contrast.spec.ts`（真画布的像素）和 `src/panels/dom/dom-contrast.test.ts`（三个主题的真颜色逐档量）。
`ink-400` 是装饰层，不当文字色：`src/styles/ink-400-not-text.test.ts` 扫样式表，非禁用态的规则里出现 `color: var(--ink-400)` 就失败。

**白名单（`e2e/a11y.ts` 的 `KNOWN`）。** #470 里还没修的已知项列在这里，一条 = 若干场景 + axe 规则 + 节点选择器的正则 + 票号 + 说明。
- 命中白名单的违规不让用例失败；其余一律失败。
- 修好一条，就在修它的那个 PR 里把这条删掉：条目在自己列的场景里一个节点都没匹配上，用例就失败（「白名单过期」），不会留着过期的条目。
- 新发现的老问题要先开票（票号写进条目），不许不写票号就加；不许为了让用例变绿放宽已有条目的正则。
- 排除某类节点（比如确认是误报的第三方元素）是另一回事：要有出处和结论，写在 `a11y.ts` 里，不放进 `KNOWN`。

**加一个场景。** 在 `a11y-regression.spec.ts` 里加一个用例：摆出场景、等内容出来，再 `expectNoProblems(page, '<场景名>')`；场景名用在 `KNOWN` 的 `scenes` 里。
动了某个控件的名字或结构，要证明这道检查有牙：临时把按钮的名字去掉，对应场景应该变红（`button-name`）。

## 浏览器里验证用什么

不自己写验证脚本，用现成工具；工具缺的能力回 [design-pipeline](https://github.com/2233admin/design-pipeline) 补。

**被验证的页面从哪来：`pnpm dev:all`。** 前端没有内置数据源，行情都经本机服务；浏览器只在开发服务器或预览服务器里（插件的 `/__katana/service`）或桌面外壳里才找得到服务
（决策记录 0005、0020），所以没起服务时 `pnpm build` + `vp preview` 的页面显示「未连接本机服务」，只能看打包产物的静态外观。
开发时在自己的端口起（端口、交接文件各用各的，几个工作副本同时开发时不撞）。交接文件里是服务的 token，目录先建好并设成 700；
路径必须是绝对路径，相对路径会落到 `packages/service` 下面（服务进程的工作目录在那里）：

```bash
SCRATCH=<你的草稿目录的绝对路径>   # 个人草稿目录，见 AGENTS.md「开工前」
mkdir -p $SCRATCH && chmod 700 $SCRATCH
KATANA_SERVICE_ORIGINS=http://127.0.0.1:5174 KATANA_SERVICE_HANDOFF=$SCRATCH/service.json \
  pnpm dev:all --port 5174 --host 127.0.0.1
```

起来后 `$AB open http://127.0.0.1:5174/`，「菜单 › 连接」里连「模拟行情」。验完用 Ctrl+C 停（界面与服务一起停）；后台起的就杀它的进程组。

| 要确认的 | 工具 |
|---|---|
| 边改边看：打开、点、看结构、截图、跟改之前比 | [agent-browser](https://github.com/vercel-labs/agent-browser)（开发依赖） |
| 交付的证据：截图、DOM、控制台与未捕获异常、网络、axe、Web Vitals、trace，带哈希回执 | design-pipeline `evidence capture` + agent-browser 适配器 |
| 为什么慢、哪儿泄漏 | [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp)（`npx chrome-devtools`，不装进项目） |
| 图表的尺寸、交互、像素断言 | `@playwright/test`，见 [图表的测试](../../packages/chart/docs/contributing/testing.md) |

```bash
AB="node node_modules/agent-browser/bin/agent-browser.js"   # 找不到浏览器时加 --executable-path <chrome>
$AB open http://localhost:5173/    # pnpm dev:all 打印的界面地址
$AB set viewport 1440 900 2      # 第三个数是缩放
$AB screenshot $SCRATCH/shot.png   # 路径写绝对路径或以 ./ 开头，不然会被当成 CSS 选择器
$AB console                      # 未捕获异常看 errors；资源 404 只在 network requests 里
$AB network requests
$AB a11y                         # 内置 axe-core
$AB close
```

交付证据（`<design-pipeline>` 是 design-pipeline 仓库的路径；开发服务器加载慢，超时给到 120 秒）：

```bash
node <design-pipeline>/skill/scripts/designer-pipeline.cjs evidence capture --project-root . \
  --adapter-path <design-pipeline>/skill/adapters/agent-browser.cjs \
  --agent-browser node_modules/agent-browser/bin/agent-browser.js --chrome <chrome> \
  --output-root $SCRATCH/evidence/<名字> --url http://localhost:5173/ --width 1440 --height 900 --timeout-ms 120000 --json
```

agent-browser 0.38.2 的 `mouse wheel` 不管鼠标在哪，总在 (0, 0) 发（落到顶栏上）。要在某个面板上滚轮，在页面里派发：
`$AB eval "document.elementFromPoint(x, y).dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: x, clientY: y, bubbles: true, cancelable: true }))"`。

云端没有显卡，浏览器的 WebGL2 是软件渲染（SwiftShader）：热力图画得对，但帧率只有每秒几帧，这些数字不算数；云端的无头浏览器
也录不到逐帧的画面（截屏流几秒只出几帧）。帧率与拖分隔条时的样子要在有显卡的机器上看（测试机）。

## 画图 Worker 的延迟

开发服务器里，`window.katanaPaint.stats(reset)` 返回画图 Worker 里量的毫秒数：
每种面板「标脏到画完」的延迟（`dom`、`tape`、`heatmap`）、画一次的耗时（`dom.draw` 这类，热力图的含 GPU 那层）、GPU 画一层加拷贝的耗时（`gpu`）、
帧间隔（`frame`；空闲时不出帧，两帧隔得长只说明中间没东西要画）。
量主线程卡顿时的表现：先放一个市场深度和一个磁带、接上模拟行情，在页面里制造卡顿再取样本：

```js
const jank = setInterval(() => { const t = performance.now(); while (performance.now() - t < 30) {} }, 100) // 每 100ms 忙 30ms
await window.katanaPaint.stats(true) // 清空
// 等十几秒
const samples = await window.katanaPaint.stats(true) // { dom: [...], tape: [...] }
clearInterval(jank)
```

2026-10-07（#30）的数字：卡顿时市场深度 p95 3.7ms、磁带 p95 7ms，跟不卡时一样。

2026-10-07（#32）热力图，测试机的 Chrome，2149×1071 @1.75，模拟行情：

| 同开几个 | 每个画一次 p50 / p95 | 舞台画一次 p50 / p95 | 帧间隔 p50 / p95 |
|---:|---:|---:|---:|
| 1 | 1.5 / 2.5ms | 0.2 / 0.3ms | — |
| 4 | 0.4 / 0.8ms | 0.3 / 0.4ms | — |
| 12（一直在重画） | 0.6 / 1.0ms | 0.9 / 1.3ms | 16.7 / 17.7ms |

1 个时主线程每 100ms 忙 30ms，「标脏到画完」p95 是 5.1ms，跟不忙时一样。（这张表是热力画在铺底的共用画布上时量的。）

改成各面板出图时的交替配对（2026-10-07，测试机的 Chrome，2149×1024 @1.75，12 个热力图，每 16ms 给每个面板一次滚轮，让每个面板
每帧都重画）。A 是铺底的共用画布（d232867），B 是各面板出图，按 A、B、A、B 交替各 5 轮、每轮 5 秒。同一时段的机器状态差很多
（A 自己五轮里「每帧的活」从 4.3ms 到 14.1ms），所以只比同一轮里的 A 与 B：

| 轮 | A 画一次 p50 | A 舞台 p50 | A 每帧的活 | A 帧间隔 p95 | B 画一次 p50（含 GPU） | B 的 GPU p50 | B 每帧的活 | B 帧间隔 p95 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0.5ms | 0.8ms | 6.8ms | 17.1ms | 1.1ms | 0.2ms | 13.2ms | 17.4ms |
| 2 | 1.1ms | 0.9ms | 14.1ms | 16.8ms | 1.8ms | 0.3ms | 21.6ms | 25.8ms |
| 3 | 0.7ms | 0.7ms | 9.1ms | 33.3ms | 0.8ms | 0.2ms | 9.6ms | 18.0ms |
| 4 | 0.3ms | 0.7ms | 4.3ms | 33.4ms | 0.6ms | 0.2ms | 7.2ms | 33.6ms |
| 5 | 0.4ms | 0.7ms | 5.5ms | 17.5ms | 1.0ms | 0.2ms | 12.0ms | 33.4ms |

「每帧的活」按 12 × 画一次 p50（A 再加一次舞台）算。B 每一轮都比 A 多，中位数约 7ms 对 12ms，仍在 16.7ms 一帧里；帧间隔 p50
两边五轮都是 16.7ms，p95 两边都有掉到 33ms 的轮次（B 第 2 轮里有一次 679ms 的卡顿）。只有一个面板在动的平常情况，这点差别在
1ms 以内。

## 行情经本机服务的推送延迟

行情经本机服务（#324）比进程内多一跳：服务进程 → 回环 WebSocket → 页面（主线程或 Worker）。这一跳的量法（2026-10-16，#324 的方案第 8 节）：

- 服务推的是真的 `createSimFeed` 实时逐笔、盘口增量、S1 柱；每一帧的数据里带「服务发出前一刻」的 `Date.now()`。
- 页面一侧在 `onmessage` 的第一行取 `performance.timeOrigin + performance.now()`（同一台机器同一个时钟，所以两边能直接相减），差就是推送延迟。
  主线程收与 Worker 收各量一遍；再在主线程里每 100ms 忙 30ms（同上一节的 `jank`）各量一遍。
- 往返：客户端发 `ping`（40 B）或请求（3 KB、64 KB 的回答）到收到回答的时间；一分钟逐笔窗口量「请求发出到 `JSON.parse` 完」。
- 「标脏到画完」不含这一跳（它从 Worker 里数据回调触发 `invalidate` 起量），所以走服务前后要在同一台机器上各量几轮对比（下面「标脏到画完：进程内与经服务」）。

云端容器（无头 Chromium 141，Node 22.22.0，`ws` 8.22.0，回环）上的数字；云端 CPU 偏慢且抖，量级可信，**绝对值要在测试机上复测**：

| 项 | 主线程收（空闲） | Worker 收（空闲） | 主线程收，主线程每 100ms 忙 30ms | Worker 收，主线程每 100ms 忙 30ms |
|---|---|---|---|---|
| 推送延迟，逐笔 p50 / p95 | 0.84 / 2.42ms | 0.57 / 2.41ms | 6.34 / 26.56ms | 1.58 / 4.09ms |
| 推送延迟，盘口增量 p50 / p95 | 0.75 / 1.6ms | 0.47 / 0.92ms | 3.74 / 24.39ms | 0.56 / 2.55ms |
| 推送延迟，S1 柱 p50 / p95 | 0.77 / 2.35ms | 0.55 / 1.15ms | 13.15 / 25.44ms | 0.64 / 3.62ms |
| 往返 40 B，p50 / p95 / p99 | 0.5 / 1.2 / 2.9ms | 0.2 / 0.7 / 2.1ms | 0.2 / 0.5 / 0.8ms | 0.2 / 0.5 / 1.5ms |
| 往返 3 KB（盘口增量大小） | 0.5 / 1.1 / 2.6ms | 0.3 / 0.6 / 0.9ms | 0.3 / 0.7 / 0.9ms | 0.3 / 0.6 / 1.3ms |
| 往返 64 KB（盘口整本） | 1.6 / 2.9 / 5.8ms | 1.5 / 2.3 / 4.1ms | 1.6 / 2.4 / 3.9ms | 1.6 / 3.2 / 6.9ms |
| 一分钟逐笔窗口，请求到 parse 完 | 9.5ms（parse 0.7ms） | 6.0ms（parse 1.0ms） | 7.6ms（0.7ms） | 7.5ms（0.8ms） |
| 每个推送帧的 `JSON.parse` p50 / p95 / max | 0 / 0.1 / 0.3ms | 0 / 0.1 / 0.3ms | 0 / 0.1 / 0.3ms | 0 / 0.1 / 0.5ms |

其他：换票 HTTP 4–12ms，换票加升级共 6–28ms（第一次最慢）；实时负载：盘口增量平均 3.0 KB 约 10 帧每秒、整本 63.8 KiB（只在订阅 / 重连时一次）、逐笔平均 588 B、
S1 柱约 0.6 KiB/s。读法：数据到 Worker 多出的延迟 p50 约 0.5–1.6ms、p95 2.5–4.1ms（主线程忙着也是这个量级），不到推送节拍（100ms / 250ms）的 4%；
要警惕的是别把 Worker 要收的流放到主线程去。

### 标脏到画完：进程内与经服务

（历史测量。进程内的模拟行情在 PR5 已删，下面的 A 组没法再复现；留着是为了说明经服务这一跳的代价。）

2026-10-16（#324 PR3），云端容器（无头 Chromium，回环，同上一节的说明：量级可信，绝对值要在测试机上复测）。画图 Worker 里放一个市场深度加一个磁带，
A 是 Worker 里直接跑模拟行情（进程内），B 是 Worker 经本机服务收同一份模拟行情（墙钟车道）；A、B 交替各 4 轮，每轮先等 3 秒再取 15 秒的样本（`window.katanaPaint.stats(true)`，
测试台 `e2e/harness/panel.tsx` 的 `paint=worker`）；最后各量一轮主线程每 100ms 忙 30ms 的。每格 p50 / p95（毫秒）：

| 轮 | 市场深度，进程内 | 市场深度，经服务 | 磁带，进程内 | 磁带，经服务 |
|---:|---:|---:|---:|---:|
| 1 | 1.6 / 2.8 | 1.7 / 14.1 | 1.3 / 2.5 | 6.4 / 15.6 |
| 2 | 1.4 / 3.8 | 1.5 / 13.8 | 8.7 / 10.0 | 6.9 / 15.9 |
| 3 | 1.4 / 2.9 | 1.6 / 16.0 | 1.2 / 2.1 | 8.7 / 16.7 |
| 4 | 1.8 / 3.4 | 2.2 / 15.2 | 1.4 / 2.7 | 8.9 / 16.0 |
| 主线程忙 | 1.4 / 2.8 | 2.1 / 15.0 | 1.2 / 2.2 | 9.2 / 16.1 |

**p95 没有持平**：市场深度 p50 差不多（1.4–1.8 对 1.5–2.2ms），p95 从约 3ms 升到约 15ms；磁带 p50 从约 1.3ms 升到 6–9ms，p95 约 16ms（进程内第 2 轮的磁带 8.7 / 10.0 是个别轮的离群，样本只有 99 个）。
升高的量都封顶在一帧（16.7ms）里。推断的原因（读 `paint-scheduler.ts` 与数字推断，没有单独做对照实验）：标脏以后要等下一个 `requestAnimationFrame` 才画，
进程内模拟行情的 250ms 定时恰好是 15 帧，和帧对得齐，数据一到就赶上下一帧；经服务的推送来自另一个进程的定时器，相位随机，平均要多等半帧、最多一帧。
也就是说这是「等帧」的量，不是 WebSocket 的开销（推送延迟本身见上一节，p95 约 2.5–4ms）。相对 100ms / 250ms 的推送节拍这一帧看不出来，但**验收时写的「p95 持平」没有做到**，留给用户定。
主线程忙着（每 100ms 忙 30ms）对两边都没有影响，跟之前一致：行情在 Worker 里收。另一个现象：经服务时市场深度 15 秒里的样本数更多（约 220–290 对 150），
原因没有查，可能是进程内的盘口更新对得齐帧、经服务时同样的更新分散在更多帧里各画一次。

## 多面板工作区的基准

整个应用连本机服务的模拟行情，工作区里开 1、4、12 个图表面板（12fp 是 12 个里 4 个足迹图）同时刷新实时行情，量主线程（#1409）。脚本 `scripts/bench/workspace.mjs`，用法写在文件头：

```
# 指标：帧间隔 p50 / p95、超过 20 ms 的帧、long-animation-frame、TaskDuration；作数的数字必须开生产版 React
BENCH_NODE_ENV=production pnpm bench:workspace --panels=1,4,12,12fp --dprs=1,2 --seconds=60
# 定位：CPU profile（函数自耗时与总耗时）、函数每秒调用次数、Chrome 时间线（样式、布局、合成、GC）；各自一轮，不进指标表
BENCH_NODE_ENV=production pnpm bench:workspace --panels=1,4,12,12fp --dprs=1 --seconds=30 --profile --calls --profile-only
BENCH_NODE_ENV=production pnpm bench:workspace --panels=1,4,12,12fp --dprs=1 --seconds=20 --trace --profile-only
```

- `BENCH_NODE_ENV=production` 只让开发服务器用 React 的生产版与生产的 JSX；源码仍是未打包的模块。不开这个开关，React 调试版的开销盖过真正的开销，数字只能对照。打包产物连不上本机服务，量不了。
- 端口：`BENCH_PORT` 起连续三个（默认 5440），被占就换。每轮开跑前等 `uptime` 的 1 分钟值不高于 `BENCH_MAX_LOAD`（默认 2），前后各记一次。
  跑的时候负载会被基准自己顶高（2 核上 12 面板时 Chrome 加服务加开发服务器，跑完常到 3.5 以上），所以看「开跑前」那一个。
- 结果写到 `scripts/bench/results/<日期>-<名字>.json`。同一档两次跑的 p95 能差一个档位（12 面板 DPR 1：33 对 50 ms），只跑一次的数字当量级读。
- `--calls` 用精确覆盖率数调用次数，会拖慢执行：只看次数，耗时看 `--profile` 那一轮；两轮的次数 ÷ 耗时才是每次多少毫秒。
- profile 与覆盖率里的行号是开发服务器转换后的行号（类型、导入被剥掉），跟源码行号对不上，结果里的 `snippets` 留了转换后那一行的开头用来认。
