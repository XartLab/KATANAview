# KatanaConsole Agent 指南

给参与 KatanaConsole 开发的 AI Agent（Claude Code、Codex 等）的工作指南。文中「用户」指指挥这次工作的人。

KatanaConsole 是 KATANAview 的前端。KATANAview 是独立工作台，OpenAlice 是可选后端（[0038 修订](docs/architecture/adr/0038-agents-are-deployed-separately-and-connect-by-protocol.md)）。它的很多行为只有在浏览器里跑起来才看得到，
读代码确认不了。文档入口是 [docs/index.md](docs/index.md)。

## 当前方向（2026-12-19 用户定，开工先读）

- **核心是程序化交易的心流**：配 API、挂策略、机器人下单，前端看运行中的策略、买卖、盈亏。别的功能都为这条线服务。
- **交给用户设定，不替用户定**：仓位、风险、限额、过滤条件、面板内容这类参数由用户配置。不写防御性默认值、不偷偷加上限或闸门；用户没配就不生效。
- **A 股只做两件事**：交易规则（一手 100 股、涨跌停、T+1）进引擎，数据（日线、分钟、复权、因子）进 Rust 数据层（Polars）。不逐个面板照搬 TSP / 复盘吧。
- **面板是可配置的数据汇总**：已有的 A 股面板当默认模板；新数据用声明式工具/数据集让用户自己拼，不为每种数据写新面板。
- **参考项目只取功能和算法口径**，界面按我们的设计（KatanaUI，表达对齐 TradingView）；计算不用 Python，放 Rust。
- **做完立刻合**：一个模块一个 PR，检查只跑 typecheck、改到的单测，再在浏览器里看一眼；不跑全量和 e2e。

## 开工前

- **按循环做。** 开发与优化照[开发循环](docs/contributing/dev-loop.md)：取最要紧的一格、先看现场、先搜 [`docs/trials/`](docs/trials/README.md) 里走过的死路，改完记一条，同一处修第三次就改结构。
- **先查已经有的，再动手。** 同一份「开工与复核」末尾的「已经有了吗」列出界面和代码里现成的东西。列到的先复跑对应的程序化验收，有脚本接口就用脚本读回结果，能用就接着改，不重写；交付说明写清复用了哪些。有没有这个功能只看 `docs/product/features.md`，状态由脚本算；对照表写「没有」的可能过期。做完一个功能，在功能表加一行或改限制，不去逐张改对照表。
- **外部产品对齐。** 只有官网入口时先走 Designer Pipeline 的功能树发现，再按节点核对源码、已有票与原工作台程序化验收。
- **自动查决定。** 拿到任务先看本次切分支的「开工与复核」，没有时自己在仓库根跑 `pnpm decisions "任务原意"`。按用户最终要看到的结果核对流程索引，自己查票。写代码前把相关流程编号、生产端和消费端一起查（如 `pnpm decisions J05 --issue <票号> --file <路径>`，参数按需取）。按[领域指引](docs/agents/domain.md)核对修订与冲突，已定事项不重问用户。派活带上决定与反例，审查用 `pnpm decisions --diff` 独立复查。未装依赖用 `node scripts/decisions.mjs` 查。提交查暂存区，快检按实际改动选测。交付分清静态检查、行为测试和仍未验证的结果。

- **草稿目录。** 临时数据、笔记、一次性脚本、截图放仓库根目录的 `.scratchpad/`（已在 `.gitignore` 里）。它只属于你自己，
  仓库里的代码、测试、文档不引用它（`pnpm lint:scratchpad` 查）。
- **浏览器。** 驱动真实浏览器用 agent-browser（开发依赖：`node node_modules/agent-browser/bin/agent-browser.js`，要本机有 Chrome 或 Chromium）。
  起不来也能干活，但要先告诉用户这次的验证弱。
