# DOM widget 复刻 · 子票草案（CERE-343 产出，供贴 Multica）

> 母 spec：`docs/prd/高级订单流渲染/FEATURE-SPECS/dom-widget.md`（§1 列解剖 / §2 标记定义 / §3 设置表 / §4 ATAS / §6 验收）。
> 领域：代码质量。每票都是垂直切片（纯函数 + 面板接线 + 设置 + 单测 + 真机截图），可独立合并。
> 通用判据（每票必带）：`cd packages/ofc && npx tsc --noEmit -p . && npx vitest run` 全绿；根仓 `npx tsc --noEmit`、`npx eslint <改动文件>`、`npx vitest run` 全绿；
> `git diff --name-only` 不含 `crates/`、`package.json`、`kline-orderbook-chart-dist/`；`grep -c "wss://" components/terminal/panels/order-book.tsx` 输出 `0`；
> gstack browse 截图（`BTC-USDT` 回车 → `DOM` 回车，1280×900）贴本票评论。
> 红线：`docs/compatibility/scope.md`（不读闭源二进制、不新增 npm 依赖、Web only）；涨跌色只用 `--term-up/--term-down`。

---

## D1 · feat(order-book): 六列骨架 SELL/BID/PRICE/ASK/BUY/Δ + lookback 桶 + LTP 常亮行

### 要做什么

- 新建 `lib/dom-flow-buckets.ts`（纯函数）：`pushPrint / evict(lookbackMs) / snapshot() → Map<price, {buy, sell, delta}>`，按 tick 对齐价位键，时间驱逐，有界。
- DOM 面板接入成交流：Binance 走现成 `lib/orderflow-live.ts` `useOrderflowTrades(symbol)`（`isBuyerMaker=true` → sell），fixture 走 `kd-feed 'tape'` lane；`lastTrade` 改由真实成交驱动（fixture 路径删除 `Math.random()` 假 LTP）。
- 两条阶梯（实盘 / fixture）统一为六列 header + 行：`.dom-col-sell / -bid / -price / -ask / -buy / -delta`；LTP 行 `.dom-row.is-ltp` 常亮（spec §1.4）；`.is-last` 闪烁改为 LTP 转移瞬间。
- 设置 General tab 新增 `lookbackWindow`（30/60/180/300s，默认 60）与 `showDeltaColumn`（默认 on）。

### 判据 checklist

- [ ] `npx vitest run lib/dom-flow-buckets.test.ts` 全绿，且用例 ≥ 6（时间驱逐 / delta / 对齐合并 / 空桶 / 有界 / 10 万笔不超价位数）
- [ ] `npx vitest run components/terminal/panels/order-book.test.tsx` 全绿，含新用例：`.dom-head` 子节点文本 = `['SELL','BID','PRICE','ASK','BUY','Δ']`；`.dom-row.is-ltp` 恰 1 且价格 = 最后一笔 mock 成交价；`showDeltaColumn=false` → `.dom-col-delta` 数为 0；status EMPTY → `.is-ltp` 数为 0
- [ ] `grep -c "Math.random" components/terminal/panels/order-book.tsx` 输出 `0`
- [ ] `grep -c "useOrderflowTrades" components/terminal/panels/order-book.tsx` ≥ 1
- [ ] browse eval：`document.querySelectorAll('.dom-head .dom-col').length === 6`；30s 后 `document.querySelectorAll('.dom-row.is-ltp').length === 1`
- [ ] 通用判据全部通过

### Blocked by

None - can start immediately

---

## D2 · feat(order-book): 每格热度 alpha（95 分位归一）+ heatmapIntensity/rowCount/qtyDisplayUsd/textScale 设置

### 要做什么

- 新建 `lib/dom-heat.ts`：`heatAlpha(v, vmax, intensity)`（spec §1.3 公式）与 `percentile95(values)`；SELL∪BUY 共用 vmax，BID∪ASK 共用 vmax。
- 每格写 `--heat` CSS 变量，底色 `color-mix(... calc(var(--heat)*100%) ...)`；WebGPU 背景路径把同一 alpha 传入 `ratio`。
- `LEVELS` 常量改为 `rowCount/2`（设置 20–80，默认 40）；`rowCount/2 ≤ 20` 走现有 partial `@depth20@100ms`，`> 20` 切到 `lib/use-binance-l2.ts` 已支持的全量增量流（`:69, :422`）；远端行 BID/ASK 缺数据留空不补零。
- 设置新增 `heatmapIntensity`（0.1–1.0，默认 0.6）、`qtyDisplayUsd`（默认 false，名义 = qty×price，`1.2K/3.4M`）、`textScale`（0.7–1.5，默认 1.0）。

### 判据 checklist

