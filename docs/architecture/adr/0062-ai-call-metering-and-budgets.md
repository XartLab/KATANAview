# 0062 — AI 调用计量与预算：本机服务的大模型调用先占后结，按调用方设预算；内核是自己的 Rust 库，外层兼容 Magpie

**状态：** 提议（实现已按它做，用户尚未确认「外层兼容 Magpie、里层自做」这个方向）· **来源：** #2820；用户 2026-12-11 的话与 Claude 的建议见 [decisions.md](../../decisions.md) 2026-12-11。
跟 2026-10-26「无账号、无收费分级」一致：不做积分、套餐、支付、账号，钱就是美元。

## 背景

- 本机服务自己调大模型的有两处：自带对话（`packages/service/src/chat/engine.ts`）与无人值守任务的运行（`tasks/runs.ts`）。两处都用 TanStack AI 的 `chat()`，一轮里会多次调模型（每次工具调用后再调）。
  之前只有任务有一个「最多多少 token」的上限，按每轮 `RUN_FINISHED` 的用量事后数，不管钱，也不挡在调用之前。
- Agent 的凭据已经有了：MCP 令牌（[0060](./0060-mcp-endpoint-relays-to-the-page.md)，只存摘要、明文只给一次、可吊销），授权键是 `cli:<令牌名>`。
- Apache Magpie（magpie.apache.org，2026-12-11 读 `docs/setup/secure-agent-setup`、`docs/tools/egress-gateway/readme`、`docs/tools/agent-isolation/readme`）管的是 Agent 所在的机器：
  沙箱、凭据环境变量的剥离与按命令放行、出网白名单（egress-gateway，`EGRESS_ALLOW_EXTRA`，回环地址始终放行）、命令前的确定性守卫（agent-guard）。它的工具里没有调用花费的计量。

## 决定

### 1. 内核是 katana-billing，编成 WebAssembly 进新包 `@katanaview/billing`

- 计量与判门在我们自己的 Rust 库 katana-billing（MIT，提交 `8d041ac`）。它不碰网络、文件、时钟；每次状态变化交回事件，宿主存、重启时重放。钱是整数微美元，全程不用浮点。
- 新包 `packages/billing`（MIT）照 `packages/pine-wasm`：`upstream/` 是源码快照，`wasm/katana_billing.wasm` 提交，`scripts/build-wasm.sh` 重编（`--locked`、路径前缀换成与机器无关的，同一个 rustc 出同样的字节），`src/index.ts` 是类型化加载器（`kb_*` 出口，JSON 进出）。
- 跟 pine-wasm 不同的一处：`.wasm` 另以 base64 内嵌在 `src/wasm-inline.ts`（构建脚本生成）。本机服务会被打成单个 CommonJS 文件（网页版的 Node SEA、桌面版的 `service.cjs`），那里没有按路径读 `.wasm` 的地方；内嵌后三种跑法（开发、网页版、桌面版）读同一份。单测核对内嵌的与 `wasm/` 里的逐字节相同。

### 2. 先占后结，按每一次模型调用计

- **包一层适配器**（`packages/service/src/billing/metered-adapter.ts`）：TanStack 的 `chat()` 每次调模型都经适配器的 `chatStream`，包在这里就是每一次都过计量，不用改 `chat()` 的循环。
  `structuredOutput`、`compact` 不经计量，现在没人用；调了就报错，不让它悄悄绕过。
- 调用前 `begin`：输入上界 = 发出去的系统提示、消息、工具说明的 JSON 的 UTF-8 字节数（一个 token 至少一个字节），有工具时再加 1024（Anthropic 价格页「Tool use system prompt token counts」表最大的一格是 804，2026-12-11 读）；
  输出上界 = 请求里写的 `max_tokens`（没写就交一个极大的数，内核按价目表里这个模型的最大输出截，跟 TanStack 的 Anthropic 适配器默认发模型最大输出一致）。内核对每个适用的预算判「已结算 + 在途 + 本次 ≤ 上限」。
