# Changelog

All notable changes, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Until 1.0, behaviour, saved formats and the public interface may still
change; breaking changes are marked **Breaking** under *Changed*.

Changes that are merged but not released yet wait as files in [`.changes/unreleased`](https://github.com/XartLab/KatanaConsole/tree/main/.changes/unreleased).

## [0.2.0] - 2026-10-22

### Added

- **Choose the interface language.** Settings › Appearance has a new Language option: System (the default), 简体中文 or English. System follows your browser's language and falls back to Chinese when the browser's language isn't supported. Switching takes effect right away without reloading the page, and every open tab follows. Only a few labels are translated so far; the rest of the interface will follow in later releases.
- **Estimated replay fills are flagged everywhere you trade.** The order ticket and the replay control strip now carry the amber “按 K 线估算” badge when the replay has no trades and fills are estimated from bars, so you can tell at a glance how much to trust a replay trade.
- **The replay date picker knows what history exists.** Choosing a replay start by date now limits the calendar to the range the data source has, says from when real trades are available (for example the last 48 hours on Binance perpetuals), warns on the spot when an earlier start means estimated fills, and offers a button to jump to the earliest moment with trades.
- **A web edition you run without installing anything.** Each release now carries a web edition for Windows (zip) and Linux (tar.gz): unpack it and run the program inside. It starts the local service and opens the interface in your own browser at http://127.0.0.1:7731 through a one-time sign-in link, also printed in its window. Market data, replay and the trading journal work as in the desktop app; exchange API keys cannot be saved in the web edition yet, so the OKX demo account still needs the desktop app. If you close the browser, run the program again: the copy that is already running opens a fresh sign-in link.
- **Settings › Replay manages the replay history cache.** See how much disk the downloaded exchange history takes, change the cap (default 2 GB; lowering it evicts the least recently read history right away) and clear the cache. Without the local service the page says so instead of showing numbers.

### Changed

- **The trading journal keeps estimated replay fills apart.** Replay trades whose fills were estimated from bars no longer count in the journal by default: a new fill-precision filter switches between real fills, estimated fills and both, and a note next to the tabs says how many estimated round trips are left out. Exporting trades now also honours the source filter.

## [0.1.0] - 2026-10-22

The first release you can download and install.

### Added

- **Installers for Windows and Linux.** Each release on GitHub carries a Windows installer and a Linux AppImage. The
  Windows installer lets you choose where to install and installs for your account only; the AppImage runs directly
  once marked executable. Both start the local service on their own, so market data works as soon as the window opens.
  The installers are not signed yet, so Windows SmartScreen warns on first run; there is no macOS build and no
  automatic update yet.
- **Switch to the Graphite theme.** Settings › Appearance now offers a second theme next to the default Console: a pure
- **A consistent type scale, font roles and spacing across the whole app.** Every text size now comes from one
  nine-step scale (dense tables and toolbars at 11-12 px in a slightly heavier weight, as on OpenMarket; settings,
  forms, dialogs and menus at Apple's 13 px; LCD readouts and dot labels keep their own steps), every font has one job,
  and padding and gaps sit on a single 4 px grid. The left edge of the top bar, tab strip, toolbars, panel headers and
  panel content now lines up on one vertical line, and the Graphite watchlist lines up with it too. Some table cells
  (watchlist, data tables, logs, alerts) are now medium weight instead of regular, and a few paddings moved by a pixel
  or two to land on the grid.

- **Switch to the Graphite theme.** Menu › Appearance now offers a second theme next to the default Console: a pure
  neutral-gray, much deeper black with a terracotta accent, clearer layering between the window, panels and floating
  layers, and frosted-glass menus, dropdowns, dialogs, the top bar and panel headers (the chart canvas, tables and
  report cards stay solid). Panels keep their square corners; settings, menus, dialogs and the watchlist borrow Apple's
  typography and spacing (clear type hierarchy, calmer rows, hairline dividers) while dense data such as the order
  book, tape and tables keeps its density. Switching changes colors only, so layouts stay put and charts do not
  reload. A Reduce transparency switch turns the glass into solid surfaces, and so does the system's own
  reduce-transparency setting. The choice follows your account across workspaces and tabs. Console looks exactly as before.

- **Time since a bar, under the crosshair's time label.** Hover a bar and the time label on the time axis gets a
  second, smaller line saying how long ago that bar opened, like "5 天 8 小时前", "3 个月 2 天前" or "4 年 11 个月前": only the two
  largest units (years, months, days, hours, minutes, seconds) are written, and anything under a minute reads "刚刚". While a chart is replaying, "now" is the replay
  moment, not the real clock, so a bar from the replay's start never reads as years ago.
- **The chart's top toolbar is grouped by purpose and shows a live price header.** Related buttons sit together
  with thin separators (symbol, interval and chart type, price, drawing and indicators, view and objects,
  trading). After the chart type you now see the last price with its 24-hour change, followed by compact
  label-over-value blocks for 24H volume, 24H turnover (in the quote currency, e.g. USDT), open interest and funding
  rate. 24H volume is summed from the bars on the chart itself, so it needs no extra data; when less than a day is
  loaded the label says how many hours it covers, and intervals that cannot be cut into 24 hours (weekly, monthly,
  Renko) leave it out. The big
  price is the close of the last bar on the chart, so it always matches the price axis and the legend; the percentage
  is measured against the 24-hour open. A block only appears when the data source provides it; with no connection or
  no symbol that part of the toolbar takes no space at all. When the panel is narrow, buttons fold into one » menu
  (left of the ⋮, entries in toolbar order with a divider between groups) in order of how often they are used: the price header goes first, then rarely used buttons such as Footprint settings,
  templates and DOM trading, and the interval, chart type, indicators and settings buttons stay longest. The » only
  appears when something is actually folded; the ⋮ menu is the panel menu (Settings, Customise toolbar), which you can
  also open by right-clicking the toolbar.
- **Prices are written one way inside a chart panel.** The header price, the legend, the Buy / Sell buttons and the
  price axis all use the chart's own format (the symbol's decimals, no thousands separator, so 107272.0 everywhere).
  Amounts such as 24H turnover and open interest keep their K / M / B abbreviations with a unit.
- **Intervals are written the TradingView way.** The toolbar, legend and menus now say 5m, 1h, D (and 1M for a month)
  instead of M5, H1, D. The interval button shows just a ▾ when the current interval is already one of your favourites
  and the interval name otherwise, so it is never listed twice.
- **The quantity box sits between the Buy and Sell buttons.** In replay trading the legend's order bar reads
  "Sell · quantity · Buy" with the prices on the buttons when there is one, and only "Sell" / "Buy" when there is not.
  The buttons and the box use the interface font with aligned digits, and only keyboard focus draws an outline.
- **Panel settings now open in a side panel next to the chart instead of a pop-up window.** Click the gear (or
  right-click › Settings…) and the settings dock appears on the right edge of the panel; the chart narrows to make
  room, so you can see every change as you make it. Click the gear again, press Esc or press × to close it, and focus
  goes back to where you were. The title shows just the symbol and interval (`SIM1USDT.P · M5`); below it a drop-down
  switches between the chart and each indicator on it. Tabs that do not fit move whole into a ⌄ menu (the current tab
  is always fully visible), and each row has its name and a one-line grey hint on the left with the control on the
  right. Drag the dock's left edge to resize it (the width is remembered per panel); on a narrow panel the dock floats
  over the chart as a drawer instead. Only one panel's dock is open at a time.
- **Replay real Binance and OKX history.** Bar replay and replay trading now work on Binance and OKX symbols, not
  only on the simulated market: pick a start bar and the chart plays the exchange's real history from there. Only
  bars that had already closed at the replay time are shown; the bar in progress is built from the finer bars that
  closed before that moment, so no later high or low leaks in. Trades are played up to the replay time and replay
  orders fill against them. Trade history has a reach limit set by the exchange: Binance perpetuals only keep the
  last 48 hours and OKX the last 3 months (Binance spot has no limit). Earlier than that the chart still plays, the
  trade panels say why there are no trades, and replay trading estimates fills from the bars instead (see below).
  The order book and 24-hour quotes are not available in replay.
- **Replay trading before the exchange's trade history estimates fills from bars, and says so.** When you start
  replay trading at a point the exchange has no trades for (Binance perpetuals more than 48 hours back, OKX more than
  3 months back), the setup form tells you first, and the account is marked "按 K 线估算" (estimated from bars) in the
  replay trading panel, the results dialog, the list of trades and the paused list. Fills are estimated from bars
  that have already closed: the price is assumed to go open → high → low → close when the open is nearer the high,
  otherwise open → low → high → close; market orders fill at the next bar's open, stop orders at their trigger price
  (or the open when the bar gaps past it), and when a take-profit and a stop-loss are both reached in the same bar
  the stop-loss is taken. The bar that was in progress when you placed an order never fills it. Estimated fills
  never show up in the tape, footprint or other trade panels. A session keeps the way it fills for its whole life.
- **Replaying the same period a second time loads it from disk.** The history that Binance and OKX replay fetches is now
  kept on your computer, in the app's data folder, so replaying the same stretch again does not ask the exchange for it
  again and starts much sooner. Only time periods that have already finished are stored; the cache holds at most 2 GB
  and drops the least recently used history when it is full, and a damaged file is thrown away and fetched again.
- **Real Binance market data, built in and key-free.** The local service now connects to Binance's public
  market data for you: spot and USDⓈ-M perpetual symbols, historical and live candles, tick-by-tick trades, a live
  order book, 24-hour quotes, and for perpetuals the funding rate and open interest. It is read-only: no account, no
  API key, no orders. It is on by default and has a switch in Menu › Connections ("币安"); the app only talks to
  Binance while a panel is actually using it. If the connection drops, the app reconnects on its own with a growing
  delay, fills in the candles and trades you missed, and refetches the order book; the chart's status badge says
  why when Binance cannot be reached (for example a region restriction or a rate limit) and never shows sample
  data. Not available yet, and said so in the panels: bid/ask at the time of each trade, liquidations, order-book
  history and volume by price level.
- **Choose the time zone every time is shown in.** Menu › Settings › Time zone sets one display zone for the whole app:
  your local time (the default), UTC, or any IANA zone such as Asia/Shanghai or America/New_York, listed as "(UTC+8) Shanghai"
  (offset plus city) with a Common group on top and the rest ordered by offset, searchable by city (including the Chinese
  name, such as 纽约), zone name, Chinese zone name or UTC offset. The chart time axis and crosshair, data window, replay readout, logs, the ledger and
  journal tables and the file names of exports all follow it, and a change applies immediately. Each chart can
  override it under Settings › Time axis › Time zone: follow the global zone (the default), the symbol's exchange
  zone, UTC or local. Every place where you type a time (replay start, Go to date, custom ranges, All Prices, adding
  a trade by hand) reads it in the display zone and names that zone next to the input; daylight-saving days are
  handled by the browser's time-zone data. Daily and longer bars are still labelled by trading day, so they do not
  shift with the zone. Session hours and cutting days by exchange calendar come in a following update.
- **A visible expand arrow on the drawing rail's tool groups.** Groups with more than one tool (lines, Fibonacci,
  shapes and so on) used to show only a tiny triangle in the button's corner. Point at one now and an arrow fades in
  at the button's right edge; clicking it opens the group's tools straight away instead of waiting for the hover
  menu. The arrow is also there when you Tab to the button.
