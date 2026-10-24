# 0038 — OpenAlice 是 KATANA 的 Agent 运行时：单独一个进程，加一个插件接我们的工具

**状态：** 已采纳 · **来源：** 用户 2026-10-24 问「Agent OpenAlice 怎么做到我们项目里面，插件还是说用户单独部署」，交主会话定（用户不审设计，见 decisions.md 2026-10-24）。
同一天四次追问，结论改过两回，见末尾「这一篇怎么改过来的」。最后一问是「OpenAlice 不能做插件给我们的工具用吗？它也是我们的子项目，它在里面的核心是 OpenClaw 的作用」。

## 背景

现在是这样接的（2026-10-24 读 `main`）：

- 用户自己装、自己开 OpenAlice（默认 `http://127.0.0.1:47331`）。对话面板（`src/panels/alice-session/`）经它的 Web 对话接口说话（`src/connections/alice.ts`，0011、#181）。
- Agent 动工作台的入口是 `window.katana`（0018），只在页面的 JS 环境里。OpenAlice 的 Agent 在它自己的进程里，**够不着 `window.katana`**；本机服务还没有 MCP（#451）。
- 0037 第 1 条要把 OpenAlice 收件箱的报告接进格子（#662）。

OpenAlice 是我们自己的子项目（`2233admin/OpenAlice`，AGPL-3.0），能改。读它的源码（2026-10-24，`master` 的 5826469）：

- **它已经是一个 Agent 运行时，就是 OpenClaw 那个角色：** 常驻进程（Guardian 监管 Alice 本体与 UTA），有工作区、定时任务、心跳、收件箱、Telegram 等连接器。
- **它已经会起各家 Agent CLI：** `src/workspaces/adapters/` 有 Claude Code、Codex、OpenCode、Pi、Oh My Pi、Cursor、Grok 等适配器；`src/workspaces/web-session/acp-transport.ts` 就是一个 ACP 客户端（`session/new` 现在传 `mcpServers: []`）。
- **它有一个统一的工具表：** `src/core/tool-center.ts` 的 `ToolCenter.register(tools, group)`（Vercel AI SDK 的工具形状）；`src/server/mcp.ts` 把这张表经 MCP（Streamable HTTP，只听 loopback）发给所有 Agent：Codex 由 `-c mcp_servers.openalice.url=…` 注入（`adapters/codex.ts`），Claude Code 由工作区的 `.mcp.json` 注入（`adapters/claude.ts`）。
- 依赖里已经有 `@modelcontextprotocol/sdk`（含客户端）和 `ai`。

参照（2026-10-24 读）：Zed 经 ACP 起外部 Agent、把编辑器配的 MCP 转给它（zed.dev/docs/ai/external-agents，ACP 的 `session/new` 带 `mcpServers`，agentclientprotocol.com/protocol/session-setup）；
OpenClaw 这类个人 Agent 网关常驻、连各种渠道、按技能和工具干活；Cursor「Add to chat」、VS Code Copilot「Ask」由宿主推上下文；Ollama、LM Studio 的客户端默认探固定端口。

## 决定

### 分工：KATANA 是宿主和工具，OpenAlice 是 Agent 运行时

| | KATANA（本机服务 + 工作台） | OpenAlice |
| --- | --- | --- |
| 管什么 | 行情、数据集、工作区、台账、执行网关、交易锁、风控、待确认与试穿 | 起 Agent CLI、会话、工作区、定时任务、收件箱、外部渠道（Telegram 等）、记忆与人格 |
| 给对方什么 | 一个 MCP 服务器（#451）：读工作台、读数据集（带来源与时点）、试穿、提待确认的单、改自选与告警、读台账 | Web 对话接口、收件箱 |
| 不碰什么 | 不写 Agent 循环、不存模型 Key、不起 Agent CLI | 不碰 KATANA 管的账户、不另开审批 |

上一版要在本机服务里自己做一个 ACP 客户端（#788）。OpenAlice 已经做了这件事，而且做得比我们第一版全（七八家适配器、续会话、定时、渠道）；再做一个就是两个 Agent 运行时。撤掉 #788。

### OpenAlice 加一个插件：「KATANA 工具」

- **一处接入，所有 Agent 都有：** OpenAlice 里加一个插件，当 MCP **客户端**连 KATANA 本机服务的 MCP，把拿到的工具 `register` 进 `ToolCenter` 的 `katana` 组。
  它自己的 MCP 服务器本来就把 `ToolCenter` 发给每一个 Agent，所以 Claude Code、Codex、Pi……都自动有 KATANA 的工具，不用一家一家改适配器。用它已有的 `@modelcontextprotocol/sdk` 客户端，不另造。
- **配对，不让用户填：** KATANA 连上 OpenAlice 以后（#785 的自动发现），由 KATANA 把自己的 MCP 地址和一个给 OpenAlice 的令牌交过去：OpenAlice 加一个只认 loopback 的接口（比如 `PUT /api/connectors/katana`），写进它的配置并热加载插件。
  令牌在 KATANA 这边按 0018 记成 `openalice:<安装 id>`，界面里能收回；收回后插件的工具调用一律被拒，OpenAlice 那边写清「KATANA 已收回权限」。
