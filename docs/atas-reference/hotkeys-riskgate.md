# Hotkeys / Risk Gate（热键与交易安全闸门）实现级规格

对标 ATAS **Trading with Hotkeys** + **Hot Keys Configuration** + **Trading Settings** + **SL/TP Automatic Exit Strategy**。本文是唯一横切全部交易执行相关 UI 结构的规格——**产品红线：P0/P1 全部为 Mock，交易默认锁定，不接真实下单**。所有"做"的判定含义是"UI 结构与状态机做"，不含真实撮合逻辑。

---

## 参数表

### A. 交易类热键（Orders，14 项，来源 `hotkeys`）

| 参数名(English key) | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `hotkey.buyMarket` | 市价买入 | 键位可自定义 | **Up（方向键上）** | 做：键盘事件监听 + Mock 拦截 Modal，不做：真实下单 |
| `hotkey.sellMarket` | 市价卖出 | 键位可自定义 | **Down（方向键下）** | 同上 |
| `hotkey.buyAsk` | 以当前 Ask 价买入（主动吃卖单） | 键位可自定义 | `<Not set>`（官方默认未绑定） | 做：保留可绑定但默认不绑定，行为同上 Mock 拦截 |
| `hotkey.buyBid` | 以当前 Bid 价买入（被动挂单） | 键位可自定义 | **A** | 做 |
| `hotkey.sellAsk` | 以当前 Ask 价卖出（被动挂单） | 键位可自定义 | **D** | 做 |
| `hotkey.sellBid` | 以当前 Bid 价卖出（主动吃买单） | 键位可自定义 | `<Not set>` | 做：默认不绑定 |
| `hotkey.cancelAll` | 撤销全部挂单 | 键位可自定义 | **E** | 做 |
| `hotkey.cancelLimitOrders` | 仅撤销限价单 | 键位可自定义 | **Z** | 做 |
| `hotkey.cancelStopOrders` | 仅撤销止损单 | 键位可自定义 | **X** | 做 |
| `hotkey.cancelAsks` | 撤销全部卖方向挂单 | 键位可自定义 | `<Not set>` | 做：默认不绑定 |
| `hotkey.cancelBids` | 撤销全部买方向挂单 | 键位可自定义 | `<Not set>` | 做：默认不绑定 |
| `hotkey.switchReduceOnly` | 切换"只减仓"模式（持续开关） | 键位可自定义 | `<Not set>` | 做：状态位 + Mock 视觉切换 |
| `hotkey.tempReduceOnly` | 临时激活"只减仓"（按住生效，松开恢复） | 键位可自定义 | **C** | 做：需实现"按住"语义（keydown 激活/keyup 恢复），非普通点击切换 |
| `hotkey.switchPostOnly` | 切换"只做 Maker"模式（持续开关） | 键位可自定义 | `<Not set>` | 做 |
| `hotkey.tempPostOnly` | 临时激活"只做 Maker"（按住生效） | 键位可自定义 | `<Not set>` | 做：默认不绑定，但保留"按住"交互模式的底层实现（与 tempReduceOnly 共享同一套按住语义组件） |

### B. 热键配置分类体系（5 大类，来源 `hotkeys-config`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `hotkeyCategory.global` | 平台级动作：模块管理、布局、Market Replay、告警、工作区动作 | — | — | 做：作为热键设置面板的一个 tab，具体绑定项对齐 `templates-presets.md` 已建模的 Layout/Workspace 动作 |
| `hotkeyCategory.trading` | 下单、撤单、仓位管理、SL/TP 指令、手数预设 | — | — | 做：本文 A 节即为该分类的核心内容 |
| `hotkeyCategory.charting` | 图表控件、指标、画图工具、Chart Trader 动作 | — | — | 做：作为 tab 占位，具体图表类热键（缩放/切换周期等）不在本文范围，标注 预留 schema |
| `hotkeyCategory.smartDom` | Smart DOM 导航、缩放、清空数据 | — | — | 做：作为 tab 占位，与 dom-ladder.md 的滚动/居中交互关联 |
| `hotkeyCategory.screenshot` | 截图创建/复制/下载/分享 | Copy Image=**Ctrl+Shift+I**；Copy Link=**Ctrl+K**；Download Image=**Ctrl+Alt+C** | 见左列（文档给出具体默认键位） | 做：可实现为"导出当前面板截图"功能，键位精确对齐官方默认值 |
| `hotkeyConfig.openPath` | 打开热键设置的路径 | Settings → Hot Keys | — | 做：设置入口菜单项 |