- **A read-only OKX demo-trading account.** In Connections you can enter an OKX demo-trading API key, secret and
  passphrase (pick the read-only permission; live keys are refused). The key is stored encrypted on your computer with a
  master key held by the system keychain, it is never shown again, and if the keychain is unavailable the key is not
  saved at all rather than saved in plain text. Once connected you see your balances, positions, open orders and recent
  fills, kept up to date as they change and re-synced after a dropped connection without duplicate or missing fills.
  Three separate lights show market data, the account and whether trading is possible, so a missing key or a lost
  account connection never takes market data down with it. Both net and long/short position modes are supported and the
  account overview shows which one is in use (nothing is ever changed for you); an order placed from somewhere else
  (the OKX website, another program) pops up as an "external order" notice. There is no way to place orders yet.
- **Live OKX market data in the desktop app.** The local service now connects to OKX's public market data, with no API
  key and no account: spot and perpetual instruments with their 24-hour stats, candles (history and live), trades and
  the order book. The order book is checked on every update (sequence numbers and checksum); if a check fails or an
  update is missed, the book is dropped and fetched again instead of being shown wrong. When the connection drops the
  data sources report it as disconnected, and after it comes back the candles and trades missed in between are filled
  in. Funding rates, liquidations and 1-second candles are not included yet. Developers can try the same thing without
  a network against a local fake OKX.
- **A reorganised main menu, a Settings window and an About window.** The menu now follows ATAS X: Connections,
  Workspaces, Learn, a grey info block (version, development or production build, local service status), Alerts,
  Settings, Help and About. **Workspaces** lists every workspace directly (the current one is ticked, click to switch),
  and a small icon at the end of each row opens that workspace in a new window; Workspace management… is the last
  entry. **Alerts** opens the alerts panel in the focused cell. **Settings** opens one window with pages on the left
  and a search box on top: type a word and only the settings whose name or description match stay, with the matching
  pages marked on the left. It has one page for now, Sounds; more pages follow. **Help** has Logs, the help
  documents, what is new and a link to report a problem, and **Learn** has a quick-start link next to the training
  ground. **About** shows the version, copyright, source address and a reminder that nothing here is investment
  advice. Links open in a new tab in the browser and in your system browser in the desktop app.
- **Open several windows, one workspace each.** "New window" in the + menu opens a window on a workspace nobody else
  is using (or a fresh one), and each window edits its own workspace without overwriting the others: layouts made in
  two windows are both still there after a reload. A workspace can only be open in one window at a time; a second
  window that tries gets a notice with a way out (a button for each free workspace, plus a new one) and leaves your
  saved workspaces untouched. In Menu › Workspaces, a workspace open in another window is marked "在其他窗口"
  and cannot be switched to or opened in a new window. Symbol, interval, crosshair and time range changes in a link group now carry across windows.
  The desktop app remembers every open window with the workspace it shows and where it sits, restores them all at
  startup, and puts a window on the main display (sized to fit) when its display is no longer connected. Closing one
  window closes only that window; the app quits when the last one is closed.
- **Try a chart-reading practice game from Menu › Learn › Training ground.** It opens "Quick Read (demo)" in the
  same window: ten questions a round, each one a stretch of chart where you decide whether to enter, how to manage
  a trade you already hold, or when to get out, then watch the price play forward and see how you did against
  computer opponents, with a rating. The prices are synthetic, generated inside the page and labelled as such on every
  screen; it is not real money and never touches your accounts, orders or ledger, and a link takes you back to your
  workspace. Your scores stay in this browser on this device. It is a demo that will be replaced by a proper
  training mode later.
- **The whole project is licensed under AGPL-3.0-only.** The application, the chart engine and the market package share one license with the attribution requirement in `NOTICE`; fonts, icons and third-party dependencies are listed in `THIRD_PARTY_NOTICES.md`.
- **Set risk limits per account and have the app enforce them.** The new Risk Management panel (Tables
  group) lists each account's limits: daily loss, daily profit cap, consecutive losses, maximum opening orders per
  day, total exposure and top-1 concentration, each with a usage bar, the current value (marked as an estimate) and
  what happens when it is hit. Every change goes through a confirmation page first, which also warns you when a new
  limit would be breached the moment it takes effect. Hitting a loss, profit or consecutive-loss limit locks the
  account until midnight (reduce-only or fully locked, your choice) and cancels resting orders that would add to a
  position; closing and cancelling always still work, and nothing is flattened for you. An order that would break an
  exposure or count limit is rejected with the reason. Making a limit looser (raising it, weakening its action or
  deleting it) waits 24 hours and needs a second confirmation, and the old limit keeps applying meanwhile; tightening
  or adding one takes effect at once. Daily loss counts today's realised result after fees plus the floating result
  of positions opened today, and the panel says that overnight positions are not included. Replay accounts are
  enforced; manual and imported accounts do not place orders here, so they are marked "仅提示 · 拦不住下单"
  and only show their usage. Agents can read the status but cannot change limits. Alert sounds come in a following
  update.
- **A Risk Board panel shows every limit at a glance.** Found under Quant, it lays each limit out as a cell with the
  current value (marked as an estimate), a dotted usage bar with a warning line at 80% and the hard limit at the end,
  and a plain-text state: normal, near or breached. Breached cells sort first and get a red border, near ones an amber
  one. The bottom row tells the manual trade lock apart from account locks set by a breached limit, counts what is
  near or breached, and links to Risk Management, where limits are set.
- **The position line on the chart is laid out like TradingView's.** Its label sits against the price axis and reads
  the side and size, the profit and a cross; to its left are a reverse button (⇅) and dashed TP / SL blocks that only
  hold their place for now. Chart settings › 交易 choose how profit is written, separately for the position and for
  take-profit / stop-loss lines: money, ticks or percent. Take-profit and stop-loss lines show what you would make or
  lose if they fill. The reverse button can be switched off, and the cross and the reverse button follow the
  one-tap switch like everywhere else. Manual and imported accounts now get a position line too, read-only (no cross,
  no reverse button), priced with the live quote; during a replay only the replay account is drawn, because its price
  is the replayed one. "持仓账户" picks which account is drawn when several hold the instrument (automatic: the oldest
  account that holds it). Quantities on the lines and fill labels follow the instrument's lot size, like the position
  book, and a fill label that would sit under the position tag moves out of its way.
