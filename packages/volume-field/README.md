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

算法（逐根分摊、滚动剖面、POC 与价值区、上限）写在 `upstream/src/lib.rs` 开头，这里不重复。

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

## 在热力图里怎么接

应用这一侧的原理只写在这里；代码（`src/panels/heatmap/volume-field-data.ts`、`volume-field-painter.ts`）只留一句指向这一节。
为什么做、学了参照的什么、不学什么，见 [decisions.md](../../docs/decisions.md) 2026-12-11 那条。

- **档与格。** 价格先加半档再交给库，库的第 k 格就是热力的第 k 档（中心在 k·档价，占 `[(k − ½)·p, (k + ½)·p)`），跟挂单热力的档一致；
  整体平移一个常数，分摊、守恒、绝对价位都不变。
- **时间轴按根排**，不留休市空档（照 TradingView）：第 i 根占视图时间 `[i·1000, (i+1)·1000)`，借挂单视图按毫秒定的缩放范围（默认 120 根）。
  根序号是绝对的：第一次取到的最早一根是 0，往前补的是负数，已算的列号不变；刻度标那一根的真实时间。
- **实时**那根在变时只换最后一列（库的 `replace`），不整张重算、不轮询。**往前补历史**时整串重算（库是逐根推的滚动窗口），
  每根自己的分摊跟别的根无关，所以已算的列逐位不变。最多留 4096 根，往前补与实时追加都管，满了丢最老的。
- **空列。** 零量、坏价、被上游拒收的根是空列：格子里只清不写，不建瓦片、不占瓦片名额。
- **估算要标明**：图例常驻一行「由 K 线估算，不是逐笔，不分主动买卖」。

### 按 K 线挑档（价位合并为「自动」时）

记号：最小变动价位 τ，候选档位 s ∈ {1, 2, 5} × 10^k（k ≥ 0），档价 p = sτ，画面高 H（像素）。
一根合法的 K 线（价是有限数、量是正的有限数）的振幅 a = high − low；在档价 p 下它落在第 f 到第 l 档
（f = ⌊(low + p/2) / p⌋，l = ⌊(high + p/2) / p⌋，high 正好落在格子下沿时 l 减一），格数 n = l − f + 1。

格子（`HeatGrid`）有两条硬限制，画面有一条：

1. **一列。** 每列只存中心 c = round((f + l) / 2) 上下各 128 档，即 `[c − 128, c + 128)`。n ≤ 256 时整根都在里面：
   n 是奇数时 c 是整数，两边各 (n − 1)/2 ≤ 127；n 是偶数时 c 向上取整，下边 n/2 ≤ 128、上边 n/2 − 1 ≤ 127。
2. **一段。** 一段 128 根（按根序号对齐）最多 8 块 256 档的瓦片。c 落在 [f, l] 里，所以这一段各列存的档都在 `[F − 128, L + 128)`
   （F、L 是这一段的最小 f、最大 l），碰到的瓦片不超过 ⌊(L − F + 255) / 256⌋ + 2 块：L − F ≤ 1536 时不超过 8 块。
3. **铺开。** 第一次画时，看得见的那些根（跟随实时时画面里的最后 round(视图根数 × 0.85) 根）整根在画面里，每档至少 2 像素，
   而且最新价离画面中心不超过价格跟随的带子：不然下一帧价格跟随会把中心往最新价挪，把铺开的区间挤出画面。

由 ⌊x⌋ − ⌊y⌋ ≤ ⌊x − y⌋ + 1，n ≤ ⌊a/p⌋ + 2，L − F ≤ ⌊R/p⌋ + 1（R 是这一段的最高减最低）。于是三条下界：

- p ≥ max a / 254，得 n ≤ 256；
- p ≥ max R / 1535，得 L − F ≤ 1536；
- p ≥ 2·S / H。S 是铺开时画面要容下的价格跨度：S = max(R_V, d / (½ + b/2)) / 0.85，R_V 是看得见那些根的最高减最低，
  d = max(最高 − 最新价, 最新价 − 最低)，b = 0.9 × 0.5（比价格跟随的带子窄一成）。这样铺开后每档 H·p/S ≥ 2 像素，
  而且「整段在画面里」与「最新价离中心不超过 b/2 屏」两个对中心的要求有交集（S 的第二项就是为这个），中心取在交集里离区间中点最近的地方。

取满足三条的最小一档：s* = min{ s ∈ 1-2-5 : sτ ≥ 三条下界里最大的 }。选好后用跟上游同一套浮点运算逐根核一遍 n ≤ 256、L − F ≤ 1536，
越界就往上换一档（只防浮点误差）。1-2-5 相邻两档最多差 2.5 倍，所以选出的档价不到下界的 2.5 倍。

- **什么时候挑。** 取到历史时按当时的面板高挑，第一次画时连同铺开再核一次；切回自动、换最小价位时重挑并重新铺开。
  补了历史、实时来了一根放不进现在这一档时只往粗里换（下限是现在这一档）。换档只按新档价整串重算、不重取数据，
  画面的价格范围不变（中心与每档像素按新旧档价换算）。挑出的档回报给工具条显示，报价变了不跟着变。
- **代价。** 自动档保证每根都整根画上，不替数据源判断哪根是坏价：一根离谱的价会把档撑粗，这时可以手选档位。
  手选的档太细时，跨过 256 档的根两头画不出，画面左上角提示有几根。
- **验收**是 `src/panels/heatmap/volume-field-data.test.ts` 的性质测试：任意随机游走与任意形状的 K 线、审查里的 BTC M5 / H4 / D 用例，
  经真的 wasm 与 `HeatGrid` 核对格数、不空列、量守恒与铺开。

## 构建

`wasm/volume_field.wasm` 提交在仓库里（跑测试的机器不一定有 Rust）。改了 `upstream/` 以后：

```bash
rustup target add wasm32-unknown-unknown   # 一次
pnpm --filter @katanaview/volume-field build:wasm
```

2026-12-11 用 rustc 1.97.0（`2d8144b78`）编：52,189 字节，SHA-256 `9a426eff3426561138d0579f91b650f925e00ba0cb6c62dafd659e932370fcef`，
跟在上游仓库里 `cargo build --profile wasm --target wasm32-unknown-unknown` 编出来的逐字节相同。换了 rustc 版本产物会变。
