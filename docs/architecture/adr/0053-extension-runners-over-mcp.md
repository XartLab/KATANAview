# 0053 — 扩展的进程外运行器：经 stdio 上的 MCP 交数据集，一个调用一个进程

**状态：** 已采纳 · **来源：** #2059（模块 M3），父规格 #2056 第 4 条；扩展 [0030](./0030-data-panels-are-analysis-tools.md)、[0052](./0052-extension-packs-format-and-loader.md)。实现细节由实现者定，用户未逐条确认。
**取号：** 0052 之后的空号；0050 被 #1946 占用。

## 背景

扩展要跑代码（Python 或 Node 的数据适配器、几分钟的重算任务）时，代码不能进本机服务的进程：崩了会拖垮服务，也不能让它看到网关、台账、密钥库（0006、0029）。

## 决定

1. **协议用官方 MCP SDK**（`@modelcontextprotocol/sdk` 1.32.2，MIT），不自写。起进程、探测、关闭的做法照 DeepSeek Harness（MIT，提交 39163dd3）的 `packages/mcp`、`packages/subprocess`，出处记在 THIRD_PARTY_NOTICES.md。
2. **一个调用一个进程。** 取数时排队（每个运行器的 `concurrency`）→ 起进程 → 调 tool → 关进程。崩了、超时、被杀只坏这一次调用；取消 = 杀进程；下一次调用重新起，就是恢复。代价是每次付一次启动耗时；要常驻的运行器等有真实需求再加。
3. **约定：一个 tool = 一个数据集。** tool 的 `_meta["katana/dataset"]` 写数据集说明（字段、单位、角色，同 0030），参数的 JSON Schema 就是 tool 的 inputSchema；返回 `{ asOf, availableAt, fields, rows, source? }`，`fields` 必须与登记的一致，对不上是 `bad_result`，不静默收；`availableAt` 不得早于 `asOf`。
4. **隔离。** 运行器的环境只有 MCP SDK 的白名单（HOME、PATH、USER 等）加清单里写的 `env`；清单拒绝密钥类名字与 `KATANA_` 开头的名字。**声明的网络域名（`network`）目前只登记并在装的时候给人看，进程层面没拦**（没有 OS 沙箱，也不管运行器再起的孙进程）；进程级隔离由 #2068 做。
5. **数字不由服务定。** `timeoutMs`、`concurrency` 由作者在清单里写，必填，服务不设默认值与上限；缓存条数、stderr 留多少字符等起步值登记在 #2063，没有实测。
6. **缓存键 `(扩展, 实体, asOf, 参数)`**：给了 `asOf` 的永不过期，取最新的按清单里的 `ttlMs`；失败不缓存；同一份请求在跑就共用一个任务。
7. **数据集状态**：计算中 / 完成于 … / 失败：原因，作为登记项的一部分（runners 类别自己名下）；数据集层同时读 datasets 与 runners 两类（`runnerDatasets`）。

## 不做

- 运行器拿网关、台账、密钥库；扩展经运行器下单。
- 常驻进程与跨调用的运行器状态。
