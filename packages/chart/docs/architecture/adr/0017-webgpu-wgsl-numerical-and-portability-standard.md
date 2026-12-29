# 0017 — WebGPU/WGSL 数值精度、硬件可移植性与计算内核不变量标准

**状态：** 已采纳 · **来源：** 2026-12-27，基于 `stencil-hq/tern`（`lib/gfx`）基础图形层架构基准与 `packages/chart/src/gpu/` 实证数学审计。

## 背景

[0006](./0006-gpu-via-threejs-orderflow-first.md) 与 [0016](./0016-footprint-on-gpu-layer-main-thread.md) 确立了图表包在 Worker 与主线程上的 GPU 渲染与计算分工，但未把 WGSL 计算着色器、3D 地形着色器及 CPU 回退路径的**数值精度、硬件可移植性、缓冲生命周期与边界安全**写成可机检的硬标准。

参考 `stencil-hq/tern` 的第 1 层基础图形库（`lib/gfx/src/limits.rs`、`lib/gfx/src/gpu/shader.rs`、`lib/gfx/src/gpu/webgpu/mod.rs`、`lib/gfx/src/shaders/shape_math.wgsl` 与离线转译门禁 `lib/gfx/tests/msl.rs`），结合对 `packages/chart/src/gpu/` 全部 WGSL 内核与 TSL 材质的实证审计，我们定位了 7 项会直接造成画面失真、VRAM 越界读取或驱动挂死的底层缺陷：

1. **间接绘制计数越界（`footprint_cull.wgsl`）**：无上限 `atomicAdd(&indirect.instance_count, 1u)` 在可见实例超过 `max_visible` 时虽跳过写入 `dst_instances`，却令 `indirect.instance_count > max_visible`，导致 `drawIndexedIndirect()` 越界读取显存。
2. **倒挂区间误裁与 `NaN` 穿透（`footprint_cull.wgsl`、`cluster_scan.wgsl`）**：采用 `<`/`>`/`<=` 排除式比较会在输入为 `NaN` 时返回 `false` 从而放行脏数据；WGSL `min`/`max` 遵循 IEEE `minNum`/`maxNum`，必须在取上下界前显式拒绝 `NaN`。
3. **有限差分边界斜率 50% 低估与小跨度对数塌缩（`heatmap_normalize.wgsl`）**：瓦片边界（`x = 0`、`width - 1`、`y = 0`、`height - 1`）与空洞（`-1.0`）邻接像素实际为单侧 1 步差分，却统一乘 `0.5` 令法线斜率被低估一半；对数模式下 `denom = log(1 + max(span, 1e-6))` 与分子未对齐，在 `1e-9 < span < 1e-6` 时造成高达 90% 的亮度塌缩（例如 `span = 1e-7` 时满量仅输出 `0.10`）。
4. **提交中同步销毁 Uniform 缓冲与 1D Dispatch 越界（`compute-engine.ts`）**：`dispatchFootprintCullIndirect` 在未等待 GPU 完成的 `queue.submit()` 后立刻于 `finally` 销毁 `uniformBuf`；1D `dispatchWorkgroups(ceil(N / 64), 1, 1)` 在 `N > 4,194,240` 时突破 WebGPU 最低保证的 `maxComputeWorkgroupsPerDimension = 65535`。
5. **3D 地形退化区间除零与退化三角面零法线（`heatmap-terrain.ts`）**：`terrainLift`、`positionOf` 与 TSL `raised` 未守卫 `upper <= lower`；片元法线 `normalize(cross(positionWorld.dFdx(), positionWorld.dFdy()))` 在零面积接缝处触发 `normalize(vec3(0)) -> NaN`。

## 决定

在 `packages/chart/src/gpu/` 确立 5 条长期生效的计算机图形与数值计算标准，并由离线静态门禁 `scripts/check-gpu-shaders.mjs`（`pnpm lint:gpu`，挂入 `pnpm lint:structure`）强制守卫：

