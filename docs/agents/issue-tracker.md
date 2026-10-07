# 问题跟踪：GitHub

这个仓库的 issue 与规格都开在 GitHub 的 XartLab/KatanaConsole 上，图表包的事也开在这里。技能里说「发到问题跟踪」就是开一个 issue，
说「取那张票」就是读它（见下面的命令）。issue 与 PR 一律用中文写，做法见 [工作流程](../contributing/workflow.md#用-issue-和-pr-干活)。

## 写什么

- 普通 issue：目标、参考产品怎么做（带出处）、要定的决定与建议、验收标准。
- `/to-spec` 的规格：照它的模板，小标题用中文（问题、方案、用户故事、实现决定、测试决定、不做的、其他），在「实现决定」里写上参考产品的出处。
- `/to-tickets` 的小票：要做出什么、验收标准、被哪几张卡住。

## 命令

会话里没有 GraphQL，`gh` 只走 REST（`gh issue create` 这类命令会失败）。`R=repos/XartLab/KatanaConsole`：

- **开 issue**：`gh api $R/issues -f title='…' -F body=@body.md -f 'labels[]=ready-for-agent'`（正文写进 UTF-8 文件再传）。
- **读 issue**：`gh api $R/issues/<n> --jq '{number, title, body, labels: [.labels[].name]}'`；评论：`gh api $R/issues/<n>/comments --jq '.[].body'`。
- **列 issue**：`gh api "$R/issues?state=open&labels=<标签>&per_page=100" --jq '.[] | select(.pull_request | not) | {number, title, labels: [.labels[].name]}'`。
- **评论**：`gh api $R/issues/<n>/comments -F body=@comment.md`。
- **加 / 去标签**：`gh api $R/issues/<n>/labels -f 'labels[]=<标签>'` / `gh api -X DELETE $R/issues/<n>/labels/<标签>`。
- **关闭**：先评论写清结论，再 `gh api -X PATCH $R/issues/<n> -f state=closed`。
- **子 issue**：`gh api -X POST $R/issues/<父>/sub_issues -F sub_issue_id=<子的 id>`；`id` 是数据库 id（`gh api $R/issues/<n> --jq .id`），
  不是编号。不能用时在子 issue 正文第一行写 `属于 #<父>`。
- **阻塞关系**：`gh api -X POST $R/issues/<被卡的>/dependencies/blocked_by -F issue_id=<卡它的 id>`；不能用时在正文第一行写
  `被卡住：#<n>, #<n>`。卡它的都关了，这张就能做。

## PR 不当作需求入口

**PR 当作需求入口：否。** 外部 PR 不进 `/triage` 的队列。

## 寻路（`/wayfinder`）

- **地图**：一个贴 `wayfinder:map` 标签的 issue，正文记笔记、已定的决定、还看不清的地方。
- **小票**：地图的子 issue，标签 `wayfinder:<类型>`（`research` / `prototype` / `grilling` / `task`）；认领时分给自己。
- **能做的**：地图下还开着、没有未关阻塞、没人认领的子 issue，按地图里的顺序取第一张。
- **定下来**：在小票里评论结论、关掉它，再把结论（一句话 + 链接）补进地图的「已定的决定」。
