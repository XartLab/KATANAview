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
7. **测试**：设置、列、工具条、模板的行为写单测；界面在浏览器里跑一遍再说做完。
8. 在 CHANGELOG 的「Unreleased」下记一条。

## 不许做的

- 直连券商或 mock broker；下单以后只走 Execution Gateway 与全局交易锁。
- 为某个面板在 `kit/` 里写特例；`kit/` 不依赖具体面板。
