# KATANAview PRD Addendum: Kernel Replacement Implementation

## A. Runtime Replacement Boundary

最终主客户端运行时：

```text
Rust + GPUI
  ├── katana-app
  ├── katana-theme
  ├── katana-domain
  ├── katana-data
  ├── katana-render
  └── katana-panels
```

应用层必须复刻当前 Web 端的可观察效果。GPUI Component 的职责是：

- DockArea / PanelView / Tab Stack
- Table / Virtual List / TableDelegate
- Dialog / Input / Menu / Sheet
- Window / focus / keyboard / layout
- 自定义 Element 的 layout/prepaint/paint 接口

GPUI Component 默认主题、默认布局和默认 panel composition 不属于 KATANAview 的产品效果，不能直接采用。

## B. Golden Slice First

在所有 agent 并行前，先完成固定 1280x900 raw window 和 `migration/baseline/default-web-product-crop.png`（1232x742，x=48/y=96 pure product viewport）的完整切片；浏览器 chrome、任务栏和其他窗口必须排除，截图失败或 crop 不可复核时 gate 失败。

```text
MKT/DESK/LAB
GO
Ticker
Replay/CASE/SOURCE/EVIDENCE
Workspace Tab
Watchlist
Price Chart
DOM
Tape
Footprint
Status Footer
```

确定性 fixture：

- Watchlist：AAPL、NVDA、MSFT、TSLA、AMZN、META、GOOGL、JPM
- DOM：14 ask + 14 bid，数量非零
- Tape：44 行
- Footprint：48 bars、每 bar 多价格层级、POC、Delta
- 所有状态：FIXTURE、REPLAY、PAPER LOCKED

必须先验证：

- Watchlist 选中 → A 组 symbol 广播
- GO bare symbol → A 组路由
- Replay enter/pause/step/exit
- Tape freeze/pending
- Chart incremental update 保持 viewport/crosshair
- Footprint/orderflow incremental update 保持 viewport/crosshair
- DOM limit intent → RiskGate REJECTED、零副作用
- Workspace/container/layout 恢复

Golden Slice 未通过，不允许把抽象 contract、RenderFrame、primitive count 或 pending projection 视为面板完成。

## C0. Frozen 42-Panel Parity Manifest

`migration/baseline/panel-parity-matrix.json` 是 42 个已知 PanelSpec 的冻结清单。每行必须由一个 vertical owner 认领，并补齐真实 Native View、原始内容字段、命令/打开行为、quote/link-group 规则、settings、empty/error/stale/replay/provenance 状态、局部行为测试和 visual artifact。当前四个 lane 只是实施分组，不得遗漏 `ai`、`alerts`、`tvterminal`、`viz`、`dividends`、`events`、`rotation`、`optanalytics`、`portanalytics`、`correlation`、`fx`、`web`、`hotkeys`、`orderflowdebug` 等 registry 类型。

## C1. Browser-Bound Panels

`tvterminal` 和 `web` 的用户可见效果不得静默删除。Native Client 可以通过受控隔离 WebView 兼容边界承载它们，但 WebView 不得承担主 Shell、主面板状态、主数据流或默认启动 runtime；两类面板必须拥有自己的资源打包、加载/错误/刷新、安全和视觉验收。

## C. Vertical Slice Ownership

### Table Lane

拥有：

```text
Watchlist
Screener
Positions
Option Chain
News
Financials
Fundamentals
Shareholding
Dividends
Events
FX
```

交付：

- 实际 GPUI Table/Virtual Table
- 原始列结构、行高、排序、筛选、列宽、选中
- 原始 status/source/group 反馈
- A 组 symbol intent
- 实际 fixture rows
- PanelView 可挂载实体

### Market Lane

拥有：

```text
Price Chart
Order Book
Tape
```

交付：

- Chart custom view：quote strip、OHLCV、timeframe、candles、volume、grid、axes、crosshair、indicator/VP seam
- DOM：14 levels、depth bars、best/spread/imbalance、PAPER/RiskGate controls
- Tape：44 rows、direction、tick marker、large tiers、speed、freeze、pending、source badge
- 真实 fixture 数据和增量状态

