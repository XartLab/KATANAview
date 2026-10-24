# 0038 — Agent 单独部署，本机服务做 ACP 客户端接进来；OpenAlice 是可选的一个，不内置成插件

**状态：** 已采纳 · **来源：** 用户 2026-10-24 问「Agent OpenAlice 怎么做到我们项目里面，插件还是说用户单独部署」，交主会话定（用户不审设计，见 decisions.md 2026-10-24）。
同一天两次追问：「单独部署可以，但得设计一个方式，要不然用户调用 Agent 很麻烦」「Alice MCP 的方式你觉得好用吗」。第二问让主会话重新评估，把主路从「OpenAlice + MCP」改成「本机服务做 ACP 客户端」，见「为什么不以 OpenAlice + MCP 为主路」。

## 背景

现在是这样接的（2026-10-24 读 `main`）：

- 用户自己装、自己开 OpenAlice（默认 `http://127.0.0.1:47331`），在「连接」里填地址。对话面板（`src/panels/alice-session/`）经它的 Web 对话接口说话
  （`src/connections/alice.ts`，0011、#181）；开发服务器里有模拟 Agent（`alice-sim.ts`）。
- Agent 动工作台的入口是 `window.katana`（0018），只在页面的 JS 环境里。OpenAlice 的 Agent 跑在它自己的进程里，**够不着 `window.katana`**。
  产品稿定过「OpenAlice 通过我们开放的 MCP 工具来用 KATANA」，但本机服务还没有 MCP（#451）。
- 0037 第 1 条要把 OpenAlice 收件箱的报告接进格子（#662）。

OpenAlice（TraderAlice/OpenAlice，AGPL-3.0；2026-10-24 读 deepwiki 的 Overview、Workspace System、Workspace Templates、Inbox System、MCP Server and MCP Ask）是一整个应用：

- Node/TypeScript 单仓，自带桌面版和自动更新；Guardian 监管两个常驻进程：Alice 本体和 UTA（统一交易账户，管券商密钥与所有写操作）。
- 「工作区」里跑现成的 Agent CLI（Claude Code、Codex、pi 等），起进程时注入它自己的 `OPENALICE_MCP_URL`；工作区模板只在它源码目录里（`src/workspaces/templates`），
  没写能登记外部 MCP 服务器，也没有从外部建工作区的 HTTP 接口。
- 收件箱：Agent 调 `inbox_push` 交报告（`docs` 指向工作区文件，`comments` 是 Markdown，`origin` 交互式带 `sessionId`、无人值守带 `runId`），HTTP 有 `GET /api/inbox/history`。

成熟产品怎么把 Agent 接进宿主（2026-10-24 读）：

| 产品 | 做法 | 出处 |
| --- | --- | --- |
| Zed | 外部 Agent（Claude Code、Gemini CLI、Codex）各跑各的进程，编辑器经 **ACP**（Agent Client Protocol）跟它说话；编辑器画对话、权限请求和改动，Agent 自管登录、模型、工具；编辑器配的 MCP 服务器经 ACP 转给 Agent | zed.dev/docs/ai/external-agents |
| ACP 协议本身 | `session/new` 带 `cwd` 和 `mcpServers`（stdio 必须支持；`http` 看 Agent 的 `mcpCapabilities.http`）；`session/load` 可续会话；权限走 `session/request_permission` | agentclientprotocol.com/protocol/session-setup |
| OpenBB Workspace | 自定义 Agent 用户自己部署，Copilot 里填 URL；Workspace 读 `/agents.json`，对话走 `/query`（SSE） | docs.openbb.co/workspace/developers/agents-integration |
| Cursor「Add to chat」、VS Code Copilot「Ask」 | 选中一段，快捷键或右键带进对话：宿主**推**上下文，不等模型自己去查 | 各自文档 |
| Ollama 生态、LM Studio | 本机服务固定端口（11434、1234），客户端默认直接探，用户不用填 | 各自文档 |

## 为什么不以 OpenAlice + MCP 为主路

上一版写的是「OpenAlice 经我们的 MCP 用工作台」。按用户实际要走的路逐段看，它不好用：

1. **我们的工具到不了它的 Agent。** OpenAlice 起 Agent CLI 时只注入它自己的 MCP，模板在它源码里，没有登记外部 MCP 的接口。要么用户手改它工作区里的配置，要么等它那边加接口。零配置做不到。
2. **一句话走四个进程。** 我们的界面 → OpenAlice → 它起的 Agent CLI → 我们本机服务的 MCP →（改界面的还要）转回浏览器。每一跳有自己的会话、超时和错误；坏了用户分不清是哪一跳。
3. **两套审批。** OpenAlice 的工具权限请求（`AliceRequest`）和我们的待确认、试穿同时存在，一件事可能被问两次。
4. **它是另一个宿主。** OpenAlice 有自己的人格、工作区和 UTA，它的 Agent 首先是去用它自己的工具（含它自己的下单）；我们在那边是客人。
5. **上下文靠拉。** Agent 要先调几次 `describe` 才知道用户在看什么，每次都是一轮模型往返（秒级），慢在这里，不在协议。

MCP 本身没问题，它是工具协议，ACP 里的 Agent 也是经 MCP 用我们的工具。问题在**谁来起 Agent、谁把工具交给它**。

## 决定

### 主路：本机服务做 ACP 客户端

