# ATAS Compatibility Matrix（对标矩阵）

汇总 `docs/ux/atas-capture/*.md` 各面板"v1建议"列的做/不做/预留 schema 判定，供一眼查阅
"这个功能 KATANAview 现在支不支持"，不必逐份打开完整规格文档。状态基于 issue #10 P0.5
落地时点（2026-07-06），随后续 issue 推进更新。

## 图例

- ✅ 已实现（组件里能看到、能交互）
- ⛔ 已发现跨表面语义或安全冲突，阻断商业级完成声明
- 🏗️ 部分实现或 Schema 已定义，仍有明确的后续闭环
- ⬜ 未做（有明确理由，见对应 atas-capture 文档的"v1建议"列）
- 🔮 预留占位（禁用态 UI，不报错，但无实际功能）

## Smart DOM / DOM Trader（`docs/ux/atas-capture/dom-ladder.md`）

| ATAS 功能 | 状态 | 备注 |
|---|---|---|
| Price / Bids / Asks 核心列 | ✅ | `components/terminal/panels/order-book.tsx` |
| Bid-Ask Ladder 合并列 | 🏗️ | `DomColumnId.bidAskLadder`，schema 已定义 |
| My Orders / My Buy / My Sell | 🏗️ | `DomColumnId.myOrders`，`requiresTrading: true` |
| Latest Trade Quantity | ✅ | order-book.tsx 的最新成交高亮点 |
| Depth Changes（+/-微动画） | 🏗️ | `DomColumnId.depthChanges`，数据已有（`DomLevel.chg`），动画后置 |
| Liquidity Map / Order Flow（DOM 内嵌） | 🏗️ | `DomColumnId.liquidityMap`/`orderFlow`，独立热力图面板已实现同等能力 |
| Footprint / Rolling Footprint（DOM 内嵌） | ⬜ | 足迹图只做独立面板，DOM 内嵌 variant 明确不做（重复实现成本高） |
| Queue（模拟排队量） | 🏗️ | `DomColumnId.queue`，ATAS 官方本身也声明为"模拟数据" |
| PNL & Orders | 🏗️ | `DomColumnId.pnlOrders`，`requiresTrading: true` |
| 双击 Price 居中 | ⬜ | 未接线，schema/token 已预留（`hitTargets`/`motion.domLevelMoveMs`） |
| Lock Trading 图标 + 锁定态 | 🔮 | 结构预留，`interactionTokens.safety.tradingLockedByDefault` 恒 true |
| Flatten / Reverse / Cancel All | 🔮 | UI + 锁定提示，不执行任何真实/模拟动作 |
| DOM Trader 四种 Mode（Liquidity map/Orderflow eclipses/blocks/Only DOM） | ⬜ | 未做 variant 切换，现有 order-book.tsx 是单一固定布局 |
| Design Mode（自定义按钮布局） | ⬜ | 明确 P1 之后评估 |

## Footprint（`docs/ux/atas-capture/footprint.md`）

| ATAS 功能 | 状态 | 备注 |
|---|---|---|
| Volume / Trades / Bid×Ask / Delta 四大类型 | 🏗️ | `FootprintMode` 类型含全部四种；`IMPLEMENTED_FOOTPRINT_MODES` 当前只含 `bidAsk`/`delta` |
| Full Row 显示模式 | ✅ | `footprint.tsx` 现有渲染即 Full Row 基线 |
| Bid/Ask Ladder 显示模式 | 🏗️ | schema 预留，未接线独立渲染函数 |
| Delta 配色方案 | ✅ | `footprintOptions()` 的 `positiveDeltaColor`/`negativeDeltaColor`，走 `--term-up`/`--term-down` |
| Heatmap by Volume 配色 | 🏗️ | schema 预留，未接实际渲染逻辑 |
| POC 高亮 | ✅ | `pointOfControl.visible`，头部图例可切换 |
| Bid/Ask Imbalance 高亮 | ✅ | `highlightImbalances`/`highlightStackedImbalances`，阈值走 `interactionTokens.colorIntensity.imbalanceRatio` |
| Additional Footprint（双足迹叠加） | ⬜ | 未做，`FootprintSettings` 当前是单一实例配置 |
| Filters（Bid/Ask/Volume/Trades/Relative Volume/Relative Trades） | ⬜ | 未做，六类过滤器均未实现 |

## Heatmap / Market Depth Map（`docs/ux/atas-capture/heatmap-depthmap.md`）

| ATAS 功能 | 状态 | 备注 |
|---|---|---|
| 热力背景（被动挂单密度） | ✅ | `components/terminal/panels/liquidity-heatmap.tsx` |
| 主动成交气泡叠加 | ✅ | 同上，`BLOCK_RATIO` 阈值触发实心气泡 |
| DOM 快照条形图 | ✅ | 买墙/卖墙标注（`bestBidP`/`bestAskP`） |
| CVD 趋势线 | ⬜ | 未接线到本面板（`OrderflowSummary.cvd` 已在 kd-feed 计算，未消费进热力图 UI） |
| 20+ 配色方案 | ⬜ | 现仅一套配色（CSS 变量驱动），ATAS 文档本身未给出具体色值，标注"不做逐一复刻" |
| 自动模式识别（Absorption/Exhaustion/Iceberg/Spoofing） | ⬜ | 明确不做——需要复杂实时模式匹配算法，超出 P0/P1 范围 |

