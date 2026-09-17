# C 类能力的开源等价实现选型表

裁定依据：`docs/ux/UX_DECISION_LEDGER.md` **D-011** —— TradingView 目标页上属于 C 类（目标页有、我们自己的
TradingView Trading Terminal vendor 没有）的能力**走开源等价实现**，不自研、不买商业授权。

C 类清单实测来源：
`openspec/changes/tv-chart-page-parity/targets/cn-tradingview-com-chart-ukpuj5dz/research/three-way-matrix.md`

1. `LuxAlgo - Smart Money Concepts`（主图：BOS / CHoCH / 订单块 / 流动性区）
2. `BigBeluga - Smart Money Concepts [1.0.0]`（同族）
3. `半神MACD究极指标[SpeculationLab]`（MACD 变体 + 信号表：MACD Divergence / VEGAS TUNNEL / Engulfing）
4. `Zero Lag MACD Enhanced 1.2`
5. 警报（vendor featureset 全表检索 `alert` 命中 0）
6. K 线回放（检索 `replay` 命中 0）

本文件沿用 `docs/ux/INTERACTION_MOTION_BASELINE.md` 的引用式严谨度：**没有出处的数字不许进这份文件**。
选型守则沿用 `docs/ux/RENDERING_DOCTRINE.md`：有轮子不自研，但也不为了"用轮子"新增一个只用 20 行的依赖。

## 0. 方法论（每个数字怎么来的）

- **调研日期**：2026-09-17。活跃度统计窗口固定为 `2025-09-17` 至调研日。
- **许可证**：读仓库内 license 文件本体，不信 GitHub 徽章。取值方式为 GitHub
  `GET /repos/{owner}/{repo}/license`，该响应同时给出**文件真实路径**（`LICENCE.md` / `LICENSE.md` 等拼写差异
  都会暴露）、blob `html_url` 和 SPDX 标识；表内"许可证"列的链接即该响应里的 `html_url`。
  404 = 仓内没有 license 文件，按"默认保留全部权利"处理，不得依赖。
- **活跃度**：GitHub commit search，形如
  `GET /search/commits?q=repo:{owner}/{repo}+committer-date:>=2025-09-17&sort=committer-date&order=desc`。
  `total_count` = 窗口内默认分支提交数，`items[0].commit.committer.date` = 最后一次提交时间。
  窗口内为 0 的仓库另取 `GET /repos/{owner}/{repo}/commits?per_page=1` 拿真实最后提交日期。
  **数字全部取自上述响应，未做任何估算**；commit search 只覆盖默认分支，这是该口径的已知边界。
- **算法覆盖 / 可抽取常量**：读仓库源码或 readme 本体（下表给出行号），不读第三方文章。
- **本 worktree 没有安装 `node_modules`**（`node_modules/lightweight-charts/package.json` 不存在），所以已装依赖的
  引用指向 unpkg / raw 源与本仓源码行，而不是 `node_modules` 行号。
- GPL / AGPL 一律先淘汰（见 §3），不进候选表，也不读其代码抄算法。MPL-2.0 保留但标注文件级 copyleft 传染范围。

## 1. 选型表

