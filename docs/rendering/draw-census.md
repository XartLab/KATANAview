# Draw-call 普查 — GPU 管线 baseline

由 `packages/ofc/src/bench/draw-census.test.ts` 生成。手法与 `engine.golden.test.ts` 相同：
用记录型 Canvas2D 替身录下 `engine.draw()` 的每一次绘制调用，纯 node、确定性、不依赖浏览器或 GPU。

统计的是**稳定态下的一帧**（先冲掉建仓帧，再触发一次 `setLast` 重绘）。

## 归类口径

| 桶 | 包含的操作 | 未来归宿 |
| --- | --- | --- |
| `rect` | `fillRect` | GPU instanced quad |
| `stroke` | `strokeRect` | GPU instanced quad（带 border） |
| `path` | `beginPath` `moveTo` `lineTo` `arc` `closePath` `stroke` `fill` `setLineDash` | GPU instanced line quad |
| `text` | `fillText` `measureText` | glyph atlas（方案 C：footprint 数字上 GPU，中文标签留 2D 层） |
| `blit` | `drawImage` | Phase 5 归零（当前是 GPU→2D 的整屏往返） |
| `state` | `setTransform` `clearRect` | 两种后端都要做 |

`stateSwitches` = 相邻两次调用之间 `fillStyle`/`strokeStyle`/`font`/`lineWidth` 发生变化的次数。
这是 Canvas2D 状态机的切换开销，GPU 实例化之后整体归零。

## 总览

| 场景 | 视口 | barW | 实际 LOD | 出格 bar | 总调用 | rect | stroke | path | text | blit | state | 状态切换 |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `labels-lod` | 1600x900 | 80 | labels | 20 | **2202** | 636 | 69 | 495 | 999 | 1 | 2 | 897 |
| `blocks-lod-dense` | 1600x900 | 40 | blocks | 39 | **4085** | 3264 | 164 | 596 | 58 | 1 | 2 | 3410 |
| `candles-lod` | 1600x900 | 12 | candles | 0 | **1677** | 303 | 128 | 1190 | 53 | 1 | 2 | 351 |
| `blocks-lod-dense-no-heat` | 1600x900 | 40 | blocks | 39 | **4084** | 3264 | 164 | 596 | 58 | 0 | 2 | 3410 |
| `blocks-lod-dense-no-panes` | 1600x900 | 40 | blocks | 39 | **6397** | 3178 | 164 | 439 | 2613 | 1 | 2 | 3417 |
| `typical` | 900x500 | 48 | blocks | 18 | **1211** | 796 | 68 | 310 | 34 | 1 | 2 | 869 |

**实际 LOD 由绘制流水反推，不由场景名断言。** 关键反直觉点：子面板占掉主图高度后行高不足，
`lodOf` 会把 barW 80 的场景从 `labels` 降级到 `blocks`——足迹数字整片不画。
所以「开着子面板的密集姿态」文字成本反而低，而关掉子面板后文字成本暴涨。

## 每个场景的图层分解

### `labels-lod`

出数字的最坏情形：1600x900、barW 80、15 档、子面板关（主图高 → 行高够 → LOD labels）。footprint 每格出 1~2 个数字，是 glyph atlas 要吃下的那一块。

200 根 bar × 15 档，实际 LOD `labels`，画出足迹格的可见 bar 20 根，一帧 **2202** 次绘制调用。
其中几何类（rect+stroke+path）1200 次（54.5%），文字类 999 次（45.4%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 1190 | 599 | 69 | 184 | 338 | 0 | 0 |
| `inline:heat+walls` | 643 | 2 | 0 | 24 | 614 | 1 | 2 |
| `drawVolumeProfileSidebar` | 95 | 32 | 0 | 63 | 0 | 0 | 0 |
| `drawPriceAxis` | 85 | 1 | 0 | 68 | 16 | 0 | 0 |
| `drawWicks` | 80 | 0 | 0 | 80 | 0 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `blocks-lod-dense`

密集运营姿态：1600x900、barW 40、40 档、三子面板 + 热图 + 墙 + 大单 + VRPOC 全开。行高不足 → LOD blocks（只有底色与描边）。这是 rect 的最坏情形。

200 根 bar × 40 档，实际 LOD `blocks`，画出足迹格的可见 bar 39 根，一帧 **4085** 次绘制调用。
其中几何类（rect+stroke+path）4024 次（98.5%），文字类 58 次（1.4%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 3273 | 3109 | 164 | 0 | 0 | 0 | 0 |
| `renderPane` | 250 | 86 | 0 | 157 | 7 | 0 | 0 |
| `drawVolumeProfileSidebar` | 187 | 64 | 0 | 123 | 0 | 0 | 0 |
| `drawWicks` | 156 | 0 | 0 | 156 | 0 | 0 | 0 |
| `drawPriceAxis` | 75 | 1 | 0 | 60 | 14 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `inline:heat+walls` | 35 | 2 | 0 | 24 | 6 | 1 | 2 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `candles-lod`

