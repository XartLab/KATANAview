# 交互

指针、滚轮与触控板的规则。输入处理在 `src/view/interaction.ts`，滚轮换算在 `src/view/wheel.ts`。

- **拖图**：平移；竖向拖过 6px 转为手动价格轴并跟手移动。
- **滚轮与触控板**（照 OpenMarket，`src/view/wheel.ts`）：
  - 有横向增量且竖向不到 5px：触控板横滑（或 Shift + 滚轮），平移；
  - 带 `ctrlKey` 但没真按 Ctrl 键：触控板捏合，`25 × deltaY × 0.001`，不封顶；
  - 其余：鼠标滚轮或触控板竖滑，缩放，`deltaY × 2e-4`，Windows 上增量乘 3，单次封顶 10%；
  - 增量超过 500 压成 `200 + ln`；行模式按 16px 一行；亚像素尾巴攒够 1 再算，150ms 没新增量或换向就重攒。
- **手势中价格轴走包络**（拖动、甩、触控板横滑及其后 200ms、缩放动画、补间）：价格出界才往外扩并多留 8%，
  包络宽过目标 1.6 倍才收；手势结束后平滑回到贴合。
- **价格轴**：拖动拉伸、滚轮拉伸（转手动），双击回自动；副价格轴一样（只有主图那一段，下面几格的那一边是空的）。锁着价格与 K 线比例时，
  拉伸改的是被锁的比例，双击重新贴合再锁。
  **时间轴**：拖动缩放，双击复位时间坐标（`resetTimeScale`，价格轴不动）。**分隔线**：拖动调窗格高度，双击复位。
- **时间刻度**照 TradingView / lightweight-charts：每根按跨过的时间边界分级（年 > 月 > 日 > 整点 > 分钟 > 秒），
  对整段数据定义：从高级别到低级别、同级从左到右挑，两个刻度至少隔 90px；实际只算可见范围加两边各一个可见宽度（两头取「锚」：级别严格高于左右隔几根以内所有柱的那根，一定被挑中并把两边隔开，所以结果与对整段算的逐根相同，#1407）；平移只取可见段，缩放到「至少隔几根」变了才重挑。
- **回到最新**照 TradingView：最新一根滚出视野时主图右下角淡入圆形按钮（离价格轴、时间轴各 12px），点了平滑滚回。
- **导航按钮与窗格按钮**（照 TradingView 的 Canvas › Buttons，`src/view/nav-buttons.ts`、`pane-buttons.ts`，图形与成组的底在 `button-kit.ts`）：
  按钮是图表根元素里的 DOM，不是画布，键盘、读屏、测试都认得；颜色走 `ChartColors`。选项 `buttons.navigation` / `buttons.pane` 定显示：
  `always`、`hover`、`hidden`（不在 DOM 里）。`hover` 时导航按钮在「人在图上」时出现：指针进了图根元素（按钮也是根元素的子节点，指到按钮上不算离开）、手指按下（触屏没有悬停，抬起后再留 `TOUCH_HOLD_MS` = 3 秒才淡出）、
  或键盘焦点在图上（焦点在根元素里，或在包着根元素的可聚焦元素上，且是键盘引起的 `:focus-visible`；点按钮点出来的焦点不算，不然点一下就再也不收起），逻辑在 `src/view/engagement.ts`；窗格按钮只出现指针所在那一格的；
  指针移到按钮上时十字线藏起。按钮盖在画布上，看得见的导航按钮组与「回到最新」的矩形每帧经 `Frame.covers` 交给可画层（按常量算，不读 DOM），上层画布的悬停牌据此躲开，不被按钮盖住。导航按钮：缩小 / 放大一次 1.25 倍（跟键盘 Ctrl + ↑ / ↓ 一样）、向左 / 右滚可见宽度的四分之一（补间，连点接着上一次的目标滚）、
  重置（同 `resetView`）。窗格按钮：上移 / 下移（跟相邻的副图换位）、折叠 / 展开、最大化 / 还原；首格不能上移，末格不能下移。
  点按钮时图先改、再发 `PaneChange` 给宿主存；折叠的细条两边的分隔线拖不动，细条上的价格轴不响应。
