# 0061 — 本机历史数据层：Parquet 按交易日分区、DuckLake 目录、Rust 的 Polars，经 Node 原生模块进服务

**状态：** 已采纳 · **来源：** 用户 2026-11-30（#2499、#2500）：「纯 Rust 的 Polars 加 DuckLake；ClickHouse 只是可选后端，有接口、用户自己部署，不是默认」；
纯 Rust、一步到位，不先写别的再重构；浏览器里不跑查询引擎；湖在服务数据目录下的 `data/lake/`。见 [decisions.md](../../decisions.md) 2026-11-30。
本机数据仓库（[0045](./0045-local-warehouse.md)，DBN 文件，按品种存 K 线）不在这次范围里，照旧。
第 2 步（2026-11-30）：A 股全市场日线存档（`ashare/day-bars.ts`）改存 `daily_raw`，旧的 `ashare/day-bars/*.json.gz` 头一次用到时导进湖、导完即删，不留双写。

## 背景

- 全市场日线存档是一天一个 `ashare/day-bars/{日期}.json.gz`，只留最近 260 个交易日；区间涨跌、RPS、百日新高、由日线推算涨停每次查询都把存档读成 JS 矩阵现算。
  历史往前补不动（封顶 260 天），办公电脑上也顶不住更长的窗口。
- 参照 tick-stock-panel（MIT，提交 4b2d154，2026-11-30 读源码）：按日分区的 Parquet、原始与加工两层、先写暂存再整批提交加原子替换、往前扩展历史单独一条管道。
  它的短处是 Python 调度、手写的目录扫描（哪些文件算数靠扫目录）。

## 决定

1. **存储接口只有一个**（`packages/data-engine/src/storage.rs` 的 `Storage`）：`scan(表, 列, 日期范围, 代码集合)`、`append(表, 交易日, 帧)`、`days(表)`。
   日期与代码的筛选下推给后端，别的计算不下推。`scan` 给 Polars 的惰性帧，计算只写一份、只认这个接口。
2. **默认后端是本地湖。** 数据是 Parquet（`files/main/<表>/date=YYYY-MM-DD/ducklake-<uuid>.parquet`，一天一个文件，zstd，列带 `field_id`），
   目录是 DuckLake 1.0（`catalog.sqlite`，SQLite 一个文件）。哪些文件算数只看目录库，不扫目录。ClickHouse 是可选后端（#2499 第 5 步），实现同一个接口。
3. **目录库用现成的库读写**：`ducklake-storage` 0.2.0（MIT，tobilg/datafusion-ducklake-provider 的目录层，SQLite 后端用自带的 rusqlite），不自己拼 DuckLake 的 SQL。
   查过的别的库与不用的原因：`ducklake`（borchero/ducklake-sdk，MIT）要 nightly 的 Rust；`datafusion-ducklake`（Apache-2.0）连着整个 DataFusion，我们的计算是 Polars。
4. **写一天是原子的。** 文件在 `staging/` 写完并落盘，目标路径记进意向清单 `pending`，改名进分区目录（目录项也落盘），再在目录库里一次提交。同一天再写是整天替换：
   用 DuckLake 的「重写数据文件」提交（一个事务里旧文件失效、新文件生效）。旧文件不在写的时候删（可能还有人照着旧快照在读），留到下次打开湖时让旧快照过期再删。
   打开湖时清掉 `staging/`，并删掉意向清单里记着、目录库又不认的文件。不按「目录库不认就删」扫目录：目录库丢了或被换成旧备份时那样会把还能救回来的数据全删掉（独立审实测过）。
   一个湖同一时间只许一个实例开着（`lock` 上的操作系统文件锁），第二个打开报错。
5. **不保留历史版本。** 只留最新一个快照，换过的日子做不了时间旅行。要保留时把整天替换改成「删除加追加」并不再让快照过期，接口不用动。
6. **表结构由程序定**（`src/schema.rs`），不从文件里猜；目录库里的表跟程序对不上就报错，不悄悄读。每张表每行带 `source`、`connector_version`、`as_of`、`available_at`。
7. **Rust 经 Node 原生模块进服务**（napi-rs）：服务进程直接加载 `native/data-engine.<平台>-<架构>.node`，不另起进程、不走 HTTP；干活在 libuv 的线程池里，不占 JS 线程。
   过界的数据按列（字符串数组与 `Float64Array`）。只有本机服务许引用这个包（`.dependency-cruiser.cjs` 的 `data-engine-only-from-service`）。

## 后果与取舍

- 多了一条 Rust 工具链，而且原生模块不进仓库：一份 77.1 MB（gzip 后 23.9 MB，2026-11-30 在 Linux x64 上量；`pine.wasm` 是 1.6 MB，所以它能进仓库、这个不能）。
  本机用 `pnpm --filter @katanaview/data-engine build:native` 编（从零约 17 分钟，之后是增量）；CI 与发版出各平台的产物归基础设施线程（#2501）。
- `ducklake-storage` 还年轻（0.2.0）。它自己拿 DuckDB 当对照跑测试；我们这边用 Node 自带的 SQLite 按规范的表直接查目录库、用 hyparquet 读文件，
  对过「别的读法读得出同一份数」（`packages/data-engine/src/index.test.ts`）。**还没有拿 DuckDB 本体挂这个湖读过**，待验。
- 「重写数据文件」在规范里的语义是内容不变的合并；我们拿它做整天覆盖。已知的后果（独立审在 ducklake-storage 0.2.0 上实测）：目录库里表的 `record_count` 不跟着变
  （写 3 行、5 行，把 5 行那天换成 1 行，再写 2 行：记的是 10，实际 6），换上来的文件 `row_id_start` 是空的。我们自己不读这两样；DuckDB 这样的读方会不会受影响没验过。
  要合规范得改成「删除加追加」（`commit_table_changes`，要写删除文件），记在 #2499 里，拿 DuckDB 验的时候一起定。
- 被换掉的旧文件要等下次打开湖才删：一次重算把很多天都换一遍时，磁盘上会暂时多出一份。
- 分区粒度（一天一个文件）照 tick-stock-panel；线程上限、流式阈值没有依据，不设硬编码的值，等 #2499 的测量。

## 不变量

- 取不到写原因，不写 0：没有数的日子、那天没行情的票，表里就是没有这一行；可空的列没给就是空。
- 读的人看不到半天的数：没提交的文件目录库里没有。
- 调用方给错东西（多出来的列、不许空的列里有空、同一只票两行、日期不是这一天）一律报错，不悄悄丢、不悄悄留一行。
- 整个数据目录可以搬走：文件位置都按相对路径算，不读目录库里记的绝对数据路径。
- 只删自己清单里的文件：打开湖时不因为「目录库不认」删任何东西。
