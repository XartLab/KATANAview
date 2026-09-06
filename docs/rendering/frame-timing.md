# 帧时间对照 —— GPU vs Canvas2D

由 `tests/e2e/ofc-frame-timing.spec.ts` 在真实浏览器里采集。fixture 与场景矩阵与
`docs/rendering/draw-census.md` 共用 `packages/ofc/src/bench/scenarios.ts`，scenario id 一一对应，可联表。

每个场景每条臂采 150 帧，另丢弃前 40 帧预热。GPU 后端是异步挂载的，预热同时覆盖它落地的时间。

两条臂的区别只有 `navigator.gpu` 是否存在——Canvas2D 臂走的是引擎真实的能力探测回退路径，
不是给引擎塞开关，因此这条臂同时验证了「WebGPU 不可用时画面照常」。

## 噪声底

同一条臂、同一台机器连跑两轮，取各场景 `cpuTimeMs` p50 的相对偏差最大值：

- GPU 臂两轮最大偏差：15.2%
- Canvas2D 臂两轮最大偏差：22.2%
- **本报告采用的噪声底：22.2%**

低于噪声底的差异不计入收益。下表 `超噪声底` 一列为否时，该场景的差异不能被解读为加速或减速。

## 对照

| 场景 | 视口 | barW | GPU p50 | GPU p95 | 2D p50 | 2D p95 | GPU 相对 2D | 超噪声底 | 每帧合成 | GPU 臂后端 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: | ---: | :---: |
| `labels-lod` | 1600x900 | 80 | 2.800 | 3.200 | 0.700 | 0.900 | +255.6% | 是 | 6.0 | gpu |
| `blocks-lod-dense` | 1600x900 | 40 | 3.600 | 4.820 | 1.400 | 1.900 | +153.7% | 是 | 11.0 | gpu |
| `candles-lod` | 1600x900 | 12 | 2.800 | 3.400 | 0.600 | 0.900 | +277.8% | 是 | 10.0 | gpu |
| `blocks-lod-dense-no-heat` | 1600x900 | 40 | 3.300 | 4.455 | 1.300 | 1.700 | +162.1% | 是 | 11.0 | gpu |
| `blocks-lod-dense-no-panes` | 1600x900 | 40 | 2.400 | 2.900 | 1.300 | 1.600 | +81.2% | 是 | 6.0 | gpu |
| `typical` | 900x500 | 48 | 3.200 | 4.455 | 0.500 | 0.700 | +536.4% | 是 | 11.0 | gpu |

`GPU 相对 2D` 以 Canvas2D 臂的 p95 为基准：**正数表示 GPU 臂更慢**，负数表示更快。时间单位毫秒。

`每帧合成` 是 GPU 臂每帧把离屏画布整幅 drawImage 回 2D 的次数。
它等于「GPU 段与非 GPU 段的交替次数」——每一次文字、clip、渐变、blit 都会打断 GPU 段并触发一次整幅合成。

`GPU 臂后端` 是采集时引擎实际生效的后端（`engine.renderBackendKind`）。
这一列不是 `gpu` 就说明 GpuBackend 没挂上，该行量到的是 Canvas2D，对照无效。

## 结论

六个场景中，GPU 臂显著更慢的有 6 个，显著更快的有 0 个，其余落在噪声底（22.2%）之内、不可判定。

密集姿态 `blocks-lod-dense` 的 `cpuTimeMs` p95：Canvas2D 1.900ms，GPU 4.820ms，GPU 更慢 153.7%，噪声底 22.2%，差异显著。该场景 GPU 臂每帧合成 11.0 次。

出数字的 `labels-lod` 姿态 p95：Canvas2D 0.900ms，GPU 3.200ms，GPU 更慢 255.6%，每帧合成 6.0 次。足迹数字仍走 Canvas2D 时，每次文字调用都会打断 GPU 段并触发一次整幅合成，所以合成次数随文字数量增长——这是判断 CERE-354（glyph atlas）优先级的直接依据。

## 段是被谁打断的

每帧的合成次数等于「GPU 工作段被终结的次数」。连续的文字调用之间没有累积的 GPU 实例，
`flushFrame` 会提前返回，所以一整段文字只塌缩成一次终结——段数并不随文字条数增长。
下表按终结原因拆开每帧平均段数，决定下一步该消除哪一类打断。

| 场景 | drawImage | fill | fillText |
| --- | ---: | ---: | ---: |
| `labels-lod` | 2.0 | 0.0 | 4.0 |
| `blocks-lod-dense` | 2.0 | 1.0 | 8.0 |
| `candles-lod` | 1.0 | 1.0 | 8.0 |
| `blocks-lod-dense-no-heat` | 1.0 | 1.0 | 9.0 |
| `blocks-lod-dense-no-panes` | 2.0 | 1.0 | 3.0 |
| `typical` | 2.0 | 1.0 | 8.0 |

## 复现

```
npx playwright test tests/e2e/ofc-frame-timing.spec.ts
```

两轮原始数据在 `frame-timing.json` 的 `runs` 字段，可自行核对噪声底的算法。
