# Design: tv-chart-page-parity

状态：**未验证草案**。接入方式、port 形状、分期是 agent 设计，未经用户确认；D-010 只锁"对齐目标 =
用户的 TV 图表页"与"两套图表并存"。

## 1. 目标页采集（Phase 0，门）

三条路径任选其一：

| 路径                   | 前提                                                      | 静态证据                             | 动态证据                 |
| ---------------------- | --------------------------------------------------------- | ------------------------------------ | ------------------------ |
| omp browser relay      | 用户在开着 TV 的 Chrome 装 `omp browser-relay install`    | `ariaSnapshot` + 截图 + 计算样式     | 真实 tab 逐项交互测量    |
| Browser Bridge (`bbx`) | 装扩展并 Enable 该窗口                                    | `dom.query` / `styles` / `a11y-tree` | 同上                     |
| 用户手工               | 全页截图（1440×900 + 实际分辨率）+ TV「布局导出」（若可） | 仅视觉                               | 需短录屏；缺则 `unknown` |

采集清单（缺一项即在 tasks 标 `unknown`）：

1. 多图布局（几张图、同步组：品种/周期/十字线/时间/绘图）
2. 每张图的指标与绘图集
3. 顶栏可见控件顺序；左侧绘图栏是否展开；右侧栏开着哪个面板；底栏开着哪个
4. 主题、配色（涨跌色方向）
5. 手感（动态）：滚轮缩放步长、拖拽惯性、hover 出现延迟、面板开合动效时长、快捷键

采集后每一项归入三分矩阵：

| 类别                                              | 处理                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A. Charting Library / Trading Terminal 原生可配置 | 用 widget options / features / widgetbar / overrides 兑现，先按当前 vendor 版本实测 API 是否存在 |
| B. KATANAview 必须桥接                            | 品种身份、行情、来源徽章、工作区持久化、联动组                                                   |
| C. TradingView.com 云端专属或授权未知             | saved layout 导入、社区指标、云告警、Ideas：标 ⬜，不承诺                                        |

## 2. 行情读模型 port（两套图表共用）

现状：TV 面板绑定 `createMockDatafeed`；lightweight-charts 侧的数据获取在**面板层**
（`components/terminal/price-chart.tsx:395-482` 从 `alternativeSlice` / fallback / 实时 quote 组装 candles，再调
`adapter.setCandles` / `updateLastCandle`），`lib/lightweight-charts-adapter.ts` 是纯渲染器。kd-feed 是价格唯一真源（D-005）。

方案：port 放在面板上游（`PanelContext` / `lib/market-data-read-port.ts`，名称待定），**只做行情查询/订阅**；
联动组、时间范围选择、工作区持久化都不进 port。

```ts
// 交易品种身份（CONTEXT.md：品种代码本身不足以跨交易场所唯一确定交易品种）
type InstrumentRef = { venue: string; symbolCode: string; marketType?: string };

type DepthCapability =
  | { kind: "l2-stream"; subscribe(cb): Unsubscribe } // Binance（现有 useBinanceL2）
  | { kind: "snapshot-l5"; subscribe(cb): Unsubscribe } // A 股 live-source 真买五卖五（现有 order-book.tsx 路径）
  | { kind: "unavailable"; reason: string }; // 全深度 / 历史推导流动性图："A股实盘深度未接入（仅五档快照）"

interface MarketDataReadPort {
  resolve(ref: InstrumentRef): Promise<Instrument | null>;
  bars(inst: Instrument, range: TimeRange, res: Resolution): Promise<Bar[]>; // historical-klines / alternative slice / replay 游标；live-source 不提供 bars
  subscribeBars(inst, res, cb): Unsubscribe; // 同上；实时 bar 更新由 quote 驱动现有 candle 组装逻辑
  subscribeQuote(inst, cb): Unsubscribe; // 唯一入口 = kd-feed quote lane（D-005）；A 股 live 经 live-source 注册的 provider 进入，origin 作 provenance
  depth(inst): DepthCapability; // 按 venue 给能力：不关掉已有五档盘口，也不把快照冒充全深度
}
```

- `@katana/terminal`（`packages/tv-chart`）只导出 vendor-neutral `TvTradingDatafeed` port 类型与 `mock.ts`；
  **不**新增依赖 app 模型的实现，避免扩大 `packages/tv-chart → 根 lib` 反向耦合。
- app 侧 `lib/tv-datafeed-adapter.ts`：实现 `TvTradingDatafeed` ← `MarketDataReadPort`，注入 TV 面板。
- `price-chart.tsx`：candle 组装改为从 port 取 bars / quote，再喂 `adapter.setCandles`；adapter 不动；golden / visual 测试逐条不变。
- 联动组：TV 面板已走 `resolvePanelQuote`（panel-registry.tsx:232-236），不变。
- TV 布局持久化：`localStorageSaveLoad`，键与工作区 id 绑定；工作区删除时清理。

## 3. Chart-first 工作区形态（依赖 §0）

