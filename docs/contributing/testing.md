# 测试

- **先补测试再改行为。** 交付前 `pnpm test`、`pnpm typecheck`、`pnpm build` 都要过；动了界面、图表或启动与连接的路径再跑 `pnpm test:e2e`（只有冒烟集，见下），改了界面还要自己点一遍、贴截图。
- **开发中用快门禁 `pnpm test:quick`**（`scripts/test-quick.mjs`，#1008）：取相对主干 main 的改动（含未提交与未跟踪；远端按地址认 `XartLab/KATANAview`，
  不认名字，#2294），只对改动文件跑 `vp check`，
  跑结构与[决定检查](../agents/domain.md)。扫整个仓库的测试（读目录或 `git ls-files`，不在 import 图上）有改动就全跑，不占预算（#3541）；不用登记，按源码认（`scripts/quick-related.mjs` 的 `scansRepo`：测试自己或它引到的测试辅助模块里有列目录、列仓库文件的调用），慢测试清单里的除外。除 import 图上的相关单测，还按改动、直接依赖与业务流程补跑对端单测，例如改 A 股存档也查内置工具的交易日。删除或改名也按原路径匹配。指定测试若未被测试框架识别或未入执行清单，快检失败。关联测试通过仅说明覆盖到的条件成立，用户流程仍要核对未测环节和跳过的步骤。
  knip、文档链接、许可证、内部名、国际化、包打包留给[本机整批门禁](local-ci.md)。
  `TEST_QUICK_BASE=HEAD pnpm test:quick` 把基准换成 HEAD（只看还没提交的改动）。
  **相关单测有预算（#2232）**：先用 `scripts/list-related-tests.mjs`（vitest Node API，只列不跑）列出每个改动文件的相关测试；超过 `QUICK_TEST_FILE_BUDGET`（80，`scripts/quick-related.mjs`）个的枢纽文件
  （经 `export *` 总出口导出的文件会让 `vitest related` 退化成近全量，2026-11-21 实测 `packages/market/src/wire/dataset.ts` 是 340 个、494 s）只跑同目录与同名的测试，汇总标「部分（超预算）」，并打印被削的枢纽文件；
  其余改动文件照旧全跑相关测试。`TEST_QUICK_BUDGET=<n>` 覆盖预算，`0` 不设预算。
  **慢测试不跑（2026-12-20）**：`scripts/quick-slow-tests.json` 列着单文件 5 s 以上的测试（全量按文件计时得出，多是带真实等待的 service 集成测试）；
  只有改到它自己、或同目录、同名的源文件时快门禁才跑它，其余跳过，汇总标「部分（跳过慢测试 N 个）」，留给全量与 `merge:batch`。`TEST_QUICK_SLOW=include` 把它们放回来。
  汇总末尾打印总耗时，超过一分钟会点名（不拦推送）。新出现的慢测试（全量里单文件超过 5 s）补进清单。
  **不许假绿（#2294）**：改动的测试文件不论预算都跑；改动的测试文件在列举里认不出它自己算失败（列举坏了，原来 Windows 上的反斜杠路径就是这样一个都对不上、报「跳过」）；
  列不出相关测试算失败（不再退回 `vitest related --passWithNoTests`）；基准找不到、git 出错直接停（不再退回只看未提交的改动）；
  没有单测引到的改动文件会点名列出。文件多时按命令行长度分批（Windows 经 `vp.cmd` 走 cmd.exe，上限 8191 字符）。
  Windows 上要用 `pnpm test:quick` 启动（直接 `node scripts/test-quick.mjs` 拿不到 pnpm 的路径，会直接退出说明）。
- **单个功能的验收命令写在[功能表](../product/features.md)备注里**，按功能名查：`pnpm decisions "止盈止损"`。例：止盈止损
  `pnpm test:exits`（A 股、永续两个市场的模拟盘）。
