# Fleet remote Claude roadmap

## Goal

让当前开发设备能够通过 NetBird 私网直接访问 5090 上的 Claude Code，同时保持 KATANAview 的 Gitea 真源、隔离 worktree、Local Markdown 任务状态与 Orca 可审计派发契约。

## Frontier

- [01 Establish direct dialogue](issues/01-establish-direct-dialogue.md) — resolved
- [02 Prove first supervised dispatch](issues/02-prove-first-supervised-dispatch.md) — open

## Decisions so far

- [01](issues/01-establish-direct-dialogue.md)：NetBird 只承担传输；SSH 承担人工直接对话；Orca 承担远端 worktree/terminal 和监督派发；Gitea 承担代码同步。
- 人工交互使用专属 5090 KATANA worktree，不复用现有项目终端。
- endpoint、terminal handle、凭据与主机拓扑只留在各自主机配置，不写入仓库。

## Current stop condition

连接和对话入口已经验证。下一阶段在本机产品切片形成可拉取 commit 后，按固定 base SHA 和 owned paths 完成一次真实 `task-create -> dispatch -> worker_done -> receipt -> coordinator verify` 闭环。
