# 可画层

往图上加东西只有一个入口：可画层（`ChartPrimitive`，照 lightweight-charts 的 series / pane primitive 设计）。引擎内置的极值标注、
价格轴最高 / 最低、买一卖一、动量箭头、线类图脉冲也是可画层；绘图工具、委托 / 持仓线、告警线、订单流叠加以后都照此接，不在引擎里硬写。

## 挂上与摘掉

```ts
const detach = chart.attachPrimitive({
  draw(scope) {
    const y = Math.round(scope.y(85_200) * scope.dpr)
    scope.ctx.fillStyle = 'rgba(79,163,255,.15)'
    scope.ctx.fillRect(0, y, scope.width * scope.dpr, 20 * scope.dpr)
  },
})

detach()
```

## 能做的事

| 成员 | 说明 |
|---|---|
| `pane?` | 画在哪一格，默认 `main`。 |
| `layer?` | `bottom`（K 线下面、网格之上）/ `normal`（K 线、指标、现价线之上，默认）/ `top`（上层画布，跟十字线一起重画，给跟着鼠标或一直在动的东西）。 |
| `draw(scope)` | 在窗格里画。 |
| `axisLabels(scope)` | 价格轴上的标签 `{ price, text, title?, background, color? }`，跟别的标签一起让位。 |
| `autoscale(from, to)` | 要求自动缩放把 `{ low, high }` 包进来；`from` / `to` 是可见的整根序号。 |
| `hitTest(x, y)` | 命中时返回 `{ id, cursor?, drag? }`：决定鼠标样式，事件里的 `hovered` 就是这个 id。坐标相对窗格。给了 `drag: { move(x, y), end(), cancel() }` 就能拖：按住挪过 3px 后引擎不再平移图表，把窗格内的指针位置交给 `move`，松手调 `end`，Esc 调 `cancel`。 |
| `animating(now)` | 还在动就返回 true，引擎续下一帧（顶层的只续上层画布）。 |
| `attached(host)` / `detached()` | 挂上时拿到 `host.requestUpdate()`，状态变了用它请求重画。 |

## 画的时候拿到什么（`scope`）

- `ctx`、`dpr`：画布已平移到所在窗格左上角并裁剪在窗格内，单位是**设备像素**。
- `width`、`height`：窗格的 CSS 像素宽高。
- `x(logical)`、`y(price)`、`logicalAt(x)`、`priceAt(y)`：CSS 像素，画的时候乘 `dpr`。
- `column(index)`：第 index 根 K 线中线的设备像素横坐标，要跟 K 线影线对齐的点和线用它。
- `bars`、`visible`、`barSpacing`、`options`、`precision`、`format`、`now`（动画时钟）。
- `legend`：宿主的图例盖在这一格上的矩形（`{ left, top, right, bottom }`，窗格内的 CSS 像素；选项 `legendBox` 给的），没盖到是 `null`；往图上写字的标注别压在它上面。
- `studyShapes()`、`studyBadges()`：主图上可见指标的形状标注（这一帧的外框）与 K 线徽标（`StudyMarks.badges`，文字已换成当前语言），别的格是空数组。

## 内置的 K 线徽标

指标给的 `marks.badges`（第一个用它的是涨跌停标记 `limit-board`）由内置可画层 bar-badges 画，参照 tick-stock-panel 的日 K 涨停 / 炸板标签：

- 每枚徽标贴在第 `index` 根在屏幕上的上沿之上（`above`）或下沿之下（`below`），离 4px（价格轴反转时上沿是低点，徽标仍在 K 线之外）；`rank` 大的先占位置。
- 同一边的文字框横向不相交（隔 3px）才写字，否则退成 6px 的点（柱距更窄时缩到柱距减 1，最小 3px）；`solid` 实底、字用图的底色，`outline` 描边、底用图的底色。
- 文字框比柱宽时会横跨邻根，竖向贴在被横跨的那几根里最靠外的高低点（邻根带点的再让出点）之外，不压影线；离开了自己那根时画一根一像素的引线连回去，被顶出 3 个框高以外就退成点。
- 压到现价线就挪到线外；跟图例、极值标注、指标的形状标注或窗格边相撞时退成点。
- 文字框与点往外 3px 能命中（`mark:badge:<指标 id>:<徽标 id>`，光标变手指），悬停在上层画一块说明牌（`tooltip` 的几行）。