- **KATANA 不在时：** 插件把 `katana` 组的工具撤下，工具调用回「KATANA 没开」；KATANA 开起来自动重连。OpenAlice 本身照常用（0037 第 4 条反过来也成立）。
- **审批只有一套：** `katana` 组的工具在 OpenAlice 里跟它自己的工具同等信任，不再弹 OpenAlice 的权限请求；要不要人点头由 KATANA 的 guard 定（改界面走试穿，动钱走待确认，0018、0029）。
- **一个账户一个网关：** KATANA 管的账户不进 OpenAlice 的 UTA；OpenAlice 的 Agent 对这些账户下单只经 `katana` 组的「提待确认的单」。产品稿待定第 8 条据此定了。UTA 照旧管 KATANA 不管的账户。

### 部署：单独一个进程，用户装一次

- OpenAlice 是常驻的运行时（像 OpenClaw 的网关），跟本机服务各是各的进程，各自升级；我们不把它的代码装进本机服务，也不在本机服务里拉起或监管它（它有自己的 Guardian）。
- **装一次、之后不用管：** 用户装 OpenAlice（它的桌面版或安装脚本）；KATANA 探到它就自动连上、自动配对（#785 + 配对票），没装时空态给下载链接（#785）。哪天要「一条命令装两样」，在发布包层面加，不改这里的分工。
- 不装 OpenAlice，KATANA 照样完整可用（产品稿原话不变）。

### 随处叫 Agent

图表、交易表、日志的右键「问 Agent」，快捷键默认 `Ctrl+I`（照 VS Code Copilot；Cursor 的 `Ctrl+L` 在浏览器里是地址栏）：打开对话面板、新开会话，把选中的东西写成一段看得见的文字放进输入框，不自动发送（#786）。
上下文由我们推，不等 Agent 自己去查。

### `window.katana`

留给页面里的脚本和测试台。外部的 Agent（经 OpenAlice）一律走 MCP；两条入口来自同一张 `OPS` 表、落到同一个 guard，权限一份。

### 不做

- 本机服务自己做 ACP 客户端、起 Agent CLI（#788 撤掉）；也不自己写 Agent 循环、不存模型 Key。
- 用 iframe 嵌 OpenAlice 的界面（画法归工作台，0037 第 2 条）。
- 给 OpenAlice 单开权限或旁路。
- 每个 OpenAlice 适配器各自塞一个 KATANA 的 MCP 地址（工具经 `ToolCenter` 一处进去就够）。

## 后果与取舍

- 用户要装 OpenAlice 一次。装好以后对话、问 Agent、定时任务、渠道推送都不用再配。
- 一次工具调用要过三个进程：Agent CLI → OpenAlice 的 MCP → KATANA 的 MCP。多一跳是毫秒级，慢在模型往返；换来的是所有 Agent 只接一次。坏在哪一跳要分得清：插件的日志写明是 KATANA 拒了、没开，还是 Agent 那边的错。
- KATANA 的工具要少而粗（十个左右），每一个都会进 OpenAlice 所有 Agent 的上下文（#451 定）。
- 两个仓库要一起改：KATANA 的 MCP（#451）和 OpenAlice 的插件互相依赖。插件先对着一个假 MCP 服务器写、测，#451 落地后接真的。

## 落地

KatanaConsole：

1. #451 本机服务的 MCP（先写决策记录）：工具十个左右；令牌发给配对上的 OpenAlice，身份 `openalice:<安装 id>`。
2. #785 自动发现 OpenAlice；配对（把 MCP 地址与令牌交给 OpenAlice）等 1 和 OpenAlice 的配对接口。
3. #786「问 Agent」；#662 报告格子。

OpenAlice（`2233admin/OpenAlice`；它的 Issues 关着，票记在 KatanaConsole）：

4. #792「KATANA 工具」插件：MCP 客户端 → `ToolCenter` 的 `katana` 组，断线撤下、自动重连、同等信任。
5. #793 配对接口：只认 loopback，写配置、热加载插件。

## 不变量

**KATANA 是宿主和工具，OpenAlice 是 Agent 运行时；KATANA 的工具经 OpenAlice 的一个插件一处进去、发给所有 Agent；审批只有 KATANA 一套，KATANA 管的账户只经 KATANA 的网关。**

## 这一篇怎么改过来的

1. 第一版（#784）：OpenAlice 单独部署，经我们的 MCP 用工作台。
2. 用户问「MCP 好用吗」，主会话当时按「OpenAlice 是别人的应用、改不了」评：我们的工具到不了它起的 Agent、两套审批，于是改成本机服务自己做 ACP 客户端（#789、#788）。
3. 用户补了一个事实：OpenAlice 是我们的子项目，核心就是 OpenClaw 那个角色。能改它，第 2 版的两个毛病就都在 OpenAlice 里一处解决；而它已经是 ACP 客户端，再自己做一个是重复。改成现在这版。
