## 0. Golden Slice Gate — 不通过不得扩大并行

- [ ] 0.1 固定原始 Web 基线为 1280x900 raw window，并生成 `migration/baseline/default-web-product-crop.png`（1232x742，x=48/y=96）；用 `migration/baseline/visual-baseline-manifest.json` 记录 crop 坐标、Shell/面板区域和截图证据路径
- [ ] 0.2 实现真实原生 Shell 黄金切片：Watchlist 8+ 行、Chart quote strip/candles、DOM 双侧 14 档、Tape 44 行、Footprint 48 bar/POC/Delta；禁止统一 ShellPanel 文本或 primitive-count 投影
- [ ] 0.3 验证黄金切片行为：Watchlist→A 组广播、GO bare symbol、Replay enter/pause/step/exit、Tape freeze、Chart/Orderflow viewport 保持、DOM RiskGate 拒绝零副作用、布局坐标恢复
- [ ] 0.4 通过 manifest 定义的 raw/crop、固定 fixture、三主题状态探针和关键区域视觉对照；缺任一 reference/comparison artifact 或截图错位都失败，未通过时不得启动或验收后续四组面板并行实现

## 1. Wave 0 — 迁移基线与共享契约（串行集成边界）

- [ ] 1.1 冻结现有 Web 终端基线：记录默认工作区、面板清单、命令别名、主题、关键窗口尺寸、代表性用户流程和 fixture 数据；产出 `migration/baseline/` 清单与截图索引
- [ ] 1.2 建立 Cargo workspace 与六个 crate 骨架：`katana-app`、`katana-theme`、`katana-domain`、`katana-data`、`katana-render`、`katana-panels`；固定 Rust toolchain、GPUI 依赖来源和 Windows 最小启动命令
- [ ] 1.3 定义共享领域契约：PanelSpec、PanelInstance、Workspace、Container、LinkGroup、QuoteState、DataStatus、CommandPlan、RiskVerdict、ThemeTokens；为每个契约提供 Rust 类型、JSON/fixture 示例和字段说明
- [ ] 1.4 定义旧工作区 v0/v1/v2 到版本化 Rust schema 的迁移矩阵，并为非法 group、缺失字段和未知面板类型写出预期降级结果
- [ ] 1.5 建立 agent 文件所有权矩阵和集成接口清单；明确 Wave 1/2 agent 的输入契约、可写目录、禁止修改区域、局部验证命令和交付接口
- [ ] 1.6 建立统一验证入口：局部 crate 测试、领域/数据/渲染测试、视觉基线、Windows release 构建、资源检查和旧运行时依赖扫描命令

## 2. Wave 1A — Rust 领域内核（可并行，依赖 1.3/1.4）

- [ ] 2.1 实现 PanelSpec、PanelInstance、PanelType、PanelMeta、PanelConfig 的可序列化 Rust 类型；只写 `crates/katana-domain/`
- [ ] 2.2 实现 Workspace、Container、Layout、Workspace 集合和面板实例转换；覆盖打开、关闭、移动、分组、Tab、布局更新和单例约束
- [ ] 2.3 实现旧工作区迁移与归一化纯函数；覆盖单工作区、v1、v2、非法联动组和未知面板类型 fixture
- [ ] 2.4 实现 LinkGroup 品种传播规则；覆盖 A/B/C/D/独立组、GO Bar 主组路由、自选股路由和面板独立品种
- [ ] 2.5 实现 GO Bar 命令解析、面板别名解析、错误结果和 CommandPlan；覆盖 `bt`、`review run`、`news`、`risk`、`theme` 与 bare symbol
- [ ] 2.6 实现 Replay 状态机与 Hotkey dispatch 规则；覆盖播放/暂停、回放静默交易热键、global/panel scope 和状态反馈
- [ ] 2.7 实现统一 RiskGate/RiskVerdict；覆盖默认锁定、买卖、撤单、非交易意图和回放态边界
- [ ] 2.8 为领域内核运行局部单元测试和迁移 fixture 测试；不得运行项目级全量构建，不得修改 Shell、面板、数据适配器和主题目录

## 3. Wave 1B — KATANAview 视觉系统（可并行，依赖 1.1/1.3）

