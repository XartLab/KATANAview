# TSP 功能与口径地图

TSP 是 tick-stock-panel（[shy3130/tick-stock-panel](https://github.com/shy3130/tick-stock-panel)，MIT），一个 A 股本地工作台。我们拿它的功能、规则和阈值，按自己的架构重写，不搬它的结构。

- 逐项状态看[对齐表](../../parity/tsp.md)（254 行，按 v0.3.32 核对）。
- 口径按 2026-12-24 的 v0.5.3（`56a0b78`）重读，数字抄自源码。没有把 TSP 跑起来。
- 源码公开，要细节就克隆下来读，路径在下面。

## 功能在哪

| 范围 | TSP 的位置 | 对齐表 |
| --- | --- | --- |
| 看板、指数、市场环境、情绪周期 | `pages/Dashboard`、`pages/Indices`、`custom/market-regime` | [第 1 节](../../parity/tsp.md#1-看板与市场环境看板组件指数市场环境情绪周期) |
| 自选 | `pages/Watchlist` | [第 2 节](../../parity/tsp.md#2-自选列表列筛选分组导入) |
| 策略与选股，内置 25 条 | `pages/Screener`、`strategy/seeds` | [第 3 节](../../parity/tsp.md#3-策略引擎选股策略页策略库结果表创建策略) |
| 指标与复权 | `indicators/` | [第 4 节](../../parity/tsp.md#4-指标流水线指标复权盘后管道) |
| 回测 | `pages/backtest`、`backtest/` | [第 5 节](../../parity/tsp.md#5-回测模式约束结果优化) |
| 因子 | `pages/factors`、`factors/` | [第 6 节](../../parity/tsp.md#6-因子平台检验因子库编辑器挖掘) |
| 盘中信号 | `custom/signals`、`strategy/signal_seeds.py` | [第 7 节](../../parity/tsp.md#7-盘中信号信号库分钟信号持仓提醒) |
| 监控与推送 | `custom/monitor`、`strategy/monitor.py` | [第 8 节](../../parity/tsp.md#8-监控中心与推送规则触发记录通知推送渠道) |
| 异动：竞价、盘中、偏移 | `custom/abnormal` | [第 9 节](../../parity/tsp.md#9-异动监控竞价盘中偏移) |
| 个股分析与关键价位 | `custom/stock-analysis` | [第 10 节](../../parity/tsp.md#10-个股分析日-k关键价位ai-分析) |
| 连板梯队、概念与行业 | `custom/limit-ladder`、`concept-analysis`、`industry-analysis` | [第 11 节](../../parity/tsp.md#11-连板梯队与概念--行业分析) |
| 财务 | `custom/financials` | [第 12 节](../../parity/tsp.md#12-财务分析) |
| 复盘 | `custom/review` | [第 13 节](../../parity/tsp.md#13-复盘与-ai-复盘) |
| AI 助手 | `custom/assistant` | [第 14 节](../../parity/tsp.md#14-ai-对话助手) |
| 模拟盘 | `custom/paper`、`strategy/paper.py` | [第 15 节](../../parity/tsp.md#15-模拟盘) |
| 数据源、页面插件、开放接口、部署、设置 | `data_providers/`、`extensions/`、`services/api_gateway.py`、`pages/settings` | [第 16–20 节](../../parity/tsp.md#16-数据源与扩展数据) |

`pages/`、`custom/` 在 `frontend/src/` 下，其余在 `backend/app/` 下。

## 盘面口径

### 情绪分

`services/emotion_score.py`。六个维度等权平均；每项按区间压到 0–100 再加权；缺数据的维度算 50。≥ 70 强势，≥ 55 偏暖，≥ 45 震荡，≥ 30 偏冷，以下冰点。

| 维度 | 组成（权重，区间） |
| --- | --- |
| 指数 | 指数平均涨跌（1，−2.5%～2.5%） |
| 赚钱 | 上涨占比（.45，20%～80%）、平均涨跌（.25，±2%）、中位涨跌（.20，±2%）、强涨减强跌占比（.10，±8%） |
| 量能 | 平均量比（.70，0.6～1.8）、放量股占比（.30，2%～12%） |
| 投机 | 涨停家数（.25，5～90）、封板率（.35，30%～85%）、最高连板（.25，1～8）、2 板以上（.15，0～30） |
| 抗跌（反向） | 下跌占比（.55，20%～80%）、强跌占比（.45，1%～12%） |
| 主线 | 主线平均涨跌（.65，−0.5%～3%）、主线覆盖率（.35，1%～12%） |

另有一套按日回算的五档环境分 `services/regime_builder.py`：赚钱 .35、投机 .25、抗跌 .20、趋势 .20，分界也是 70 / 55 / 45 / 30，档名是强势、偏强、震荡、偏弱、弱势。两套别混。

### 情绪周期六阶段

`services/market_phase.py`，说明在 TSP 的 `docs/market-phase.md`。阈值按 2020-08 到 2026-08 共 1454 个交易日的分位数定。先做 EMA 平滑（alpha 1/3），新阶段连续 2 天才切换。判定顺序如下：

| 阶段 | 条件 |
| --- | --- |
| 高潮 | 2 板以上 ≥ 50，或首板 ≥ 220 |
| 主升 | 高度 ≥ 7、2 板以上 ≥ 15、晋级率 ≥ 0.23；或晋级率 ≥ 0.30、高度 ≥ 5、2 板以上 ≥ 12 |
| 冰点 | 高度 ≤ 4、2 板以上 ≤ 6、首板 ≤ 24，三个都满足 |
| 退潮 | 晋级率 < 0.15 且宽度从 5 日前高位回落；或晋级率 < 0.13 且封板率 < 0.57 |
| 启动 | 2 板以上较 5 日前 +3 且 ≥ 8，或高度抬升且 ≥ 5；同时晋级率回到约 0.19–0.20 |
| 修复 | 其余 |

- 环境是偏弱或弱势时，主升、高潮、启动一律算修复。
- 晋级率是昨天的连板池今天继续封板的比例，池子不足 10 只不算。
- 梯队完整度是 2 板到最高板之间非空档位的占比，高度不足 3 不算。

### 主线

`services/market_mainline.py`。按概念或行业聚合当天涨停，排名后加权：涨停家数 .35、最高板 .25、梯队档位 .25、2 板以上 .15。当天涨停不足 3 只的不参与。历史主线用的是今天的成分，早年会有偏差，页面要说明。

### 板块轮动

`services/sector_rotation.py`。板块涨幅是成分股等权平均，单股超过 ±30% 当脏数据剔除。轮动强度 = 1 − 现在前 10 与一小时前前 10 的重合率。活跃度看最近 30 分钟。综合分是涨幅与资金流各一半，没有资金流就只看涨幅。

`services/rps_rotation.py` 是另一张图：每列一个交易日，各自把概念按当日涨幅从高到低排。

### 异动偏离

`services/abnormal_moves.py`。偏离值 = 个股累计涨跌幅 − 对应指数同期涨跌幅。接近度 = 偏离 ÷ 阈值：≥ 1 已触发，≥ 0.7 边缘，≥ 0.5 观察。

| 窗口 | 主板 | 创业板、科创板 | 北交所 |
| --- | --- | --- | --- |
| 3 日 | ±20% | ±30% | ±40% |
| 10 日 | +100% / −50% | 同左 | 同左 |
| 30 日 | +200% / −70% | 同左 | 同左 |

「10 日内 4 次同向异常波动」它没有实现。2026-07-06 起主板 ST 用普通股票的标准。

### 涨跌停

`price_limits.py`。主板 10%，创业板与科创板 20%，北交所 30%；主板 ST 在 2026-07-06 前是 5%，之后 10%。新股前 5 个交易日不设限，北交所只有首日。

真假涨停在 `services/depth_service.py`：价格到了涨停价只算「价格涨停」，再用五档盘口判断是否真封住，两件事分开存。

### 竞价

- `services/auction_benchmark.py`：盘前风向标每天 5–6 只，名单来自同花顺扶摇接口，不是算出来的。附当天与次日的实际涨跌。
- `custom/auction_scan`：09:25 全市场扫描，默认高开 ≥ 5%、竞价量比 ≥ 10；过了 09:30 不补录。

### 关键价位

`indicators/levels.py`。成交密集区（40 个价格分箱）、枢轴点、N 日新高新低与前高前低、布林与肯特纳通道、ATR 止损、缺口（近 120 日）、斐波那契（近 120 日）。

## 数据与账务口径

| 项 | 规则 | 位置 |
| --- | --- | --- |
| 历史日线是否完整 | 过去某天的行情写入时刻早于当天 15:30，就是盘中快照，要重拉 | `services/data_integrity.py` |
| 分钟线是否完整 | 一天 240 根 | `services/minute_gaps.py` |
| 财务数据何时可用 | 严格晚于公告日的交易日才生效；缺值留空，不填 0 | `backtest/fundamentals.py` |
| 模拟盘费用 | 佣金双边 0.025%、最低 5 元，印花税卖出 0.1%，滑点 5 个基点 | `strategy/paper.py` |
| 模拟盘撮合 | 一手 100 股，不复权价；停牌顺延，最多 3 个交易日；默认涨停买单、跌停卖单拒单 | 同上 |
| 可卖数量 | 按成交批次；股票与普通 ETF 次日可卖，当日回转 ETF 当天可卖 | 同上 |
| 账目 | 成交流水是唯一依据，持仓、现金、净值都从它重算；改错只追加，不改旧行 | 同上 |

印花税 0.1% 是它的默认值，用之前核对现行税率。

## 我们对应的代码

多数文件的注释写了照 TSP 哪个文件、哪个提交。改口径先看注释。

| 口径 | 我们的文件 |
| --- | --- |
| 情绪分 | `packages/market/src/emotion-score.ts`、`packages/data-engine/src/ashare/emotion.rs` |
| 六阶段、主线、轮动 | `packages/data-engine/src/ashare/phase.rs`、`mainline.rs`、`rotation.rs` |
| 梯队、封板、异动偏离 | `packages/data-engine/src/ashare/ladder.rs`、`seal.rs`、`abnormal.rs` |
| 板块盘中曲线 | `packages/market/src/cn-board-intraday.ts` |
| 涨跌停与交易规则 | `packages/market/src/rules-cn.ts`、`cn-limit-window.ts`、`etf-rules-cn.ts` |
| 财务、数据完整性 | `packages/market/src/cn-financials.ts`、`data-health.ts`、`data-coverage.ts` |
| 关键价位 | `packages/chart/src/studies/key-levels.ts` |
| 模拟盘与账目 | `packages/execution/src/paper-orders.ts`、`packages/ledger/src/paper-fees.ts`、`sellable.ts`、`daily-nav.ts`、`rounds.ts` |

## 对齐表之后 TSP 新增的

v0.4.1 到 v0.5.3，抄自它的版本说明，**还没有逐项进对齐表**：

- 个股详情：自定义信息条、自定义指标公式（可引用扩展字段、可反转纵轴）、常用周期、副面板
- 选一个历史交易日看策略当天的结果，日 K 标出策略日
- 策略列表的列方案，切换策略时自动换列
- 竞价页：竞价价格、匹配量、逐笔明细；09:25 全市场扫描
- 指数分时黄白线：黄线是个股平均涨跌幅
- 分钟 K 按日或按范围重拉，体检分股票与 ETF
- ETF 日 K 单独补齐，ETF 回测与模拟盘
- 桌面端侧栏可收成图标；统一导入入口；飞书卡片格式
- AI 读自选、持仓提醒和扩展表前逐次确认
- 移除了内置的通达信量化行情插件

## 已定的取舍

见 [A 股看盘与复盘 · 范围](08-ashare.md#范围)。
