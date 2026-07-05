# DOM Ladder（Smart DOM / DOM Trader）实现级规格

对标 ATAS **Smart DOM**（经典逐档挂单簿）与 **DOM Trader**（高速刮头皮变体，含 Liquidity Map / Orderflow 内嵌模式）。本文覆盖两者的列、按钮、交互、状态与验收标准；KATANAview P0/P1 只做 fixture 回放 UI，不接真实成交。

---

## 参数表

### A. 顶部工具条（Smart DOM 模块条，20 个元素，来源 `dom-overview`）

| 参数名(English key) | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `instrumentTicker` | 点击切换标的 | 任意已连接标的 symbol 字符串 | 当前图表标的 | 做：可点击 chip，切换 fixture symbol 列表（3-5 个假 symbol） |
| `scaleFunction` | 缩放功能（另有独立文档 Scale function，未抓取全文） | 缩放比例 | 未知 | 预留 schema：`scale: number` 字段占位，不接交互 |
| `cloneWindow` | 克隆当前 DOM 为新窗口 | — | — | 不做：P0/P1 单实例面板，无多窗口克隆需求 |
| `layoutSelection` | 选择 Layout（工作区布局） | 已保存 layout 列表 | 无 | 不做：见 `templates-presets.md`，DOM 内不重复实现 |
| `windowGrouping` | 窗口分组（联动同组标的） | group id | 未分组 | 不做：P0 单面板，无跨面板联动总线需求（superseded by kd-feed 单时钟） |
| `smartDomSettings` | 打开设置面板（齿轮图标） | — | — | 做：打开设置 Modal/Drawer，tab 化（Columns / General / Templates） |
| `topmost` | 窗口置顶（悬浮于其他窗口之上） | on/off | off | 不做：Web 单页应用无操作系统级窗口层级概念 |
| `tradingAccount` | 选择交易账户 | 已连接账户列表 | 默认账户 | 做：显示假账户 chip「PAPER · Fixture」，不可切换 |
| `orderDuration` | 订单有效期 | `DAY`（至收盘）/ `GTC`（撤销前有效） | 未文档化 | 预留 schema：`orderDuration: 'DAY' \| 'GTC'` 字段，UI 显示为禁用下拉 |
| `fastVolumeInput` | 快捷批量输入按钮组（预设手数） | 用户自定义手数按钮 | 未文档化 | 做：静态手数按钮组 1/5/10/25（仅视觉，点击不下单） |
| `volume` | 手动手数输入框 | 正整数 | 未文档化 | 做：可编辑数字输入框，值仅本地状态，不触发交易 |
| `exitStrategy` | 打开自动止盈止损策略面板 | 见 `hotkeys-riskgate.md` 参数表 | — | 做：打开只读 Mock 面板，显示 Simple/Multi-Level 两 tab，全部禁用 |
| `domColumns` | 打开列选择/排序面板 | 见下方 B 节列清单 | — | 做：列显隐 + 拖拽排序（本地 state 持久化到 localStorage） |
| `reverse` | 反手：市价平仓并反向开同等仓位 | — | — | 做：按钮渲染 + 点击触发确认 Modal（"FIXTURE PLAYBACK：交易已锁定"），不执行 |
| `flatten` | 一键平仓：撤销全部挂单+市价平掉当前仓位 | — | — | 同上，做 UI+锁定提示 |
| `cancelAll` | 撤销当前标的+账户下全部挂单 | — | — | 同上 |
| `ocoGroup` | OCO 分组：组内一单成交/撤销，其余自动撤销 | 分组 id，无固定上限（文档未给出） | 未分组 | 预留 schema：`ocoGroupId?: string` 字段，UI 显示分组色带但不允许创建新组 |
| `lockTrading` | 锁定交易，防止误触点击下单 | on/off | **off（未锁定）** | 做，但 v1 反转默认值：P0/P1 **默认锁定**，此为产品红线（见状态模型） |
| `positionStatus` | 显示 `FLAT` 或仓位方向/数量 | `FLAT` \| `+N`（多）\| `-N`（空） | `FLAT` | 做：只读展示，数据来自 kd-feed 假仓位状态（默认 FLAT） |
| `center` | 将价格居中显示（双击 Price 列同效） | — | — | 做：点击后价格阶梯滚动使当前 mid price 回到可视区域垂直中心 |

### B. DOM 列清单（详尽，来源 `dom-columns` + `dom-trader`）

