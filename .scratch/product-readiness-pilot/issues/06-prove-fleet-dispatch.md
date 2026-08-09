# Prove 5090 fleet dispatch and receipt

Type: task
Status: open
Blocked by: 03

## Question

如何从 Productization/Fleet Readiness Advisory 生成受限派发上下文，让 5090 Claude Code 在独立 worktree 完成一条小型 lane，并由 Codex 验证、整合和关闭任务？

## Acceptance

- Gitea 是唯一写主仓，GitHub 只投影；固定 base SHA。
- 5090 新建 KATANA project/worktree，不复用无关或 bypass-permissions 终端。
- dispatch 明确 owner paths、禁止路径、权限、输入 artifact、验收与 checks。
- receipt 的 head SHA、文件和检查与实际 Git 状态一致。
- coordinator 执行最终测试和合入；worker 不自动 merge/deploy。
- 全流程不传 broker、行情、vendor 或客户凭据。

## Answer


## Comments