- **被拒不发请求。** 对话里出一条 notice（code `billing`，带内核给的原因：哪个预算、上限、已用、在途、这次要多少、差多少，或模型没定价），这一轮停下、不算失败；服务不写界面文字，页面按原因写话。任务运行以 `billing` 失败收场，原因写在 `stop.detail`。
- 流结束后：拿到了用量（`RUN_FINISHED` 或 `RUN_ERROR` 带的 `usage`，TanStack 的 `TokenUsage` 原样交给内核）就 `settle`，**流中断只记已经拿到的用量**；上游明确报错又没有用量就 `release`；
  别的情况（被人停下且没拿到用量、流正常结束却没给用量、用量认不出）留在途，每分钟对一次账，开始 30 分钟还没结算的按占用记成已花费、标 unknown（宁多算不漏账）。
- 代价：占用按最大输出算，Claude Sonnet 5.5 一次调用占 128000 × $10 / M ≈ $1.28 加输入部分，结算后多占的还回来。很小的预算（低于一次占用）会让每次调用都被拒，设置页的说明写了。

### 3. 调用方与预算

- 调用方：界面发起的（对话、界面里建的任务）是 `ui`；MCP 令牌发起的是 `cli:<令牌名>`。预算按调用方设，也可以设「所有人合计」（`*`）；周期是日或月，按本机时区切（夏令时变了跟着变）。
- **现在没有哪条路径会以 `cli:<名字>` 调模型**：MCP 的工具调用在页面里执行，不经服务的模型；任务只能在界面里建。`cli:<名字>` 的预算能设、计量接口认它，等以后 Agent 经 MCP 让服务调模型时直接生效。

### 4. 价目表

- 内置价（`packages/service/src/billing/prices.ts`）只放核对过官方价格页的：Anthropic 的默认模型 `claude-sonnet-5-5` 与预设里的几个（加 `claude-opus-5-5`），出处与读取日期写在代码旁。本机 Ollama 记 0。
- OpenAI 预设的几个模型没放：2026-12-11 读的价格页上已没有 gpt-5.6 与 gpt-5.5，gpt-6-astra 有长短上下文两套价、缓存写分 30 分钟与 12 小时，内核一个模型一套价放不下。待核对，用户在设置里自己填。
- **行为变化：没定价的模型以后会被拒**（失败即关）。以前 OpenRouter、Custom、OpenAI 的凭据能直接用，现在要先在「设置 › AI 用量」里给模型填价（本机的 LM Studio 之类填 0）。设置页把没定价、正在用的模型标出来。

### 5. 存储

- 数据目录的 `billing/events.jsonl` 只追加（一次一行；启动时最后一行写了一半就丢掉并改写文件，免得下一次追加接在它后面）；`billing/settings.json`（预算与改过的价）原子替换。
- 事件读不回来（中间坏了、内核不认）时不从空账开始（那样预算就被清零了）：计量停用，所有调用都拒，设置页写原因。
- 内核没有「每个预算本期的在途」的出口：宿主按事件自己记在途的调用（`begun` 加，结算、释放、对账减），已用从账单行里按本地日、月合计。

### 6. 外层兼容 Magpie

不写 Magpie 的代码，只在 Agent 接入的文档里写怎么配（[Agent 接口 · 用 Apache Magpie 隔离命令行 Agent](../../user/agent-interface.md#用-apache-magpie-隔离命令行-agent)）：MCP 令牌只交给那一条 Agent 命令、本机服务地址在出网白名单里、操作日志的字段怎么对上。读不到的 Magpie 页面标「待核对」。

## 后果

- 每一次模型调用都有账：回答下面一行回执（token 与花费），「设置 › AI 用量」有预算、本期已用与在途、价目表、按日 / 调用方 / 模型的账单。
- 内核的规矩与性质测试在 `packages/billing/upstream/tests/`；服务这一侧的验收（被拒不发请求、结算幂等、重启重放后账一致、流中断只记已拿到的用量、超时对账）在 `packages/service/src/billing/billing.test.ts`。
- 事件文件只增不减；没有压缩与归档（量：一次调用两三行，一行几百字节）。
- 不计：Agent 自己那一侧的花费（Claude Code、Codex 本身调模型不经本机服务）。
