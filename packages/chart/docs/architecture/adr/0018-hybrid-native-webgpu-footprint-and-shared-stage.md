# 0018 — 混合原生 WebGPU 足迹管线、共享舞台设备与零拷贝通信不变量

**状态：** 已采纳 · **来源：** 2026-12-27，基于 `stencil-hq/tern`（`lib/gfx`）薄型原生 WebGPU 渲染与字形图集基准，以及 `packages/chart/src/gpu/` 与 `src/panels/kit/paint/` P0/P1 实证审计。

## 背景

[0006](./0006-gpu-via-threejs-orderflow-first.md)、[0016](./0016-footprint-on-gpu-layer-main-thread.md) 与 [0017](./0017-webgpu-wgsl-numerical-and-portability-standard.md) 分别确立了 Three.js 离屏热力层、主线程足迹 GPU 层以及 WGSL 数值与硬件可移植性标准。进一步的端到端审计定位了 6 项会直接引起着色器 `NaN`、GPU 设备丢失静默漏报、扩容截断或环形缓冲竞态损坏的 P0 缺陷（`G8–G13`），同时暴露出纯 Three.js 足迹管线在 `footprint_cull.wgsl` 裁剪结果回传与主线程包体隔离上的结构瓶颈（`G14`）：

1. **TSL 退化区间与域外幂函数（`G8–G10`，`heatmap-layer.ts`）**：`heatColor` 直接执行 `.div(this.upper.sub(this.lower))` 在 `upper <= lower` 时触发除零；`shade` 对纯黑纹素直接调用 `pow(base, vec3(1 / 2.2))` 在 `base = 0` 时可能经 `log2(0)` 产生 `NaN` 且提亮后未夹紧至 `[0, 1]`；`bubbleColor` 在气泡正中心 `local = (0, 0)` 调用 `atan(local.x, local.y)` 触发未定义 `atan2(0, 0)`，且 `smoothstep(1 - px, 1, r)` 在 `px <= 0` 或 `px > 1` 时破坏 `edge0 < edge1` 前提。
2. **异步 WebGPU 设备丢失漏挂与监听泄漏（`G11`，`stage.ts`）**：`onContextLost` 在 `this.renderer.init()` 完成前同步读取 `backend.device` 导致 WebGPU `device.lost` 回调永远未挂接，且 `dispose()` 未移除 `webglcontextlost` 监听。
3. **足迹实例扩容半量上传与占位纹理泄漏（`G12`，`footprint-layer.ts`）**：`Instances.reserve()` 重新分配更大的 `InstancedInterleavedBuffer` 后，若紧接着的 `commit(count, from)` 传入 `from > 0`，仅上传 `[from, count)` 尾部而令前缀 `[0, from)` 在新 GPU 缓冲中保持零值；初始 1×1 占位 `DataTexture` 在 `setAtlas()` 与 `dispose()` 时未被释放。
4. **SPSC 零拷贝环形缓冲边界回绕与长度校验缺陷（`G13`，`zero-copy-ring.ts`）**：`tryWriteFloat32` 在 `writePos < readPos` 场景下错误回绕会覆盖未读头部数据，且尾部剩余 `< 4` 字节回绕边界与 `tryReadFloat32` 的 `payloadBytes` 越界/非 4 字节对齐帧缺乏严格守卫。
5. **混合架构收敛需求（`G14`）**：足迹图在主线程执行实例裁剪与高密度字形绘制，若继续经 Three.js 包装则无法把 `footprint_cull.wgsl` 产出的 `dst_instances` 与 `DrawIndexedIndirectArgs` 直接喂给同一 `GPUDevice` 的渲染管线；而热力图与 `PaintHost` 仍可沿用 Three.js/TSL 路线，通过共享 `GPUDevice`、直出表面与脏区间增量上传降低拷贝与上传开销。

## 决策

采用 **Route B（零 Three.js 薄型原生 WebGPU 足迹管线）+ Route A（共享舞台设备与增量上传）** 混合架构，并把 `G8–G14` 固化为长期不变量与零依赖离线静态门禁：

