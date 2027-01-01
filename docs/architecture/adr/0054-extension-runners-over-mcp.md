# 0054 — 扩展的进程外运行器：经 stdio 上的 MCP 交数据集，一个调用一个进程

**状态：** 已采纳 · **来源：** #2059（模块 M3），父规格 #2056 第 4 条；扩展 [0030](./0030-data-panels-are-analysis-tools.md)、[0052](./0052-extension-packs-format-and-loader.md)。实现细节由实现者定，用户未逐条确认。
**取号：** 0053 被 #2073（M5）占用，取 0054；0050 被 #1946 占用。

## 背景

扩展要跑代码（Python 或 Node 的数据适配器、几分钟的重算任务）时，代码不能进本机服务的进程：崩了会拖垮服务，也不能让它看到网关、台账、密钥库（0006、0029）。

## 决定

1. **协议用官方 MCP SDK**，不自写。此决定当时用 `@modelcontextprotocol/sdk` 1.32.2（MIT）；当前代码用分拆后的 `@modelcontextprotocol/client` / `server` / `core` v2（Apache-2.0），以现代版本优先并保留旧版互通。起进程、探测、关闭的做法照 DeepSeek Harness（MIT，提交 39163dd3）的 `packages/mcp`、`packages/subprocess`，出处记在 THIRD_PARTY_NOTICES.md。
2. **一个调用一个进程，自成进程组。** 取数时排队（每个运行器的 `concurrency`）→ 起进程 → 调 tool → 关进程。崩了、超时、被杀只坏这一次调用；取消 = 杀整棵进程树（POSIX 对进程组发信号，另外趁父子关系还在时找出自己 setsid 出去的孙进程；Windows 用 `taskkill /T /F`），不听 SIGTERM 的宽限后 SIGKILL；下一次调用重新起，就是恢复。装载时起不来也不是永久失败：取数时退避重试启动（只重试起不来、崩溃、超时；回复不合约定这类每次都一样的错不重试）。传输是自己的 `ProcessGroupTransport`（官方 SDK 的 stdio 传输不能 detached），协议仍用官方 SDK。代价是每次付一次启动耗时；要常驻的运行器等有真实需求再加。
3. **约定：一个 tool = 一个数据集。** tool 的 `_meta["katana/dataset"]` 写数据集说明（字段、单位、角色，同 0030），参数的 JSON Schema 就是 tool 的 inputSchema；返回 `{ asOf, availableAt, fields, rows, source? }`，`fields` 必须与登记的一致，对不上是 `bad_result`，不静默收；`availableAt` 不得早于 `asOf`。**标准数据集**（0030，`CN_DATASETS`）的编号只许按标准字段、类型、单位、角色提供，对不上就拒绝装载；这样同一个标准数据集可以有多个提供者，当作备选来源由用户在「连接」里选。**非标准编号**必须带扩展前缀（包 id 的小驼峰，`demo-pack` → `demoPack.xxx`；小驼峰还原不回包 id 的，如 `x-1`，后面加包 id 的 sha256 前 8 位十六进制，不与 `x1` 同前缀），所以不会冒充标准、也不会撞别的扩展；装载时再跨包查一遍，非标准编号已被别的运行器登记就拒绝。一个运行器最多登记 256 个数据集、每个 tool 的 inputSchema 不超过 64 KiB（它随数据源清单推给每个客户端）。**一条 MCP 消息最多 10 MiB**（SDK 默认的上限，STDIO_DEFAULT_MAX_BUFFER_SIZE）：超了这次调用失败，原因写「reply larger than 10 MiB」。
4. **隔离。** 运行器的环境只有 MCP SDK 的白名单（HOME、PATH、USER 等）加清单里写的 `env`；清单拒绝密钥类名字与 `KATANA_` 开头的名字。**声明的网络域名（`network`）目前只登记并在装的时候给人看，进程层面没拦**（没有 OS 沙箱，也不管运行器再起的孙进程）；进程级隔离由 #2068 做。
5. **数字不由服务定。** `timeoutMs`（运行器每发一次进度通知就重新计）、`maxTotalMs`（不管有没有进度的总时长，到点就杀）、`concurrency` 由作者在清单里写，必填，服务不设默认值与上限；缓存字节数、进度合并间隔、重试次数、关闭宽限、stderr 留多少字符等起步值登记在 #2063，没有实测。
6. **缓存键 `(扩展, 实体, asOf, 参数)`**：默认**全部参数**进键，清单里 `cacheKey.ignore` 显式列不进键的参数；给了 `asOf` 的不过期（但 `asOf` 在未来的不缓存），取最新的按清单里的 `ttlMs`；失败不缓存；同一份请求在跑就共用一个任务；缓存按序列化后的字节数限（lru-cache），不按条数。进度事件每个任务最多每 250 ms 发一条（合并，只发最新）。
7. **数据集状态**：计算中 / 完成于 … / 失败：原因，作为登记项的一部分（runners 类别自己名下）；数据集层同时读 datasets 与 runners 两类（`runnerDatasets`）。

## 不做

- 运行器拿网关、台账、密钥库；扩展经运行器下单。
- 常驻进程与跨调用的运行器状态。