| 列名(English key) | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `price` | 价格档位；同时反映最新成交价、持仓量/方向/均价 | tick 对齐的价格序列 | 显示，居中锚定 | 做：核心列，必须实现；双击=居中（见交互枚举） |
| `bids` | 买盘挂单量，显示模式：Volume（挂单量）/ Number of applications（挂单笔数，依赖数据源）/ Average volume（量/笔数） | 三种子模式 | Volume | 做 Volume 子模式；Number of applications 预留 schema（fixture 无"笔数"概念，标注 推断：真实盘口逐笔在 fixture 下不可行） |
| `asks` | 卖盘挂单量，同 Bids 三种子模式 | 同上 | Volume | 同上 |
| `bidAskLadder` | 单列内同时显示 Bid 和 Ask（左右分栏） | — | — | 做：作为 Bids+Asks 的合并显示 variant，列配置里可切换 |
| `myOrders` | 显示当前标的下我方全部买/卖挂单（限价+止损） | — | — | 做：Mock 挂单点渲染在对应价位（读 fixture 假挂单列表），永远只读 |
| `myBuyOrders` | 仅显示我方买方向挂单 | — | — | 做：`myOrders` 的过滤 variant |
| `mySellOrders` | 仅显示我方卖方向挂单 | — | — | 做：同上 |
| `queue` | 显示排在我方挂单前面的申报量（**注**：交易所不提供真实排队数据，此列为模拟器，数据近似，成交顺序不保证） | 近似值 | — | 不做真实排队算法；做：固定占位符/灰态展示 + tooltip 注明"emulated, ATAS 官方原话：exchange does not provide data for the queue of submitted orders" |
| `pnlAndOrders` | 显示盈亏与挂单（可展开详情） | 货币/百分比/tick 三种计价（来自 DOM Trader PnL 设置） | Ticks | 做：只读展示，三种计价模式可切换（视觉），数值来自 fixture |
| `latestTradeQuantity` | 最新一笔成交的数量 | 正整数 | — | 做：随 kd-feed tick 更新的高亮闪烁数字 |
| `domTrader` | DOM Trader 专属列（文档未展开描述，表格空白） | — | — | 推断：为 DOM Trader 面板的价格/挂单一体化列，等价于下方"Liquidity Map / Orderflow"模式的容器；不单独实现为独立列，改为 DOM Trader **模式**（见 D 节） |
| `histogramProfile` | 成交量/笔数/主动买卖直方图（柱状或数字） | Histogram \| Numbers | Histogram | 做：柱状图 variant，数据源=fixture 累计成交分布 |
| `trades` | 成交量、笔数、主买/主卖、Delta、持仓量，可配置统计周期；子项：Open interest（未平仓合约，仅俄罗斯市场实时）/ Volume / Purchases（主买）/ Sales（主卖）/ Intraspread transactions（价差内成交）/ Transactions above ask（可能提示滑点）/ Transactions below bid（可能提示滑点） | 周期可配置 | 未文档化 | 做核心子项 Volume/Purchases/Sales/Delta；Open interest 标注 不做（无俄罗斯市场语义，fixture 无此数据源）；above-ask/below-bid 标注 推断实现（fixture 极端 tick 可模拟） |
| `buyCurrentTrades` | 实时买方成交流；自清空模式：bid 恢复后清除旧数据，除非在 2.5 秒内 | 时间窗口 2.5s（文档明确数字） | 2.5s | 做：完整还原 2.5s 阈值作为 v1 参数，可在 schema 中暴露 `staleWindowMs: 2500` |
| `sellCurrentSales` | 实时卖方成交流，清空逻辑同上 | 同上 2.5s | 2.5s | 同上 |
| `depthChanges` | 追踪各价位挂单的新增/撤销 | — | — | 做：以 +/- �make微动画表示挂单量变化方向，数据来自 fixture 逐帧 diff |
| `notes` | 交易员自定义备注 | 自由文本 | 空 | 做：本地 localStorage 持久化的按价位备注，不同步后端 |
| `liquidityMap` | 显示流动性分布（可展开描述，DOM Trader 核心模式之一） | 见 D 节 Liquidity Map 参数 | — | 做：完整实现，见下方 D 节 |
| `orderFlow` | 聚焦买卖量本身（不做深度可视化，偏 raw 数字） | — | — | 做：作为 DOM Trader 简化模式 |
| `footprint` | 显示临时价格簇的完整买卖信息（DOM 内嵌 footprint，非独立图表） | 见 `footprint.md` 完整参数 | — | 不做：P0/P1 footprint 只在独立 Footprint 面板实现，DOM 内嵌 variant 推迟（理由：重复实现成本高，且当前 kd-feed 架构下 footprint bar 生成逻辑已独立于 DOM lane） |
| `rollingFootprint` | 显示最近 N 秒内的活动（滚动窗口 footprint） | N 秒可配置 | 未文档化 | 不做，理由同上 |

