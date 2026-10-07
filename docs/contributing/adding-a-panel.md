# 加一个面板

## 步骤

1. **先查参考**：ATAS X 里这个面板有什么功能，TradingView / OpenMarket 里怎么交互，出处写进注释与目录条目。
2. **目录**：`src/panels/catalog.ts` 里已经有它的条目（`atas(...)` / `om(...)` / `ours(...)`）就不用加；没有就照来源加一条。
3. **声明 `PanelSpec`**：在 `src/panels/<kind>/spec.tsx` 写设置字段与分页（`tabs`、`fields`）、可选的列（`columns`）、工具条（`tools`）、
   图层与对话框，以及主体组件 `Body`。主体组件一个文件一个，首字母大写。
4. **登记**：加进 `src/panels/registry.ts` 的 `BUILT`。没登记的条目统一显示「未实装」卡。
5. **修改只走控制器**：面板里改设置、换品种、改图层，一律 `ctx.dispatch(action)`；要读跨工作区的个人偏好，用 `usePanelHost()`。
   不引入 `workspace/`、`shell/`、`agent/`（依赖规则会拦）。
6. **数据**：从 `connections/` 拿数据源与品种目录；没有连接显示空态，不放样本数据。
7. **画在画布上的面板**（照市场深度、磁带）：数据与画法放进画图 Worker，主线程只留 DOM 与输入转发（见
   [架构总览 · 画图 Worker](../architecture/overview.md#画图-worker)）。
   - 在面板目录里写一个画家 `<kind>-painter.ts`：订数据、记状态、`draw()` 里画，有新数据就 `env.invalidate()`，要显示的状态用
     `env.report()` 回报；画法函数接 `Context2D`，主线程与 Worker 都能用。
   - 在 `src/paint-worker.ts` 的 `painters` 里登记它。
   - 主体组件里用 `PaintSurface`：传面板种类、数据源 id、品种，和一个按元素算画法参数的函数（颜色、字体从 CSS 变量读）。
     要滚轮、指针、双击的加 `wheel`、`pointer`（输入带画布里的坐标转给画家的 `input()`）。
   - **画在 GPU 上的**（照热力图）：`PaintSurface` 加 `gpu`，画家把自己的层（图表包 `@katanaview/chart/gpu` 里实现 `StageLayer` 的）
     交给 `env.gpu.add()`，`region()` 里记下位置、`draw()` 里更新层再 `env.gpu.place()` 与 `env.gpu.invalidate()`，`visible()` 里转给
     `env.gpu.setVisible()`；主体画着的时候把背景留空（`.kc-panel:has(...)`），舞台在底下露出来。主线程的文件不引画家文件，
     共用的常量与类型放 `<kind>-view.ts`，three.js 才不进主线程的包。
8. **测试**：设置、列、工具条、模板、画家的行为写单测（画家用假数据源和记录型画布）；界面在浏览器里跑一遍再说做完。
9. 在 CHANGELOG 的「Unreleased」下记一条。

## 不许做的

- 直连券商或 mock broker；下单以后只走 Execution Gateway 与全局交易锁。
- 为某个面板在 `kit/` 里写特例；`kit/` 不依赖具体面板。