- [ ] 3.1 从 `app/globals.css`、`app/terminal.css`、`app/backtest.css` 和终端组件提取颜色、字体、间距、密度、边框、圆角、状态和图表 token；产出 token 对照表
- [ ] 3.2 实现 `katana-theme` 的 ThemeTokens、light/dark/terminal 主题、字体和图标资源声明；不得修改领域和面板代码
- [ ] 3.3 实现 Shell、Panel Header、Table、Chart、Orderflow、Dialog、StatusBar 的通用视觉样式函数；所有语义状态必须来自 token
- [ ] 3.4 建立固定窗口尺寸、固定 fixture、固定主题的视觉基线采集与对照入口；先覆盖主 Shell、默认工作区、表格、图表和状态栏
- [ ] 3.5 运行主题 crate 局部构建与视觉基线 smoke test；不得在此任务中调整面板领域行为或接入真实数据

## 4. Wave 1C — 数据契约与适配器（可并行，依赖 1.3）

- [ ] 4.1 实现统一 Quote、Index、News、TradeTick、OrderBook、Orderflow、Backtest 和 Series 数据类型以及 DataStatus/Provenance
- [ ] 4.2 实现 `/api/aquote`、`/api/atrade`、`/api/amarket` 的 Rust 客户端；覆盖请求参数、GBK/JSON 解析结果、超时和错误映射
- [ ] 4.3 实现 `vbt-service` health/strategies/backtest/sweep 客户端；保留现有字段契约并暴露服务来源、fixture 回退和错误状态
- [ ] 4.4 实现 fixture、实时、replay 三种数据模式与统一订阅接口；覆盖时间推进、播放/暂停、来源状态和不伪造 LIVE
- [ ] 4.5 实现主源/备用源/上一有效快照/空态的降级策略与新鲜度阈值
- [ ] 4.6 为数据 crate 运行 JSON contract、异常数据、超时、降级、来源和新鲜度局部测试；不得修改面板渲染和 Shell 状态

## 5. Wave 1D — Rust 图表与订单流绘制（可并行，依赖 1.3；不得依赖 Shell）

- [ ] 5.1 定义 ChartSeries、OrderflowSnapshot、Viewport、Crosshair 和 RenderFrame 的渲染输入输出接口
- [ ] 5.2 实现 K 线/价格图绘制 primitive；覆盖时间轴、价格轴、涨跌色、缩放、滚动、十字光标和增量更新
- [ ] 5.3 实现 Footprint/POC/VWAP/大单气泡绘制 primitive；覆盖买卖方向、可见窗口和更新时保留 viewport
- [ ] 5.4 实现 Liquidity Heatmap/Orderflow/Market Heatmap primitive；覆盖热力强度、过期态和空态
- [ ] 5.5 为渲染 primitive 建立固定输入、坐标尺度、增量更新和 viewport 保持测试；不得接入最终 PanelRegistry

## 6. Wave 2A — 数据表格面板（可并行，依赖 2.x/3.x/4.x）

- [ ] 6.1 实现 Watchlist：高密度报价列、选中、键盘导航、A 组品种广播和 LIVE/STALE/FIXTURE 状态
- [ ] 6.2 实现 Screener、Positions、Option Chain：虚拟化行、排序/筛选、列宽、空态和数据来源
- [ ] 6.3 实现 News、Financials、Fundamentals、Shareholding 等信息面板：加载、空态、错误态和品种绑定
- [ ] 6.4 为表格面板编写局部交互测试；只写各自面板目录，不修改共享注册表和主 Shell

## 7. Wave 2B — 行情面板（可并行，依赖 2.x/3.x/4.x/5.2）

- [ ] 7.1 实现 Price Chart 面板：面板配置、viewport、主题 token、数据状态和跨光标
- [ ] 7.2 实现 Order Book：买卖深度、数量对齐、刷新、选中、过期态和联动组品种
- [ ] 7.3 实现 Tape：逐笔成交虚拟列表、买卖方向、时间排序、滚动保持和来源状态
- [ ] 7.4 为行情面板运行局部交互和固定 fixture 测试；不得修改 `katana-render` primitive 的公共接口

## 8. Wave 2C — 订单流面板（可并行，依赖 2.x/3.x/4.x/5.3/5.4）

- [ ] 8.1 实现 Footprint 面板：买卖列、POC/VWAP、大单气泡、阈值配置和 viewport 保持
- [ ] 8.2 实现 Liquidity Heatmap 与 Orderflow Chart：热力层、可见窗口、十字光标和过期/空态
- [ ] 8.3 实现 Market Heatmap 与 Flow Summary：聚合数据、涨跌色、筛选和来源标识
- [ ] 8.4 为订单流面板运行固定数据和增量更新局部测试；不得修改主 Shell、全局状态或最终注册表

## 9. Wave 2D — 量化、风险与证据面板（可并行，依赖 2.x/3.x/4.x）

