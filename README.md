# KATANAview

KATANAview 是面向主动交易与订单流研究的多面板前端工作台。系统把行情、K 线、DOM、Tape、Footprint、流动性热图、交易与持仓、基本面、组合分析和回测工具放进同一个可保存、可联动的工作区。

> 当前处于持续开发阶段。交易能力遵守 **Evidence / PAPER** 安全边界：演示与分析功能不代表真实交易执行能力，AI 不得直接执行真实订单。

## 当前能力

- 可拖拽、缩放、持久化的多面板工作区
- A/B/C/D 四个品种联动组，以及独立面板模式
- GO bar 命令入口；裸品种代码始终驱动 A 组
- K 线、订单簿、Tape、Footprint、订单流图和流动性热图
- 自选、新闻、筛选、期权、基本面、情绪、事件与行业视图
- 交易票、持仓订单、告警、日志、组合/相关性/压力分析
- TradingView Charting Library 封装包 `@katana/terminal`
- VectorBT 分析面板与独立 Python 服务
- `/lab` 回测组件实验室

部分行情和交易链路仍使用 fixture 或 mock。开发具体面板前，请先确认它的数据来源和 PAPER 边界。
概念成分面板与其它 TSP 支撑面板共用服务端统一代理 `/api/data-management?view=tsp-*`，这是全站唯一的 TSP 客户端边界；概念成分背后是个人维护的 TSP 实例上的同花顺概念快照数据集（ext-data，默认 `ext_gn_ths`）。TSP 读只在 A 股（沪、深、北交易场所）范围内生效：非 A 股交易品种与上游失败一律显式降级，面板显示来源、更新时间和错误/部分数据状态，不回落本地 fixture。该数据源并非官方行情源；概念标签仅表示数据源关系，不是行业分类、荐股或预测结论。数据管理设置页通过 TSP 能力矩阵展示日线、复权因子、实时、分钟、五档和财务数据集的独立提供方路由；不可用或未就绪的数据源保持显式状态，不伪装成可用。

> **实盘订单簿（已知限制，下一轮修）**：L2 实盘链路订阅 Binance 部分深度流 `@depth<levels>@100ms`，该流是 **top-N 部分快照流**（每包自洽完整 top-N），当前整表替换对显示语义**正确**。已知缺口：未做 `u` 单调性保护（乱序/迟到包），断线固定 3s 重连（无指数退避+jitter），且 20 档是**全深热图**（Bookmap 语义 mid±30 档）的数据天花板——全深需升级 `@depth@100ms` 全深 diff 流并做 `U/u/pu` 对账 + REST 重同步。tick size 由价格推断而非 exchangeInfo 元数据，个别真实品种（BTC/DOGE 等）分桶可能错位。这些已列入下一轮（见 `docs/compatibility/status.md`）。清算热图不受影响——它绑定自有 `/api/aliquidation` 服务端代理，浏览器不直连 Binance WS。

## 技术栈

- Next.js 16、React 19、TypeScript 5.7
- Material Web 2
- lightweight-charts、lightweight-orderflow-charts、Recharts
- react-grid-layout
- pnpm workspace
- Vitest
- Python / FastAPI / vectorbt（`services/vbt-service`）

## 本地开发

需要 Node.js 22+ 和 pnpm 11+。

```bash
pnpm install
pnpm dev
```

打开 <http://localhost:3000>。组件实验室位于 <http://localhost:3000/lab>。
本机连接 k-atana 的行情服务时，在 `.env.local` 设置服务端变量：

```dotenv
KATANA_QUOTE_BRIDGE_URL=http://127.0.0.1:12525
```

启用该变量后，`/api/aquote` 只通过本机 quote bridge 取数；桥接不可用或返回不完整行情时会报错，不会静默切回其他行情源。未设置该变量时，保留 TDX 与新浪的既有路径。


`predev` 和 `prebuild` 会自动运行 `scripts/sync-tv-vendor.mjs`，把 `packages/tv-chart` 所需的 TradingView vendor assets 同步到应用侧。若本地缺少对应资产，请先查看 [`packages/tv-chart/README.md`](packages/tv-chart/README.md)。

常用命令：

```bash
pnpm test
pnpm lint
pnpm lint:code
pnpm lint:md
pnpm build
pnpm start
```

`pnpm lint` 会依次运行 TypeScript/Next.js 代码检查和 Markdown 检查。代码规则使用 `eslint-config-next` 的 Core Web Vitals 与 TypeScript 预设，配置位于 [`eslint.config.mjs`](eslint.config.mjs)；Markdown 检查使用 `markdownlint-cli2`，配置位于 [`.markdownlint-cli2.jsonc`](.markdownlint-cli2.jsonc)。构建产物、依赖、TradingView vendor、Rust/Python 子项目和历史生成目录按配置排除，lint 不会自动修改业务文件。

