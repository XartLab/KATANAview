# Agent 接口

浏览器里的 `window.katana` 读应用状态、经同一个控制器改面板。Agent 的修改跟界面上的操作走同一条路，并记进 Agent 操作日志。

## 读

| 接口 | 返回 |
|---|---|
| `describe()` | 全部工作区、格子、面板实例及其状态。 |
| `catalog(market?)` | 新小部件目录（按市场裁剪），带菜单路径。 |
| `schema(kind)` | 某类面板能改的东西：设置字段、列、工具条；`built` 表示是否已实装。 |
| `widget(widgetId)` | 某个面板实例。 |
| `watchlists()` | 自选列表（跟账户走，所有工作区共用一份）：id、名字、品种、排序。 |
| `symbolFavorites()` | 收藏的资产（品种搜索里加星的，资产代码如 `BTC`；跟账户走，所有工作区共用一份）。 |
| `alerts()` | 价格告警（跟账户走）与触发记录。 |
| `history()` | Agent 操作日志（这个页面里 Agent 的改动，同时在「日志」面板里；保留行数以日志设置为准）。 |

## 写

| 接口 | 做什么 |
|---|---|
| `addPanel(kind, { workspaceId?, paneId? })` | 在工作区的格子里加一个面板，返回 `widgetId`。 |
| `exec(widgetId, action)` | 对面板执行一个 `PanelAction`（改设置、换品种、联动组、列、工具条、图层、模板），返回 `{ ok, message? }`，并记日志。 |
| `watchlist(action)` | 改自选列表：`create`、`rename`、`duplicate`、`clear`、`delete`、`add`、`remove`、`move`、`sort`。新建与复制的结果带新列表的 `id`；记日志。 |
| `symbolFavorite(action)` | 改品种收藏：`toggle`（`base`）、`set`（`base`、`on`）、`clear`；最多 200 个；记日志。 |
| `alert(action)` | 改价格告警：`create`、`edit`、`stop`、`resume`、`delete`、`clearLog`。新建的结果带新告警的 `id`；记日志。 |

```js
const id = window.katana.addPanel('chart').widgetId
window.katana.exec(id, { type: 'symbol', symbol: 'SIM1USDT.P@sim' })
window.katana.exec(id, { type: 'addLayer', ref: 'rsi' })

const list = window.katana.watchlist({ type: 'create', name: '主力' }).id
window.katana.watchlist({ type: 'add', list, symbols: ['SIM1USDT.P@sim', 'SIM2USDT.P@sim'] })
window.katana.watchlist({ type: 'sort', list, sort: { column: 'change', descending: true } })
```

自选列表最多 50 个、每个最多 250 个品种；最后一个列表删不掉。

```js
window.katana.alert({ type: 'create', symbol: 'SIM1USDT.P@sim', condition: 'above', price: 100000, repeat: 'once', note: '突破' })
```

告警的条件是 `above`（上穿）或 `below`（下穿），`repeat` 是 `once`（触发一次就停）或 `every`（每穿过一次触发一次），
`expiresAt` 是到期的毫秒时间戳。同时生效最多 50 条。判断只在页面开着时做（开着几个标签页时只有一个在判断）。

品种写成 `代码@交易所`，永续代码加 `.P`。开发服务器里的模拟品种：`SIM1USDT.P@sim`、`SIM2USDT.P@sim`、`SIM3USDT@sim`、`SIM4USDT@sim`。
换品种（`symbol`）时认不得的代码返回 `ok: false` 和原因：不是 `代码@交易所`，或者品种目录已经从它的数据源拉到、却没有这个代码。
数据源没连接、目录还没到时不知道有没有，照样换上，连上以后面板显示「无此品种」或正常出数据。`addLayer` 的 `ref` 是图表面板指标目录里的 id（如 `rsi`、`ema`），可以带 `params`（只写与默认值不同的项，
如 `{ type: 'addLayer', ref: 'rsi', params: { length: 21 } }`）。
副图的折叠与先后也走同一个通道：`{ type: 'layer', id, collapsed: true }` 把这个副图收成细条（`false` 展开），`{ type: 'moveLayer', id, to }` 把图层挪到第 `to` 位
（从 0 数，超出夹到头尾；副图的先后就是图层的先后），最大化是设置 `maximizedPane`（图层 id，空是没有）：`{ type: 'set', key: 'maximizedPane', value: id }`。
图上点窗格按钮改的也存成这几项。图下方的导航按钮与副图的窗格按钮的显示方式是设置 `navButtons`、`paneButtons`（`always`、`hover`、`hidden`）。
比较品种也是图表的一个图层：`ref: 'compare'`，`params` 里写品种（`symbol`，必填）、坐标轴（`axis`：`main` 主图价格轴，默认；`new` 新价格坐标轴）、
样式（`style`：`line`、`area`、`candles`、`bars`）、颜色（`color`，`#rrggbb`，不写是默认的蓝色），
如 `{ type: 'addLayer', ref: 'compare', params: { symbol: 'SIM2USDT.P@sim' } }`；要相同百分比坐标轴的效果，另外把 `priceScale` 设成 `percent`（也可以是 `indexed`，以 100 为基准）。
新价格坐标轴放在主价格轴的另一边；主价格轴在哪一边由设置 `priceScaleSide`（`right` 默认、`left`）定，`lockPriceRatio`（锁定价格与 K 线比例，`true` 时不再自动缩放）、
`scalePriceOnly`（只按主图缩放）也在设置里。

## 规矩

- Agent 的输出只能作为带来源的建议，人工接受后才生效；不写成产品承诺或已确认的决定。
- 下单以后也只能经唯一的 Execution Gateway 与全局交易锁，Agent 不另开旁路。
