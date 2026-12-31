# 随仓库带的 Claude Code 技能

这里的技能跟仓库走：任何人 clone 下来、任何云端会话打开这个仓库，Claude Code 都会自动发现它们，不用装插件。
收**辅助思考**的技能，加上规格驱动开发用的 `to-spec`、`to-tickets` 两个（2026-10-24 Curry 定下规格驱动开发，见 `AGENTS.md`「规格与拆票」）。
不收其他流程框架：不新增文档体系、不往仓库里写报告；`to-spec`、`to-tickets` 的产出就是 GitHub issue，不落文件。
唯一例外是软件工厂（`factory`，2026-10-31 用户定，见 `docs/decisions.md`）：它的运行状态写在 `factory/jobs/`，不进仓库。
仓库自己的规则（`AGENTS.md`）跟技能冲突时，以 `AGENTS.md` 为准。

## 带了哪些

| 技能 | 什么时候用 | 来源 |
| --- | --- | --- |
| `grilling` | 用户要求「拷问」一个计划或设计时，按决策树一轮一轮提问，每题附推荐答案 | mattpocock/skills |
| `codebase-design` | 设计或调整模块接口、找接缝（seam）、让代码更好测时，用「深模块」这套词汇 | mattpocock/skills |
| `diagnosing-bugs` | 难查的 bug 与性能回退：先造一个能稳定变红的反馈回路，再复现、缩小、列假设、插桩、修、清理 | mattpocock/skills |
| `to-spec` | 一个要拆成几张票的功能：把已对齐的设计写成规格，发成父 issue | mattpocock/skills |
| `to-tickets` | 把规格拆成竖切小票（子 issue + 阻塞关系），每张写死判定命令 | mattpocock/skills |
| `verification-before-completion` | 说「好了 / 过了 / 修好了」之前，先跑能证明它的命令并看输出 | obra/superpowers |
| `receiving-code-review` | 收到评审意见时先核实再改，不客套、不盲从，错的意见给出技术理由 | obra/superpowers |
| `interrogate` | 对抗审查一个改动（多模型对抗审查）。审阅者与别家模型座位见 [`.agents/pstack-models.md`](../../.agents/pstack-models.md) | pstack |
| `explain-the-number` | 报告或采信一个测出来的数（加速、回退、吞吐、回测结果）之前，说出它的瓶颈，排除它量的是别的东西 | pstack |
| `benchmark-checklist` | 跑性能测试、报加速或回退时逐条过检查项 | pstack |
| `blast-radius` | 改动上线前找它会在 diff 之外弄坏什么，并把安全所依赖的事实用真代码跑出来 | pstack |
| `attack-the-premise` | 同一个前提下的两次修复都没过同一道门禁时，先检验这个前提 | pstack |
| `factory` | `/factory run` 把贴了 `factory` 标签的 issue 逐张做成 PR；`/factory plan <目标>` 先盲规划再拆票。脚本与配置在 [`factory/`](../../factory)，agent 在 `.claude/agents/` | XartLab/Agentskills `issue-factory`（GPL-3.0，改编自 zazencodes） |

上面几个 pstack 技能正文里链到的兄弟技能也一起带了，链接才不断：`how`、`why`、`unslop`、`arena`、`prove-it-works`、`fix-root-causes`、
`laziness-protocol`、`build-the-lever`、`encode-lessons-in-structure`、`redesign-from-first-principles`、
`separate-before-serializing-shared-state`、`show-me-your-work`。其中 `arena` 带着只为链接完整：2026-10-24 在 k-atana #255（k-atana PR #511）实测，
arena 比单 agent 多花约 2.5 倍 token，换来的改进 `interrogate` 也抓到了；我们的票设计已定死，钱花在审查上。审查仍然用 `interrogate`。

## 界面技能（2026-12-02，#2524）

Emil Kowalski 的界面技能（emilkowalski/skills，MIT，Copyright (c) 2026 Emil Kowalski，提交 `cdc447a`，说明页 aiforui.dev/skills），许可证全文
[LICENSE-emilkowalski-skills.txt](LICENSE-emilkowalski-skills.txt)。从 XartLab/KatanaUI 的 `.claude/skills/` 原样复制（KatanaUI#279），不经 Agentskills。
这是「怎么把界面做对」的手艺，不是流程框架：不新增文档体系；`learn-taste` 原文要写的 `DESIGN.md` 我们不写，见 `AGENTS.md`「界面技能」。

收了 16 个：`emil-design-eng`、`prototype`、`animate`、`choreograph`、`break-ui`、`review-animations`、`learn-taste`、`animation-performance`、
`animation-vocabulary`、`remove-animations`、`improve-animations`、`find-animation-opportunities`、`pick-ui-library`、`ask-emil`、`gestures`、`apple-design`。
没收：`animate-expo`、`write-swift`、`mobile-native`、`ask-sonner`（没有 Expo / Swift / 手机端，也没用 Sonner）。
其中 `prototype`、`review-animations`、`learn-taste`、`pick-ui-library`、`ask-emil` 在上游标了不自动触发，要照 `AGENTS.md` 的表主动读文件。
更新：先更新 KatanaUI 那份，再整目录覆盖过来，改这里的提交号。

