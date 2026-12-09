# KatanaConsole Agent 指南

给参与 KatanaConsole 开发的 AI Agent（Claude Code、Codex 等）的工作指南：怎么理解需求、动手、测试、验证、防回退。
文中「用户」指指挥这次工作的人。结构照 Vela 的 Agent Guide。

KatanaConsole 是 KATANAview 的前端（KATANAview 是 OpenAlice 的交易面板）。它的很多行为是看得见、跑起来才知道的：
只读代码确认不了，必须在浏览器里跑。下面的方法都围绕这一点。文档入口是 [docs/index.md](docs/index.md)。

---

## 开工前

1. **草稿目录。** 临时数据、笔记、一次性脚本、截图放在仓库根目录的 `.scratchpad/`（已在 `.gitignore` 里）。它只属于你自己，
   仓库里的代码、测试、文档都不许引用它。
2. **浏览器。** 先确认能驱动真实浏览器：`node node_modules/agent-browser/bin/agent-browser.js --version` 能跑、有 Chrome 或 Chromium。
   界面和图表的大部分行为只有在浏览器里才能真验证；做不到时也能干活，但要先告诉用户：这次的验证弱，可能漏问题。
3. **范围。** 只改这个仓库。读邻近的代码可以；改别的仓库要用户明确同意。
4. **先读。** 这件事的 issue 与相关 PR（上下文都在那里）、[docs/product/README.md](docs/product/README.md)（产品设计：要做什么、为什么，以它为准；没定的在它最后的「待定」，别当成已定去做）、
   [docs/index.md](docs/index.md) 的阅读路线、[decisions.md](docs/decisions.md) 里相关的决定、要动的那层的文档。
5. **用户提新想法、新的参照产品，或问「还缺什么」时，先查再答。** 搜一遍票，看跟踪单 #2031（清单、寄存处、等用户定的）与
   [补全计划](docs/product/completion-plan.md)（12 条流程、「12/12 之前不再加参照产品」），一行答完：有没有票、在哪张、排第几；没有的往 #2031 的寄存处记一行。
   不新开对照表、不另立方向、不展开成规格，除非用户明说改方向。来由：2026-11-30 同一个问题第三次被从头回答（11-09、11-15 各做过一次），
   当天还新加了两张对照表、另立了一个方向，都没先读这两份。

## 回答风格

跟用户说中文。先说结论，再说依据；句子短、具体；只说做了什么、看到什么，不复述过程。

## 组件库已搬出（2026-11-14 用户定）

设计系统（token、组件、文档站）的源头改成独立仓库 **XartLab/KatanaUI**（包名 `@katana-ui/react`、`@katana-ui/tokens`），方案见 XartLab/KatanaUI#2。
- `packages/ui` 与 `design/tokens.json` 已删：新的组件、token、文档站改动一律去 KatanaUI 做，这里只改应用自己的适配层（`src/ui/`）。
- 本仓库按 git 依赖 KatanaUI（根目录 `package.json` 的 `@katana-ui/react`、`@katana-ui/tokens`，两条写同一个版本，升级时一起改）；画布与测试读 token 走 `@katana-ui/tokens/tokens.json` 与 `tokens.css`。
- **按批升，认标签（2026-11-21 用户定，《人月神话》：团队之间的接口按版本走）。** KatanaUI 一批改动合完打一个标签 `vX.Y.Z`，本仓库只升到标签，一批升一次，不为单个组件 PR 升。本仓库的 PR 被 KatanaUI 一处修复卡住时，可以先升到那个提交号，下一批打标签时换回标签。升级用 `pnpm bump:katanaui <标签或提交号>`（#2234，落地前照它的做法手改并先复算核对）。
- 切换之前开着、碰了 `packages/ui` 的 PR：组件库那部分用 `git format-patch --relative=packages/ui` 加 `git am --directory=packages/react` 搬到 KatanaUI，应用那部分留在这边。

## 产品底线

- 功能以 ATAS 为底账；TradingView / OpenMarket 是功能设计与交互的参照（有哪些功能、交互怎么走），不是必须遵守的样子：
  能做得比它好就用我们的方案（decisions.md 2026-10-26）。怎么实现，以及两者都没有的 KATANA 自有部分（如指标运行时、白板推演，#319），要我们自己想清楚怎么做，先调研再定。
- 外观与手感以组件卡与设计稿为准，不为对齐而照抄：**盯**的模块（面板壳、自选、盘口梯、下单面板、状态栏与命令行、通用表格皮）与 KATANA 自有件（StatusLED、LCD 读数、点阵、角括号、滑块、勾选）先做；
  还没有卡的**操作**基础件（按钮、输入、数字框、下拉、分段、开关、菜单、对话框、提示、工具条、标签页）暂时照 OpenMarket 实测样式（尺寸、圆角、白色透明度层级、阴影），有更好的方案就换并记决定（decisions.md 2026-10-26）
  （[`design/katana-console/project/components/`](design/katana-console/project/components)，设计稿存档，游戏感与签名元素见同目录的 `gamefeel.md`、`signature.md`）。皮肤都在 `src/ui/ui.css`，颜色落到 `@katana-ui/tokens` 生成的 token。
