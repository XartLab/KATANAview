# 单独开发一个组件（组件工作台）

改一个组件不用每次重载整个应用。`pnpm dev:workbench` 起本机服务（模拟行情）和组件工作台的开发服务器，打开
<http://127.0.0.1:5330/workbench.html>：

| 页 | 挂的组件 | 数据 |
|---|---|---|
| 左边 · 绘图栏 | `src/panels/chart/drawings/drawing-rail/DrawingRail.tsx` | 状态在页里，点了什么记在右边的动作日志 |
| 指标 · 图例行 | `src/panels/chart/indicator-legend/`（指标行、比较品种行） | 模拟行情的 K 线（`@katanaview/market/sim`，时间固定）上真算的指标读数 |
| 图表下单条 | `src/panels/chart/trade-bar/`（卖块、数量、买块） | 价是夹具；点块走页里的模拟网关（接受 / 拒绝、延迟），被拒的原因写在条右边 |
| 图上订单 | `src/panels/chart/order-layer/`（委托药丸、持仓标签条与 TP / SL 把手、止盈止损草稿、下单面板草稿） | 真图（模拟行情的 K 线）上画夹具的委托与持仓；按钮把药丸推到空闲、悬停、拖着、待定、提交中、失败、撤销窗口，挂单上的 TP / SL 把手、拖出止盈、挂单止盈草稿、腿待成交（虚框）与已生效（实框），也能直接用鼠标拖；发单走模拟网关 |
| [现货多方询价](http://127.0.0.1:5330/workbench.html?c=rfq) | 面板测试台的扩展槽挂载同一个 RfqDesk（询价、报价比较、模拟成交、历史和审计） | 复用浏览器训练回放，不加载询价服务器。恢复证明见[服务验收](testing.md#现货多方询价训练场)。 |
| 右边 · 交易面板 | 下单、市场深度、自选、品种详情的真面板（`e2e/harness/panel.html`） | 本机服务的模拟行情 |

改 `DrawingRail.tsx`、图例行、`TradeBar.tsx`、`OrderLayer.tsx`、`DomBody.tsx` 这类组件文件，Vite 只热替换那一个模块（终端里是一行 `hmr update …`），页面不重载，页里的状态还在。

## 组件怎么拆才能单独开发

- 一个组件一个目录，目录里放一份契约（`*-contract.ts`：组件要的状态、动作的类型），组件只认契约，不读面板上下文（`PanelContext`、宿主的 store）。
  应用里由一个薄适配从 `ctx` 填契约（`use-drawing-rail.ts`、`indicator-rows.ts`、`use-trade-bar.ts`、`TradeOverlay.tsx`），工作台用夹具填。
- 组件文件只导出组件。模块级的状态（命令表、缓存）放进旁边的 `.ts` 文件（例：`dom/dom-views.ts`），
  不然这个文件不是热替换的边界，改它会一路冒到入口，整页重载。
- 夹具只在 `e2e/harness/workbench/` 里，从模拟行情的纯函数算；应用里不放假数据（决策记录 0009）。
- 新加一页：在 `e2e/harness/workbench/` 写一个 `<名字>-story.tsx`，在 `workbench-app.tsx` 的 `STORIES` 里登记。

## 什么时候跑整个应用

`pnpm dev:all`（见 [测试 · 浏览器里验证用什么](testing.md#浏览器里验证用什么)）。改了组件和宿主之间的那一段（适配、`ctx.dispatch`、联动、
存档）、跨面板的交互、布局，或者要贴 PR 的「点过之后」截图，都在整个应用里点一遍；工作台只证明组件本身。

## 查找已有能力

项目的[组件能力清单](../../component-capabilities.json)把已核对的项目文件映射到 design-pipeline 的能力名。按相对路径查找，避免同名组件误配。先看 src/ui、src/panels/kit 和 src/workspace/pane 中的实际调用，再查已安装的 @katana-ui/react 的 llms.txt 和 api/*.d.ts。声明或候选只用于选件，界面仍须实测。

- [询价面板](../../training/rfq/RfqDesk.tsx)复用票据输入、开关和字段错误提示，ListTable 放双向报价和审计，DataTable 放可排序的历史。金额、数量和显示时区沿用台账和工作台。这里只组装询价所需的数据与操作。
- [工作台入口](../../e2e/harness/workbench/rfq-story.tsx)接受现有面板上下文，给同一个面板注入浏览器回放。价格和委托由回放端提供。改业务逻辑或视图时不需要再改一份示例。
- 要核对重启，请用训练服务和专用 SQLite 文件。浏览器预览与组件工作台均不能出具恢复证明。

[在组件工作台查看买入 2 BTC 后的报价、模拟成交与审计记录](../assets/rfq-workbench.png)
