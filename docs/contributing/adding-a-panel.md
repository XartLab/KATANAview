# 加一个面板

## 步骤

1. **先查参考**：ATAS X 里这个面板有什么功能，TradingView / OpenMarket 里怎么交互，出处写进注释与目录条目。
2. **目录**：`src/panels/catalog.ts` 里已经有它的条目（`atas(...)` / `om(...)` / `ours(...)`）就不用加；没有就照来源加一条。
3. **声明 `PanelSpec`**：在 `src/panels/<kind>/spec.tsx` 写设置字段与分页（`tabs`、`fields`）、可选的列（`columns`）、工具条（`tools`）、
   图层与对话框，以及主体组件 `Body`。主体组件一个文件一个，首字母大写。
4. **登记**：加进 `src/panels/registry.ts` 的 `BUILT`。没登记的条目统一显示「未实装」卡。
5. **修改只走控制器**：面板里改设置、换品种、改图层，一律 `ctx.dispatch(action)`；要读跨工作区的个人偏好，用 `usePanelHost()`。
   要看见或改别的面板（少见，例如告警面板开关磁带提醒），也经 `usePanelHost()`：`store` 里的 `workspace` 只读，改用 `panelAction`。
   不引入 `workspace/`、`shell/`、`agent/`（依赖规则会拦）。
   随鼠标、拖动每秒几十次的视图状态（同组的十字线、可见时间范围）不是修改：不存档，经 `usePanelHost().link` 发给同组别的面板，
   别的面板、别的组、开关没开的，宿主都不会投递（ADR 0012，例：`panels/chart/use-group-sync.ts`）。
   页签没在前面时面板不挂载，自己发不出声音：要让它的页签在有事时点灯（#2291），在 spec 里写 `attention`，说哪些事算它的
   （`kit/attention.ts` 的 `sameSymbol('feed', 'alert')`、`anyOf('fill')`）；事件由工作台的事件源发，记号经 `panelAction` 记、切过去清掉。
6. **数据**：看一个品种的面板用 `kit/resolve-symbol.ts` 的 `useResolvedSymbol(ctx.instance.symbol)`：先认品种（数据源已连接、
   品种目录里有这一条，照 TradingView 先 resolveSymbol 再取数据），状态是 `ready` 才订阅；之前的各种状态（未选品种、未连接、
   目录在取、目录没取到、数据源里没有这个品种）交给 `kit/SymbolState.tsx` 画空态，面板只给两句话。不放样本数据。
7. **画在画布上的面板**（照市场深度、磁带）：数据与画法放进画图 Worker，主线程只留 DOM 与输入转发（见
   [架构总览 · 画图 Worker](../architecture/overview.md#画图-worker)）。
   - 在面板目录里写一个画家 `<kind>-painter.ts`：订数据、记状态、`draw()` 里画，有新数据就 `env.invalidate()`，要显示的状态用
     `env.report()` 回报；画法函数接 `Context2D`，主线程与 Worker 都能用。
   - 「现在」用 `env.now()`（数据源的时钟），不读 `Date.now()`：今天从几点起、最近 24 小时、多久以前都按它算，行情回放时它是回放的时刻。
   - 在 `src/painters.ts` 里登记它（画图 Worker 与面板的截图测试台共用这张表）。
   - 主体组件里用 `PaintSurface`：传面板种类、数据源 id、品种，和一个按元素算画法参数的函数（颜色、字体从 CSS 变量读）。
     要滚轮、指针、双击的加 `wheel`、`pointer`（输入带画布里的坐标转给画家的 `input()`）；还要右键拖动的加 `secondary`
     （按下时带 `button: 'secondary'`，画布上不弹浏览器菜单；随时可以改，不重建画布，例：热力图 3D 的右键平移）。
   - **表格**（照磁带）：外观设置（配色、字号、行高、价格与数量的写法）用 `kit/table-appearance.ts` 的三组字段与
     `tableAppearance()`，数量写法用 `@katana-ui/react/quant/format` 的 `formatQuantity`，外框用 `panel.css` 的 `.kc-canvas-table` 那几个类；同类表格的设置才一样。
   - **画在 GPU 上的**（照热力图）：画家建自己的层（图表包 `@katanaview/chart/gpu` 里实现 `StageLayer` 的），`draw()` 里先清画布、
     更新层，再 `env.gpu.draw(layer, g, 宽, 高, 像素比)`：Worker 里唯一的渲染器画完拷进自己画布的左上角那块，文字层接着画在上面。
     主线程的文件不引画家文件，共用的常量与类型放 `<kind>-view.ts`，three.js 才不进主线程的包。
8. **测试**：设置、列、工具条、模板、画家的行为写单测（画家用假数据源和记录型画布）；画在画布上的，在 `e2e/` 里加画布像素断言
   （见 [测试 · 面板的浏览器测试](testing.md#面板的浏览器测试)）；界面在浏览器里跑一遍再说做完。
9. 用 `pnpm changelog:new` 记一条 CHANGELOG 片段（见 [工作流程 · CHANGELOG](workflow.md#changelog)）。

## 不许做的

- 直连券商或 mock broker；下单以后只走 Execution Gateway 与全局交易锁。
- 为某个面板在 `kit/` 里写特例；`kit/` 不依赖具体面板。