- [ ] `npx vitest run lib/dom-heat.test.ts` 全绿，含：`alpha(0)=0`；`alpha(vmax)` 随 intensity 单调；含 1 个离群值的序列 95 分位不被离群值主导；`intensity=0.1` 时 alpha ≤ 0.18
- [ ] `grep -c "const LEVELS = 14" components/terminal/panels/order-book.tsx` 输出 `0`
- [ ] `order-book.test.tsx` 新用例：`rowCount=20` 时 `.dom-row` 数 = 20；`qtyDisplayUsd=true` 时 BID 格文本匹配 `/[0-9.]+[KM]$/`
- [ ] browse eval：`[...document.querySelectorAll('.dom-cell-sell,.dom-cell-buy')].some(c => parseFloat(getComputedStyle(c).getPropertyValue('--heat')) > 0)`
- [ ] 通用判据全部通过

### Blocked by

D1（六列与桶）

---

## D3 · feat(order-book): Wall / Pulled wall 毫秒级状态机 + wallThreshold + 脉冲与残影

### 要做什么

- 新建 `lib/dom-markers.ts`：`stepWallState(level, sample, opts) → {state: none|forming|held|absorbing|pulled|breached, peak, ageMs, growing}`（spec §2.1 / §2.2 / §2.5），毫秒窗，按价位×侧独立。
- `DomHistory` 样本环改为按 `ts` 驱逐（或 `levelCapacity` 提到覆盖 ≥ 10s @100ms），`pushLevel` 必须传真实 `ts`（Binance `eventTime`）。
- 逐行标记：`held` → BID/ASK 格 ▮ 图标 + 2px 侧线；`growing` → `.is-growing` 300ms 脉冲；`pulled` → ▯ 图标 + 残影 alpha 0.35→0（`pulledWindowMs` 5000）；`breached` → 立即清除。
- 设置新增 `wallThreshold`（默认 500 000 名义；非 USD 计价回落 `wallMult=4`× 同侧非零均值）、`wallPersistMs`（2000）、`pulledWindowMs`（5000）。

### 判据 checklist

- [ ] `npx vitest run lib/dom-markers.test.ts` 全绿，含：≥thr 持续 1500ms → `forming`；2000ms → `held`；+10% → `growing`；降到 0.2×peak 且 LTP 未触 → `pulled`；LTP 触及 → `breached`；5000ms 后 `pulled` 清除
- [ ] `npx vitest run lib/dom-signals.test.ts` 仍全绿（不改既有信号语义）
- [ ] `order-book.test.tsx` 新用例：mock 序列使一档满足 held → 该行存在 `.dom-wall-icon`；撤单序列 → `.is-pulled`
- [ ] browse：截图中至少一处 ▮ 图标（BTC 永续 20 档内常有 ≥ 500k 名义墙；若 30s 内无，改用 fixture 品种并在评论注明）
- [ ] 通用判据全部通过

### Blocked by

D1（行与 LTP 来源，breached 判定需要 LTP）

---

## D4 · feat(order-book): Absorption 发光 + Iceberg 补单上标 + showIcebergRefills

### 要做什么

- `lib/dom-markers.ts` 增加 `detectAbsorption(level, prints, depthSamples, opts)`（spec §2.3：笔数 ≥ 5、量 ≥ 4× 均笔、depth 留存 ≥ 0.7、LTP 波动 ≤ 3 tick，窗 3000ms）与 `countIcebergRefills(level, prints, depthSamples, opts)`（spec §2.4：吃掉 ≥ 0.8q 后 2000ms 内回补 ≥ 0.8，60s 记忆，≥ 2 次成立）。
- 逐行视觉：absorption → 该侧格 `box-shadow` 发光 0.45→0 历时 800ms（`.is-absorbing`，冷却 800ms）；iceberg → BID/ASK 格 `<sup class="dom-iceberg">` 显示 refillCount（≥10 显示 `9+`）。
- 设置新增 `showIcebergRefills`（默认 on；关闭只隐藏上标，状态仍算）、`absorptionWindowMs`（3000）、`absorbRetainFrac`（0.7）、`icebergWindowMs`（2000）、`icebergMinRefills`（2）。
- tooltip 增加标记状态与 Walls 七字段（Side / Price / Notional / Peak / Age / State / Action）。

### 判据 checklist

