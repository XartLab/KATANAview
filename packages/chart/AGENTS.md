# KatanaViewChart Agent 指南

给参与图表引擎开发的 AI Agent（Claude Code、Codex 等）的工作指南。文中「用户」指指挥这次工作的人。结构照 Vela 的 Agent Guide。

图表的行为大多是看得见、跑起来才知道的：画得清不清、手感对不对，只读代码确认不了。文档入口是 [docs/index.md](docs/index.md)。

> 这个包的源头在 KatanaConsole 的 `packages/chart`，带历史拆到 KatanaViewChart。在 Console 里工作时，Console 根目录的
> `AGENTS.md` 同样适用（结构检查、文档链接检查都在 Console 的门禁里跑）。

## 开工前

1. **草稿目录。** 临时文件放 `.scratchpad/`（已忽略），仓库里任何东西都不引用它。
2. **浏览器。** 先确认 Playwright 与 Chromium 能跑；跑不了要先告诉用户这次的验证弱。
3. **先读。** [docs/index.md](docs/index.md) 的阅读路线、要动的那层的架构文档、相关的 [决策记录](docs/architecture/adr/README.md)。

## 工作循环

1. **先读再动。** 读这次真正要碰的代码与它所在那层的规则（[边界与不变量](docs/architecture/boundaries.md)），定下放在哪一层。
2. **先查参考，先对齐方向。** TradingView / lightweight-charts / Vela / OpenMarket 怎么做：读、量、记出处，不抄代码。
   带着建议问用户，不没对齐就连做几个版本。
3. **有风险的先单独落地。** 重构先单独过门禁、单独提交，再在上面加功能。
4. **在对的那层做最小的正确改动。** 往图上加东西只走可画层；render 只读 `Frame`；model 不知道动画。
5. **过门禁**，再**在浏览器里证明**。
6. **找根因，不信顺利的路径**，包括自己的产出。

## 门禁

- `pnpm check`：格式与代码检查（Vite+ 的 `vp check`：Oxfmt + Oxlint，有一条提示就不过）。
- `pnpm test`：单测（Vitest）。
- `pnpm typecheck`：类型。
- `pnpm e2e`：浏览器测试（画布尺寸、截图对比、交互、接口）；截图基线在 Playwright 官方镜像（`mcr.microsoft.com/playwright:v1.56.1-noble`）里生成与比对，跟 CI 一样；
  有意改外观时在 Console 触发 Update screenshots 工作流，逐张看过新基线再合并。

在 Console 根目录还要过 `pnpm test`（含命名、分层、文档链接检查）与 `pnpm build`。少过一项都不算完成。

## 测试与验证

- **正面证明。** 每个功能都要有一项「功能不在就会失败」的检查；新加的测试临时把功能关掉，确认它会失败。
- **测看到的。** 画法用记录型画布断言画了什么；外观用截图对比；手感用浏览器测试断言真实的帧变化。
- **真验证才说做完。** 说「修好了」「能用」之前必须真跑过；跑不了就标**未验证**。
- 画面、手感和浏览器测试里显示的行情，只能来自录下的真实行情（`e2e/fixtures/`，标明来源与录制时间，只在测试里用）或本机服务的模拟行情，不许现编。
- 检查纯计算的单测，可以用手搭的短序列对手算值，但要在测试里（注释或用例名）写出这些手算值是怎么算出来的。

详见 [测试](docs/contributing/testing.md)。

## 代码规则

- 分层与依赖方向见 [边界与不变量](docs/architecture/boundaries.md)；往哪里加东西见 [架构总览](docs/architecture/overview.md)。
- 文件与目录名短横线小写，一个文件一个职责，单测跟源文件放一起。
- TypeScript strict；无分号、单引号、行宽 120。格式与代码检查交给 Vite+（配置在 `vite.config.ts`）：改完跑 `pnpm exec vp check --fix`；
  真要豁免一处代码检查，写 `// oxlint-disable-next-line <规则>`，上一行写为什么。
- 常数集中、带单位、带出处；画法与手感的参数改了，同步改 [渲染](docs/architecture/rendering.md) / [动效](docs/architecture/motion.md) /
  [交互](docs/architecture/interaction.md)。
- 不画假数据；性能数字不上图；不保留兼容层。

## 文档与 CHANGELOG

- 改了公开接口、选项、默认值、画法或手感参数，同一个提交里改 `docs/` 对应的页；架构上的决定加一条决策记录。
- 用户能感觉到的改动在 KatanaConsole 根目录用 `pnpm changelog:new` 记一条片段（项目选 `chart`；[CHANGELOG.md](CHANGELOG.md) 发版时由 changie 生成，不手改）：英文、粗体开头先说功能、只写高层、不写内部名字。

## 提交纪律

每件事先在 KatanaConsole 开 issue，每个改动走 PR（CI 全绿、squash 合并）；一次提交只做一件事；`feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀 + 中文主题，正文写改了什么、为什么；只提交这次改动的文件。