- 「对齐 TradingView」指功能、组件与图表功能，不是照搬它的动效；动效我们自己做（菜单从触发处轻升、对话框升起、弹簧滑移）。
  不做「减少动态效果」功能，也不跟系统的 `prefers-reduced-motion`。
- 不画假数据：没有连接就显示空态（未选品种 / 未连接 / 未实装），不放样本 K 线、样本盘口、演示品种。开发与测试用本机服务的模拟行情源（`pnpm dev:all`），
  前端自己不带任何数据源，正式构建里没有模拟（决策记录 0009、0020）。唯一例外是训练场 demo（`public/training/`）：自成一页、行情在页内合成、
  常驻「合成行情」标识，不建账户、不碰 Gateway 与台账；工作台里仍然没有（0009 的 2026-10-19 修订）。
- 面板的任何修改都走 `controller.panelAction`（界面与 `window.katana` 共用），不另开旁路。
- 下单入口将来必须经过唯一 Execution Gateway 与全局交易锁；面板不得直连券商或 mock broker。fixture、模拟、回放、实盘账户不得混为一个模式。
- 模型 / Agent（AI 助手）输出只能作为带来源的建议，人工接受后才生效。下单策略（自动下单程序）不是 Agent：照 ATAS 的图表策略，在账户风控和策略额度内自动执行，见产品稿「下单策略」。
- 不提交 TradingView 受许可限制的 vendor bundle。
- 不保留兼容层：存档版本变了就直接换，不写迁移。

这些底线的来由见 [架构决策记录](docs/architecture/adr/README.md)。

---

## 工作循环

不是一行的小改动，都照这个走：

1. **先读再动。** 复述目标，然后读这次真正要碰的代码、它所在那层的规则（`.dependency-cruiser.cjs`）和文档，不凭印象。
   这一步的产出是：改动放在哪一层、真正要做的决定是什么。
