# Changelog

All notable changes to KatanaViewChart, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Until 1.0 the public interface may still change;
breaking changes are marked **Breaking** under *Changed*.

## [Unreleased]

Nothing has been released yet. This entry describes what the engine does today.

### Added

- **Drawing tools: `drawingLayer`.** A primitive that draws TradingView-style drawings (86 tools, with TradingView's
  default styles) and handles placing, previewing, selecting, dragging, deleting, hiding and locking them. Attach it
  with `attachPrimitive`, forward main-pane clicks to `click`, and arm a tool with `setTool`; `drawings()` and
  `setDrawings` read and restore the drawing list, `parseDrawings` checks saved JSON. The drawing model, hit tests and
  scenes come from lightweight-charts-drawing (MIT).
- **A prebuilt ESM package.** The package ships built ESM with type declarations (`dist/`) next to the source, and `three` is now an optional peer dependency that only the `@katanaview/chart/gpu` entry needs.
- **A relative time under the crosshair's time label, and `setNow`.** The time label the crosshair puts on the time
  axis now has a second, smaller line saying how long ago that bar was (or how far ahead), like "5 天 8 小时前",
  "3 个月 2 天前" or "刚刚": the two largest units of years, months, days, hours, minutes and seconds only (a year
  is 365 days, a month 30), and "刚刚" under a minute. `setNow(() => time)` replaces the clock it is measured from (default: the wall clock), so a host that
  replays history can make "now" the replayed moment; `setNow(null)` goes back to the wall clock.
- **`dayBars` option.** Monthly and yearly bars have no fixed length, so `intervalMs: null` could not tell them
  apart from non-time bars, and with a time zone west of UTC their UTC-midnight timestamps were shown as the day
  before with a time of day. `dayBars: true` says the bars are daily or longer: the time axis and crosshair write
  the date only, in UTC, and session breaks and the previous-day close are left out. `formatBarTime` and
  `barTimeParts` take it too. Fixed-length daily and weekly bars need nothing new.