- 新默认模板 `chart-first`：TV Pro 主图；右侧 widgetbar 由 TV 自带；KATANAview 面板作为可折叠底栏 / 右侧 tab。
  开合状态、比例、指标集：**采集前 `unknown`**。
- 顶部 chrome：`tradingview-design-alignment` 已锁定 40/24/24/28px 四行几何并有 e2e 断言。若采集显示用户页是
  单行顶栏，几何改动在该 change 追加，本 change 不单方面推翻。D-001 约束：工作区级来源徽章常驻，面板级徽章只在
  lane 与工作区不同或降级时显示，测试锁可见性。
- Replay：依赖 `unify-historical-replay-session` 的统一 replay 表面；本 change 不实现合并。
- 分组导航：`command-bar.tsx:126-136` 改为打开该组面板列表（menu-button，沿用已装 base-ui 模式）。
- maximize：容器级最大化（RGL 外覆盖层），不做 float/dock（保持 panel-container.tsx:8-10 的后置决定）。

## 4. TV 能力接线（不依赖采集，可先做）

| 能力        | 现状                         | 接线                                                                                                                                                                                                                                                                                                                      |
| ----------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| datafeed    | mock 单例                    | §2 `lib/tv-datafeed-adapter.ts`                                                                                                                                                                                                                                                                                           |
| broker      | 未传 → trading features 全关 | `createGatewayBrokerFactory(gateway)`：account-less（`gateway.ts:111-118` orders/positions/executions/accountsMetainfo 全空，`isTradable=false`）；作用仅是把 TV 侧 mutation 送进同一 Execution Gateway 后拒绝并显示锁定。**不提供账户读视图**；真实读模型另立 adapter（数据源可为 UTA，见 `openalice-embedded` Phase 3）。**TV 侧交易控件按 `TRADING_TERMINAL_FEATURES` 全关**：account-less gateway 对每个 mutation 必拒，开着的按钮 + 一条解释横幅只是噪声；brokerFactory 仍注入以保住唯一执行 seam |
| save/load   | 零调用                       | 注入 `localStorageSaveLoad`                                                                                                                                                                                                                                                                                               |
| widgetbar   | `{details:true}`             | **已关**（`right_toolbar` + `show_object_tree`，`tv-terminal.tsx:22-27`）：工作区已有自选面板，TV 内再开一份在 6 列布局把 K 线压到 ~42% 宽（`targets/127-0-0-1/evidence-2026-09-12/` 量化）。采集后按矩阵 A 类重新定档                                                                                                                                                                                                                                                                                                     |
| vendor 缺失 | 空 div                       | 面板显示"依赖未就绪：TV vendor 缺失，运行 sync-tv-vendor"（D-009）                                                                                                                                                                                                                                                        |
| 模板覆盖    | 1/15                         | `chart-first` 默认 + 现有 archetype 的 `chart` 位可切 TV（用户选，不自动替换）                                                                                                                                                                                                                                            |

## 5. 分期

- Phase 0：采集（门）。
- Phase 1：§2 + §4（不依赖布局细节）。
- Phase 2：§3（依赖采集）。
- 每期结束：`ORDERFLOW_ACCEPTANCE_GATES.md` 五门 + 浏览器证据 + Code Intel normal（CERE-455 转绿后）。

## 6. 失败态 / 回滚 / 证据边界

- 失败态：vendor 缺失、datafeed 未就绪、depth `UNAVAILABLE` 都必须可见（D-009 / D-001），不得空白或伪装。
- 回滚：`chart-first` 是新增模板，不改现有模板；port 引入后 `price-chart.tsx` 行为由 golden 测试锁定。
- 证据：每项接线在 `tv-terminal.test.tsx` / `gateway.test.ts` / port 单测有断言；采集证据在 targets 目录。

## 7. 风险

- 当前 vendor 版本是否含 Trading Terminal 全部 widget 与多图 API：目录含 `mock_broker.js` / `broker-sample`，倾向是；需实测。
- 用户布局若依赖 C 类能力，只能标 ⬜ 并明示。


## 附录：直连行情面板盘点

以下面板仍直接导入 live-source 或 use-binance-*；本期仅盘点，不迁移，后续另立迁移任务：

- `components/terminal/panels/depth-profile.test.tsx` — use-binance-l2
- `components/terminal/panels/depth-profile.tsx` — use-binance-l2
- `components/terminal/panels/flow-summary.tsx` — use-binance-l2
- `components/terminal/panels/heatmap.tsx` — live-source
- `components/terminal/panels/liquidity-heatmap.test.tsx` — use-binance-l2
- `components/terminal/panels/liquidity-heatmap.tsx` — use-binance-l2
- `components/terminal/panels/order-book.test.tsx` — live-source, use-binance-l2
- `components/terminal/panels/order-book.tsx` — live-source, use-binance-l2
- `components/terminal/panels/real-analysis-provenance.test.tsx` — live-source
- `components/terminal/panels/screener.tsx` — live-source
- `components/terminal/panels/tick-stream.test.tsx` — use-binance-l2
- `components/terminal/panels/tick-stream.tsx` — use-binance-l2
