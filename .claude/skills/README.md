# 随仓库带的 Claude Code 技能

这里的技能跟仓库走：任何人 clone 下来、任何云端会话打开这个仓库，Claude Code 都会自动发现它们，不用装插件。
收**辅助思考**的技能，加上规格驱动开发用的 `to-spec`、`to-tickets` 两个（2026-10-24 Curry 定下规格驱动开发，见 `AGENTS.md`「规格与拆票」）。
不收其他流程框架：不新增文档体系、不往仓库里写报告；`to-spec`、`to-tickets` 的产出就是 GitHub issue，不落文件。
仓库自己的规则（`AGENTS.md`）跟技能冲突时，以 `AGENTS.md` 为准。

| 技能 | 什么时候用 | 来源 |
| --- | --- | --- |
| `grilling` | 用户要求「拷问」一个计划或设计时，按决策树一轮一轮提问，每题附推荐答案 | mattpocock/skills `skills/productivity/grilling` |
| `codebase-design` | 设计或调整模块接口、找接缝（seam）、让代码更好测时，用「深模块」这套词汇 | mattpocock/skills `skills/engineering/codebase-design` |
| `diagnosing-bugs` | 难查的 bug 与性能回退：先造一个能稳定变红的反馈回路，再复现、缩小、列假设、插桩、修、清理 | mattpocock/skills `skills/engineering/diagnosing-bugs` |
| `verification-before-completion` | 说「好了 / 过了 / 修好了」之前，先跑能证明它的命令并看输出 | obra/superpowers `skills/verification-before-completion` |
| `receiving-code-review` | 收到评审意见时先核实再改，不客套、不盲从，错的意见给出技术理由 | obra/superpowers `skills/receiving-code-review` |
| `explain-the-number` | 报告或采信一个测出来的数（加速、回退、吞吐、回测结果）之前：说出它的瓶颈，排除它量的是别的东西 | cursor/plugins `pstack/skills/principle-explain-the-number` |
| `benchmark-checklist` | 跑性能测试、报加速或回退时，逐条过七问（瓶颈、调优、物理上限、报错、复现、占比、活真干了没有） | cursor/plugins `pstack/skills/benchmark-checklist` |
| `blast-radius` | 改动上线前找它会在 diff 之外弄坏什么，并把它安全所依赖的那一条事实用真代码跑出来 | cursor/plugins `pstack/skills/blast-radius` |
| `attack-the-premise` | 同一个前提下的两次修复都没过同一道门禁时，先写下并检验这个前提，再修第三次 | cursor/plugins `pstack/skills/principle-attack-the-premise` |
| `interrogate` | 对抗审查一个改动（碰下单/风控/判定路径的 PR 合并前那道独立审查也用它）：Opus、Sonnet 子代理各审一遍，能用时加内置 `/code-review`、Copilot、Codex 当别家模型，主会话按「改 / 斟酌 / 记下 / 驳回」分类 | cursor/plugins `pstack/skills/interrogate` |
| `to-spec` | 一个要拆成几张票的功能：把已对齐的设计写成规格，发成父 issue | mattpocock/skills `skills/engineering/to-spec` |
| `to-tickets` | 把规格拆成竖切小票（子 issue + 阻塞关系），每张写死判定命令 | mattpocock/skills `skills/engineering/to-tickets` |

## 出处与改动

- mattpocock/skills，MIT，Copyright (c) 2026 Matt Pocock，取自 commit `5beb35b`（2026-10-22 读取），许可证全文
  [LICENSE-mattpocock-skills.txt](LICENSE-mattpocock-skills.txt)。
- obra/superpowers，MIT，Copyright (c) 2025 Jesse Vincent，取自 commit `2ce8aa1`（2026-10-22 读取），许可证全文
  [LICENSE-superpowers.txt](LICENSE-superpowers.txt)。