### C. 交易设置（Trading Settings，来源 `trading-settings`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `oneClickMode` | 一键交易：开启后下单不再弹出确认框 | on/off | 未文档化（推断默认 off，因存在"确认框"作为默认保护机制的产品逻辑） | 做，但 **v1 强制反转**：无论此开关状态如何，P0/P1 环境下点击交易类按钮永远弹出"演示模式：交易已锁定"提示——此开关仅做 UI 存在性展示，不影响实际拦截行为（产品红线优先于功能完整性） |
| `tradingFromChartMode` | 从图表直接交易的模式 | `Auto Detection`（按光标相对当前价的位置自动判断买卖方向）\| `Lclick: Buy; Rclick: Sell`（左键买/右键卖固定映射） | Auto Detection（推断，因排序在前且更智能） | 做：两态切换 UI，但同样受"交易已锁定"红线约束 |
| `stopMode` | 止损单触发模式 | `Stop`（普通止损，市价成交，保证触发）\| `StopLimit`（止损限价，可能不成交） | 未文档化（官方建议"为确保触发不受滑点影响，选择 Stop 模式"，暗示 StopLimit 非默认推荐） | 做：两态切换 UI |
| `slippageTicks` | 止损限价单的滑点容忍范围 | 正整数（tick 数） | 未文档化 | 做：数字输入 |
| `visual.transactions.visibility` | 图表上是否显示成交标记 | `Visible` \| `Hidden` \| `Visible if ChartTrader enabled` | 未文档化 | 做：三态切换 |
| `visual.transactions.size` / `.color` | 成交标记的尺寸与买卖配色 | 数字 + 颜色选择器 | 未文档化 | 做 |
| `visual.orders.visibility` | 图表上是否显示挂单标记 | on/off | 未文档化 | 做 |
| `visual.orders.priceScaleIndent` | 挂单标记距价格轴的缩进距离 | 数字(px) | 未文档化 | 做 |
| `visual.orders.buyColor` / `.sellColor` / `.textColor` | 挂单标记配色 | 颜色选择器 | 未文档化 | 做 |
| `visual.position.visibility` | 是否显示仓位标记 | on/off | 未文档化 | 做 |
| `visual.position.priceScaleIndent` / `.textColor` / `.backgroundColor` | 仓位标记样式 | 数字/颜色 | 未文档化 | 做 |
| `visual.position.pnlColorPositive` / `.pnlColorNegative` | 盈亏正负配色 | 颜色选择器 | 未文档化 | 做，v1 用 `--term-up`/`--term-down` |

