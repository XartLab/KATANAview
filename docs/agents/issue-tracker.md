# Issue tracker: Local Markdown

KATANAview 的可变任务状态以仓库内 `.scratch/` 的 Markdown 文件为唯一权威。远端 Issues、看板或知识库可以链接这些文件，但不双向维护状态。

## Conventions

- 每个大型工作一个目录：`.scratch/<effort>/`
- Wayfinder 地图：`.scratch/<effort>/map.md`
- 功能规格：`.scratch/<feature>/spec.md`
- 独立任务：`.scratch/<feature>/issues/<NN>-<slug>.md`
- `Type:` 记录 `research`、`prototype`、`grilling` 或 `task`
- `Status:` 记录 `open`、`claimed` 或 `resolved`
- `Blocked by:` 使用任务编号表达依赖；仅当全部依赖为 `resolved` 时才可领取
- 对话和补充证据追加在 `## Comments` 下，不覆写历史

## Publishing and fetching

当技能要求“发布到 issue tracker”时，在对应 `.scratch/<feature>/` 下创建文件。读取任务时以用户提供的路径或编号为准。

## Wayfinding operations

- 地图位于 `.scratch/<effort>/map.md`
- 子任务位于 `.scratch/<effort>/issues/<NN>-<slug>.md`
- Frontier 是所有 `Status: open`、依赖已完成且尚未领取的任务，按编号排序
- 领取时先把 `Status:` 改为 `claimed`
- 解决时在 `## Answer` 下写结论，把状态改为 `resolved`，再向地图的 `## Decisions so far` 添加一行链接和结论摘要

## External action boundary

没有明确授权时，不向远端 Issues、Linear 或其他 SaaS 写入任务。任何外部投影必须链接本地证据、验证命令和停止条件。
