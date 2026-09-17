# Component inventory — cn.tradingview.com/chart/UkpUJ5dZ/（布局名 QWQ）

同一次采集（2026-09-17 10:51 UTC+8，视口 1920×855）。控件顺序按实测 x 坐标升序，非目测。

## 1. 顶栏控件顺序（左 → 右）

| x | 控件 | 备注 |
|---|---|---|
| 4 | 品种 `ETHUSDT.P` | 品种搜索入口 |
| 100 | 品种类型图标 | 无 aria-label |
| 136 | 比较商品 `+` | |
| 183–915 | 周期快捷条：1分 2分 3分 5分 10分 15分 30分 45分 1小时 2小时 3小时 4小时 **8小时(当前)** 12小时 1日 2日 3日 1周 1月 3月 | 20 个周期常驻在顶栏，不是下拉 |
| 949 | 图表周期 ▾ | 更多周期 |
| 982 | K线图 ▾ | 图表类型 |
| 1029 | 指标、衡量标准和策略 | `data-name="open-indicators-dialog"` |
| 1104 | 收藏指标 | `data-name="show-favorite-indicators"` |
| 1128 | 指标模板 | |
| 1175 | 创建警报 | |
| 1250 | K线回放 | |
| 1334 / 1372 | 撤销 / 重做 | 图标按钮，无 aria-label |
| 1410 | 布局设置 | |
| 1448 | 所有更改已保存 | 自动保存状态文本 |
| 1513 | 管理布局（`QWQ` ▾） | 布局名即当前保存布局 |
| 1581 | 快速搜索 | |
| 1619 | 设置 | |
| 1657 | 全屏模式 | |
| 1695 | 生成快照 | |
| 右端 | 交易 / 发表 | 站点级按钮，不属图表壳 |

## 2. 左侧绘图栏

**折叠**（`.layout__area--left` 宽度 0，`leftTools` 查询为空）。该布局不常驻绘图栏。

## 3. 右侧栏（widgetbar，370px）

自上而下开着两块：

1. **自选列表**「红色列表」——12 行：ETHUSDT、BTCUSDT、SOLUSDT、HYPEUSD、XAUUSD、BZUSDT.I、
   INTCUSD、GOOGLU、OPENAIU、NVDAUSD、ANTHRO…，列为 商品 / 最新价 / 涨跌 / 涨跌%；
   顶部有分组色签与 `+`、布局切换、`…`
2. **详情**——ETHUSDT.P 大字报价 2,427.10 USDT +9.72 +0.40%、开市状态、买卖档 `2,427.09×11072`
   / `2,427.10×405862`、当日价格范围 2,412.45–2,445.57、52 周范围 1,503.60–4,754.37，下接新闻流

最右侧 44px 图标条（`data-name` 实测）：`watchlists-button`、`alerts`、`object_tree`、
`copilot-dialog-button`、`screener-dialog-button`、`pine-dialog-button`、`calendar-dialog-button`、
`portfolios-dialog-button`、`fundamental-graphs-dialog-button`、`macro-maps-builder-dialog-button`、
`community-hub-button`、`notifications-button`、`help-button`。

## 4. 指标集（legend 实测，4 个）

| 指标 | 所在 pane | 性质 |
|---|---|---|
| BigBeluga - Smart Money Concepts [1.0.0] | 主图 | Pine 社区脚本 |
| LuxAlgo - Smart Money Concepts | 主图 | Pine 社区脚本 |
| 半神MACD究极指标[SpeculationLab]（BanShen MACD Ultimate） | pane 2 | Pine 社区脚本 |
| Zero Lag MACD Enhanced 1.2 | pane 3 | Pine 社区脚本 |

主图水印署名「BanShen MACD Ultimate by SpeculationLab / 作者：投机实验室」。
主图右下有该脚本自带的信号小表（Indicator / Long / Short：MACD Divergence、VEGAS TUNNEL、Engulfing）。

**四个都是 TradingView 社区 Pine 脚本 → C 类**（见 vendor-capability-matrix.md）。Charting Library
不携带社区脚本库；等价能力只能自研或买授权。这是整页最硬的一条不可直接对齐项。

## 5. 绘图对象

站点在 `window.TradingViewApi` 上暴露了只读 API，`activeChart().getAllShapes()` 直接枚举，无需点开 object_tree：

| id | 类型 |
|---|---|
| `eDKNiP` | `horizontal_line` |
| `8jjpvR` | `horizontal_line` |
| `7w2S5a` | `text` |

即用户手绘只有 **2 条水平价位线 + 1 个文字标注**。截图里那些矩形订单块、BOS/CHoCH 标注、
均线簇、最高价/最低价标签全部是上面四个 Pine 脚本画的，不是手绘对象——对齐时别把它们当绘图工具需求。

同一 API 另外确认：`symbol = OKX:ETHUSDT.P`、`resolution = "480"`（8 小时）、`chartType = 1`（蜡烛）、
`layout = "s"`（单图）、3 个 pane 各挂 1 个价格轴。
