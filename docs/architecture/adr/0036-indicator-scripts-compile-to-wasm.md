# 0036 — 指标脚本编译成 WASM，按根推进，只碰得到递进去的数

**状态：** 已采纳 · **来源：** 用户 2026-10-23 定（#319 的运行时；要求：高性能、简单、高效）
**修订：** 声明里的输出词按 [#1139](https://github.com/XartLab/KATANAview/issues/1139) 分批扩（隐藏槽、填充、水平线、按根着色、标记形状与文字、背景、K 线涂色、K 线输出）；第一步：声明的校验与给 Agent 的说明读同一张词表。WASM 接口（`out` / `input`）与 Worker 协议不变。
**修订 2026-10-27（[#1314](https://github.com/XartLab/KATANAview/issues/1314) / [#1315](https://github.com/XartLab/KATANAview/issues/1315)，用户 2026-10-26 定：先扩图上的声明）：** 导入从 2 个变 6 个，加 `seg`、`rect`、`stop`、`remove`，让脚本逐根推进时建、改、收尾、删跨根的对象（线段、区间框）；
宿主记对象表（`kind` 是声明 `objects` 的序号，`id` 脚本自取，同一个 `(kind, id)` 再调是改；`ago` 是往回几根；越界、种类不对、价格非有限数的调用直接忽略；每个 `kind` 最多同时 500 个，超了删最早建的），
每次运行开始时清空、跑完随 `result` 交回。其余不变：对象的样子仍由声明定，数据变了仍整段重算，合法的模块只导入 `katana` 下这六个名字。

**修订 2026-11-15（[#1993](https://github.com/XartLab/KATANAview/issues/1993)，主会话定、用户授权自行判断，见 [decisions.md](../../decisions.md)「脚本策略接口」）：** 运行时搬成包 `@katanaview/script`（`packages/script`），浏览器的脚本 Worker 与本机服务的 Worker 线程加载同一份；
导入从 6 个变 9 个，加策略的 `entry`、`close`、`close_all`（AssemblyScript 里写 `strategyEntry`、`strategyClose`、`strategyCloseAll`），只记成意图序列，成交由执行包的回放撮合按 K 线估算（0032），不在运行时里算仓位。声明多一块 `strategy`。

**修订 2027-01-02（[#3987](https://github.com/XartLab/KATANAview/issues/3987)，用户定）：** 策略回测收成 Pine 一套内核，这套运行时的策略部分只修错、不加功能，功能搬完后停用；指标部分照常。见 [decisions.md](../../decisions.md)「回测收成 Pine 一套内核」。

## 背景

用户要的是「跟 Agent 说一句，图上就出现想看的东西」，不想把 OpenMarket wrun 的 89 个示例逐个手抄成内置指标（对齐表 `docs/parity/openmarket.md` 第 11 节）。
图上的东西要按根算、带状态（供需框回补后熄灭这类状态机），声明式的分析工具（0011）表达不了，得有一个跑脚本的运行时。
0011 定了「v0 不执行 Agent 写的代码，真要跑代码另写一条决策记录」，这一条就是它。

调研（2026-10-23，完整对比在 #319 的评论里）：

| 做法 | 安全靠什么 | 实测：EMA 21 + 上穿，10 万根 |
|---|---|---|
| OpenMarket wrun：AssemblyScript 在浏览器的 Worker 里编译成 WASM，按根调 `onBar()`，形成中的那根从快照回滚，内存 4 MiB、运行 20 秒上限 | 构造：WASM 只有宿主递进去的函数 | — |
| 本方案（AssemblyScript 0.28 编译成 WASM） | 构造 | 19 ms（编译另 376 ms，产物 212 字节） |
| PineTS（AGPL-3.0，Pine 转成 JS，`new Function` 执行） | 只能靠外面套沙箱 | 802 ms（含转译） |
| 自造 JSON 表达式规格 | 构造 | — （状态机写不出来） |

- Pine 自己的执行模型也是「历史根各跑一次，实时根每次更新前回滚到上次提交的状态，收盘时提交」（TradingView 文档 Execution model）；按根推进与快照回滚是通用的合同，跟语言无关。
- Figma 插件 2019 年在 Realms 垫片上连出沙箱逃逸，一周内换成 QuickJS 编译的 WASM，修完也没换回去（Evan Wallace，An update on plugin security）；
  Shopify Functions 用 WASM 跑商家代码、按指令数设上限。

## 决定

- **运行时的核心是一个 WASM 接口，不是一门语言。** 脚本编译成 WASM 模块：
  - 导出 `onBar(time, open, high, low, close, volume)`，宿主从最早一根起逐根调；可选导出 `onStart()`，在第一根之前调一次。模块里的变量就是状态。
  - 只能导入 `katana.out(slot, value)`（往第 slot 个输出槽写这一根的值）和 `katana.input(i)`（读第 i 个参数的值），以及上面修订加的画对象的四个（`seg`、`rect`、`stop`、`remove`）；AssemblyScript 自带的 `env.abort` 用 `--use abort=` 关掉。模块要别的导入一律不实例化。
  - 一根上没写的槽是空值，不画。
- **画什么由声明决定，代码只写数。** 脚本连同一份 JSON 声明交来：标题、叠在主图还是副图、每个输出槽画成什么（线、阶梯、柱、圆点、价格处的标记）与颜色。
  声明先校验，校验不过不编译。画仍走图表引擎自己的画法与皮肤；区间框、形状、底色、HUD 等 #586–#589 做完再加进声明。
- **语言先用 AssemblyScript**（Apache-2.0，与 wrun 同；写法是 TypeScript，模型熟；编译器能在浏览器里跑）。以后要 Pine，就写一个编译到同一接口的前端，接口与已存的脚本不动。
- **编译与运行都在一个专用 Worker 里。** 编译结果按源码缓存；内存上限 64 页（4 MiB，同 wrun）；一次运行超时（2 秒）就整个 Worker 结束重建，图上报错。
  Worker 里只有宿主代码；脚本拿不到 `fetch`、存储、`window.katana`、下单网关，因为 WASM 里根本没有这些。
- **数据变了就整段重算。** 跟内置指标一样（图表数据一变，所有指标重算）；10 万根 19 ms，现在够用。
  实时根的快照回滚（只重算最后一根）是接口已经留好的优化：状态都在线性内存与可变全局里，以后宿主拷一份就是快照。
- 脚本是图表面板的一个图层（`ref: 'script'`，脚本文本存在图层上），跟工作区一起保存；Agent 经 `addLayer` 加（跟别的面板动作一样过 0018 的唯一 guard）。
  参数照 Pine 的 input：声明里写 `inputs`（int、float、bool、enum），脚本用第二个导入 `katana.input(i)` 读；图层设置里调参数、改每条输出的颜色（引擎的 `color` 参数），参数存在图层的 `params` 上，跟内置指标一样。
  脚本能存成「我的脚本」（#182 的「我的工具」，照 TradingView 指标窗口的 My scripts）：存在个人偏好里，跟账户走（同 0010），在指标库的「我的脚本」里加到任何图上；存的是同一份定义文本，删掉存着的那份不动已经在图上的。
  对话里 Agent 交脚本照 0011 交分析工具的做法：回复里一个 ```katana-script 代码块（内容是同一份定义），对话画成脚本卡，人点「加到图上」才经 `addLayer` 加到工作区里的图表；格式说明随第一句话附给 Agent（`src/analysis/script/agent-guide.ts`）。

## 后果与取舍

- 编译器要下载一次：AssemblyScript 与 Binaryen 压缩后约 2.9 MB，只在第一次用脚本时按需加载，不进主包。
- 脚本出错（编译不过、超时、要了不认识的导入）只影响这一个图层，图例写出原因。
- 同一份 WASM 以后可以在 k-atana 的 Rust 内核里用 Wasmtime 跑，让回测与图上用同一份算法；这一点还没实测，等 #319 的回测部分。
- 「改一个指标只重算下游」的白板（#319）在这个接口之上做，这条不管。
