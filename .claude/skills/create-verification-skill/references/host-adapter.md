# pstack 宿主适配：OMP、Codex、Claude Code

本文件规定 pstack 工作流如何使用当前宿主已经提供的能力。技能中的角色、审查轮次与产物约定可以复用；创建 agent、选择模型、后台运行和恢复会话必须服从本次会话实际暴露的接口。它不安装运行时、不添加 API key，也不代表已经执行了任何任务。

## 先确认本次会话能做什么

开始分派前，检查当前工具清单和已提供的配置，记录宿主、可用分派工具、后台结果读取方式、可用模型选择方式、并发限制及工作区隔离方式。以实际 schema 为准，不从技能里拼出一个宿主没有提供的工具名或参数。

在项目根目录查找 `.agents/pstack-models.md`。它是 pstack 的宿主无关角色表，**由入口技能或本适配器显式读取**；三个宿主不会因为这个文件名而自动加载它。文件不存在、角色未配置或模型不可确认时，默认 `inherit-parent`，并服从宿主已有的有效默认配置。这里的默认值是“不请求额外的模型覆盖”，不承诺绕过管理员配置强制使用某个模型。

角色表应区分角色、请求的模型/agent、宿主确认的可用性和实际运行结果。只填写当前宿主确实支持且本次会话有权使用的选择器。不要将 `fast`、`good`、`reviewer` 等角色名当作模型 ID；不要把示例模型、旧版本别名或另一宿主的模型名直接带入调用。

分派与结果记录遵循以下规则：

- 先说明每个 worker 的目标、允许改动的文件、输入依据、验收条件和返回格式。给出必要上下文与技能文件的真实路径，不假定新上下文已经读过父会话加载的技能正文。
- 独立任务才能并行。同一文件的写入由一个 owner 负责；其余 agent 只读或使用宿主已确认的隔离工作区。未经确认的隔离参数不能代替文件所有权。
- 保存宿主实际返回的 agent/job ID，并记录 `queued`、`running`、`completed`、`failed` 或 `cancelled` 等真实状态。收到创建回执不等于任务完成；等待最终结果后才能汇总。
- 只有确认了至少两个不同模型的实际运行身份，才写“多模型”。同一个模型的多个实例应写“多 agent / 同模型并行”；宿主隐藏实际模型时写“模型身份未确认”。
- 原生并行、指定模型或后台能力缺失时，说明缺了哪一项，按可用能力降级。可以做串行角色审查，但不能声称得到了独立并行 agent 的结论。工作流必须依赖该能力才能成立时，记录阻塞与尚未执行的步骤。
- 后续工作优先发给仍可访问的原 agent。恢复/继续接口、跨会话持久化与会话内后台任务是不同能力，分别检查。

## OMP（oh-my-pi）

这里的 OMP 指 [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi)。用户级技能通常在 `~/.omp/agent/skills/<name>/SKILL.md`，项目级技能在祖先 `.omp/skills/<name>/SKILL.md`。named profile 使用 `~/.omp/profiles/<profile>/agent/skills`。常规技能目录按 `*/SKILL.md` 扫描一层，因此安装时要展开集合，不能把 pstack 整个嵌套在一个无 `SKILL.md` 的分组目录下。

当前上游以 `task` 分派工作。启用批量 schema 时，调用形状为共享 `context` 加 `tasks`，`task` 与 `solutionSpace` 属于每个条目。例如下面描述两个只读任务；使用前仍需确认当前 schema：

```json
{
  "context": "审查当前变更；所有任务只读，返回证据与未解决问题。",
  "tasks": [
    {
      "name": "contract-review",
      "task": "核对变更是否遵守已经定义的接口约定。",
      "solutionSpace": "接口规则已有定义，需要逐项核对。"
    },
    {
      "name": "failure-review",
      "task": "寻找错误路径与缺失的验证，并提供具体证据。",
      "solutionSpace": "失效原因尚未确定，需要探索实现与测试。"
    }
  ]
}
```

`task.batch` 关闭时是单任务形状。不要把批量 schema 用在单任务模式。普通 `task` 条目不提供任意 worker `model` 字段：选择已发现的 `agent`，由 `task.agentModelOverrides`、agent 定义的 `model`/角色别名和父会话的有效模型配置解析。角色别名通过 `modelRoles` 映射；只使用已经配置并确认的角色。OMP 原生 agent 定义在 `~/.omp/agent/agents/*.md` 或项目 `.omp/agents/*.md`，不能把其他宿主的 agent 文件当作相同格式复制过去。

`async.enabled` 开启且会话具有 job manager 时，普通 task 可作为后台任务返回 ID；否则调用会等待。自定义 agent 的 `blocking`、并发/递归限制和隔离设置也会改变执行行为。根据当前提供的工具读取 `proc://<id>`、等待结果或取消任务；完成结果由运行时投递。只有 peer messaging 实际可用时才向 `agent://<id>` 写后续消息。当前适配不依赖 `fork_task`；某个版本额外提供该工具时，先核对其 schema 与语义。

OMP 技能发现、角色路由、后台与隔离依据：

