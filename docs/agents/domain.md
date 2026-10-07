# 领域文档

技能在读代码、写 issue、起测试名之前怎么用这个仓库的术语表与决策记录。

## 先读这些

- 根目录的 [GLOSSARY-MAP.md](../../GLOSSARY-MAP.md)：列出两个上下文（控制台、图表引擎）各自的术语表，读跟这次的事相关的那份。
- 决策记录（ADR）：应用的在 [docs/architecture/adr](../architecture/adr/README.md)，图表引擎的在
  [packages/chart/docs/architecture/adr](../../packages/chart/docs/architecture/adr/README.md)。读跟要动的那块相关的。
- [decisions.md](../decisions.md)：按时间记用户确认过的决定，读跟这次的事相关的条目。

术语表还没建、或者某份不存在，就安静跳过，不提醒、不预先去建。`/domain-modeling`（经 `/grill-with-docs`、
`/improve-codebase-architecture` 走到）在真定下术语或决定时才建。

## 结构

```
/
├── GLOSSARY-MAP.md                     ← 两个上下文的地图
├── GLOSSARY.md                         ← 控制台（应用 + 行情包）的术语
├── docs/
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
- 一律用中文写。

## 跟决策记录冲突时点名

产出跟已有的 ADR 冲突时明说，不悄悄推翻：

> _跟图表引擎的 0006（GPU 用 Three.js）冲突，但值得重开，因为……_
