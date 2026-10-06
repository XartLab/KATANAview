# GPU 技术验证：热力图的画法

照 [决策记录 0006](adr/0006-gpu-via-threejs-orderflow-first.md)「先有基准数字再定」：在定 GPU 层的架子之前，先量热力图（盘口
热力 + 成交气泡）在 1 / 4 / 12 个面板下几种画法的开销。结论见文末，已写回 0006。

## 量的是什么

测试页在 `bench/gpu-heatmap/`，所有画法拿同一份数据、同一套视图参数，差别只在怎么画。

- **每个面板的负载**：
  - 热力：1200 列（时间片，环形缓冲）× 600 价位，强度存 8 位，用 256 档颜色表上色；同屏 900 列 × 400 价位。
  - 每 250ms 追加一列；每帧水平平移一点，模拟拖动。
  - 约 400 个成交气泡（每面板 540 个分布在环里），按方向上色，半径 2–12 像素。
  - 坐标轴文字不在内：不论哪种画法，文字都用 Canvas2D 叠在上面。
- **舞台**：1600×900 CSS 像素，按 1 / 2×2 / 4×3 分给面板。
- **五种画法**：

| 编号 | 画法 | 怎么画 |
|---|---|---|
| `canvas2d` | Canvas2D 光栅缓存 | 热力光栅在离屏画布上，有新列只补那一列；每帧 `drawImage` 一次，气泡每帧按方向两条路径重画 |
| `webgpu-per-panel` | three.js WebGPU，每面板一个渲染器 | 每个面板一块画布、一个 `WebGPURenderer`；热力是纹理，着色器查颜色表；气泡是实例化的圆；平移只改相机 |
| `webgpu-multi-canvas` | three.js WebGPU，一个渲染器、每面板一块画布 | 同上，但只有一个渲染器（一个 GPU 设备），用 `CanvasTarget` 轮流画到各面板的画布 |
| `webgpu-shared` | three.js WebGPU，整个工作区一块画布 | 一个渲染器、一块画布盖住整个工作区，每个面板用 viewport + scissor 各画一块 |
| `webgl-shared` | three.js WebGL2，整个工作区一块画布 | 同上，`forceWebGL`，即没有 WebGPU 时的退路 |

- **度量**：每格先预热 1 秒（第一帧要编译着色器），再连续量 5 秒。记两样：
  - 每帧画图花的 CPU 时间，所有面板加起来，取 p50 / p95；
  - 实际帧间隔，算出帧率。
- **打断与重量**：页面到了后台（窗口被挡住或最小化），或量的时候两帧间隔超过 500ms，这一格作废重量。浏览器在后台会停掉
  `requestAnimationFrame`，第一次试的时候就停了 20 秒。

## 结果

2026-10-06，au-5090（KATANAview 以前的 GPU 数字也在这台机器上量），Claude 桌面版里打开测试页（Electron 44 / Chromium 152），
WebGPU 适配器 nvidia lovelace，设备像素比 1.75（舞台实际 2800×1575 像素），显示器 60Hz。原始数据：
[`bench/gpu-heatmap/results/2026-10-06-au-5090.json`](../../bench/gpu-heatmap/results/2026-10-06-au-5090.json)。

每帧 CPU 时间 p95（毫秒），括号里是 p50：

| 画法 | 1 个面板 | 4 个面板 | 12 个面板 |
|---|---:|---:|---:|
| Canvas2D 光栅缓存 | 0.2 (0.1) | 0.4 (0.3) | 1.3 (1.0) |
| WebGPU，每面板一个渲染器 | 0.4 (0.2) | 1.1 (0.3) | 3.1 (0.6) |
| WebGPU，一个渲染器、每面板一块画布 | 0.3 (0.1) | 1.0 (0.3) | 3.1 (0.5) |
| WebGPU，整个工作区一块画布 | 0.3 (0.1) | 1.0 (0.3) | 2.9 (0.5) |
| WebGL2，整个工作区一块画布 | 0.2 (0.1) | 0.4 (0.2) | 1.1 (0.3) |

15 格全部稳在 60 帧，帧间隔 p95 都是 16.7–16.8ms，一帧没掉。

## 读法

- **哪种画法都没吃紧。** 12 个面板、每块近 2800×1575 的舞台上，最贵的一格 CPU p95 也只有 3.1ms，是 60Hz 帧预算的五分之一；
  144Hz（6.9ms）也够。
- **每面板一个 GPU 渲染器不再是灾难。** KATANAview 自研的 GpuBackend 同样结构在 12 个面板时 p95 是 81ms
  （见 KATANAview `docs/rendering/renderer-comparison.md`）。three.js 同样每面板一个渲染器只要 3.1ms。所以那次的慢，是那个后端
  自己每面板一套提交与合成造成的，不是 GPU 画布本身的代价。
