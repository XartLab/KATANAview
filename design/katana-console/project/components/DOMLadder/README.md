# DOMLadder

> **本卡预览是可运行的实装（2026-10-04）**：ATAS Smart DOM / DOM Trader 的能力按 `docs/ux/atas-capture/dom-ladder.md` 与 atas.md §2.4 逐项搬，操作换成我们的方式。**列（B 节 21 项）**：Price · Bids / Asks（Volume / Number of applications / Average volume 三模式）· Bid/Ask Ladder 单列 · My Buy / My Sell Orders（× 撤、拖拽改价）· Queue（排队估算，标「估算」+ ATAS 原话 tooltip）· PNL & Orders（ticks / cash / pct）· Latest trade quantity · Histogram profile · Trades（Volume / 主买 / 主卖 / Delta）· Buy Current Trades / Sell Current Sales（2.5s 自清规则）· Depth changes（Pulling & Stacking / Stacking / Pulling，2s 窗口）· Notes；列显隐 + 拖列头排序（localStorage）。**DOM Trader 四种模式**：Only DOM / Liquidity map / Orderflow (eclipses) / Orderflow (blocks)。**工具条（A 节）**：标的 chip（三个 fixture）· PAPER 账户 chip · TIF 禁用下拉（预留）· 手数预设 1/5/10/25 + 输入 · Exit（预留，经 ExitStrategy）· 列 · 仓位 LCD（FLAT / +N / −N）· 盈亏 LCD · Reverse / Flatten（确认框）/ Cancel All · **Lock trading 默认锁定** · 居中 / 自动居中。**交易语义**：锁定时点买量 / 卖量只提示「演示模式：交易已锁定」；解锁后点买量 = 买限价**草稿**、点卖量 = 卖限价草稿（越过现价标 STOP）、右键 = Stop 草稿、↵ 提交到引擎的 PAPER 撮合（排队估算 + touch 成交）、右键自己的单 = 撤、拖自己的单 = 改价、`mkt` 市价。**数据边界**：L2 快照 + 有序增量 + 序列状态在引擎 reduce；gap → 停算派生列 → 请求快照 → resyncing → 原子替换 → live；stale / disconnected 由前端按心跳**侦测**（不是贴标签）；`state unsupported` 退回 L1-only，不画假深度；回放是同一条流，交易按钮禁用。命令 `/`：`col · cols · mode · bids · chg · trades · pnl · agg（1/2/5/10，⌘滚轮）· depth · center · auto · lock · qty · sym · order · submit · mkt · cancel · flatten · reverse · clear trades|profile|dc · note · state · replay · stop · agent · artifact`。对外 `window.KDOM = {run, settings, cols, artifact, state, data}`；`artifact()` 输出 tools.md §2 的 DOMArtifact。帧→绘制 p95 ≈ 15ms（24 行 × 10 列，只 patch 变化的格）。预览带 FIXTURE 标；成熟度 **IMPLEMENTED**，未到 FIXTURE VERIFIED（固定 fixture 文件、验收表待补；验收线见 `docs/ux/atas-capture/dom-ladder.md` §验收标准）。

盘口梯子（ATAS Smart DOM 的对应）。价格列居中，左买右卖，外侧是自己的挂单列，右侧成交量与深度变化。可直接下单。站在 DataGrid 之上，价格行由 TanStack Virtual 虚拟化。

## 列（可配置、可拖排）

| 列 | 内容 | 颜色 |
|---|---|---|
| 买单 / 卖单 | 自己在该价位的挂单 | `order-own` amber 描边 + 文字，与买卖色都不冲突 |
| 买量 / 卖量 | 挂单量，三档强度 | `bid-100/200/bid`、`ask-100/200/ask`，按分位 |
| 价格 | 居中，`bg-000` 凹陷；最新价行 `poc` 底 + `bg-000` 文字 | |
| 变化 | Pulling（撤）/ Stacking（加）：窗口内净变化 | `signal-green` 加 / `signal-red` 撤 / `ink-300` 0 |
| 成交 | 当日该价位累计成交，背景点阵条（`seq-200`）= 成交量轮廓 | |
| 买卖价差行 | 4px `bg-100` 间隔 | |