- **用户装的是 Agent CLI**（Claude Code、Codex、Gemini CLI 等支持 ACP 的），登录在它自己那里做一次；不用另装一个应用、不用我们存模型的 Key（网页版本来就没有保险箱，0035）。
- **本机服务起 Agent、管会话**，照 Zed：服务经 ACP（官方 TypeScript SDK）以子进程起用户选的 Agent，`session/new` 时把**我们自己的 MCP 服务器**（#451）连同一个只给这个会话的令牌放进 `mcpServers`。
  Agent 一起来就有我们的工具，用户什么都不配。会话在服务里，关掉窗口不停（0037 第 5 条），能 `session/load` 的 Agent 重开窗口接着聊。
- **界面只画：** 对话面板经 WebSocket 的一条逻辑通道（0020 的线上约定）读服务里的会话快照，跟现在读 OpenAlice 快照是同一种画法；
  ACP 的 `session/request_permission` 画成现有的请求卡（`RequestCard.tsx`）。动工作台的工具照旧经 0018 的 guard：改界面走试穿，动钱走待确认（0029 的 `agent` 角色）。审批只有我们这一套。
- **上下文靠推：** 「问 Agent」把选中的东西写进输入框（见下），新会话的第一句由服务附上工作台现状的简短描述，Agent 不用先去查。
- **工具要少而粗**（#451 定细节）：读工作台、读数据集（带来源与时点）、试穿一份工作区或工具、提一张待确认的单、改自选与告警、读台账，十个左右，不把 `OPS` 表逐条摊成几十个工具。
- 不是每个 Agent 都老实接 `mcpServers`（Cursor 的 ACP 模式 2026-03 起有过一阵忽略它，见 forum.cursor.com 的「ACP agent silently ignores mcpServers」）。所以服务在会话起来后探一次工具有没有到，没到就在对话里写清「这个 Agent 没接上 KATANA 的工具」，不假装能用。
- 我们只起**用户自己装的** Agent 命令，不下载、不打包任何 Agent。

### OpenAlice：可选的一个，单独部署，不内置

- 不把 OpenAlice 装进本机服务、发布包或安装脚本，不由我们拉起它。理由：它带 UTA，内置就是第二个下单网关（0006、0029「一个账户只归一个网关」）；它是一整个应用，有自己的进程与发版节奏；
  上一节的 ACP 主路对所有 Agent 一视同仁。许可证不是理由（我们本来就是 AGPL-3.0）。
- 已有的接法保留：对话面板照旧能连 OpenAlice 的 Web 对话接口；报告读它的收件箱进格子（#662），带 `origin.sessionId` 的「回复」回到那个会话；
  本机自动发现它（#785，照 Ollama 探固定端口，探到且没手动断开过就连上）。
- 它的 Agent 用我们的工具这件事**不再是主路要解决的**。哪天 OpenAlice 出了 ACP 入口或登记外部 MCP 的接口，它就走同一条路；在那之前，它只对话、交报告。

### 随处叫 Agent

图表、交易表、日志的右键「问 Agent」，快捷键默认 `Ctrl+I`（照 VS Code Copilot；Cursor 的 `Ctrl+L` 在浏览器里是地址栏）：打开或聚焦对话面板、新开会话，
把选中的东西写成一段看得见的文字放进输入框（品种、周期、时间段、数值、数据时点），不自动发送（#786）。跟接的是哪个 Agent 无关。

### `window.katana`

留给页面里的脚本和测试台。外部进程里的 Agent 一律经 MCP；两条入口来自同一张 `OPS` 表、落到同一个 guard，权限一份。

### 不做

- 把任何 Agent（含 OpenAlice）打进安装包，或替用户下载、安装 Agent。
- 用 iframe 嵌 OpenAlice 或别的 Agent 的界面（画法归工作台，0037 第 2 条）。
- 我们自己写 Agent 循环、存模型 Key：Agent 是外面的，我们是宿主（产品稿「IDE 不写编译器」）。
- 给哪个 Agent 单开权限或旁路。

## 后果与取舍

- 用户要装一个 Agent CLI 并登录一次。装好以后：在「连接」里选它，之后对话、问 Agent 都不用再配。
- 服务多管一类子进程（Agent），照 0020 的子进程监管做；Agent 卡死或退出只坏对话那一格（0037 第 4 条）。
- ACP 还在演进，各家 Agent 对能力的支持不一（`http` MCP、`session/load`）。服务按 `initialize` 返回的能力走，不支持的写清楚，不猜。
- 对话面板要从「只认 OpenAlice 的快照」改成「认服务的会话快照」，OpenAlice 的快照由客户端转成同一形状；这是一次面板内部的改动，界面不变。

## 落地

1. #788 ACP 客户端：服务起 Agent、管会话、经 WebSocket 给界面快照，对话面板接上；先不带 MCP。
2. #451 本机服务的 MCP：十个左右的粗工具、按会话发令牌，先写决策记录。
3. 会话起来时把 MCP 放进 `mcpServers`，并探工具有没有到：等 1、2。
4. #786「问 Agent」。
5. #785 OpenAlice 自动发现；#662 OpenAlice 报告格子。优先级排在 1–3 之后。

## 不变量

**Agent 都是外面装的，本机服务经 ACP 起它、把我们的 MCP 交给它；界面只画，审批只有我们一套；动工作台只经 0018 的 guard，下单只进待确认。OpenAlice 是可选的一个，不内置。**