### 界面文案与交互控件（2026-12-31，用户定）

cuvii 的 `wording`（按钮、报错、确认、状态怎么写）和 `controls`（点击范围、焦点、校验时机、提交中的状态），来自 thecuvii/skills
（MIT，Copyright (c) 2026 cuvii，提交 `bfd1155`，说明页 cuvii.dev/skills），许可证全文 [LICENSE-cuvii-skills.txt](LICENSE-cuvii-skills.txt)。原样复制，没有改动。
什么时候读、哪几条不照它，见 [界面技能](../../docs/agents/ui-skills.md)。
没收：`typography`（字号归 KatanaUI 的 token 定，它的正文建议比看盘界面大）、`code-review`（跟本仓库的审查规则重复，又和 Claude Code 自带技能同名）。
更新：整目录覆盖过来，改这里的提交号。

## 本仓库自己写的

| 技能 | 什么时候用 |
| --- | --- |
| `design-system` | 新建或改任何看得见的东西之前：界面分几层、该用哪个现成件、哪些写法会被拦下 |
| `verify-katanaview` | 在真实浏览器里起工作台、照功能地图从用户视角走一遍并留证据：验证看得见的改动、复现界面问题、盘点哪里该减该修。照 pstack 的 `create-verification-skill` 为本仓库生成（2026-11-19），功能地图在 [`verify-katanaview/features/`](verify-katanaview/features/README.md)，改了功能的入口或路径时同一个 PR 里改地图。 |

## 出处

全部以组织技能库 [XartLab/Agentskills](https://github.com/XartLab/Agentskills) 为准，从它的 commit `682375b`（2026-10-28）复制：

- mattpocock/skills（MIT，Copyright (c) 2026 Matt Pocock）与 obra/superpowers（MIT，Copyright (c) 2025 Jesse Vincent）在 `external/` 下，
  许可证全文 [LICENSE-mattpocock-skills.txt](LICENSE-mattpocock-skills.txt)、[LICENSE-superpowers.txt](LICENSE-superpowers.txt)。
- pstack 是 Agentskills #47 对 cursor/plugins `ab69380` 的中文适配（OMP、Codex、Claude Code 通用），MIT，Copyright (c) 2026 Lauren Tan；
  每个技能目录自带 `LICENSE` 与上游出处 `SOURCE.json`。模型与并发按宿主实际能力走（`references/host-adapter.md`），本仓的角色表在 `.agents/pstack-models.md`。
- 安装器在每个目录里写的来源记录 `.agentskills` 不拷进来：它的文件哈希会撞上 gitleaks 的 token 规则（`references/sources/sentry.md` 的哈希被当成 Sentry token，k-atana #1092 实测）。核对漂移就拿上面的 commit 重装一遍再 diff。
- 本仓的改动只有一处：`diagnosing-bugs`、`codebase-design` 里的术语表路径从 `GLOSSARY.md` 改成本仓的 `docs/glossary.md`（#810 把术语表移进了 docs），
  更新时别把这处改动覆盖掉。

## 没收的，和为什么

- superpowers 整个插件：它的 SessionStart 钩子要求每次回答前都先走技能；`brainstorming`、`writing-plans` 把设计稿和计划写进
  `docs/superpowers/`，`test-driven-development` 要求任何实现前都先走它。这些是强制流程和新文档体系。`systematic-debugging` 跟 `diagnosing-bugs` 重叠。
- mattpocock 的 `triage`、`wayfinder`、`implement`、`pr`、`retro` 等流程技能：只能手动调用，需要的人在本机装插件 `mattpocock-skills`。
- pstack 的其余部分（`poteto-mode`、`swarm`、`reflect`、Benny 工作流和其余原则）：要用的在本机从技能库装全量，
  `python <Agentskills>/scripts/skills_install.py --agent claude --collection pstack`（Codex 用 `--agent codex`）。`swarm` 就是并行开子代理汇总，
  Agent 工具与 `agent_queue.py` 领单已覆盖；其余原则多跟已带的技能或 `AGENTS.md` 重复。

## 更新

先在 Agentskills 改（走那个仓库的 issue 和 PR），再把目录整个复制过来，不在这里单独改。复制用它的安装器装到临时目录，再拷上表里的目录（不拷 `.agentskills`）：

```sh
python <Agentskills>/scripts/skills_install.py --agent claude --skill-dir <临时目录> --collection all --profile katana
```

项目流程另有 `katana-tickets`、`katana-merge` 两个技能在 Agentskills 的 `profiles/katana/skills/` 里，不随仓库带。
