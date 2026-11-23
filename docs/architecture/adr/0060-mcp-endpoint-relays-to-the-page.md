# 0060 — 本机服务的 MCP：令牌按 Agent 发，工具调用转给开着的页面经同一道 guard 执行

**状态：** 已采纳 · **来源：** #451（用户 2026-11-24：「那就先把 #451 做了」；设计由主会话定，见 decisions.md 2026-11-24）。落实 [0038](./0038-agents-are-deployed-separately-and-connect-by-protocol.md) 的「本机服务的 MCP」一半；
权限沿用 [0018](./0018-agent-permissions-and-single-gate.md)，下单沿用 [0029](./0029-gateway-lock-and-risk-live-in-the-service.md)。

## 背景

0038 定了：Claude Code、Codex 等进程外的 Agent 经它们自己的用户级 MCP 登记用 KATANA 的工具，本机服务要开一个 MCP 端点（#451）。#451 留着三个没定的问题：
令牌怎么对上 0018 的 `kind:name`、哪些工具在服务里直接执行、改界面的工具怎么转给开着的窗口（没开窗口时返回什么）。

2026-11-24 读 main（536cf8f8）时，这三件事大半已经有现成的路：

- **工具表只有一张。** `src/agent/ops.ts` 的 `OPS` 经 `gate.ts` 的 guard 执行；自带助手（#1915）的工具由 `src/agent/builtin-tools.ts` 从这张表生成（名字是路径用下划线连，`ledger_status`；参数是 `{ args: [...] }`）。
- **服务把工具调用交给页面执行的通道已经有了。** 无人值守任务（#1915 第五刀）的模型循环在服务里跑，工具调用停在服务的待执行队列里（`packages/service/src/tasks/runs.ts`），页面的运行宿主（`src/connections/tasks.ts` 的 `startRunHost`）每秒取一次、经 guard 执行、交回结果。原因同这里：工作区、面板、台账的状态在页面里，服务没有。
- **官方 MCP SDK 已经是服务的依赖**（`@modelcontextprotocol/sdk` 1.32.2，0054 引入）。

参照（2026-11-24 读）：MCP 规范 2025-06-18 的 Streamable HTTP 传输（服务器「必须校验 Origin 头防 DNS 重绑定」、本机运行时「应只绑 127.0.0.1」，POST 可以直接回 `application/json`）；
SDK 的 `StreamableHTTPServerTransport` 无会话模式（`sessionIdGenerator: undefined`）；SDK 客户端的默认请求超时 `DEFAULT_REQUEST_TIMEOUT_MSEC = 60000`（`shared/protocol`）；
Claude Code 的 `claude mcp add --transport http <名字> <地址> --header "Authorization: Bearer …"`（code.claude.com/docs/en/mcp）。

## 决定

### 1. 工具在页面里执行，服务只转发

- 服务挂 `POST /mcp`（Streamable HTTP，无会话，回 JSON，不开 SSE 流；`GET`、`DELETE` 回 405）。协议用官方 SDK，不自写。
- `tools/call` 不在服务里执行：服务把调用放进**页面待执行队列**，开着的页面取走，用身份 `cli:<令牌名>` 经 `api.connect` 拿句柄、走 guard 执行，结果交回，服务原样回给 Agent。
  这就是无人值守任务那条路：队列抽成服务里的一个模块，任务与 MCP 共用；页面的运行宿主一处取两种调用。
- **服务里不直接执行任何工具**，下单也不例外：下单经页面的 `execution.submit` 进待确认（0018 的 `orders` 只有「先问」、「拒绝」），跟 `window.katana`、自带助手一样。
  所以这里不需要 0029 的 `agent` 角色，也不新开服务里的权限判定；权限只有 0018 的一份，存在页面里。
- 没有页面在取：页面最近一次来取的时间超过 3 秒（运行宿主每 `HOST_POLL_MS` = 1000 毫秒取一次，三次没来算没开），`tools/call` 立刻回错误「KATANA 没有打开的窗口：打开 KATANA 再试」，不排队。
  有页面在取但这次调用 50 秒内没交回：回错误「KATANA 的窗口没有在 50 秒内答复」。50 秒取自 SDK 客户端默认的 60 秒超时减去 10 秒余量，让 Agent 先收到我们的原因，而不是它自己的超时。
- 几个窗口同时开着：谁先取走谁执行（同任务现在的做法），每个调用只交给一个窗口。

### 2. 工具表就是自带助手的那一张

