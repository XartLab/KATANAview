# pstack 角色表

pstack 技能 (`.claude/skills/`, 来自 XartLab/Agentskills) 按 `setup-pstack` 的约定显式读这个文件; 宿主不会自动加载它。没列的角色都是 `inherit-parent` (不另指定模型)。

## 宿主与能力 (2026-10-28)

- Claude Code: Agent 工具能开子代理并指定 `model: opus` / `sonnet` / `fable`, 后台并行, 实际模型以子代理回报为准。
- Codex / OMP: 没有按名字选 Claude 模型的能力, 下面的 `interrogate reviewers` 只在 Claude Code 里照列; 别的宿主按 `inherit-parent` 开两个独立上下文, 并写明是同模型。

## 角色

| 角色 | 取值 |
| --- | --- |
| `interrogate reviewers` | A `opus`; B `sonnet`; C `fable` (可选, 大改动或下单/风控/判定路径) |
| 其余角色 | `inherit-parent` |

## interrogate 的别家模型座位

能用时与上面的审阅者一起进综合, 不能用就说明并照常审:

- Claude Code 内置 `/code-review <目标> high`。
- 仓库开了的 Codex GitHub 审查: 草稿 PR 标 ready 时自动跑, 或在 PR 上评论 `@codex review`。
- GitHub Copilot PR 审查。
- 本机装了 Codex 时 `codex exec` 用同一份审阅提示 (Claude 写的改动才用; Codex 写的改动让 Codex 审自己意义不大)。

结论按 `katana-merge` 的格式用 `agent_queue.py review` 写在 PR 上。