1. **P0 着色器、舞台、缓冲与零拷贝环形缓冲不变量（`G8–G13`）**：
   - `G8`（`HeatmapLayer.heatColor`）：先计算 `span = this.upper.sub(this.lower)` 与 `safeSpan = max(span, float(1e-9))`，以 `safeSpan` 作除数并在 `span <= 1e-9` 时回退 `backgroundColor`。
   - `G9`（`HeatmapLayer.shade`）：先用 `safeBase = max(base, vec3(1e-6))` 守卫 `pow` 定义域，并将提亮输出经 `min(..., vec3(1))` 夹紧到 `[0, 1]`。
   - `G10`（`HeatmapLayer.bubbleColor`）：调用 `atan` 前按 `dot(local, local) > 1e-12` 守卫中心点（回退 `vec2(0, 1)`），并在 `smoothstep` 前以 `clamp(px, float(1e-4), float(1))` 约束抗锯齿宽度。
   - `G11`（`GpuStage`）：维护可移除的监听器集合，在构造阶段注册单个 `webglcontextlost` 处理器并于 `dispose()` 显式移除；WebGPU `device.lost` 监听延迟至 `this.renderer.init().then(...)` 内部在 `backend.device` 就绪后挂接。
   - `G12`（`FootprintLayer`）：`Instances` 维护 `needsFullUpload` 标志，在 `reserve()` 扩容时强制置为 `true`，`commit(count, from)` 见该标志执行 `[0, count * INSTANCE_FLOATS)` 全量上传后清零（未扩容且 `count <= from` 时跳过零字节上传）；跟踪并在 `setAtlas()`/`dispose()` 释放初始 1×1 占位 `DataTexture`。
   - `G13`（`SpscFloat32Ring`）：`writePos < readPos` 时严禁回绕（可用空间严格为 `readPos - writePos - 1`）；`writePos >= readPos` 回绕至 `0` 时要求 `readPos > frameBytes`（保留 1 字节哨兵间隔），仅当 `tailSpace >= 4` 写入 `ZERO_COPY_WRAP_MAGIC`（`tailSpace < 4` 由读端按 `< FRAME_HEADER_BYTES` 直接回绕至 `0`）；`tryReadFloat32` 读取前校验 `payloadBytes % 4 === 0 && start + payloadBytes <= capacity`，异常时安全复位读指针并返回 `null`。
2. **Route B — 零 Three.js 薄型原生 WebGPU 足迹管线（`G14`）**：
   - 新增 `packages/chart/src/gpu/shaders/footprint_render.wgsl`：定义 80 字节 16 字节对齐的 `FootprintViewUniforms`，提供 `vs_cell`/`fs_cell` 与 `vs_glyph`/`fs_glyph`，直接从 `@group(0) @binding(1)` 读取与 `footprint_cull.wgsl` 位一致的 `dst_instances` 存储缓冲；严格遵守 [0017](./0017-webgpu-wgsl-numerical-and-portability-standard.md) 全部 WGSL 规则（无 `for`、无 `override`、除数安全下界）。
   - 新增 `packages/chart/src/gpu/footprint-native.ts`：零 `three` 导入，在同一 `GPUDevice` 上持久化 `srcBuf`、`dstBuf`、`indirectBuf`（20 字节）与 `viewUniformBuf`（80 字节），单帧串联 `dispatchFootprintCullIndirect -> drawIndexedIndirect`，零 CPU 回读。
   - 新增 `packages/chart/src/gpu/glyph-atlas.ts`：参照 `stencil-hq/tern/lib/gfx/src/atlas.rs` 实现纯 TypeScript 货架排布 LRU 字形图集（默认 `2048` 上限、按行高排布、渐进倍增与满载 LRU 淘汰），零 DOM 依赖，支持 Worker 与 Node 无头单测。
   - 灰度开关：在 `packages/chart/src/render/footprint-gpu.ts` 通过显式特性开关 `globalThis.katanaFootprintNativeWebGpu` 启用 Route B，默认保持现有 Three.js / Canvas2D 路径不变并保留即时回退。
