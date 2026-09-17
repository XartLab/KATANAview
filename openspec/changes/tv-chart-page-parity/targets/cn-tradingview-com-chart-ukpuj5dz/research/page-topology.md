# Page topology — cn.tradingview.com/chart/UkpUJ5dZ/（布局名 QWQ）

**采集时间**：2026-09-17 10:51 UTC+8 · **采集方式**：Browser Bridge（bbx）读用户已登录的真实 tab，
DOM 量测 + 全页截图 `../assets/page-1920x855-dark.webp`。
**采集环境**：视口 1920×855，devicePixelRatio 1，`<html class="is-authenticated is-pro theme-dark">`，
`data-theme="dark"`，body 背景 `rgb(46,46,46)`。

## 1. 区域骨架（实测 bounding box）

| 区域 | DOM | 位置 / 尺寸 | 状态 |
|---|---|---|---|
| 顶栏 | `.layout__area--top` | x=52 y=0 · 1868×38 | 开；左侧 52px 让给站点侧边条 |
| 左侧绘图栏 | `.layout__area--left` | x=0 y=39 · **0**×816 | **折叠**（宽度 0，截图左边缘无工具条） |
| 图表区 | `.layout__area--center` | x=0 y=42 · 1546×813 | 单图 |
| 右侧栏 | `.layout__area--right` | x=1550 y=42 · **370**×813 | **开**（约占视口宽 19.3%） |
| 底部面板 | `.layout__area--bottom` | y=855 · 1546×**0** | **关** |

底栏那条 `1天 5天 1个月 3个月 6个月 YTD 1年 5年 全部` + 时区 `UTC+8` + 走秒时钟，是时间轴下的
range footer，不是「底部面板」——底部面板确实是关的。

## 2. 图表与 pane

单图布局（`chartCount = 1`），**3 个 pane** 纵向堆叠，共 19 个 canvas：

| pane | 尺寸 | 内容（据 legend + 截图） |
|---|---|---|
| 1 主图 | 1480×491（y=42） | K 线 + 均线簇 + SMC 标注（BOS / CHoCH / 订单块）+ 水平价位线 + 最高/最低价标签 |
| 2 | 1480×136（y=534） | 半神MACD究极指标[SpeculationLab]（柱 + 双线） |
| 3 | 1480×117（y=671） | Zero Lag MACD Enhanced 1.2 |

价格轴在右，宽 **66px**；主图左上有买卖报价小件（卖出 2,430.36 / 买入 2,430.37 / 价差 0.01 / 数量 2）。

## 3. 品种与周期

- 品种：**ETHUSDT.P** — ETHUSDT Perpetual Swap Contract，交易所 **OKX**，类型 Swap · 加密
- 周期：**8 小时**（顶栏快捷周期里高亮项）
- 图表类型：K 线图（蜡烛）
- 时区：UTC+8

## 4. 同步组

单图布局，无第二张图，**品种/周期/十字线/时间/绘图 同步组在这份布局里不可观测**。
判定：`unknown — 单图，无同步对象`。多图同步要等用户切到多图布局才能采。