- cursor/plugins 的 pstack，MIT，Copyright (c) 2026 Lauren Tan，取自 commit `9580c23`（2026-10-24 读取），许可证全文
  [LICENSE-pstack.txt](LICENSE-pstack.txt)。四个技能的改动：目录名与 `name` 去掉 `principle-` 前缀；去掉 `disable-model-invocation`，让它们像其他辅助思考技能一样自动触发；
  指向本仓没带的 pstack 技能的链接改成加粗的技能名（`blast-radius` 里提到的 `how`、`why`、`arena`、`unslop` 本仓也没带，照字面理解即可）。其余逐字未改。
  `interrogate` 改成 Claude Code 能跑的样子：审查员从 Cursor 的 `claude-opus`/`grok` 换成 Agent 工具的 `opus`/`sonnet`（可选 `fable`），去掉 `pstack-models.mdc` 配置与模型回退规则；补了别家模型座位（内置 `/code-review`、仓库开了的 Codex GitHub 审查、Copilot PR 审查、本机有 Codex 时的 `codex-plugin-cc`）；自动审查评论当一位审查员一起分类，审查本身不改代码；结论按仓库规矩贴在 PR 上；审查员可以在草稿目录跑测试和一次性脚本来证明缺陷（`references/reviewer-prompt.md` 加了一段）。`references/` 其余三份逐字未改。
- 改动：去掉了只给 Codex 用的 `agents/openai.yaml`；`diagnosing-bugs` 去掉了 `scripts/hitl-loop.template.sh`，正文里两处引用改成一句描述。其余逐字未改。

## 没收的，和为什么

- superpowers 整个插件：它的 SessionStart 钩子要求每次回答前都先走技能；`brainstorming`、`writing-plans` 把设计稿和计划写进
  `docs/superpowers/`，`test-driven-development` 要求任何实现前都先走它。这些是强制流程和新文档体系。
- superpowers 的 `systematic-debugging`：跟 `diagnosing-bugs` 重叠，后者更短、以反馈回路为先，跟两个仓库「先复现再修」的规矩一致。
- mattpocock 的 `triage`、`wayfinder`、`implement`、`pr`、`retro` 等：流程技能，只能手动调用；需要的人在本机装插件
  `mattpocock-skills` 自己用（装了插件的人会看到 `grilling` 等三个技能各出现两份，一份带插件前缀，内容相同）。`research`、`handoff`、`domain-modeling` 会往仓库里写文档；`tdd` 要求写测试前先跟用户确认接缝，
  跟线程自主推进冲突；`code-review` 要开子代理，Claude Code 已自带 `/code-review`。

- pstack 的 `arena`、`swarm`：2026-10-24 拿 k-atana #255（PR #511）实测。arena（Opus、Sonnet、Fable 各做一份，评委打分、选底、嫁接）比单 agent 多花约 2.5 倍 token（+41 万），换来一处改进和三个用例；同一份单 agent 产出交给 `interrogate`（+23 万 token、2.5 分钟）也抓到了那一处，另外抓到四个 arena 三份实现都漏掉的真缺陷；合并后 Codex 的 GitHub 审查又找出一处 Claude 审查员都没看出的（重新买入后拿上一轮持仓的成本），别家模型那一座值得留。我们的票设计已定死、判定命令写死，多做几份只是同一设计的几种写法，择优嫁接的价值小；该花的钱花在审查上。`swarm` 就是「并行开子代理、汇总报告」，Claude Code 的 Agent 工具与 `agent_queue.py` 领单已经覆盖。
- pstack 的其余部分：`poteto-mode`（23 个 playbook）、`reflect` 依赖 Cursor 的多模型分派、bugbot、automations；
  约 30 个 `principle-*` 大多跟已带的技能或 `AGENTS.md` 重复（`prove-it-works` ≈ `verification-before-completion`，`fix-root-causes` ≈ `diagnosing-bugs`，
  `laziness-protocol`、`subtract-before-you-add` ≈ 仓库规则「最简单方案、废弃代码直接删」）。只收了这里没有的四个：数要讲清来由、性能测试七问、改动的波及面、两次失败先疑前提。

## 更新

以组织技能库 [XartLab/Agentskills](https://github.com/XartLab/Agentskills) 的 `external/` 为准（2026-10-24 起）。要改或要跟上游更新，先在那里改（走那个仓库的 issue 和 PR），再把目录整个复制过来；不在这里单独改。项目流程另有 `katana-tickets`、`katana-merge` 两个技能在那个仓库的 `profiles/katana/skills/` 里。