- **Price-line tags can sit against the price axis and carry small blocks.** `tagAlign: 'right'` puts the tag next to
  the right price axis instead of near the left edge, and `chips` adds small blocks to its left: an icon block
  (`icon: 'reverse'`, the up-and-down arrows) or a text block, solid or dashed. A block with `interactive: true` can be
  clicked (the click's `hovered` id is `line id:block key`); a block without it only holds its place and neither
  clicks nor drags the line. The tag leaves room for the chart's "+" button, and fill-marker labels stay inside the
  pane and move out from under a price-line tag instead of being covered by it.
- **`studyLabels` and `colors.highLow`.** `studyLabels: { name, value }` decides what the price axis writes for an
  indicator: `value` (on by default, as before) is each line's latest value, `name` is the indicator's short name,
  to the left of the value when both are on and as a label of its own when only `name` is on (the axis widens to
  fit it; an indicator with several lines adds the line's title, "MACD 柱"). With both off no indicator label is
  drawn. `colors.highLow` colours the high and low lines and labels with one colour; `null` (default) keeps the up
  colour for the high and the down colour for the low.
- **`lastPrice.format: 'priceAndPercent'`.** The last-price label can now write the price and, on a second line, the
  change from the first visible bar's close to the last price (`PriceScale.percentFromBase`), whatever the price
  axis mode; the axis widens to fit it. It replaces the old `'price'` value (always the price), so `format` is now
  `'scale' | 'priceAndPercent'`.
- **A name-only last-price label.** When `lastPrice.label` is `off` or `line` but `lastPrice.name` is set, the engine
  draws a label that carries only the name on the last-price row, in the colour and place of the last-price label with
  no price and no countdown, and the price axis widens to fit it. With the label on, the name still sits on the label
  as before.
- **18 date formats.** `timeFormat.dateFormat` takes the 18 formats of TradingView's Date format list (`DATE_FORMAT_IDS`,
  for example `q-yy` for Q3 '97, `d-mon-yy` for 29 9月 '97, `dd/mm/yyyy`) and `formatDate` writes them. The default is
  `yyyy-mm-dd`.

- **Line break, Kagi and Point & figure charts.** `tradeBars` accepts three more rules, `{ type: 'lineBreak', lines, ms }`,
  `{ type: 'kagi', ticks }` and `{ type: 'pointFigure', ticks, reversal }`, which build the price-only bars of
  TradingView from the trade prints (Kagi and Point & figure use every print's price as the close; Line break uses the
  close of each `ms`-long time bar, with the unfinished bar drawn as a projected line). The new series types `lineBreak`, `kagi` and
  `pointFigure` draw them: Line break as adjoining blocks, Kagi as vertical lines joined by horizontal ones (thick yang and
  thin yin segments, switching where price breaks the previous shoulder or waist), Point & figure as columns of X and O, one letter per box. A Point & figure bar carries its
  box height in the new optional `Bar.box`, and a Kagi bar carries `yang` and `turn`. Like every trade-built bar they break at each UTC day.
- **Previous close, session breaks, time formats and a named last-price label.** New options `prevClose` (a dashed
  line and an axis tag titled "昨收", cut at UTC midnight), `sessionBreaks` (vertical lines at each UTC day boundary
  on intraday charts, in every pane), `timeFormat` (date format, weekday, 12 or 24 hours, used by the crosshair,
  the data window and the axis ticks), and `lastPrice.format` and `lastPrice.name` for the last-price label.
  `previousDayClose` and `dayBreakIndices` are exported for hosts that want the same numbers.
- **Countdown on a shortened last bar.** The last-price countdown now counts to when the bar really closes: an
  intraday interval that does not divide a day (7 minutes) has a shorter last bar before UTC midnight, and the
  countdown stops at midnight instead of running a full interval. `barEndTime(start, intervalMs)` is exported for
  hosts that want the same time.
- **Fill arrows.** `chart.setFillMarkers(markers)` draws TradingView-style execution marks: an upward arrow
  below the fill price for a buy and a downward arrow above it for a sell, with a short text beside it such as
  the quantity and price. A mark sits on the bar the fill time falls in and is left out when that bar is not
  visible; several fills on one bar and side stack their text instead of overlapping. Buys use the chart's up
  colour and sells its down colour.
- **Order and position lines with a tag and a close button.** A price line made with `tag: true` draws a
  TradingView-style tag on the line — the title, a second segment such as the quantity or the floating profit
  (`body`, coloured with `bodyColor`) and, with `closable`, a ✕. Clicking the ✕ reports the hit id
  `<line id>:close` in the click event's `hovered`, so a host can cancel an order or close a position.
  `draggable: 'out'` makes the line itself stay where it is and only report the price the pointer is dragged to
  through `subscribeDrag`, after TradingView's way of dragging a take-profit or stop-loss out of a position line.
  `chart.hitAt(x, y)` says which line or ✕ is under a point, for a host that opens its own right-click menu.
- **Reading and setting the visible price range.** `visiblePriceRange()` returns the low and high the
  main price axis shows, `setVisiblePriceRange({ low, high })` puts a range on it and switches the axis
  to manual, and `subscribeVisiblePriceRange` reports each change. A change caused by
  `setVisiblePriceRange` is not reported back, so two charts can mirror each other's price axis without
  echoing.
- **Hidden chart style.** `seriesType: 'hidden'` draws no price for the main series, after ATAS's
  Hidden: indicators, the last-price line and label and the volume bars stay, the maximum and
  minimum labels are left out, and the price axis still fits the bars' highs and lows rather than only
  their closes.
- **More price scale options.** `priceScale.mode: 'indexed'` draws the scale as TradingView's "Indexed to
  100": the first visible close is 100 and later values are 100 plus their percentage change from it,
  written as plain numbers; series added on the main scale are indexed from their own first visible value,
  so symbols start from the same 100. `priceScale.side` puts the main price axis on the left or the
  right, and a series' `priceScaleId` of `'left'` or `'right'` now names a side: the series on the main
  axis's side share it and the ones on the other side get their own axis. `priceScale.lockRatio` locks
  the price-to-bar ratio — zooming the time axis stretches or squeezes the price range so the
  chart keeps its shape, dragging the price axis changes the locked ratio, and a double-click re-fits
  and locks again. `priceScale.mainOnly` keeps the range to the main series' bars, ignoring overlay
  indicators, compared symbols and primitives. `chart.regionAt(x, y)` says whether a point is on the plot,
  a price axis (which side, which pane, main or second axis), the time axis, a separator or the corner,
  so a host can open a price-axis menu of its own.
- **Dot and arrow cursors, and a crosshair that snaps to prices.** `crosshair.mode` now picks the
  cursor as TradingView's Cursors do: `normal` is the crosshair with a crosshair pointer, `dot` makes
  the mouse pointer a small dot and draws no crosshair lines, and `hidden` draws no crosshair lines
  and leaves the plain system arrow. The pointer changes at once when the option does, even while
  the mouse rests on the chart. The new `crosshair.snap` option (`off` / `weak` / `strong`) works like
  TradingView's magnet: the crosshair's horizontal line sticks to the open, high, low or close of the
  bar under the pointer, with `weak` only when the pointer is within 10px of one and `strong` always
  to the nearest. Line and area styles snap to the close only. The price label and the crosshair
  events report the snapped price; a crosshair placed with `setCrosshair` is never snapped.
- **Navigation and pane buttons.** The new `buttons.navigation` and `buttons.pane` options (`always`
  / `hover` / `hidden`, `hover` by default) show TradingView's chart buttons inside the chart:
  zoom out, zoom in, scroll left, scroll right and reset at the bottom, and move up, move down,
  collapse and maximise in the corner of every indicator pane (on hover, only the pane under the
  pointer shows them; the navigation buttons also appear while you touch the chart, fading out about three
  seconds after you lift your finger, and while the keyboard focus is on it). They are real DOM buttons, so keyboards and screen readers reach them, and
  they take the chart's colours.
- **Collapsing, maximising and reordering panes.** `setPaneLayout({ collapsed, maximized })` shrinks
  indicator panes to a thin strip (`COLLAPSED_HEIGHT`) or maximises one while the others, the main
  pane included, become strips; `movePane(id, delta)` swaps a pane with its neighbour; `panes()`
  reports `collapsed` and `maximized` for each pane. Clicking a button changes the chart at once and
  `subscribePaneChanges` tells the host what to save; the host puts the saved state back with
  `setStudies` and `setPaneLayout`, which change nothing when it already matches.
- **Indicator values for export.** `chart.studyData()` returns, for every visible indicator, the raw value of each of its
  lines on every bar the chart holds, aligned to the main series and `null` where there is none. Lines that an
  indicator shifts (Ichimoku's lagging span and leading spans) line up with the bar they are drawn on, exactly as the
  legend reads them, and large numbers are not abbreviated the way the legend abbreviates them in a sub-pane. A host
  uses it, with `mainSeries().bars()`, to write the chart's data to a file.
- **`formatBarTime()` writes a bar's time the way the crosshair label does.** Given a bar's time and
  the chart's `timeZone` and `intervalMs` options, it returns the date alone on daily charts and
  above, date and minutes on intraday charts, and seconds too when the interval is under a minute or
  the bars are not time-based. Hosts that show the crosshair bar's time outside the chart, such as a
  data window, use it so the two never disagree. `barTimeParts()` returns the same text split into
  `date` and `clock` (no clock on daily charts and above), for hosts that put the two on separate rows.
- **Style options for line charts, the last-price line and crosshair labels.** After TradingView's
  Chart settings and ATAS's Visual settings: `colors.lineSeries` and `lineWidth` restyle the line,
  line-with-markers, step and area charts (the line, the markers, the area fill and the pulse on the
  latest point). `colors.lineSeries` follows `colors.line` until set, so the point of control of
  footprint and TPO charts keeps its colour. `colors.lastPrice` and `lastPrice.lineStyle` (solid,
  dashed or dotted) restyle the last-price line and its label on the price axis, following the colour
  of the latest candle until set. `colors.crosshairAxisLabel` and `colors.crosshairAxisLabelText`
  colour the crosshair's labels on the price and time axes, following `colors.crosshairLabel` and
  `colors.crosshairLabelText` until set; those two still colour the extreme-value labels, the
  momentum arrow and the tables. The grid's colour and opacity were already `colors.grid`. With none
  of them set the chart is drawn exactly as before.
- **Canvas appearance options.** After TradingView's Chart settings → Canvas: `crosshair.width` (1–4
  CSS pixels) and `crosshair.style` (solid, dashed or dotted) restyle the crosshair, whose colour and
  opacity are `colors.crosshair`; `colors.paneSeparator` colours the lines between panes and
  `colors.axisText` the price and time axis labels, each following `colors.axisLine` or `colors.text`
  until set; and `watermark` writes a line of text, such as the symbol and interval, in the middle of
  the main pane behind the grid and candles (`colors.watermark` sets its colour and opacity). The
  engine does not know the symbol, so the host supplies the text. With none of them set the chart
  is drawn exactly as before.
- **Bid and ask lines and labels.** The new `bidAsk` option (`off` / `label` / `line` / `both`, off by
  default) draws the best bid and best ask as two dashed lines with named labels on the price axis,
  as TradingView's Bid and Ask lines and labels do; lines and labels switch on separately, and the
  `colors.bid` and `colors.ask` options set their colours. Prices come from `chart.setBidAsk()`, or
  `attachBidAsk()` follows a data source's live order book for you: the lines move with every quote,
  disappear while the book is disconnected and come back when its full snapshot arrives. A side with
  no price is simply not drawn — the last price never stands in for it.
- **Footprint chart style.** `seriesType: 'footprint'` draws each bar as a column of price
  rows, after ATAS's footprint: all ten of its contents (bid × ask in three layouts, volume,
  trades, volume with trades or delta, delta aligned right or centred, or nothing), its seven
  display modes (full rows, bid/ask, volume, trades and delta profiles, a bid/ask ladder and a
  positive/negative delta profile) and its nine colour schemes (delta, solid, volume, trades and
  bid/ask proportions, heat maps by volume, trades or delta, or none). A second footprint can be
  drawn over the first, as ATAS's additional footprint. Diagonal
  imbalances (150% by default, with minimum volume, minimum difference and ignore-zero options)
  are written in the up or down colour, the row with the most volume is outlined, and a bar on the
  left marks the 70% value area. Rows merge several price ticks automatically so they stay at
  least 16px tall, or by a fixed count. When bars get too narrow for numbers only the coloured
  cells remain, and narrower still the chart draws candles. Finished bars are kept as images, so
  scrolling a dense footprint stays smooth; bars without per-price data are drawn as candles.
