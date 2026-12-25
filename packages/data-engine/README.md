# @katanaview/data-engine

本机历史数据层（[#2499](https://github.com/XartLab/KATANAview/issues/2499)、[#2500](https://github.com/XartLab/KATANAview/issues/2500)，[决策记录 0061](../../docs/architecture/adr/0061-local-lake-parquet-ducklake-polars.md)）。
Rust 写的，编成 Node 原生模块，只给本机服务用；浏览器里不跑查询引擎。

现在有的（#2499 第 1 步）：存储接口与本地湖后端。计算（Polars）、连接器运行时、ClickHouse 后端在后面几步。

## 湖长什么样

服务数据目录下的 `data/lake/`：

| 路径 | 是什么 |
| --- | --- |
| `catalog.sqlite` | DuckLake 目录库（SQLite 一个文件）。哪些文件算数只看它，不扫目录。 |
| `files/main/<表>/date=YYYY-MM-DD/ducklake-<uuid>.parquet` | 数据文件。一个交易日一个文件（全市场约 5500 行），zstd 压缩，每列带 `field_id`。 |
| `staging/` | 暂存。文件先在这里写完并落盘，再改名进 `files/`，最后在目录库里一次提交。 |
| `pending` | 意向清单：改名进 `files/` 之前记下目标路径，提交后清掉。 |
| `lock` | 独占锁。一个湖同一时间只许一个实例开着，第二个打开会报错。 |

- 写一天是原子的：没提交的文件目录库里没有，读不到。进程死在哪一步，重开时都会清掉 `staging/`，并删掉意向清单里记着、目录库又不认的文件。
  不按「目录库不认就删」扫目录：目录库丢了或被换成旧备份时，数据文件一个都不删。
- 同一天再写是整天替换（一个事务里旧文件失效、新文件生效）。旧文件留到下次打开湖时才删，替换前开始的读照样读得完。湖不保留历史版本，做不了时间旅行。
- 整个数据目录可以搬走：文件位置都按相对路径算。
- 没有数的日子、那天没行情的票，在表里就是没有这一行；不写 0、不拿别的日子顶。

## 表

`daily_raw`（原始日线，不复权）：`symbol`（代码.交易所）、`date`、`name`、`open`、`high`、`low`、`close`、`prev_close`（交易所口径的昨收）、`volume`（股）、`amount`（元）、
`source`（来源）、`connector_version`、`as_of`（这行数说的是哪个时刻的事，毫秒）、`available_at`（我们什么时候拿到它，毫秒）。

表的定义在 `src/schema.rs`，表结构由我们定，不从文件里猜。目录库里的表结构跟程序对不上时直接报错，不悄悄读。

## 怎么用（Node）

```ts
import { openLake } from '@katanaview/data-engine'

const lake = openLake(join(dataDir, 'data', 'lake'))
await lake.append('daily_raw', '2026-11-27', {
  symbol: ['600000.XSHG'],
  close: Float64Array.of(10.2),
  source: ['tdx'],
  as_of: Float64Array.of(asOf),
  available_at: Float64Array.of(Date.now()),
})
const frame = await lake.scan('daily_raw', { from: '2026-11-01', symbols: ['600000.XSHG'], columns: ['date', 'close'] })
```

过界的数据按列：数字列是 `Float64Array`（空是 `NaN`）；写入时文字列是字符串数组；读出来的文字列与日期列是字典编码的
（`{ dictionary, codes }`，空是 -1，要逐行的字符串用 `textValues`）。行序一律先日期后代码。调用方给错东西（表、列、日期、重复的代码）抛 `LakeInputError`。

要把大块数据交给别的 Arrow 实现或原样转发，用 `lake.scanArrow(表, 选项)`：整块 Arrow IPC 流，一个 `Uint8Array`。

把全市场 260 天 × 5500 只的 8 列搬到 JS（2026-11-30，2 核 Linux，内存盘，5 次中位）：逐行造字符串 1557 ms；字典编码 289 ms；Arrow 整块 320 ms（110 MB）。
同一批数留在 Rust 里读是 133 ms，这是搬运的下限；要再快只能少搬——在 Rust 里算完只回结果。

Rust 侧的接口是 `Storage`（`scan` / `append` / `days`，`src/storage.rs`），`scan` 给的是 Polars 的惰性帧；计算只认这个接口，不知道底下是本地湖还是别的后端。

## A 股盘面计算（`src/ashare/`）

情绪周期阶段（`phase.rs`）、市场主线（`mainline.rs`）、异动边缘（`abnormal.rs`），功能与口径照 tick-stock-panel（MIT，见各文件头）；
`sim.rs` 是给开发与测试的模拟全市场（五千只票，按交易日与序号确定地生成）。本机服务的模拟行情源经 `simAshareMarketPhase`、`simAshareMainline`、
`simAshareAbnormalEdge` 调它，出的是标准数据集 `cn.marketPhase`、`cn.mainline`、`cn.abnormalEdge`（市场包 `wire/cn/cycle.ts`）。原生模块没编时这三张表报「未配置」。

盘中快照用 `simAshareIntradayQuotes(dates, count)`，交易日序列从模拟起点到目标日，`count` 为当日已开始的分钟线根数（1–240，不计午休）。
按 `simAshareListing` 的顺序一次取回全部股票的最新价和累计成交额。与个股分钟线共用日 K 和分钟路径，服务在同一交易分钟复用这两列。

## 构建与测试

```bash
pnpm --filter @katanaview/data-engine build:native   # 编本机平台的原生模块到 native/（要 Rust 1.94 以上）
pnpm --filter @katanaview/data-engine test:rust      # cargo test：湖的行为（写、读、筛、替换、中断后重开、搬家）
cargo run --release --example measure-lake           # 在 packages/data-engine 里跑：量 Rust 这一侧读写要多久
pnpm exec vp test run packages/data-engine           # Node 侧（要先 build:native）：经原生模块读写，并用 Node 自带的 SQLite 与 hyparquet 独立读一遍
```

## 原生模块不进仓库

`native/data-engine.<平台>-<架构>.node` 由 `build:native` 在本机编出来，不提交：一份 77.1 MB（gzip 后 23.9 MB，2026-11-30 在 Linux x64 上量），每个平台各一份、每次改 Rust 都变。
本地 `pnpm install` 复用已有缓存，启动开发服务、快检或全量测试前自动核对并补编。Git 工作树共享公共 Git 目录下的 `katana-native/`，无 Git 时只用本包的 target。缓存按平台、架构、构建选项、Cargo.toml、Cargo.lock、build.rs 和 src 下的 Rust 源文件内容区分。复制前校验 SHA-256，工作树之间不共享可写副本。手动运行 `build:native` 可强制 Cargo 核对工具链。切分支后重启正在运行的服务。

CI 与发版怎么出各平台的产物见 [#2501](https://github.com/XartLab/KATANAview/issues/2501)（基础设施线程）；
它落地之前，CI 上 Node 侧的测试是跳过的（没有产物），设 `DATA_ENGINE_REQUIRED=1` 时没有产物算失败。

## 用到的库

目录库的读写用 [`ducklake-storage`](https://github.com/tobilg/datafusion-ducklake-provider)（MIT），不自己拼 DuckLake 的 SQL；Parquet 与计算用 [Polars](https://github.com/pola-rs/polars)（MIT）；
Node 绑定用 [napi-rs](https://github.com/napi-rs/napi-rs)（MIT）。全部依赖的许可证见仓库根的 `THIRD_PARTY_NOTICES.md`。
做法参照 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel)（MIT，提交 4b2d154，2026-11-30 读 `backend/app/tickflow/repository.py`、`backend/app/services/kline_sync.py`）：按日分区的 Parquet、先写暂存再整批提交、原子替换；没有照它的 Python 调度与手写目录扫描。
