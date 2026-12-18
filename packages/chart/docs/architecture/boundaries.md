# 边界与不变量

这一页列出引擎必须一直成立的规则。能写成检查的都写成了检查，违反即门禁红；写不成检查的靠评审。

## 依赖方向（机器检查）

规则在 KatanaConsole 仓库的 `.dependency-cruiser.cjs`（源头在 Console 时由那里把关；图表包要单独维护时把这几条一起搬过来）。

| 规则 | 内容 |
|---|---|
| `chart-motion-is-base` | `motion/` 是纯计算，不依赖图表里的其他部分。 |
| `chart-studies-below-model` | `studies/` 只吃 K 线，只依赖 `model/types.ts`。 |
| `chart-model-is-pure` | `model/` 只有数据与计算：不碰 `render/`、`primitives/`、`view/`、`api/`、`data/`。 |
| `chart-render-below-view` | `render/` 只管画：不碰 `view/`（DOM 与输入）、`api/`、`data/`。 |
| `chart-render-knows-primitive-types-only` | `render/` 调度可画层只认接口类型（`import type`），不引入具体的可画层。 |
| `chart-primitives-below-view` | `primitives/` 只经 `PrimitiveScope` 画，不碰 `view/`、`api/`、`data/`。 |
| `chart-view-below-api` | `view/` 不依赖 `api/` 与 `data/`。 |
| `chart-data-uses-model-types` | `data/` 只依赖 `model/types.ts`。 |
| `chart-drawings-self-contained` | `drawings/`（绘图工具的图形核心，搬自 lightweight-charts-drawing，MIT）只依赖它自己；引擎经 `primitives/drawings.ts` 用它。为了跟上游对得上，它里面暂时没用到的导出不删，死代码检查（knip）不查这个目录。 |
| `chart-gpu-beside-render` | `gpu/`（three.js 的舞台与层）跟 `render/` 同一级：只用 `model/` 的数据与计算，不碰 `render/`、`primitives/`、`view/`、`api/`、`data/`、`studies/`。 |
| `chart-gpu-own-entry` | `gpu/` 只经它自己的出口 `@katanaview/chart/gpu` 给出去，包里别处不引入它，主出口才不带 three.js。 |
| `app-gpu-in-paint-worker-only` | 应用的主线程入口经任何一条引用链都摸不到 `gpu/`：three.js 只进画图 Worker 的包。 |
| `chart-standalone` | 图表包不依赖 Console 应用，也不依赖市场包。 |
| `package-uses-package-entry` / `app-uses-package-entry` | 包外只从 `@katanaview/chart` 与 `@katanaview/chart/gpu` 两个出口引入。 |
| `no-circular` | 不许运行时的循环依赖（只经过 `import type` 的环不算）。 |
| `no-test-in-product` / `no-dev-deps-in-product` | 产品代码不引入测试文件和开发依赖。 |

文件命名（短横线小写）由 ls-lint 检查，见 [代码规范](../contributing/code-style.md)。

## 不变量（评审把关）

- **往图上加东西只走可画层。** 内置的装饰也是可画层；不在 `render/` 或 `view/` 里为某个功能硬写画法。
  可画层要读主图叠加指标的值（绘图的「吸附到指标」）走 `PrimitiveScope.overlayValues(index)`，由 `render/primitive-layer.ts` 从这一帧窗格里的指标输出取，可画层不直接碰指标与 model。
  读指标形状标注（脚本的 marker 输出）这一帧的外框同理只走 `PrimitiveScope.studyShapes()`（只含可见的、给了 id 的），命中与悬停提示（`primitives/study-mark-hits.ts`）用它。
- **render 只读 `Frame`。** 画法不改状态、不碰 DOM、不排帧；同样的 `Frame` 画出同样的像素。
- **model 不知道动画。** 补间、淡入淡出、甩动的状态都在 view；model 给的永远是目标值。
  可画层自己的小动效（价格线的 `glideTo`、委托药丸的悬停露出与圆钮弹出，`primitives/price-line.ts`、`order-pill.ts`）状态留在可画层里：
  只用 `motion/` 的基本件（`Ramp`、`springStep`、`HOVER`），按 `scope.now` 推进，经 `animating(now)` 或 `requestUpdate` 续帧，不碰 view。
- **不画假数据。** 没有数据就不画，引擎不带样本 K 线；测试数据只用录下的真实行情，只在测试里用。
- **性能数字不上图。** 帧率、计时、GPU 耗时只给开发调试用。
- **GPU 只用 three.js，只有一个渲染器**（决策记录 0006）。GPU 层只认舞台给的视口，不自己建渲染器；画完由舞台拷进面板的画布；
  时间、价位在 CPU 上换成像素再交给 GPU，大时间戳不进 32 位浮点。
- **不跟系统的「减少动态效果」。** 动效照 OpenMarket，做在引擎里（见 [动效](motion.md)）。
- **公开坐标用 CSS 像素，画布用设备像素。** 跨这条线的换算只在 `scope.dpr` 与 `render/canvas.ts` 的取整里发生。
- **不保留兼容层。** 接口改了直接改调用方，不留旧名字、旧路径。