### C. DOM 设置面板 - General/Columns/Templates 三个 tab（来源 `dom-columns`, `dom-templates`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `columnsOrder` | 列的显示顺序 | 拖拽排序 | 出厂顺序 Price/Bids/Asks/... | 做：拖拽重排，state 存 localStorage |
| `columnsVisibility` | 每列显隐开关 | 显示/隐藏 | 全部核心列显示 | 做 |
| `templateLoad` / `Save` / `Add` / `Delete` / `Rename` / `Reset` / `Defaults` / `Export` / `Import` | 见 `templates-presets.md` 完整交互枚举 | — | — | DOM 内只做入口按钮，实际存取逻辑统一在 templates-presets 模块 |

### D. DOM Trader 专属参数（来源 `dom-trader`，25.5KB 页面，刮头皮变体）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `autoCentre` | 自动居中当前价格 | on/off | 推断：on | 做：toggle，联动 `center` 行为 |
| `mode` | DOM Trader 显示模式 | `Liquidity map` \| `Orderflow (eclipses)` \| `Orderflow (blocks)` \| `Only DOM` | 未文档化 | 做全部四种 mode 作为可切换 variant（视觉皮肤，同一份 fixture 数据） |
| `liquidityMap.colorScheme` | 流动性热力配色方案 | 多套配色（同 `heatmap-depthmap.md` 的 20+ 配色，推断共享同一色板资产） | 未文档化 | 做：复用 heatmap 模块的色板选择器组件 |
| `liquidityMap.upperCutoffPct` | 最大成交量的截断百分比（超过此比例视为"满值"，避免单一巨量拉爆全部色阶） | 百分比 0-100 | 未文档化 | 做：数字输入 + 滑杆 |
| `liquidityMap.contrast` | 对比度调整 | 数值范围未文档化 | 未文档化 | 做：滑杆，推断范围 0-100 |
| `liquidityMap.smoothing` | 平滑模式 | `Auto` \| `Manual` \| `None` | 未文档化 | 做三态切换 |
| `liquidityMap.animationSpeedMs` | 动画速度 | 毫秒数 | 未文档化 | 做：数字输入，v1 默认 300ms（推断，供手感样本校准） |
| `liquidityMap.logScale` | 对数刻度开关 | on/off | 未文档化 | 做 |
| `liquidityMap.transparency` | 透明度 | 0-100 | 未文档化 | 做 |
| `liquidityMap.bestBidAskStyle` | 最优买卖价的颜色/线型/线宽 | 颜色选择器 + 线型下拉 + 数字 | 未文档化 | 做 |
| `trading.pnlDisplay` | 盈亏显示单位 | `Ticks` \| `Cash` \| `Percent` | 推断 Ticks | 做三态切换 |
| `trading.positionBorderStyle` | 仓位边框样式 | 颜色/线宽 | 未文档化 | 做 |
| `trading.buyColor` / `sellColor` | 买卖方向配色 | 颜色选择器 | 平台默认绿/红（推断，需用户手感样本确认具体色值） | 做，v1 先用 `--term-up` / `--term-down` token（用户既有约定："涨跌色恒定涨=--term-up"） |
| `trading.calcMode` | 盈亏计算方式 | `First in-first out` \| `Last in-first out` | 未文档化 | 预留 schema，不做交互（fixture 单一简化仓位模型，无需 FIFO/LIFO 区分） |
| `dom.askBidsBackgroundColor` | Ask/Bid 背景色 | 颜色选择器 | 未文档化 | 做 |
| `dom.textColor` | 文字颜色 | 颜色选择器 | 未文档化 | 做 |
| `dom.filterOptions` | DOM 内数值过滤（如隐藏小于阈值的挂单量） | 阈值数字 | 未文档化 | 预留 schema |
| `grid.minorMajorLevels` | 网格线主/次级间隔 | 数字 | 未文档化 | 做：影响价格阶梯的分隔线密度 |
| `mouseRuler` | 鼠标测距尺 | on/off | 未文档化 | 不做（P1 之后再评估，非核心阅读盘口能力） |
| `hotkeysBinding` | DOM Trader 专属热键绑定 | 见 `hotkeys-riskgate.md` | — | 统一在 hotkeys 模块管理 |
| `lotsDisplay` | 手数显示格式自定义 | 数字格式化规则 | 未文档化 | 不做，理由：千位分隔/单位缩写等格式化细节优先级低于结构性列 |