- [ ] 9.1 实现 Backtest/VBT 面板：策略、统计、交易记录、权益曲线、回撤、月度收益和服务/fixture 来源
- [ ] 9.2 实现 VBT Sweep、MAE/MFE、Evidence 和 Analytics 面板：参数扫描、证据状态、超时和空态
- [ ] 9.3 实现 Trade Ticket、Positions/Orders、Stress Test：PAPER 锁、RiskGate verdict 和禁止交易副作用
- [ ] 9.4 实现 Journal、Intel Timeline、Sentiment、Prediction 等非交易面板的状态、配置和空态
- [ ] 9.5 为量化与风险面板运行服务契约、锁定态和 fixture 回退局部测试；不得修改全局交易锁实现

## 10. Wave 3 — Shell 与注册表集成（单一 integration owner，依赖 Wave 1/2）

- [ ] 10.1 实现原生窗口、Root、应用生命周期、字体/图标资源加载和启动失败诊断
- [ ] 10.2 将 `katana-theme` 接入 Shell、Dock、面板容器、菜单、弹层和状态栏；完成 light/dark/terminal 主题切换
- [ ] 10.3 将 `katana-domain` 接入工作区 Dock、面板 Tab、布局持久化、旧档迁移和 workspace 切换
- [ ] 10.4 将 GO Bar、Ticker、Replay Control、Market Case、Workspace Tabs、Status Bar 和全局 Hotkey 接入主 Shell
- [ ] 10.5 建立唯一 PanelRegistry/PanelHost，将所有 Wave 2 面板按 PanelSpec 接入命令别名、默认尺寸、单例和多实例规则；每个已知类型必须绑定真实原生视图，禁止用 pending/lane-ready/primitive-count Shell 卡片代替
- [ ] 10.6 将 `katana-data` 接入全局状态和面板订阅，确保来源、新鲜度、回放和降级状态在 Shell 与面板一致显示
- [ ] 10.7 将 `katana-render` 接入 Chart、Footprint、Heatmap 和 Orderflow 面板，验证增量刷新不重置用户视图
- [ ] 10.8 运行原生应用代表性工作流：启动、切换品种、打开面板、移动/堆叠、回放、触发交易快捷键、重启恢复
- [ ] 10.9 实现 System Lane 的 Alerts、Hotkey Center、Orderflow Debug 真实视图、配置、状态和局部测试，并写入 42 行 parity matrix evidence
- [ ] 10.10 实现 Browser Compat Lane 的 TV Terminal、Web Embed 受控隔离 WebView/原生等价边界、资源、安全、加载/错误/刷新测试，并写入 parity evidence
- [ ] 10.11 为 `panel-parity-matrix.json` 每个 type 补齐 owner/task/native_view_id/fixture/settings/test_path/visual_artifact/evidence_status，并让缺失/失败字段阻止 cutover

## 11. Wave 4 — 全量验证与原生切换门禁（串行）

- [ ] 11.1 运行 Rust workspace 格式检查、编译、领域测试、数据契约测试、渲染测试和面板交互测试
- [ ] 11.2 在固定窗口、固定 fixture、light/dark/terminal 主题下运行关键视图视觉基线对照，并修复关键区域漂移
- [ ] 11.3 执行 Windows release 构建和干净资源目录启动 smoke test，验证字体、图标、主题和数据客户端资源完整
- [ ] 11.4 执行运行时依赖扫描：主 Shell/domain/data/render 不得加载 Next、React、DOM、Material Web、`react-grid-layout`、旧 JS chart/orderflow runtime；仅允许 parity matrix 明确列出的 TV Terminal/Web Embed 隔离 WebView 依赖
- [ ] 11.5 执行迁移 fixture：旧单工作区、v1/v2 workspace、非法 group、未知 panel type、旧主题和配置恢复
- [ ] 11.6 执行端到端切换门禁：完整 14-container layout、42 行 panel matrix、FR-1..FR-18 behavior matrix、三主题、LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR provenance、PAPER/Replay 无交易副作用和默认 Rust 入口全部通过；任何占位投影或缺失 evidence 都阻止 cutover
- [ ] 11.7 将默认产品启动命令切换为 Rust 原生应用，移除旧 Web 启动路径和主客户端运行时依赖；保留旧代码仅作归档/基线
- [ ] 11.8 记录最终发行物、构建命令、验证证据和回滚到上一版本发行物的操作说明
- [ ] 11.9 执行 5,000 行表格/P95≤16.7ms 性能基准、启动恢复≤3s、clean-resource Windows smoke，并保存 benchmark/recovery/resource evidence
