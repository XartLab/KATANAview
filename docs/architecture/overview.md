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
| `router.tsx` / `main.tsx` | 入口：路由、挂控制器与 `PanelHostContext`、建画图 Worker 与 `PaintContext`、装 Agent 接口。 |
| `paint-worker.ts` | 画图 Worker 的入口：登记各面板的画家，加载字体，收主线程的消息（见下面「画图 Worker」）。 |

## 一次修改怎么走

1. 用户在界面上操作，或 Agent 调 `window.katana.exec`。
2. 都变成一个 `PanelAction`，交给 `controller.panelAction(widgetId, action)`。
3. 控制器按面板的 `PanelSpec` 校验、改工作区模型、存档，store 通知界面。
4. 面板主体只读自己的实例和 `PanelHost` 给的偏好来画；要改什么都 `ctx.dispatch` 回控制器（跟账户走的自选列表、价格告警经 `PanelHost.watchlistAction`、`alertAction`，见 ADR 0010）。
   少数面板要看见、改别的面板（告警面板开关各磁带的提醒）：读 `PanelHost` 给的各工作区面板清单，改经 `PanelHost.panelAction`，也就是第 2 步的同一个入口（ADR 0003）。

## 画图 Worker

照 Perspective 的 viewer-charts（图表包决策记录 [0006](../../packages/chart/docs/architecture/adr/0006-gpu-via-threejs-orderflow-first.md)）：
市场深度、磁带这类 Canvas2D 面板的画布用 `transferControlToOffscreen` 整块交给一个画图 Worker，行情也在 Worker 里收；
主线程只留 DOM（工具条、列头、状态）和输入转发。主线程忙的时候，靠数据推着走的帧照常出。

- **主线程**：`panels/kit/PaintSurface.tsx` 建画布交出去，报尺寸（按浏览器报的物理像素对齐，`paint-size.ts`）与可见性、转滚轮；画法参数（档位、颜色、字体）每次渲染重算，
  变了才发。`panels/kit/paint-client.ts` 是跟 Worker 说话的客户端，面板经 `usePaint()` 拿到它。
- **Worker**：`panels/kit/paint-host.ts` 按面板种类建「画家」（例：`panels/dom/dom-painter.ts`），交给 `paint-scheduler.ts`：
  全局一个帧回调（跟着屏幕刷新走，最高 240 帧，`kit/frame-cap.ts`），同一帧的重画请求合并，只画标了脏、看得见的面板。数据源按 id 在 Worker 里另建一份（`connections/sources.ts`），
  两个线程各订各的。
- 消息与画家的接口在 `panels/kit/paint-protocol.ts`。Worker 看不到页面用 CSS 加载的字体，Inter 在 Worker 里再加载一次。
- 改画布尺寸会清空画布：Worker 收到尺寸变化先记下，到这块画布重画的那一刻才改，清空与重画在同一帧里。
- **GPU**（热力图这类面板）：Worker 里只有一个 three.js 渲染器（图表包的 `GpuStage`），画在一块不显示的画布上，第一次有画家要画
  GPU 层时才建。画家 `env.gpu.draw()` 一层，渲染器画完马上拷进这个面板自己的画布，坐标轴、线、文字接着画在同一块画布上：
  GPU 那层跟文字层一起随面板变，拖分隔条、最大化时不会错开（决策记录 0006）。
  three.js 只进 Worker 的包：主线程入口经任何引用链都摸不到 `@katanaview/chart/gpu`（依赖规则 `app-gpu-in-paint-worker-only`）。

## 面板契约

每个面板只声明 `PanelSpec`：设置字段与分页、列、工具条、图层、对话框、主体组件、给 Agent 的状态。设置对话框、模板九动作、
列与工具条定制、右键菜单、空态和 Agent 接口都由 `kit` 统一提供，面板不各写一套。
