# 任务提示词模板

派给子代理的提示词，照下面几份改尖括号里的内容，不每次从头写（4D 的「描述」，见 [AGENTS.md](../../AGENTS.md#人机协作4d)）。
这些模板来自 2026-10 派活时实际用过、交回来质量稳定的写法。共同的几段放在最后，每份都要带上。

模型（2026-11-21 用户定）：写代码、修 bug 派 Sonnet（high）；写规格、规划、终审派 Opus（medium）；调研派 Haiku（high）；评审只用 Sonnet 与 Opus，Haiku 不评审；不用最高推理档。

## 做一个功能

```text
你在 KatanaConsole（XartLab/KATANAview，React + TypeScript 交易图表前端）里做 issue #<N>：<一句话目标>。

工作副本：<路径>（分支 <feat/…>，基于最新 main）。先 `pnpm install --frozen-lockfile`，只在这个目录里改。

## 开工前读
- AGENTS.md。
- `pnpm decisions --issue <N>` 的适用条款和反例。审查时加 `--diff` 重算，按原文核实修订。
- issue #<N> 正文与评论：`gh api repos/XartLab/katanaview/issues/<N> --jq .body`。
- 参照：<#参照单 / 帮助页链接>，照它做，不另想设计。
- 要碰的代码：<目录与文件>；分层规则 .dependency-cruiser.cjs。
- 并行的工作：<另一个 agent 在做什么、会改哪里；你要给它留什么接口>。

## 已定的
- <用户或主会话已经定下的取舍，一条一行>。

## 要你定的（照参考产品定，写进 PR）
- <小选择>。

<硬约束、门禁、验证、文档与提交、最终报告：见「共同的几段」>
```

## 修一个偶发失败的测试

```text
你在 KatanaConsole 里修 issue #<N>：<测试文件> 里的 <测试名> 在全量跑时常失败，单独跑能过。

1. 先复现：高负载下（开 8～10 个 CPU 空转进程，`--repeat-each=30 --workers=1`）连跑，拿到失败率。
2. 证明根因：打日志或抓现场，说清是测试竞态（还没画完就读）还是产品 bug。
3. 修：测试竞态就修测试，等到用户看得见的状态稳定再读，不许放宽断言；产品 bug 就修产品并加一条稳定复现的测试。
4. 证明修好：同样负载下连跑至少 60 次，失败率为 0。
5. 只杀你自己起的进程（记下 PID），不要 `pkill -f`。

最终报告：根因与证据、修法、修前修后的失败率、门禁结果。
```

## 调研并写方案（不写代码）

```text
你在 KatanaConsole 里为 issue #<N> 做调研，写一份方案。这一步不写产品代码、不开 PR，用户要先看方案再定。

## 先读
- AGENTS.md、issue #<N>、相关决策记录（<编号>）、<要接的现有代码>。

## 要调研并给出建议的（每条写出处与读取日期，读不到的标「待核对」）
1. <问题一：先看哪些成熟做法>。
2. <问题二：要比较的候选（库、格式、做法），比较维度：维护状况、大小、类型定义、测试里怎么替身>。
3. 需要实测的就在自己的草稿目录里写基准，用数字说话。

## 交付
- 方案发成 #<N> 的一条评论：先结论和建议，再依据，字段用表格。
- 末尾列出要用户拍板的问题（不超过 5 个），每个带你的建议。
最终报告：评论链接，加 10 行以内的要点。
```

## 把 main 合进分支并解冲突

```text
<PR 链接> 的分支落后 main。请在 <分支> 上 `git merge origin/main`，解掉冲突（不许 rebase、不许 force push）。
- 两边都改了同一段逻辑、选哪边都会丢行为的，停下告诉我。
- 对齐表冲突：行的冲突按内容解；统计行冲突一律取 main 那边（统计由 main 上的工作流重算，不要 `pnpm parity:fix` 后提交），再 `pnpm parity:check`，用 `python3 scripts/parity/lost.py <分支>` 查有没有丢行。
- 合完跑门禁和改到的浏览器测试，推送，报告解了哪些文件、怎么解的。
```

## 共同的几段

每份提示词都带上，按任务删掉用不上的：

```text
## 硬约束
- 只参考 ATAS X / TradingView 的行为，不抄任何代码（TradingView、Lightweight Charts、OpenMarket、Vela、OpenAlgo、OpenAlice 都不许抄）。出处与读取日期写进注释。
- 不画假数据；面板改动走 ctx.dispatch / controller.panelAction；台账改动只走 ledgerAction；下单只经 Execution Gateway。
- 分层只许往下依赖（.dependency-cruiser.cjs）；不保留兼容层；快捷键加进 src/hotkeys/hotkey-table.ts。
- 无分号、单引号、行宽 120；改完 `pnpm exec vp check --fix`；Oxlint 零提示；React 写法照 AGENTS.md。
- 外观照 src/ui，用 token。不加新依赖，除非现有的做不到并在 PR 里说明；版本选发布满两周的、写死。
- 逐条过 docs/agents/invariants.md（不变量清单），碰到的在 PR 里写怎么守住的。
- 不改枢纽文件，除非这张票就是改它的（AGENTS.md「枢纽文件串行」）；要改先停下报告。

## 门禁（照 AGENTS.md「门禁」：每个 PR 轻，整批合并前重）
- 边改边跑：只跑改到的那块的单测（`pnpm exec vp test run <目录>`），或 `pnpm test:quick`。
- 推送前：`pnpm test:quick` 与 `pnpm typecheck`；动了界面加跟改动相关的那一个 e2e 文件、只跑 `dpr-1`（`--project dpr-1`）；动了图表或画布上画的东西，那个文件跑两种缩放。改遍全仓库的重构跑一次全量 `pnpm test`，e2e 只跑冒烟集的 `dpr-1`。全套与打包留给整批合并前的 `pnpm merge:batch`，worker 不跑。
- 只改了翻译、文档、更新记录片段：只跑 `pnpm lint:i18n` / `pnpm lint:docs`。
- 更新记录用非交互的写法，不手写文件名：`pnpm changelog:new -i=false -j app -k Added -b "**…**"`。
- 浏览器测试：`E2E_PORT=<自己的端口> pnpm exec playwright test <spec>`（图表包用 `CHART_E2E_PORT`）。几个工作副本同时跑时各用各的端口；
  测试不会复用别人起的服务器，端口被占就直接报错。长的放后台再轮询。
- 所有工作副本共用一份 `git stash`：不许用 stash（别的副本 `stash pop` 会把你的改动弹走）。临时关掉功能做正面证明，就直接改文件再改回来。
- 不比截图基线：画布上画的东西用像素断言证明（读画布像素，断言看得见的颜色、位置、长度），照 `e2e/chart-volume-profile-drawing.spec.ts` 的写法。
- 正面证明：每个新测试临时把对应功能关掉，确认会失败，再恢复；在 PR 里写明。

## 验证
- 看得见的功能在真实页面里走一遍：`pnpm dev:all`（界面和带模拟行情的本机服务一起起；`build` + `vp preview` 连不上服务），自己的端口与交接文件（命令见[测试](../contributing/testing.md#浏览器里验证用什么)），记 PID 只杀自己的；控制台无报错。
- 在 PR 里写「怎么验」：从哪进、点什么、应该看到什么（给独立审用）。

## 文档与提交
- 用户文档（docs/user/，中文）、对齐表（只改行、不提交 `pnpm parity:fix` 算出的统计，改完跑 `pnpm parity:check`）、CHANGELOG 片段（`pnpm changelog:new`，英文）。
- 一次提交一件事；`feat:` / `fix:` / `test:` / `docs:` / `refactor:` 前缀 + 中文主题，主题和正文之间空一行；带 AI 署名行。
- 推送不许 force push；PR 正文中文，写做了什么、取舍、测了什么、没测什么；做完整单写 `Closes #<N>`，只做一部分写 `Refs #<N>`。
- PR 正文、issue 评论这类要 `-F body=@文件` 传的文本，写到自己工作副本的草稿目录（AGENTS.md「开工前」第 1 条那个目录，下面记作 `<草稿目录>`）下，文件名带 PR 或票号（如 `<草稿目录>/pr-1873-body.md`），不用 `/tmp` 下的通用文件名（多个 worker 同时写会互相覆盖）；PATCH 之后读回来，核对 `Closes #N` 是这张票。（2026-11-14 #1873 正文被 #1881 的覆盖，合并时会关错 issue。）
- 不合并、不碰 main、不动别的工作副本。

## 遇到问题
- 能照参考产品定的小选择自己定，写进 PR；真正要用户拍板的，停下列出并带建议。

## 最终报告（简短）
PR 链接、改了哪些层、门禁与浏览器测试结果、真实页面验证、正面证明、没验证的、要我决定的事。
```