### D. 自动止盈止损策略（SL/TP Automatic Exit Strategy，来源 `exit-strategy`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `exitStrategy.mode` | 策略模式 | `Simple`（单一 SL/TP）\| `Multi-Level`（多级出场） | 未文档化 | 做：两态 tab 切换 |
| `exitStrategy.simple.tif` | Simple 模式下单有效期 | Time in Force 枚举（见下方 F 节） | 未文档化 | 做 |
| `exitStrategy.simple.takeProfitDistance` | 止盈距离 | ticks \| percentage \| price value 三种计量单位 | 未文档化 | 做：单位可切换的数字输入 |
| `exitStrategy.simple.stopLossDistance` | 止损距离 | 同上三种计量单位 | 未文档化 | 做 |
| `exitStrategy.multiLevel.volumeType` | 多级模式下每级出场的手数计量方式 | `Absolute`（绝对手数）\| `Percentage`（占总仓位百分比） | 未文档化 | 做 |
| `exitStrategy.multiLevel.tif` | 多级模式的订单有效期 | 同 TIF 枚举 | 未文档化 | 做 |
| `exitStrategy.multiLevel.levels` | 多个独立出场级别，每级各自设置止盈/止损 | 数组，无固定上限（文档未给出数量限制） | 未文档化 | 做：可增删的级别列表 UI，v1 上限先设为 5 级（推断限制，避免无界 UI，文档未给出官方上限） |
| `exitStrategy.breakeven.profitThreshold` | 触发保本移动止损所需的最小盈利水平 | 数字 | 未文档化 | 做：**仅 Simple 模式可用**（文档明确约束："Breakeven and Trailing Stop are available only in Simple Mode"） |
| `exitStrategy.breakeven.offset` | 保本止损相对开仓均价的偏移距离 | 数字 | 未文档化 | 做，同上约束 |
| `exitStrategy.trailingStop.distance` | 触发移动所需的价格变动幅度 | 数字 | 未文档化 | 做，同上"仅 Simple 模式"约束 |
| `exitStrategy.trailingStop.step` | 每次移动止损的步进距离 | 数字 | 未文档化 | 做，同上约束 |
| `exitStrategy.manualActions.setStopLoss` / `.setTakeProfit` / `.setBreakeven` | Simple 模式下的手动一次性设置动作（不同于自动持续调整） | — | — | 做：按钮 UI + Mock 拦截 |
| `exitStrategy.constraint.breakevenTrailingRequireSL` | 约束：Breakeven 和 Trailing Stop 功能仅当 Stop Loss 已启用时才可用 | boolean 约束 | — | 做：UI 层面强制置灰，直到 SL 开启 |
| `exitStrategy.constraint.requiresConnection` | 约束：自动 SL/TP 调整（Breakeven/Trailing/自动改单/自动撤单）要求 ATAS 保持运行且联网 | — | — | 做：v1 对应约束——若 `disconnected` 状态，本模块必须显式提示"自动出场策略在断连期间不生效"，理由：这是官方明确指出的重要风险点，必须在 UI 上体现，不能静默假装仍在工作 |

### E. 交易账户与订单参数（关联 dom-ladder.md 工具条，来源 `dom-overview`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `orderDuration` | 订单有效期 | `DAY`（至收盘）\| `GTC`（撤销前有效） | 未文档化 | 已在 dom-ladder.md 建模，此处交叉引用，属于同一控件 |
| `ocoGroup` | 一单成交/撤销联动撤销组内其余单 | — | — | 已在 dom-ladder.md 建模，此处交叉引用 |

### F. Chart Trader 通用订单参数（来源 `chart-trader-classical` + `chart-trader-crypto`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `chartTrader.timeInForce` | 订单存续策略 | `GTC`（撤销前有效）\| `FOK`（Fill or Kill：立即全部成交或立即撤销）\| 经典市场另有 DAY 等（本次未完整抓取经典市场页全文，标注部分缺口） | 未文档化 | 做：GTC/FOK 两种核心枚举，v1 优先实现 |
| `chartTrader.orderTabs` | 订单类型分区 | `Limit` \| `Market` \| `Additional`（交易所特有类型，未展开列举） | — | 做 Limit/Market 两类核心 tab；Additional 标注 不做，理由：文档未列出具体交易所特有类型，无法逐一还原 |
| `chartTrader.marginType` | 保证金类型（加密市场特有） | 未展开描述具体枚举值（如 Cross/Isolated 为行业惯例推断，非文档原文） | 未文档化 | 预留 schema：字段占位，UI 显示为禁用下拉，推断值标注清楚非官方原文 |
| `chartTrader.volumeUnit` | 手数计量单位 | 币种等值 \| 账户百分比 | 未文档化 | 做：两态切换 |
| `chartTrader.buttons` | 交易按钮组 | `Buy/Long` \| `Sell/Short` \| `Buy Ask` \| `Sell Ask` \| `Buy Bid` \| `Sell Bid` \| `Cancel Bid` \| `Cancel Ask` \| `Cancel All` \| `Reverse` \| `Close` | — | 做全部按钮的 UI 渲染 + Mock 拦截，不做实际下单 |
| `chartTrader.pnlDisplay` | 盈亏展示单位 | 货币 \| 百分比 \| ticks \| 隐藏 | 未文档化 | 做四态切换 |
| `chartTrader.positionInfo.flat` | 无仓位状态展示 | `FLAT` | — | 做 |
| `chartTrader.positionInfo.direction` | 有仓位时的方向与数量 | `+Long` \| `-Short` | — | 做 |
| `chartTrader.positionInfo.entry` | 开仓均价（多次进场取平均） | 价格 | — | 做 |
| `chartTrader.ocoOrders` | OCO 订单组：一单成交另一单自动撤销 | — | — | 做 UI，交叉引用 dom-ladder.md 的 OCO 建模 |
| `chartTrader.openMethod` | 打开 Chart Trader 面板的方式 | 点击面板图标 \| 按 **T** 键 | — | 做：键盘快捷键 T + 点击图标两种入口 |
| `chartTrader.supportedExchanges` | 加密市场版本支持的交易所（本次文档样本） | Binance、Bybit（文档举例，非穷举） | — | 不做：v1 fixture 环境无真实交易所连接，此参数仅作产品背景知识，不建模为 UI 控件 |