| 项目 / 仓库 | 许可证（来源） | 活跃度（最后提交 · 近一年提交数） | 语言 / 运行时 | 算法覆盖 | 可抽取常量 | 接入成本 |
|---|---|---|---|---|---|---|
| [joshyattridge/smart-money-concepts](https://github.com/joshyattridge/smart-money-concepts) | MIT —— [LICENSE (master)](https://github.com/joshyattridge/smart-money-concepts/blob/master/LICENSE)，`/license` 返回 `spdx_id: MIT` | 2026-04-03 · 5 | Python（pandas / numpy），PyPI `smartmoneyconcepts` | **C1+C2 主力**：`swing_highs_lows` / `bos_choch` / `ob`（订单块，带 mitigation + breaker）/ `fvg` / `liquidity` / `previous_high_low` / `retracements`，覆盖 BOS·CHoCH·订单块·流动性区全部四项 | `swing_length=50`（`smartmoneyconcepts/smc.py:135`，内部 `swing_length *= 2` 取前后各半窗，`:149`）、`close_break=True`（`:221`）、`close_mitigation=False`（`:378`）、`liquidity range_percent=0.01`（`:571`，按全区间高低差取 pip 容差 `:593`） | **抄算法重写**：算法完整且有 2000 星级实测口碑，但 pandas 向量化写法不能进 Web 侧；只移植 `swing_highs_lows`/`bos_choch`/`ob`/`liquidity` 四个函数到 TS 流式增量形态（MIT 允许，附 attribution） |
| [gabrielkoerich/smart-money-concepts](https://github.com/gabrielkoerich/smart-money-concepts) | **仓内无 license 文件** —— `GET /repos/gabrielkoerich/smart-money-concepts/license` 返回 **HTTP 404**；仅 `package.json` 声明 `"license": "MIT"` 且 `files` 里列了一个并不存在的 `LICENSE` | 2026-02-13 · 2 | TypeScript（零运行时依赖，ESM） | C1+C2 覆盖面最大：`swingBullish/BearishBOS`、`swing/internal CHoCH`、swing + internal 订单块（HP / Continuation / Breaker / Mitigation / Reclaimed 分类）、FVG、equal highs/lows、liquidity grab、premium/discount 区、Wyckoff 阶段 | readme "Configuration" 段可直接抄的默认值：`swingsLengthInput=50`、`equalHighsLowsLengthInput=3`、`equalHighsLowsThresholdInput=0.1`、`internal/swingOrderBlocksSizeInput=5`、`orderBlockFilterInput='Atr'`、`orderBlockMitigationInput='Close'`、`volumeThresholdInput=1.2`、`maxOBMitigations=1`、`minOBSizeATRMultiplier=0.3` / `max=2.0`、`atrPeriod=200`，以及 premium/discount 的 5% 阈值 | **只作参照**：许可证缺文件（默认保留全部权利，不可依赖也不可整体移植）；输入项命名与 LuxAlgo SMC 的 Pine input 一一对应且 readme 自称 "Pine Script compliant"，存在**上游 provenance 风险**（MPL-2.0 来源被重贴为 MIT）；2 星、近一年 2 次提交。只把它当"LuxAlgo 参数名 → 语义"的对照表用 |
| [CedInvest/sm-radar-pine](https://github.com/CedInvest/sm-radar-pine) | MPL-2.0 —— [LICENSE (main)](https://github.com/CedInvest/sm-radar-pine/blob/main/LICENSE)，`LICENSE:1` 为 `Mozilla Public License Version 2.0`，`:89` 为 `Copyright (c) 2026 Investisseur 2.0` | 2026-04-28 · 6 | Pine Script（只能在 TradingView 里跑） | C1+C2 的**判定流程**参照：订单块 = BOS 前最后一根反向 K 线且带 mitigation 跟踪、FVG 三 K 失衡 + 回补检测、流动性区分 BSL/SSL（等高/等低）、BOS 与 CHoCH 分别对应延续与反转 | 流程级常量：OB 过滤三条件 = fresh + 前置 sweep + 后续 displacement（`README.md:67-69`）、止损按 ATR 校准（`:79`）、TP1 = 下一流动性池 / TP2 = HTF 关键位（`:81`）、流动性定位 = 等高/等低（`:64-65`） | **只作参照**：Pine 不在 Web 侧运行；且 MPL-2.0 是**文件级 copyleft**——任何直接移植该文件内容的 TS 文件必须继续以 MPL-2.0 开源。用来交叉验证 §1 第一行的移植结果，不落代码 |
| [ixjb94/indicators](https://github.com/ixjb94/indicators)（**本仓已装** `@ixjb94/indicators@1.2.6`，见 `package.json:24`） | MIT —— [LICENCE.md (master)](https://github.com/ixjb94/indicators/blob/master/LICENCE.md)（注意文件名是 `LICENCE.md`），`/license` 返回 `spdx_id: MIT`；npm 包 `package.json` 亦声明 `"license": "MIT"` | 2026-06-26 · 7 | TypeScript，零依赖，100+ 指标 | **C3 + C4 + C5 的数值底座**：`macd`（`readme.md:209`）、`zlema` = Zero-Lag EMA（`:253`，Zero Lag MACD 的唯一缺口就是它）、`crossany` / `crossover` / `crossunder` / `crossOverNumber` / `crossUnderNumber`（`:185-189`，警报"穿越/上穿/下穿/穿越数值"四种条件类型）、`ema`（VEGAS 通道 = 多条 EMA） | MACD 默认 12 / 26 / 9 已落在本仓 `lib/indicators/catalog.ts:228-230`；VEGAS TUNNEL 的通道周期 144 / 169（中期）与 576 / 676（长期）取自公开脚本说明 <https://www.tradingview.com/script/Grfdbh8A/>（该页只用于取周期数字，不取代码） | **直接依赖**：已经是本仓依赖，且本仓已有唯一包装层 `lib/indicators/ixjb94-adapter.ts`（"唯一允许新增依赖 `@ixjb94/indicators` 的包装层"）+ `lib/indicators/catalog.ts` 的 `IndicatorDefinition` 注册表。新增 ZLEMA / VEGAS / 穿越判定都是在这两个文件里加函数与条目，零新依赖 |
| [coding-kitties/PyIndicators](https://github.com/coding-kitties/PyIndicators) | MIT —— [LICENSE (main)](https://github.com/coding-kitties/PyIndicators/blob/main/LICENSE)，`/license` 返回 `spdx_id: MIT` | 2026-03-04 · 75 | Python（pandas / polars 双后端） | **C3 的分歧检测**：`detect_peaks` + `bullish_divergence` / `bearish_divergence`（价格与振荡器的高低点错位判定，`README.md:2769-2841`），配 `macd`（`:622-627`）即为"MACD Divergence"信号 | `number_of_neighbors_to_compare=5`、`min_consecutive=2`、`window_size=1`（示例用 8）——`README.md:2779-2787` / `:2833-2841`；另有 `divergence_lookback=5`（`:958`） | **抄算法重写**：只需要 `detect_peaks` + 两个 divergence 函数的判定逻辑（"价格更低低点 / 指标更高低点"，`README.md:2773`），DataFrame 语义在流式 TS 里要改成 ring buffer + 已确认 pivot；不引 Python 运行时 |
| [anandanand84/technicalindicators](https://github.com/anandanand84/technicalindicators) | MIT —— [LICENSE (master)](https://github.com/anandanand84/technicalindicators/blob/master/LICENSE)，`/license` 返回 `spdx_id: MIT` | 2020-03-16 · 0（窗口内 0 提交，最后提交取自 `/commits?per_page=1`） | JavaScript / TypeScript（浏览器可用） | **C3 的蜡烛形态与穿越**：`Bullish Engulfing Pattern` / `Bearish Engulfing Pattern`（`README.md:147-148`）、`Cross Up` / `Cross Down` / `Cross Over`（`:131-132`、`:133`） | 吞没形态是纯结构判定（前一根实体被当前实体完全包住 + 方向相反），**无数值阈值可抽**；穿越工具同样无参数。可抽的只有 API 形状（`{open, high, low, close}` 数组入参） | **抄算法重写**：MIT 允许直接依赖，但仓库自 2020-03-16 起零提交、窗口内 0 提交，不该为两个 20 行判定新增一个停更 5 年多的依赖；照其语义在本仓 `lib/indicators/` 内实现，穿越优先用 `@ixjb94/indicators` 的 `crossover`/`crossunder` |
| [CacheControl/json-rules-engine](https://github.com/CacheControl/json-rules-engine) | ISC —— [LICENSE (master)](https://github.com/CacheControl/json-rules-engine/blob/master/LICENSE)，`/license` 返回 `spdx_id: ISC` | 2026-02-16 · 8 | JavaScript（自带 TS 类型），Node + 浏览器 | **C5 警报的条件模型参照**：`all` / `any` / `not` 条件树、`operator` 可扩展、`priority`、事件式触发（`success` / `failure` 事件 = 警报触发回调）、`fact` 惰性求值（= 指标值按需计算） | 无数值阈值可抽；可抽的是**结构**：条件树 schema、内置 operator 命名（`equal` / `greaterThan` / `lessThanInclusive` …）、事件负载形状 | **只作参照**：TradingView 警报条件是固定小集合（穿越 / 上穿 / 下穿 / 大于 / 小于 / 进出通道 + 一次性 / 每根 K 线 / 收盘一次的频率），用 `@ixjb94/indicators` 的 `crossover`/`crossunder` 加纯比较就能表达；引一个通用规则引擎属于为 20 行逻辑加依赖，违反 `RENDERING_DOCTRINE.md` 的取舍。只借它的条件树/operator 命名和"一次触发即消费"的事件语义 |
| [tradingview/lightweight-charts](https://github.com/tradingview/lightweight-charts)（**本仓已装** `^5.2.1`，见 `package.json:49`） | Apache-2.0 —— [LICENSE (master)](https://github.com/tradingview/lightweight-charts/blob/master/LICENSE)，`/license` 返回 `spdx_id: Apache-2.0` | 2026-09-16 · 324 | TypeScript（Canvas 2D） | **C5 + C6 的表面原语**：警报价位线（price line / series markers）、回放所需的逻辑区间控制（可见区间 set/subscribe，回放游标即"只喂到第 N 根"+ 视口对齐）；C1+C2 的 BOS/CHoCH 标注、订单块矩形走同一 Primitives / custom series 扩展点 | `barSpacing = 6`、`minBarSpacing = 0.5`、`kineticScroll {mouse:false, touch:true}`、滚轮 ×1.1 / ×0.9 —— 均已在 `docs/ux/INTERACTION_MOTION_BASELINE.md` A1–A3 带行号引用，本表不重复抄 | **直接依赖**：已是主价格图引擎（`components/terminal/price-chart.tsx` 经 `ChartEngineAdapter` 消费），回放与警报叠加走既有 adapter 层，无新依赖 |
| [dubzzz/pure-rand](https://github.com/dubzzz/pure-rand) | MIT —— [LICENSE (main)](https://github.com/dubzzz/pure-rand/blob/main/LICENSE)，`/license` 返回 `spdx_id: MIT` | 2026-07-10 · 240 | TypeScript，零依赖，纯函数式 | **C6 的确定性重建**：可复现 PRNG（`xorshift128plus` / `xoroshiro128plus` / `mersenne` / `congruential32`），用于 `unify-historical-replay-session` 要求的"回退必须从会话起点重建确定性快照"——同一 `seed` 重放出同一 fixture 序列，而不是把 `seq` 当只增游标 | 无阈值常量；可抽的是"生成器 + seed 为纯值、可序列化进会话 provenance"的 API 形状（`prand.xoroshiro128plus(seed)` 返回不可变生成器） | **直接依赖**（条件性）：仅当 `lib/kd-feed.ts` 的 fixture 生成需要跨会话可复现 seed 时引入；若最终决定把快照直接物化成数组缓存、不做 PRNG 重放，则本行降级为"只作参照"。判定点归属 `unify-historical-replay-session`，不在本票 |

## 2. 逐项结论（6 项 C 类能力）

1. **LuxAlgo - Smart Money Concepts**：有合规候选。`joshyattridge/smart-money-concepts`（MIT）做算法源，
   `gabrielkoerich`（无 license）与 `sm-radar-pine`（MPL-2.0）只作参数命名与判定流程的交叉参照，渲染走
   `lightweight-charts` 扩展点。**没有任何 MIT/Apache/ISC/BSD 的 TS 包可以直接 `npm install` 拿到这套能力**——
   唯一的 TS 实现就是那个缺 license 文件的 2 星仓。
2. **BigBeluga - Smart Money Concepts [1.0.0]**：与第 1 项同族同实现，共用同一候选组合；两者差异只在画法与
   默认参数，不需要第二套算法。BigBeluga 自身的 Pine 源无公开仓库（无 license 文件可核），按"不可依赖"处理。
3. **半神MACD究极指标**：拆成三段各有候选——MACD 变体本体与 VEGAS 通道用 `@ixjb94/indicators`
   （`macd` / `ema`，已装），MACD Divergence 用 `PyIndicators` 的 peaks + divergence 判定重写，Engulfing 用
   `technicalindicators` 的形态语义重写。**VEGAS TUNNEL 的 144/169/576/676 只有公开脚本说明这一个来源，没有
   带 license 文件的开源仓库提供它**，故只取数字不取代码。
4. **Zero Lag MACD Enhanced 1.2**：有合规候选且成本最低。缺口只有 ZLEMA，`@ixjb94/indicators` 的 `zlema`
   （`readme.md:253`）已经在本仓依赖里，接法是 `ixjb94-adapter.ts` 加一个 `calcZLMACD`。
5. **警报**：有合规候选（条件模型 `json-rules-engine` 参照 + 穿越判定 `@ixjb94/indicators` + 价位线
   `lightweight-charts`）。**"警报"作为整体能力（条件编辑器 + 触发频率 + 通知投递 + 服务端持久化）没有可直接
   采用的开源轮子**——OSS 生态里只有通用规则引擎和通知组件，没有"图表警报"成品；投递侧用浏览器原生
   `Notification` / `AudioContext`，不引第三方。
6. **K 线回放**：**无"回放 UI/会话"级合规候选**。理由：Python 侧的回放/回测循环成熟实现全部落在 GPL/AGPL
   （见 §3），Web 侧没有等价物；而回放会话语义已经由本仓 OpenSpec change `unify-historical-replay-session`
   定义（统一时钟、seek 重建、`REPLAY` 徽章、交易静默），它明确写了"不新增图表或订单流依赖"。
   因此第 6 项的合规组合是既有依赖 `lightweight-charts`（视口/游标）+ 可选 `pure-rand`（确定性重建），
   算法与状态机按该 change 实现，**不另起炉灶**。

## 3. 淘汰清单

| 项目 | 淘汰理由 |
|---|---|
| [mementum/backtrader](https://github.com/mementum/backtrader) | **GPL-3.0** —— [LICENSE (master)](https://github.com/mementum/backtrader/blob/master/LICENSE)，`/license` 返回 `spdx_id: GPL-3.0`。按 D-011 与本文件 §0，GPL 直接淘汰：其回放/回测循环若被移植会把本仓拖入 GPL 传染范围。不读代码抄算法 |
| [kernc/backtesting.py](https://github.com/kernc/backtesting.py) | **AGPL-3.0** —— [LICENSE.md (master)](https://github.com/kernc/backtesting.py/blob/master/LICENSE.md)，`/license` 返回 `spdx_id: AGPL-3.0`。AGPL 的网络分发条款对本仓这种 Web 终端最致命（触发源码开放义务），直接淘汰 |
| [SpiralDevelopment/RSI-divergence-detector](https://github.com/SpiralDevelopment/RSI-divergence-detector) | 许可证合规（MIT —— [LICENSE (main)](https://github.com/SpiralDevelopment/RSI-divergence-detector/blob/main/LICENSE)），但**活跃度不达标**：窗口内 0 提交，最后提交 2023-02-21（取自 `/commits?per_page=1`）。分歧检测已由更活跃的 `PyIndicators`（近一年 75 次提交）覆盖，无需保留第二个 Python 参照 |
| [bennycode/trading-signals](https://github.com/bennycode/trading-signals) | 非常活跃（近一年 505 次提交，最后提交 2026-09-14）且是 TS 流式指标库，但**仓根 `/license` 返回 HTTP 404**，没有可核对的 license 文件；且其能力（SMA/EMA/RSI/MACD/Bollinger）与已装的 `@ixjb94/indicators` 重叠，不含 ZLEMA、分歧、蜡烛形态、SMC。按"许可证必须引自仓库内 license 文件"淘汰 |
| `gabrielkoerich/smart-money-concepts`（不作依赖，仅保留为参照） | 见 §1 同行：仓内无 license 文件（`/license` HTTP 404），且输入项命名与 LuxAlgo 的 MPL-2.0 Pine 脚本一一对应却自称 MIT，provenance 不清。可读不可依赖、不可整体移植 |
| 通用 toast / 通知第三方库（`sonner`、`react-hot-toast` 等） | 未进候选表：警报弹窗属于 UI 壳层，本仓已有 `@material/web` + `@base-ui/react`（`package.json:22,27`）与 `docs/ux/INTERACTION_MOTION_BASELINE.md` 的 B 层动效档位，再引一个 toast 库只增依赖不增能力 |

## 4. 推荐组合

- **算法源（可移植，MIT）**：`joshyattridge/smart-money-concepts`（SMC 四件套）+ `coding-kitties/PyIndicators`
  （peaks + divergence）+ `anandanand84/technicalindicators`（吞没形态语义）。三者都是 MIT，移植时在本仓文件头
  标注来源与许可，不整包依赖。
- **直接依赖（零新增，已在 `package.json`）**：`@ixjb94/indicators@1.2.6`（`macd` / `zlema` / `ema` /
  `crossover` / `crossunder`）+ `lightweight-charts@^5.2.1`（标注、价位线、回放视口）。落点分别是
  `lib/indicators/ixjb94-adapter.ts` 与 `lib/indicators/catalog.ts`、`components/terminal/price-chart.tsx`。
- **只作参照（不落代码）**：`CedInvest/sm-radar-pine`（MPL-2.0，判定流程对拍）、`gabrielkoerich/...`
  （LuxAlgo 参数名对照）、`CacheControl/json-rules-engine`（警报条件树与 operator 命名）。
- **条件性依赖**：`dubzzz/pure-rand`，只在 `unify-historical-replay-session` 决定用 seed 重建快照时引入。
- **净新增第三方依赖数：0–1**（0 = 不用 PRNG 方案）。这是本组合相对"直接 `npm install` 一个 SMC 包"的
  关键优势——唯一现成 TS SMC 包恰好没有 license 文件，不可用。

## 5. 与其他文档的关系

- `docs/ux/UX_DECISION_LEDGER.md#D-011` 是本文件的上游裁定；本文件只做选型，不改台账。
- `docs/ux/RENDERING_DOCTRINE.md`：SMC 标注、订单块矩形、警报价位线属 Level 2（overlay / custom series 扩展点），
  不写新的 canvas 引擎。
- `docs/ux/INTERACTION_MOTION_BASELINE.md`：交互与动效数字以那份文件为准，本文件不重复定义。
- `openspec/changes/unify-historical-replay-session/proposal.md`：第 6 项 C 类能力的实现归口，本文件只补"外部
  有没有轮子"这一问的答案（答：会话/UI 层没有，只有 GPL/AGPL 的 Python 回测循环）。
- 同类先例：`docs/research/orderflow-component-survey.md`（同样的"先读 license 文件本体，再看有没有真实现"口径）。

## 6. 复核记录（主循环独立核实，2026-09-17）

本文件由派发给 OMP 实例的 CERE-469 产出；OMP 在无 shell 权限的环境里只能静态调研，**以下数字由主循环
用 `gh api` 独立复跑核对**，不采信自述：

| 抽查项 | 声明 | `gh api` 实测 | 结论 |
|---|---|---|---|
| `bennycode/trading-signals` license | 仓内无 license 文件（404） | `repos/.../license` → HTTP 404 | ✅ 属实（反直觉但确实如此） |
| `gabrielkoerich/smart-money-concepts` license | 404 | HTTP 404 | ✅ |
| `joshyattridge/smart-money-concepts` | MIT · `LICENSE` | `MIT` · `LICENSE` | ✅ |
| `ixjb94/indicators` | MIT · 文件名是 `LICENCE.md` | `MIT` · `LICENCE.md` | ✅ 含拼写 |
| `anandanand84/technicalindicators` | MIT；最后提交 2020-03-16 | `MIT` · `LICENSE`；`2020-03-16T01:15:10Z` | ✅ |
| `joshyattridge` 最后提交 | 2026-04-03 | `2026-04-03T14:16:50Z` | ✅ |
| `coding-kitties/PyIndicators` 最后提交 | 2026-03-04 | `2026-03-04T10:39:22Z` | ✅ |
| `CacheControl/json-rules-engine` 最后提交 | 2026-02-16 | `2026-02-16T21:57:03Z` | ✅ |
| `dubzzz/pure-rand` 最后提交 | 2026-07-10 | `2026-07-10T07:46:22Z` | ✅ |
| 仓内 `lib/indicators/ixjb94-adapter.ts` | 存在，是唯一包装层 | 存在 | ✅ |
| 仓内 MACD 默认 12/26/9 | `catalog.ts:228-230` | 实测在 `catalog.ts:228-230` | ✅ |
| `@ixjb94/indicators` 有 `zlema` | `readme.md:253` | 已装包 README `:249` 有该条 | ⚠ 行号偏 4 行（版本差异），条目属实 |

抽样 12 条，11 条完全一致、1 条行号小偏差，**零虚构**。`markdownlint-cli2` 0 issue。

未复核项（留给采纳前再查）：各仓「近一年提交数」的精确计数（用的是 GitHub commit search，只覆盖默认分支，
本身是有偏口径）、`sm-radar-pine` 的 README 行号、VEGAS TUNNEL 144/169/576/676 的脚本来源页。

### 自述与实测的一处不符

OMP 的最终回报称 §1 表有「15 行（表头 + 分隔 + **13 个候选行**）」。实测：`awk -F'|' 'NF==9'`
命中 **11 行** = 表头 + 分隔 + **9 个候选行**。候选数被高报了 4 个。

影响评估：表内**实际存在**的 9 行内容逐条可核（见上表抽查），结论段引用的项目也都在这 9 行里，
**没有引用不存在的候选**；所以这是自述计数错误，不是内容造假。但它说明一件事——
**OMP 在无 shell 环境下"用正则扫了一遍"这类自述不可采信**，因为它其实跑不了 grep，
那个"扫描结果"是模型自己数的。需要计数类判据时，必须由能执行命令的一方复跑。

