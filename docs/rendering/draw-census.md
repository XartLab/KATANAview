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
| `labels-lod` | 1600x900 | 80 | labels | 20 | **1319** | 631 | 40 | 254 | 391 | 1 | 2 | 794 |
| `blocks-lod-dense` | 1600x900 | 40 | blocks | 39 | **3877** | 3252 | 78 | 491 | 53 | 1 | 2 | 3337 |
| `candles-lod` | 1600x900 | 12 | candles | 0 | **1785** | 307 | 128 | 1292 | 55 | 1 | 2 | 353 |
| `blocks-lod-dense-no-heat` | 1600x900 | 40 | blocks | 39 | **3876** | 3252 | 78 | 491 | 53 | 0 | 2 | 3337 |
| `blocks-lod-dense-no-panes` | 1600x900 | 40 | blocks | 39 | **3616** | 3162 | 78 | 322 | 51 | 1 | 2 | 3286 |
| `typical` | 900x500 | 48 | blocks | 18 | **1148** | 819 | 36 | 254 | 36 | 1 | 2 | 840 |

**实际 LOD 由绘制流水反推，不由场景名断言。** 关键反直觉点：子面板占掉主图高度后行高不足，
`lodOf` 会把 barW 80 的场景从 `labels` 降级到 `blocks`——足迹数字整片不画。
所以「开着子面板的密集姿态」文字成本反而低，而关掉子面板后文字成本暴涨。

## 每个场景的图层分解

### `labels-lod`

出数字的最坏情形：1600x900、barW 80、15 档、子面板关（主图高 → 行高够 → LOD labels）。footprint 每格出 1~2 个数字，是 glyph atlas 要吃下的那一块。

200 根 bar × 15 档，实际 LOD `labels`，画出足迹格的可见 bar 20 根，一帧 **1319** 次绘制调用。
其中几何类（rect+stroke+path）925 次（70.1%），文字类 391 次（29.6%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 977 | 599 | 40 | 0 | 338 | 0 | 0 |
| `drawPriceAxis` | 85 | 1 | 0 | 68 | 16 | 0 | 0 |
| `drawWicks` | 80 | 0 | 0 | 80 | 0 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `inline:heat+walls` | 35 | 2 | 0 | 24 | 6 | 1 | 2 |
| `drawVolumeProfileSidebar` | 33 | 27 | 0 | 6 | 0 | 0 | 0 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `blocks-lod-dense`

密集运营姿态：1600x900、barW 40、40 档、三子面板 + 热图 + 墙 + 大单 + VRPOC 全开。行高不足 → LOD blocks（只有底色与描边）。这是 rect 的最坏情形。

200 根 bar × 40 档，实际 LOD `blocks`，画出足迹格的可见 bar 39 根，一帧 **3877** 次绘制调用。
其中几何类（rect+stroke+path）3821 次（98.6%），文字类 53 次（1.4%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 3187 | 3109 | 78 | 0 | 0 | 0 | 0 |
| `renderPane` | 296 | 90 | 0 | 197 | 9 | 0 | 0 |
| `drawWicks` | 156 | 0 | 0 | 156 | 0 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `drawVolumeProfileSidebar` | 54 | 48 | 0 | 6 | 0 | 0 | 0 |
| `drawPriceAxis` | 40 | 1 | 0 | 32 | 7 | 0 | 0 |
| `inline:heat+walls` | 35 | 2 | 0 | 24 | 6 | 1 | 2 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `candles-lod`

1600x900、barW 12 → LOD candles，足迹格整体不画，退化成 K 线 + 子面板。可见 bar 数最多，是 path 的最坏情形。

400 根 bar × 40 档，实际 LOD `candles`，画出足迹格的可见 bar 0 根，一帧 **1785** 次绘制调用。
其中几何类（rect+stroke+path）1727 次（96.8%），文字类 55 次（3.1%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `renderPane` | 918 | 267 | 0 | 642 | 9 | 0 | 0 |
| `drawWicks` | 640 | 0 | 128 | 512 | 0 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `drawVolumeProfileSidebar` | 42 | 36 | 0 | 6 | 0 | 0 | 0 |
| `drawPriceAxis` | 40 | 1 | 0 | 32 | 7 | 0 | 0 |
| `inline:heat+walls` | 34 | 1 | 0 | 24 | 6 | 1 | 2 |
| `drawTimeAxis` | 27 | 1 | 0 | 4 | 22 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `blocks-lod-dense-no-heat`

blocks-lod-dense 关掉热图。与之的差额 = 热图在 2D 回退路径下的成本。

200 根 bar × 40 档，实际 LOD `blocks`，画出足迹格的可见 bar 39 根，一帧 **3876** 次绘制调用。
其中几何类（rect+stroke+path）3821 次（98.6%），文字类 53 次（1.4%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 3187 | 3109 | 78 | 0 | 0 | 0 | 0 |
| `renderPane` | 296 | 90 | 0 | 197 | 9 | 0 | 0 |
| `drawWicks` | 156 | 0 | 0 | 156 | 0 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `drawVolumeProfileSidebar` | 54 | 48 | 0 | 6 | 0 | 0 | 0 |
| `drawPriceAxis` | 40 | 1 | 0 | 32 | 7 | 0 | 0 |
| `inline:heat+walls` | 34 | 2 | 0 | 24 | 6 | 0 | 2 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `blocks-lod-dense-no-panes`

blocks-lod-dense 关掉三个子面板。差额 = Delta/CVD/Volume 子面板的成本；同时主图变高，LOD 可能因此升级（见实际 LOD 列）。

200 根 bar × 40 档，实际 LOD `blocks`，画出足迹格的可见 bar 39 根，一帧 **3616** 次绘制调用。
其中几何类（rect+stroke+path）3562 次（98.5%），文字类 51 次（1.4%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 3187 | 3109 | 78 | 0 | 0 | 0 | 0 |
| `drawWicks` | 156 | 0 | 0 | 156 | 0 | 0 | 0 |
| `drawPriceAxis` | 75 | 1 | 0 | 60 | 14 | 0 | 0 |
| `drawLargeTrades` | 68 | 0 | 0 | 60 | 8 | 0 | 0 |
| `drawVolumeProfileSidebar` | 54 | 48 | 0 | 6 | 0 | 0 | 0 |
| `inline:heat+walls` | 35 | 2 | 0 | 24 | 6 | 1 | 2 |
| `drawTimeAxis` | 25 | 1 | 0 | 4 | 20 | 0 | 0 |
| `drawVwapAndLast` | 16 | 1 | 0 | 12 | 3 | 0 | 0 |

### `typical`

常规姿态：900x500、barW 48、20 档、子面板与热图开。

120 根 bar × 20 档，实际 LOD `blocks`，画出足迹格的可见 bar 18 根，一帧 **1148** 次绘制调用。
其中几何类（rect+stroke+path）1109 次（96.6%），文字类 36 次（3.1%）。

| 图层 | 调用 | rect | stroke | path | text | blit | state |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline:footprint-paint` | 752 | 716 | 36 | 0 | 0 | 0 | 0 |
| `renderPane` | 149 | 48 | 0 | 92 | 9 | 0 | 0 |
| `drawWicks` | 72 | 0 | 0 | 72 | 0 | 0 | 0 |
| `drawVolumeProfileSidebar` | 56 | 50 | 0 | 6 | 0 | 0 | 0 |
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