1. **WGSL 硬件可移植性与有界执行（承袭 `stencil-hq/tern` `lib/gfx/src/limits.rs`）**：
   - 禁用 WGSL `for (...)` 循环，凡需迭代一律使用显式步进的 `while` 并绑定声明为 `const` 的硬上限，防止 Naga 转译 MSL 产生的 gated loop 在老款 AMD GCN Metal 驱动上挂死或引发 GPU TDR。
   - 禁用 WGSL 管线 `override` 常量，所有编译期上限与阈值统一写成 `const`（规避 Safari 26 WebKit bug 317110 对未读取 `override` 的管线静默丢帧）。
   - `packages/chart/src/gpu/shaders/*.wgsl` 与打包内联模块 `wgsl-sources.ts` 保持**逐字节一致**。
2. **确定性 `NaN` 拒绝与解析守卫**：
   - 所有浮点过滤条件采用**否定包含谓词**（如 `!(x >= lo && x <= hi)`），并在调用 `min`/`max` 前以 `!(x == x)` 显式拦截 `NaN`。
   - 对数归一化在 `span < 1e-3`（`LOG_LINEAR_CROSSOVER`）切换至一阶渐近 `delta / span`，在整个 `f32` 正区间保持相对误差 `< 0.013%` 且端点精确对齐 `0` 与 `1`。
   - 3D 地形 `terrainLift`、`positionOf`、TSL `raised` 统一守卫 `span <= 1e-9 -> 0`；TSL 屏幕导数法线先以 `dot(raw, raw) > 1e-12` 守卫零向量再 `normalize`。
3. **无锁有界间接绘制与 2D Dispatch 分块**：
   - `footprint_cull.wgsl` 采用无等待 `atomicLoad` + `atomicAdd` + `atomicMin(&indirect.instance_count, params.max_visible)` 保证最终 `indirect.instance_count == min(passing, max_visible)` 且写入槽位两两互异，永不越界。
   - 一维计算内核通过 `@builtin(num_workgroups)` 索引二维网格 `idx = gid.y * (nwg.x * 64u) + gid.x`，宿主端通过 `compute2dDispatch(N, 64)` 严格约束 `x <= 65535`。
4. **精确单/双侧有限差分法线**：
   - `heatmap_normalize.wgsl` 与 `normalizeHeatmapTileCpu` 同步记录有效邻接步数 `dx_step ∈ {0, 1, 2}`、`dz_step ∈ {0, 1, 2}`，内部保持二阶中心差分、边界与空洞邻接自动退化为精确一阶单侧差分、孤立单元输出平直法线 `(0, 1, 0)`。
5. **持久流式缓冲与 CPU/GPU 双端严格同构**：
   - `dispatchFootprintCullIndirect` 复用引擎级持久 `cullUniformBuf`（经 `queue.writeBuffer` 更新，仅在 `dispose()` 销毁、在 `device.lost` 清空），禁止在未等待完成的 `queue.submit()` 后同步 `.destroy()` Uniform 缓冲。
   - 全部 3 个 WGSL Uniform 结构体强制 16 字节对齐并与 `*_BYTES` 常量一一核对；CPU 回退函数（`normalizeHeatmapTileCpu`、`scanClustersCpu`、`cullFootprintInstancesCpu`）与对应 WGSL 内核保持逐条件数学同构。

## 后果与取舍

- **接受的代价**：`heatmap_normalize` 在边界像素改用精确单侧差分后，边界斜率数值为旧实现的 2 倍（修正了原有 50% 低估）；`cullFootprintInstancesCpu` 的 `visibleCount` 同步封顶在 `maxVisible`，与 GPU 间接绘制参数 `indirect.instance_count` 严格一致。
- **离线门禁收益**：无需物理 GPU 即可在 CI 中以毫秒级开销阻断 WGSL 移植性回归、Uniform 字节错位、源码脱节与缓冲生命周期错误。

## 不变量

**所有 `packages/chart/src/gpu/shaders/*.wgsl` 必须与 `wgsl-sources.ts` 逐字节一致、无 `for` 与 `override`、Uniform 严格 16 字节对齐、间接绘制原子计数不超过 `max_visible`、提交态 Uniform 不得同步销毁，且 CPU 回退与 GPU 内核在边界/空洞/`NaN`/退化区间上输出同构的有限结果。**
