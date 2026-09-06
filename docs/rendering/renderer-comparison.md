# 渲染后端对照 —— Canvas2D / PixiJS / 自研 GpuBackend

场景固定为 `blocks-lod-dense`（1600x900、200 bar × 40 档、三子面板 + 热图 + 墙 + 大单全开），
只变同屏面板数。`cpuTimeMs` 取所有面板每帧构建加渲染之和，因为它们共用同一条主线程帧预算。

| 面板数 | Canvas2D p95 | PixiJS p95 | 自研 GpuBackend p95 | Canvas2D fps | PixiJS fps | GpuBackend fps |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2.50ms | 2.41ms | 7.40ms | 144.1 | 141.7 | 134.6 |
| 2 | 3.80ms | 3.90ms | 12.90ms | 144.2 | 144.1 | 77.7 |
| 4 | 7.80ms | 6.90ms | 25.61ms | 144.8 | 145.7 | 39.1 |
| 6 | 8.71ms | 8.02ms | 39.30ms | 111.4 | 119.4 | 25.8 |
| 12 | 17.41ms | 20.18ms | 81.20ms | 56.2 | 50.8 | 12.8 |

Canvas2D 与 GpuBackend 的数字来自 `docs/rendering/panel-scaling.md`（真实引擎）。
PixiJS 的数字来自 `app/lab/ofc-pixi-spike`，负载按 `docs/rendering/draw-census.md` 的
`blocks-lod-dense` 对齐：每帧 3252 个矩形、491 条线段、53 段文字。
Pixi 尖刺跑在 WebGPU 后端上，所有面板共用同一个 renderer、一次提交——正是
`panel-scaling.md` 指出的、当前 GpuBackend 缺失的结构。

## 这个对照对 PixiJS 是偏袒的

尖刺里 Pixi 只做属性赋值，显示对象是预先建好的，不做任何布局计算；
而 Canvas2D 一列来自真实引擎，那个数字里包含了足迹布局、聚合、信号计算等全部 CPU 工作。

也就是说：真写出 Pixi 适配层，只会比这里的数字更慢。即便如此它也没有拉开差距。

## 结论：瓶颈不在光栅，在每帧发出的图元数量

三条后端在同一负载下落在同一量级（自研 GpuBackend 因为每面板一个后端、一次提交、
一次整幅合成而显著更差，这条已在 `panel-scaling.md` 记录）。换渲染器不解决问题。

原因是这个负载**受限于 CPU 侧逐图元的发出成本**，不是 GPU 侧的光栅化能力。
每帧 3252 个矩形，无论走 `ctx.fillRect`（一次廉价原生调用）还是走 Pixi Sprite
（六个属性写入加场景图记账），量级都差不多。GPU 再快也追不回这部分。

因此真正的杠杆只有一个：**每帧少发图元**。

## 已经在用这个杠杆的地方

热力层就是这么做的：`engine.ts` 把光栅结果缓存在离屏 canvas 上，
用「数据版本 + 几何键」门控重建，帧循环里只做一次 `drawImage`
（见 `engine.ts` 中 `heatRasterCanvas` 与 `heatDataVersion` 的注释）。
所以在 `draw-census.md` 里开关热图只差 1 次调用。

足迹层没有这么做：每一帧都把全部可见 bar 的 chip 重画一遍。但在真实行情下，
每个 tick 只有最右侧那根 bar 在变，历史 bar 的几何与颜色都没动。

## 建议的下一步

把热力层已经验证过的做法搬到足迹层：已完成的 bar 光栅到离屏缓存，
帧循环只重画最右侧的活动 bar 加上覆盖层（十字光标、tooltip、现价线）。
按 `blocks-lod-dense` 的 39 根可见 bar 估算，每帧矩形数从 3252 降到 100 上下。

这是纯 Canvas2D 内的算法改动，不需要 GPU，不需要新依赖，收益比任何一次换渲染器都大。