---

## 交互枚举

1. **按下已绑定的交易热键（如 `A` = Buy Bid）** → 触发对应下单动作；v1：弹出"演示模式：交易已锁定"提示，键盘事件仍需被正确捕获（用于验证热键绑定链路本身工作正常），但不产生真实副作用。
2. **按住 `C`（Temp Reduce Only）** → 激活"只减仓"临时状态，松开后恢复原状态；v1：完整实现这套"按住语义"的状态机（keydown→激活视觉态，keyup→恢复），因为这是与普通点击切换有本质区别的交互模式，必须精确复刻。
3. **打开 Settings → Hot Keys** → 呈现 5 个分类 tab（Global/Trading/Charting/Smart DOM/Screenshot），每个 tab 内是"动作名称 + 当前绑定键位 + 修改按钮"的列表。
4. **点击某热键项的"修改"按钮 → 按下新键位** → 更新该动作的绑定键（需处理键位冲突检测：若新键位已被其他动作占用，需提示冲突，文档未描述具体冲突处理 UI，标注 推断）。
5. **切换 One-Click Mode** → 影响"是否弹出确认框"的开关；v1：无论此开关状态如何，锁定态下的"演示模式"提示始终优先弹出（红线优先级高于功能开关本身）。
6. **切换 Trading from Chart Mode** → 在 Auto Detection 与 Lclick/Rclick 固定映射间切换，影响图表上鼠标点击的语义解释；v1 同样受锁定态约束。
7. **在 Exit Strategy 面板切换 Simple ⇄ Multi-Level** → 界面切换对应的参数集合，Breakeven/Trailing Stop 相关控件仅在 Simple 模式下可交互，Multi-Level 模式下这两组控件整体隐藏或禁用（文档明确"Multi-Level mode uses independent exit levels instead"）。
8. **在 Multi-Level 模式下点击"新增级别"** → 追加一个独立的止盈/止损级别行（v1 上限 5 级，超出后新增按钮禁用并提示"已达到本版本级别上限"）。
9. **在 Simple 模式下开启 Stop Loss 后** → Breakeven 与 Trailing Stop 的输入控件从禁用态变为可用态（约束联动，反向关闭 SL 则两者立即恢复禁用并清空已填数值——此清空行为标注 推断，文档未明确关闭 SL 时是否保留已填的 Breakeven/Trailing 数值）。
10. **点击 Chart Trader 面板图标或按 `T` 键** → 打开/关闭 Chart Trader 侧边面板。
11. **点击 Chart Trader 的任一交易按钮（Buy/Sell/Reverse/Close/Cancel 等）** → 100% 触发"演示模式：交易已锁定"提示，不发出任何网络请求。
12. **点击截图热键（Ctrl+Shift+I / Ctrl+K / Ctrl+Alt+C）** → 触发对应的截图导出功能（v1 可实现为真实功能，因为截图操作本身不涉及交易风险，不受锁定态约束）。

---

## 状态模型

