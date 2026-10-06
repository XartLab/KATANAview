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
| `chart-standalone` | 图表包不依赖 Console 应用，也不依赖市场包。 |
| `package-uses-package-entry` / `app-uses-package-entry` | 包外只从 `@katanaview/chart` 的出口引入。 |
| `no-circular` | 不许运行时的循环依赖（只经过 `import type` 的环不算）。 |
| `no-test-in-product` / `no-dev-deps-in-product` | 产品代码不引入测试文件和开发依赖。 |

文件命名（短横线小写）由 ls-lint 检查，见 [代码规范](../contributing/code-style.md)。

## 不变量（评审把关）

- **往图上加东西只走可画层。** 内置的装饰也是可画层；不在 `render/` 或 `view/` 里为某个功能硬写画法。
- **render 只读 `Frame`。** 画法不改状态、不碰 DOM、不排帧；同样的 `Frame` 画出同样的像素。
- **model 不知道动画。** 补间、淡入淡出、甩动的状态都在 view；model 给的永远是目标值。
- **不画假数据。** 没有数据就不画，引擎不带样本 K 线；测试数据只用录下的真实行情，只在测试里用。
- **性能数字不上图。** 帧率、计时、GPU 耗时只给开发调试用。
- **不跟系统的「减少动态效果」。** 动效照 OpenMarket，做在引擎里（见 [动效](motion.md)）。
- **公开坐标用 CSS 像素，画布用设备像素。** 跨这条线的换算只在 `scope.dpr` 与 `render/canvas.ts` 的取整里发生。
- **不保留兼容层。** 接口改了直接改调用方，不留旧名字、旧路径。