- [技能加载与目录规则](https://github.com/can1357/oh-my-pi/blob/d4279540cc41fe51c29c0116e38b7aff6abb20b3/docs/skills.md)
- [配置路径与 profile](https://github.com/can1357/oh-my-pi/blob/d4279540cc41fe51c29c0116e38b7aff6abb20b3/docs/config-usage.md)
- [agent 发现与模型选择](https://github.com/can1357/oh-my-pi/blob/d4279540cc41fe51c29c0116e38b7aff6abb20b3/docs/task-agent-discovery.md)
- [task 行为与限制](https://github.com/can1357/oh-my-pi/blob/d4279540cc41fe51c29c0116e38b7aff6abb20b3/docs/tools/task.md)

## Codex

当前本地技能目录为用户级 `~/.agents/skills/<name>/SKILL.md` 和项目祖先 `.agents/skills/<name>/SKILL.md`。`~/.codex/skills` 是部分旧安装使用的目录；本集合默认采用当前官方目录，旧客户端或自定义环境可在安装时显式指定 `--skill-dir`。

使用当前会话提供的 subagent 创建、消息、等待、停止或关闭工具。不同 Codex 客户端及版本的工具名、参数和界面不完全相同，不能把一个客户端的调用直接当作另一个的接口。后台活动面板也不代表本地进程退出后任务会继续运行。

当前本地 Codex 支持用户级 `~/.codex/agents/*.toml` 和项目级 `.codex/agents/*.toml` 的自定义 agent；必需字段为 `name`、`description`、`developer_instructions`。配置文件可以指定已确认可用的 `model` 与 `model_reasoning_effort`；未指定时服从有效的父会话/agent 默认值。agent 文件不能改写父会话的权限、provider 或 MCP 配置。不要把一段“只读审查”提示词说成新的安全沙箱。

以本次会话提供的并发额度为上限。当前配置中 `agents.max_concurrent_threads_per_session` 控制并发子线程数量，`agents.max_threads` 是旧别名；本适配器不自动改配置。若当前会话未提供模型覆盖参数或自定义 agent 选择，就用可用默认值，并准确记录模型身份是否确认。

官方依据（核对日期：2026-10-27）：[技能目录](https://developers.openai.com/codex/build-skills)、[subagents 与自定义 agent](https://developers.openai.com/codex/subagents)、[配置参考](https://developers.openai.com/codex/config-reference)。文档中的示例模型不代表当前账户可用。

## Claude Code

技能目录为用户级 `~/.claude/skills/<name>/SKILL.md` 与项目 `.claude/skills/<name>/SKILL.md`，自定义 `CLAUDE_CONFIG_DIR` 会影响用户目录。原生自定义 agent 使用 `~/.claude/agents/*.md` 或项目 `.claude/agents/*.md`。

当前版本通过 `Agent` 创建 subagent；旧版本可能仍显示 `Task`。使用本次会话实际提供的名字与 schema。模型可继承，也可通过当前允许的模型参数/agent 配置选择；宿主可能因配置或 allowlist 改用其他模型，因此最终记录实际身份，不只记录请求值。Claude 的模型别名不是 OMP 或 Codex 的通用选择器。

前台、后台、fork 和嵌套 subagent 的行为依版本与配置而异。当前文档描述默认后台运行，但工具可用性、权限提示和等待方式仍应检查本次会话。只有暴露后台参数时才请求它，并等完成通知后再引用结果。不要为了后台运行改权限模式或关闭审批。

需要让子 agent 使用某技能时，通过原生 agent 的 `skills` 预加载配置，或在分派中给出该技能 `SKILL.md` 与必要参考的实际路径；不要只说“沿用父会话刚才读的技能”。`context: fork` 是 Claude 的技能前置元数据能力，不应把它添加到所有宿主共用的技能正文来假设统一的分叉行为。

Agent teams 是单独的实验功能，需要 `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` 显式启用。本集合的基础流程不依赖它，也不替用户开启。已启用时仍按当前 team/task 工具和会话恢复限制执行。

官方依据（核对日期：2026-10-27）：[技能](https://code.claude.com/docs/en/skills)、[subagents、模型与后台行为](https://code.claude.com/docs/en/sub-agents)、[agent teams 与限制](https://code.claude.com/docs/en/agent-teams)。

## 安装与持久化边界

安装器只复制已经校验的技能与支持文件，不启用上述宿主功能、不创建自定义 agent、不改模型/权限配置，也不启动常驻任务。

在 Agentskills 仓库中可以选择 `--agent omp`、`--agent codex` 或 `--agent claude`：

```sh
python scripts/skills_install.py --agent omp --collection pstack --dry-run
python scripts/skills_install.py --agent codex --collection pstack --skill-dir /absolute/path/to/skills
python scripts/skills_install.py --agent codex --collection pstack --skill-dir /absolute/path/to/skills --verify
```

`--collection pstack` 使用完整 pstack 清单；默认 `all` 还包含本库原有通用技能。`onboard.py --skills-only` 提供同样的纯技能入口；`--dry-run` 和 `--verify` 均不会调用 gh、克隆产品仓库或运行队列。上面第二、三条中的路径必须换成用户选择的真实目标。

清单里的 `upstream.commit` 标识原始 `cursor/plugins` 来源；适配后的文件用逐文件 SHA-256 校验。安装标记另记真正读取到的 Agentskills 仓库提交及 dirty 状态，无法读取时明确写 `unknown`。这是对本地固定快照的离线完整性校验，不是一次在线上游签名或远程真实性验证。

未托管的同名目录、被改动的托管文件与符号链接会阻止安装。旧版无哈希标记只有内容与当前来源完全一致时才能接管；否则应先由用户备份并移走旧目录。校验或跳过失败不能计作安装成功。

任务状态文件、角色表、检查点和 handoff 只是可读取的恢复材料。重新进入会话后，应先核对真实工作区、已完成验证、仍存活的 job/agent 和剩余步骤，再使用宿主确实支持的继续接口。没有持久运行或恢复接口时，明确写“已保存状态，尚未继续”；不要承诺自动恢复、自动重启或后台永久运行。