- **Order-flow marks on the price chart.** Stacked Imbalance, Unfinished Auction and Exhaustion
  follow ATAS's open-source indicators and draw on the main chart: lines from the bar that
  produced them, running a set number of bars or until price returns, and highlighted price cells
  that line up with footprint rows. Delta can also put divergence dots above or below the price
  bars. Studies can draw such marks on the main chart from any pane (`marks`: lines, cells, dots
  and bar colours), and `compute` receives the chart's tick size (`env.tick`). Highlighted cells
  appear on footprint rows only, as ATAS draws its price selections on clusters.
- **Order Flow chart type.** `seriesType: 'orderFlow'` draws one bar per trade after ATAS's Order
  Flow indicator: a dot at the trade's first price coloured by side, a line joining the trades, and
  a circle (or square) labelled with the size for trades at `orderFlow.minVolume` or above (by
  default five times the average size on screen). `tradeBars` builds one bar per trade with
  `{ type: 'trades', merge }`, merging trades of the same millisecond and side when asked, and
  `trim(keep)` drops the oldest bars.
- **TPO chart type.** `seriesType: 'tpo'` draws one TPO profile per UTC day, week or month after
  TradingView's TPO chart: one letter per bar (A–Z, then a–z, counted by time from the period start)
  on every row between the bar's low and high, packed from the period's first bar or, with
  `tpo.split`, written on its own bar. The point of control and the 70% value area follow ATAS's TPO
  rules; letters outside the value area are faded, a line marks the point of control and a bar at
  the left the initial balance. Rows follow the footprint's tick size and automatic row height;
  letters turn into blocks when there is no room. Options live under `tpo`.