- `tools/list` 回的就是 `builtin-tools.ts` 生成的那张：读一直列，写也全列（MCP 的工具表在会话开始时就要给，那时还不知道权限；被拒的调用由 guard 返回协议里的话）。
  不另编一套「十个左右的粗工具」：那是第二套词汇，跟自带助手、无人值守任务对不上，文档和测试都得写两份。#451 评论里「工具少而粗」的担心（每个工具都进 Agent 的上下文）记成待定，等实测上下文占用再说。
- 工具说明来自页面：服务不引入 `src/agent/`（它在应用的依赖图里），页面连上服务后把当前的工具说明交给服务（`PUT /mcp/tools`，只给 `ui` 角色），服务存进数据目录，下次启动没开页面时也能回 `tools/list`。
  从没交过：`tools/list` 回空表，`instructions` 写「打开一次 KATANA 的窗口后再列工具」。

### 3. 令牌：按名字发，只存摘要，可吊销

- 令牌由界面发：`POST /mcp/tokens {name}` → `{ name, token, url }`，明文只在这一次回答里出现；`GET /mcp/tokens` 列名字、发放时间、最近一次使用；`DELETE /mcp/tokens/<名字>` 作废。三个都只给 `ui` 角色。
- 名字 1 到 64 个字符，只许小写字母、数字、`-`（会出现在授权键和命令行里）；同名再发就是换新令牌，旧的立即作废。最多 32 个（起步值，待定；登记要人在界面里点，条数受人控制，同 0018 的 MAX_AGENTS 理由）。
- 令牌 32 字节随机数（base64url，同运行 token），存 `sha256` 摘要到数据目录的 `mcp-tokens.json`；比较用摘要的常量时间比较（同 `access.ts`）。没有数据目录时只在内存里，服务停了就作废。
- 身份：令牌名 `claude-code` → 0018 的授权键 `cli:claude-code`。`AgentKind` 加 `cli`。第一次调用时照 0018 自动登记，默认只有「读界面状态」。作废令牌不删授权（同 0018：删登记要人在「连接」里点），作废后的调用回 401。
- 页面里的脚本仍能经 `window.katana.connect({ kind: 'cli', … })` 冒用这个身份：0018 的身份本来就是自报的，这层防的是「按文档调接口的 Agent 做了不该做的事」，不是页面里的恶意代码。令牌防的是另一件事：本机别的进程、浏览器里的网页够不着 `/mcp`。

### 4. `/mcp` 的三关

| 关 | 要求 | 不过 |
|---|---|---|
| Host | `127.0.0.1:<实际端口>`（同 `access.ts`，挡 DNS 重绑定） | 403 |
| Origin | **必须没有**：MCP 客户端是命令行进程，不带 Origin；浏览器里的网页发 POST 一定带 | 403，不带 CORS 头 |
| 令牌 | `Authorization: Bearer <MCP 令牌>`；运行 token、测试车道 token 都不认 | 401 |

`/mcp/tools`、`/mcp/tokens` 是界面用的，走原有的三关（Origin 在清单里、运行 token）。

### 5. 地址

- 地址是 `http://127.0.0.1:<服务端口>/mcp`。网页版的端口固定 7731（0035），登记一次一直能用。
- 桌面版的端口每次启动随机（0020）：登记的地址下次启动就失效。这一篇不改端口策略：界面发令牌时给的是当前地址，并写明「桌面版每次启动地址会变」；固定地址由 #797（一键登记）一起定。

### 6. 不做

- 服务里的权限判定、服务里执行工具、给 MCP 单开旁路。
- 对外事件流、通用限流、机器可读的 HTTP 接口契约、局域网访问：#451 原来列着，另开票（不是 MCP 的前置）。
- WebMCP（浏览器里的入口）：等规范定，见 #451 的评论。
- 一键登记进 Claude Code / Codex 的用户配置：#797。

## 后果与取舍

- KATANA 的窗口没开，MCP 什么都做不了（读也不行）。这是「状态在页面里」的代价，跟无人值守任务一样；以后状态搬进服务再改。
- 一次调用最快要等页面下一次来取：平均半秒，最多一秒（`HOST_POLL_MS`）。Agent 一轮调十几次工具时能感觉到。实测慢再把取改成 WebSocket 推。
- 工具表大约 40 个（ops.ts 的读写全列），比 #451 设想的十个多，进 Agent 上下文的字更多。

## 不变量

**工具调用只有一条执行路：页面里经 0018 的 guard。服务只转发、不判权限、不执行；`/mcp` 只认 MCP 令牌、不认任何带 Origin 的请求。**
