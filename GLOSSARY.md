# 控制台

控制台（KatanaConsole 应用与行情包 `@katanaview/market`）的词：工作区、面板、连接、Agent 接口。图表引擎的词见
[packages/chart/GLOSSARY.md](packages/chart/GLOSSARY.md)。术语写成「中文词（代码里的名字）」。

## 面板与画图

**面板（panel）**：
工作区格子里的一个部件，只声明自己的 schema 和主体；对它的任何修改都经控制器（`controller.panelAction`）。
_避免_：窗口、widget（说实例 id 时代码里叫 `widgetId`）

**面板宿主（PanelHost）**：
面板跟应用打交道的唯一接口：读个人偏好、切换指标收藏。
_避免_：上下文、环境

**画图 Worker（paint worker）**：
画所有画布面板的那个 Worker；画布用 `transferControlToOffscreen` 整块交给它，行情也在它里面收。

**画家（painter）**：
画图 Worker 里画一个面板的对象，按面板种类建；收输入、画自己的画布。
_避免_：渲染器、renderer

## 热力图

**气泡（bubble）**：
同一聚合窗、同一档的成交合成的一个球，面积跟量成正比，按买卖分扇形。
_避免_：点、dot

**聚合窗（cluster window）**：
多久的成交合成一个气泡；从设置的 Clustering 按画面宽度换算，再取整到一串固定时长。

**买一卖一线（quote line）**：
买一、卖一随时间走的阶梯线，「现在」以后用虚线延伸。
_避免_：BBO 线、价差线

**盘口条（depth bar）**：
贴着价格轴、从右往左伸的当前挂单量条，卖在上、买在下。
_避免_：DOM 条、直方图

**「现在」线 / 「现在」面（now line / now plane）**：
标出当前时刻：2D 是一条竖线，3D 是一块往上渐隐的竖直平面。

**跟随实时（following）**：
时间轴跟着最新数据走、「现在」停在画面 85% 处的状态；拖动、滚轮缩放会离开，「回到实时」或双击回来。
_避免_：自动滚动、live 模式

**视图模式（view mode）**：
热力图画成 2D（时间 × 价格）还是 3D（时间 × 价格 × 挂单量）；两种模式用同一份数据、色板与截断。

**镜头（camera）**：
3D 模式里看地形的位置与方向：拖动旋转、滚轮缩放、右键平移、双击复位并回到实时。图表包里叫 `HeatCamera`。
_避免_：视角、相机（说 three.js 的 PerspectiveCamera 对象本身时才用）

## 行情

**模拟行情（sim market）**：
只在开发与测试构建里有的确定性模拟市场，代码写明是模拟，正式构建里没有。
_避免_：假数据、mock 行情