| 状态 | 触发条件 | 视觉要求 |
| --- | --- | --- |
| **empty** | 热键配置面板首次打开，尚未渲染完成 | skeleton 占位 |
| **loading** | 从存储读取自定义键位绑定 | spinner |
| **fixture playback（默认态）** | 正常运行，热键监听已激活 | 若热键面板嵌入父容器，需保持「FIXTURE PLAYBACK」徽章可见 |
| **locked trading（P0/P1 恒定默认值，本模块的核心状态）** | 应用启动即锁定，无论 One-Click Mode 等开关如何设置 | 所有交易类热键与按钮点击后，统一弹出/toast"演示模式：交易已锁定"，Reduce Only / Post Only 等模式开关允许切换视觉状态（因其本身不直接下单），但依然不产生真实效果 |
| **key binding conflict** | 用户尝试将某动作绑定到已被占用的键位 | 显示冲突提示，不允许保存，需先解除原绑定或选择其他键 |
| **breakeven/trailing disabled**（Exit Strategy 子状态） | Stop Loss 未启用，或当前处于 Multi-Level 模式 | Breakeven/Trailing Stop 控件呈现禁用视觉（灰态），tooltip 说明启用条件 |
| **exit strategy requires connection warning** | `disconnected` 状态且用户已配置自动 SL/TP 策略 | 醒目警示条："自动止盈止损策略在断连期间不会生效"（对齐官方要求 ATAS 保持联网运行的原文警告） |
| **temp mode active**（Reduce Only / Post Only 临时激活） | 用户正按住对应热键 | 对应按钮/状态指示器呈现"激活中"高亮视觉，松开后 ≤ 50ms 内恢复 |
| **live / paper** | 预留态 | 不实现 |
| **position open / orders open** | 与 dom-ladder.md 共享同一份 fixture 仓位/挂单状态 | Chart Trader 面板的 Position Info 区域同步展示，交叉引用不重复实现数据源 |
| **replay** | 回看历史 | 本模块（热键/风控闸门）在 replay 态下应整体禁用交互（回放不是可交易的实时状态），除导航类热键（Global 分类）外，Trading 分类热键在 replay 期间完全不响应 |

---

## 验收标准

1. 全部 14 个交易类热键（A 节）的默认键位绑定必须与文档精确一致（Up/Down/A/D/E/Z/X 七个已定义键位 + 7 个 `<Not set>` 未绑定项），构造单元测试逐一断言初始 keymap 常量。
2. 按下任一已绑定交易热键，100% 触发"演示模式：交易已锁定"提示且 0 条新增网络请求（用 `preview_network` 验证 14 个热键逐一测试，覆盖全部已绑定项）。
3. `tempReduceOnly`（C 键）的"按住"语义必须正确：keydown 后 ≤ 50ms 内进入激活视觉态，keyup 后 ≤ 50ms 内恢复原状态，构造模拟长按 2 秒后释放的测试，验证激活期间状态保持不因时间流逝而自动退出（必须由 keyup 主动触发恢复，不能超时自动恢复）。
4. Exit Strategy 面板：开启 Stop Loss 前，Breakeven 与 Trailing Stop 的全部输入控件必须处于 disabled 状态（`disabled` 属性或等效的 `pointer-events: none`），开启后 ≤ 100ms 内变为可交互，用状态切换测试验证双向联动。
5. Exit Strategy 切换到 Multi-Level 模式后，Breakeven/Trailing Stop 控件整体隐藏或禁用（不得在 Multi-Level 模式下误显示为可用），构造模式切换测试覆盖 Simple→Multi-Level→Simple 的完整往返。
6. Multi-Level 模式下新增出场级别，达到 v1 上限 5 级后，"新增"按钮必须自动禁用并显示上限提示文案，构造连续点击 6 次新增按钮的测试验证第 6 次不生效。
7. `disconnected` 状态且存在已配置的自动 SL/TP 策略时，警示条必须在 ≤ 500ms 内出现（从状态变化到 DOM 挂载警示条的时间差），且警示条文案包含"断连"与"不会生效"两个语义关键词，用文本断言验证。
8. Chart Trader 面板可通过点击图标与按 `T` 键两种方式打开，两种路径打开后面板内容完全一致（截图对比两种打开方式的渲染结果，像素级差异 ≤ 1%，排除动画过渡期间的正常帧差）。
9. Chart Trader 全部交易按钮（Buy/Long, Sell/Short, Buy Ask, Sell Ask, Buy Bid, Sell Bid, Cancel Bid, Cancel Ask, Cancel All, Reverse, Close，共 11 个）逐一点击测试，100% 触发锁定提示，0 例外，E2E 测试需列出全部 11 个按钮的独立断言。
10. 截图热键（3 个：Ctrl+Shift+I/Ctrl+K/Ctrl+Alt+C）必须实际可用（不受交易锁定红线约束），验证点击后确有文件下载或剪贴板写入行为（用浏览器下载事件或 `navigator.clipboard` mock 验证调用发生）。
11. Key binding 冲突检测：构造"将 Buy Market 尝试重新绑定为已被 Sell Market 占用的键位"的场景，验证保存操作被拦截且显示冲突提示，原有两个动作的绑定均未被破坏（重新读取 keymap 验证两者仍各自正确）。
12. Replay 状态下，全部 Trading 分类热键（14 个）逐一按下测试，验证均不触发任何视觉反馈变化（连"演示模式：交易已锁定"提示都不弹出，因为 replay 态下热键应完全静默不响应，区别于 fixture playback 态下"响应但拦截"的行为——这是两种不同状态的关键区分点，必须在测试中明确断言差异）。