- **A 股功能。** 先读 [A 股看盘与复盘](docs/product/ard/08-ashare.md)：复盘吧（站点已用不了）和 TSP 都拆解完了，页面、组件、口径都在那里，不要重新去找。
- **范围。** 只改这个仓库；改别的仓库要用户明确同意。
- **先读。** 这件事的 issue 与相关 PR、[docs/product/README.md](docs/product/README.md)（产品设计，以它为准；最后的「待定」不当成已定去做）、
  [decisions.md](docs/decisions.md) 里相关的决定、要动的那层的文档。
- **用户提新想法、新的参照产品，或问「还缺什么」时，先查再答。** 搜一遍票，看跟踪单 #2031（清单、寄存处、等用户定的）与
  [补全计划](docs/product/completion-plan.md)（12 条流程、「12/12 之前不再加参照产品」），一行答完：有没有票、在哪张、排第几；没有的往 #2031 的寄存处记一行。
  不新开对照表、不另立方向、不展开成规格，除非用户明说改方向。来由：2026-11-30 同一个问题第三次被从头回答（11-09、11-15 各做过一次），
  当天还新加了两张对照表、另立了一个方向，都没先读这两份。

## 回答风格

跟用户说中文。先说结论，再说依据；句子短、具体；只说做了什么、看到什么，不复述过程。

## 组件库已搬出（2026-11-14 用户定）

设计系统（token、组件、文档站）的源头是独立仓库 **XartLab/KatanaUI**（包名 `@katana-ui/react`、`@katana-ui/tokens`），方案见 XartLab/KatanaUI#2。
- 新的组件、token、文档站改动去 KatanaUI 做；这里只改应用自己的适配层（`src/ui/`）。
- 本仓库按 git 依赖 KatanaUI（根目录 `package.json` 的 `@katana-ui/react`、`@katana-ui/tokens`，两条写同一个版本，升级时一起改）；画布与测试读 token 走 `@katana-ui/tokens/tokens.json` 与 `tokens.css`。
- **按批升，认标签（2026-11-21 用户定，《人月神话》：团队之间的接口按版本走）。** KatanaUI 一批改动合完打一个标签 `vX.Y.Z`，本仓库只升到标签，一批升一次，不为单个组件 PR 升。本仓库的 PR 被 KatanaUI 一处修复卡住时，可以先升到那个提交号，下一批打标签时换回标签。升级用 `pnpm bump:katanaui <标签或提交号>`。
- 切换之前开着、碰了 `packages/ui` 的 PR：组件库那部分用 `git format-patch --relative=packages/ui` 加 `git am --directory=packages/react` 搬到 KatanaUI，应用那部分留在这边。

### 交易白板的复用规则

| 规则 | 执行机制 |
| --- | --- |
| 交易白板直接用 KatanaUI 完整用例，不再单挂旧工作台票据或另写简化版。 | `design/account-board/TradeExamples.tsx` 把画板位置和原组件放在一起。`scripts/account-board-trade.test.ts` 渲染真实用例，检查开平、保护、挂单和持仓操作。 |
| 组件库版本和示例必须跟随工作台依赖。 | `board-version.ts` 从安装包读版本。升级后运行 `node scripts/sync-board-gallery.mjs <KatanaUI 的 Git 工作树>`，按锁文件的提交取 Gallery。`scripts/account-board-version.test.ts` 校验版本与来源。 |

## 产品底线

- 功能以 ATAS 为底账；TradingView / OpenMarket 是功能设计与交互的参照（有哪些功能、交互怎么走），不是必须遵守的样子：
  能做得比它好就用我们的方案（decisions.md 2026-10-26）。两者都没有的 KATANA 自有部分（如指标运行时、白板推演，#319），先调研再定。
- 外观与手感以组件卡与设计稿为准，不为对齐而照抄：**盯**的模块（面板壳、自选、盘口梯、下单面板、状态栏与命令行、通用表格皮）与 KATANA 自有件（StatusLED、LCD 读数、点阵、角括号、滑块、勾选）先做；
  还没有卡的**操作**基础件（按钮、输入、数字框、下拉、分段、开关、菜单、对话框、提示、工具条、标签页）暂时照 OpenMarket 实测样式（尺寸、圆角、白色透明度层级、阴影），有更好的方案就换并记决定（decisions.md 2026-10-26）
  （[`design/katana-console/project/components/`](design/katana-console/project/components)，设计稿存档，游戏感与签名元素见同目录的 `gamefeel.md`、`signature.md`）。皮肤都在 `src/ui/ui.css`，颜色落到 `@katana-ui/tokens` 生成的 token。