## 规矩

- 可画层自己管自己的状态，自己读 `scope.options` 决定画不画；**不要在 `draw` 里改引擎的状态**。
- 只画在自己的窗格里；不碰 DOM。
- 跟数据有关的东西按价格和逻辑序号算，不要缓存像素坐标跨帧用（缩放、平移、换缩放比时都会变）。

## 价格线

价格线是现成的可画层：

```ts
const line = chart.createPriceLine({ price: 85_000, color: '#4fa3ff', lineStyle: 'dashed', title: '委托', id: 'order-1' })
line.applyOptions({ price: 85_100 })
line.remove()
```

线型 `solid` / `dashed` / `dotted`；给了 `id` 的线上下 4px 内能命中（鼠标变手形，单击事件的 `hovered` 是这个 id）。

开了 `draggable`（要给 `id`）的线能上下拖着改价，照 TradingView 的委托线、告警线：拖的时候线和价格标签跟着走，
价格按图的精度取整；松手才算数，Esc 放回原处。宿主在 `end` 时把新价存下来：

```ts
const alert = chart.createPriceLine({ price: 86_000, color: '#ff6a1f', title: '告警', id: 'alert-1', draggable: true })
const stop = alert.subscribeDrag(({ phase, price }) => { if (phase === 'end') saveAlertPrice(price) })
```

`phase` 是 `start`（开始挪）、`move`（每一步）、`end`（松手，新价）、`cancel`（放回原处，原来的价）。

### 标签条与往外拖

委托线、持仓线在线上带一块标签条（照 TradingView）：`tag: true` 画，`title` 是名字（线的颜色做底），`body` 是第二段字（数量、浮动盈亏，字色 `bodyColor`），
`closable: true` 在末尾加一个 ✕。点 ✕ 时命中的 id 是 `线的 id:close`，单击事件的 `hovered` 带着它，宿主据此撤单或平仓；标签条的其余部分按线算（能拖就能拖）。
`tagAlign: 'right'` 让标签条贴着右侧价格轴（离窗格右边 36px（给价格轴边上的「+」留位置），默认 `'left'` 离左边 44px，持仓线用）；`chips` 在标签条左边加小块：`{ key, text 或 icon: 'reverse', color, dashed?, interactive? }`，
`interactive` 的块点中时命中的 id 是 `线的 id:块的 key`，不 interactive 的只占位，点不中也拖不动线。
`tagOffset` 让标签条离它贴着的那一边再挪开若干 CSS 像素（照 ATAS Position › Offset）；`tagBackground` 是第二段的底色（默认图的背景色）；
`tagClickable: true` 时点名字块或第二段命中 `线的 id:tag`（宿主拿它切换盈亏单位），按住拖动照旧拖线。
`chart.hitAt(x, y)` 返回某个点下命中的 id，宿主自己的右键菜单用它认出点的是哪条线。

`draggable: 'out'` 是线自己不动、只把拖到的价报出来（`start` 带线的价，`move` / `end` 带拖到的价，`cancel` 带线的价），
照 TradingView 把止盈止损从持仓线上拖出来：宿主在 `end` 时按拖到的价在入场价的哪一边，决定是止盈还是止损。

```ts
const position = chart.createPriceLine({
  price: 85_000, color: '#4fa3ff', title: '多头', body: '+12.3', id: 'position', tag: true, closable: true, draggable: 'out',
})
position.subscribeDrag(({ phase, price }) => { if (phase === 'end') placeProtection(price) })
```