- **单击 / 双击**：拖过 3px 的松手不算单击；坐标轴上不发事件。**中键**点一下发 `subscribeMiddleClick`（松手时的 auxclick，同样 3px 容差、坐标轴上不发），中键不拖图表。
- **拖可画层**（照 TradingView 拖委托线、告警线）：按在命中结果带 `drag` 的可画层上（如开了 `draggable` 的价格线），
  挪过 3px 才算拖，这时不平移图表，指针的位置交给它（限在窗格里）；松手调 `end`，Esc 或指针被打断调 `cancel`。没挪过算单击。
  价格线标签条上开了 `draggable` 的小块是**把手**（照 TradingView 新版从持仓标签条上拖出 TP / SL）：线不动，拖动事件带 `handle`；
  给了 `step`（最小价位）的线，拖到的价吸附到它的整数倍。拖的时候 1:1 跟手，不走动画。
  标签条上下的虚线小块（`ghosts`）同样是把手，悬停才露、才命中。药丸样式（`tagStyle: 'pill'`）的价格线：悬停的命中变了（`hoverChanged`，id 是线的或以 `线 id:` 开头）就露出握把与 ⊖；
  ⊖ 命中 `线 id:close`，左边的圆钮（`buttons`）命中 `线 id:key`。圆钮收起时指针还在线上，⊖ 等指针离开一次才露、才命中（⊖ 与 ⟲ 同一个位置）。
  悬停或拖着的药丸经 `crosshairGaps` 报它占的矩形（含圆钮、⊖），上层画十字线时按奇偶规则挖掉这些矩形，横线竖线都不穿过药丸（照 TradingView）。
- **光标**（照 TradingView 的 Cursors，2026-10-10 读自帮助中心 "Drawing tools available on TradingView"）：绘图区里的鼠标指针由
  `crosshair.mode` 定（`src/view/cursors.ts`）。`normal` 是十字线，指针是十字；`hidden` 是帮助中心说的 "The classic arrow without a crosshair"，
  系统箭头；`dot` 是一张 11×11 的 SVG 图片指针（直径 7px 的圆，1.5px 的边，热点在正中，填色取 `colors.crosshairLabelText`、边取
  `colors.crosshairLabel`，随主题走）。圆点用 CSS 图片指针而不画在画布上：指针本身就是点，没有画布晚一帧的拖尾。
  三种都不影响其余区域：命中的可画层用它自己的指针，拖图是抓手，价格轴、时间轴、分隔线照旧；选项改了（`optionsChanged`），
  鼠标停着不动也马上换（`Interaction.refreshCursor`）。`dot`、`hidden`、`eraser` 不画十字线，十字线事件（图例读数）照常发。
- **十字线吸附**（`crosshair.snap`，取价在 `src/model/crosshair-snap.ts`，应用在 `chart-view.ts` 的 `snapped`）：只在画着十字线（`normal`）、
  指针在主图里时吸；横线挪到指针所在那根柱的开高低收之一，竖线仍在柱的正中。候选价全换成像素、按离指针的像素距离取最近的
  （照 lightweight-charts 5.2.1 的 `Magnet` / `MagnetOHLC`，2026-10-10 读自它的 `src/model/magnet.ts`）；画着开高低收的图型候选是四个价，
  高低柱是高低，`hlcArea` 是高低收，线与面积只有收盘价（吸到看不见的价没有意义）。`weak` 只在最近的候选离指针不到 10px 时吸，`strong` 一律吸
  （弱 / 强的分法照 TradingView 的磁吸："Strong magnet" 无论多远，"Weak magnet" 靠近才吸，2026-10-10 读自帮助中心
  "Drawing points don't snap to OHLC values correctly"；那页没给距离，10px 是我们自己定的，常量 `WEAK_SNAP_PX`，不可调）。画图的点的弱磁吸另有范围，默认 50px，由绘图层 `setMagnet(mode, radius?)` 的第二个参数改，不影响十字线。绘图层 `setSnapToIndicators(true)` 后，落点的候选再加上主图叠加指标在那根的值（`PrimitiveScope.overlayValues`），仍按离指针的像素距离取最近的。
  那页讲的是绘图的点，把同一套规则用在十字线上是我们的取舍。吸附在 view 里把十字线的 y 换成吸附后的位置，再交给 `drawOverlay` 与事件，
  所以画出来的横线、价格标签和事件里的 `price`、`y` 是同一个价；存着的仍是指针的 y，价格轴动、最新一根变时每帧按新的位置重算。
  宿主用 `setCrosshair` 摆的不吸，副图里不吸。