VectorBT 服务独立运行：

```bash
cd services/vbt-service
uv sync
uv run fastapi dev main.py
```

## 项目结构

```text
app/
  page.tsx                 主交易终端入口
  lab/page.tsx             回测组件实验室
  api/{aquote,amarket,atrade,tsp/concepts}/
  terminal/                工作区、面板注册表与交易终端 UI
  backtest/                回测实验室组件
lib/                       PanelSpec、行情、工作区等领域逻辑
packages/tv-chart/         TradingView 终端封装包
services/vbt-service/      VectorBT/FastAPI 分析服务
docs/ux/                   UX 决策、验收门与 ATAS 参考资料
```

面板通过 `PanelSpec` 自描述并集中注册在 `components/terminal/panel-registry.tsx`。新增面板时应优先复用现有注册、设置、联动和命令机制，避免在 dashboard 中另建分支。

## 协同开发约定

1. 开工前先读 [`CONTEXT.md`](CONTEXT.md)，统一 PanelSpec、联动组、工作区、kd-feed 和 PAPER 边界等术语。
2. 涉及 UX 或订单流交互时，按 [`docs/ux/README.md`](docs/ux/README.md) 的顺序检查已裁定事项和 ATAS 参考资料。
3. Lovable 仅用于参考皮和交互 mockup；产物需按本仓 Material Web 技术栈重写，不直接提交生成代码。
4. 保持改动小且可验证；提交前至少运行与改动相关的测试，重要改动再运行 `pnpm build`。
5. 新增面板应声明完整 `PanelSpec`，并明确数据来源、`quoteBound`、多实例策略、设置 schema 与 PAPER 风险边界。

## 文档索引

- [`CONTEXT.md`](CONTEXT.md)：领域词汇与工具分工
- [`docs/ux/README.md`](docs/ux/README.md)：UX 工程入口与检索顺序
- [`docs/ux/UX_DECISION_LEDGER.md`](docs/ux/UX_DECISION_LEDGER.md)：已确认的 UX 决策
- [`docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md`](docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md)：订单流功能验收门
- [`docs/ux/ATAS_COMPATIBILITY_MATRIX.md`](docs/ux/ATAS_COMPATIBILITY_MATRIX.md)：ATAS 对标范围
- [`docs/compatibility/README.md`](docs/compatibility/README.md)：TapeDelta `kline-orderbook-chart` clean-room 兼容冻结（scope / API / 数据契约 / footprint / heatmap / 渲染 / 交互 / 主题 / status）
- [`docs/DEVELOPMENT_PIPELINE.md`](docs/DEVELOPMENT_PIPELINE.md)：Code Intel、产品化评估、OpenSpec 与交付管线
- [`docs/PRODUCTIZATION_READINESS.md`](docs/PRODUCTIZATION_READINESS.md)：商业量化前端完备性模型与首个纵向验收旅程
- [`docs/FLEET_COLLABORATION.md`](docs/FLEET_COLLABORATION.md)：Codex、Claude Code、Orca、GitHub 与 Linear 的协作边界
- [`docs/prd/高级订单流渲染.md`](docs/prd/高级订单流渲染.md)：高级订单流渲染 PRD 与功能规格
- [`docs/archive/INTEGRATE-TASK.md`](docs/archive/INTEGRATE-TASK.md)：历史集成任务记录
- [`docs/design/DESIGN.md`](docs/design/DESIGN.md)：产品设计与视觉权威
- [`docs/design/MOTION.md`](docs/design/MOTION.md)：动效与 reduced-motion 权威
- [`packages/tv-chart/README.md`](packages/tv-chart/README.md)：TradingView 封装说明

## 当前开发重点

- 持续校准订单流与 ATAS 工作流的兼容体验
- 明确 mock、fixture 与实时数据链路的边界
- 在已建立的 fail-closed Execution Gateway 上继续接入统一账户/订单生命周期；TradingView broker 保持显式、可审计
- 补齐面板级测试、性能门槛和开发文档
- 建立真实浏览器旅程、可访问性、可观测、发布、回滚、许可与数据权益证据
- 维护工作区、面板注册和跨面板联动的一致性

本仓早期由 v0 生成基础版本；v0 已于 2026-07-04 退出当前开发流程。后续开发以本仓代码、领域文档和 UX 决策台账为准。
