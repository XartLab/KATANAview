# 0038 — Agent 单独部署，经协议接进来：OpenAlice 不内置成插件

**状态：** 已采纳 · **来源：** 用户 2026-10-24 问「Agent OpenAlice 怎么做到我们项目里面，插件还是说用户单独部署」，交主会话定（用户不审设计，见 decisions.md 2026-10-24）

## 背景

现在 OpenAlice 是这样接的（2026-10-24 读 `main`）：

- 用户自己装、自己开 OpenAlice（默认 `http://127.0.0.1:47331`），在「连接」里填地址。界面里的对话面板（`src/panels/alice-session/`）
  经它的 Web 对话接口说话（`src/connections/alice.ts`，决策记录 0011、#181）；没连上时是空态，开发服务器里有模拟 Agent（`alice-sim.ts`）。
- Agent 动工作台的入口是 `window.katana`（0018），它只在页面的 JS 环境里。OpenAlice 的 Agent 跑在它自己的进程里，**够不着 `window.katana`**；
  产品稿早定了「OpenAlice 通过我们开放的 MCP 工具来用 KATANA」（`docs/product/README.md`「量化与决策队列」），但本机服务还没有 MCP（#451）。
- 0037 第 1 条要把 OpenAlice 收件箱里的报告接进格子（#662），卡在「没接过收件箱的接口」。

OpenAlice（TraderAlice/OpenAlice，AGPL-3.0；2026-10-24 读 deepwiki 的 Overview、Workspace System、Inbox System 三页）是一个完整的应用，不是一个库：

- Node/TypeScript 单仓，自带桌面版和自动更新；Guardian 监管两个常驻进程：Alice 本体和 UTA（统一交易账户，管券商密钥与所有写操作，已接 Alpaca、CCXT、IBKR、长桥）。
- 「工作区」里跑的是现成的 Agent CLI（Claude Code、Codex、pi 等），起进程时注入 `OPENALICE_MCP_URL`，Agent 经 MCP 用它的工具；`.claude/settings.local.json`、`.codex/config.toml` 由它写。
- 收件箱：Agent 调 `inbox_push` 交报告（`docs` 指向工作区里的文件，`comments` 是 Markdown），服务端盖 `origin`（交互式的带 `sessionId`，无人值守的带 `runId`），
  HTTP 有 `GET /api/inbox/history`（新的在前、分页）。

成熟产品怎么把 Agent 接进宿主（2026-10-24 读）：

| 产品 | 做法 | 出处 |
| --- | --- | --- |
| Zed | 外部 Agent（Claude Code、Gemini CLI）各跑各的进程，经 ACP 跟编辑器说话；编辑器只画对话线程，Agent 自管运行时、登录、模型、工具；不自动安装，从 ACP 注册表装或在设置里填 | zed.dev/docs/ai/external-agents |
| OpenBB Workspace | 自定义 Agent 由用户自己部署（本机或远程），在 Copilot 里填基础 URL；Workspace 读 `/agents.json`，对话走 `/query`（SSE） | docs.openbb.co/workspace/developers/agents-integration |
| VS Code、Cursor、Claude Code | 内置一个 Agent，外部能力一律经 MCP 服务器接，MCP 服务器由用户配置、单独跑 | 各自的 MCP 文档 |
| Jupyter AI | 装进 Jupyter Server 进程的扩展；但它只是一层，模型都是外部的 API | jupyter-ai 文档 |

共同点：宿主不把另一个完整的 Agent 应用装进自己的进程；宿主定协议，Agent 单独跑，用户填地址或从目录里装。唯一「内置」的 Jupyter AI 内置的是薄薄一层，不是一个带自己交易后端的应用。

## 决定

### OpenAlice 单独部署，不做成插件

- **用户自己装、自己开 OpenAlice**（它自己的桌面版或命令行），KATANA 只「连接」它。不把它装进本机服务、不放进发布包或 `katana-host` 的安装、不在我们的进程里跑它的代码。
- 不装 OpenAlice，KATANA 照样完整可用（产品稿原有的话不变）；没连上的地方是空态「连接 OpenAlice 或其他 MCP Agent」（0005）。
- 理由：
  1. **两个下单入口。** OpenAlice 带着 UTA，内置它等于把第二个下单网关装进我们的产品，违反 0006、0029「一个账户只归一个网关」。单独部署时，UTA 连不连同一个账户是用户在 OpenAlice 那边的事，我们照旧只认自己的网关（产品稿待定第 8 条不变）。
  2. **它是一整个应用。** Guardian、两个常驻进程、自带界面和自动更新、自己的发版节奏；内置要跟着它的版本走，本机服务的体积与故障面一起变大。
  3. **同一条路给所有 Agent。** 用户也可能直接用 Claude Code、Codex 或自己的脚本。OpenAlice 不是特例，它是「一个经协议接进来的 Agent」，跟 Zed 接外部 Agent、OpenBB 接自定义 Agent 一样。