1600x900、barW 12 → LOD candles，足迹格整体不画，退化成 K 线 + 子面板。可见 bar 数最多，是 path 的最坏情形。

400 根 bar × 40 档，实际 LOD `candles`，画出足迹格的可见 bar 0 根，一帧 **1677** 次绘制调用。
其中几何类（rect+stroke+path）1621 次（96.7%），文字类 53 次（3.2%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `renderPane` | 782 | 262 | 0 | 513 | 7 | 0 | 0 |
| `drawWicks` | 640 | 0 | 128 | 512 | 0 | 0 | 0 |
| `drawVolumeProfileSidebar` | 70 | 37 | 0 | 33 | 0 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `drawPriceAxis` | 40 | 1 | 0 | 32 | 7 | 0 | 0 |
| `inline:heat+walls` | 34 | 1 | 0 | 24 | 6 | 1 | 2 |
| `drawTimeAxis` | 27 | 1 | 0 | 4 | 22 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `blocks-lod-dense-no-heat`

blocks-lod-dense 关掉热图。与之的差额 = 热图在 2D 回退路径下的成本。

200 根 bar × 40 档，实际 LOD `blocks`，画出足迹格的可见 bar 39 根，一帧 **4084** 次绘制调用。
其中几何类（rect+stroke+path）4024 次（98.5%），文字类 58 次（1.4%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 3273 | 3109 | 164 | 0 | 0 | 0 | 0 |
| `renderPane` | 250 | 86 | 0 | 157 | 7 | 0 | 0 |
| `drawVolumeProfileSidebar` | 187 | 64 | 0 | 123 | 0 | 0 | 0 |
| `drawWicks` | 156 | 0 | 0 | 156 | 0 | 0 | 0 |
| `drawPriceAxis` | 75 | 1 | 0 | 60 | 14 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `inline:heat+walls` | 34 | 2 | 0 | 24 | 6 | 0 | 2 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `blocks-lod-dense-no-panes`

blocks-lod-dense 关掉三个子面板。差额 = Delta/CVD/Volume 子面板的成本；同时主图变高，LOD 可能因此升级（见实际 LOD 列）。

200 根 bar × 40 档，实际 LOD `blocks`，画出足迹格的可见 bar 39 根，一帧 **6397** 次绘制调用。
其中几何类（rect+stroke+path）3781 次（59.1%），文字类 2613 次（40.8%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 3273 | 3109 | 164 | 0 | 0 | 0 | 0 |
| `inline:heat+walls` | 2597 | 2 | 0 | 24 | 2568 | 1 | 2 |
| `drawVolumeProfileSidebar` | 187 | 64 | 0 | 123 | 0 | 0 | 0 |
| `drawWicks` | 156 | 0 | 0 | 156 | 0 | 0 | 0 |
| `drawPriceAxis` | 75 | 1 | 0 | 60 | 14 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `typical`

常规姿态：900x500、barW 48、20 档、子面板与热图开。

120 根 bar × 20 档，实际 LOD `blocks`，画出足迹格的可见 bar 18 根，一帧 **1211** 次绘制调用。
其中几何类（rect+stroke+path）1174 次（96.9%），文字类 34 次（2.8%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 784 | 716 | 68 | 0 | 0 | 0 | 0 |
| `renderPane` | 124 | 44 | 0 | 73 | 7 | 0 | 0 |
| `drawVolumeProfileSidebar` | 112 | 31 | 0 | 81 | 0 | 0 | 0 |
| `drawWicks` | 72 | 0 | 0 | 72 | 0 | 0 | 0 |
| `inline:heat+walls` | 35 | 2 | 0 | 24 | 6 | 1 | 2 |
| `drawLargeTrades` | 34 | 0 | 0 | 28 | 6 | 0 | 0 |
| `drawPriceAxis` | 20 | 1 | 0 | 16 | 3 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |
| `drawTimeAxis` | 14 | 1 | 0 | 4 | 9 | 0 | 0 |

## 图层名对照

打点函数名直接取自 `packages/ofc/src/render/*` 与 `drawings.ts` 的导出。
`inline:*` 是落在 `engine.ts` 私有方法里、无法用模块打点区分的部分，按 `draw()` 的固定层序切成三段：

- `inline:heat+walls` — 热力背景（`renderHeatLayer`）与挂单墙（`drawWalls`）
- `inline:footprint-paint` — footprint 底色/描边/数字（`drawFootprint` 的绘制段，在最后一次 `layoutFootprintBar` 之后）
- `inline:drawings+crosshair` — 绘图层句柄与十字光标/tooltip（`renderDrawingsLayer` / `drawCrosshair`）