2. **先查参考，先对齐方向。** 先看参考产品怎么做（商业产品（TradingView、ATAS、OpenMarket、Vela）只读、量、记出处，不抄代码；许可证与 AGPL-3.0 兼容的开源项目（MIT、ISC、BSD、Apache-2.0、MPL-2.0、GPL-3.0、AGPL-3.0）能直接用库就用库，能照搬实现就照搬，文件头写出处与许可证，并记进 `THIRD_PARTY_NOTICES.md`；见 [工作流程](docs/contributing/workflow.md#先定规范再写代码)），形成看法，带着明确的建议问用户；明显的选择
   自己定并说出来。在动手前问，不在做到一半问。**不要没对齐就连做几个版本的样机。**
   **派模块前先给用户一张「对齐卡」（2026-11-27 用户定：「GitHub 还有我们参考都是现成的，我们不能先对齐思路再做吗」）**：十行以内，写清搬哪个现成实现（仓库、文件、许可证；TSP 是 MIT，克隆到本地直接读源码，不凭对齐表的描述重想）、我们改哪里和为什么、这个市场特有的功能（如 A 股的涨停、封单、T+1、龙虎榜，现成的通用实现里没有的，照市场单列，不砍）、要用户定的一两件事。用户同日补充：「很多都是现成的，拿过来用我们的方式表达，但针对特定市场得有特定功能」。用户点头再派 worker；派活提示词里写明照哪几个文件搬。
3. **把有风险的部分先单独落地。** 要先重构能用的代码、再在上面加新东西时，重构单独过门禁、单独提交。
4. **在对的那层做最小的正确改动。** 照周围代码的风格；附近已有的逻辑就扩展它，不复制一份。
5. **过门禁**（见下）。
6. **在真实运行环境里证明**（见「测试与验证」）。
7. **找根因；不信顺利的路径，包括你自己的产出。** 修 bug 前先证明原因（抓现场、打日志、复现）；把自己写的东西当成别人写的来挑错。

---

## 人机协作（4D）

照 Anthropic AI Fluency 的 4D 框架（Delegation、Description、Discernment、Diligence）分工。来由见 [decisions.md](docs/decisions.md)。

- **委派（Delegation）。**
  - **用户定：** 方向、外观、取舍、要不要做、做到哪。
  - **主会话做：** 设计、审代码、合并。
  - **子代理做：**
    - 写代码、修 bug、全面的工程活派 **Sonnet**，推理档 high；
    - 繁重、要判断的活（写规格、规划、终审、安全审）派 **Opus**，推理档 medium；
    - 调研派 **Haiku**，推理档 high（快、便宜，是好的调研者）；
    - 评审只用 Sonnet 与 Opus，**Haiku 不当评审**；不用最高推理档（多数时候会过度推理，又慢又贵）。2026-11-21 用户定，见 [decisions.md](docs/decisions.md)。
  - **只有人能做：** 改产品方向、推翻已记下的决定、动交易底线、删数据。
- **描述（Description）。**
  - 每件事先写成 issue（目标、参考出处、要定的、验收）。
  - 派给子代理的提示词照 [任务提示词模板](docs/agents/task-prompts.md) 写，不每次从头写。
  - 讲清：做什么、读什么、哪些已定、硬约束、门禁、怎么交报告。
- **判断（Discernment）。** 不信顺利的路径，包括子代理的报告：
  - **产出：** 门禁全过，每个功能有正面证明。
  - **过程：** 看 diff，不只看报告。子代理说「验证过」的，主会话至少抽查一项。
  - **独立审：** 看得见的功能，由一个没写这份代码的 Claude 审 diff 与作者贴的截图再合，不等用户点。改了界面的 PR，作者要亲手在真实浏览器里把改的功能点一遍，贴点过之后的截图（看得到功能被操作后的状态，不能只截首页；标 commit SHA）。截图是「点过」的证明，不用来比对对错，维护者随机抽查（2026-11-17 用户定，取代 2026-10-28 的「不贴截图」，见 [工作流程](docs/contributing/workflow.md#独立审)、[测试](docs/contributing/testing.md#改了界面自己点一遍贴截图)）。组件库（`packages/ui`、`src/ui/`、展示页）的改动例外：门禁过了就合，不要独立审（2026-11-14 用户定，见 [decisions.md](docs/decisions.md)）。
- **尽责（Diligence）。**
  - 提交与 PR 写明 AI 参与：署名行和 Claude Code 脚注。
  - 出处与读取日期写进注释，读不到的标「待核对」，不编。
  - 阈值、限额、超时、比例这类数字要有依据（实测、出处、推导、用户配置，或「待定」加开着的测量票），写在注释或票的实现决定里；「要有这道闸」的出处不算数字的出处。缺依据的，独立审判需修改（2026-11-01 用户定，细则见 Agentskills `katana-tickets` 2.1 第 8 条）。
  - 门禁没全过不合。CI 跑不了时按本地门禁合，并在 PR 里写明。
  - 用户确认的决定记进 `decisions.md`。

---

## 门禁

改动要以下几项**一起**通过才算完成，每项拦一类问题：

- `pnpm test`：格式与代码检查（`vp check`：Oxfmt + Oxlint，有一条提示就不过）、结构检查（ls-lint 查命名、`scripts/check-components.mjs` 查组件文件、dependency-cruiser 查依赖方向）、
  文档链接检查、死代码检查（knip：没人用的文件、导出、依赖）、浏览器测试写法检查（固定等待、一次性读、按位置定位，旧账只许减，见 [设置](docs/contributing/setup.md)）、全部单测。结构检查失败是真的设计违规，不是格式小事。
- `pnpm typecheck`：类型对得上。
- `pnpm build`：还能打包。
- `pnpm test:e2e`：动了界面、图表或启动与连接的路径时跑（图表包的浏览器测试 + `e2e/` 的冒烟集；2026-11-17 起 `e2e/` 只留 10 条左右关键流程，见 [测试](docs/contributing/testing.md#浏览器测试只留冒烟集)）。面板与整个应用的浏览器测试默认跑在打包产物上（先打包一次、源码没变就跳过，再 `vp preview` 给页面）；
  本地改一点跑一个 spec 时设 `E2E_DEV=1` 连开发服务器，免得先打包（#1678）。
  不比截图基线（2026-10-28 用户定）。`e2e/` 的冒烟集只管流程走不走得通，不读画布像素；样子变没变交给 pixelgate（视觉回归，试点 #2130；2026-11-17 用户定）。

开发中改一点跑一点用 `pnpm test:quick`（约一分钟内）：只查相对 `origin/main` 的改动文件的 `vp check`、便宜的结构检查、与改动相关的单测（`vitest related`），
不跑 knip、文档链接、许可证、内部名、国际化、包打包。它就是每个 PR 推送前的单测门禁；全量 `pnpm test` 留给整批合并前的 `pnpm merge:batch`，CI 也跑全量。
相关单测有预算（#2232）：先只列不跑，相关测试文件超过 `QUICK_TEST_FILE_BUDGET`（100）个的改动文件（经总出口导出的枢纽文件，如 `packages/market/src/wire/dataset.ts`，`vitest related` 会找出约 340 个）只跑它同目录与同名的测试，
汇总里标「部分（超预算）」而不是「通过」；其余改动文件照旧跑各自的全部相关测试。`TEST_QUICK_BUDGET=<n>` 覆盖预算，`0` 表示不设预算（全跑）。「部分」不等于跑全了，枢纽文件的全量留给 `pnpm merge:batch` 与 CI。

**每个 PR 轻，整批合并前重（用户 2026-11-07 定，取代 2026-10-26 的三档）。** 2 核机器上全套一次约 35 分钟；2026-11-06 一晚合 10 个 PR，大半时间在等门禁。

1. **边改边跑**：只跑改到的那块的单测（`pnpm exec vp test run <目录>`，几秒），或 `pnpm test:quick`。
2. **推送前（每个 PR）**：`pnpm test:quick` 与 `pnpm typecheck`。动了界面：自己在真实浏览器里点一遍、截图贴进 PR，再跑一次冒烟集（`pnpm test:e2e`，`dpr-1`）；动了图表包，跑图表包自己的浏览器测试。改遍全仓库的重构（相关单测基本是全部）跑一次全量 `pnpm test`。
3. **整批合并前**：`pnpm merge:batch <PR号...>` 在合出来的结果上跑一次全套（`pnpm test`、`pnpm typecheck`、`pnpm build` 与受影响的 e2e），红了它自己二分找出是哪个 PR。只有这一次跑全套。
4. **只改了文案**（翻译 `.po`、文档、更新记录片段、PR 正文）：只跑管它的那一项（`pnpm lint:i18n`、`pnpm lint:docs`）。

PR 里写清跑了哪几项、在哪个提交上跑的。门禁红了先在 main 上跑那条测试，确认不是 main 本身就红，再去二分（2026-11-07：main 自 #1586 起主菜单的 e2e 就是红的，白二分了一小时）。

CI 跑同样的几项。少过一项都不算完成。

**技能回执（k-atana#2781，2026-12-09）。** 改了界面代码的 PR，正文要有点过之后的截图加提交号；改了 `src/panels/` 下的 `.tsx`，要有 `break-ui:` 一行；新增动效代码，要有 `review-animations: Approve`。写不适用就写 `不适用: <理由>`。缺了 CI 的 DCO 任务里的「Skill receipts」一步变红（`scripts/ci/check-skill-receipts.mjs`），错误信息写明怎么补；补完正文重跑即可。机器人作者、`docs:`/`chore:`/`test:`/`ci:`/`batch:` 标题与 2026-12-10 之前开的 PR 豁免。

---

## 测试与验证

**不假设代码能用，一律测。** 用能证明这件事的最便宜的办法：

- **单测**测纯逻辑与契约：面板契约、工作区模型、控制器、Agent 接口、市场包解析；组件用 `react-dom/server` 渲染成字符串测结构。
- **一次性脚本**放 `.scratchpad/`，做实验、抓输出。
- **看得见的、要交互的，在浏览器里验**：`pnpm dev:all` 起界面和本机服务，用 agent-browser 走一遍真实流程
  （开连接、选品种、看图、拖动、缩放），断言用户看到的、控制台与网络没有报错、axe 没有新违规；交付的证据用 design-pipeline 的
  `evidence capture` 采。不自己写验证脚本，工具缺的能力回 design-pipeline 补。改了界面的，把点过之后的截图贴进 PR（2026-11-17 用户定）。命令见 [测试](docs/contributing/testing.md)。

两条最管用的规矩：

- **正面证明，不是绿灯。** 测试套件全绿证明不了新功能存在。每个功能都要有一项「功能不在就会失败」的检查：有针对性的测试，
  或者自己在真实浏览器里点过、截图贴进 PR。新加的测试临时把对应功能关掉，确认它会失败。
- **测用户看到的，不测元素在不在。** 浏览器检查要断言用户真正看到的：算出来的可见性与颜色、非零的尺寸、真实点击后的变化、
  画布上的像素。

浏览器里用本机服务的模拟行情：`pnpm dev:all` 起来后，「连接」里有「模拟行情」（服务只在开发服务器与预览服务器里被发现，正式构建的产物里没有这条路径，打包产物的验证走桌面壳；e2e 默认跑的是测试用的打包产物加预览服务器，见 [测试](docs/contributing/testing.md)）。
单测里纯逻辑的模型用 `@katanaview/market/sim` 的纯函数并固定时间（`createSimFeed` 的时钟可注入），需要经数据源的用 `src/connections/test-service.ts` 的线协议夹具，不依赖网络，也不起进程内的假 Datafeed；面板的浏览器测试一律经本机服务的测试车道收行情（`openPanel` 建车道，`setTime` 拨服务与浏览器的时间，见 [测试](docs/contributing/testing.md)）。
开发时 `pnpm dev:all` 一起起界面和本机服务。

## 真验证，不许只说

跟用户说**修好了**、**验证过**、**能用**，就必须**真的跑过**证明它的检查：

- 测用户真正用的那个入口。
- 说的话跟跑过的对得上：说清测了什么、没测什么；不把「应该能用」说成「能用」。
- 报 bug 修好之前，照用户的原样场景再跑一遍、看着它过。
- 实在跑不了，就直说，并标成**未验证**。

## 复现问题

1. **先复现。** 复现不了的不修。
2. **能在单测里复现的，先写失败的测试再修。** 测试过了、门禁其余项还是绿的，才算修完。
3. 只能在浏览器里复现的，就在浏览器里复现、修、再验证。

---

## 代码规则

**分层与依赖（`.dependency-cruiser.cjs`，违反即门禁红）。**

- 包之间：应用 → `@katanaview/market` → `@katanaview/chart`；市场包只用图表包的类型；包外只从包的出口引入。台账与网关的纯核心在 `@katanaview/execution` → `@katanaview/ledger`（决策记录 0029），不带 Node 与 DOM（`scripts/execution-purity.test.ts` 扫）；价格告警的纯核心在 `@katanaview/alerts`（决策记录 0041）、注意力路由的打分与打断预算在 `@katanaview/attention`（决策记录 0057），同样不带 Node 与 DOM。
- 应用内从下到上：`styles`、`logging`（日志的写入接口，谁都能写）→ `ui`、`connections` → `ledger`（交易台账，决策记录 0014）→ `analysis` → `panels`（`kit` 在具体面板之下）→ `workspace` → `agent` → `shell` →
  `router` / `main`，只许往下依赖。
- 面板跟宿主只经 `panels/kit/host.ts` 的 `PanelHost` 与 `ctx.dispatch` 打交道。
- `src/` 下每个顶层目录都要在上面的分层里有位置；新开顶层目录先在 `.dependency-cruiser.cjs` 的 `app-dir-has-layer` 里登记它在哪一层。
- 一个面板一个目录（`src/panels/<面板>/`），面板之间不互相引入（照 VS Code 的 contrib 互不引用）：所有面板共用的放 `panels/kit/`，
  台账类面板共用的表格与对话框放 `panels/ledger-tables/`。现有的跨面板引用记在 `.dependency-cruiser-known-violations.json`，只许减不许增。
- 图表包内部：`motion` → `model`（`studies` 只依赖 model 的类型）→ `render` → `primitives` → `view` → `api`；往图上加东西只走可画层。
  见 [图表的边界与不变量](packages/chart/docs/architecture/boundaries.md)。
- 放宽一条规则要改规则文件，并说明理由；不绕开它。

**命名（ls-lint + `scripts/check-components.mjs`）。** React 组件文件首字母大写，文件名等于它导出的组件名（`ChartBody.tsx` 导出
`ChartBody`），一个组件一个文件；其他文件与目录一律短横线小写（`settings-model.ts`）。

**风格。**

- TypeScript strict；无分号、单引号、行宽 120。格式交给 Oxfmt（配置在 `vite.config.ts` 的 `fmt`）：改完跑 `pnpm exec vp check --fix`，
  `pnpm test` 会查。Markdown 不格式化，照周围的写法。
- 代码检查（Oxlint，带类型信息，配置在 `vite.config.ts` 的 `lint`）有一条提示就不过。真要豁免一处，写
  `// oxlint-disable-next-line <规则>`，上一行写为什么；用不上的豁免也会报。React 的写法照官方文档：由 props 推导的状态在渲染时调整或换 key，
  effect 里要读最新值用 `useEffectEvent`，不在渲染里写 ref、不在渲染里取时间。
- 注释写代码表达不了的约束与出处（例：「照 OpenMarket 的 …，2026-10-06 读自其源码」），不写「下一行做什么」。
- 用成熟的轮子降低复杂度；加依赖前先查现有依赖的文档和类型定义，确认做不到再加。
- 依赖版本：开发依赖、应用依赖写死确切版本。例外：发布到 npm 的包（chart、market）的**运行时依赖**写 `^` 区间，
  确切版本由 `pnpm-lock.yaml` 锁；原因与做法见 [包规范](docs/contributing/packages.md#依赖声明)。
- 内部文档、注释、提交说明用中文；对外的 README、CONTRIBUTING、SECURITY、CHANGELOG、GitHub 模板用英文。

---

## 文档同步

按读者分的文档在 `docs/`（使用、架构、贡献）与 `packages/chart/docs/`。改动碰到对开发者可见的接口、加了功能、改了规则时，
检查文档还对不对；对不上就在同一个提交里改，改不了的告诉用户哪里过时了。架构上的决定加一条决策记录；用户确认的决定记进
[decisions.md](docs/decisions.md)。`pnpm lint:docs` 检查文档里的链接与锚点。

**对齐表（`docs/parity/`）只改行，不提交统计。** `pnpm parity:fix` 算出的统计（README 的总表与工作包行、各份表开头的计数）由 main 上的工作流
`parity-stats.yml` 重算并提交；PR 里带统计会在并行的 PR 之间冲突（#1264）。`pnpm parity:check` 在 PR 里只查行，统计过期不会红；
`pnpm parity:check:counts` 才查统计，给本地看。

## CHANGELOG

`CHANGELOG.md`（图表在 `packages/chart/CHANGELOG.md`）写给**用产品的人**，不写给读 diff 的开发者。用户能感觉到的改动，
在同一个改动里记一条：

- **结构。** 最新的在前；`## [版本]` 一节；节下按 `### Added` / `### Changed` / `### Removed` / `### Fixed` 排，空的不写（changie 按这个顺序生成）。
- **记在哪。** 不直接改 `CHANGELOG.md`：每条改动用 `pnpm changelog:new` 在 `.changes/unreleased/` 写一个片段（项目 `app`、`chart` 或 `market`），发版时由 changie 合成版本节，
  PR 之间就不会在 CHANGELOG 上冲突。做法见 [工作流程 · CHANGELOG](docs/contributing/workflow.md#changelog)。
- **写法。** 英文；`- **粗体开头，先说功能。**` 后面跟几句完整、具体、平实的话，说清用户现在能做什么、它怎么表现。
  相关的小功能合成一条。
- **只写高层。** 不写内部名字、模块路径、事件名、架构词汇；用户会敲的公开名字（选项名、接口名）可以写。
- **放哪。** `Added` 是新能力；`Changed` 是老用户会注意到的行为变化，破坏性的标 **Breaking** 并写怎么改；`Fixed` 只记
  已发布版本里存在过的 bug。
- **不写。** 内部重构、测试、CI、只影响开发的改动。

## 提交纪律

- **用 issue 和 PR 干活。** 每件事先开 issue（目标、参考出处、要定的决定与建议、验收标准），每个改动走 PR（`Closes #N`），
  CI 全绿才合、用 squash 合并；改产品方向、推翻已记下的决定才等用户回复，其余照门禁合。细则见 [工作流程](docs/contributing/workflow.md#用-issue-和-pr-干活)。
- **合进 main：** 分支落后 main 时用 `pnpm merge:main`（`.po`、统计表、片段撞名自动解，真冲突列出来），一批 PR 要合时用 `pnpm merge:batch <PR号...>` 整批只测一次门禁，见 [工作流程 · 合并](docs/contributing/workflow.md#合并整批测机械冲突自动解)。
- **一次提交只做一件事。** 提交说明里要用「和」连起两件事，就拆开。
- `feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀 + 中文主题，正文写改了什么、为什么。
- 只 `git add` 这次改动的文件；不提交构建产物、`.scratchpad/`、无关改动。
- **DCO 自动签名（#2234）。** `pnpm install` 会装 `.githooks/prepare-commit-msg`，提交说明没有 `Signed-off-by:` 就自动补；仍然写 `git commit -s` 没有坏处。漏签要改历史、强推，所以在提交时就补上。见 [设置](docs/contributing/setup.md#git-钩子dco-自动签名)。
- 推送前门禁全过；图表仓库的同步见 [工作流程](docs/contributing/workflow.md)，不强推。
- **基础设施只有一个主人（2026-10-26 用户定，《人月神话》的概念完整性）。** CI 工作流（`.github/`）、runner 与它所在机器上的服务（`scripts/ci-runner/`）、仓库变量与 secrets、分支保护规则集（如有），只由一个 Claude 线程改，当前是项目线程「按人月神话改分工流程」（换人就改这一句）。别的线程、Codex、机器上的定时服务要动这些，开票贴 `area:infra` 交给它，不自己改。
  main 只经 PR 合入，谁都不直推、不强推（`parity-stats.yml` 推统计除外）。GitHub 的分支保护对私有仓库要付费套餐（2026-10-26 实测 403「Upgrade to GitHub Pro」），用户同日定不付费：拦不住就靠发现。k-atana #1001 落地后合并机器人每轮查 main 上没走 PR 的提交并开 `area:infra` 票；落地前没有自动检测，全靠自觉。来由：10-26 几个线程和一台 CI 机器上的定时服务 各自改 CI 路由、改变量，还直推了 main（fca73ee1），互相覆盖，CI 排队几个小时。
- **一票一个 worktree，可以并行。** 一台机器可以同时做几张没人认领、互不冲突（不改同一批文件、互相不卡）的票，每张票一个 worktree：
  `git fetch origin && git worktree add ../KatanaConsole-wt/<票号> -b agent/<票号>-<短名> origin/main`，进去 `pnpm install`。
  `node_modules`、`.scratchpad/`、构建产物每个 worktree 各一份（pnpm 的全局内容仓库本来就是共享的，不用另配）；门禁在各自 worktree 里跑，一票一个 PR。
  改同一批文件或互相卡的票串行做。PR 合了或放弃了：`git worktree remove ../KatanaConsole-wt/<票号>`、`git worktree prune`。
- **设计没定的票不动手。** 要品味或设计判断的（接口形状、交互、取舍），由主会话先把设计写死在 issue 里再标 `ready-for-agent`；
  领到设计没定的票，在 issue 上留言退回，不自己定方向。
- **枢纽文件串行（2026-11-21 用户定，《人月神话》Brooks 定律：并行的人越多，沟通与冲突按平方涨）。** 枢纽文件 = 被很多文件依赖的那几个：`packages/market/src/wire/` 的总出口与它导出的契约、`src/analysis/definition.ts`、`src/analysis/katana-catalog.tsx`、`src/analysis/board.ts`、`src/panels/kit/types.ts`、`src/workspace/model.ts`；判据是 `pnpm test:quick` 说它超了预算（#2232）。同一时间只有一张在做的票改它们：派活前查开着的 PR 碰没碰（`gh api` 列 PR 的文件），碰了就在 issue 上挂 blocked by，排队。
- **不叠 PR（同日定）。** 依赖的 PR 先合，再从最新 main 切分支。真要并行，就从依赖的分支切、PR 的 base 写 `main` 并注明叠在哪个上；依赖合了以后用 `pnpm merge:main` 把 main 合进来（不 rebase、不强推）。来由：2026-11-21 #2228 叠在 #2227 上，#2227 squash 合并后冲突 4 个文件，手工解。
- **限制在做的 PR 数（2026-12-08 用户定，《人月神话》：在制品多了，合并与解冲突的成本按平方涨）。** 开着的 PR（不算 renovate / dependabot）超过 20 个时，不派新功能，不开新功能 PR：先合，再写。派活前用 `gh api 'repos/XartLab/KATANAview/pulls?state=open&per_page=100' --jq length` 数一下。修 main、修 CI、解别的 PR 冲突的活不受限。工厂与别的派活线程同样照这条。来由：2026-12-08 开着 138 个 PR，12-01 起只合进 2 个；main 红着 6 天，每天还在新开十几个。
- **积压按批合（同日定）。** 积压的 PR 按批合：从最新 main 起分支，用 `merge:main`（`node scripts/merge/merge-main.mjs refs/pr/<号> --no-fetch --no-checks`）把一批 PR 依次合进来，机械冲突自动解，真冲突的跳过、留给下一批，最后跑一次 `pnpm i18n:extract`。推成草稿 PR，CI 只在这一批上跑一次；绿了就 squash 合进 main，把批内的 PR 逐个关掉，注明合在了哪一批。门禁绿了就合，每批由没写这份代码的 Claude 抽查 2–3 个看得见的功能，代替逐个独立审；抽查发现的问题合后开修复票。合之前查一遍批次分支里没有冲突标记（`git grep -lE '^<<<<<<< '`）：2026-12-08 #1805 的分支自己就提交了带冲突标记的文件。

## Agent skills

规格驱动开发用随仓库带的 `to-spec`、`to-tickets`（见下面「规格与拆票」），云端会话也能用。其余流程技能（`/grill-with-docs`、`/implement`、`/pr`、`/retro`）照旧在本机装
[mattpocock/skills](https://github.com/mattpocock/skills) 插件 `mattpocock-skills` 用。技能是英文的，产出照本仓库的规矩用中文；技能跟这份指南冲突时，以这份指南为准。

另有辅助思考与审查的技能也随仓库带在 `.claude/skills/`（不用装插件，云端会话也能用）：`grilling`、`codebase-design`、`diagnosing-bugs`
（取自 mattpocock/skills）、`verification-before-completion`、`receiving-code-review`（取自 obra/superpowers）与 `explain-the-number`、`benchmark-checklist`、`blast-radius`、`attack-the-premise`、多模型对抗审查 `interrogate`（pstack 的中文适配），以及这些 pstack 技能正文链到的兄弟技能（`how`、`why` 等）。
全部从组织技能库 XartLab/Agentskills 复制；`interrogate` 的审阅者与别家模型座位见 [.agents/pstack-models.md](.agents/pstack-models.md)。收了哪些、没收哪些和为什么、怎么更新，见 [.claude/skills/README.md](.claude/skills/README.md)。只收辅助思考的，不收流程框架。

软件工厂也随仓库带（2026-10-31 用户定，见 [decisions.md](docs/decisions.md)）：给 issue 贴 `factory` 标签，在本机 Claude Code 里跑 `/factory run`，一张 issue 一个 PR，工厂出的 PR 一律等人合。脚本与配置在 `factory/`，技能在 `.claude/skills/factory/`，运行状态（`factory/jobs/` 等）不进仓库。

### 界面技能（2026-12-02，#2524）

Emil Kowalski 的界面技能随仓库带在 `.claude/skills/`（MIT，出处见 [.claude/skills/README.md](.claude/skills/README.md)），跟 KatanaUI 用同一份。做面板、应用适配层（`src/ui/`）的交互与动效时，到了下面哪一步就先用 Read 读那个文件再动手；`prototype`、`review-animations`、`learn-taste` 在上游标了不自动触发，不能等它自己出现。派给子代理的活，把要读的文件路径写进提示词。组件本身的活照旧去 KatanaUI 做。

| 什么时候 | 先读 |
| --- | --- |
| 新面板或新交互的样子没定，两种以上做法都说得通 | `.claude/skills/prototype/SKILL.md`。只在用户点头的对齐卡里写明「做几个版本挑」时用；「不要没对齐就连做几个版本的样机」那条照旧 |
| 要加或改进出场、过渡、悬停 / 按下反馈 | `.claude/skills/animate/SKILL.md`（几个元素一起动再读 `choreograph`） |
| 改了数据展示的面板，交付前 | `.claude/skills/break-ui/SKILL.md`：拿最坏情况的真实数据压它 |
| PR 里有动效代码，交付前 | `.claude/skills/review-animations/SKILL.md`，结论是 Block 就修到 Approve |
| 用户在会话里纠正过样子或手感，收尾时 | `.claude/skills/learn-taste/SKILL.md` |
| 拖拽、甩动、长按（面板拖放、分栏、白板） | `.claude/skills/gestures/SKILL.md`、`apple-design` |
| 动画卡顿、掉帧 | `.claude/skills/animation-performance/SKILL.md` |
| 以上都不贴切的交互细节 | `.claude/skills/emil-design-eng/SKILL.md` |

本仓库的取舍（跟技能原文冲突时照这里）：
- `break-ui` 的最坏情况数据从本机服务的模拟行情源给（`pnpm dev:all`），不在前端放开发开关、不带样本数据（「不画假数据」那条照旧）。行情类的最坏情况要有：超长中文简称与带 `*ST` 前缀的名字、8 位以上小数的币价、负数与零、涨跌停、停牌缺值、空列表、一万行。
- `learn-taste` 提炼的规则不写 `DESIGN.md`：能用检查表达的做成 lint 或测试，用户确认的决定记进 `docs/decisions.md`，组件的规则去 KatanaUI 的文档站。
- 动效我们自己做（见「产品底线」），弹簧与时长只用 `@katana-ui/tokens` 的 motion token，不照抄技能里的数值；行情、盘口、表格这类高频刷新的面不加装饰动效。技能里关于 `prefers-reduced-motion` 的要求不适用（产品底线：不跟）。

### 规格与拆票（2026-10-24 Curry 定：规格驱动开发）

用 Matt Pocock 的 `to-spec` → `to-tickets` (随仓库带在 `.claude/skills/`), 规格和小票都落在 GitHub Issue, 不落仓库文件。不用 OpenSpec: 它在仓库里另起一套规格与变更目录, 跟 issue / 看板记两份, 还要归档。

1. **谁做**: Claude 线程写规格、拆票; Codex 只领子票实现, 不调这两个技能。单票能说清的小改动不写规格, 直接开票。
2. **规格** (`to-spec`): 设计先对齐 (要拷问用 `grilling`), 再写成**父 issue**。设计决定写死在「实现决定」里; 跨多个功能、长期有效的决定另写 ADR。父 issue 不贴 `ready-for-agent` (它不是活), 贴进对应的跟踪 issue 下。
   **过一遍不变量清单（2026-11-21 用户定，《人月神话》的概念完整性：规矩写进规格，不靠审查时想起来）**: 规格的「实现决定」写完，逐条过 [不变量清单](docs/agents/invariants.md)，跟这次改动有关的写进实现决定或金样例；派活提示词也带上它。来由：2026-11-21 五个 PR 里四个各返工一轮，返工的原因（悄悄截断、导出跟着显示变少、同屏重复、按角色绑错字段）都是早就定过的规矩，只是没进规格。
   **看得见的规格先对参照图（用户 2026-10-26 定）**: 规格里每一种画法 (图上输出的词、预设、视图) 都附参照与金样例应有的样子, 派活之前主会话拿它对一遍, 一眼能看出的问题不留到代码写完。参照按这个次序取: 仓库里已有的同类内置实现 (金样例要跟它画得一样, 能比数就比数); 没有的用参照产品的帮助页或源码说明 (出处与读取日期写上, 读不到的标「待核对」)。金样例写清: 用什么数据、画在哪 (主图 / 副图)、哪里是什么颜色或透明度、标记指着哪一根。来由: #1139 第一批里 `offset` (标签画在确认那一根) 与背景透明度 (不透明盖住整张图) 都是规格漏了, 看截图才发现, 各返工一轮。
3. **按模块开发（用户 2026-11-07 定，取代「一张票约半天」的拆票）**: 一个模块（如「交易」「盘口」「A 股通道」）= 一份规格（父 issue）+ 一个 worker + 一个分支 + 一个 PR。模块内部按步骤分提交，不再拆成一串子票和叠起来的 PR；验收是一条走完整个模块的浏览器测试（进冒烟集）加门禁。只有确实互不相干、能并行的部分才另开票另起分支。来由：2026-11-07 一天里一个功能拆成多张票多个 PR，合并与解冲突的时间比写代码还多。
4. **不问人**: 两个技能里「跟用户确认接缝」「让用户审拆分」的步骤由线程自己定, 写进规格; 只有改产品方向才找 Curry。

### Issue tracker

GitHub Issues（XartLab/KATANAview），图表包的事也开在这里；会话里只走 REST。见 [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)。

### Triage labels

默认的五个分流标签。见 [docs/agents/triage-labels.md](docs/agents/triage-labels.md)。

### Domain docs

多上下文：控制台与图表引擎各一份术语表，地图在 [docs/glossary-map.md](docs/glossary-map.md)；决策记录沿用两处现有目录与格式。
见 [docs/agents/domain.md](docs/agents/domain.md)。

---

**一句话：** 先读，先把真正的决定摆出来，在对的那层改最小的正确改动，门禁全过，在浏览器里用断言用户所见的检查证明它，
不信顺利的路径（包括自己的产出），再交给用户。最管用的两个习惯是**门禁全过**和**在真实浏览器里的正面证明**。