### Orderflow Lane

拥有：

```text
Footprint
Orderflow Chart
Liquidity Heatmap
Market Heatmap
Flow Summary
```

交付：

- 自定义 GPUI Element/paint 或等价真实布局
- Footprint cells、POC、Delta、VWAP、modes、legend
- Heatmap history columns、alpha decay、walls、bubbles、crosshair
- OFC lane composition and viewport retention
- 不得把 RenderFrame 文字化

### Quant Lane

拥有：

```text
Backtest
VBT Stats/Sweep/Monthly/MAE-MFE
Evidence
Analytics
AI
Viz Gallery
Sector Rotation
Options Analytics
Portfolio Analytics
Correlation
Trade Ticket
Stress Test
Journal
Intel
Sentiment
Prediction
```

交付：

- 真实 metric cards、equity/drawdown、trade rows、monthly heatmap
- VBT success/unavailable/fixture fallback
- Evidence/analytics blocks
- PAPER/RiskGate locked trade surface
- Journal/timeline/sentiment/prediction visible content

### System Lane

拥有：

```text
Alerts
Hotkey Center
Orderflow Debug
```

交付：

- 真实系统/诊断视图、配置和状态，不得用通用 status card 代替。
- Hotkey rebind/conflict/scope 行为和 Orderflow Debug 的 render metrics 必须有局部测试。

### Browser Compat Lane

拥有：

```text
TV Terminal
Web Embed
```

交付：

- 受控隔离 WebView 或原生等价视图，保留 URL/图表控制、加载/错误/刷新和资源边界。
- WebView 不能承载 Native Shell、主数据流或主 Workspace 状态。

## D. Agent Rules

每个 agent 必须声明：

- 输入契约
- 原始 Web source paths
- 拥有文件
- 禁止修改目录
- 实际 Native View 入口
- 数据 fixture
- 交互 intent
- 局部行为测试
- 截图/视觉证据

禁止交付：

```text
pending
lane ready
primitive count
service unavailable as the whole panel
empty fixture as the whole panel
unmounted render descriptor
```

## E. Final Cutover Gate

以下条件全部通过后，才可以移除旧 Web 主启动路径：

1. 42 个已知 PanelSpec 100% 有真实 Native View，且 `panel-parity-matrix.json` 每行 owner/task/native_view_id/fixture/settings/test_path/visual_artifact/evidence_status=passed。
2. 默认 14-panel Workspace composition 与 `default-layout-manifest.json` 的全部 x/y/w/h、minW/minH、rowHeight、margin、padding、member_ids/active_id 和 Tab Stack state 一致。
3. Golden Slice raw/crop screenshot region comparison 通过 `visual-baseline-manifest.json`；dark/light/tv 三主题都有 reference/capture/comparison evidence。
4. `behavior-parity-matrix.json` 的 FR-1..FR-18 和所有 child_probes 全部 passed。
5. Watchlist、Chart、DOM、Tape、Footprint、Liquidity、Market Heatmap、Flow Summary、Backtest、Sweep、Analytics、Evidence 等核心交互通过。
6. Replay enter/play/pause/step/seek/exit、Link Group A/B/C/D/independent、Workspace persistence、RiskGate 所有交易入口通过。
7. LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR provenance 正确；fixture/replay 不得标 LIVE。
8. `cargo check --workspace`、`cargo test --workspace`、Windows release build、clean-resource smoke 和 NFR-3/NFR-6/NFR-7 evidence 通过。
9. runtime dependency scan 不包含 Next/React/主 DOM/旧 JS chart/orderflow runtime；TV Terminal/Web Embed 仅有明确 allowlist 的隔离 WebView。
10. Native screenshot capture 能可靠指向目标窗口；截图错位、缺 crop、缺 comparison report 或任何 evidence pending 都阻止切换。
