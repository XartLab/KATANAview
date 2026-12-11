# 0062 — AI 调用计量与预算：本机服务的大模型调用先占后结，按调用方设预算；内核是自己的 Rust 库，外层兼容 Magpie

**状态：** 提议（实现已按它做；「外层兼容 Magpie、里层自做」以及下面各条设计，用户还没有确认，所以没有写进 [decisions.md](../../decisions.md)，那里只记用户确认过的）· **来源：** #2820。
跟 2026-10-26「无账号、无收费分级」一致：不做积分、套餐、支付、账号，钱就是美元。

## 背景

- 本机服务自己调大模型的有两处：自带对话（`packages/service/src/chat/engine.ts`）与无人值守任务的运行（`tasks/runs.ts`）。两处都用 TanStack AI 的 `chat()`，一轮里会多次调模型（每次工具调用后再调）。
  之前只有任务有一个「最多多少 token」的上限，按每轮 `RUN_FINISHED` 的用量事后数，不管钱，也不挡在调用之前。
- Agent 的凭据已经有了：MCP 令牌（[0060](./0060-mcp-endpoint-relays-to-the-page.md)，只存摘要、明文只给一次、可吊销），授权键是 `cli:<令牌名>`。
- Apache Magpie（magpie.apache.org，2026-12-11 读 `docs/setup/secure-agent-setup`、`docs/tools/egress-gateway/readme`、`docs/tools/agent-isolation/readme`）管的是 Agent 所在的机器：
  沙箱、凭据环境变量的剥离与按命令放行、出网白名单（egress-gateway，`EGRESS_ALLOW_EXTRA`，回环地址始终放行）、命令前的确定性守卫（agent-guard）。它的工具里没有调用花费的计量。

## 决定

### 1. 内核是 katana-billing，编成 WebAssembly 进新包 `@katanaview/billing`

- 计量与判门在我们自己的 Rust 库 katana-billing（MIT，提交 `68fe55d`）。它不碰网络、文件、时钟；每次状态变化交回事件，宿主存、重启时重放。钱是整数微美元，全程不用浮点。
- 新包 `packages/billing`（MIT）照 `packages/pine-wasm`：`upstream/` 是源码快照，`wasm/katana_billing.wasm` 提交，`scripts/build-wasm.sh` 重编（`--locked`、路径前缀换成与机器无关的，同一个 rustc 出同样的字节），`src/index.ts` 是类型化加载器（`kb_*` 出口，JSON 进出）。
- 跟 pine-wasm 不同的一处：`.wasm` 另以 base64 内嵌在 `src/wasm-inline.ts`（构建脚本生成）。本机服务会被打成单个 CommonJS 文件（网页版的 Node SEA、桌面版的 `service.cjs`），那里没有按路径读 `.wasm` 的地方；内嵌后三种跑法（开发、网页版、桌面版）读同一份。单测核对内嵌的与 `wasm/` 里的逐字节相同。

### 2. 先占后结，按每一次模型调用计

- **包一层适配器**（`packages/service/src/billing/metered-adapter.ts`）：TanStack 的 `chat()` 每次调模型都经适配器的 `chatStream`，包在这里就是每一次都过计量，不用改 `chat()` 的循环。
  `structuredOutput`、`compact` 不经计量，现在没人用；调了就报错，不让它悄悄绕过。
- 调用前 `begin`：输入上界 = 发出去的系统提示、消息、工具说明的 JSON 的 UTF-8 字节数（一个 token 至少一个字节），有工具时再加 1024（Anthropic 价格页「Tool use system prompt token counts」表最大的一格是 804，2026-12-11 读）。
  内核先找出管到这次调用的预算（`*` 或同名调用方），再查价；对每个管到的预算判「已结算 + 在途 + 本次 ≤ 上限」。