- **Close, reverse and flatten positions from the position book.** Every row ends with a cross, laid out
  like TradingView's Positions page. The cross closes the position at market and cancels that instrument's resting
  orders; on a group row it closes everything in the group in one go and says plainly what it could not close.
  Right-click a row for Close and Reverse, or tick "部分平仓" in the confirmation to close only part of it. A
  confirmation appears by default (a one-line summary for close, one sentence for reverse). The new "一键交易" switch
  in chart settings › 交易 (the position table's settings show the same one) skips it everywhere: the cross on the
  chart's position line, the right-click Close / Reverse, the position book and the replay-trading panel now ask first
  by default too. Orders go through the trading lock like every other order and only replay accounts can place them; on a
  manual or imported account the button opens the record-a-fill dialog prefilled with the opposite side and the same
  size, because those accounts only record fills that already happened.
- **A rebalance desk compares a target portfolio with what you hold.** Find it under New widget > 组合. Type target
  weights (or target quantities) for each instrument; every row then shows Actual, In-flight, Projected, Target and
  New Delta side by side, with a pair of bars for current versus target. Orders that are already working count towards
  Projected, so they never produce a duplicate trade. Each row reads out the trade as one sentence (side, quantity,
  price, how it splits across your accounts), rounded to the lot step; rows within the drift threshold fold into
  "n 项阈值内". In weights mode you can also drag a row's hollow target bar: it snaps to 0.5%, the other rows scale
  proportionally to keep the total, and a row you lock stays put. Target portfolios are plans you type yourself and are kept on this device. The desk has no execute
  button, and fees, price limits and sellable quantity are marked as not connected rather than guessed.
- **The first screen is a working layout instead of two empty panes.** A new user now opens to a chart with the
  watchlist and market depth in a column on the right and the 仓位 and 订单 tables in a strip below. All five panels
  are in link group A, so picking a symbol in the watchlist opens it in the chart and the depth, and clicking a row in
  仓位 opens that symbol in the chart. While no data source is connected the chart says so and offers a one-click
  "连接模拟行情" button (whichever source the local service offers first when there is no simulated market); one click
  connects it and opens its first symbol, and if the watchlist has nothing in it yet it is filled with that source's
  most-traded symbols (up to eight, taken from its own symbol list). Nothing is drawn until then, and until then the
  other panels just say so in one line instead of each offering their own button; the 仓位 and 订单 entries ("补录成交…",
  "导入 CSV…") are quiet links until a source is connected. Tab titles show the symbol without its exchange suffix
  (图表 shows just the symbol), and the small status label above empty-state titles ("空", "未连接", "未激活") is gone
  because the title already says it. New tabs still start empty, and your saved workspaces are untouched.
- **The 仓位 table is now a position book with five views.** Switch between Instrument, Account, Strategy, Asset class
  and Instrument × Account; the columns stay the same (code and name, held / sellable, in-flight, average price, last,
  unrealised P&L, market value, weight) and group rows sum the rows below them. In-flight is the net quantity of orders
  that are accepted but not yet filled, shown in its own column and never added to the position. Simulated and replay
  accounts are marked SIM, values computed from live prices carry an "估算" tag, and the footer totals never add up
  different currencies.
- **The top bar shows whether the local service is connected.** A status light next to the sound toggle reads
  "已连接本机服务", "未连接本机服务" (there is no service to connect to; everything else keeps working), or "本机服务已断开"
  when a service that was connected goes away, and it reconnects by itself when the service comes back. Click it to
  open Connections, which has a new "本机服务" section with the details. The local service only answers
  KatanaConsole running on the same computer: requests with a missing or wrong token, or from any other web page,
  are refused. It carries no data sources yet.
- **A desktop app preview.** The desktop app starts the local service itself, offers to restart it if it stops, and
  stops it when you quit. It is unsigned, has no automatic updates, and has only been tried on Linux so far.
- **"指标和财务数据" is a multi-select, and "高点和低点" and "Bid 和 Ask" take the same shape as in TradingView.**
  Chart settings › Price scale: a new **指标和财务数据** dropdown with two ticks, Name and Value. Value is the label
  that shows each indicator line's latest value on the price axis (the way it always was, so it is ticked by
  default); Name writes the indicator's short name, to the left of the value when both are ticked and as a label of
  its own when only Name is ticked (an indicator with several lines adds the line's name, such as "MACD 柱"); with
  nothing ticked the dropdown reads "隐藏" and no indicator labels are drawn. The old "最高 / 最低" and "买一 / 卖一"
  (off / label / line / both) become **高点和低点** and **Bid 和 Ask**, each a dropdown with Value (the price-axis
  label) and Line (the line), reading "隐藏" when nothing is ticked, which is the default. High and low gets one
  colour for both lines and labels ("高点和低点颜色", empty keeps the up and down colours), and the two colour
  settings of Bid and Ask are now called "Bid 颜色" and "Ask 颜色". The price axis right-click menu gains
  "指标名" and "指标值" under Labels. Saved charts that used the old high / low or bid / ask settings go back to
  hidden.
- **"前一天收盘" is a multi-select, as in TradingView.** Chart settings › Price scale: the old "昨收" (off / label /
  line / both) is replaced by a "前一天收盘" dropdown with two ticks, Value and Line, plus "前一天收盘颜色". Value is the
  price-axis label that reads "昨收", Line is the dashed line; with nothing ticked (the default, the same picture as
  before) the dropdown reads "隐藏". The previous day is still cut at UTC midnight. Saved charts that used the old
  setting go back to hidden.
- **Last price number: "Price and percentage value".** The "最新价数字" dropdown now offers the two entries of
  TradingView, "根据坐标值" (as before: the label follows the price axis) and "价格和百分比值", which writes the price
  with a second line holding the change from the first visible bar's close to the last price, without switching the
  price axis to percent. The old "价格" entry is gone; charts that used it fall back to "根据坐标值".
- **Symbol label is a multi-select, as in TradingView.** Chart settings › Price scale now has one "商品代码" dropdown
  with three ticks, Name, Value and Line, replacing the old "Last price" (off / label / line / both) and "Last price
  label with symbol name" settings. Value is the last-price label on the price axis, Line is the last-price line,
  and Name writes the symbol on the price axis: with Value ticked too it rides on the last-price label, with Name
  alone the last-price row gets a label that carries only the symbol, in the colour and place of the last-price
  label. The
  default is Value and Line, the same picture as before; with nothing ticked the dropdown reads "隐藏" and neither is
  drawn. The three ticks are also in the price axis right-click menu under Labels and Lines. Saved charts that used
  the two old settings go back to the default.
- **More legend switches in Chart settings › Status line.** Following TradingView's Status line page: **Market
  status** (off by default) writes a green dot and "开市" after the symbol and interval, only for symbols that are
  known to trade around the clock (crypto and the simulated market) and only while the data source is connected, so
  it never shows in replay or when the feed is down; **Buy / sell buttons** (on by default) shows or hides the
  buy and sell strip under the legend while replay trading, and orders still go through the execution gateway and
  the trading lock; **Indicator background** (off by default) puts a translucent layer of the chart background under
  each indicator line of the legend, with an opacity slider from 0 to 100% (50% by default). The "Change vs.
  yesterday's close" switch is now called "Last day change values", as in TradingView.
- **Time axis context menu.** Right-clicking the time axis now opens its own menu, as in TradingView: Reset time scale
  (Ctrl+Alt+Q, or ⌘⌥Q on a Mac; it resets the bar spacing and the right margin and leaves the price axis alone, like
  a double-click on the time axis), Time zone with Follow global, Exchange, UTC and Local (the current one is ticked, and Follow global and Exchange show in grey which zone they currently mean; other cities are chosen
  in Menu › Settings › Time zone), Session breaks as a tick item that shows or hides the day-boundary lines, and More settings… which opens the
  settings dialog on the Time axis page. Right-clicking inside the chart or on the price axis opens the same menus as before.
- **Date format list matches TradingView.** Chart settings › Time scale › Date format now offers 18 formats in
  TradingView's order, shown with 1997-09-29 as the example: quarter (Q3 '97, Q3 1997), month names (29 9月 '97,
  9月 29, 1997, 9月 1997 and more) and the numeric year, month and day orders in two- and four-digit years. The
  crosshair label and the data window follow the choice, and the weekday is written before the date
  (Mon 1997-09-29 14:30, as in TradingView); the default stays 1997-09-29 style. Quarter and month-only
  formats leave out the day, and intraday crosshairs still show the time. Saved charts that used one of the old five
  formats fall back to the default.
- **Change the interval from the chart legend.** The interval written after the symbol in the legend is now a button:
  click it (or Tab to it and press Enter or Space) to open the same interval panel as the toolbar button, right under
  the legend. Picking a row changes the legend and the toolbar button together, the panel keeps its stars and custom
  intervals, and Esc closes it with focus back on the legend. It also works when the toolbar is hidden or the
  interval button has moved into the ⋮ menu on a narrow panel.
- **Custom time intervals.** Add custom interval… now takes time bars: pick seconds, minutes, hours, days, weeks or
  months and type a number (7 minutes, 45 seconds, 5 days, 2 weeks, 5 months), and it joins its section of the
  interval panel with a delete icon, kept per user like the other custom intervals. Equivalent spellings collapse
  into one (60 minutes becomes 1 hour, 24 hours 1 day, 7 days 1 week, 12 months 1 year), numbers above the limits
  (59 seconds, 1439 minutes, 23 hours, 365 days, 52 weeks, 120 months) and intervals already in the list are
  refused with the reason. The panel also lists the intervals TradingView has by default: 5, 10, 15, 30 and 45
  seconds, 3 hours and 6 months. Intraday bars start over at each UTC midnight, so an interval that does not divide
  a day (7 minutes) has a shorter last bar. For now these intervals have data on the simulated market only.

- **Line break, Kagi and Point & figure bars.** The interval panel has three new sections after Reversal, built
  like TradingView's price-only charts. Line break takes a number of lines (3 by default) and a time-bar length in
  minutes (5 by default): a new line is drawn only when a time bar's close breaks the highs or lows of the last
  lines, drawn as adjoining blocks, with a provisional line for the bar still forming. Kagi takes a reversal amount
  in ticks: the vertical line extends while price keeps going and turns once price reverses by that much, with up
  thick (yang) and thin (yin) segments that switch where price breaks the previous shoulder or waist, and a horizontal line at each turn. Point & figure takes a box size in ticks and a
  reversal in boxes (3 by default) and draws columns of X (rising) and O (falling), spaced wide enough that neighbouring letters do not touch. Pick them from the interval
  panel like Renko (the chart type switches along; picking another chart type goes back to time bars); Add custom
  interval… and the settings' Source tab take their sizes too. Like the other trade-built bars they start over at
  each UTC day and cannot be replayed. ATR and percentage box sizes, Point & figure's one-step-back building and
  separate projection colours are not there yet.
- **Status line, price axis and time axis settings filled in.** Chart settings gain a Status line page: the exchange
  logo, the title (ticker, description, or both), open-high-low-close, the bar's change, the change against
  yesterday's close (off by default), volume, and the indicator name, parameters and values can each be switched
  on or off. The price axis can show the previous close as a dashed line and a labelled tag, and the last-price label
  can show the price instead of the axis scale and carry the symbol name. The time axis can show the weekday, pick a
  date format and use a 12-hour clock, which the crosshair, the data window and the axis ticks all follow. Session
  breaks (off by default) now really draw when switched on, as blue vertical lines at each day boundary on intraday
  charts, in the main pane and the indicator panes. "Pin chart to the left when changing the interval" keeps the left edge of the chart at the same
  moment when you change the timeframe. Double-clicking a candle or the last-price line opens the chart settings.
  Until the exchange calendar arrives, "yesterday" and the session breaks are cut at UTC midnight.
- **Chart right-click menu, rearranged like TradingView's.** Right-clicking the chart now follows TradingView's menu
  from top to bottom: reset chart view, copy price, add alert, buy and sell at the pointer price, lock vertical
  cursor, object tree, templates, remove indicators, settings. Four things ATAS has and TradingView does not are
  added: a Chart type submenu (the same entries as the toolbar, with the Shift keys shown), a Mouse submenu (cursor
  style, synced crosshair, mouse wheel zoom), Go to date… and Clone chart, which opens a copy of the chart (same
  symbol, timeframe and indicators) in a new cell. Copy price really copies the price under the pointer at the
  symbol's precision, and says so on the chart if the browser refuses the clipboard. The buy and sell entries sit
  flat in the menu and follow the price: below the last price they are buy limit and sell stop, above it sell limit
  and buy stop; they work only while a chart replay is being traded and are greyed out with "没有账户" otherwise.
  "Remove N indicators" removes only indicators (compared symbols stay) and is absent when there are none.
  Add indicator, Data window, Hide and Scale are no longer in this menu, as in TradingView's; the toolbar (and the
  `/` key) still has them, and Scale is on the price axis's own right-click menu.