---

## 交互枚举

1. **点击 Instrument ticker** → 打开标的切换器（chip 下拉），选择后整个 DOM 重新锚定新 symbol 的价格序列。
2. **点击设置齿轮图标（Smart DOM settings）** → 打开设置 Modal，默认落在 Columns tab。
3. **右键点击 DOM 任意区域（除交易列外）** → 弹出 Context Menu，含：`Lock trading` / `Design mode`（自定义按钮尺寸/颜色/文本/布局）/ `Show all elements`（恢复所有隐藏元素）/ `Settings` / `Clone window`。
4. **双击 Price 列** → 价格阶梯居中滚动，使当前 mid price 回到可视区垂直中心（文档原话："You can also center the spread by double-clicking the price column in the DOM."）。
5. **点击 Center 按钮** → 效果同上，可选作用域"仅本 DOM"或"联动全部 DOM"（"center the spread in one or all DOMs"）。
6. **左键点击 Bids/Asks 某价位单元格** → （真实交易语义：挂限价单）v1：弹出"FIXTURE PLAYBACK：交易已锁定"提示，不提交订单。
7. **右键点击已有挂单价位** → 撤销该价位挂单（"Right-click an order at its price level"）；v1 同样拦截+提示。
8. **点击 My Buys/My Sells 列内的 X 图标** → 撤销该笔挂单；v1 拦截+提示。
9. **点击 Cancel All** → 撤销当前标的+账户下全部挂单；v1 拦截+提示，Modal 文案强调"演示模式"。
10. **点击 Flatten** → 撤单+市价平仓；若"One-Click Mode"关闭则先弹出确认对话框（文档原话："If One-Click Mode is disabled, ATAS displays a confirmation dialog"）；v1：始终展示确认 Modal（因为交易锁定），确认按钮本身仍不执行任何真实动作。
11. **点击 Reverse** → 平仓并反向开等量仓位；同上确认流程。
12. **点击 Lock trading（工具条图标或右键菜单）** → 切换锁定状态，锁定态下所有交易列点击均不响应（连确认框都不弹，直接静默或轻提示"交易已锁定"）。
13. **拖拽列宽边界** → 调整列宽，state 持久化。
14. **拖拽列头** → 重排列顺序。
15. **鼠标悬停 Liquidity Map / Orderflow 模式下的价位色块** → 显示 tooltip（价格、挂单量、色阶百分位）。
16. **DOM Trader：鼠标悬停某价位并左键/右键点击** → 挂单或市价进场（文档原话："hover over limit levels and left/right-click to place orders or enter positions with market orders"）；v1 拦截+提示。
17. **DOM Trader：点击订单右侧的叉号** → 撤销订单；v1 拦截+提示。
18. **DOM Trader：鼠标悬停区块垂直边界并拖拽** → 调整面板内子区域高度比例（"hover over the vertical edges to resize horizontal sections"）。
19. **DOM Trader：进场后显示"ping"标记** → 在进场价位短暂高亮/动画标记（"displays your ping after entering positions or placing limit orders"），v1：即便交易被拦截，仍可在"模拟点击"后短暂展示 ping 动效以验证视觉反馈链路（不代表真实成交）。
20. **鼠标滚轮在 DOM 阶梯上滚动** → 推断：滚动浏览更多价位档位（文档未明确描述 DOM 内滚轮语义，区别于 Footprint 模式切换的滚轮用法）；标注 推断。
21. **点击 OCO Group 按钮** → 将当前多笔挂单归入一组，组内一单成交/撤销则其余自动撤销；v1：仅展示分组 UI 与色带，不允许真实创建新组（禁用态 + tooltip 说明）。
22. **点击 Design mode（来自右键菜单）** → 进入编辑态，可调整按钮尺寸、颜色、文案、布局；v1 P1 阶段预留入口，P0 不实现编辑器本体。
23. **点击"Show all elements"** → 恢复所有被隐藏的 UI 元素（说明 DOM 支持逐元素隐藏，隐藏交互本身文档未详述，推断为右键单个元素→"Hide"）。

---

## 状态模型