- 「对齐 TradingView」指功能、组件与图表功能，不是照搬它的动效；动效我们自己做（菜单从触发处轻升、对话框升起、弹簧滑移）。
  不做「减少动态效果」功能，也不跟系统的 `prefers-reduced-motion`。
- 不画假数据：没有连接就显示空态（未选品种 / 未连接 / 未实装），不放样本 K 线、样本盘口、演示品种。开发与测试用本机服务的模拟行情源（`pnpm dev:all`），
  前端自己不带任何数据源，正式构建里没有模拟（决策记录 0009、0020）。唯一例外是训练场 demo（`public/training/`）：自成一页、行情在页内合成、
  常驻「合成行情」标识，不建账户、不碰 Gateway 与台账；工作台里仍然没有（0009 的 2026-10-19 修订）。
- 面板的任何修改都走 `controller.panelAction`（界面与 `window.katana` 共用），不另开旁路。
- 下单入口将来只经唯一的 Execution Gateway 与全局交易锁；面板不直连券商或 mock broker。fixture、模拟、回放、实盘账户不混为一个模式。
- 模型 / Agent（AI 助手）输出只能作为带来源的建议，人工接受后才生效。下单策略（自动下单程序）不是 Agent：照 ATAS 的图表策略，在账户风控和策略额度内自动执行，见产品稿「下单策略」。
- 不提交 TradingView 受许可限制的 vendor bundle。
- 不保留兼容层：存档版本变了就直接换，不写迁移。

这些底线的来由见 [架构决策记录](docs/architecture/adr/README.md)。

## 参考与对齐

