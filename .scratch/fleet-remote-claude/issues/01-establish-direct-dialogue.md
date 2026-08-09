# Establish direct Fab 5 to 5090 Claude dialogue

Type: task
Status: resolved
Blocked by: none

## Question

如何让当前开发设备通过 NetBird 直接调用 5090 上的 Claude Code，并且不破坏 KATANAview 的代码、任务与决策权威？

## Answer

采用四层入口：NetBird 私网、SSH 人工对话、Orca worktree/terminal 与监督调度、Gitea commit/branch 同步。

已验证：

- NetBird 两端在线并建立 P2P 连接，5090 SSH 可达。
- 本机 SSH 逻辑别名 `katana-5090` 可无交互公钥登录。
- 5090 Claude Code 2.1.207 与 Orca runtime 在线。
- 5090 KATANAview 已注册到 Orca，Gitea 是 Git `origin`，凭据不再嵌入 remote URL。
- 5090 的 GCM 凭据已迁到 DPAPI 加密存储；纯 SSH 会话中的非交互 Gitea 认证验证通过。
- 创建独立 `katana-fleet-claude` worktree，base SHA 为 `aa42be8a5367ad2a822475af8f9e49870efc255b`。
- 本机 `katana-claude-5090` 可进入远端交互会话；`katana-ask-5090.ps1` 可执行一次性问答；端到端得到 `READY` 回声。

Orca 当前版本可写入该 Claude TUI 并判定 idle，但对新 TUI 的完整文本增量回读不稳定。因此人工直接对话使用 SSH；需要任务状态、阻塞问答或完成权威时使用 Orca orchestration，而不是依赖 TUI 文本抓取。

## Comments

- 本轮按“Fab 5 是当前开发设备/操作面”落地；主机 endpoint 保存在本机 SSH config，不提交到仓库。
- 5090 worktree 目前只有固定基线；本机 Execution Gateway 等未提交成果尚未同步过去。