| 状态 | 触发条件 | 视觉要求 |
| --- | --- | --- |
| **empty** | fixture 尚未加载/symbol 未选择 | 阶梯区域显示骨架屏占位条（价格列灰色矩形 × 12 行），工具条按钮全部 disabled |
| **loading** | fixture 数据源正在初始化（kd-feed 订阅建立中） | 阶梯区域显示 spinner + "正在连接 FIXTURE PLAYBACK..." 文案，不显示假数据 |
| **fixture playback（默认态）** | 正常运行态，`FeedStatus.mode === 'FIXTURE PLAYBACK'` | 顶部常驻黄底黑字徽章「FIXTURE PLAYBACK」，不可关闭；DOM 阶梯正常刷新，价格/挂单量随 kd-feed 帧跳动 |
| **live** | 未来 S1 阶段真实数据源接入后（P0/P1 不实现，仅预留状态位） | 徽章变为绿底「LIVE」；预留 CSS class，不写实现逻辑 |
| **paper** | 用户模式切换为"模拟盘"（若产品后续引入） | 徽章「PAPER」，工具条不再显示"交易已锁定"提示而是"模拟成交"提示；P0/P1 不实现，仅预留 |
| **disconnected** | kd-feed 心跳丢失/序号（seq）停止递增超过阈值 | 徽章变灰「DISCONNECTED」+ 阶梯数据冻结在最后一帧并叠加半透明遮罩 |
| **locked trading（P0/P1 默认值）** | 应用启动即默认锁定（产品规则：P0/P1 无真实交易） | Lock trading 图标常亮为"已锁定"视觉（如挂锁图标闭合），所有交易列点击一律弹出/toast"演示模式：交易已锁定" |
| **position open** | fixture 假仓位状态 ≠ FLAT | Position status 显示 `+N` 绿色或 `-N` 红色；工具条 Reverse/Flatten 按钮从 disabled 变为"可点击但仍触发锁定提示" |
| **orders open** | fixture 假挂单列表非空 | My Orders 列显示对应价位的挂单标记；Cancel All 按钮从 disabled 变为"可点击但仍触发锁定提示" |
| **replay** | 用户拖动 fixture 时间轴回看历史帧（若实现回放控制条） | 顶部徽章追加「REPLAY @ HH:MM:SS」子文案，阶梯冻结在指定历史帧，工具条交易类按钮全部 disabled（回放态不可"交易"） |

---

## 验收标准

1. 冷启动到 `fixture playback` 状态首帧渲染完成 ≤ 800ms（从组件挂载到阶梯首次绘制价格列非空），以 Performance API `mark`/`measure` 打点验证。
2. 阶梯刷新帧率：kd-feed 每次 tick 广播到 DOM 完成重绘的延迟 ≤ 100ms（对齐 `BASE_INTERVAL_MS = 500` 的一半，保证视觉不掉帧）；用 `requestAnimationFrame` 时间戳采样验证。
3. 顶部「FIXTURE PLAYBACK」徽章在正常运行状态下必须 100% 时间可见，不存在任何交互路径能将其隐藏或关闭（代码审查 + E2E 测试：遍历所有右键菜单项、设置面板选项，均无"隐藏徽章"选项）。
4. 列清单中标记"做"的列（Price/Bids/Asks/Bid-Ask Ladder/My orders/My buy/My sell orders/PNL & Orders/Latest trade quantity/Histogram profile/Trades/Buy-Sell Current Trades/Depth changes/Notes/Liquidity Map/Order Flow）全部可通过设置面板独立显示/隐藏，隐藏后重新打开该列不残留在 DOM 树中（用浏览器 DevTools Elements 面板核查节点数量变化）。
5. 双击 Price 列后，300ms 内当前 mid price 所在行的屏幕像素 Y 坐标与阶梯容器可视区中心的偏差 ≤ 8px（用 `getBoundingClientRect()` 断言）。
6. 点击 Flatten / Reverse / Cancel All 任一按钮，100% 触发"演示模式：交易已锁定"提示（Modal 或 Toast），且断言页面在此期间没有发出任何网络请求（`preview_network` 校验 0 条新增 XHR/fetch）。
7. Lock trading 图标状态与实际交易列可点击性联动一致：图标为"已锁定"时，所有 Bids/Asks 单元格 `pointer-events` 效果上等价于禁用（点击后无状态变化，仅提示），E2E 测试对至少 5 个不同价位单元格验证。
8. `Buy Current Trades` / `Sell Current Sales` 列的自清空窗口精确为 2500ms（±50ms 容差），用受控 fixture 时间注入测试验证：在 t=0 产生数据，t=2400ms 检查仍存在，t=2600ms 检查已清空（除非 t=2500ms 内 bid 未恢复的例外分支也需覆盖）。
9. 列拖拽重排后刷新页面（模拟浏览器 reload），列顺序从 localStorage 恢复，与重排前一致（3 次不同重排顺序回归测试）。
10. Queue 列必须渲染 tooltip，内容包含官方原话的中文对应说明"该列为模拟排队量，交易所不提供真实排队数据，成交顺序不保证"，鼠标悬停 300ms 后可见（截图验证）。
11. DOM Trader 四种 mode（Liquidity map / Orderflow eclipses / Orderflow blocks / Only DOM）切换后 200ms 内完成视觉过渡（无白屏/无布局跳动），4 种切换组合（4×3=12 条路径）分别截图存档。
12. 软死机/断连（disconnected）状态下，阶梯最后一帧数据必须冻结且叠加遮罩，遮罩透明度用 `preview_inspect` 断言 `opacity` 在 0.4-0.7 之间（非 0 非 1，确保底层数据仍可辨识但清晰传达"已断连"）。
13. 30 分钟 soak 测试：在 `fixture playback` 状态下持续运行 30 分钟，每 5 分钟截图一次（共 6 张：t=0/5/10/15/20/25min），断言内存占用（`performance.memory.usedJSHeapSize`，若浏览器支持）无单调递增超过 50% 的趋势，排除内存泄漏。
14. 所有标记"不做"的列/参数（domTrader 独立列、footprint/rollingFootprint 内嵌 DOM、mouseRuler、Open interest 子项）在 UI 中不出现任何入口（无禁用态占位符暴露实现细节），除非本表另有"预留 schema"标注（预留项允许显示为禁用态但不得报错）。