- [ ] `npx vitest run lib/dom-markers.test.ts` 全绿，新增：5 笔 ≥ 4× 均量 + depth 留存 0.7 → 触发；留存 0.5 → 不触发；两次"吃→2s 内回补 ≥ 0.8" → `refillCount=2`；60s 后归零；LTP 越过 L → 不计 refill
- [ ] `order-book.test.tsx` 新用例：iceberg mock 序列 → `sup.dom-iceberg` 文本 `2`；`showIcebergRefills=false` → `sup.dom-iceberg` 数为 0；absorption 序列 → 该行含 `.is-absorbing`
- [ ] `grep -c "computeAbsorption" lib/dom-markers.ts` 输出 `0`（新逻辑不复用旧的按笔数窗）
- [ ] browse 截图：任一 `.is-absorbing` 或 `sup.dom-iceberg` 出现（实盘 BTC 永续；若 60s 内无则用 fixture 并注明）
- [ ] 通用判据全部通过

### Blocked by

D1（成交流）、D3（`dom-markers.ts` 模块与 held 状态；iceberg 旗依附于墙）

---

## D5 · feat(order-book): ATAS ChaseTracker 状态机 + 追逐区间 + ltpFollow 居中

### 要做什么

- 新建 `lib/dom-chase.ts`：`stepChase(state, {bestBid, bestAsk, ts}, opts) → state`（spec §4.1 修订版：Idle 侧 `pendingRun` 计数、Up 看 bestBid / Down 看 bestAsk、第 1 帧 Unchanged 即 Fading、同向再动回 Chasing 保留 start、`maxIntervalMs` 5000 回 Idle、alpha 公式）。
- 面板：追逐区间行背景（`--term-up/--term-down` × alpha 0.4×alpha）、起点虚线 / 终点实线 / 当前 best 行 ▲▼；tooltip `Chase UP | 67480→67500 | 4 ticks | 2.3s`。
- 设置新增 `ltpFollow`（默认 on：居中目标从 `.is-best` 改为 `.is-ltp`；滚轮后 3s 回中）、`chase.minConsecutive`（4）、`chase.maxIntervalMs`（5000）、`chase.showRange`（on）、`chase.showPanel`（off）。
- 同步修订 `dom-chasetracker.md` §3.3 / §3.4 示例 / §5 / §8（按 `dom-widget.md` §4.4 冲突清单）。

### 判据 checklist

- [ ] `npx vitest run lib/dom-chase.test.ts` 全绿，含：4 帧同向 → Chasing；第 5 帧 Unchanged → Fading alpha = 0.8/2；同向再动 → Chasing 且 `startPrice` 不变；反向 4 帧 → 反向 Chasing；5000ms → Idle；consecutive=4/fadeSteps=5 → alpha ≈ 0.133（±0.001）
- [ ] `grep -c "#26a69a" lib/dom-chase.ts components/terminal/panels/order-book.tsx app/terminal.css` 输出 `0`
- [ ] `order-book.test.tsx` 新用例：`ltpFollow=true` 时 `performCentering` 目标为 `.dom-row.is-ltp`（spy `scrollTop` 变化对应 LTP 行几何）
- [ ] `grep -c "fade_threshold" docs/prd/高级订单流渲染/FEATURE-SPECS/dom-chasetracker.md` 输出 `0`；该文件 §3.4 示例值为 `≈ 0.133`
- [ ] browse 截图：fixture 品种（`AAPL` → `DOM`）出现追逐区间背景一次（fixture 随机游走 60s 内大概率触发；未触发则在评论贴 `stepChase` 单测输出）
- [ ] 通用判据全部通过

### Blocked by

D1（LTP 行；best 来源已有）

---

## D6（可选）· feat(order-book): 墙单导出到主图（ATAS DOM levels）+ Walls 生命周期 tooltip

### 要做什么

- 新建 `lib/dom-walls-store.ts`：DOM 面板发布 `held/absorbing/iceberg` 墙 `{symbol, price, side, size, peak, ageMs, state}`（`useSyncExternalStore` 形态，有界 ≤ 16 条）。
- 订单流图 / 热图订阅并按 `orderbook-heatmap.md` §1 "Wall Signals" 画水平标注（价位线 + 名义标签），跟随 `symbol`。
- DOM 行 tooltip 显示 Walls 七字段；面板设置 `exportWallsToChart`（默认 off）。

### 判据 checklist

- [ ] `npx vitest run lib/dom-walls-store.test.ts` 全绿：发布 / 驱逐（breached 移除）/ 上限 16 / 换 symbol 清空
- [ ] `packages/ofc` 新增记录型 Canvas 断言：`setWalls([...])` 后画了 N 条水平线与 N 个标签（沿用 `engine.footprint.test.ts` 范式）
- [ ] `exportWallsToChart=false` 时 `packages/ofc` 引擎收到的 walls 为空数组（宿主测试）
- [ ] browse 截图：DOM 与 OFC 面板并排，同一价位同时出现 ▮ 与主图水平标注
- [ ] 通用判据全部通过

### Blocked by

D3（墙状态机）
