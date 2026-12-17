# 工作流程

## 先定规范，再写代码

1. **先查参考**：功能看 ATAS，交互与布局看 TradingView / OpenMarket，图表工程看 lightweight-charts / Vela。商业产品（TradingView、ATAS、OpenMarket、Vela）只读、量、记出处，不抄代码；许可证与 AGPL-3.0 兼容的开源项目（MIT、ISC、BSD、Apache-2.0、MPL-2.0、GPL-3.0、AGPL-3.0）能直接用库就用库，能照搬实现就照搬，文件头写出处与许可证，并记进 `THIRD_PARTY_NOTICES.md`。
   搬代码时：照搬的文件第一行仍是我们的 SPDX 头，下一行写「移植自 <项目> <提交或版本>（<许可证>），<读取日期>」；Apache-2.0 的项目还要带上它的 NOTICE 内容。从零写之前先找有没有这样的项目（决策记录 2026-10-22）。
2. **先对齐方向**：拿不准的先说清楚再动手，不一次出几版样机。
3. **先补测试**：改行为前先写测试，并确认功能关掉时测试会失败（见 [测试](testing.md)）。
4. **跑门禁**：`pnpm test`（含结构检查）、`pnpm typecheck`、`pnpm build`，动了图表或画布上画的面板再跑 `pnpm test:e2e`。
5. **同步文档**：改了行为、接口、规则，同一个提交里改 `docs/` 对应的页；架构上的决定加一条决策记录；用户确认的决定记进 `decisions.md`。
6. **记 CHANGELOG**：用户能感觉到的改动，跑 `pnpm changelog:new` 在 `.changes/unreleased/` 加一个片段（见下面 [CHANGELOG](#changelog)），不直接改 `CHANGELOG.md`。

## 用 issue 和 PR 干活

开发的上下文都留在 GitHub 上，下次接手（换人、换 Agent、换会话）先读 issue 和 PR 就能接上。

- **每件事先开 issue。** 写目标、参考产品怎么做（带出处）、要定的决定与建议、验收标准。讨论和定下来的结论都回写到 issue 里。
- **每个改动走 PR。** 从 `main` 拉分支（`feat/…`、`fix/…`、`docs/…`、`chore/…`），PR 照模板写背景、改了什么、怎么验证的，
  正文写 `Closes #N`。一个 PR 只做一件事。
- **CI 全绿才合，用 squash 合并。** 合并后的提交说明照提交规范（前缀 + 中文主题）。CI 跑不了的时候（例如 Actions 因账单被挡），
  按本地门禁合并：跟 CI 同样的几项都过，在 PR 里写明。
  CI 可以改到自托管 runner 上跑，见 [在自托管 runner 上跑 CI](ci-runner.md)。
- **只有改产品方向、推翻已记下的决定才等用户。** 外观与取舍由主会话（Claude）定，写进 issue / PR；门禁全绿就合（2026-10-24 用户：「我也不会看，你直接合并就行」）。
- **看得见的功能走独立审**（见下）。
- **issue 与 PR 用中文写**（团队的工作记录）；问题与合并请求模板的标题保持英文，给外部贡献者用。
- **图表的开发也在 KatanaConsole 开 issue 和 PR**（源头在这里）；合进 `main` 后再把图表历史同步到 KatanaViewChart。
- 用 `gh` 时只走 REST 接口（`gh api repos/<owner>/<repo>/issues`、`…/pulls`、`…/pulls/<n>/merge`），会话里没有 GraphQL。

## 独立审

用户看得见、要上手用的改动（新面板、新交互、外观变化）：门禁全过以后、合并之前，由没写这份代码的 Claude 审过再合，不等用户点（2026-10-24 用户定）。
改了界面的 PR，作者亲手在真实浏览器里把改的功能点一遍，贴点过之后的截图（标 commit SHA，不能只截首页）；截图是「点过」的证明，不是拿来比对对错的，维护者随机抽查（2026-11-17 用户定，取代 2026-10-28 的「不贴截图」；细则见 [测试](testing.md#改了界面自己点一遍贴截图)）。
不比截图基线；样子变没变交给 pixelgate（视觉回归，试点 #2130）。
组件库（KatanaUI 仓库、应用里的适配件 `src/ui/`、展示页）的改动例外：门禁过了就合，不要独立审（2026-11-14 用户定：太啰嗦，组件库要敏捷迭代）。

1. **自己点一遍、贴截图。** 作者在真实浏览器里把改的功能点一遍，截图贴进 PR（见上）。新功能默认不加浏览器测试；只有新出现「走不通就等于产品不能用」的流程才进冒烟集（见 [测试](testing.md#浏览器测试只留冒烟集)）。
2. **写清怎么验。** 在 PR 里写一段「怎么验」：从哪进、点什么、应该看到什么，和截图里点的是同一条路。
3. **独立审。** 由一个没写这份代码的 Claude 对照 diff、组件卡 / 参考产品与截图审一遍，在 PR 里留结论；审过、门禁全绿就合。审出不对就回到 issue 里对齐，不在 PR 里连改几版。

纯内部的改动（重构、测试、文档、CI）不用这一步。

## 看板

工作排在 GitHub Projects 的 [KatanaConsole 看板](https://github.com/orgs/XartLab/projects/1)（XartLab 组织），用法照 Linear：

- **状态（Status）：** Backlog → Ready → In progress → In review → Done。
  - Ready 放写清楚了、能直接开工的单。
  - 要用户拍板的留在 Backlog。
- **字段：**
  - Priority：组织的 issue 字段，Urgent / High / Medium / Low。
  - Size：XS–XL。
  - Estimate：数字。
  - Iteration：一周一个迭代，周一开始。
- **自动的部分：**
  - 本仓库新开或更新的 open issue 自动进 Backlog；子 issue 跟着父 issue 进看板。
  - PR 关联到 issue（正文写 `Closes #N`）时，那张 issue 进 In progress。
  - issue 关闭、PR 合并后进 Done。
  - PR 本身不进看板，看 issue 就够了。
- **会话里改不了看板：** 会话里的 `gh` 只能调仓库范围的接口，看板的字段改不了。挪状态、设优先级、排迭代要在网页上做（或用浏览器）。

## 一次提交只做一件事

一个修复、一个功能、一次重构或一次文档改动。提交说明里要用「和」连起两件事，就拆开。

## 提交说明

`feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀 + 中文主题，正文写改了什么、为什么。

## 对齐表

改 `docs/parity/` 只改行（状态、「我们这边」、issue 列、出处），**不要提交 `pnpm parity:fix` 算出的统计**：统计由 main 上的工作流
[parity-stats.yml](../../.github/workflows/parity-stats.yml) 重算并提交，PR 之间就不会在统计行上冲突（#1264）。
`pnpm parity:check` 只查行；本地想看统计用 `pnpm parity:fix`（看完别提交统计的改动）和 `pnpm parity:check:counts`。细则见[对齐表说明](../parity/README.md#怎么维护)。

## 合并：整批测、机械冲突自动解

main 一天合几十个 PR，冲突积得快，一个个跑全套门禁（2 核机器约 10 分钟）也慢。两条命令只做工具，不改合并的权限与分工（合并仍归指定的合并线程），都不推送、不改任何 PR 分支。

- **`pnpm merge:main [ref]`**：在当前分支上合进最新 `origin/main`（先 `git fetch origin main`，`--no-fetch` 跳过），机械冲突自动解，剩下的真冲突列出来、停下（退出码 1，合并停在进行中，解完 `git add` 再 `git commit`）。工作区要干净。
- **`pnpm merge:batch <PR号...>`**：从最新 main 起临时分支，按给的顺序逐个合进各 PR 的头，在合起来的结果上**只跑一次**门禁。绿了：这批都可以合，输出合出来的提交号（门禁结果照它记）。红了：前缀二分找出让它红的 PR（前面的加起来绿、加上它红，所以「各自绿、合起来红」归给后到的），去掉它再测，直到绿。有真冲突的 PR 跳过并记下。用完删临时分支，当前分支和工作区不变；报告写进系统临时目录下 `katana-merge-batch/merge-batch-<时间>.md`（命令结束时打印路径；`MERGE_BATCH_OUT` 可换），能直接贴进 PR 评论，各次门禁的日志在旁边的目录里。

**自动解的**（规则在 `scripts/merge/resolvers.mjs`）：

- 文案目录（`src` 下所有 `locales/*.po`，含 `src/panels/<面板>/locales`）：两边条目取并集，再跑 `pnpm i18n:extract` 去掉没人用的、排好序。同一条文案只有一边改过译文就取改过的那边；两边都改成不同的，取分支这一边并在输出里列出，请人确认。
- `docs/parity/` 统计表（各份表 `## 统计` 一节、README 开头的总表）：取 main 的；README 工作包表里只有数字格不同的行也取 main 的。
- `docs/parity/` 表格行：按第一列的编号（在所在小节里算）三方合并。两边改了不同的行都留，只有一边改过的取改过的，新增的行插在 main 里它前一行的后面（两边各自按编号升序的，合出来也按编号排）；只有两边把**同一行**改得不一样才算真冲突，那一行（只有那一行）留着冲突标记，输出里列出编号。表格外的文字、夹了文字的冲突块不碰。
- `docs/architecture/adr/README.md` 的索引表：按编号取并集、按编号排；同一编号两边写得不一样是真冲突，只那一行留标记。
- `docs/decisions.md`：按 `## ` 节（键是标题行）三方合并（#2432）。以 main 的节序为底，分支新加的节插在它在分支里后一节的前面，所以两边都在开头加的，main 的在前；两边加了一模一样的只留一份；节的原文照搬。已有的节只有一边改过的取改过的；同一节两边改得不一样、有一边删了节、两边新加的同名节正文不同、开头的说明两边都改了，是真冲突，整个文件留给人，输出里列出是哪一节。
- `.github/` 与 `scripts/ci/` 的冲突：取 main 的（main 删了的跟着删），输出列出丢掉的文件，并写「PR 里这些改动被丢掉了，要改基础设施请开 area:infra 票」。只管有冲突的文件；git 自己合得干净的改动不动。
- `.changes/unreleased/` 撞名的片段：分支这一边的改名（时间加一秒到不撞），内容不动。

解完 `merge:main` 跑 `pnpm lint:i18n` 与 `pnpm lint:docs` 确认机械部分没解坏（`--no-checks` 跳过）。

**不碰的**：其余一切冲突（代码、一边删了一边改了的文件、对齐表与 ADR 索引里同一行两边改得不一样的、决策记录里同一节两边改得不一样的、表格以外的其他文字）。拿不准宁可停下来列出，不自动解错。文本上没冲突的合并，若动了文案目录，也会跑 extract（译文随之带走）。

`merge:batch` 的门禁默认是 `pnpm test && pnpm typecheck && pnpm build`，再加要跑的 e2e 整份（`pnpm test:e2e <文件>`）：这批 PR 自己改到的 `e2e/**/*.spec.ts`，加上 `e2e/impact.json`（改动路径 → e2e 文件的显式映射表，逻辑在 `scripts/merge/e2e-impact.mjs`）命中的；命中超过 25 个文件时只跑 PR 改的 spec 加表里 `"*smoke*"` 的冒烟集，全量 e2e 交给 main 上的 CI；冒烟集本身超过 25 个时上限跟着涨到冒烟集的个数，不会把冒烟集砍掉。键前面加 `=` 是独占规则：被它命中的文件不再交给别的规则（`=**/locales/*.po`：各面板目录下的文案目录只触发语言相关的 spec，不触发那个面板的 spec）。新加 e2e 文件或新模块时，顺手补这张表。用环境变量换：
`MERGE_BATCH_GATE`（整串命令，环境里有 `MERGE_BATCH_PRS`、`MERGE_BATCH_E2E_FILES`）、`MERGE_BATCH_E2E_ARGS`、`MERGE_BATCH_INSTALL`（合出的结果改了 lockfile 时先跑的命令）、`MERGE_BATCH_OUT`（报告目录）。
合并后冲突的是 `@katanaview/market/wire` 总出口或 `@katanaview/market` 根出口的 import 行（依赖规则 `no-wire-barrel`、`no-market-barrel` 禁止再引它们，#2233、#2248）：取合并后的版本，跑 `pnpm codemod:wire-subpaths` 与 `pnpm codemod:market-subpaths` 再 `pnpm exec vp check --fix`，import 按模块拆好；脚本可重跑、幂等。

`merge:main` 的 `MERGE_MAIN_EXTRACT`、`MERGE_MAIN_CHECKS` 可换掉 extract 和检查命令（空串=不跑）。
门禁在合出的结果上串行跑，2 核机器上别同时跑两个 `merge:batch`。

### 积压按批合的做法（2026-12-08 用户定）

（从 `AGENTS.md`「提交纪律」挪来，原文照搬；规矩本身留在 AGENTS.md。）
从最新 main 起分支，用 `merge:main`（`node scripts/merge/merge-main.mjs refs/pr/<号> --no-fetch --no-checks`）把一批 PR 依次合进来，机械冲突自动解，真冲突的跳过、留给下一批，最后跑一次 `pnpm i18n:extract`。推成草稿 PR，CI 只在这一批上跑一次；绿了就 squash 合进 main，把批内的 PR 逐个关掉，注明合在了哪一批。合之前查一遍批次分支里没有冲突标记（`git grep -lE '^<<<<<<< '`）：2026-12-08 #1805 的分支自己就提交了带冲突标记的文件。

## 一票一个 worktree

（从 `AGENTS.md`「提交纪律」挪来，原文照搬。）
一台机器可以同时做几张没人认领、互不冲突（不改同一批文件、互相不卡）的票，每张票一个 worktree：
`git fetch origin && git worktree add ../KatanaConsole-wt/<票号> -b agent/<票号>-<短名> origin/main`，进去 `pnpm install`。
`node_modules`、草稿目录（AGENTS.md「开工前」里那个）、构建产物每个 worktree 各一份（pnpm 的全局内容仓库本来就是共享的，不用另配）；门禁在各自 worktree 里跑，一票一个 PR。
改同一批文件或互相卡的票串行做。PR 合了或放弃了：`git worktree remove ../KatanaConsole-wt/<票号>`、`git worktree prune`。

## 版本

语义化版本。1.0 之前公开接口还会变；破坏性的改动在 CHANGELOG 的 Changed 里标 **Breaking**。

## CHANGELOG

`CHANGELOG.md`（应用）、`packages/chart/CHANGELOG.md`（图表）与 `packages/market/CHANGELOG.md`（市场包）由 [changie](https://changie.dev)（MIT）从片段生成，配置在根目录 `.changie.yaml`。
以前每个 PR 都改 CHANGELOG 的「Unreleased」一节，并行的 PR 总在这里冲突；现在每条改动是一个独立的小文件，PR 之间不碰同一个文件。

- **记一条：** `pnpm changelog:new`，按提示选项目（`app`、`chart` 或 `market`）、类型（Added / Changed / Removed / Fixed），写正文。
  不想走提示就直接写：`pnpm changelog:new -i=false -j app -k Fixed -b "**粗体开头。** 后面的句子"`。
  片段落在 `.changes/unreleased/`，随 PR 一起提交。正文的写法见下面「写给谁、怎么写」。
- **看还没发的：** `pnpm changelog:preview` 打印带「Unreleased」一节的完整 CHANGELOG，不写文件。
- **发版：** `pnpm exec changie batch <版本> -j app`（图表用 `-j chart`）把片段合成 `.changes/<项目>/<版本>.md` 并删掉片段，
  需要时在这个文件里补一段导语；再 `pnpm exec changie merge` 重写三个 CHANGELOG。版本号的改法见 [桌面外壳 · 发版](desktop.md#发版)。
- **不要手改 `CHANGELOG.md`**：下次 merge 会覆盖。已发版本的内容改在 `.changes/<项目>/<版本>.md`，开头的说明改在 `.changes/header.tpl.md`。

### 写给谁、怎么写

（从 `AGENTS.md`「CHANGELOG」挪来，原文照搬。）

`CHANGELOG.md`（图表在 `packages/chart/CHANGELOG.md`）写给**用产品的人**，不写给读 diff 的开发者。用户能感觉到的改动，
在同一个改动里记一条：

- **结构。** 最新的在前；`## [版本]` 一节；节下按 `### Added` / `### Changed` / `### Removed` / `### Fixed` 排，空的不写（changie 按这个顺序生成）。
- **写法。** 英文；`- **粗体开头，先说功能。**` 后面跟几句完整、具体、平实的话，说清用户现在能做什么、它怎么表现。
  相关的小功能合成一条。
- **只写高层。** 不写内部名字、模块路径、事件名、架构词汇；用户会敲的公开名字（选项名、接口名）可以写。
- **放哪。** `Added` 是新能力；`Changed` 是老用户会注意到的行为变化，破坏性的标 **Breaking** 并写怎么改；`Fixed` 只记
  已发布版本里存在过的 bug。
- **不写。** 内部重构、测试、CI、只影响开发的改动。

## 推送

- KatanaConsole：改动走 PR（见上），不直接推 `main`。
- 图表仓库：源头在 `packages/chart`，用 `git subtree split --prefix=packages/chart -b chart-split` 拆出历史，
  `git push chart chart-split:main`。图表仓库被直接改过时，先用 subtree 的 rejoin 方式合回，保证是快进，不强推。
  详见图表的 [工作流程](../../packages/chart/docs/contributing/workflow.md)。