- **Per-Agent permissions.** Every Agent that connects to `window.katana` now has its own permissions, set by you.
  There are six: reading the interface state, reading trade data, changing panels and workspaces, changing the
  watchlist and alerts, entering ledger records, and submitting orders. Each is Allow, Ask or Deny (reading is
  Allow or Deny; orders and ledger records go up to Ask, never Allow). An Agent can also be limited to chosen
  workspaces. A new Agent can only read the interface state until you give it more; what you change applies from its
  next call. An "Ask" change waits in a pending list and only happens after you accept it. A denied call says which
  permission is missing, and the Agent's log shows it. You set all of this under Menu > Connections, in the new
  "Agent 权限" section: one row per Agent that has connected, with a level control for each permission (levels that
  can never be offered, such as Allow for orders, are greyed out and say why), three presets (Read only, Collaborate,
  Delegate), and a workspace picker. When an Agent was just denied something, its row says what is missing and has a
  button to turn it on. Turning a permission off (or removing the Agent) also rejects that Agent's requests still
  waiting on it, orders and ledger entries included; other Agents' and your own pending items are left alone.
- **One "Pending" entry for everything an Agent asks.** The top bar's "Pending orders" is now "待确认 N" and lists
  every Ask request in one place: orders, ledger entries, and panel / watchlist / alert changes, each with the Agent,
  the permission involved, its note, and the full input folded under "看完整输入". Accept runs it, Reject drops it;
  ledger entries open the batch preview first. Requests wait in memory, so a reload clears them (ledger batches are
  stored in the ledger and stay).