- **Volume profiles.** `volume-profile-visible` (after TradingView's Visible Range Volume Profile)
  sums the bars on screen into one profile drawn at the right edge, recomputed as the visible range
  changes; `volume-profile-tpo` (after ATAS's Volume profile in Profile mode) draws one profile per
  UTC day, minute-to-hour period, week or month from the period's first bar. Both default to 24 rows
  (or a set number of ticks per row) of buy and sell volume (or total, delta or trades), a 70% value
  area computed as in ATAS and a red point-of-control line; value area lines and lines extended to the
  right edge are optional. Profiles are drawn under the price bars. Studies can ask to be computed on
  the visible bars (`range: 'visible'`, `env.visible`) and draw profiles (`marks.profiles`).
- **Imbalance Ratio, Maximum Levels and Speed of Tape.** Three more studies after ATAS's
  open-source indicators. `imbalance-ratio` highlights cells where one side outweighs the diagonal
  other side four times and puts a box two rows below each bar with positive delta (above each bar
  with negative delta) counting buy and sell imbalances. `maximum-levels` finds the level with the
  most volume (or bid, ask, positive or negative delta, or trades) today, yesterday, this or last
  week or month, or across all loaded bars, and draws a 300-pixel line at the chart's right edge
  with its price on the axis. `speed-of-tape` plots the trades (or volume, buys, sells or delta) of
  the last 15 seconds against a moving filter line; faster bars turn yellow, paint their price bar
  and draw a signal line at the bar's middle. Marks gain lines anchored to the right edge with axis
  labels (`edges`) and solid boxes with text that shrinks to fit, drawn on any chart type and
  shifted by whole rows (`boxes`); highlighted cells are painted under the footprint's numbers.
- **Order-flow studies after ATAS.** Delta, cumulative delta (CVD) and Bid Ask now follow ATAS's
  open-source indicators and read buyer- and seller-initiated volume price by price. Delta draws
  candles from zero to the bar's delta with the highest and lowest running delta as wicks, or a
  high-low histogram, a plain histogram or OHLC bars; it can show absolute values, filter by bar
  direction, delta sign or a minimum size, paint divergent bars orange and mark absorption on long
  wicks. CVD draws candles that open at the previous close, restarts each session (UTC day, a
  chosen hour, or never) and can also be a histogram or a line coloured by sign. New studies: Ask/Bid
  Volume Difference Bars and Volume Per Trade. Studies can draw candles and OHLC bars
  (`kind: 'candles' | 'bars'` with `ohlc`), colour each line segment, and hide display options from
  the legend (`legend: false`). **Breaking:** `needs: 'buyVolume'` is replaced by `needs: 'trades'`,
  and readouts report `missing: 'trades'`.
- **Cluster statistics.** The `cluster-statistics` study draws a table under the chart, after
  ATAS's Cluster Statistics: one column per bar and up to sixteen rows — ask, bid, delta,
  delta/volume, session delta, session delta/volume, max and min delta, delta change, volume,
  volume per second, session volume, trades, height, time and duration — with delta, session
  delta and volume shown by default. Each cell is shaded in the buy, sell or neutral colour by its
  size, reaching full colour at 60% of the row's largest value, measured over all bars or only the
  visible ones. Session values restart each UTC day, at a chosen hour, or never. Numbers appear
  once a column is 30px wide; on narrower columns pointing at a cell shows its value. Row names can
  be hidden until the pointer is over the table, and dragged up or down to reorder the rows; the
  chart then reports the new order through `subscribeStudyInputs` so the host can save it as the
  study's `rowOrder` input. Studies can now output a table
  (`StudyOutput.table`), take choice inputs (`type: 'enum'`), and say they need bars built from
  trades (`needs: 'trades'`); bars built from trades carry the time of their last trade
  (`lastTime`).
- **Bars built from trades.** `tradeBars` turns a stream of trades into time bars or any of six
  non-time bar types, after ATAS: Tick, Volume, Delta, Range, Renko (with wicks) and Reversal
  (probe and value). `progress()` says how far the forming bar is from closing, after ATAS's Bar
  Timer, and `lastPrice.note` puts any such text under the last-price label in place of the
  countdown. Every bar also carries the volume at each price it traded, split into buyer-
  and seller-initiated, and the highest and lowest running delta inside the bar, so footprints,
  cluster statistics and delta studies can all read the same numbers. The per-price rows are packed
  into one flat number array per bar (`PRICE_VOLUME` gives the layout, `priceVolumeRows` unpacks
  them), so a day of bars can be handed from a worker to the page without stalling it. Bars restart at the start of
  each UTC day, so a day's bars are the same however many days you load or whether you build them
  from history or live. Several bars can open in the same millisecond; the main series'
  `update(bar, 'append')` adds a new bar and `update(bar, 'replace')` changes the last one, and the chart keeps bars that
  share a time as separate bars. Without a fixed interval (`intervalMs: null`), the crosshair time
  shows seconds.
- **Draggable price lines.** Price lines created with `draggable: true` can be dragged up and down
  to change their price, as with order and alert lines in TradingView: the line and its price label
  follow the pointer and snap to the chart's price precision, the chart does not pan while you drag,
  and Escape puts the line back. `subscribeDrag` reports each step, with the new price when you
  let go. Primitives can be made draggable the same way by returning a `drag` handler from
  `hitTest`.
- **Order-book heatmap layer.** A GPU layer that draws resting liquidity over time as a heat map
  with trade bubbles on top, for building ATAS-style heatmaps. You feed it a time × price grid of
  resting volume (`HeatGrid`) and a colour palette; liquidity below the lower cut-off is left blank
  and everything at or above the upper cut-off takes the hottest colour. Lines you pass in (best bid
  and ask, dashed extensions, grid lines) are drawn over the heat, and bubbles, matte spheres lit
  from the front (after ATAS X) and split into buy and sell slices, are drawn over the lines. All
  heatmaps on a page share one renderer, and each one's picture is copied into its own canvas, so it
  moves and resizes with its panel. Give the scene a camera and the same data is drawn as 3D
  terrain instead: resting volume becomes height, so large orders stand up as walls with vertical
  sides, coloured with the same palette, and trade bubbles float on the terrain above the price
  level they traded at, shaded the same way and smaller in the distance. In 3D, lines you pass by time
  and price level (`paths`, such as best bid and ask) follow the top of the terrain, stepping up and
  down its walls, and the current moment (`now`) is a vertical plane that fades out upwards. Pass a
  `clock` and the current book's walls rise and fall smoothly over about 150 ms as orders change;
  `update` tells you while they are still moving.
  `groundProjector` projects scene points to the screen with the same camera, so hosts can place
  labels over the 3D picture. The GPU part ships as a separate entry (`@katanaview/chart/gpu`), so pages that only draw charts do not
  load three.js.
- **Compare and overlay series.** `chart.addSeries(type, options)` adds another series to the price
  chart as a line, area, candles or OHLC bars, as with lightweight-charts' `addSeries`. Like
  TradingView, the main series sets the time scale: each added bar lands on the main-series bar it
  falls within, several bars landing on one main bar are combined into one, and nothing is shown
  where the main series has no bar. By default a series shares the main price scale and its latest
  value is labelled there in the series colour; give it another `priceScaleId` to put it on its own
  hidden overlay scale. With the price scale in percentage mode, every series on it starts from 0%
  at its first visible value, so instruments can be compared as in TradingView's Compare.
  `barAt(index)` reads a series at a main-series bar for legends, and `remove()` takes it off.
- **Left price scale.** A series added with `priceScaleId: 'left'` gets its own price scale on the
  left of the chart, as when a series is moved to the left scale in TradingView. It scales itself,
  shows ticks and the series' latest value, can be dragged or scrolled to stretch and double-clicked
  to fit again, and shows the crosshair price too. The scale appears only while a series is on it.
  Coordinates (`x` in events and conversions) are measured from the left edge of the plotting area,
  as in lightweight-charts, and `panes()` reports that edge as `left`.
- **A headless chart you drive from code.** `createChart` mounts the chart on a container and
  returns the public API: options, viewport, coordinate conversion, events, studies and
  primitives. Data goes into the main series from `chart.mainSeries()` (`setData`, `prependData`,
  `update`, `bars`), as with a series in lightweight-charts; the time scale follows the main
  series. The host application owns toolbars, legends, settings and instrument search.
- **13 chart styles.** Candles, hollow candles, Heikin-Ashi, OHLC bars, volume-width candles,
  columns, high-low bars, line, line with markers, step line, HLC area, area and baseline.
  Switching style cross-fades the old picture out.
- **Price scales and panes.** Normal, logarithmic and percentage price scales, inverted scales,
  and resizable indicator panes, each with its own price scale.
- **Sharp rendering at any display scaling.** The canvases are sized in device pixels, so text
  and 1px lines stay crisp at 125% or 175%. Candles follow OpenMarket's geometry: pixel-aligned
  bodies and wicks, soft vertical edges, rounded corners on wide bodies.
- **Pan, zoom and motion tuned against OpenMarket.** Inertial drag, eased zoom anchored to the
  latest bar, eased autoscale, a price scale that holds still during gestures, trackpad swipes
  and pinches told apart from mouse wheels, time ticks that stay put while panning, a
  back-to-latest button, and fades for ticks, newly loaded history and price-label colour.
- **19 built-in studies.** SMA, EMA, Bollinger Bands, VWAP, Ichimoku, Parabolic SAR, RSI, MACD,
  stochastic, CCI, MFI, OBV, ADL, ADX, volume, Delta, CVD, bid/ask volume and balance of power.
  Studies that need `buyVolume` report it as missing instead of drawing a guess.
- **A datafeed contract.** `attachDatafeed` loads history into the main series, pages further back as you scroll left,
  merges live bars and reports its status. Given a `series` from `addSeries`, it feeds that series
  instead and loads its history back to the main series' first bar, following along whenever the
  main series pages further back; a failing compare feed reports its own error and leaves the main
  series alone. Bars can also be fetched for a time range. A datafeed
  may additionally provide tick trades (history by time range and a live stream) and a live order
  book that starts with a full snapshot and then sends changed levels; `OrderBook` keeps a book up
  to date from those updates. Each trade can carry the best bid and ask, with their sizes, just
  before and just after it. A datafeed may also serve order book history, sampled at a fixed step
  and grouped into price buckets, the volume traded at each price over a time range, split
  into buys and sells, and liquidations (history by time range and a live stream), each with the
  side of the forced order.
- **Primitives.** One extension point for anything drawn on the chart, with bottom, normal and
  top layers, price-axis labels, autoscale and hit testing. Maxima labels, high/low lines,
  momentum arrows and the line pulse are built-in primitives; price lines are ready-made ones.
  Labels on the price scale take priority: a tick label they would cover is not drawn.
- **Coordinates, ranges and events.** Price, time and logical-index conversion, visible logical
  and time ranges, and click, double-click, crosshair and pane events.
- **A crosshair the host can place.** `setCrosshair({ time, price })` draws a crosshair at a bar's
  time, as a vertical line or with a price line when a price is given, and `setCrosshair(null)`
  removes it. A placed crosshair is the chart's crosshair at once, even with the pointer over the
  chart, and it goes away as soon as the pointer moves over the chart (moving, dragging, the wheel,
  or moving onto an axis): it never waits to reappear when the pointer leaves. Scrolling, zooming,
  loading older history and live updates leave it alone, and it stays on the same bar. Crosshair
  events carry `external` to tell a placed crosshair from the pointer's, and fire again when the
  price under a still pointer changes because the price scale moved. `subscribeVisibleRange` now also fires for movements smaller than a bar, so a host can
  follow a pan or zoom frame by frame.
- **Loading history up to a moment.** `attachDatafeed` now also returns `loadUntil(time)`, which pages
  back until the earliest bar is at or before that time, the datafeed has nothing older, or a bar
  limit is reached, and puts everything it fetched in at once without moving the view.

### Changed

- **Breaking.** The old `dateFormat` values `ymd`, `dmy`, `mdy`, `cn` and `dMonY` are gone; use `yyyy-mm-dd`,
  `dd/mm/yyyy`, `mm/dd/yyyy` and `d-mon-yy` (`cn` has no replacement).
- **Weekday before the date (Breaking).** The crosshair time label and `formatBarTime` / `barTimeParts` write the weekday in front of
  the date (周一 1997-09-29 14:30), as TradingView does; `timeFormat.weekday` still switches it.