- **发什么占什么。** 服务给每次调用在请求里显式写输出上限，占用用的就是这同一个数：Anthropic 的 `max_tokens`、OpenAI Chat 的 `max_completion_tokens`、Responses 的 `max_output_tokens`、Ollama 的 `options.num_predict`（`metered-adapter.ts` 的 `withOutputCap`，按 `ChatModel.wire` 选字段）。
  这样「占用是上界」才真的成立：实际输出不会超过请求里发的上限。上限可在「设置 › AI 用量 › 输出上限」里配，**对话默认 16384，是起步值，待测量**（测量票 XartLab/katanaview#2821：取账本里每次调用输出 token 的 p99 来定）；任务每次调用取「本次运行 `caps.maxTokens` 的剩余额度」与对话上限中较小的一个（`caps.maxTokens` 是整次运行输入加输出的总额，不能当单次的输出上限）。没有价的模型内核不知道它的最大输出，请求里的上限再按 16384 截一次，免得发出上游认不了的数。
  价目表里的「最大输出」只当上界：请求发的上限被它截（Sonnet 5.5 这类默认开 adaptive thinking 的模型，思考 token 也算在 `max_tokens` 里，上限太小会被截断，回答里要写明、能调大）。
- **被拒不发请求。** 对话里出一条 notice（code `billing`，带内核给的原因：哪个预算、上限、已用、在途、这次要多少、差多少，或模型没定价、计量停用），末尾一句能点，直接打开「设置 › AI 用量」；
  这一轮停下、不算失败；服务不写界面文字，页面按原因写话。任务运行以 `billing` 失败收场，原因写在 `stop.detail`。
- **流怎么收尾，账就怎么记。**
  - 一点内容（文字、思考、工具调用）都没流出就报错、且不是用户停的：上游没做事，`release`；
  - `RUN_FINISHED`，或 code 是 `max_tokens` / `context_overflow` 的 `RUN_ERROR`：带的是最终用量，按它 `settle`；
  - 其余（已流出内容后出错、用户点停止、流断了、流结束却没给用量、用量认不出）：没有最终用量，当场按占用全额记成 unknown（内核的 `abandon`），不再挂着等对账。
    出错时 `RUN_ERROR` 上带的 `usage` 只是 `message_start` 那份（输出才 1 个 token），不能当最终用量。
  每分钟对一次账、开始 30 分钟还没结算的按占用记成已花费的兜底还在，只兜进程被杀这类漏网的（宁多算不漏账）。
- 代价：占用按请求发的输出上限算，默认 16384 时 Sonnet 5.5 一次调用占 16384 × $10 / M ≈ $0.16 加输入部分，结算后多占的还回来。很小的预算（低于一次占用）会让每次调用都被拒，设置页的说明写了。

### 3. 调用方与预算

- 调用方：界面对话是 `ui`；任务的运行是 `task`（独立的调用方：预算可单独设，跑飞的任务吃不到对话的预算）；MCP 令牌发起的是 `cli:<令牌名>`。预算按调用方设，也可以设「所有人合计」（`*`）；周期是日或月，按本机时区切（夏令时变了跟着变）。
- **现在没有哪条路径会以 `cli:<名字>` 调模型**：MCP 的工具调用在页面里执行，不经服务的模型。`cli:<名字>` 的预算能设、计量接口认它，等以后 Agent 经 MCP 让服务调模型时直接生效。

### 4. 价目表

- 内置价（`packages/service/src/billing/prices.ts`）只放核对过官方价格页的：Anthropic 的默认模型 `claude-sonnet-5-5` 与预设里的几个（加 `claude-opus-5-5`），出处与读取日期写在代码旁。本机 Ollama 记 0。
- OpenAI 预设的几个模型没放：2026-12-11 读的价格页上已没有 gpt-5.6 与 gpt-5.5，gpt-6-astra 有长短上下文两套价、缓存写分 30 分钟与 12 小时，内核一个模型一套价放不下。待核对，用户在设置里自己填。
- **没定价的模型：只有某个预算管到这次调用时才拒**（内核 `Unpriced` / `UnknownModel`）；没有预算管到就照常放行，占用 0，结算时记 token、费用标「未定价」（内核里单独的状态 `settled_unpriced`，账单行的 `unpriced` 计次数，不是 0 元）。
  理由：失败即关是为了守住预算；没有预算管到时拒绝什么也没守住，只是把 OpenAI、OpenRouter、Custom 用户挡在门外。用户一旦设了预算，保证就是严格的：`*` 预算管所有人，所以未定价模型都会被拒，要先给模型填价。
  预算是后来设的，之前的未定价调用不回溯计入；之后再定价，已发生的调用仍按发生时的快照。设置页把没定价、正在用的模型标出来。