- **Replay trading.** While a chart replays, you can now trade it. Set the starting cash and the commission in the new Replay Trading panel before you press play, then place market, limit, stop and stop-limit orders from the Order Ticket panel (take-profit and stop-loss can go in with the entry; the default size is 1, or 1000 for forex). Orders fill from the real trades being replayed and are recorded in the trade ledger under a replay account that stays apart from your manual and imported ones. The panel shows five tabs for the current run: overview with a row of six readouts (net profit, equity, max drawdown, win rate, profit factor, trade count) above an equity curve with a mirrored drawdown plane drawn in dots and an orange end point (one point per closed trade, the x-axis counts trades and the crosshair names the trade number and the replayed date and time), performance, trade analysis (with its own row of readouts: trades, win rate, profit factor, expectancy, average hold, largest loss, flagged "样本少" under 30 trades), risk ratios and the list of trades; performance and the trade list can be exported. The numbers are computed by the same code as the Trading Journal. Jumping back to real time (or ending the run) shows the result of the run with buttons to open it in the journal or delete the record; closing the replay only pauses it, and pressing Continue next time brings the account and its pending orders back. The Trading Journal can be filtered by account source to look back over past replays. You can also trade on the chart itself while it replays: Buy and Sell buttons under the legend place market orders at the size in the chart header, a "+" beside the price axis (and the chart's right-click menu) places a limit or stop order at the price under the pointer, working orders and the position are drawn as labelled lines (kind, size, floating profit and loss), you can drag a line to change its price, drag a take-profit or stop-loss out of the position line, click the ✕ or right-click a line to cancel, close or reverse, and every fill is marked with an arrow showing its size and price. Everything goes through the same trade lock as the Order Ticket. Times in the replay control strip and in the Replay Trading panel now follow the chart's time-axis time zone setting (local or UTC), so both show the same moment in the same zone, and the starting-cash field no longer cuts off long numbers in a narrow panel.
- **Replay trading.** While a chart replays, you can now trade it. Set the starting cash and the commission in the new Replay Trading panel before you press play, then place market, limit, stop and stop-limit orders from the Order Ticket panel (take-profit and stop-loss can go in with the entry; the default size is 1, or 1000 for forex). Orders fill from the real trades being replayed and are recorded in the trade ledger under a replay account that stays apart from your manual and imported ones. The panel shows five tabs for the current run: overview with an equity curve, performance, trade analysis, risk ratios and the list of trades; performance and the trade list can be exported. The numbers are computed by the same code as the Trading Journal. Jumping back to real time (or ending the run) shows the result of the run with buttons to open it in the journal or delete the record; closing the replay only pauses it, and pressing Continue next time brings the account and its pending orders back. The Trading Journal can be filtered by account source to look back over past replays. You can also trade on the chart itself while it replays: Buy and Sell buttons under the legend place market orders at the size in the chart header, a "+" beside the price axis (and the chart's right-click menu) places a limit or stop order at the price under the pointer, working orders and the position are drawn as labelled lines (kind, size, floating profit and loss), you can drag a line to change its price, drag a take-profit or stop-loss out of the position line, click the ✕ or right-click a line to cancel, close or reverse, and every fill is marked with an arrow showing its size and price. Everything goes through the same trade lock as the Order Ticket. Times in the replay control strip and in the Replay Trading panel now follow the chart's time-axis time zone setting, so both show the same moment in the same zone, and the starting-cash field no longer cuts off long numbers in a narrow panel.
- **Trade lock.** A lock switch with a status light sits in the top bar. While it is on, no order can be placed, changed, cancelled, flattened or reversed, and no order an Agent suggested can be accepted.
  Orders an Agent submits through `window.katana.execution` only wait in the "Pending orders" list until you accept them; the Agent can read orders and positions but cannot trade or touch the lock.
  Behind it sits a replay order engine that fills replay-account orders from the real trades being replayed (market, limit, stop, stop-limit, partial fills, take-profit/stop-loss brackets, commission and slippage).
- **Skip to the workspace, reset a divider, and see the workspace in the tab title.** The first Tab press on the page
  shows a "跳到主内容" link; Enter moves the keyboard focus straight to the workspace, past the top bar. A focused
  divider between panels goes back to its default position with Enter, the same as a double-click. The browser tab
  title shows the current workspace name, e.g. "Tab 1 · KATANA Console".
- **Toolbars and panes from the keyboard.** A panel toolbar, the replay bar and the favorite drawing tools are each
  one Tab stop: Left and Right move between the buttons, Home and End jump to the ends, and Tab leaves the bar. The
  pane menu has 移到左边 / 移到右边 to swap a pane with its neighbour; a direction with no neighbour is greyed out.
- **Keyboard shortcuts follow the Mac.** On macOS every Ctrl shortcut is ⌘ instead: chart screenshot
  (⌘⇧S), zooming with ⌘↑ and ⌘↓, hide-all (⌘⌥H), table copy, export and reset, clearing a tape, and
  switching workspaces. Menus and tooltips show the key that works on your system. Ctrl+Tab for the
  next workspace stays Ctrl.
- **Trade ledger.** KATANA now keeps its own record of trades that already happened, in
  your browser, without a backend: accounts, executions, orders and cash movements such as deposits and
  funding fees. Open and close positions, profit and loss in money and in ticks, and commissions are
  worked out from the executions (first-in-first-out by default, average price per account), with
  partial closes, reversals, several commission currencies and spot fees paid in the base coin handled.
  Each account is marked manual, imported, simulated, replay or live and the kinds are never mixed. An
  Agent can read the ledger and enter missing trades through `window.katana.ledger`; what it enters waits
  as a pending batch until you accept it. Trades can be exported to and imported from a CSV file (also
  the Binance USDⓈ-M futures trade export), re-importing the same file adds nothing twice, and an
  import can be undone as a whole. Open in two tabs, they stay in step. If the stored ledger comes from
  another format version it stays read-only instead of being cleared, and the whole ledger can still be
  exported as one file (`window.katana.ledger.export()`) before you reset it; a file exported at the
  same version imports back in full into an empty ledger, and resetting a ledger you have not exported
  needs an explicit decision to discard it.
- **Accounts, Positions, Orders and Trades tables.** Under *New widget › Tables* there are now four
  panels that read the trade ledger, each placed on its own. Accounts shows balance, closed and open
  profit and loss and fees, with a privacy switch that hides the amounts (copies and exports are
  hidden too); available funds, buying power, margin in use and leverage show "—" for manual and
  imported accounts because a ledger of past trades cannot know them. Open profit and loss is worked
  out when the source is connected and shows "—" otherwise. Positions lists what you hold, and clicking
  a row or a trade switches the chart in the same link group to that instrument. Orders greys out
  finished orders, and Trades lists the newest first. Every table sorts from its header, hides,
  reorders and resizes columns, takes the keyboard (arrow keys, Ctrl+C to copy, Ctrl+S to save as CSV,
  Ctrl+R to reset the columns), and stays smooth with many thousands of rows. Stop-loss, take-profit,
  close and cancel are greyed-out entries only, since nothing here places orders. With no account yet
  each table offers **Add execution** and **Import CSV**: add a trade by hand (creating the account on
  the spot) or pick a file and check the first rows, the column mapping and how many trades are new or
  already there before anything is written. When an Agent has added trades, the Trades table says
  "Agent 补录了 N 笔，待你确认" and a dialog lets you accept or reject each batch. The Trades toolbar
  menu exports, imports and resets the whole ledger; a reset needs an export first or an explicit
  choice to discard, confirmed in the page.
- **Trading journal panel.** A new panel under *Tables* shows what the trade ledger holds, in the
  style of ATAS X's Trading Journal. The statistics page has net profit, win rate, profit factor,
  average win and loss, maximum drawdown, a cumulative or daily performance curve, a trading calendar
  with weekly totals, profit by instrument, volume share by instrument, results by hour and by weekday,
  and advanced statistics such as Sharpe ratio (worked out from daily profit amounts, because there is
  no starting capital, so it differs from a Sharpe ratio worked out from returns), recovery factor,
  streaks and average holding time. The journal page lists every open-and-close pair with its commission
  and net result, lets you edit a note and pick a playbook in the cell, and highlights rows whose
  opening trade is missing. Playbooks can be added, edited and deleted, each with its own results. A
  filter row (period, dates, account, instrument, playbook) applies to every page, and accounts in
  different currencies are shown separately without conversion. The Orders and Executions pages use the
  same table as the Tables panels, and the panel offers the same Add execution, Import CSV, pending
  Agent entries and whole-ledger menu; the filtered trades can also be exported to CSV. The ledger now
  keeps playbooks too, so the saved ledger format moves to version 2: a ledger saved by an earlier
  build stays read-only until you export and reset it, as before.
- **Link price axis.** The chart toolbar's "链接价格轴" button (also in the chart menu and settings) now
  works: with it on in two charts of the same linked group that show the same symbol, dragging the
  price axis, dragging the chart vertically or zooming in one chart sets the other chart's price range
  to the same low and high, so the same prices sit at the same height. Charts of another symbol, or
  with the button off, are left alone. The followed chart's price axis switches to manual scaling;
  double-click the axis to go back to automatic. Unlike ATAS, where you pick neighbouring windows by
  hand, the link follows the linked group; ATAS's "Display Price Panel" is not included.
- **Favorite symbols in symbol search.** Every asset row in the symbol search now has a star on its left:
  click it to add the asset to your favorites, click again to remove it. The star in the list header
  ("只看收藏") now works: turned on, the list shows only your favorites, and with none it tells you how to
  add one. Favorites are per asset (BTC, not each exchange's contract), belong to your account so every
  workspace shares them and they survive a reload, and an Agent can read and change them through
  `window.katana.symbolFavorites()` and `window.katana.symbolFavorite(...)`.
- **Logs panel.** Menu › 帮助 › 日志, or "日志" in the Tools group of the new-widget list, opens a panel
  that records what happens in the app, newest first: data source and agent connections (connect,
  disconnect, failures), price alerts firing and expiring, workspace actions (create, clone, import,
  export, delete, save, reset the archive), every `window.katana` action, panel errors, and exceptions
  nobody caught. Rows are coloured by level; the toolbar has switches for errors, warnings, info and
  debug, a source filter, a message search, auto-scroll, export to a text file and the log settings.
  In the settings you set a level per source (a sub-source inherits from the one above it) and how many
  rows to keep (1000 by default). Logs live in memory only and are gone when the page closes, so export
  what you want to keep. Long logs stay smooth: only the rows in view are drawn.
- **More price axis options.** The chart's price axis menu — the scale button in the toolbar, the
  "比例" submenu of the chart menu, and now the menu you get by right-clicking the price axis itself —
  gained what TradingView offers there: "以 100 为基准" (Indexed to 100, where the first visible bar is
  100 and later values are 100 plus the percentage change), "锁定价格与 K 线比例" (lock the price-to-bar
  ratio, so zooming the time axis keeps the shape of the chart), "只按主图缩放" (scale to the main
  series only, ignoring indicators and compared symbols), "移到左边 / 移到右边" (move the price axis
  to the other side) and "合并所有价格轴" (merge compared symbols on their own axis back onto the main
  one, on the left or the right). Right-clicking the price axis opens its own menu, which also switches
  the last price, high / low, bid / ask and countdown labels and lines and resets the axis; right-clicking
  anywhere else opens the chart menu as before. Automatic scaling and the ratio lock exclude each other.
  The same options are in the settings dialog under Price axis and can be set by an agent
  (`priceScale`, `priceScaleSide`, `lockPriceRatio`, `scalePriceOnly`).
- **Chart navigation and pane buttons.** As in TradingView's Canvas settings, a row of navigation
  buttons sits at the bottom of the chart (zoom out, zoom in, scroll left, scroll right, reset the
  chart view), and every indicator pane gets buttons in its top-right corner: move up, move down,
  collapse and maximise. A collapsed pane shrinks to a thin strip that keeps its legend; a maximised
  pane takes the whole chart while the other panes, the main chart included, shrink to strips, and
  restoring brings each pane back to its own state. Two settings on the chart's Canvas page, "导航按钮"
  and "窗格按钮", choose Always, Hover (the default: navigation buttons fade in while the pointer is
  over the chart, while you touch it on a touch screen (they fade out about three seconds after you lift your
  finger) or while the keyboard focus is on it, and stay put while the pointer is on the buttons; pane buttons
  appear only on the pane under the pointer) or Hidden. Collapsed state, the maximised
  pane and the order of panes are saved with the chart, its templates and the workspace.
- **Workspaces you shape yourself.** Split layouts, panel tabs, linked groups that keep panels
  on the same instrument, settings, templates and persistence across reloads. Panel tabs work from
  the keyboard: the arrow keys, Home and End switch tabs and Delete closes the focused one.
  Personal preferences — indicator favourites, data-source connections, watchlists, alerts and sound — are shared
  by all workspaces and stay in sync between open browser tabs.
- **One panel contract.** Every panel declares its settings, columns, toolbar tools, layers and
  body; the settings dialog, the nine template actions, column and toolbar customisation,
  context menus and empty states come from the shared panel kit.
- **The chart panel.** KatanaViewChart with chart styles, intervals, indicators (with an
  indicator dialog and an object tree), a symbol block and a legend.
- **Dot and arrow cursors, and a magnet for the crosshair.** The chart's mouse setting (the rail's
  cursor menu, the toolbar's mouse tool, Settings › Style) now really changes the cursor: the
  crosshair, a small dot as the mouse pointer, or the plain system arrow. The dot and the arrow draw
  no crosshair lines; the legend still follows the bar under the pointer. The magnet setting (the
  rail's magnet menu, Settings › Drawing) makes the crosshair's horizontal line stick to the open,
  high, low or close of the bar under the pointer: Weak only when the pointer is within 10px of
  one, Strong always to the nearest. Line and area charts snap to the close. Linked charts show the
  snapped price too.
- **Go to date, custom range and range shortcuts.** The chart has a Go to dialog (the toolbar's
  Go to date, the Go to button under the chart, or Alt+G): pick a date and time, or a custom
  start and end, read in the chart's time zone. If that moment is not loaded yet the chart loads
  older history up to it, then keeps your zoom, centres the bar and parks the crosshair on it; if
  there is no bar there (too early, not yet, a gap) it lands on the nearest one and says so. A row
  of range shortcuts under the chart (1D, 5D, 1M, 3M, 6M, YTD, 1Y, 5Y, All) sets the visible range
  and the interval together, as TradingView's do. When the panel is too narrow for the row, the
  shortcuts fold into one drop-down that shows the range you picked last, and Go to stays in view.
- **Export chart data to CSV.** "导出图表数据" in the chart's right-click menu saves a CSV of every bar the chart
  has loaded, not only the visible ones, one row per bar, oldest first: time, open, high, low, close and volume,
  then one column per line of each visible indicator. Times are ISO 8601 with a time zone
  offset, following the chart's time zone setting (`Z` for UTC, `+08:00` and the like for local time); prices use the
  chart's decimals and indicator values the decimals their legend shows, with empty cells where there is no value.
  The file is named after the symbol, interval and export time, like screenshots. The item is greyed out until the
  chart has bars. Indicators that draw tables, marks or profiles rather than lines add no columns.
- **Linked charts follow each other's crosshair and time.** In the Group menu, "组内同步：十字线"
  (sync crosshair) makes hovering one chart draw the same moment on the other charts of its group:
  a vertical line on the bar that contains it (a 5-minute chart picks the bar around a 1-minute
  cursor), plus the price line when both charts show the same instrument. "组内同步：时间" (sync
  time) makes panning or zooming one chart move the others to the same time window, whatever their
  intervals. A chart outside the group, or with the switch off, neither sends nor follows, and a chart
  set to the dot or arrow cursor stays out of the crosshair sync. The shared window is not saved with the
  workspace.
- **Chart-type shortcuts, a grouped chart-type menu and Hidden.** With the chart focused, Shift+C, K,
  T, L, B, H and M switch to candles, Footprint, hollow candles, line, US bars, Hidden and area, and
  Alt+V, T, B and D switch the footprint to Volume, Trades, Bid × Ask and Delta Profile (going to
  Footprint first), as in ATAS X; any other capital letter still opens symbol search. Alt+T and Alt+V
  no longer arm the trend-line and vertical-line tools, which stay in the drawing rail, and Shift+C no
  longer opens Compare symbol, which stays in the overlay menu. The chart-type menu is grouped as in
  TradingView, shows each key on its row and has an icon and a star on every row: a starred type gets an icon-only
  button on the chart toolbar (hover for its name), followed by a ▾ button that opens the menu, as in
  TradingView; with one starred type there is a single button that opens the menu, and with none the
  button shows the current type's icon. The favourites and the menu button share one toolbar slot, so
  a narrow panel moves them to the ⋮ menu together. The Footprint
  row has a "内容" submenu with the same contents and keys. The new "隐藏" (Hidden) type, after ATAS's
  Hidden, draws no price for the main series but keeps indicators, volume bars and the last-price label, and
  the price axis still fits the bars.
- **Data window.** Turn on "数据窗口" (Data window) from the chart's toolbar, its right-click menu or
  Settings › Pane and a column of readings docks to the right of the chart, as in TradingView's Data
  Window: the date and time of the bar under the crosshair (on separate rows, so the time is never
  cut off in a narrow column) with its open, high, low, close, change and volume,
  then every compared symbol and every indicator with each of its lines, sub-pane indicators
  included. With the crosshair off the chart it reads the latest bar and says so. Numbers are
  written exactly as in the legend, and the volume row follows the chart's volume setting. It is off
  by default and saved with the chart.
- **Footprint charts.** Choosing Footprint as the chart type draws every bar as a column of
  price rows built from individual trades: seller-initiated volume on the left, buyer-initiated
  on the right, shaded by delta, with imbalances highlighted, the busiest row outlined and the
  70% value area marked. It works on non-time bars and on time bars up to one day. ATAS's ten
  contents, seven display modes and nine colour schemes, a second footprint drawn over the first,
  row size, imbalance thresholds, the point of control and the value area are all set on the
  chart's Footprint settings page.
- **Order-flow marks.** Stacked Imbalance, Unfinished Auction and Exhaustion draw on the price
  chart as in ATAS: thick lines at stacked imbalances, lines from unfinished auction highs and lows
  until price comes back, and highlighted cells where buying or selling exhausted. Delta can mark
  divergences with dots above or below the bars. Highlighted cells show on the footprint.
- **Order Flow chart.** The Order Flow chart type follows ATAS's Order Flow indicator: every trade
  (trades in the same millisecond and direction merged, as in the tape) is a dot at its price,
  green for buying and red for selling, joined by a line; large trades become circles labelled with
  their size. Large means five times the average of the trades on screen unless you set a size, and
  circles or squares, small dots, the line and how many recent minutes to load are on the Order Flow
  settings page. New trades stream in live; when there are too many the oldest half is dropped.
- **TPO chart.** The TPO chart type draws a TradingView-style Time Price Opportunity profile for each
  UTC day, week or month: one letter per bar (A–Z, then a–z) on every price row the bar traded
  through, packed from the start of the period or, when split, written on its own bar. The 70% value
  area is bright and the rest faded, the point of control is a line, and a bar at the left marks the
  initial balance. Choosing TPO switches the chart to 30-minute bars, TradingView's default block.
  Rows, the value area, the initial balance, letters or blocks and splitting are on the TPO settings page.
- **Volume profiles.** Visible Range Volume Profile draws one profile of the bars on screen at the
  right edge of the chart and follows as you scroll and zoom; the session volume profile draws one
  per UTC day (or per minute-to-hour period, week or month) from the start of each period. Rows
  split buying (blue) and selling (yellow), the 70% value area is shaded darker and the point of
  control is a red line. The number of rows or ticks per row, total volume, delta or trades, the
  value area share, value area lines and lines extended to the right edge are set in the indicator's
  settings.
- **Imbalance Ratio, Maximum Levels and Speed of Tape.** Imbalance Ratio highlights footprint cells
  where one side outweighs the other four times and puts a box below each rising bar (above each
  falling bar) counting buy and sell imbalances. Maximum Levels draws a line at the right edge of
  the chart, with its price on the axis, at the level that traded the most today — or yesterday,
  this or last week or month, or everything loaded — by volume, bid, ask, delta or trades. Speed of
  Tape shows how many trades printed in the last 15 seconds; bars that outpace its filter line turn
  yellow, and so do the matching candles, with a short signal line at their middle.
- **Order-flow indicators.** Delta, CVD and Bid Ask now work like ATAS's: Delta draws candles
  whose wicks show how far the delta swung inside each bar, with histogram and OHLC styles,
  absolute values, filters, orange divergent bars and absorption marks; CVD draws candles that
  continue from the previous bar and restart each session. Ask/Bid Volume Difference Bars and
  Volume Per Trade are new. While any of them is on, the chart builds its bars from individual
  trades (up to daily bars). The legend shows just the indicator's name for these, not its display
  options.
- **Cluster statistics.** Adding "集群统计" (Cluster Statistics) from the indicator dialog puts a
  table under the chart, as in ATAS: one column per bar and up to sixteen rows — ask, bid, delta,
  delta/volume, session delta and volume, max and min delta, delta change, volume per second,
  trades, height, time, duration and more — with delta, session delta and volume on by default.
  Cells are shaded green or red by direction and darker or brighter by size; numbers appear when
  bars are wide enough (for example on a footprint), and on narrow bars pointing at a cell shows
  its value. Drag a row name up or down to reorder the rows; the order is saved with the chart.
  Rows, session reset, shading over visible bars only, centred numbers and hiding the row names
  until hovered are set in the indicator's settings. The chart builds its bars from
  individual trades while the table is on, up to daily bars; its name and controls sit in the main
  legend so they never cover the row names.
- **Price level merge.** The chart's data source settings can merge 2 to 100 minimum price steps
  into one level, as ATAS does by enlarging the tick size of crypto instruments. Bars built from
  trades then sum their price levels at the merged step, so footprints, cluster statistics and
  order-flow indicators all work on the coarser levels, and the bar prices land on the merged step.
- **Non-time bars.** Charts can be drawn in any of the six ATAS bar types — Tick, Volume, Delta,
  Range, Renko (with wicks) and Reversal — built from individual trades in the background, so the
  page stays smooth while a day of trades is processed. Pick one in the interval panel; the
  interval button then reads like "Tick 500" rather than a time. By default a chart loads today's
  trades from midnight UTC, with a progress note in the corner while the bars are built; "Days to
  load" adds earlier days, which appear on the left as they finish. Bars restart at midnight UTC and keep updating live. If the
  size is so small that a day would need more than 20,000 bars, the chart says so and offers to
  switch back to time bars. Where a time bar shows its countdown, the last-price label says how
  far the forming bar is from closing, as ATAS's Bar Timer does: trades, volume or delta left, or
  the ticks to the nearer closing price for Range, Renko and Reversal.
- **Compare symbols.** "叠加品种…" (Compare symbol) in the chart's overlay menu opens
- **Interval panel.** The chart's interval button opens one scrollable panel instead of a stack of
  submenus, laid out as in TradingView with the bar types of ATAS: sections for seconds, minutes,
  hours and days and up, then Tick, Volume, Delta, Range, Renko and Reversal, each with ready-made
  sizes. Click a row to switch to it. A star on every row, non-time bars included, puts that interval
  on the toolbar and on the number keys 1–0. "添加自定义…" (Add custom) at the top adds a size of
  your own — a type and a number, with Reversal also taking its pullback — as a new row you can
  delete again. Sections fold, and the folded sections and your custom sizes are remembered. The
  arrow keys move through the rows, Enter picks one and Esc closes the panel. When the chart builds
  its bars from trades, "加载天数" (Days to load) sits at the bottom, the same setting as in the chart
  settings. When the toolbar is too narrow for the interval button, the same panel opens from the
  ⋮ menu.
- **Compare symbols.** "叠加品种…" (Compare symbol) in the chart's overlay menu, or Shift+C, opens
  symbol search in compare mode, as in TradingView. "相同百分比坐标轴" (same percent scale) lays the
  chosen symbol over the chart and switches the price axis to percent, so every line starts from the
  first visible bar; "新价格坐标轴" (new price scale) puts the first compared symbol on a left price
  axis and later ones on scales of their own. Compared symbols follow the chart's bars, load older
  history together with it when you scroll left, and take the series colours in a fixed order. Each
  has a legend row with its close, where you can hide it, open its settings (axis, line, area,
  candles or bars, colour) or remove it; the object tree lists them in their own section. Agents add
  one with `addLayer` and `ref: 'compare'`.
- **Bid and ask lines.** In the chart's settings, Price axis › "买一 / 卖一" (Bid / Ask) draws the best
  bid and the best ask from the live order book as two dashed lines across the chart with named
  labels on the price axis, as TradingView's Bid and Ask lines and labels do. Lines and labels switch
  on separately (off, label, line or both; off by default) and the two colours are set next to it —
  left empty they follow the order-flow bid and ask colours of the theme. The lines move with every
  quote and disappear while the order book is disconnected or the source has none; the last price is
  never drawn in their place.
- **Canvas appearance.** The chart's settings have a new "画布" (Canvas) section, after TradingView's
  Chart settings → Canvas. The crosshair takes a colour, an opacity, a width of 1 to 4 pixels and a
  solid, dashed or dotted line; the separators between the main chart and indicator panes take a
  colour and an opacity; the scales text takes a size (8 to 14 pixels, which also sizes the price
  labels, the crosshair labels and the last-price label), a text colour and an axis line colour.
  A symbol watermark, off by default, writes the symbol and interval in the middle of the main pane
  behind the candles, with its own colour and opacity. Colours left empty follow the theme, and with
  the defaults the chart looks exactly as before.
- **More chart colours.** The chart's settings gain the colours TradingView and ATAS let you set.
  Canvas takes a grid colour and opacity (4.5% white by default, as before; the grid itself is off
  by default and switched on in Style) and a background and a text colour for the crosshair labels
  on the price and time scales. Style takes a colour and a
  width of 1 to 4 pixels for line, line-with-markers, step-line and area charts; the colour also
  paints the area gradient and the pulse on the latest point. Price axis takes a colour and a solid,
  dashed or dotted line for the last-price line and its label. Colours left empty follow the theme
  (the last-price colour follows the latest bar's direction), the default look is unchanged, and
  colours used elsewhere — the footprint and TPO point of control, extreme labels, tables — keep
  following the theme.
- **Market depth (DOM).** A price ladder modelled on OpenMarket's Order Book DOM, with bids,
  aggressive buys, price, aggressive sells, asks and delta columns. Resting orders are drawn as
  heat bars sized against the deepest visible level, and aggressive buys and sells accumulate
  while the panel is open. You can show amounts in coins or dollars, group price levels, scroll
  to distant levels and jump back to the best bid with **回到中间**; heat sensitivity and the
  colour theme are in the panel settings.
- **Time and sales (Smart Tape).** A live trade feed modelled on OpenMarket's Tape, newest
  first. Prices are coloured by aggressor side, sizes switch between dollars and coins, times
  show to the second, and a bar on the left sizes each trade. You can show only buys or only
  sells, set a minimum trade value (including a whale preset for $200K and above), and trades
  well above the recent average are shown in bold. The trade rate over the last ten seconds is
  shown at the top. Following ATAS Smart Tape, the panel settings let you change the background,
  alternating row, header and buy/sell colours, the font size and row height, price and size
  decimals and whether large sizes are shortened to K and M, and show times to the millisecond.
  As in ATAS Smart Tape, prices of trades inside the spread and of trades through the ask or below
  the bid are shown in their own colours. Optional columns show the best bid and ask with their
  sizes (after the trade, or before it if you prefer), the tick direction as +++ or ---, and the
  average size. Cumulative ticks merge consecutive prints of one aggressive order (same
  millisecond, same side) into one row, with an optional size range so you can watch only large
  orders; without merging, single prints in a size range can be highlighted instead. A level 1
  filter hides trades that hit a thin best bid or ask. Freeze holds the picture still while trades
  keep arriving, and clear (Ctrl+R) empties the tape without touching your settings.
  Alerts, as in ATAS Smart Tape: add as many as you like from the toolbar, each watching the merged
  order size, aggressive sells, aggressive buys, or the best bid, best ask or either side's size
  at the moment of the trade, within a size range. Matching rows (or just their size cell) get the
  alert's background colour, and an alert can play a short tick at a low, middle or high pitch
  when new trades match, so you can tell which alert is ringing. The top line now also shows buy/sell strength, the share of aggressive buying with older
  trades fading out, and you can set both the window for the trade rate and the strength's half-life.
- **Heatmap.** ATAS's order-book heatmap as its own panel: time runs left to right, price runs
  up, and the resting liquidity at each moment is coloured from cold to hot, with trades drawn as
  bubbles split into buy and sell. Settings follow ATAS Web: the cut-off percentiles
  that decide which orders show and which take the hottest colour, bubble size, clustering, sizing
  by volume or delta and pie or dominant fill, and switches for the best bid/ask lines, the depth
  bars beside the price axis and the volume strip. There are fifteen palettes, grouped as
  cold-to-hot, single-hue and diverging; the default is a cold-to-hot palette whose yellows and reds
  are softer than ATAS's, and ATAS's own is one of the choices. The picture follows ATAS: thin best
  bid/ask lines that pass under the bubbles, matte bubbles like ATAS X's desktop heatmap whose sell
  slice opens from the top, depth bars that join into one block, faint grid lines, and a monospaced
  axis with times to the millisecond; lines stay sharp at fractional display scaling. Bubbles, depth
  bars, lines and price labels use a calmer green and crimson than the rest of the app, the current
  moment is a thin grey line, bubbles start smaller than ATAS Web's, and bubbles too small to tell
  buying from selling are left out. While it
  follows live data the current moment sits at 85% of the width and the current book fades out to
  the right. The wheel zooms time (around the current moment while following, around the cursor
  otherwise), the wheel or a drag on the price axis zooms price, dragging pans, and **回到实时** or a
  double-click returns to live. When it opens, it fills in the last 15 minutes of the order book.
  Price grouping uses the same steps as market depth. A **2D / 3D** switch on the toolbar (also in
  the settings) lays the same picture flat and raises resting liquidity as terrain, so large orders
  stand up as walls you can compare by height as well as colour. The 3D view opens framed so the
  whole terrain, tallest walls included, fits in the panel whatever its shape, and it reframes when
  the panel is resized until you move the camera. In 3D, drag to orbit the camera,
  scroll to move closer or further away, right-drag to move along time and price (moving along time
  stops following live data, as a sideways drag does in 2D), and double-click to reset the camera and
  return to live. Trade bubbles float on the terrain above the price level they traded at, look
  the same as in 2D and get smaller in the distance. The best bid and ask lines run along the top of
  the terrain, climbing and dropping with the walls, and continue as dashed lines past the current
  moment, which is a faint plane standing across the terrain and fading out upwards. Walls in the
  current book rise and fall smoothly as orders are added or pulled. Price labels run
  along the current moment and time labels along the edge of the terrain nearest you, and they follow
  the camera as you turn it. The best ask and bid are marked among the price labels with the same red
  and green tags as in 2D, taking precedence over the ordinary labels and moving apart when they would
  overlap. The depth bars, the volume strip and the crosshair are 2D only.
- **All Prices.** ATAS's table of how much traded at every price level over a period: price,
  volume, number of trades, aggressive sells (Bid), aggressive buys (Ask) and delta, one row per
  level. Choose today, this week, this month, yesterday, last week, last month or a custom start and
  end in UTC; days start at 00:00 UTC like the daily candles, and while the period includes now new
  trades are added as they happen. Price levels can be grouped with the same steps as market depth.
  Click a column heading to sort by it and click again to reverse. As in ATAS, the largest volume
  and trade count are highlighted, the larger of Bid and Ask is bright and the smaller dim, and the
  largest positive and negative delta are shown in green and red. Right-click to export the table to
  CSV, reset the panel, duplicate it, change the instrument or open the settings, which include the
  same colours, font size, row height and number formats as time and sales.
- **Bid/Ask Tape.** ATAS's tape of what traded during each bid/ask spread. A new row starts whenever
  the best bid or ask changes and trades happen at the new prices; each row shows when it started,
  the bid and ask, the volume traded at the bid, inside the spread and at the ask, and the running
  delta (aggressive buys minus aggressive sells) for everything in the table. Trades through the ask
  or below the bid count on that side and are shown in their own colour. Freeze holds the picture
  still while trades keep arriving, and clear (Ctrl+R) empties the table and its delta without
  touching your settings; you can also export the rows to CSV and duplicate the panel. The buy, sell,
  inside-spread and through-the-spread colours are in the settings with the same appearance options
  as time and sales.
- **Order Book Delta.** OpenMarket's view of where liquidity is being added or pulled. Each price
  level shows one bar for how much resting size it gained (green, to the left) or lost (red, to the
  right) since the start of the period, with the latest price above the ladder. Choose 1 hour,
  4 hours, 12 hours or 1 day; the period is split into 12 steps aligned to the clock, so the
  current step is still running. Click a level to open a histogram of its change in each step,
  and point at a step to read its value; click it again to close. Like market depth, amounts switch
  between coins and dollars, price levels can be grouped, the wheel scrolls to distant levels and
  **回到中间** brings the best bid back to the middle. A decrease includes orders taken by trades as
  well as cancellations. Levels the book at the start of the period did not reach are shown faint
  with no bar, because their change is unknown; a note says so when that includes the current
  price.
- **Trades & Liquidations.** OpenMarket's feed of large trades and forced liquidations, with
  trades on top and liquidations below; drag the divider (or use the arrow keys) to share the
  height, or show just one of them. Each row shows the direction, venue, price, dollar amount and
  how long ago it happened; trades add the move in basis points from the previous order, and
  liquidations say whether longs or shorts were liquidated. Rows are coloured by side, with
  liquidations inverted as in OpenMarket: a long liquidation is a green row with an up arrow.
  Four thresholds per section hide anything below the first and shade larger rows more deeply,
  with the largest rows taller; a multiplier in the toolbar scales them all. Each section can
  play a sound for new rows. Spot instruments have no liquidations.
- **Volume Stats.** OpenMarket's 24-hour view of aggressive buying and selling. Two smoothed lines
  show the dollar volume bought and sold in each 30-minute step over the last 24 hours, with the
  space between them shaded in the colour of whichever side is ahead. The header shows the 24-hour
  total, its change against the previous 24 hours and the buy and sell totals; point at the chart
  to read one step instead, with its time and its change against the step before. Volume is
  converted to dollars at each step's typical price. Unlike OpenMarket, you can pick the instrument,
  link it to other panels and open more than one.
- **Liquidity Stats.** OpenMarket's 24-hour view of how much resting liquidity sits near the price.
  Two smoothed lines show the dollar value of bids and asks within 2.5% of the mid price, each
  30-minute step being the average of one book per minute. The header shows the book right now,
  its change against the last 30-minute average, and the bid and ask sides; point at the chart to
  read one step instead. Like Volume Stats, you can pick the instrument, link it and open more than
  one.
- **Market Stats.** OpenMarket's one-glance view of an instrument. The header shows the coin, its
  venue, the latest price and trades per second; below it, book depth shows the bid and ask
  liquidity within 2.5% of the mid price with a bar for which side is heavier, and volume flow
  shows the aggressive buying and selling over the last 24 hours with the same kind of bar. Each
  part has a sparkline of the last 15 minutes in 10-second steps; point at them to read all three
  at that moment. The depth and flow numbers match Liquidity Stats and Volume Stats.
- **Bar replay.** After TradingView's Bar Replay: press the replay button in a chart's toolbar to go
  back in time, for now on the simulated market. The pointer turns into scissors with a blue vertical
  line; click a bar to start there, or use "Select date…" (including the first available day) or a
  random bar, and pick a different start at any time. A control bar under the chart plays and pauses
  (Shift+↓), steps one bar forward (Shift+→), sets the speed and the replay interval (automatic, or a
  smaller one by hand), jumps back to real time, and closes. Replay either one chart or all charts;
  with all charts, every chart steps together and the market depth, tape and heatmap follow the replay
  time. Closing saves the session with the workspace, and the next time you open replay you can
  continue where you stopped, with the symbol and interval of every replayed chart restored. Renko, Range, footprint and TPO charts cannot be replayed. The chart
  status area shows when a chart is replaying; price alerts keep watching live prices only.
- **Watchlist.** OpenMarket's watchlist: lists of instruments with live prices, 24-hour change and
  24-hour volume, and prices that flash green or red as they move. Lists belong to your account and
  are shared by all workspaces — up to 50 lists of 250 instruments each, created, renamed,
  duplicated, cleared and deleted from the list picker. Add instruments from the symbol search
  (click to add, click again to remove, without closing it), sort by any column (each list
  remembers its sort), and narrow the list by asset class, exchange, market type or name. Link it
  with a chart and clicking a row, pressing Enter or moving with the arrow keys opens that
  instrument on the chart; Delete removes rows, Shift and Ctrl select several, and the row menu
  copies or moves them to another list. Open interest and funding columns can be switched on and
  show a dash when the data source does not provide them.
- **Price alerts.** Alerts on a price crossing up or down, once or every time, with an optional
  expiry and note, are checked trade by trade while the page is open (only one tab checks when
  several are open). Right-click the chart to add one at that price, press Alt+A to add one at the
  current price, or choose **添加告警…** on a watchlist row; the alert form picks up or down from
  where the price is. Active alerts are drawn on the chart as dashed lines that you can drag to a
  new price or double-click to edit, and watchlist rows show a bell with how many alerts they have
  and light up when one fires. When an alert fires, a popup with the instrument, level and trade
  price appears in the corner with a chime, in every open tab. Alerts and their trigger history
  belong to your account and are shared by all workspaces.
- **Alert sounds you can tune out.** Alerts and tape alerts share one family of sounds built on
  the familiar two-note chime, graded by urgency: a soft single tick for frequent tape alerts and
  the rising two-note chime for price alerts. The same sound never repeats within 0.4 seconds, and
  sounds always come with something on screen. The speaker at the right of the top bar mutes all
  sounds with one click and shows when they are off; right-click it, or open **Menu › Settings › Sounds**, to set
  the volume and hear each sound. The setting belongs to your account and applies to every
  workspace and tab.
- **Alerts panel.** All your price alerts in one list, as in TradingView's alert manager: each row
  shows the status (active, triggered, stopped or expired, with a coloured light), the instrument,
  the condition and how often it fires, the expiry, when it was created and when it last fired.
  Stop, resume, edit or delete an alert from the row, double-click it to edit, or click it to open
  the instrument on the linked chart; filter the list by status from the toolbar. A second page
  lists the trigger history with the trade price that fired each alert, and can be cleared. A third
  page gathers the alerts of every Smart Tape in every workspace, numbered as in the tape's own
  alert menu, showing the workspace and instrument of the tape (and its name if you renamed it),
  what each alert watches, its colour and sound, with an on/off switch for each.
- **Analysis components.** A new "分析组件" (Analysis) panel under Research shows small views that
  are computed live from market data, to make the numbers easy to read at a glance. Pick a tool
  from the toolbar: "收益与波动" (Returns and volatility) shows the linked instrument's last price,
  24-hour change, change over the period, the volatility of its returns and its largest drawdown,
  with a sparkline of closing prices and a histogram of returns coloured by sign; "自选的波动与回撤"
  (Watchlist risk) ranks the instruments of a watchlist by volatility, and clicking a row (or
  pressing Enter) switches the linked panels to that instrument. Choose the interval and the
  number of bars in the settings. Every number comes from the data feed — with no connection the
  panel stays empty — and nothing in these views can place an order.
- **Talk to OpenAlice.** The Connections dialog has an Agent section for OpenAlice running on the
  same computer: turn it on, change the address if yours differs from the default
  `http://127.0.0.1:47331`, and the status light shows the OpenAlice version once it is reachable
  or says why it is not; only one agent is connected at a time. The new "会话" (Session) panel under OpenAlice is a conversation with it:
  your first message starts a new session that the panel remembers across reloads, replies stream
  in as formatted text, and the agent's thinking and tool calls fold into one line each that you
  can open to see the arguments and results. When the agent needs your permission or an answer, a
  card stays pinned above the message box with the agent's own choices; while it is working the
  send button becomes Stop. Without a connected agent the panel stays empty. What the agent says is
  advice only — nothing in this panel can place an order.
- **Live panels that stay smooth.** Market depth, time and sales, the heatmap, all prices, the
  Bid/Ask Tape, Order Book Delta and the three stats panels receive their data and draw in a
  background worker, so they keep updating at full speed even while the rest of the interface is
  busy.
- **An agent interface.** `window.katana` reads application state, changes panels and edits
  watchlists and price alerts through the same controller as the UI, with an action log.
- **Honest empty states.** Panels without a connection, an instrument or an implementation say
  so; the application never shows sample data. A panel set to a symbol the data source does not
  list (a typo, or a delisted contract) says the symbol is unknown and offers the symbol search,
  instead of loading forever.
- **A failing panel stays contained.** If a panel runs into an error, only that panel shows it,
  with a Reload button; the other panels and the workspace keep working. Changing the panel's
  symbol or settings tries again.
- **Type a number on the chart to change the interval.** With the chart focused, the first key you press decides what
  opens: a letter opens the symbol search as before, and a digit or a comma opens a small "改周期" (change interval)
  box. The digit is already in the box and you keep typing: a bare number is minutes (up to 1440), and a suffix picks
  the unit — `s` seconds, `m` minutes, `h` hours, `d` days, `w` weeks, and a capital `M` for months (`45s`, `3h`,
  `2w`, `6M`). 60 minutes becomes 1 hour and 1440 minutes becomes 1 day. Enter switches to it and Esc closes the box
  without changing anything; a value that is not allowed (0, 1441, `61s`, `7x`) says why right in the box and cannot be
  confirmed. It also works while a non-time bar type such as Range is selected, and switches the chart back to time bars.

### Changed

- **Keyboard focus stays visible and returns where you were.** Closing the symbol search, the indicator library or a
  panel's own dialogs puts focus back on the control that opened it, and closing a pane with its header Close button
  moves focus to the neighbouring tab, as Delete does. The chart plot, text and quantity fields and keyboard-highlighted
  menu items now show the same 2 px orange focus ring as every other control.
- **Number fields are a single box you can drag.** The slider and the − / + buttons are gone from every number
  setting: type a value, press ↑ / ↓ to step, or press and drag left and right on the field to change it (Shift for
  coarse steps of ten, Alt for fine ones). Values outside the allowed range are clamped, and screen readers announce
  the field as a spin button with its value, range and unit.
- **Switches are real toggles.** On/off settings use a track and a sliding knob instead of a text label.
- **Footprint and TPO use TradingView's Chinese names.** The chart type menu, the settings tabs and the hotkey list
  call them 成交量轨迹 and 时间价格机会（TPO）; Order Flow keeps its English name. Some labels that mixed English into
  Chinese (回撤, 时间柱（分钟）, 反转格数, 价位合并) now read in Chinese, with the bar type explained in a hint line,
  and the footprint content, display mode and colour drop-downs use Chinese names (e.g. 整行, 成交量分布, 纯色), keeping
  order-flow terms such as Delta, Bid and Ask.
- **The Sounds dialog is now a page of the Settings window.** Open it from **Menu › Settings › Sounds**, or by
  right-clicking the speaker in the top bar. The switch, volume and test buttons work as before.
- **A redesigned Connections window.** Menu › Connections is now a settings-style window with a side list: Market data,
  Trading accounts and Agents. Each data source is a card with its logo, name, a one-line status and a single Connect
  or Disconnect button, with details folded away and a search box once there are many; the "N connected" count now
  matches the cards that actually say Connected. The Trading accounts page holds the OKX demo-trading account and says
  that live accounts are not open yet instead of showing a disabled button. The Agents page gives you one sentence to copy to your Agent, shows "waiting for your Agent" until
  it connects, then lists each connected Agent with its permission preset right on the row.

- **Local service status moved into a popover.** The "Connected to local service" indicator at the top right now opens a
  small panel with the status, version and quote channel; when something is wrong the indicator changes color and the
  panel says what to do, with a Recheck button. The "Quote channel" label no longer wraps into a vertical column.

- **Prices, quantities and amounts are written the same way everywhere.** The position book, orders, trades,
  accounts, the replay trading panel, the journal and the close confirmation all show prices with thousands
  separators and the instrument's own number of decimals (`81,703.0`), average prices with up to two more decimals,
  quantities with the decimals of the quantity step (`0.010`), and amounts with the decimals of their currency
  (2 for USD and stablecoins, 0 for JPY). Fees are never rounded.
- **A replay account is valued only with the replay moment's price.** The position book and the accounts table used
  to price replay positions with the live quote, so the same position showed three different floating results across
  the replay panel, the book and the close confirmation. They now all agree. When the accounts in a group are priced
  differently, the group row leaves its price blank instead of showing one of them.
- **The "estimate" badge is grey.** Orange is kept for things that need attention, such as positions missing a price.
- **"小部件" is now called "面板" everywhere.** The New menu, the empty-pane prompt ("选择一个面板") and the pane
  context menu ("替换面板") all use the same word. Panel tabs for the account tables (仓位, 订单 and the like) no longer
  repeat the linked symbol, since their data is not per symbol.
- **The order quantity box moved next to the Buy and Sell buttons.** It used to sit beside the symbol in the
  toolbar with a red border while empty. It is now the box between Sell and Buy under the chart legend (as on
  TradingView); leave it empty to use the instrument's default size, which it shows as a grey hint.
- **Toolbar labels are in Chinese.** "DOM Trader" is now "盘口交易" and "Group" is "联动组"; names of chart types such
  as Footprint stay as they are.
- **Breaking: `window.katana` now starts with `connect`.** The page has only `version` and
  `connect({ kind, name, session? })`; connect first and call everything on the handle it returns
  (`const k = window.katana.connect({ kind: 'script', name: 'my-bot' })`, then `k.describe()`). There are no
  calls without an identity any more. `execution.pending()` is replaced by `pending()`, which lists the
  Agent's own pending items of every kind (changes waiting for approval, orders, ledger entries), and
  `history()` now returns only that Agent's own records.
- **Breaking: when an Agent is set to Ask, opening an account, adding an instrument, renaming an account and writing a
  note on a trade also wait for your approval.** Before, these took effect straight away; only executions,
  orders and cash movements waited.
- **The Market Replay panel is gone.** Replay now lives in the chart (see Bar replay), and the amber
  replay badge in the top bar is replaced by a replay mark in the chart's status area.
- **Breaking: the favourite-interval keys are now Alt+1 to Alt+0.** The bare digits 1–0 used to switch to the
  Nth favourite interval; they now start typing an interval (see above), as on TradingView. Alt+1…Alt+0 do what
  the digits did.

### Removed

- **Chart settings that had nothing behind them.** The chart's "交易会话" (trading session: 24/7,
  regular, extended) button and setting, the "市场时段" (market sessions) page with "显示市场时段",
  the time axis's "盘前盘后阴影" (pre- and post-market shading) and "时段色带" (session bands), and the
  "事件" (events) page with "显示市场事件" and "时间轴事件标记" are gone. Choosing them changed nothing on the chart: trading hours, pre-market
  hours and market events have to come from the data source and no data source provides them. Saved
  workspaces that still carry these settings open as before and ignore them. They can return once a
  data source supplies the information.