---

## 文档出处

- `https://help.atas.net/en/support/solutions/articles/72000602621-smart-dom-window-overview` — 提供顶部工具条 20 个元素的完整枚举、Context Menu 4 项、居中双击交互。
- `https://help.atas.net/en/support/solutions/articles/72000602469-smart-dom-window-columns` — 提供 Common columns（Price/Bids/Asks/Bid-Ask Ladder/My orders/Queue/PNL & Orders/Latest trade quantity）与 Analytical columns（Histogram profile/Trades/Buy-Sell Current Trades/Depth changes/Notes/Liquidity map/Order Flow/Footprint/Rolling Footprint）两大分类的官方表格，含 Trades 列七个子项定义、Queue 列的"模拟数据"官方免责声明、Buy/Sell Current Trades 的 2.5 秒自清空规则。
- `https://help.atas.net/en/support/solutions/articles/72000602639-working-with-the-smartdom-templates` — 提供 Templates tab 的 9 个操作（Load/Reset/Defaults/Add/Save/Delete/Rename/Export/Import）。
- `https://help.atas.net/en/support/solutions/articles/72000602463-dom-trader` — 提供 DOM Trader 模块的界面组成（9 个编号区域）、四种 Mode、Liquidity Map 参数组（配色/截断百分比/对比度/平滑/动画速度/对数刻度/透明度/最优买卖价样式）、Trading 区参数（PnL 单位/仓位边框/买卖配色/FIFO-LIFO）、DOM 区参数、网格与鼠标测距尺。
- `https://help.atas.net/en/support/solutions/articles/72000602576-trading-functions-smart-dom` — 提供撤单三种途径（右键/My Buys-Sells 列 X/Cancel All）与仓位管理三种途径（反向单/Flatten/Reverse），含 One-Click Mode 关闭时的确认对话框规则。

---

## 文档没有的(需用户手感样本)

- Liquidity Map 动画速度的"官方默认值"文档未给出具体毫秒数，v1 暂定 300ms 推断值，需要用户提供真实 ATAS 截图/录屏比对手感。
- 挂单簿色阶的具体色值（红/绿的确切 HEX、对比度曲线形状）文档只说"20+ 配色可选"，未列出色值本身。
- Ping 进场标记的动画时长、缓动曲线、消失方式（渐隐 vs 突然消失）文档未描述。
- Depth changes 列的"+/-"微动画的具体视觉形式（箭头/颜色闪烁/数字滚动）文档未描述，仅说"追踪新增/撤销"。
- DOM 阶梯滚动的惯性/阻尼手感（鼠标滚轮滚动多少像素对应几个 tick，是否有平滑过渡）文档未提及。
- Lock trading 切换时的具体视觉反馈（图标动画、是否有声音提示）文档未描述。
