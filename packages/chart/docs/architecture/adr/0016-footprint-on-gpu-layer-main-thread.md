# 0016 — 足迹改走 GPU 层：主线程里的 three.js 层加字形图集，贴进主层

**状态：** 已采纳 · **来源：** 2026-11-14，用户定（「走第 2 条」，KatanaConsole #1944）；取代 [0012](0012-footprint-on-canvas2d-with-bitmap-cache.md)，
修订 [0006](0006-gpu-via-threejs-orderflow-first.md) 里「GPU 只在画图 Worker 里」的那一条。

## 背景

0012 把足迹留在 Canvas2D，靠缓存画完的柱撑住平移；门槛是「500 根 × 20 行带字每帧 p95 ≤ 8ms」。缓存只在价格轴不动时有用，缩放（价格轴每帧在变）
时位图用不上、每帧现画，数字一多就掉帧。#1944 的 spike 量了同样的场景（500 根 × 20 行、2000 根 × 40 行，强制写字，dpr 1 与 1.75，每轮新开 Chrome 进程）：

| 场景（缩放，价格轴每帧 ±1%） | Canvas2D JS p50 / p95 | GPU（WebGL2）JS p50 / p95 | GPU 帧间隔 p95 |
|---|---:|---:|---:|
| 500 × 20 · dpr 1 | 55 / 63.7 ms | 0.1 / 0.2 ms | 16.8 ms |
| 2000 × 40 · dpr 1 | 587 / 742 ms | 0.1 / 0.2 ms | 16.8 ms |
| 2000 × 40 · dpr 1.75 | 721 / 910 ms | 0.1 / 0.2 ms | 16.8 ms |

GPU 臂全部 JS、完成、帧间隔 >16.7ms 的帧是 0/100。一次性的实例构建：500 × 20 约 16–27 ms，2000 × 40 约 120–130 ms（spike；产品路径上行高跨档那一帧实测 150–250 ms，真 GPU，见 #1944 的评审评论）。实例化矩形加字形图集，
缩放与平移只改一组统一变量，不重建。

0006 的「画图搬进 Worker」把 GPU 层放在 Worker 里，图表本身却在主线程（主层是 Canvas2D，K 线、指标、绘图都在上面）。足迹要跟它们同一个坐标系、
同一层，所以不能等整个图表搬进 Worker。

## 决定

- 足迹画在主线程里的 GPU 层：`gpu/footprint-layer.ts`（格子、描边、竖条 = 实例化矩形；数字 = 字形图集 + 实例化四边形），
  用 0006 的 `GpuStage`（WebGPURenderer，`forceWebGL`，OffscreenCanvas），只开一个，只给足迹用。
- 画完 `drawImage` 贴进主层，层序跟以前一样（格子在 K 线之下的位置不变）；格子左右边按设备像素取整，跟时间轴、柱的 x 对齐（e2e 在 dpr 1 与 1.75 上量）。
- three.js 只在要画足迹时动态引入（`render/footprint-gpu.ts` 里 `import('../gpu/footprint-layer')`），首屏的包不带它；没加载完的帧照旧走 Canvas2D。
- 实例按柱缓存（柱对象不变就不重建），拼成「看得见的 ±1 屏」一个窗口；柱序号取窗口内的相对序号，免得大序号在 32 位浮点里丢精度；
  实时那根变了只重写窗口尾部。每柱的参考价与行取整照 `render/footprint.ts`：`origin = round(yOf(ref) × dpr)`，`y(p) = origin + round((ref − p) × scale)`，
  行高过 4 个设备像素时留 `round(dpr)` 的缝，所以逐像素对得上 Canvas2D。
- 颜色：舞台的输出色彩空间设成 Linear（`GpuStage` 的 `encoded`），着色器输出就是画布上的 sRGB 字节，半透明叠色在编码值上混，跟 Canvas2D 一样；
  不这么做时渲染器在线性空间里混，两层半透明叠起来差 20 级（#1944 里查到的）。
- 运行时回退：没有 WebGL2、加载失败、上下文丢了（`webglcontextlost`），或价格轴是对数轴（GPU 画法只做线性），回到 Canvas2D 画法与位图缓存（0012 的内容保留作回退）。
  这是运行时的降级，不是兼容层：两条路画出同样的像素。
- 调试与测试：`globalThis.katanaFootprintGpuOff = true` 关掉 GPU 画法；`globalThis.katanaFootprintGpu` 暴露 `{ backend, frames, builds, lastBuildMs }`，
  e2e 靠它确认真的走了 GPU，不被回退蒙混过去。

## 对 0006 的修订

0006 写的「GPU 只在画图 Worker 里、主线程不开 GPU 上下文」改为：热力图、3D 仍在 Worker 里；足迹的 GPU 层在主线程里，是例外。
依赖规则 `app-gpu-in-paint-worker-only` 只放行 `src/gpu/footprint-layer.ts` 与 `src/gpu/stage.ts`，`chart-gpu-own-entry` 只放行 `render/footprint-gpu.ts` 动态引入。

## 后果与取舍

- 主线程多一个 WebGL 上下文，GPU 重置时有丢上下文的可能；有回退，丢了之后这个图换回 Canvas2D。
- 主线程上 `drawImage` 一张 OffscreenCanvas 要等 GPU 完成（同步往返）：spike 里 2000 × 40 · dpr 1.75 的「完成」p95 是 8.6ms，比 0012 的 8ms 门槛略高，
  但 Canvas2D 同一场景是 900ms；以后图表搬进 Worker 时这一步消失。
- 窗口重建（行高跨档、颜色或设置变了）在主线程上做：e2e 的数据量（二十来根）3–5ms；2000 × 40 在产品路径上行高跨档的那一帧实测 150–250 ms（真 GPU，评审评论 https://github.com/XartLab/KATANAview/issues/1944#issuecomment-6877121874），会掉几帧，还没分帧。
- 位图缓存与 `FootprintCache` 的现画代码还在，作回退；基准 `bench/footprint` 继续量它。

## 不变量

**足迹跟 K 线同一个坐标系、同一层贴进主层，GPU 与 Canvas2D 两条路画出同样的像素；缩放与平移不重建实例；three.js 不进首屏的包。**
