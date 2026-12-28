# 0038 — Agent 接入：OpenAlice 原样用，我们只做一层薄的连接，不改它、不 fork 它

**状态：** 已采纳（2026-11-14 用户修订：「不做 Agent 运行时」作废，KATANA 自带对话与 Agent，OpenAlice 降为可选后端之一，见 decisions.md 2026-11-14 与 #1915；其余照旧） · **来源：** 用户 2026-10-24 问「Agent OpenAlice 怎么做到我们项目里面，插件还是说用户单独部署」，交主会话定（用户不审设计，见 decisions.md 2026-10-24）。
同一天五次追问，结论改过三回，见末尾「这一篇怎么改过来的」。最后一问定了边界：「OpenAlice 更新了怎么办？Alice 那边在做，我们这边核心问题是做面板，而不是它这套 Agent 框架。」

## 背景

现在是这样接的（2026-10-24 读 `main`）：

- 用户自己装、自己开 OpenAlice（默认 `http://127.0.0.1:47331`）。对话面板（`src/panels/alice-session/`）经它的 Web 对话接口说话（`src/connections/agent/alice.ts`，0011、#181）。
- Agent 动工作台的入口是 `window.katana`（0018），只在页面的 JS 环境里。OpenAlice 起的 Agent 在别的进程里，**够不着 `window.katana`**；本机服务还没有 MCP（#451）。
- 0037 第 1 条要把 OpenAlice 收件箱的报告接进格子（#662）。

OpenAlice 由上游 TraderAlice/OpenAlice 在开发（读 `master` 的 57b2f81，2026-10-22，版本 `0.95.0-beta`；`2233admin/OpenAlice` 是一个停在 9 月底的 fork）。跟这篇有关的事实：

- 它是一个 Agent 运行时（OpenClaw 那个角色）：常驻进程、工作区、定时任务、收件箱、渠道；`src/workspaces/adapters/` 起 Claude Code、Codex、OpenCode、Pi 等，`web-session/acp-transport.ts` 是 ACP 客户端。
- **它起的 Agent CLI 读用户自己的全局配置：** Codex 默认不设 `CODEX_HOME`，读 `~/.codex/config.toml`（`adapters/codex.ts` 头注释「Default (no override)」一段），它自己的 MCP 用每次调用的 `-c` 叠加上去，「不污染用户的全局配置」；Claude Code 的适配器不改 `CLAUDE_CONFIG_DIR`。只有 Codex 的「OpenAlice 管的自定义模型」模式会换一个隔离的 `CODEX_HOME`。
- Pi 没有原生 MCP（`adapters/pi.ts`：「Pi has no native MCP」），OpenAlice 给它的是命令行垫片。

参照（2026-10-24 读）：Zed 经 ACP 起外部 Agent（zed.dev/docs/ai/external-agents）；Claude Code、Codex 都有官方的「用户级 MCP 服务器」（`claude mcp add --scope user`、`codex mcp add`），对这台电脑上所有项目生效；
Cursor「Add to chat」、VS Code Copilot「Ask」由宿主推上下文；Ollama、LM Studio 的客户端默认探固定端口。

## 决定

### 边界：我们做面板，Agent 框架是 OpenAlice 的

- **OpenAlice 原样用，不改、不 fork、不往里加插件。** 它的版本由上游定，我们只用它已经公开的东西：`/api/version`、Web 对话接口、收件箱（`GET /api/inbox/history`）。
  `2233admin/OpenAlice` 这个 fork 不再是开发对象，用户装上游的发布版。
- **我们这边只有一层薄的连接，两处：** 界面里的 OpenAlice 客户端（`src/connections/agent/alice.ts`，已有）和本机服务的 MCP（#451）。不做 Agent 运行时、不起 Agent CLI、不写 Agent 循环、不存模型 Key。
- 缺一个钩子时的顺序：先看 Agent CLI 或 OpenAlice 现有的扩展点能不能做到；不能，就在我们这边绕开；真绕不开，再给上游提一个通用的小改动（不是只为 KATANA 的），提了也不等它，不把我们的功能押在它合不合上。

### Agent 怎么拿到我们的工具：登记进 Agent CLI 自己的用户配置

- 本机服务的 MCP（#451）做好后，「连接 → Agent」里一个按钮「让 Claude Code / Codex 能用 KATANA」：服务调这两个 CLI **官方的命令**把 KATANA 登记成用户级 MCP 服务器（Streamable HTTP、`127.0.0.1`、带一个令牌）。
  用户自己在终端里用这两个 CLI、或者 OpenAlice 替他起这两个 CLI，都直接有 KATANA 的工具，**OpenAlice 一行不用改**。