- 许可证不是理由（我们本来就是 AGPL-3.0），也不因此照抄它的代码：接口照它的文档与源码写，注释写出处。

### 两个方向，各一条协议

| 方向 | 走什么 | 现状 |
| --- | --- | --- |
| Agent 用工作台（读状态、改面板、提单进待确认） | **本机服务的 MCP 服务器**，工具和 `window.katana` 的 `OPS` 表是同一张表 | 没有，#451 先写决策记录 |
| 工作台用 Agent（对话、看报告、回到原会话） | **OpenAlice 自己的 HTTP 接口**：Web 对话接口（已有）、收件箱 `GET /api/inbox/history`（#662） | 对话已有，收件箱待做 |

- **`window.katana` 留给页面里的脚本**（同页面的 Agent、测试台），不删；外部进程里的 Agent 一律走 MCP。两条入口最后都落到 0018 的 guard，权限一份。
  MCP 的令牌、限流、哪些工具在服务里直接执行、哪些要转给开着的窗口，由 #451 的决策记录定；这一篇只定两条硬约束：工具从同一张 `OPS` 表来，下单类工具只进待确认（0029 的 `agent` 角色）。
- **OpenAlice 怎么拿到我们的 MCP：** 发一个 OpenAlice 的工作区模板（或给现有模板加一段说明），里面写好 KATANA 的 MCP 地址和一份技能说明；OpenAlice 起 Agent CLI 时照它自己的方式带上。
  这一步同时取代对话面板「第一句话后面附说明」的退路（`alice.ts` 的 `BRIEF_MARKER`，#182）。等 #451 有了 MCP 再做。
- **报告进格子（#662）：** 只读格子，读 `GET /api/inbox/history`；报告带 `origin.sessionId` 时「回复」打开我们自己的对话面板接着那个会话（`AliceSession` 的 `wsId` + `sessionId`），
  只有 `runId` 的（无人值守跑出来的）没有会话可回，按钮不出现。报告正文是 Markdown，用现有的 `ui/Markdown.tsx` 画，不嵌 OpenAlice 的网页（0037 第 2 条：画法归工作台）。
- **连接位置暂时不动：** 界面直接连 OpenAlice（只连本机地址，OpenAlice 对本机来源免登录）。0037 第 5 条要把 Agent 的任务搬进本机服务，到那时再把这条连接一起搬进服务，另写决策记录；现在不提前做。

### 不做

- 把 OpenAlice 打进我们的安装包、由本机服务拉起或监管它的进程。
- 用 iframe 把 OpenAlice 的界面嵌进格子（画法不归我们、样式两套、登录 cookie 跨站带不过去）。
- 为 OpenAlice 单开一套权限或旁路：它的身份照 0018 是 `openalice:<工作区 id>`。
- 「Agent 目录」（照 Zed 的 ACP 注册表，列出能接的 Agent 和安装链接）先不做，等接上第二个外部 Agent 再看。

## 后果与取舍

- 用户要多装一个程序。代价是真的，但 OpenAlice 本身就有桌面版和一键启动；我们在「连接」里写清楚去哪装、默认地址是什么，连不上时说清是没开还是地址不对（`probe` 已有）。
- OpenAlice 升级改了接口，我们这边的对话和报告会坏，坏的只是那一格（0037 第 4 条）；接口照它的版本号（`/api/version`）记在注释里，模拟 Agent 跟着改。
- MCP 做出来之前，OpenAlice 的 Agent 只能「对话」和「交报告」，动不了工作台。这是现状，不因这一篇变差。

## 落地

1. #662 报告格子：收件箱客户端 + 模拟 Agent 出报告 + 只读格子 + 回到原会话（本篇定了接口与回复方式，改成 ready-for-agent）。
2. #451 本机服务的 MCP：先写决策记录（带上本篇的两条硬约束），再拆票。
3. OpenAlice 工作区模板带 KATANA 的 MCP 与技能，删掉 `BRIEF_MARKER`：等 2，记在 #182。

## 不变量

**OpenAlice 和其他 Agent 一样，单独部署、经协议接进来；我们不在自己的进程里跑它，不嵌它的界面；它动工作台只经我们的 MCP 与 0018 的 guard，下单只进待确认。**