### 5. 存储

- 数据目录的 `billing/events.jsonl` 只追加：第一行是账本版本头（`{"type":"ledger","version":1}`），之后一次一行；启动时最后一行写了一半就丢掉并改写文件，免得下一次追加接在它后面。`billing/settings.json`（预算、改过的价、对话输出上限）原子替换。
  `billing/.lock` 是进程锁（照 `warehouse/lock.ts`，同步版 `acquireLockSync`）：同一数据目录只有一个服务进程在计量，拿不到锁的进程计量停用。
- **账本读不回来、设置读不出、拿不到锁，都一样：不从空账开始（那样预算就被清零了），计量停用，会花钱的调用一律拒（失败即关），设置页写原因与文件路径。** 内核给明确的错误类型（`unsupported_version` 版本不认识、`corrupt` 内容坏了、`invalid` 参数不对），宿主据此走恢复流程。
  设置里有一条预算不合法也算读不出，不悄悄丢掉其中的预算。
- **出路**：只有 `ui` 能调用的「挪开坏文件、从头记」（`POST /billing/recover`）：把坏的文件改名保留（`events.broken-<时间>.jsonl`，不删）后从头记；这是用户明确做的选择，不算悄悄清零。设置页给出文件路径和这个操作；计量停用时设置不能写（`409`），免得盖掉读不出的那份。
- **价目表里记 0 的模型在计量停用时照放、不记账**：它们不花钱，预算守不住也没损失。看的是价（设置里的价盖过内置的），不是供应商：给 Ollama 填了价的模型照拒；设置文件读不出时价目表不全，一个也不放；账本坏或锁被占时设置读得出（只读，不需要锁），照价判断。
- 每个预算本期的已用与在途、所有在途的合计，都由内核的 `budget_status` 给（wasm 出口 `kb_budget_status`），宿主不再另算一份。

### 6. 外层兼容 Magpie

不写 Magpie 的代码，只在 Agent 接入的文档里写怎么配（[Agent 接口 · 用 Apache Magpie 隔离命令行 Agent](../../user/agent-interface.md#用-apache-magpie-隔离命令行-agent)）：MCP 令牌只交给那一条 Agent 命令、本机服务地址在出网白名单里、操作日志的字段怎么对上。读不到的 Magpie 页面标「待核对」，独立审查没能查到出处的名字（`agent-iso.sh`、`AGENT_ISO_ALLOW`、egress-gateway 的默认地址）也标「待核对」。
隔离的前提也写在那一节：**数据目录（账本、设置）不能在 Agent 沙箱的可写范围里**，账本与设置是明文文件，能写的进程能清零账、抬高预算，本机方案防不了有写权限的人。

## 后果

- 每一次模型调用都有账：回答下面一行回执（token 与花费），「设置 › AI 用量」有预算、本期已用与在途、价目表、按日 / 调用方 / 模型的账单。
- 内核的规矩与性质测试在 `packages/billing/upstream/tests/`；服务这一侧的验收（被拒不发请求、没定价的放行与拒绝、结算幂等、重启重放后账一致、流怎么收尾账就怎么记、发什么占什么、计量停用时失败即关与恢复、进程锁、超时对账）在 `packages/service/src/billing/billing.test.ts`。
- 事件文件只增不减；没有压缩与归档（要做的话开「快照 / 压缩」的票）（量：一次调用两三行，一行几百字节）。
- 不计：Agent 自己那一侧的花费（Claude Code、Codex 本身调模型不经本机服务）。

## 没做的（要开票）

- 拒绝原因里带模型与分档价（Haiku 5.5 这类按提示长短分两档价的模型，内核一个模型一套价，现在在设置里按高的一档填）。
- 起步值的测量（XartLab/katanaview#2821，已开）：对话输出上限 16384，取账本里每次调用的输出 token 的 p99；`MAX_BUDGETS`、`MAX_LIMIT`、`MAX_PRICE`、`MAX_OUTPUT_CAP`、路由请求体上限 `MAX_BODY` 等起步值同理。
- 事件账本的快照 / 压缩。
- 输入上界收紧：现在按最高的输入单价（1 小时缓存写）乘字节数，服务不开 prompt cache 时可以只用普通输入价；Anthropic 有没有自动缓存待核对。
