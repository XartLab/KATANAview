# @katanaview/volume-field

成交量场，编成 WebAssembly：把 K 线的成交量逐根摊到绝对价位的格子上，给最近若干根的滚动剖面的 POC 与价值区。
热力图面板的「成交量场」数据源用它（#2819），在画图 Worker 里加载。不联网、不读文件，wasm 不向宿主要任何函数。

由 K 线估算，不是逐笔的成交分布，也不分主动买卖：界面上必须标明（热力图的图例常驻一行）。

## 来历与许可证

算法是我们自己的 Rust 库 katana-volume-field（XartLab，`MIT`），取自提交 `ab34d77`（2026-12-11）。整个包是 `MIT`，[LICENSE](LICENSE) 是上游的原文（跟 `upstream/LICENSE` 逐字节相同，照 pine-wasm 的先例）。

`upstream/` 是那个库的源码原样，没有本地改动：

| 文件 | 是什么 |
| --- | --- |
| `upstream/src/lib.rs` | 算法：`spread`（逐根分摊）、`Field::push` / `replace`（滚动窗口，实时那根可替换）、`poc`、`value_area` 与它们的单测 |
| `upstream/src/wasm.rs` | WebAssembly 出口（不用 wasm-bindgen）：`vf_new`、`vf_push`、`vf_first`、`vf_masses`、`vf_levels`、`vf_alloc`、`vf_free`、`vf_drop` |
| `upstream/Cargo.toml`、`upstream/Cargo.lock` | 清单（`wasm` 编译档：`opt-level = "s"`、LTO、去符号、`panic = "abort"`），没有依赖 |
| `upstream/LICENSE` | 上游的 MIT 全文 |

算法要点（详见 `upstream/src/lib.rs` 开头）：

- 格子按绝对价位划：第 k 格是 `[k·step, (k+1)·step)`，跟可见范围无关，平移、往前补历史都不改已算的值。
- 一根的量只摊在 `[low, high]` 里：实体密度 1，影线密度 `wick_weight`（0–1，默认 0.5，是假设不是测量），按格子与各段的交叠长度精确积分，所以每根总量守恒。平盘整根落在收盘价那一格；量不是正的有限数、价不是有限数时这一根是空的；开收在高低之外时按高低夹住。
- 滚动剖面：最近 `window` 根逐格相加；POC 是量最大的格（并列取价低的），价值区从 POC 起每次并入上下相邻量大的一格（并列取上面），直到不少于总量的 `value_area`（默认 0.7）。

## 怎么用

```ts
import { loadVolumeField } from '@katanaview/volume-field'

const module = await loadVolumeField(wasmBytes) // Worker 里 fetch、Node 读文件，字节由宿主给
const field = module.create({ step: 0.5, wickWeight: 0.5, window: 120, valueArea: 0.7 }) // step 不合法时是 null
const { column, levels } = field!.push(bar) // 新的一根
field!.push(liveBar, true) // 实时那根在变：换掉最后一根
field!.dispose()
```

`column` 是这一根的分摊：从第 `first` 格起依次是 `masses`（`Float64Array`，从 wasm 的内存拷出来的，之后一直有效）。
`levels` 是推到这一根时的剖面：`poc` 与 `valueArea`（`[下沿, 上沿]`），都是格子序号；窗口里没有量时是 `null`。

应用里怎么接（价格先加半格，让第 k 格以 `k·step` 为中心，跟挂单热力的档一致；按根排的时间轴；实时只换最后一列）见
`src/panels/heatmap/volume-field-data.ts`。

## 构建

`wasm/volume_field.wasm` 提交在仓库里（跑测试的机器不一定有 Rust）。改了 `upstream/` 以后：

```bash
rustup target add wasm32-unknown-unknown   # 一次
pnpm --filter @katanaview/volume-field build:wasm
```

2026-12-11 用 rustc 1.97.0（`2d8144b78`）编：52,189 字节，SHA-256 `9a426eff3426561138d0579f91b650f925e00ba0cb6c62dafd659e932370fcef`，
跟在上游仓库里 `cargo build --profile wasm --target wasm32-unknown-unknown` 编出来的逐字节相同。换了 rustc 版本产物会变。
