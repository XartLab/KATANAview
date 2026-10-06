# 架构总览

## 仓库里有什么

| 部分 | 位置 | 职责 |
|---|---|---|
| 应用 | `src/` | 外壳、工作区、面板、Agent 接口。 |
| `@katanaview/chart` | `packages/chart/` | 图表引擎；带历史拆到 KatanaViewChart 仓库，文档在 [packages/chart/docs](../../packages/chart/docs/index.md)。 |
| `@katanaview/market` | `packages/market/` | 品种身份、交易所目录、品种搜索、周期的桶、模拟市场（只给开发与测试，见决策记录 0009）。 |

包之间：应用 → 市场包 → 图表包；市场包只用图表包的类型（`Bar`、`Datafeed`）；包外只从包的出口引入。

## 应用分层

| 层 | 内容 |
|---|---|
| `styles/` | 设计 token、动效曲线、应用样式表。 |
| `ui/` | 组件卡的实现：控件、对话框、状态灯、LCD 读数、品种与交易所图标；一个组件一个文件；皮肤在 `ui.css`。 |
| `connections/` | 数据源（连接窗里能开关的只读行情）与品种目录。 |
| `panels/` | 面板目录（`catalog.ts`）、注册表（`registry.ts`）、面板契约 `kit/`（设置、列、工具条、模板、空态、`PanelHost`）、各面板（`chart/`）。 |
| `workspace/` | 工作区模型与存档、分格布局、控制器与 store、承载面板的画布。 |
| `agent/` | `window.katana`。 |
| `shell/` | 顶栏、主菜单、添加菜单、对话框、品种搜索。 |
| `router.tsx` / `main.tsx` | 入口：路由、挂控制器与 `PanelHostContext`、装 Agent 接口。 |

## 一次修改怎么走

1. 用户在界面上操作，或 Agent 调 `window.katana.exec`。
2. 都变成一个 `PanelAction`，交给 `controller.panelAction(widgetId, action)`。
3. 控制器按面板的 `PanelSpec` 校验、改工作区模型、存档，store 通知界面。
4. 面板主体只读自己的实例和 `PanelHost` 给的偏好来画；要改什么都 `ctx.dispatch` 回控制器。

## 面板契约

每个面板只声明 `PanelSpec`：设置字段与分页、列、工具条、图层、对话框、主体组件、给 Agent 的状态。设置对话框、模板九动作、
列与工具条定制、右键菜单、空态和 Agent 接口都由 `kit` 统一提供，面板不各写一套。