## Smart Tape（`docs/ux/atas-capture/smart-tape.md`）

| ATAS 功能 | 状态 | 备注 |
|---|---|---|
| Time / Price / Tick Direction / Volume 核心列 | ✅ | `components/terminal/panels/tape.tsx` |
| 大宗成交高亮 | ✅ | `BLOCK_SIZE` 阈值（现为 tape.tsx 内常量，建议下一片迁入 token） |
| Show Cumulative Ticks（聚合打印） | 🏗️ | `TapePreset.showCumulativeTicks` 字段已声明，UI 未接线 |
| Freeze（冻结） | ⬜ | 未实现 |
| Above Ask / Below Bid 高亮 | ⬜ | 未实现（价差外成交高亮） |
| Speed of Tape 指标 | ⬜ | ATAS 文档本身抓取不完整，明确不做 |

## Templates / Workspaces / Layouts（`docs/ux/atas-capture/templates-presets.md`）

| ATAS 功能 | 状态 | 备注 |
|---|---|---|
| Workspace 模板（Load/Add/Save/Delete/Rename） | ✅ | `lib/workspace-templates.ts` + `components/terminal/terminal.tsx` localStorage 持久化 |
| 订单流场景 Preset（本 issue 新增） | ✅ | `lib/orderflowPresets.ts`，5 套内置，归并进 `WORKSPACE_TEMPLATES` |
| Export/Import（JSON 文件） | ⬜ | 未实现 |
| Layout 内的 Layer / Universal 层 | ⬜ | 未实现（当前工作区模型无"层内再分层"概念） |
| Chart/SmartDOM Templates（单模块设置存取） | 🏗️ | `DomPreset`/`FootprintPreset`/`HeatmapPreset`/`TapePreset` 已定义子预设，独立 Load/Save UI 未实现 |

## Event-driven News Analysis（PokieTicker）

| 能力 | 状态 | 备注 |
|---|---|---|
| K 线新闻事件 marker | 🏗️ | `lib/news-analysis.ts` 生成 `candleIndex`；`/api/news-analysis` 支持 `1D/5D/1M/1Y`，当前为 fixture 索引映射，不是新闻发布时间对齐 |
| 新闻影响分类 / 多空 | 🏗️ | `impact.direction` 为确定性标题关键词规则；`bullish` / `bearish` / `neutral`，不是 ML 或交易信号 |
| 区间涨跌解释 | 🏗️ | `rangeExplanation` 提供区间变化与最多三个 fixture 驱动；不替代人工复核 |
| 相似历史事件 | 🏗️ | `similarEvents` 仅来自 `INITIAL_NEWS` 的确定性候选摘要，尚无真实历史事件库 |
| 新闻 + 技术指标预测 | 🏗️ | `forecast` 组合 fixture 情绪与 candle momentum，method 标明 deterministic / not ML；只能作为 hypothesis/review |
| 数据来源徽章与 provenance | ✅ | 响应带 `provenance.sourceMode = FIXTURE PLAYBACK`、provider、evidenceId；界面不得标作实时/真实新闻 |

交互规则：marker 只读、点击后展示 headline/source/time/category 与 impact rationale；forecast 必须显示“FIXTURE PLAYBACK / 非 ML 假设”徽章，不得提供下单或修改交易锁入口。真实 provider、事件时间对齐、许可 entitlement、历史索引、回测与实时推送需另立 change；不得借本能力改变下方 Trading / Simulation / Replay 的交易语义。

## Trading / Simulation / Replay

| 成熟产品能力 | 状态 | 备注 |
|---|---|---|
| 统一交易执行权威 | 🏗️ | DOM、Trade Ticket、全局热键共享每个 Terminal 唯一的 Execution Gateway；TV 面板观察同一锁，wrapper 默认只读且 mock broker 只能显式开启。正向 PAPER/Replay broker adapter 尚未接入 Gateway |
| 行情连接与交易账户独立 | 🏗️ | 领域模型已确定；当前 fixture 行情和 PAPER mock 尚未通过统一连接模型呈现 |
| 模拟交易账户 | ⬜ | 当前标记为 PAPER 的链路不会模拟成交，而是拒绝全部订单；不等同于 TradingView Paper Trading 或 ATAS SIM |
| 回放会话的独立时钟 | ✅ | `kd-feed` 已有单主时钟 fixture 回放基础，产品语义对齐 ATAS Replay / TradingView Replay Trading |
| 回放账户 | ⬜ | 未实现与回放会话隔离的订单、成交、持仓和绩效状态 |
| 实盘交易账户 | 🔮 | P0/P1 禁止真实下单，仅保留结构；交易锁必须与账户类型独立 |
| 运行证据 | ✅ | KATANAview 自有能力，不作为 PAPER / LIVE / Replay 之一的模式 |

## 备注

- 🏗️ 状态表示能力已有可复用类型/边界或部分实现，但完整用户旅程仍需后续 change 闭环。
- 本矩阵不是承诺清单——⬜ 状态的功能是否要做、何时做，取决于 `TRADING_ROUTINE_LOG.md` 里
  用户实际盯盘摩擦的优先级，不是"越像 ATAS 越好"的功能军备竞赛。
- 交易、模拟与回放的基础产品语义优先沿用 ATAS / TradingView 的成熟划分；
  KATANAview 只在交易锁和运行证据等自有能力上扩展。
