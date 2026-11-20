# 测试

- **先补测试再改行为。** 交付前 `pnpm test`、`pnpm typecheck`、`pnpm build` 都要过；动了界面、图表或启动与连接的路径再跑 `pnpm test:e2e`（只有冒烟集，见下），改了界面还要自己点一遍、贴截图。
- **开发中用快门禁 `pnpm test:quick`**（`scripts/test-quick.mjs`，#1008）：取相对 `origin/main` 的改动（含未提交与未跟踪），只对改动文件跑 `vp check`，
  跑便宜的结构检查，再用 `vp test related` 只跑 import 图上碰得到改动的单测，每项打印耗时；没有改动就只跑全仓库的 `vp check`。
  不跑 knip、文档链接、许可证、内部名、国际化、包打包。**推送前仍要跑一次全量 `pnpm test`**，CI 也跑全量。
  `TEST_QUICK_BASE=HEAD pnpm test:quick` 把基准换成 HEAD（只看还没提交的改动）。
- **单测的隔离**：`vite.config.ts` 的 `test.projects` 分两个 project。`shared` 不隔离（同一 worker 里的文件共用已求值的模块，全量约省三分之一时间），
  `isolated` 每个文件一个全新环境。依赖全局单例、`vi.mock` 状态或端口的测试放进 `ISOLATED` 列表；新测试若在 `shared` 里被别的文件带红，把它加进去，别靠放宽断言。
- **结构检查**（`pnpm lint:structure`，`pnpm test` 会先跑）：命名、组件文件与组件同名、依赖方向。规则改动要单独提交、写明理由。
- **单元测试**（Vitest，Node）：面板契约（设置、列、工具条、模板）、工作区模型、控制器、Agent 接口、市场包解析都直接测；
  组件用 `react-dom/server` 渲染成字符串测结构（例：`src/ui/Toggle.test.tsx`）。
- **图表的浏览器测试**见 [图表的测试](../../packages/chart/docs/contributing/testing.md)（图表包能单独成仓库，有自己的 CI，这一层暂时没动，见下）。
- **测试要能分辨对错**：新加的测试临时把对应功能关掉，确认它会失败。
- **测试数据**用模拟市场并固定时间（K 线、逐笔、盘口都是时间的纯函数），不依赖网络；产品里不画任何样本数据，前端也没有内置的模拟行情（#324 PR5 删了进程内那套）。
  纯逻辑的单测直接调 `@katanaview/market/sim` 的纯函数（`createSimFeed`、`loadSimDirectory`，时钟可注入）；
  要经「数据源」这一层的单测（解析品种、回放、告警监视……）用 `src/connections/test-service.ts`：它用 `@katanaview/market/wire` 的内存传输把一个服务端和前端的链路接起来，
  数据源清单来自 sim 包的纯函数，全局的服务数据源单例用 `vi.mock('../connections/service-sources', …)` 换成接在这条链路上的实例（例：`src/workspace/store.test.ts`）。
  不要再起一套进程内的假 Datafeed。冒烟集一律经本机服务的测试车道收行情（下面「浏览器测试：只留冒烟集」）。
- **真的验证过才说做完**：界面改动要在浏览器里跑一遍（`pnpm dev:all` 起界面和本机服务，打开它打印的界面地址，
  连上「模拟行情」、选品种、看图；纯 `build` + `vp preview` 的页面没有服务，见下），看过截图（给自己看的，不进仓库）、控制台与网络没有报错、axe 没有新违规，才算完成；不能只凭单测通过就说界面没问题。

## 浏览器测试：只留冒烟集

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
| `journeys/j01-first-open.spec.ts`（3 条） | 应用启动出第一屏；一键连上模拟行情，图表、自选、市场深度有内容；新开的面板跟着联动组；数据源只有 K 线时写明缺什么数据 |
| `journeys/j02-watchlist-chart.spec.ts` | 搜品种加进自选，点自选换图表的品种，换周期、换图型，叠对比品种 |
| `journeys/j03-indicators-drawings.spec.ts` | 加指标、画线，刷新后工作区里还在 |
| `journeys/j04-order-flow.spec.ts` | 订单流盯盘：磁带、足迹、市场深度跟着同一个品种 |
| `journeys/j05-alerts.spec.ts` | 建提醒、触发、看到通知 |
| `journeys/j08-trade-review.spec.ts` | 复盘一笔交易（另有一条 `test.fixme` 占位，等 #429 #992 #993 #994） |
| `journeys/j09-replay-training.spec.ts`（2 条） | 开回放、跳到某一天、在回放账户里下单；下单面板空态的「开始回放」 |
| `journeys/j12-multi-window.spec.ts` | 面板拆到新窗口，关掉再开工作区恢复 |
| `connect-from-empty.spec.ts` | 下单前的那一段：账户空态 → 连接窗口 → 填密钥 → 连上交易账户（对着本机的假 OKX） |
| `settings-window.spec.ts` | 设置窗口打得开、换页、关掉、记得上次那一页 |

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
- 行情只走本机服务的测试车道（`e2e/lanes.ts`、`e2e/journeys/app.ts` 的 `lane` 夹具）：每条用例一条车道，自己的 token 与时钟，不往存储里预先塞工作区，不连外网。
- 只跑 1 倍缩放（`E2E_DPR` 可以另给）。CI 上 8 个 worker、失败重试 1 次（重试后过的在报告里标 flaky）。
- `scripts/e2e.mjs` 仍按图表包、面板组、整个应用组三组分派（`scripts/e2e-route.mjs`、`e2e/app-specs.ts`），没有用例的组不跑。现在面板组没有用例，跑的是图表包和整个应用组。
- 面板测试台（`e2e/harness/`，`panel.html` 挂单个面板）留着没删：它不再有浏览器测试，但出截图时可以用它单独打开一个面板。要不要删另议。
- **不用固定等待（#1858）。** 不写 `page.waitForTimeout`（`pnpm lint:browser-practice` 查）：等状态用可重试断言（`expect(locator)`、`expect.poll`）、`waitForFunction`、`waitForResponse`。
  没有状态可等的才保留，并在上一行写 `// browser-practice-allow fixed-wait: <理由>`。