- **止盈止损的随机测试**（[exits.hegel.test.ts](../../packages/service/src/trading/exits.hegel.test.ts)）：[Hegel](https://hegel.dev/typescript) 随机排「开、加、平、改、撤、断线、急停」，
  跑在假币安、假 OKX、模拟盘上，每一步拿交易所上实际挂着的单跟用户要的比；动作和性质在 [exits-machine.ts](../../packages/service/src/dev/exits-machine.ts)。
  红了会缩到最短的几步，照着写一条固定用例再修；反例记在本机 `.hegel/`，重跑先试它。每个场子 30 例，列在慢测试里，快门禁只在改到它自己时跑；
  改止盈止损的大块时多跑一些：`EXITS_CASES=500 pnpm vp test run packages/service/src/trading/exits.hegel.test.ts`。
  性质不许为了变绿放宽：要么是真问题，要么写明依据（哪段代码、哪条规则）。
- **机器忙时也要稳**（#3624，不靠重试、不放长等待）：
  - 单测里起开发服务器加真浏览器的，起好以后先用 [warmUp](../../src/ui/browser-test-support.ts) 打开一次：第一次编译算准备工作，在 `beforeAll` 里做完。
  - 假 HTTP 服务器用 [listenFake](../../packages/service/src/dev/listen-fake.ts) 监听：不主动关空闲连接，测试卡住几秒也不会 `ECONNRESET`。
  - 产品是「几秒内最多试 N 次」的，端到端只断言先后顺序和上限；正好 N 次在单元测试里用假时钟断言（例：`direct.test.ts` 的「平仓前撤挂单」）。
- **单测并发**：根目录、`packages/market` 和 `packages/service` 各自启动 Vitest 时，共用 [worker 上限](../../scripts/test-workers.ts)。每次启动最多用 4 个 worker，逻辑处理器少于 5 个时留一个给其他任务，至少启动 1 个。包内运行不会继承根目录配置。
- **单测的隔离**：`vite.config.ts` 的 `test.projects` 分两个 project。`shared` 不隔离（同一 worker 里的文件共用已求值的模块，全量约省三分之一时间），
  `isolated` 每个文件一个全新环境。依赖全局单例、`vi.mock` 状态或端口的测试放进 `ISOLATED` 列表；新测试若在 `shared` 里被别的文件带红，把它加进去，别靠放宽断言。
- **结构检查**（`pnpm lint:structure`，`pnpm test` 会先跑）：命名、组件文件与组件同名、依赖方向。规则改动要单独提交、写明理由。
- **单元测试**（Vitest，Node）：面板契约（设置、列、工具条、模板）、工作区模型、控制器、Agent 接口、市场包解析都直接测；
  组件用 `react-dom/server` 渲染成字符串测结构（例：`src/ui/Toggle.test.tsx`）。
- **图表的浏览器测试**见 [图表的测试](../../packages/chart/docs/contributing/testing.md)（图表包能单独成仓库，有自己的 CI，这一层暂时没动，见下）。
- **测试要能分辨对错**：新加的测试临时把对应功能关掉，确认它会失败。
- **测试数据**用模拟市场并固定时间（K 线、逐笔、盘口都是时间的纯函数），不依赖网络；产品里不画任何样本数据，前端也没有内置的模拟行情（#324 PR5 删了进程内那套）。
  纯逻辑的单测直接调 `@katanaview/market/sim` 的纯函数（`createSimFeed`、`loadSimDirectory`，时钟可注入）；
  要经「数据源」这一层的单测（解析品种、回放、告警监视……）用 `src/connections/service/test-service.ts`：它用 `@katanaview/market/wire` 的内存传输把一个服务端和前端的链路接起来，
  数据源清单来自 sim 包的纯函数，全局的服务数据源单例用 `vi.mock('../connections/service-sources', …)` 换成接在这条链路上的实例（例：`src/workspace/store.test.ts`）。
  不要再起一套进程内的假 Datafeed。冒烟集一律经本机服务的测试车道收行情（下面「浏览器测试：只留冒烟集」）。
- **真的验证过才说做完**：界面改动要在浏览器里跑一遍（`pnpm dev:all` 起界面和本机服务，打开它打印的界面地址，
  连上「模拟行情」、选品种、看图；纯 `build` + `vp preview` 的页面没有服务，见下），看过截图（给自己看的，不进仓库）、控制台与网络没有报错、axe 没有新违规，才算完成；不能只凭单测通过就说界面没问题。

本机 HTTP 夹具用 `packages/service/src/listen-http.ts` 的 `listenHttp(server)`。它只绑定回环地址，动态端口遇到 Fetch 禁用值时先释放再分配，显式端口不改。不要在业务请求上重试来掩盖监听错误。

## 浏览器测试：只留冒烟集

Windows 上 `pnpm test:e2e` 会先检查当前 Playwright 的 winldd 1007。Node 26.7.0 在本机解压该工具时曾留下截断的 PrintDeps.exe，导致 `spawn EFTYPE`（#3102）。缺失或损坏时从 Playwright 提供的下载地址取包，经系统解压、校验 SHA-256 后替换。完整时不下载。Playwright 仍自行执行宿主依赖校验。升级 winldd 时核对版本与摘要。

Windows Node 26 还会在 Playwright 1.56.1 写 `trace.zip` 时留下不完整的归档。测试入口用 `pnpm dlx` 获取并缓存同架构的 Node 24.24.0（首次需联网），只在本次浏览器测试的子进程里选用它，不切换全局版本。升级后用 `pnpm test:e2e e2e/voice-broadcast.spec.ts --trace=on` 核对录制和 ZIP 完整性。

**口径（用户 2026-11-17 定，#2135，见 [decisions.md](../decisions.md)）。** GUI 的浏览器测试只留一层薄回归：关键流程的冒烟测试，10 条左右，都在 `e2e/`。
其余的（每个面板、每种画法、每个设置项的浏览器测试，无障碍、对比度、文字间距的扫描）都删了。
图表包自己的浏览器测试（`packages/chart/e2e/`，17 个 spec）暂时留着：图表包单独成仓库，它自己的 CI 跑 `pnpm e2e`，删它要连那边的工作流一起改，等用户定。分工是：

- **逻辑对不对**归单测（纯函数、契约、`react-dom/server` 渲染出的结构）。新写的行为先想能不能用单测证明。
- **流程走不走得通**归冒烟集：下面表里的每一条守一条用户流程，哪一步走不下去就红。
- **样子变没变**归 pixelgate（视觉回归，试点见 #2130）。浏览器测试里不读画布像素、不量颜色、不比截图。
- **改的功能真的能用**归作者自己：在真实浏览器里点一遍，贴截图（下一节）。

冒烟集（`e2e/impact.json` 的 `"*smoke*"` 就是全部 spec）：

| spec | 守的流程 |
|---|---|
| `journeys/j01-first-open.spec.ts`（4 条） | 应用启动出第一屏；一键连上模拟行情，图表、自选、市场深度有内容；新开的面板跟着联动组；第一次进工作区出工作区教程（跟着布局走、F6 进出、跳过后不再出、菜单里再看）；数据源只有 K 线时写明缺什么数据 |
| `journeys/j02-watchlist-chart.spec.ts` | 搜品种加进自选，点自选换图表的品种，换周期、换图型，叠对比品种 |
| `journeys/j03-indicators-drawings.spec.ts` | 加指标、画线，刷新后工作区里还在 |
| `journeys/j04-order-flow.spec.ts` | 订单流盯盘：磁带、足迹、市场深度跟着同一个品种 |
| `journeys/j05-alerts.spec.ts` | 建提醒、触发、看到通知 |
| `journeys/j08-trade-review.spec.ts` | 复盘一笔交易（另有一条 `test.fixme` 占位，等 #429 #992 #993 #994） |
| `journeys/j09-replay-training.spec.ts`（2 条） | 开回放、跳到某一天、在回放账户里下单；下单面板空态的「开始回放」 |
| `journeys/j12-multi-window.spec.ts` | 面板拆到新窗口，关掉再开工作区恢复 |
| `journeys/j13-news.spec.ts` | 新闻包经假新闻服务接上：新闻面板、K 线新闻标记与事件栏、区间事件、让 Agent 总结（盘后复盘的「当日事件」页签等 #2363） |
| `gate.spec.ts` | 开屏页交班（#2353）：没事打开就进上次的工作区；有待确认与收件箱未读时列交班清单，点一条进工作台并跳到对应面板；服务连不上才显示连接诊断 |
| `connect-from-empty.spec.ts` | 下单前的那一段：账户空态 → 连接窗口 → 填密钥 → 连上交易账户（对着本机的假 OKX） |
| `settings-window.spec.ts` | 设置窗口打得开、换页、关掉、记得上次那一页 |
| `appearance-paper.spec.ts` | 设置里切到浅色主题 Paper，整个应用变浅、看板格子的正文字对比度够 4.5:1，切回 Graphite 回到深色（#2734：票的判定命令要量颜色，是「不量颜色」的例外） |
| `template-library.spec.ts` | 模板库（#2723）：新建 › 从模板新建 › 浏览全部模板…，搜模板里的工具名、收藏后刷新还在「已收藏」、键盘 Enter 照它新建 |
| `watchlist-minicharts.spec.ts` | 自选的「图」一组（#2978）：分时与日 K 小图画出线与蜡烛（点数、计算后的涨跌色，换红涨绿跌跟着换），列头换纵轴与根数，悬停读数，非 A 股写「—」 |

**加不加新的。** 冒烟集不随功能长：新功能默认不加浏览器测试。只有新出现一条「走不通就等于产品不能用」的流程，才加一条或并进已有的流程，并在上表登记它守什么；总数保持在 10 条左右，超了先删再加。
不写的：单个控件的状态、设置项逐个点、像素与颜色、键盘走查、无障碍扫描。这些要么是单测的事，要么是 pixelgate 的事。

**怎么跑。**

```sh
pnpm test:e2e                                        # 整个冒烟集
pnpm test:e2e e2e/journeys/j02-watchlist-chart.spec.ts
pnpm test:journeys                                   # 只跑 journeys/，跑完打出流程完整度报告（#814）
```

- 冒烟集走完整界面：`playwright.config.ts` 起本机服务（`packages/service/src/standalone.ts`，测试车道，时间固定）和整个应用的打包产物预览（先 `scripts/e2e-build.mjs app` 打包，源码哈希没变就跳过，`E2E_REBUILD=1` 强制重打；#1678）。
  `E2E_DEV=1` 改连开发服务器，本地改一点跑一条时不必先打包。端口默认 5330 起连用三个，同一台机器上几个工作副本同时跑各设一个 `E2E_PORT`。
- 行情只走本机服务的测试车道（`e2e/lanes.ts`、`e2e/journeys/app.ts` 的 `lane` 夹具）：每条用例一条车道，自己的 token、时钟、自定义行情源和扩展运行器，不往存储里预先塞工作区，不连外网。配置、密钥与重新检测都跟随当前车道，即使同名也不读写主范围或其他车道。用 `installPack(lane, dir)` 把运行器装进当前车道。共用服务的引擎桥指向测试服务拒绝升级的地址，避免连接开发机正在运行的引擎。
- 只跑 1 倍缩放（`E2E_DPR` 可以另给）。CI 上 4 个 worker（`E2E_WORKERS` 可覆盖，起始值，#2366）、失败重试 1 次（重试后过的在报告里标 flaky）。
- `scripts/e2e.mjs` 仍按图表包、面板组、整个应用组三组分派（`scripts/e2e-route.mjs`、`e2e/app-specs.ts`），没有用例的组不跑。现在面板组没有用例，跑的是图表包和整个应用组。
- 面板测试台（`e2e/harness/`，`panel.html` 挂单个面板）不再有浏览器测试，留着给出截图和[组件工作台](component-workbench.md)单独打开一个面板。
- **不用固定等待（#1858）。** 不写 `page.waitForTimeout`（`pnpm lint:browser-practice` 查）：等状态用可重试断言（`expect(locator)`、`expect.poll`）、`waitForFunction`、`waitForResponse`。
  没有状态可等的才保留，并在上一行写 `// browser-practice-allow fixed-wait: <理由>`。

CI 怎么分片、怎么汇总报告见 [CI 的自托管 runner](ci-runner.md#浏览器测试固定分-4-片再汇总)。冒烟集一片就跑得完，分片数待基础设施的主人改（#2135 的 PR 里有建议）。

## Bombadil 随机探索

Linux 主机安装仓库依赖并启动 Docker 后，在根目录运行 `bash specs/ui/run.sh`。脚本用应用的测试构建，每个市场单独启动断网容器、工作台预览（5341）和模拟服务。Playwright 经界面连接模拟行情、开练习账户、选品种，刷新确认后，Bombadil 用全新浏览器接手。`specs/ui/properties.ts` 是三个市场共用的性质清单。

只跑一个入口用 `bash specs/ui/run.sh 004998`（A 股）、`SIM1`（永续）或 `SIM3`（现货）。每个入口探索 200 秒。每晚自动跑，同仓 PR 在 Actions 里手动选分支运行。结果不挡合并。失败时下载 `bombadil` 产物，或在本机 `test-results/bombadil.*` 下找记录。用 `pnpm exec bombadil browser inspect 路径.bin` 查看，用 `bash specs/ui/run.sh SIM1 /绝对路径/SIM1.bin` 重新开户并重放。实时模拟行情和随机生成的账户标识可能使重放偏离原路径。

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

  它把产物里 `changed` 与 `added` 的截图拷进 `baseline/visual-linux/`；逐张看过 `report/index.html` 再提交基线。
- **加一张截图**：在 `shell.visual.ts` 里照已有的写，`pixelgate.screenshot('<唯一的名字>')`；会随时间或版本变的文字用 `mask` 盖住。新加的在 CI 上第一次报 `added`，照上面批准。

## 前端自动检查

`pnpm sweep:panels` 把面板逐个打开（320×300、520×420、980×640），再喂超长、一行、空的数据，量出能自动认的毛病，归成根因，跟基线比。
有新问题、白屏或没测到，退出码非 0。结论在 `test-results/panel-sweep/report.md`，截图在同一个目录。

```bash
pnpm sweep:panels                       # 全部面板
pnpm sweep:panels orderTicket cn-auction   # 只查几个（目录里的种类，内置工具写工具编号）
pnpm sweep:panels --changed             # 只查改动影响到的
pnpm sweep:panels --checks axe,keyboard-walk dom   # 只跑几项检查
```

- **CI**（`.github/workflows/autocheck.yml`）：PR 查改动影响到的面板；每天在主线全量一次，改写带 `autocheck` 标签的那张票。
- **根因**：同一条规则、同一个组件、同一个样式类算一个。排不下、出界、压字算用它的那一层；对比度、名称、角色算画它的那个件，组件库的件写明在 KatanaUI 哪个文件。
- **基线**在 `autocheck-baseline` 分支，只由每天那次写，新基线是旧基线和这次结果的交集，只会变小。PR 里「基线和主线最近一次全量都没有」的才算新问题。
- **跳动**（`layout-shift`）看数据哪一帧到，会飘：至少两个尺寸都跳才当新问题，只在一个尺寸跳的列出来不拦；已经在清单里的面板换个地方跳也不算新的。
- **换环境**各看一遍（`e2e/sweep/env.ts`）：换成 Graphite、Paper 主题后字的对比度低于 3:1；每帧数据晚 3 秒时等的样子和到齐后的样子。断线再连要单独跑（`--checks reconnect`）。
  慢网和断线下量到的，规则名前面带 `slow-`、`reconnect-`。
- **PR 最多查 24 个面板**：实测整个运行约 9 分钟（编引擎约半分钟，其余是装依赖和查面板）。挑的是能盖住最多改动的一组，没轮到的由每天的全量查；主线还没有的新面板不占这个数。
  现在只当提示，不设成合并必过。
- **没测到算红**：打不开、白屏、某项检查一个对象都没查到、以前查得到的面板这次查不到。
  每天那次还核对 4 片都交齐、目录里的面板都有结果。没测全就不改基线分支，只更新票，所以会一直红到修好。
  确认是产品改了、那个面板本来就没有东西可查，就手动从 `autocheck-baseline` 的 `latest.json` 里 `coverage` 那项检查下删掉它。
- **误报**登记在 `scripts/sweep/false-positives.json`：`{ "key": "根因的 key", "reason": "为什么不是毛病", "panels": ["只对这几个面板"] }`。key 抄 `causes.json`；理由必填。
  对不上任何问题的登记，每天那次会报红，删掉它。
- **加一项检查**：在 `e2e/sweep/` 写，配一个故意弄坏会红的样例（`scripts/panel-sweep-*.test.ts`），记下查了几个对象；一个都没查到记 `not-measured`。
  新检查第一次跑时把现有问题记进基线，以后同样只减。
- 自动点按钮时跳过下单、平仓、撤单、急停（`e2e/sweep/sweep-safety.ts`）。
- 基线是在 CI 的 Playwright 镜像里量的。字体不同，别的系统上压字、出界会多出或少掉几处；以 CI 为准。

## 改了界面：自己点一遍，贴截图

**规矩（用户 2026-11-17 定）。** 改了界面的 PR，作者（人或 AI）要亲手在真实浏览器里把自己改的功能点一遍，把点过之后的截图贴进 PR。

- **为什么。** 这条是为了逼作者真的去点：点了，问题就会暴露。截图是「点过」的证明，不是拿来比对对不对的；对不对的回归由 pixelgate 和冒烟集负责。
- **截什么。** 截图上要看得到改的那个功能处在被操作之后的状态：菜单是开着的、对话框里填了值、拖过的线在新位置、报错的提示出来了。只截首页、只截没动过的界面不算。
- **怎么来。** 必须是真实浏览器里跑出来的（`pnpm dev:all` 起界面和本机服务，用 agent-browser 或自己的浏览器，见下一节），不是设计稿、不是拼的图。
- **标 commit。** 每张截图标明是在哪个提交上截的（完整或 7 位以上的 SHA）。截完又改了代码，重新点、重新截。
- **抽查。** 维护者会随机抽查，照着截图自己点一遍。敷衍的截图（没操作、对不上 SHA、看不出改了什么）整个 PR 打回。
- **脚本。** 帮着产出证据的脚本可以写（起服务、开页面、走到某个状态、截图）。替人看结果的脚本不再写：不为一次改动新写一套断言来代替自己看。
- 没改界面的 PR（纯逻辑、文档、CI）不用贴。

## 工作区组件白板

在 Vite+ 开发服务打开 `/design/account-board/`。首屏是一张可连续操作的交易白板，
`?solo=journey` 按浏览器大小看。它从本机行情服务订阅币安 BTC、ETH 永续的公开逐笔。
SIM-A 从空仓开始，只在当前画板内撮合，刷新会重置账户、自选、下单数量记忆和复盘。
图上右键选价后先核对限价草稿与当前委托，切品种时核对盘口、图表和票据是否一起改变。
成交后可拖动保护线，或用仓位行设置止盈止损。平仓后点「最近平仓」核对成交、费用与盈亏，
从「交易复盘」进入列表也应能打开同一笔。按 Esc 返回原来的交易台。

`?group=工作台预览` 展示 RPS、多股分时、回放、改键、通知渠道和 AI 输出。
顶部可分组放大，也可用 `?solo=next-replay` 单独看回放。入口在 `design/account-board/workspace-previews.ts`。
这些用例使用固定示例，改键只在画板内生效，通知渠道不保存、不发送。请勿输入真实密钥。

`?group=OpenMarket 布局` 用现有图表、账户、订单簿和下单面板做三列对照。行情来自公开数据源，
账户和撮合留在白板内。原十二项在 `?group=组件预览`，交易面板对照在 `?group=交易面板对照`。
可用 `?solo=wave-report` 单独看回测报告。品种切换与笔记在同一页联动，刷新页面后还原，不写入工作台。

原十二项画板位置和用例入口在 `design/account-board/wave.ts`。升级组件库时按锁文件同步 Gallery，
运行 `node scripts/sync-board-gallery.mjs <KatanaUI 的 Git 工作树>`，再用
`pnpm exec vp test run scripts/account-board`
检查原件渲染、分组和版本。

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

交付证据用 `pnpm evidence:capture`。它调用已安装的 design-pipeline（默认 `~/.agents/skills/design-pipeline`，可用 `DESIGN_PIPELINE_HOME` 指向其他安装目录），传入项目的 agent-browser、Playwright 和 Chromium。用同一浏览器会话流式记录 Chrome DevTools 性能时间线，随后执行 `evidence check --require-files`。任一步不完整就返回失败。需要支持 `--ready-selector` 的版本（XartLab/design-pipeline#558）。

有后台轮询的页面用 `--ready-selector` 指向真实数据出现后才可见的结果。按要验的流程选，别用页面外壳。普通静态页面可省略，沿用网络空闲判断。需要先连接的，先在同一来源用 agent-browser 连上，再用 `state save` 保存状态；状态文件只放在私有草稿目录。示例以已连接的 A 股复盘成交额榜为准，替换实际工作区 URL 和状态路径：

```bash
pnpm evidence:capture --url "$WORKSPACE_URL" --agent-browser-state "$SCRATCH/state.json" \
  --ready-selector '[data-tile=active] .k-grid-row' --output-root "$SCRATCH/evidence/board" --width 1000 --height 900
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

## 首屏体积

`pnpm build` 之后跑 `pnpm lint:first-screen`：把 `dist/index.html` 静态引的全部 js 与 css 压缩后加起来，和 `scripts/first-screen-budget.json` 的上限比，超了就红，并列出最大的 5 个文件。上限的依据写在那个文件里；目标是 1 MB 以内，每降一步收紧一步。新面板的主体用 `lazyBody`，对话框用 `lazyDialog`（`src/panels/kit/lazy-body.ts`），大依赖用 `import()`，别在 `spec.tsx` 里静态引。文件里有 `ratchetGzipBytes` 时按它卡（还没降到目标，只许降不许涨；降到 `maxGzipBytes` 以内后删掉它）。这一项在合并前的全套门禁里（`merge:batch` 与 CI 在 `pnpm build` 之后跑），不在 `test:quick` 里（要先构建）。

## 形式化规格（TLA+）

`specs/<名字>/` 放 TLA+ 规格，`pnpm lint:specs` 用 `tla-ts`（不要 Java）跑，一秒内出结果，已并进 `pnpm test`。每份规格两个配置：`<名字>.ok.cfg` 必须无错；`<名字>.bad.cfg` 去掉守卫，必须找到反例，证明检查器看得见那个已知的坑。规格和代码靠一条测试对齐（`scripts/order-reports-spec.test.ts`：状态集合、终态判定），代码里的枚举变了这条会红。现有一份：`order-reports`，交易所回报乱序到达时台账里订单状态与成交量只许往前走（`state-machines.md` T3；守卫在 `packages/execution/src/venue-reports.ts`）。只给关系到钱的状态机写规格，界面不写。