- **WebGL2 后端的 CPU 开销最低**：12 个面板时 p95 1.1ms，WebGPU 后端 2.9–3.1ms。这份负载在 GPU 上很轻，比的主要是每次
  `render` 的 CPU 记账，WebGPU 后端每次调用要多管一些绑定组。
- **Canvas2D 光栅缓存跟 GPU 画法在同一量级**，这跟 KATANAview 的结论一致：瓶颈不在光栅，在每帧发出的东西多少；把热力缓存成一张图、
  每帧只贴一次，就已经很便宜。

## 局限

- 显示器 60Hz，帧率封顶 60，帧间隔分不出 16.7ms 以下的差别；GPU 端的时间没有单独量（没开 timestamp query）。这次的结论只到
  「CPU 开销」与「60Hz 下掉不掉帧」。
- 跑在 Claude 桌面版的 Electron 里，不是独立的 Chrome；同一个 Chromium 内核，同一块显卡。
- 每格只量了一次；负载是合成的，只代表「一张大热力图 + 几百个气泡」这一类。3D 模式、更多气泡、发光与模糊效果都没量。
- WebGPU 三种画法的画面没有截图核对（云端没有显卡）；WebGL2 与 Canvas2D 在云端截图核对过，同一帧逐像素平均差 3.4（0–255）。

## 结论（已写回决策记录 0006）

1. **热力图（2D 与 3D）和成交气泡走 GPU，用 three.js。** 开销跟 Canvas2D 缓存同一量级，而效果都成了着色器里的事：
   - 调热力灵敏度只改一个参数，不用重新光栅化；
   - 缩放时可以平滑插值；
   - 气泡多了可以混合发光；
   - 3D 模式本来就只能走 GPU。
   2D 和 3D 用同一套代码，不维护两份。
2. **整个工作区一个渲染器、一块画布，每个面板用 viewport + scissor 各画一块。** 理由：
   - 这是两种后端都能用的结构：`CanvasTarget` 只有 WebGPU 后端支持；每面板一个 WebGL 上下文会撞上浏览器的上限
     （Chromium 一页同时最多 16 个，实测开 24 个时最早的 8 个丢了）。
   - 实测 CPU 最低。
   - 它就是 three.js 自己推荐的多元素画法，也是 KATANAview 的 PixiJS 尖刺证明有效的「一个渲染器、一次提交」。
   - 面板的位置由宿主按布局告诉渲染器；坐标轴、十字线等文字仍在各面板自己的 Canvas2D 上，叠在 GPU 画布之上。
3. **代码写成 `WebGPURenderer` + TSL，两种后端同一份；默认先用 WebGL2 后端。** 这份负载上它的 CPU 开销不到 WebGPU 后端的一半，
   而且哪都能跑。等 3D 模式或计算着色器上来、GPU 端成了瓶颈，再用这个测试页加上 GPU 计时复测，按数字切 WebGPU。
4. **K 线照旧用 Canvas2D**，不受这次影响（0006 原有的决定）。

## 怎么复测

```bash
pnpm --filter @katanaview/chart bench:gpu        # 开发服务器，浏览器打开它给的地址
pnpm --filter @katanaview/chart bench:gpu:build  # 打包到 bench/gpu-heatmap/dist
```

- 点「开始」，依次量：默认的六种画法 × 三种面板数 × 主线程忙与不忙，约 4 分钟。量的时候别让页面到后台；量完点「复制结果」拿 JSON。
- 默认的六种画法是第二轮（[#24](https://github.com/XartLab/KatanaConsole/issues/24)：画图要不要搬出主线程）用的：
  - 对照：`canvas2d`、`webgl-shared`；
  - Worker 的两种 GPU 画法：`webgl-worker-shared`（Worker 里一块画布盖住工作区）、`webgl-worker-pool`（上下文池，位图贴回各面板）；
  - DOM 梯子加磁带：`ladder-main`（主线程）、`ladder-worker`（Worker）。
  上面那张表里的其余画法要重量时，用 `?arms=` 点名。
- 「主线程忙」是每 100ms 在主线程空转 30ms，模拟 React 重渲染、解析历史这类卡顿。`?jank=0` 只量不忙，`?jank=1` 只量忙。
- 开发时只量一部分：`?arms=canvas2d,webgl-shared&panels=1,4&jank=0`。
- 核对几种画法画的是不是同一张图：`?still&arms=<画法>&panels=4`，只画一帧、不追加，截图对比。Worker 画法也能这样核对。
- 新结果存进 `bench/gpu-heatmap/results/<日期>-<机器>.json`，并更新上面的表。
