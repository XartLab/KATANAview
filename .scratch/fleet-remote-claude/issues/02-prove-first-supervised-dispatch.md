# Prove first supervised 5090 dispatch

Type: task
Status: open
Blocked by: 01

## Question

如何在本机当前产品切片形成可拉取 commit 后，让 5090 Claude Code 完成第一条有固定基线、owned paths、验收、`worker_done` 与 receipt 的真实协同任务？

## Acceptance

- coordinator 选择不与本机 dirty worktree 冲突的单一 lane。
- dispatch 固定 Gitea repo、base ref、base SHA、owned/forbidden paths 和权限。
- 5090 从干净独立 worktree 执行，不读取或复制本机脏目录。
- worker 返回 branch/head SHA、修改文件、检查结果、风险与 report path。
- coordinator 重新运行相关测试、typecheck/build 与必要的 Code Intel gate 后才关闭任务。

## Comments

- 候选 lane：Canonical Account / Order Lifecycle 的只读模型与测试设计；最终 owned paths 需在本机当前改动提交后重新判定。
