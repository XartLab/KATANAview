# 本地仿真找错：借鉴 Antithesis 能做到哪

2026-12-29 调研。票：#3506（下单规则）、#3522（补输入和故障）。

## 他们怎么做

[Antithesis](https://antithesis.com/docs/) 是托管服务：把整套系统放进一台完全可重放的虚拟机，从「到过新情况」的时刻分叉出很多条时间线，一路注入故障，检查性质有没有被打破。搜索和虚拟机不开源，公开的只有外围：

| 仓库 | 能用到什么 |
| --- | --- |
| [antithesis-plugin](https://github.com/antithesishq/antithesis-plugin)（写法指南） | 性质分两种：「必须一直成立」和「至少要到过一次」。每一步难到的情况都做标记，不只标最后一步。先让输入表达得出来，再加机器 |
| [bombadil](https://github.com/antithesishq/bombadil)（MIT） | 在真界面上自动操作找错，本地能跑。它会给网页代码插桩，但按覆盖率引导搜索的接口（`lib/antithesis-fuzzer`）只连他们的平台 |
| [bombadil-drivers](https://github.com/antithesishq/bombadil-drivers)（MIT） | 手机和桌面程序的驱动，从纯黑盒到带插桩。接口还是原型。我们是网页，暂时用不上 |

## 我们已经有的

下单网关本身就适合重放：`packages/execution/src` 直接看时间的只有 4 处、随机数 2 处，不直接联网、不读写文件，时钟和存储都从外面传入。`scripts/order-lab.ts` 用真网关、真台账、真模拟场所，加受控时钟和「场所拒第 N 笔」。单进程每秒约 1,000 步。

## 试出来的

同一个检查台，各跑 25 秒、两个种子：

| | 纯随机 | 从新情况处分叉 |
| --- | --- | --- |
| 有效步数 | 约 23,800 | 约 9,100（另有约 17,600 步在重走前缀） |
| 不同情况 | 约 11,700 | 约 7,100 |
| 10 种要紧情况到过 | 10 | 10 |
| 毛病种类 | 107、108 | 101、109 |
| 网关代码块 | 约 27% | 约 27% |

- 这个规模上分叉没有好处：没有快照，只能从头重走。先不做引导搜索。
- 毛病种类数的是「性质 × 市场 × 动作」的组合，不是独立的缺陷数，根因只有几条。
- 两种方法停在同一批代码。**短板是输入，不是搜索。**

## 缺的输入

网关里 10 秒一次都没跑到的函数，按类归并：

1. 杠杆、保证金、爆仓：`changeMargin`、`marginEstimate`、`watchMargin`、`liquidationLine`
2. 集合竞价：`auctionStep`、`acceptPending`、`submitPending`
3. 重启恢复：`restore`、`restoreEntries`
4. 引擎下的单：`placeEngine`、`engineRejected`、`instanceBlockMessage`
5. 真交易所侧的止盈止损：`replaceLevels`、`syncLeg`、`sweepVenueExits`、`closeAtVenue`
6. 回放交易：`openReplayAccount`、`resumeReplayAccount`、`finishReplayAccount`

模拟盘那一半的故障只有「场所拒单」。真交易所那一半（`scripts/order-lab-exchange.ts`，OKX 与币安）2026-12-30 起有：回执丢了、回报迟到、重复、乱序、断线后补发。守四条：交易所里有的单不记「未送达」，分不清的报待核实，同一个意图只发一次，最后台账和交易所对得上。还缺：保存失败、下单中途进程被杀。

失败会打印一行重放命令，照着跑就只重放那一个：`pnpm check:orders --replay okx 3586 0`。平时快档跟着相关改动跑（`pnpm test:quick`），全量是 `pnpm check:orders`。

## 做法

1. 输入和故障都做成同一张动作表里的动作，由一个种子决定，失败打印种子和最短步骤。
2. 每加一类，先写「至少要到过一次」的标记。没到过就算检查没通过，免得绿了其实没测到。
3. 性质写在规则书里，一处维护，三个市场共用。
4. 先随机。等单次重放明显变贵（比如接上 SQLite 和重启）再考虑快照和分叉。
5. 界面用 Bombadil 单独跑，只接仿真行情和模拟盘。

第一批按危险程度排：回执丢失和重复回报、重启恢复、真交易所侧止盈止损、爆仓。

## 做不到的

- 整机级重放（数据库进程、操作系统线程、真实网络）需要他们那种虚拟机。[Hermit](https://github.com/facebookexperimental/hermit) 方向相近，只支持 Linux，没有试过。
- 只能查到写进性质里的错。真交易所的实际行为仍要用它们的模拟环境核对。
