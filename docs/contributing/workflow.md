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
  按本地门禁合并：跟 CI 同样的几项都过（截图比对除外），CI 恢复后在 `main` 上跑一次「Update screenshots」更新截图基线。有意改了外观的 PR 打 `update-screenshots` 标签生成新基线（见 [测试](testing.md)）。
  CI 可以改到自托管 runner 上跑，见 [在自托管 runner 上跑 CI](ci-runner.md)。
- **只有改产品方向、推翻已记下的决定才等用户。** 外观与取舍由主会话（Claude）定，写进 issue / PR；门禁全绿就合（2026-10-24 用户：「我也不会看，你直接合并就行」）。
- **看得见的功能走截图验收**（见下）。
- **issue 与 PR 用中文写**（团队的工作记录）；问题与合并请求模板的标题保持英文，给外部贡献者用。
- **图表的开发也在 KatanaConsole 开 issue 和 PR**（源头在这里）；合进 `main` 后再把图表历史同步到 KatanaViewChart。
- 用 `gh` 时只走 REST 接口（`gh api repos/<owner>/<repo>/issues`、`…/pulls`、`…/pulls/<n>/merge`），会话里没有 GraphQL。

## 截图验收

用户看得见、要上手用的改动（新面板、新交互、外观变化）：门禁全过以后、合并之前，用截图证明它对，不等用户点（2026-10-24 用户定）。

1. **截图。** `pnpm dev:all` 起界面和带模拟行情的本机服务，用 agent-browser 走一遍真实流程，截改动前后的图；对齐参考产品的，再贴一张与参考产品并排的图（参考图写出处与读取日期）。
2. **写清怎么验。** 在 PR 里写一段「怎么验」：从哪进、点什么、应该看到什么，和浏览器测试走的是同一条路。
3. **独立审。** 由一个没写这份代码的 Claude 对照截图、组件卡 / 参考产品与 diff 审一遍，在 PR 里留结论；审过、门禁全绿就合。审出不对就回到 issue 里对齐，不在 PR 里连改几版。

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

## 版本

语义化版本。1.0 之前公开接口还会变；破坏性的改动在 CHANGELOG 的 Changed 里标 **Breaking**。

## CHANGELOG

`CHANGELOG.md`（应用）、`packages/chart/CHANGELOG.md`（图表）与 `packages/market/CHANGELOG.md`（市场包）由 [changie](https://changie.dev)（MIT）从片段生成，配置在根目录 `.changie.yaml`。
以前每个 PR 都改 CHANGELOG 的「Unreleased」一节，并行的 PR 总在这里冲突；现在每条改动是一个独立的小文件，PR 之间不碰同一个文件。

- **记一条：** `pnpm changelog:new`，按提示选项目（`app`、`chart` 或 `market`）、类型（Added / Changed / Removed / Fixed），写正文。
  不想走提示就直接写：`pnpm changelog:new -i=false -j app -k Fixed -b "**粗体开头。** 后面的句子"`。
  片段落在 `.changes/unreleased/`，随 PR 一起提交。正文的写法照 [AGENTS.md](../../AGENTS.md) 的 CHANGELOG 一节（英文、粗体开头、只写高层）。
- **看还没发的：** `pnpm changelog:preview` 打印带「Unreleased」一节的完整 CHANGELOG，不写文件。
- **发版：** `pnpm exec changie batch <版本> -j app`（图表用 `-j chart`）把片段合成 `.changes/<项目>/<版本>.md` 并删掉片段，
  需要时在这个文件里补一段导语；再 `pnpm exec changie merge` 重写三个 CHANGELOG。版本号的改法见 [桌面外壳 · 发版](desktop.md#发版)。
- **不要手改 `CHANGELOG.md`**：下次 merge 会覆盖。已发版本的内容改在 `.changes/<项目>/<版本>.md`，开头的说明改在 `.changes/header.tpl.md`。

## 推送

- KatanaConsole：改动走 PR（见上），不直接推 `main`。
- 图表仓库：源头在 `packages/chart`，用 `git subtree split --prefix=packages/chart -b chart-split` 拆出历史，
  `git push chart chart-split:main`。图表仓库被直接改过时，先用 subtree 的 rejoin 方式合回，保证是快进，不强推。
  详见图表的 [工作流程](../../packages/chart/docs/contributing/workflow.md)。