- 参考产品与许可证：商业产品（TradingView、ATAS、OpenMarket、Vela）只读、量、记出处，不抄代码；许可证与 AGPL-3.0 兼容的开源项目能用库就用库、能照搬就照搬，
  文件头写出处与许可证，记进 `THIRD_PARTY_NOTICES.md`。细则见 [工作流程](docs/contributing/workflow.md#先定规范再写代码)。
- 方向拿不准的，带着建议在动手前问用户；明显的选择自己定并说出来。不没对齐就连做几个版本的样机。
- **派模块前先给用户一张「对齐卡」（2026-11-27 用户定：「GitHub 还有我们参考都是现成的，我们不能先对齐思路再做吗」）**：十行以内，写清搬哪个现成实现（仓库、文件、许可证；TSP 是 MIT，克隆到本地直接读源码，不凭对齐表的描述重想）、我们改哪里和为什么、这个市场特有的功能（如 A 股的涨停、封单、T+1、龙虎榜，现成的通用实现里没有的，照市场单列，不砍）、要用户定的一两件事。用户同日补充：「很多都是现成的，拿过来用我们的方式表达，但针对特定市场得有特定功能」。用户点头再派 worker；派活提示词里写明照哪几个文件搬。
- 要先重构能用的代码、再在上面加新东西时，重构单独过门禁、单独提交。

## 人机协作（4D）

照 Anthropic AI Fluency 的 4D 框架分工，来由见 [decisions.md](docs/decisions.md)。

- **用户定：** 方向、外观、取舍、要不要做、做到哪。
- **只有人能做：** 改产品方向、推翻已记下的决定、动交易底线、删数据。
- **主会话做：** 设计、审代码、合并。
- **子代理：** 模型与推理档的分工、派活提示词照 [任务提示词模板](docs/agents/task-prompts.md)（2026-11-21 用户定：评审只用 Sonnet 与 Opus，Haiku 不当评审，不用最高推理档）。
  子代理说「验证过」的，主会话看 diff 并至少抽查一项。
- **独立审：** 改到 `contracts/protected_paths.v1.txt` 的，由一个没写这份代码的 AI 审过再合，不等用户点；别的门禁过就合；改了界面的 PR，作者亲手在真实浏览器里点过、贴操作后的截图（标 commit SHA）。
  组件库（KatanaUI、`src/ui/`、展示页）的改动门禁过了就合，不独立审。细则见 [工作流程](docs/contributing/workflow.md#独立审)、[测试](docs/contributing/testing.md#改了界面自己点一遍贴截图)。
- **尽责：**
  - 提交与 PR 写明 AI 参与：署名行和 Claude Code 脚注。
  - 出处与读取日期写进注释，读不到的标「待核对」，不编。
  - 阈值、限额、超时、比例这类数字要有依据（实测、出处、推导、用户配置，或「待定」加开着的测量票），写在注释或票的实现决定里；「要有这道闸」的出处不算数字的出处。缺依据的，独立审判需修改（2026-11-01 用户定，细则见 Agentskills `katana-tickets` 2.1 第 8 条）。
  - 门禁没全过不合。门禁以本机为准（2026-12-14 用户定）：PR 里贴本机门禁回执，CI 排队或红灯不拦合并，见 [本地 CI](docs/contributing/local-ci.md)。
  - 用户确认的决定记进 `decisions.md`；架构上的决定加一条决策记录。

## 开发机必须使用 Vite+

日常开发必须按[本地开发流程](docs/contributing/setup.md#开发机工作流)使用仓库锁定的 Vite+。开始时检查工具链，改界面开工作台和增量测试，按改动范围运行相关测试与缓存任务。涉及首屏、切换、卡顿时采集优化前后的 CPU 和浏览器记录。发布前用构建产物复核。升级时核对最新稳定版和配套核心，验证后连锁文件一起交付。完整门禁仍按下节执行。

## 门禁

完成的判据是这几项一起过，在本机跑（[本地 CI](docs/contributing/local-ci.md)）；CI 跑同样的几项，当参考：

- `pnpm test`：格式与代码检查（`vp check`）、结构检查（命名、组件文件、依赖方向；失败是真的设计违规）、文档链接、死代码（knip）、浏览器测试写法检查、全部单测。
- `pnpm typecheck`、`pnpm build`。
- `pnpm test:e2e`：动了界面、图表或启动与连接的路径时跑（图表包的浏览器测试 + `e2e/` 的冒烟集，只留 10 条左右关键流程）。本地跑单个 spec 设 `E2E_DEV=1` 连开发服务器。
  不比截图基线；样子变没变交给 pixelgate（视觉回归，试点 #2130）。

**每个 PR 轻，整批合并前重（用户 2026-11-07 定）。** 2 核机器上全套一次约 35 分钟；2026-11-06 一晚合 10 个 PR，大半时间在等门禁。

1. **边改边跑**：`pnpm exec vp test run <目录>`（几秒），或 `pnpm test:quick`（约一分钟内；只查改动文件，相关单测有预算，超预算的枢纽文件标「部分（超预算）」，不等于跑全了。细则见 [测试](docs/contributing/testing.md)）。
2. **推送前（每个 PR）**：`pnpm test:quick` 与 `pnpm typecheck`。动了界面：在真实浏览器里点一遍、截图贴进 PR，再跑一次冒烟集（`pnpm test:e2e`，`dpr-1`）；动了图表包，跑图表包自己的浏览器测试。改遍全仓库的重构跑一次全量 `pnpm test`。
3. **整批合并前**：`pnpm merge:batch <PR号...>` 在合出来的结果上跑一次全套（`pnpm test`、`pnpm typecheck`、`pnpm build` 与受影响的 e2e），红了它自己二分找出是哪个 PR。
4. **只改了文案**（`.po`、文档、更新记录片段、PR 正文）：只跑管它的那一项（`pnpm lint:i18n`、`pnpm lint:docs`）。

PR 里写清跑了哪几项、在哪个提交上跑的。门禁红了先在 main 上跑那条测试，确认不是 main 本身就红，再去二分（2026-11-07：main 自 #1586 起主菜单的 e2e 就是红的，白二分了一小时）。

- **反复说过的规矩写成 `.omp/rules/kv-*.md`**：omp 写文件的那一刻命中就被打断，并看到正确做法（Claude Code、Codex 不读，自己先看一遍）。加一条要在 `scripts/omp-rules.test.ts` 补坏例子和好例子。

## 测试与验证

做法与命令见 [测试](docs/contributing/testing.md)。本仓库的几条：

- **正面证明，不是绿灯。** 每个功能都要有一项「功能不在就会失败」的检查：有针对性的测试，或在真实浏览器里点过、截图贴进 PR。新加的测试临时把对应功能关掉，确认它会失败。
- **测用户看到的。** 浏览器检查断言算出来的可见性与颜色、非零的尺寸、真实点击后的变化、画布上的像素，不只断言元素在不在。
- **说「修好了」「能用」之前真跑过**用户用的那个入口；没跑的说清，标**未验证**。
- **行情从哪来。** 浏览器里用本机服务的模拟行情（`pnpm dev:all` 后「连接」里的「模拟行情」；服务只在开发与预览服务器里被发现，正式构建里没有）。
  单测里纯逻辑用 `@katanaview/market/sim` 的纯函数并固定时间，经数据源的用 `src/connections/test-service.ts` 的线协议夹具，不起进程内的假 Datafeed；
  面板的浏览器测试经本机服务的测试车道收行情（`openPanel`、`setTime`）。
- 交付的证据用 design-pipeline 的 `evidence capture` 采；不自己写验证脚本，工具缺的能力回 design-pipeline 补。

## 代码规则

风格、命名、React 写法、注释与加依赖的规矩见 [代码规范](docs/contributing/code-style.md)；格式与命名由 `pnpm test` 查。分层由 `.dependency-cruiser.cjs` 查，违反即门禁红：

- 包之间：应用 → `@katanaview/market` → `@katanaview/chart`；市场包只用图表包的类型；包外只从包的出口引入。台账与网关的纯核心在 `@katanaview/execution` → `@katanaview/ledger`（决策记录 0029），不带 Node 与 DOM（`scripts/execution-purity.test.ts` 扫）；价格告警的纯核心在 `@katanaview/alerts`（决策记录 0041）、注意力路由的打分与打断预算在 `@katanaview/attention`（决策记录 0057），同样不带 Node 与 DOM。
- 应用内从下到上：`styles`、`logging`（日志的写入接口，谁都能写）→ `ui`、`connections` → `ledger`（交易台账，决策记录 0014）→ `analysis` → `panels`（`kit` 在具体面板之下）→ `workspace` → `agent` → `shell` →
  `router` / `main`，只许往下依赖。新开 `src/` 顶层目录先在 `app-dir-has-layer` 里登记它在哪一层。
- 面板跟宿主只经 `panels/kit/host.ts` 的 `PanelHost` 与 `ctx.dispatch` 打交道。
- 一个面板一个目录（`src/panels/<面板>/`），面板之间不互相引入：所有面板共用的放 `panels/kit/`，
  台账类面板共用的表格与对话框放 `panels/ledger-tables/`。现有的跨面板引用记在 `.dependency-cruiser-known-violations.json`，只许减不许增。
- 图表包内部分层见 [图表的边界与不变量](packages/chart/docs/architecture/boundaries.md)；往图上加东西只走可画层。
- 放宽一条规则要改规则文件，并说明理由；不绕开它。
- 依赖版本：开发依赖、应用依赖写死确切版本；发布到 npm 的包（chart、market）的运行时依赖写 `^` 区间，见 [包规范](docs/contributing/packages.md#依赖声明)。
- **界面文案只写中文，不补英文**（2026-12-29 用户再次定）：`en.po` 新条目留空，英文界面自动显示中文；`pnpm i18n:extract` 照跑。审查不提缺英文，测试不许因为缺英文变红。英文等产品定型后统一做一次。
- **审查里什么才挡合并**（2026-12-29 用户定）：只有会下错单、丢数据、崩溃，或正常操作就能碰到的问题才判「需修改」，并写明用户怎么操作会碰到；其余写进「不挡合并」、开票以后修，结论仍是「通过」。碰下单、资金、密钥、合并规则的改动仍从严：任何真问题都挡。缺依据的数字照旧判「需修改」（见「尽责」，2026-11-01 那条没有改）。
- 内部文档、注释、提交说明用中文；对外的 README、CONTRIBUTING、SECURITY、CHANGELOG、GitHub 模板用英文。

## 文档、对齐表、CHANGELOG

- 改了对开发者可见的接口、功能、规则，同一个提交里改 `docs/`（或 `packages/chart/docs/`）对应的页；改不了的告诉用户哪里过时了。`pnpm lint:docs` 查链接与锚点。
- **对齐表（`docs/parity/`）只改行，不提交统计**（统计由 main 上的 `parity-stats.yml` 重算，#1264）。见 [工作流程 · 对齐表](docs/contributing/workflow.md#对齐表)。
- 用户能感觉到的改动用 `pnpm changelog:new` 记一条片段，不直接改 `CHANGELOG.md`；写给用产品的人，英文、只写高层。写法见 [工作流程 · CHANGELOG](docs/contributing/workflow.md#changelog)。

## 提交纪律

- **用 issue 和 PR 干活。** 每件事先开 issue，每个改动走 PR（`Closes #N`），按[本地 CI](docs/contributing/local-ci.md)过门禁并留回执后，由合并机器人合。改产品方向、推翻已记下的决定才等用户回复，其余照门禁合。细则见 [工作流程](docs/contributing/workflow.md#用-issue-和-pr-干活)。
- **合进 main：** 分支落后 main 用 `pnpm merge:main`，一批 PR 用 `pnpm merge:batch <PR号...>`，见 [工作流程 · 合并](docs/contributing/workflow.md#合并整批测机械冲突自动解)。
- 一次提交只做一件事；`feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀 + 中文主题，正文写改了什么、为什么。只 `git add` 这次改动的文件；不提交构建产物、`.scratchpad/`、无关改动。
- **DCO 签名（#2234）。** `pnpm install` 装的 `.githooks/prepare-commit-msg` 自动补 `Signed-off-by:`；漏签要改历史、强推，所以在提交时就补上。见 [设置](docs/contributing/setup.md#git-钩子dco-自动签名)。
- **基础设施只有一个主人（2026-10-26 用户定，《人月神话》的概念完整性）。** CI 工作流（`.github/`）、runner 与它所在机器上的服务（`scripts/ci-runner/`）、仓库变量与 secrets、分支保护规则集（如有），只由一个 Claude 线程改，当前是项目线程「按人月神话改分工流程」（换人就改这一句）。别的线程、Codex、机器上的定时服务要动这些，开票贴 `area:infra` 交给它，不自己改。
  main 只经 PR 合入，谁都不直推、不强推（`parity-stats.yml` 推统计除外）。普通 PR 由合并机器人跑完门禁（静态检查、单测、构建、浏览器测试）就合，几个叠一起测；改到 `contracts/protected_paths.v1.txt` 里的（下单、资金、密钥、合并规则）要由作者以外的 AI 会话审过才合（用户 2026-12-28 裁决）。GitHub 的分支保护对私有仓库要付费套餐（2026-10-26 实测 403「Upgrade to GitHub Pro」），用户同日定不付费：拦不住就靠发现。k-atana #1001 落地后合并机器人每轮查 main 上没走 PR 的提交并开 `area:infra` 票；落地前没有自动检测。来由：10-26 几个线程和一台 CI 机器上的定时服务各自改 CI 路由、改变量，还直推了 main（fca73ee1），互相覆盖，CI 排队几个小时。
- **一票一个 worktree，可以并行**；改同一批文件或互相卡的票串行做。命令见 [工作流程 · 一票一个 worktree](docs/contributing/workflow.md#一票一个-worktree)。
- **设计没定的票不动手。** 要品味或设计判断的（接口形状、交互、取舍），由主会话先把设计写死在 issue 里再标 `ready-for-agent`；
  领到设计没定的票，在 issue 上留言退回，不自己定方向。
- **枢纽文件串行（2026-11-21 用户定，《人月神话》Brooks 定律）。** 枢纽文件：`packages/market/src/wire/` 的总出口与它导出的契约、`src/analysis/definition.ts`、`src/analysis/katana-catalog.tsx`、`src/analysis/board.ts`、`src/panels/kit/types.ts`、`src/workspace/model.ts`；判据是 `pnpm test:quick` 说它超了预算（#2232）。同一时间只有一张在做的票改它们：派活前查开着的 PR 碰没碰（`gh api` 列 PR 的文件），碰了就在 issue 上挂 blocked by，排队。
- **不叠 PR（同日定）。** 依赖的 PR 先合，再从最新 main 切分支。真要并行，就从依赖的分支切、PR 的 base 写 `main` 并注明叠在哪个上；依赖合了以后用 `pnpm merge:main` 把 main 合进来（不 rebase、不强推）。来由：2026-11-21 #2228 叠在 #2227 上，#2227 squash 合并后冲突 4 个文件，手工解。
- **不限制在做的 PR 数（2026-12-14 用户定，撤销 2026-12-08 的「超过 20 个不派新功能」）。** 积压要靠 CI 产能和按批合解决，少开 PR 不解决问题。CI 红先量根因：`pnpm ci:health`（通过率、排队、跑重活的 runner 数、卡住的运行），再修，不靠限流。
- **积压按批合（同日定）。** 一批 PR 合成一个草稿 PR，在这一批上跑一次本机门禁，绿了就 squash 合进 main，把批内的 PR 逐个关掉并注明合在哪一批。每批由没写这份代码的 Claude 抽查 2–3 个看得见的功能，代替逐个独立审；抽查发现的问题合后开修复票。合之前查批次分支里没有冲突标记。做法与命令见 [工作流程 · 积压按批合](docs/contributing/workflow.md#积压按批合的做法2026-12-08-用户定)。

## Agent skills

- 辅助思考与审查的技能随仓库带在 `.claude/skills/`（从 XartLab/Agentskills 复制）；收了哪些、为什么、怎么更新见 [.claude/skills/README.md](.claude/skills/README.md)，`interrogate` 的审阅者座位见 [.agents/pstack-models.md](.agents/pstack-models.md)。
  其余 mattpocock 流程技能在本机装插件 `mattpocock-skills` 用。技能产出照本仓库的规矩用中文；技能跟这份指南冲突时，以这份指南为准。
- 软件工厂随仓库带（2026-10-31 用户定）：给 issue 贴 `factory` 标签，在本机 Claude Code 里跑 `/factory run`，一张 issue 一个 PR，**工厂出的 PR 一律等人合**。脚本与配置在 `factory/`，运行状态（`factory/jobs/` 等）不进仓库。
- **界面技能**（Emil Kowalski，#2524）：做面板、`src/ui/` 的交互与动效时读 [docs/agents/ui-skills.md](docs/agents/ui-skills.md)（什么时候读哪个技能，和本仓库的取舍）。
- **规格与拆票**（`to-spec` → `to-tickets`，规格驱动开发）：写规格、拆票时读 [docs/agents/specs.md](docs/agents/specs.md)。其中**按模块开发**（2026-11-07 用户定）：一个模块 = 一份规格 + 一个 worker + 一个分支 + 一个 PR，模块内按步骤分提交。
- Issue tracker：GitHub Issues（XartLab/KATANAview），会话里只走 REST，见 [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)；分流标签见 [docs/agents/triage-labels.md](docs/agents/triage-labels.md)；
  术语表与决策记录的位置见 [docs/agents/domain.md](docs/agents/domain.md)、[docs/glossary-map.md](docs/glossary-map.md)。