---

## 文档出处

- `https://help.atas.net/en/support/solutions/articles/72000637159-trading-with-hotkeys` — 提供 14 个交易类热键的完整默认键位表（Buy Market=Up, Sell Market=Down, Buy Bid=A, Sell Ask=D, Cancel All=E, Cancel limit orders=Z, Cancel stop orders=X, 以及 5 个 `<Not set>` 未绑定项）。
- `https://help.atas.net/en/support/solutions/articles/72000602396-hot-keys-configuration` — 提供热键设置入口路径（Settings→Hot Keys）、5 大分类体系（Global/Trading/Charting/Smart DOM/Screenshot）定性描述、3 个截图热键的具体默认键位（Copy Image=Ctrl+Shift+I, Copy Link=Ctrl+K, Download Image=Ctrl+Alt+C）。
- `https://help.atas.net/en/support/solutions/articles/72000602491-trading-settings` — 提供 One-Click Mode 语义、Trading from Chart Mode 两种模式、Stop/StopLimit 两种止损触发模式及"确保触发选 Stop 模式"的官方建议、成交/挂单/仓位三类图表标记的可见性与配色参数。
- `https://help.atas.net/en/support/solutions/articles/72000636862-sl-tp-automatic-exit-strategy-y` — 提供 Simple/Multi-Level 两种模式的完整参数集合（TIF、止盈止损距离及三种计量单位、多级模式的手数计量方式）、Breakeven 与 Trailing Stop 参数、"仅 Stop Loss 启用后可用"与"仅 Simple 模式可用"两条关键约束原文、"ATAS 需保持运行联网"的风险警告原文、Simple 模式下三个手动一次性动作。
- `https://help.atas.net/en/support/solutions/articles/72000602625-common-settings` — 交叉验证提供全局交易设置中的"跳过表格确认框"、"禁用 SL/TP 警告"、"允许跨标的交易"等风险相关全局开关（补充 Trading Settings 页面之外的风控参数背景）。
- `https://help.atas.net/en/support/solutions/articles/72000625592-chart-trader-for-classical-markets` — 提供 Chart Trader 面板通用结构基线（图标/T 键打开方式）。
- `https://help.atas.net/en/support/solutions/articles/72000602253-chart-trader-for-cryptocurrency-markets` — 提供 Chart Trader 加密市场版本的完整按钮清单（11 个交易按钮）、TIF 枚举（GTC/FOK）、订单类型分区（Limit/Market/Additional）、OCO 订单组语义、PnL 四态展示、Position Info 三个子字段（FLAT/方向数量/开仓均价）。

---

## 文档没有的(需用户手感样本)

- 键位冲突检测的具体 UI 呈现（是否阻止保存、是否允许强制覆盖并解绑原动作）——文档未描述冲突处理流程。
- "演示模式：交易已锁定"提示的具体呈现形式（Toast/Modal/内联提示）与消失时长——这是本规格自行设计的产品文案，非官方原文，需要用户确认最终措辞与视觉调性。
- Reduce Only / Post Only 临时激活（按住）时的具体视觉反馈（按钮颜色变化/边框闪烁/文字提示）——文档只描述功能语义，无视觉细节。
- Multi-Level 模式的级别数量上限——文档未给出官方数值，本规格的"5 级"为推断限制。
- Chart Trader 面板与 Smart DOM 面板之间，若同时打开，两者的仓位/挂单状态是否实时同步的具体延迟或一致性保证——文档未描述跨模块状态同步机制，v1 通过共享同一 fixture 数据源（kd-feed）规避此问题，但真实 ATAS 平台的同步实现细节未知。
- 关闭 Stop Loss 后，已填写的 Breakeven/Trailing Stop 数值是否保留供下次开启复用，还是被清空——文档未明确说明，本规格标注为待确认的推断分支。
