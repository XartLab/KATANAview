# @katanaview/pine-wasm

Pine Script v6 引擎，编成 WebAssembly。传脚本和 K 线，回诊断或输出（plot 的值、策略的成交）。在本机算，不联网、不读文件。

## 来历与许可证

引擎是 [degenview/degenview](https://github.com/degenview/degenview) 的 Rust 实现，`GPL-3.0-only`，取自提交 `7e9e0de`（2026-11-19）。
这个包整个是 `GPL-3.0-only`（[LICENSE](LICENSE) 是上游的全文）；GPL-3.0 第 13 条允许它和仓库其余的 AGPL-3.0 部分合在一起用。
它不进 MIT 的包（`@katana-ui/*`、`widget-sdk`）。用户 2026-11-19 定用它（#2151）。

`upstream/src/` 是上游的源码原样，路径照上游的 `src/`：

| 搬了 | 上游路径 |
| --- | --- |
| Pine 引擎：词法、语法、编译器、解释器、内置函数、`strategy.*` 撮合、调试器、性能分析器、成交量足迹 | `src/pine/`（不含 `corpus/`） |
| 引擎用到的数据模型 | `src/model/market/{kline,source,cmc}.rs`、`market/timeframe/`、`market/bucket/`、`chart/kind.rs`、`chart/synthetic/`、`forecast/volume_profile.rs` |
| 数字格式、分配计数 | `src/format.rs`、`src/alloc_count.rs` |
| 自带的 20 个 Pine 指标（一目均衡、MACD、VWAP、随机指标…，上游原创，GPL-3.0-only） | `src/model/pine/bundled/` |
| 时段统计：缺口回补率、前日高低突破率、星期几的表现，带样本数 | `src/model/session_stats/` |
| 编辑器的符号解析（跳转定义、改名） | `src/pine_studio/editor/symbols.rs` |

没搬：

- `src/pine/corpus/`：它的回归语料是 295 个 TradingView 社区脚本，是别人的作品。
- 上游的界面（egui）、存储、行情服务、Pine Studio。上游 `src/pine/` 里的测试文件搬了，但它们依赖没搬的模块，这里不跑（`cargo test` 不在门禁里）。

## 本地改动

对着上游升级时重做这几处，别的保持原样：

- `upstream/src/pine/debug/expression.rs`：`CALL_SITE_BASE` 原来是 `1 << 40`（`usize`），32 位的 wasm 上溢出编不过，改成按指针宽度取 40 或 30。
- `src/model/alert.rs` 是替身，不是上游文件：上游的 `model::alert::message` 连着整套告警模型。现在 `alert()` 的消息原样交回，`{{ticker}}` 这类占位符不展开。
- `src/model/indicators.rs` 是替身：只有自带指标用到的 `Family` 枚举（照上游原样），上游目录的其余部分连着它的内置指标与脚本库。
- `src/lib.rs`、`src/editor.rs`、`src/model/*.rs` 是我们写的：把上游文件按它的模块路径接成一个 crate，加一层导出（`pine_alloc`、`pine_run`、`pine_bundled`、`pine_free`、`pine_free_result`）。
- 时段统计与符号解析已经编进去，但还没有导出函数（它们的输入输出没有现成的序列化，接分析工具与脚本编辑器时再写）。

## 怎么用

```ts
import { loadPine } from '@katanaview/pine-wasm'

const pine = await loadPine(wasmBytes) // 浏览器 fetch、Node 读文件，字节由宿主给
const result = pine.run({ source, bars, intervalMs: 300_000, ticker: 'BTCUSDT', tick: 0.1 })
```

`result.ok` 为假时看 `diagnostics`（编译不过）或 `error`（运行时出错）。现在交回 plot 的标题与值、别的输出各有多少个（`counts`）、策略的成交数与期末权益；
线、标签、框、表格、背景色的内容，`request.security`、输入参数、实时增量、调试器还没接出来（#2151）。`pine.bundled()` 给出自带的 20 个指标脚本。

## 构建

`wasm/pine.wasm` 提交在仓库里（跑测试的机器不一定有 Rust）。改了 `upstream/` 或 `src/*.rs` 以后：

```bash
rustup target add wasm32-wasip1   # 一次
pnpm --filter @katanaview/pine-wasm build:wasm
```

用 WASI 目标而不是裸的 `wasm32-unknown-unknown`：引擎用系统时钟给脚本计超时，裸目标上一调时钟就崩（2026-11-19 试过）。
WASI 版只向宿主要六个函数（时钟、随机数、两个环境变量、标准输出、退出），`src/index.ts` 里给了。

## 量出来的数（2026-11-19，云端 2 核，Node 22，rustc 1.97.0）

- 体积：1,460,840 字节（`opt-level = "s"`、LTO、去符号）；只有引擎时是 1,431,207 字节、gzip -9 后约 472 KB。
- `ta.rsi(close, 14)` 加 `ta.ema(close, 21)`，5000 根：第一次 92 ms，之后 10 次的中位数 31.6 ms（6.3 µs / 根）。
- 均线交叉策略（`strategy.entry` / `strategy.close`），5000 根：65.7 ms。
- `ta.rsi` 与照定义另写的 Wilder RSI 逐根比（4986 根）最大差 4.26e-14。单测里是 2000 根、阈值 1e-9。

速度的数字是试验时在同一台机器上量的（试验的导出与这里的差一个品种名参数），换机器要重量。