- 令牌按 Agent 发，身份照 0018 记成 `cli:claude-code`、`cli:codex`，在 Agent 权限里能收回；收回时服务同样用官方命令把登记删掉，令牌立即作废。令牌写在 CLI 自己的用户配置里（跟用户的其它 MCP 一样），只对本机地址有效、只到 0029 的 `agent` 角色（下单只进待确认）。
- 不覆盖的情况写清楚，不假装能用：Pi（没有 MCP）、Codex 的隔离 `CODEX_HOME` 模式、表外的 Agent。界面里这些写「这个 Agent 还用不了 KATANA 的工具」。
- 审批只有 KATANA 一套：工具调用是否要人点头由 0018 的 guard 定（改界面走试穿，动钱走待确认）。

### 一个账户一个网关

KATANA 管的账户不放进 OpenAlice 的 UTA；Agent 对这些账户下单只能经 KATANA 的工具提待确认的单（0006、0029）。这是给用户的使用规则，写进文档，我们不去改 OpenAlice 检查它。产品稿待定第 8 条据此定。

### OpenAlice 更新了怎么办

- 我们依赖它的接口只有三样，全在 `src/connections/agent/alice.ts` 一个文件里，文件头写出处、读取日期和**验证过的版本**。
- 连接时读 `/api/version`：是验证过的版本就照常；不是就照常连，但连接状态写「OpenAlice x.y 没验证过」，坏了也只坏对话和报告那两格（0037 第 4 条）。
- 契约测试：用真 OpenAlice 录下来的响应做夹具，单测对着夹具跑；另有一个脚本对着本机开着的 OpenAlice 跑同一套断言，换版本时跑一次，过了就更新「验证过的版本」和夹具。
- **随时跟上游（用户 2026-10-24：「OpenAlice 更新我们也得能支持它随时更新」）：** 每天一个定时任务，用上游官方安装脚本装最新正式版与最新 beta，跑同一套检查（不需要模型的那部分）；过了自动开 PR 把版本加进验证表，不过开 issue 写明哪个接口坏了（#800）。所以用户升级之前我们就已经知道。
- Claude Code、Codex 的 MCP 登记命令也照这个办法：命令写在一处，出处与读取日期写在注释里，换版本跑一次。

### 用起来不麻烦

- **自动发现：** 启动时和打开对话面板时探 `127.0.0.1:47331/api/version`，探到且没手动断开过就连上；没装时空态给下载链接，开起来自己连上（#785）。
- **一键给 Agent 工具：** 上面那个按钮。
- **随处叫 Agent：** 图表、交易表、日志右键「问 Agent」，快捷键默认 `Ctrl+I`，选中的东西写进输入框、不自动发送（#786）。上下文由我们推。

### 不做

- 改 OpenAlice、维护它的 fork、往它里面加插件或接口（#792、#793 撤掉）。
- 本机服务自己做 ACP 客户端或 Agent 运行时（#788 已撤）。
- 用 iframe 嵌 OpenAlice 的界面（画法归工作台，0037 第 2 条）。
- 给哪个 Agent 单开权限或旁路。

## 后果与取舍

- 用户要装 OpenAlice（要对话、报告、定时任务时）和至少一个 Agent CLI，并点一次「让 Claude Code / Codex 能用 KATANA」。之后不用再配。
- 用户级 MCP 登记会在 OpenAlice 之外也生效：用户在别的项目里开 Claude Code，也看得到 KATANA 的工具。KATANA 没开时这些工具连不上，CLI 自己会报；这是用户级 MCP 的通常样子，界面里说明一句。
- OpenAlice 的接口改了，我们落后一个版本才发现；坏的范围只有两格，且连接状态先报「没验证过」。
- Pi 用户暂时用不了 KATANA 的工具。要不要给 Pi 做命令行垫片，等有人要再说。

## 落地

1. #451 本机服务的 MCP：工具十个左右；令牌按 Agent 发，身份 `cli:<名字>`；Streamable HTTP、只听 127.0.0.1。
2. #797「让 Claude Code / Codex 能用 KATANA」：服务用官方命令登记、收回（等 1）。
3. #798 OpenAlice 版本兼容：验证过的版本、连接状态、契约夹具与对着本机跑的脚本；#800 每天对上游最新版自动跑。
4. #785 自动发现；#786 问 Agent；#662 报告格子。

## 不变量

**我们做面板和工具，Agent 框架是 OpenAlice 的、原样用；Agent 经它自己 CLI 的用户级 MCP 拿到我们的工具；审批只有 KATANA 一套，KATANA 管的账户只经 KATANA 的网关；OpenAlice 换版本只坏两格。**

## 这一篇怎么改过来的

1. #784：OpenAlice 单独部署，经我们的 MCP 用工作台（没说清工具怎么到它的 Agent 手里）。
2. 「MCP 好用吗」→ #789：本机服务自己做 ACP 客户端起 Agent（#788）。
3. 「OpenAlice 是我们的子项目」→ #796：在 OpenAlice 里加插件（#792、#793），撤 #788。
4. 「OpenAlice 更新了怎么办，我们做的是面板」→ 本版：不改 OpenAlice，工具经 Agent CLI 自己的用户级 MCP 进去，撤 #792、#793。