3. **Route A — 共享 `GPUDevice`、直出表面与增量上传（`G14`）**：
   - `GpuStage` 暴露 `getSharedDevice()` 供同设备计算复用；`PaintHost`/`PaintGpu` 协议扩展可选 `drawDirect` 支持零拷贝直出并兼容既有 2D 拷贝路径。
   - `HeatmapLayer` 的 `updateRects` 与 `fillBubbles` 改用 `clearUpdateRanges()` + `addUpdateRange(0, count * itemSize)` 进行脏区间增量上传，消除每帧整块缓冲重传。
4. **零依赖 Node 离线静态门禁与边界隔离**：
   - 不向 Rust 工作区引入 `naga` 等新依赖（保持 `Cargo.toml`/`Cargo.lock` 与 `--locked` 构建完全不变），继续通过零依赖 Node ESM 脚本 `scripts/check-gpu-shaders.mjs` 离线执行全部检查：纳入第 4 个着色器 `footprint_render.wgsl`（80 字节 `FOOTPRINT_VIEW_UNIFORMS_BYTES` 校验），并新增 `G8–G12` 静态卫生规则。
   - 更新 `.dependency-cruiser.cjs` 的 `app-gpu-in-paint-worker-only` 白名单，显式放行零 Three.js 原生 WebGPU 模块（`footprint-native.ts`、`glyph-atlas.ts`、`compute-engine.ts`、`shaders/wgsl-sources.ts`），同时保持 `three` 仍严格隔离在画图 Worker 与动态足迹层内。

## 不变量

**`packages/chart/src/gpu/` 必须同时满足：全部 4 个 `*.wgsl` 与 `wgsl-sources.ts` 逐字节一致且 Uniform 16 字节对齐（含 `FootprintViewUniforms = 80` 字节）；`footprint-native.ts` 与 `glyph-atlas.ts` 零 `three` 依赖并在同一 `GPUDevice` 上执行 `dispatchFootprintCullIndirect -> drawIndexedIndirect` 零回读渲染；TSL 禁止未守卫的 `upper.sub(lower)` 除法与 `pow(base, vec3(1 / 2.2))`；`GpuStage` 在 `init().then(...)` 内延迟挂接 `device.lost` 并在 `dispose()` 移除 `webglcontextlost` 监听；`FootprintLayer` 扩容后首次提交必做全量上传并释放占位纹理；`SpscFloat32Ring` 严禁在 `writePos < readPos` 覆盖未读数据并拒绝越界或非 4 字节对齐帧。**

## 验证与回退

- **离线静态门禁（零依赖 Node）**：`scripts/check-gpu-shaders.mjs`（`pnpm lint:gpu`，纳入 `pnpm lint:structure`）与 `scripts/check-gpu-shaders.test.ts` 验证全部 4 个 WGSL 着色器及 `tsl-no-unguarded-span-div`、`tsl-no-unguarded-pow-zero`、`gpu-stage-deferred-device-lost`、`footprint-reserve-full-upload` 四条 `G8–G12` 卫生规则（含正反合成用例）。
- **单元与并发回归测试**：`packages/chart/src/gpu/footprint-native.test.ts`、`packages/chart/src/gpu/glyph-atlas.test.ts`、`src/panels/kit/paint/zero-copy-ring.test.ts`、`src/panels/kit/paint/paint-host.test.ts`、`packages/chart/src/render/footprint-gpu.test.ts`。
- **边界与文档门禁**：`pnpm lint:structure`（含 `.dependency-cruiser.cjs` 与清空后的 `.dependency-cruiser-known-violations.json`）、`pnpm lint:docs`（`scripts/decisions/catalog.mjs` 与 `routes.mjs`）。
- **运行时回退**：Route B 原生 WebGPU 足迹默认关闭，仅在 `globalThis.katanaFootprintNativeWebGpu === true` 且浏览器提供 WebGPU 设备时启用；任意初始化失败、设备丢失或关闭开关均自动回退至现有 Three.js / Canvas2D 渲染路径，不影响主图与热力图可用性。
