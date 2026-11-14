# K 线与订单流图型的缩放、平移、实时更新基准

量图表在 1 万、10 万、100 万根 K 线上缩放和实时更新时每帧的成本（KatanaConsole #1407）。场景照 2026-10-28 的 Vela 对比基准：
画布 1600×900，缩放 100 根 → min(总数, 3000) → 100 根（300 帧，按对数等比），实时更新是最后一根每 16 ms 改一次收盘价（300 次），平移看 200 根、每帧往历史挪 3 根（对照：不该随总数据量涨）。

```sh
pnpm --filter @katanaview/chart bench:candles                       # 三种根数 × 三个场景 × 3 轮，约 15 分钟
pnpm --filter @katanaview/chart bench:candles --sizes=10000,100000 --scenarios=zoom --rounds=1 --label=试一下
```

- **JS 时间**：动作的同步部分加上它引出的全部 `requestAnimationFrame` 回调的执行时间，不含等垂直同步；p50、p95、超过 16.7 ms 的帧数。
- **帧间隔**：连续驱动、每帧一个动作，相邻两次 `requestAnimationFrame` 的 timestamp 差，含提交、合成、光栅化，是用户看到的流畅度。
- 表里取各轮的中位数；原始结果写到 `results/<日期>-<名字>.json`。数据是固定种子的合成随机游走，只用来量画法与计算。
- 软件渲染的 Chromium、2 核机器上跑；数字只能跟同一台机器上的另一次对照，别跨机器比。

## 订单流图型（#1410）

同样的三个场景，加三种图型，两种设备像素比：

```sh
pnpm --filter @katanaview/chart bench:candles --series=footprint,tpo --sizes=10000,100000 --dprs=1,2 --rounds=2 --label=orderflow
pnpm --filter @katanaview/chart bench:candles --series=heatmap --sizes=10000,100000 --dprs=1,2 --rounds=2 --label=heatmap
```

- **足迹、TPO**：每根带价位明细，按模拟逐笔生成（每根 100 笔，一根高低十几个价位，见 `data.ts`）。平移与实时更新看 40 根（足迹，一根 38 像素宽、写字）/ 100 根（TPO，写字母）；缩放分别是 20 → 300 根、50 → 3000 根。
- **热力图**：不是图表的图型，是 GPU 层（`src/gpu`），数据是 `HeatGrid` 里的 1 万 / 10 万列。无头 Chromium 里是软件 WebGL，一帧几十到几百毫秒，所以画面缩到 800×450、每个场景 60 帧；GPU 的活跟总列数无关，要看的是 CPU 一侧（`update/帧`，`layer.update` 的耗时）随总列数涨不涨。应用里热力图留的列数有上限（40 段 × 128 列），10 万列是压力量。
- **Task/帧**：CDP `Performance.getMetrics` 的 `TaskDuration` 差 ÷ 帧数，是主线程忙的总时间，含 rAF 回调之外的提交；每个动作后最多等 8 帧，所以比 JS 时间大。只量 rAF 回调会漏掉这部分。
- **负载**：每个组合前后各记 `uptime` 的 1 分钟值，表里取中位数；高于 2 时数字不要比。
- 末尾的第二张表是「同样的可见根数，数据从最小涨到最大」每帧耗时的倍数（验收：不超过 1.5）。
- `bench/footprint` 是更早的另一份基准：直接调 `drawMain` 量足迹主层的 CPU 时间（带与不带位图缓存、强制写字的最坏情况），不经图表，两份互补。

## 消融（#1930）

在真显卡上拆开量：每个因素单独开关，其余不变。`--browser` 选浏览器：

- `playwright`（默认）：无头 Chromium，全软件，2026-10-28 的方法。
- `gpu`：本机装的 Chrome 加 `--enable-unsafe-webgpu`，WebGL 与 Canvas2D 走真显卡，有 WebGPU 适配器。
- `sw-gl`：`--disable-gpu --enable-unsafe-swiftshader`，WebGL 与 Canvas2D 都是软件，没有 WebGPU。
- `sw-webgpu`：`--use-webgpu-adapter=swiftshader`，WebGPU 是软件，WebGL 与 Canvas2D 仍在真显卡上。两种软件模式不能同时开（适配器会变 null）。

`--arms` 选画法，`--frames=N` 改每个场景的帧数，`--cap=秒` 给每个阶段设上限（默认 900），`--heat-size=宽x高` 改热力图画面：

```sh
pnpm --filter @katanaview/chart bench:candles --browser=gpu --arms=canvas2d,chartgpu --sizes=10000,100000,1000000 --dprs=1,1.75 --rounds=5 --label=kline
pnpm --filter @katanaview/chart bench:candles --browser=gpu --arms=canvas2d-nodense --scenarios=zoom --label=nodense
pnpm --filter @katanaview/chart bench:candles --browser=gpu --arms=fp:500x20:cache:text,fp:500x20:nocache:text --scenarios=pan,zoom,live
pnpm --filter @katanaview/chart bench:candles --browser=gpu --arms=heat-webgl,heat-webgpu,heat-chartgpu --sizes=10000,100000
```

- 画法：`canvas2d`；`canvas2d-nodense`（把 `CANDLE.wicksBelow` 与 `columnsBelow` 改成 0，密集简化 #1407 不触发）；`chartgpu`、`chartgpu-ohlc`（ChartGPU 的 K 线，`sampling` 为 none / ohlc）；`heat-webgl`、`heat-webgpu`（three.js 的 WebGL2 与 WebGPU 后端）、`heat-chartgpu`；`fp:<根数>x<行数>:<cache|nocache>:<text|notext>`（直接调 `drawMain`，开关位图缓存与格内写字）；`engine-footprint`、`engine-tpo`。
- **完成**列：GPU 画法里从动作开始到 `onSubmittedWorkDone`（three 的 WebGL 是 `gl.finish`）的时间，是 GPU 真画完的下限；它含约 3.5 ms 的固定提交往返，跨画法比大小前先看这个底。
- 每个场景先走 60 帧预热不记数；每个组合每轮一个新浏览器，每条结果带 WebGPU 适配器与 WebGL 渲染器。
- ChartGPU 的热力图把 `z` 放进一张宽度等于列数的纹理，列数超过 `maxTextureDimension2D`（真显卡 16384，软件适配器 8192）就画不了，记成错误不跳过。
- 引擎本身没有 Worker 开关；Worker 与主线程的对比用 `bench/gpu-heatmap`（`?arms=webgl-shared,webgl-worker-shared`）。