## 交互（ATAS 的精华，一条不少）

- **点击买量列 = 在该价位挂买单，点击卖量列 = 挂卖单**（需在页脚开启"点击下单"拨杆，默认关）；自己的挂单出现在外侧列。
- **拖动自己的单到另一价位 = 改价**；拖出梯子 = 撤单；双击 = 撤单。全部走 `order.*` 命令 → 确认（可设"快速模式"跳过确认，但实盘账户下快速模式每次会话重新确认一次）。
- **跟随 / 锁定**：跟随时最新价行保持在视窗中线，有新价用 `snappy` 滚动；锁定后手动滚动，顶部出现"回到现价"按钮。
- 滚轮 = 滚动价格；⌘ + 滚轮 = 改聚合档位（0.01 / 0.05 / 0.10 …），档位变化整表 `gentle` 重排。
- 深度变化列有计算窗口（默认 2s）与重置规则；断线重连后清零，不出现假撤单。
- 悬停一个价位 → 整行高亮 + tooltip（累计买卖、成交、自己的单）。

## 状态

- 无 L2：梯子显示"无深度数据"空态，不画假深度。
- 深度不足（只有 5 档）：页脚 `深度 5/10`，其余行 `ink-400` 占位。
- 账户模式：页脚始终显示"模拟账户 / 实盘账户"，实盘为 amber 文字 + LED。

## 规则

- 买卖色是 `bid` / `ask`，永远不是 `pnl-up/down`；买在下卖在上符合涨在上的数字直觉（§22）。
- 价格列两侧 16px，买卖量列之间 12px（§3）；点击下单目标行高 ≥ 22 且整行可点。
- 周边提示：大单到达用整行亮度脉冲，不靠颜色（§16）。
- 下单路径：梯子 → `order.place` 命令 → 确认 → 执行网关。梯子不直接连券商。
- 快速模式不能绕过执行网关的风控拒绝。

## 谁提供什么

- 组件：levels[{price,bid,ask,vol,delta}]、last、ownOrders、aggregation、follow、clickToTrade、accountMode、window。
- 数据：MarketAPI 的 L2 快照 + 增量；订单事实来自账户服务，不从本地点击推断。

## ATAS 对照补齐（2026-10-03，atas.md §2.4）

- 列补齐：Common 11（Price · Bids · Asks 三模式 Volume / Number of applications / Average volume · Bid/Ask Ladder · My orders · My buy / sell orders · Queue · PNL & Orders · Latest trade quantity · DOM trader）；Analytical 10（Histogram profile · Trades · Buy Current Trades · Sell Current Sales · Depth changes 三模式 Pulling And Stacking / Stacking / Pulling · Notes · Liquidity map · Order Flow · Footprint · Rolling Footprint）。列可拖序、可隐藏，模板走 Workspaces。
- 交易语义：Simple / Manual Order Entry 两套点击逻辑（左键限价、右键 Stop、本方 / 对手价）、MKT 按钮、拖拽改单、Cancel All / Cancel Bids / Cancel Asks、Flatten、Reverse、SL/TP 放置模式（经 ExitStrategy）、One-Click Mode、Lock trading、TIF；页脚迷你下单条（数量预设 1–5）。
- 设置：Auto-center 间隔与速度、Center Line、Depth Count、Price Digits、Flash、Stop Limit Slippage、Stop as StopLimit、Close Outstanding on flat、Design mode。
- 全局绘图对象（水平线 / 射线 / Highlight Y / 矩形）经 `ChartSurface` 画到梯子上；MBOTrackers 事件按行标记；`priceRange` 槽位与图表 / 热力锁定。
- 热键进 Preferences 的 DOM 组（不预设默认值，用户显式绑定并确认）。
- 优先级：P0 交易语义 + Pulling/Stacking + 页脚；P1 分析列。