CI 怎么分片、怎么汇总报告见 [CI 的自托管 runner](ci-runner.md#浏览器测试固定分-4-片再汇总)。冒烟集一片就跑得完，分片数待基础设施的主人改（#2135 的 PR 里有建议）。

## 改了界面：自己点一遍，贴截图

**规矩（用户 2026-11-17 定）。** 改了界面的 PR，作者（人或 AI）要亲手在真实浏览器里把自己改的功能点一遍，把点过之后的截图贴进 PR。

- **为什么。** 这条是为了逼作者真的去点：点了，问题就会暴露。截图是「点过」的证明，不是拿来比对对不对的；对不对的回归由 pixelgate 和冒烟集负责。
- **截什么。** 截图上要看得到改的那个功能处在被操作之后的状态：菜单是开着的、对话框里填了值、拖过的线在新位置、报错的提示出来了。只截首页、只截没动过的界面不算。
- **怎么来。** 必须是真实浏览器里跑出来的（`pnpm dev:all` 起界面和本机服务，用 agent-browser 或自己的浏览器，见下一节），不是设计稿、不是拼的图。
- **标 commit。** 每张截图标明是在哪个提交上截的（完整或 7 位以上的 SHA）。截完又改了代码，重新点、重新截。
- **抽查。** 维护者会随机抽查，照着截图自己点一遍。敷衍的截图（没操作、对不上 SHA、看不出改了什么）整个 PR 打回。
- **脚本。** 帮着产出证据的脚本可以写（起服务、开页面、走到某个状态、截图）。替人看结果的脚本不再写：不为一次改动新写一套断言来代替自己看。
- 没改界面的 PR（纯逻辑、文档、CI）不用贴。

## pnpm verify：起、查、跑、留证据、收尾

验证用的几个原语做成了仓库里的命令（#2200，`scripts/verify/`；技能 `verify-katanaview` 讲怎么用）。目的：任何 Agent 或人一条命令把工作台起起来、确认环境对、照功能地图走真实用户路径、留下可复查的证据、收干净。

```sh
pnpm verify doctor [--fix]            # 环境对不对：只读，10 秒内，红了写怎么修
pnpm verify launch --lane             # 测试车道（时间固定、数据固定）+ 打包产物预览，后台起，打印就绪后返回
pnpm verify drive ashare-board        # 在车道上跑一条旅程，出证据包
pnpm verify evidence ashare-board --pr 123   # 本地打印将要推的路径与评论正文（默认 --dry-run）
pnpm verify cleanup                   # 关自己起的进程，清自己的状态
pnpm verify map                       # 功能地图 × 对齐表
```

- **doctor** 查 Node 与 pnpm、依赖（含 KatanaUI 的提交号）、Playwright 要的浏览器版本（读 `playwright-core` 的 `browsers.json`，不写死）与能不能起、agent-browser、端口、界面语言、`/tmp` 里上次留下的状态。
  Playwright 要的浏览器版本与装的不一致时（云端镜像预装的 chromium 版本比仓库的 Playwright 新），`--fix` 只建软链到已装的版本，不下载、不改系统别的东西。
- **launch** 默认起开发入口（`dev:all`，模拟行情会动，探索用）；`--lane` 起测试车道的本机服务和整个应用的打包产物预览，命令与环境变量同 `playwright.config.ts`（共用 `e2e/lane-stack.ts`），换前换后比数、跑旅程用它。
  端口从 5330 起连用三个，被占就整体往后挪，也可以设 `E2E_PORT`。进程与端口记在状态文件里，已经起着一套就拒绝再起。
- **drive** 跑 `e2e/journeys/<名字>.journey.ts`（只给 verify 用，不进冒烟集）或冒烟集里的 `jNN-*.spec.ts`，配置 `scripts/verify/playwright.config.ts`，连已经起好的车道。验收用 Playwright 旅程，探索用 agent-browser，不再写第三套浏览器驱动。
  旅程用 `e2e/journeys/verify-kit.ts` 的 `journeyStep`（一步一张截图）与 `expect(定位, '中文说明')`（说明成为这条断言的名字）。
- **证据包** 在仓库根的 `.verify/<短提交>-<旅程>/`（已在 `.gitignore`，环境变量 `KATANA_VERIFY_OUT` 可换位置）：`manifest.json`（提交、旅程、每步与每条断言的结果与用时、看到的数、待办、页面异常与控制台与 4xx/5xx、总用时）、每步截图、`terminal.txt`。
  **一分钟规矩**：单条旅程超过 60 秒，manifest 里 `overBudget: true`；doctor、map 超过 10 秒同样算 bug。
- **evidence** 默认只在本地打印；`--push` 才把包提交到当前分支的 `.github/pr-assets/<PR 号>/` 下、推上去并贴评论。截图默认不带账号（车道里没有登录态）。
- **cleanup** 默认关进程（含走查的后台浏览器）并只删这次 launch 自己建的临时目录（状态文件里记着，别的线程留下的 `/tmp/katana-e2e-*` 不碰）；`--keep` 只关进程；`--all` 另清 `/tmp` 里共用的本机服务状态，别的线程的服务还在跑就拒绝。
- **map** 读 `.claude/skills/verify-katanaview/features/*.md` 文首的 frontmatter（`id`、`entry`、`journey`、`parity`），列出功能地图几条、各有没有可跑的旅程，以及对齐表里状态「有」的行挂了旅程的有几条，其余是「未验证」。`parity` 只挂旅程真的断言了的行。

### 四层验证：像用户一样测（#2206、#2207）

旅程只证明「功能在、有数」。好不好用、好不好看靠另外两层，三个命令都写证据包，都在 `launch --lane` 起好的车道上跑（数据固定）：

```sh
pnpm verify walk fupanba-strongest-theme start   # 用户走查：受限驱动，只看屏幕；后面接 click x y / type / press / scroll / wait / note / done
pnpm verify look cn-live [--at 时刻]              # 量样子：可见数据格、字号、对比度、截断、空白、行高、数字列、系统外颜色，<60 秒
pnpm verify report [包…]                          # 汇成 Markdown 与一页 HTML，<10 秒
```

| 层 | 问什么 | 谁、怎么做 |
| --- | --- | --- |
| 1 功能旅程 | 功能在不在、数对不对 | `drive`，Playwright，机器 |
| 2 任务走查 | 用户能不能完成他要做的事、卡在哪 | `walk`，Sonnet（high）当用户，只给目标、只看截图、点坐标 |
| 3 样子评审 | 看起来对不对、像不像专业工具 | `look` 量指标（机器）；Opus（medium）照 `rubric/look.md` 打分 |
| 4 视觉回归 | 定下来的样子有没有被改坏 | pixelgate（试点 #2130） |

- **walk 的「受限」是工具层面的。** 走查者能做的只有 `shot`、`click x y`、`type`、`press`、`scroll`、`wait`、`note`、`done`（和结束后的 `sus`）；没有选择器、eval、snapshot、DOM 读取，`eval` 这类动作直接被拒（`scripts/verify/walk-core.mjs` 的白名单，有单测）。
  浏览器会话在后台进程里（`walk-daemon.mjs`），跨多次 Bash 调用接着走；用 Playwright 起而不是 agent-browser，是因为整个应用连车道要靠 `addInitScript` 交地址，agent-browser 的普通浏览器连不上（#2206 第一轮 8 张卡全卡在「没有数据」）。
  每个动作自动截图、写进 `.verify/<短提交>-walk-<卡>/manifest.json`（序号、动作、坐标、想法、耗时、截图）；超过卡里的步数或分钟，下一个动作自动判失败。
- **任务卡**在 `.claude/skills/verify-katanaview/tasks/`，frontmatter 有 `goal`（走查开始时打印的用户的话）、`success`（成功标准，不给走查者看，评审核对结论用）、`budget`（`步数 / 分钟`）、`at`、`board`、`features`；车道时刻默认 2026-09-30 15:30 北京时间（交易日刚收盘；真实时钟碰上周末时模拟数据是空的）。
- **look 的对比度是自己按 WCAG 公式算的，不是 axe**：仓库没有 axe-core 依赖，这条命令不加新依赖。设计系统外的颜色对照 `@katana-ui/tokens` 的 `tokens.json` 与 `tokens.css`（三个主题与 A 股涨跌色的并集，宽松）。
- 参照图（复盘吧、TradingView、OpenBB）只放本机 `.verify/refs/<看板>/`，不上传、不提交；`report` 的并排图清单列出放了没有。
- 评分表在 `.claude/skills/verify-katanaview/rubric/`：`walk.md`（记录格式、卡点写法、SUS 十题）、`look.md`（五条设计原则的 1 / 3 / 5 分锚点与用户点名的不满）。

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
