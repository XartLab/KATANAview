# 领域文档

技能在读代码、写 issue、起测试名之前怎么用这个仓库的术语表与决策记录。

## 先读这些

在仓库根用 `pnpm decisions "任务原意"` 或 `pnpm decisions --issue 票号` 查本次范围。`--file 路径` 可重复，`--diff` 加上相对主干分叉点的已提交、未提交、删除与未跟踪文件。无参数只查差异。票号走 GitHub REST，标题、目标首段和正文点名的 ADR 只作匹配，评论、相关 PR 和原条仍由主会话核对。工厂 `job prompt` 自动按原票查，从规格阶段起再看工作树差异。

先核对同一市场、账户模式、时间与对象，再查原文开头的修订。局部取代只改被点名的条款。试行、提议、记录缺失和未匹配路径单列，时间顺序不裁决冲突。既定事项由主会话直接沿用，确实没有依据的取舍才请人定。工具输出是检索线索，不能证明实现或验收。

从[流程索引](../product/journeys.md)按用户结果确定受影响的环节。没有票号也能传流程编号和路径。工具会关联同一流程的两端，解析改动文件的直接引用、重新导出和字面量动态导入。跨进程调用、动态拼接、实际权限和界面结果仍要沿用户入口核实。

新增应用层、面板、包、服务模块在 [routes.mjs](../../scripts/decisions/routes.mjs) 的 `owns` 登记，`flows` 使用产品稿已有编号。新增规则要有 `tests` 或人工复核项 `probe`。能静态判定的约束在 [guard.mjs](../../scripts/decisions/guard.mjs) 或已有结构检查执行，补会失败的反例。`pnpm lint:decisions` 检查索引和代码边界，结构门禁也会全仓检查。相关测试按域选取，不代表整条 ADR 已经证明。

交接写清本次最终结果、跨层读写双方和最能暴露错误的反例。审查从原票和实际差异重新查。父票要用最终用户入口的证据关闭，子票只证明自己的范围。

- [glossary-map.md](../glossary-map.md)：列出两个上下文（控制台、图表引擎）各自的术语表，读跟这次的事相关的那份。
- 决策记录（ADR）：应用的在 [docs/architecture/adr](../architecture/adr/README.md)，图表引擎的在
  [packages/chart/docs/architecture/adr](../../packages/chart/docs/architecture/adr/README.md)。读跟要动的那块相关的。
- [decisions.md](../decisions.md)：按时间记用户确认过的决定，读跟这次的事相关的条目。

术语表还没建、或者某份不存在，就安静跳过，不提醒、不预先去建。`/domain-modeling`（经 `/grill-with-docs`、
`/improve-codebase-architecture` 走到）在真定下术语或决定时才建。

## 结构

```
/
├── docs/
│   ├── glossary-map.md                 ← 两个上下文的地图
│   ├── glossary.md                     ← 控制台（应用 + 行情包）的术语
│   ├── decisions.md                    ← 用户确认过的决定，按时间
│   └── architecture/adr/               ← 应用的决策记录
└── packages/chart/
    ├── GLOSSARY.md                     ← 图表引擎的术语（拆到 KatanaViewChart 时跟着走）
    └── docs/architecture/adr/          ← 图表引擎的决策记录
```

## 用术语表里的词

产出里提到领域概念（issue 标题、重构建议、假设、测试名），用术语表定下的词，不换成它列在「避免」里的同义词。
术语写成「中文词（代码里的名字）」，比如「档（level）」「画家（painter）」，中文用在文档与对话，代码里的名字用在代码。
需要的概念术语表里没有：要么是在造项目里不用的词（重新想想），要么真是个缺口（记下来交给 `/domain-modeling`）。

## 写决策记录

- 格式照各自目录 README 的约定（编号、状态与来源、背景、决定、后果与取舍、不变量），不用 `/domain-modeling` 自带的 ADR 模板。
- 应用层面的写进 `docs/architecture/adr/`，图表引擎的写进 `packages/chart/docs/architecture/adr/`；加一条同时更新那个目录 README 的索引。
- 用户确认的决定先按时间记进 `decisions.md`；其中难以回头的架构决定再写成一条 ADR。
- 新增 ADR、长期规则或规范入口时在 [routes.mjs](../../scripts/decisions/routes.mjs) 关联任务词、文件边界和现有验收入口。应用编号直接写，图表编号前加 `c`。长期用户决定用 `decisions` 关联原题或票号，修订写在原条开头。补一个不依赖对话的反例。`pnpm lint:decisions` 查索引、状态、取代关系、规范及测试路径，已接入快检、文档检查和全量门禁。
- 一律用中文写。

## 跟决策记录冲突时点名

产出跟已有的 ADR 冲突时明说，不悄悄推翻：

> _跟图表引擎的 0006（GPU 用 Three.js）冲突，但值得重开，因为……_
