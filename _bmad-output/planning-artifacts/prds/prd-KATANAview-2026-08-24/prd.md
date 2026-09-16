---
title: KATANAview 完整吸收 OpenTerminalUI 产品能力
status: final
created: 2026-08-24
updated: 2026-09-10
implementation_gate: pending
id_namespace: katana-otui-absorption
---

<!-- /autoplan restore point: C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/main-autoplan-restore-20260824-024757.md -->

# PRD：KATANAview 完整吸收 OpenTerminalUI 产品能力

## 0. 文档目的

本文是 KATANAview 产品、UX、架构、数据、工程、风控和发布团队的共同产品契约。目标是把 `https://github.com/Hitheshkaranth/OpenTerminalUI` 的完整**产品能力**吸收到 KATANAview：覆盖用户可见工作流、领域服务、数据/身份/存储基础设施、安全边界和证据资产，但不把每个 React/Python 文件都当成产品能力，也不建立第二套产品壳或主运行时。

本文从用户结果和可验证行为出发。现有 KATANAview 的 `PanelSpec`、`PanelInstance`、A/B/C/D 联动组、GO Bar、Workspace、kd-feed、Evidence、PAPER/RiskGate 语义继续是产品权威。发布证据只使用一套扩展框架：既有 panel matrix、behavior matrix 和 visual manifest；Capability Inventory 负责来源清点、语义归并和产品决策，不成为可绕过三项既有 authority 的第二套 pass 清单。面向后续 `bmad-ux`、`bmad-architecture` 和 epics/stories，本 PRD 的 FR、UJ、NFR、SM 和 A 编号保持稳定。

事实输入包括上游临时 checkout `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research`、MIT License、源码与 Code Intel artifact `C:/Users/Administrator/AppData/Local/code-intel/artifacts/OpenTerminalUI-research/1787503433362-37020-core`，以及当前 KATANAview authority。上游 README 的“51 page、53 route module、48 service、409+ backend tests、234+ frontend unit tests”均标记为 **[README claim]**，不是生产成熟度或 KATANAview 迁移证据。对当前 checkout 的确定性 tracked-path 清点为：116 个 `src/pages` TS/TSX 文件、194 个 `src/components` TSX 文件、568 个 frontend `src` TS/TSX 文件、77 个 backend `api/routes` Python 模块、53 个 backend `services` Python 文件、86 个 frontend unit-test 文件、29 个 Playwright spec、168 个 backend test Python 文件；这些仍只是路径计数，不是语义能力数。

### 0.1 当前证据基线（2026-08-24）

- `panel-parity-matrix.json`：**42/42 panel rows 为 `pending`**。
- `behavior-parity-matrix.json`：**18/18 behavior rows（kernel-replacement FR-1..FR-18）为 `pending`**。
- Native runtime：仅 `watchlist`、`chart`、`orderbook`、`tape`、`footprint` 五个 fixture-backed Native views 已挂载；这不是 42-panel、LIVE-data 或 full-product parity。
- Visual baseline：仅 dark web reference 已捕获；light/tv、Native capture 和实际比较报告仍 pending。
- 因此本文不宣称任何上游能力已迁移、任何现有 parity row 已通过，也不允许把 source/test/screenshot/通用壳存在等同于 release evidence。

### 0.2 Identifier namespace

本 PRD 的 `FR-*`、`UJ-*`、`NFR-*`、`SM-*` 和 `A-*` 编号在本 workspace 内稳定且属于 `katana-otui-absorption` 命名空间。跨文档引用必须写成 `katana-otui-absorption:FR-1`（简写 `FR-1` 仅在本文内部有效）；已有 2026-08-23 kernel replacement PRD 与 `behavior-parity-matrix.json` 中的 `FR-1..FR-18` 属于 `katana-kernel-replacement` 命名空间，不得重映射。Capability Inventory/crosswalk 必须保存 `prd_namespace` 与 `fr_refs`，并把每项 release evidence 映射回既有 panel/behavior/visual authority。

### 0.3 当前内部开发图表路线（2026-09-10 用户确认）

**当前 KATANAview 为内部开发，TV 终端继续采用 TV Pro 路线，不切换为 TV Lite。**
这里的 TV Pro 指现有 TradingView Charting Library / Trading Terminal 集成，
不是对 TradingView 网站订阅档位或授权状态的声明；TV Lite 指 Lightweight Charts 路线。
本条取代本次会话中此前“改走 TV Lite”的方向，不改变其他已批准的产品范围与发布门禁。

- **开发要求**：继续修复和验收现有 TV Pro 图表加载、交互及工作区集成。
  本地缺少 vendor 时应报告依赖未就绪并恢复合法来源，不得据此擅自替换为 TV Lite，
  也不得将空白图表或降级占位判为验收通过。
- **适用范围**：本条针对 TV 终端，不要求替换其他已采用 Lightweight Charts 的面板；
  Footprint 的既有渲染决策保持不变。内部开发不等于对外发布或商业分发批准。
- **许可边界**：使用适用授权范围内的资源；内部开发意图本身不证明已获授权。
  不提交受许可限制的 TradingView vendor bundle；对外发布前仍须核实使用与分发权限。
- **安全边界**：不因 TV Pro 集成开启 broker、模拟成交或实盘下单；
  唯一 Execution Gateway、默认交易锁及 AI 只读边界保持不变。
- **验收口径**：在依赖齐备的内部环境中验证 TV 图表可加载、可交互，
  主题、品种联动和数据来源标识正确，交易锁不被绕过。
  本次只记录路线决策，不宣称上述运行验收已完成。

## 1. 产品愿景与决策摘要

KATANAview 将成为一个以高密度 Native Terminal 为核心的完整市场、研究、量化与安全演示交易工作站。用户可以在同一套 Shell、Workspace 和联动面板语义下，从行情观察进入 Security Hub、筛选与因子研究，再进入回测、组合风险、F&O、跨资产、AI 研究和运维/合规工作流，而不被页面孤岛、数据来源不明或状态丢失打断。

吸收的原则是“能力完整、架构有选择”：上游用户结果、业务规则、数据状态和安全约束必须被覆盖；React 文件、路由形状、状态库和服务目录不是产品契约。KATANAview 可以用 Rust/GPUI、既有 kd-feed、原生服务或受控兼容边界重建同一能力。任何不能提供行为、数据和失败状态证据的复制都不算完成。

### 1.1 Why now

- 上游已经形成从市场数据到 AI/插件/运维的完整能力目录，继续只讨论当前 42 个面板会造成产品边界分裂。
- KATANAview 已拥有稳定的 Native 产品语义、视觉 authority 和 PAPER/RiskGate 安全边界，适合承载更广能力，而不是引入另一个产品壳。
- Windows-first Native 终端必须把实时性、降级、来源、审计和可恢复性放进同一产品契约，不能等到实现后再补。
- 本 PRD 是面向长期内部产品化、UX/architecture/epics 的 chain-top artifact；“完整能力”是目标产品边界，波次是 fail-closed 的交付顺序，不是静默删 scope。

### 1.2 已关闭的产品决策

| 产品问题             | 决策                                                                                                                                                                                                                      | 放弃/延后                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 产品边界             | 全量 inventory 覆盖上游 UI primitives、pages/composites、domain services、infrastructure 和 test/evidence；运行产品只实现经语义归并后的用户能力。                                                                         | 不以文件、路由、服务或测试数量作为 feature backlog/完成度。                     |
| 主产品形态           | Windows-first Native Rust/GPUI 是唯一主客户端；KATANA Shell/Workspace/Panel 语义不变。                                                                                                                                    | 拒绝把 React SPA、FastAPI 页面壳或 WebView 变成隐藏第二主客户端。               |
| 交付与 cutover       | 允许内部 golden-slice 与分 wave 验证；full-product cutover 只有在全部目标 capability 及既有 42/18 authority rows 通过单一 gate 后发生。                                                                                   | golden-slice pass 不等于 full-product parity。                                  |
| 首个安全发布身份模式 | Windows 本地单用户内部工作站；以 OS 用户边界保护本地数据，不显示虚假 login/RBAC。团队/多用户模式属于后续明确 release slice，届时 FR-35 的服务端角色与 ownership gate 全量生效。                                           | 不继承上游 localStorage token、dev bypass、未验证 reset 或宽泛 auth exemption。 |
| 市场与数据           | 第一条 provider-backed lane 聚焦获许可的 US/India equities；F&O、FX、crypto、fixed income、funds、commodity/macro 在各自 provider/license gate 通过前只可 fixture/replay 或明确 UNAVAILABLE。完整目标仍覆盖这些资产能力。 | 不宣称“所有市场 LIVE”，不以 synthetic/mock 填补 provider 空缺。                 |
| Portfolio/PAPER      | Portfolio 是 research/paper 资产与可选 read-only imported evidence；PAPER 维持 reject-only：可构建、预览、校验、复盘意图，但无 simulated fills 或可变持仓副作用。                                                         | LIVE execution 全部 Reject；模拟 fills 需新的产品决策，不由 architecture 默启。 |
| AI                   | AI 只读；本地 provider 可作为受控默认，远程 provider 必须显式 opt-in、披露数据边界并受成本/保留策略约束。                                                                                                                 | 拒绝 write-class、订单/配置/插件管理工具和隐藏远程 fallback。                   |
| 插件与脚本           | 作为完整目标中的后续 analysis-only capability；首个安全发布不加载第三方插件/任意脚本。启用前必须有具体用户 job 与独立安全 gate。                                                                                          | 上游进程内 import/exec 和 placeholder marketplace 不视为可发布 sandbox。        |
| 持久化               | 首个安全发布持久化 Workspace、Saved View、Research Artifact、Settings 与审计；Portfolio/Journal/Alert/Model 等随对应 wave 加入同一迁移/保留 gate。                                                                        | 不默认采用上游 DB schema，也不静默丢弃未知/未来记录。                           |
| 外部服务与 WebView   | 仅允许 manifest/authority 显式列出的服务；当前 browser-bound 默认 allowlist 仍为 `tvterminal`、`web`，VBT 是已知外部计算 seam。                                                                                           | 拒绝 blanket SPA embed、未列服务和主 Shell 的 Node/browser 依赖。               |
| Accessibility/发行   | Windows 键盘、可见焦点、非纯颜色状态、对比度、reduced motion 和声明的 assistive-tech smoke 是 release gate；其他平台后续单独定标。                                                                                        | 不把上游 DOM/ARIA 示例当 GPUI 合规证明。                                        |

## 2. Target User

### 2.1 Jobs To Be Done

- **市场操作员**：在一个密集 Workspace 中观察报价、图表、DOM、Time & Sales、订单流和告警，不因页面切换丢失上下文。
- **股票/行业研究者**：从 Security Hub、财报、新闻、情绪、因子、筛选和解释性排名形成可复核的研究结论。
- **量化研究者**：构建、回测、扫描、比较和治理策略，区分样本内、样本外、fixture、真实数据和模型假设。
- **组合经理/风险用户**：查看组合、归因、暴露、压力、VaR/CVaR、相关性和风险限制，并在 PAPER 边界内评估行动后果。
- **衍生品用户**：查看期权链、Greeks、IV、OI、PCR、策略组合、期货结构和到期日，获得有来源且不误导的风险信息。
- **AI 研究用户**：让只读 AI 读取当前屏幕上下文和经授权的数据工具，生成带证据、局限和不确定性的研究结果。
- **运维/合规管理员**：管理数据源、健康状态、权限、审计、模型治理、插件和 kill switch，不需要修改业务代码。

### 2.2 Non-Users（本产品边界）

- 不把默认 KATANAview 变成可直接连接真实券商并无确认下单的生产执行柜台。
- 不面向只需要低密度 CRM、营销 CMS 或通用 BI 的用户。
- 不把 React/Vite、FastAPI、SQLite、Redis 或某个上游第三方 provider 当作必须保留的产品形态。
- 不把上游 README 的组件数量、API 数量或测试数量当作成功指标。
- 不接受隐式删除上游页面/服务；若某能力暂不具备可迁移前提，必须在 manifest 中标记为 `blocked` 并保留原因与 owner。

### 2.3 Key User Journeys

- **UJ-1. Lin 恢复工作区并完成市场扫描。**
  - **Persona + context：** 市场操作员 Lin 在 Windows Native Client 启动，需要恢复上次 Workspace、主题、PanelInstance、Tab Stack 和 A/B/C/D 品种上下文。
  - **Entry state：** 默认进入 MKT/DESK；Shell、Ticker、GO Bar、来源/证据 ribbon 和状态 footer 在可交互前出现。
  - **Path：** 从 Watchlist 或 GO Bar 选择标的 → bare symbol 只更新 A 组 → Chart、DOM、Tape、Footprint、Liquidity 与报价面板同步 → 调整面板布局并保存 Workspace。
  - **Climax：** Lin 在不离开高密度工作区的情况下确认价格、深度、成交和订单流一致。
  - **Resolution：** 下一次启动恢复布局、联动、筛选和 viewport；若 source 降级，显示准确状态而不伪称 LIVE。
  - **Edge case：** 数据源不可用时保留最后有效快照或进入明确 EMPTY/ERROR/STALE 状态，不生成随机值。

- **UJ-2. Priya 从 Security Hub 到可复核研究结论。**
  - **Persona + context：** 股票研究者 Priya 研究 US 或 India 标的，需要把行情、财报、估值、同行、公司行动、新闻和因子解释放在同一上下文。
  - **Entry state：** 首个 release 由 Windows OS 用户边界进入本地 PAPER Workspace；后续 team mode 才显示经服务端验证的登录/角色。市场、标的和数据来源/时间戳可见。
  - **Path：** 打开 Security Hub → 在 overview/financials/chart/news/ownership/estimates/peers/ESG 间切换 → 使用 Screener/Factor Dashboard 查看排名 → 点击 “why ranked” 返回证据。
  - **Climax：** 结论同时显示原始数据来源、计算时间、模型/情绪结果和缺失项，避免把 AI 判断当成事实。
  - **Resolution：** 可保存 Saved View/Research Library 条目并恢复过滤器、标的、Tab 和图表状态。

- **UJ-3. Marco 在 Chart Workstation 中验证技术假设。**
  - **Persona + context：** 交易/量化用户 Marco 需要最多九个同步图表、多周期、指标、绘图、比较和 Replay；README 的“70+ indicators”只作为待逐项验证的 breadth claim。
  - **Entry state：** Chart Workstation 已加载；同步 crosshair 和时间周期设置可见。
  - **Path：** 配置指标/绘图模板 → 切换周期或比较标的 → 进入 Replay 逐 bar 推进 → 导出 PNG/SVG/CSV 或保存视图。
  - **Climax：** 增量行情不会重置 viewport、zoom、crosshair 或配置，Replay 的 seq/clock 可复现。
  - **Resolution：** 研究结果带有 fixture/live/replay、时间范围和数据来源标签。

- **UJ-4. Asha 从 Screener 进入因子与回测。**
  - **Persona + context：** 量化研究者 Asha 用自定义公式、复合因子和 point-in-time fundamentals 生成候选集。
  - **Entry state：** 选择 US/India universe，筛选条件和版本可恢复。
  - **Path：** 运行查询 → 查看 explainable score/why-ranked → 选取候选 → 进入 Backtesting/Pair Trading/Model Lab → 运行 walk-forward、参数 sweep 和样本外检查。
  - **Climax：** 结果明确区分 look-ahead 风险、数据版本、交易成本、滑点、参数和样本外证据。
  - **Resolution：** 运行进入可比较的 leaderboard 或 Research Library；失败、超时和数据不足均有可行动状态。

- **UJ-5. Victor 查看组合与风险并尝试 PAPER 操作。**
  - **Persona + context：** 组合用户 Victor 查看多个组合、成本基础、归因、压力、因子暴露和风险限制。
  - **Entry state：** 默认 PAPER 且交易锁定；账户/组合权限和数据更新时间可见。
  - **Path：** 选择组合 → 查看 allocation/attribution/benchmark → 运行 VaR/CVaR、压力、相关性和 Monte Carlo → 打开 Position Sizer 或 Paper Trading。
  - **Climax：** 所有交易意图进入 RiskGate；锁定状态下返回 REJECTED/原因且没有真实或模拟副作用，风险计算保留输入和版本。
  - **Resolution：** 可写入 Trade Journal 的研究记录，但只有明确授权流程才可改变执行能力。

- **UJ-6. Elena 分析 F&O 风险。**
  - **Persona + context：** 衍生品研究者 Elena 比较期权链、Greeks、IV/OI/PCR、策略腿、期货 basis 和到期日。
  - **Entry state：** 选定 underlying、市场、expiry、货币和数据状态。
  - **Path：** 查看链和热力图 → 构造 spread/butterfly/straddle/strangle → 查看 Greeks、流动性、OI、理论风险 → 保存策略草案或进入 PAPER intent preview。
  - **Climax：** 每条合约、计算假设、时间戳、缺失字段和风险警告可追溯；不因缺少报价而填造 Greeks。
  - **Resolution：** 策略可进入回测/研究流程，不能绕过 PAPER/RiskGate 触发真实下单。

- **UJ-7. Omar 使用跨资产与情报工作流。**
  - **Persona + context：** PM/宏观用户 Omar 需要把股票、ETF、共同基金、债券、收益率曲线、外汇、加密、商品、经济事件和行业轮动组合起来。
  - **Entry state：** 选择 market universe 和显示货币；来源、时区和市场开闭状态明确。
  - **Path：** 打开跨资产 workspace → 查看 heatmap/curve/rotation → 将事件、新闻、insider、earnings、alerts、model signals 汇入 Intelligence Timeline → 创建告警。
  - **Climax：** 同一事件只产生可去重、带来源和送达状态的情报记录，跨资产比较不会混淆单位或时区。
  - **Resolution：** 告警和 Saved View 可恢复、测试、暂停和审计。

- **UJ-8. Noor 使用只读 AI Research Agent。**
  - **Persona + context：** 研究者 Noor 通过 Ctrl/Cmd+J 调用 AI，希望得到基于当前标的、筛选、快照、比较、技术指标、回测和 Research Library 的证据链。
  - **Entry state：** AI 默认 read-only，屏幕上下文经过用户可见的范围确认；provider、model、延迟和 fallback 状态可见。
  - **Path：** 提问 → agent 调用只读工具 → 返回结构化结果 → 可选 fundamental/sentiment/technical 多 agent debate → Strategy Lab 提议并运行受限回测和强制样本外检查。
  - **Climax：** 输出列出工具调用、数据时间、结论置信度、反证/局限和“不是投资建议”类风险文案；不能发起订单或隐式修改数据。
  - **Resolution：** 结果可保存为研究产物，失败/限流/空回答有明确 retry 或降级。

- **UJ-9. Sam 管理数据、权限、插件和模型治理。**
  - **Persona + context：** 运维/合规管理员 Sam 需要审计 feed health、provider waterfall、缓存、告警、OMS restricted list、插件、模型和用户权限。
  - **Entry state：** 本地 single-user release 使用 OS 用户边界；team/admin release 具备最小角色权限，高风险操作需要二次确认和审计。
  - **Path：** 查看 Ops/Data Quality → 禁用异常 provider 或触发 kill switch → 在相关 wave 审核模型/插件 → 查看审计、权限变化、delivery 状态和失败原因。
  - **Climax：** 系统能证明当前用户、数据、模型、插件和交易边界，且操作可回放。
  - **Resolution：** 配置变更版本化，恢复/回滚不破坏 Workspace 或历史证据。

## 3. Glossary

- **KATANAview**：本产品；以 Native Terminal 为核心的市场、研究、量化和安全演示交易工作站。
- **OpenTerminalUI**：上游 MIT 项目；本 PRD 的完整能力参考源，不是最终运行时或产品身份。
- **能力记录（Capability Record）**：上游一个用户可观察能力的清单行，包含层级、来源、决策、状态、owner、契约和证据。
- **能力 parity**：KATANAview 对一个能力的用户结果、数据契约、状态、失败行为、权限和证据达到可接受等价。
- **PanelSpec**：面板类型自描述契约，包含 type、meta、commands、quoteBound、multiInstance、settings。
- **PanelInstance**：Workspace 中一个具体面板实例，拥有 id、type、container、link-group 和 config。
- **Workspace**：可持久化的 panels、containers、layout、universe、filters、theme、saved view 和研究上下文单元。
- **Link Group**：A/B/C/D 或独立的标的联动组；GO Bar bare symbol 永远只驱动 A 组。
- **GO Bar**：顶部命令入口；支持 bare symbol、别名、动词命令和能力路由。
- **kd-feed**：KATANAview 的统一热点数据流和 replay 时钟，提供 quote、DOM、Tape、Footprint、Liquidity 等序列化状态。
- **DataStatus**：LIVE、STALE、REPLAY、FIXTURE、PARTIAL、ERROR、EMPTY、DISCONNECTED 等来源/新鲜度状态。
- **Provenance**：数据、计算、模型或推断的来源、版本、时间戳、参数、fallback、责任主体和审计链。
- **PAPER**：默认演示交易模式；不产生真实或模拟交易副作用，除非产品明确授权后进入受控模拟流程。
- **RiskGate**：统一交易意图安全边界；所有买卖、撤单、策略执行和高风险操作必须经过它。
- **Capability Inventory / Manifest**：完整 source inventory、语义归并、A/A/R/R decision、release slice 与 evidence crosswalk 的规划索引；它不自行授予 release pass。
- **Parity Gate**：能力达到 cutover 的单一证据框架，由既有 panel matrix、behavior matrix 和 visual manifest 扩展承载；42-panel 与 18 behavior rows 均为固定阻断子集。
- **Evidence**：确定性行为、视觉、数据契约、失败/空/延迟状态和安全结果的可引用证明。
- **Provider Waterfall**：数据源从缓存、主 provider 到 fallback provider 的有序降级链。
- **Saved View**：可恢复的页面/面板、标的、筛选、Tab、列、图表和研究上下文快照。
- **Research Artifact**：可保存、可追溯的筛选、回测、AI、分析、图表或治理结果。
- **Real Order**：会触达外部券商/交易场所或产生不可逆资金/仓位变化的操作；默认禁止。
- **AI Research Agent**：调用只读研究工具并产生带证据分析的 AI 能力；默认不能执行交易或变更状态。
- **Plugin**：在明确权限、沙箱、版本和审计边界内扩展分析或视图的模块。
- **Cutover**：能力从迁移中成为 KATANAview 受支持主入口的发布动作。

## 4. 产品能力范围与决策规则

### 4.1 完整目标产品域

| 产品域                    | 目标用户结果                                                                                                                         | 决策                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Terminal Shell 与设计系统 | Mission Control/Launchpad、GO/Command、Ticker、Workspace、快捷键、主题、密度、焦点与可访问性                                         | **Adapt** 到 KATANA Shell、Workspace、PanelSpec/PanelInstance、A/B/C/D 与 Native 视觉语义。                               |
| 市场、图表与 Security Hub | Watchlist、Chart Workstation、multi-timeframe、指标/绘图/Replay/comparison/export、fundamentals/ownership/estimates/peers/ESG/events | **Adapt/Replace**：保留任务和证据，原生渲染与 kd-feed/Panel 契约优先；README 的“70+ indicators”等只作为待逐项核验 claim。 |
| 研究、筛选与因子          | query/formula、可视化、multi-market scan、factor、point-in-time、why-ranked、rotation/relative strength/dividend                     | **Adapt** 可解释、可复现结果；任意脚本执行服从 FR-30 的后续安全 gate。                                                    |
| Portfolio、风险与 PAPER   | 研究组合、allocation/attribution、benchmark、VaR/CVaR/stress/correlation、tax lots/dividend、position sizing/TCA/Journal             | **Adapt** 到 research/read-only/PAPER reject-only 边界；LIVE 与默认 simulated fills Reject。                              |
| 回测、Model/Portfolio Lab | strategy、pair/statistical research、walk-forward、sweep、Monte Carlo、governance、blend/rebalance/attribution/report                | **Adapt/Replace**：保留研究契约与 lineage，算法数值必须独立校验。                                                         |
| F&O                       | option chain、Greeks/IV、strategy payoff、OI/PCR/flow/heatmap、futures/expiry                                                        | **Adapt**；缺失 quote/rate/volatility/contract input 必须 PARTIAL/UNAVAILABLE，禁止 zero-Greeks 填充。                    |
| 跨资产与宏观              | commodity、FX、crypto、ETF/fund、bond/yield curve、economics、rotation                                                               | **Adapt** 到类型化 instrument/calendar/unit/timezone/provenance；每个资产 lane 单独通过许可和 LIVE gate。                 |
| 新闻、情绪、告警与情报    | ticker/market news、sentiment/emotion、timeline、compound alert、delivery/dedup、breakout                                            | **Adapt**；lexical/AI/provider fallback 必须可见，外部 delivery 服从 allowlist/secret/SSRF gate。                         |
| AI 研究                   | screen-aware read-only tool loop、debate、Strategy Lab、OOS、provider fallback、MCP                                                  | **Adapt** 为 runtime-enforced read-only、human-reviewed、evidence-first；无 write class。                                 |
| 插件与脚本                | analysis plugin、OpenScript/indicator library、受限脚本                                                                              | **Adapt（后续 wave）**；上游 plugin marketplace placeholder 和进程内 import/exec 不构成安全能力。                         |
| 运维、合规与治理          | feed/data quality、kill switch、audit、restricted list、model governance、Cockpit                                                    | **Adapt/Replace**；Cockpit sample values、未集成 scanner 和内存态 data-quality 必须重建为真实状态。                       |
| 身份、设置、存储与通知    | local single-user first；后续 account/RBAC、preferences、saved artifacts、retention/export/delete                                    | **Replace/Adapt**：吸收用户结果，不继承不安全 auth/storage 默认。                                                         |
| API、数据管线与 provider  | REST/WebSocket/SSE 语义、provider waterfall、fetch/aggregate/cache/store/task lifecycle                                              | **Replace/Adapt**：保留 capability contract；FastAPI/Python 文件和 transport 不是产品形态。                               |

### 4.1.1 Deterministic inventory 分层

同一能力会跨层出现。Inventory 必须先按层记录 tracked paths，再语义归并，禁止把 `.tsx`、`.py` 或测试文件一一转换为 feature：

| 层                      | 当前 checkout 的确定性证据                                                                                                             | 产品处理                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| UI primitive            | `frontend/src/components` 有 194 个 tracked TSX paths；其中 TerminalPanel/terminal controls、chart/market primitives 是代表性 seam。   | 可选择性 Adopt/Adapt；数量不是复用数，必须与 page composite 分开。                         |
| Page/screen composite   | `frontend/src/pages` 有 116 个 tracked TS/TSX paths；SecurityHub、Portfolio、Backtesting、News 等协调多个 primitive 与 data call。     | 作为 journey/IA/source evidence；一个页面不是一个 PanelSpec，也不自动是可复用组件。        |
| Domain/business service | `backend/services` 有 53 个 tracked Python files，另有 risk/model/fno/alerts 等域目录；`backend/api/routes` 有 77 个 tracked modules。 | 归并为用户结果、计算、任务与 API contract；不按 Python 文件复制。                          |
| Infrastructure          | auth、provider registry/failover、cache/storage、realtime、lifecycle、scheduler、build/runtime configuration。                         | 由 architecture 选择机制，但必须满足本 PRD 的 security/provenance/degradation outcomes。   |
| Test-only/evidence      | 86 frontend unit-test files、29 Playwright specs、168 backend test files、69 `assets` PNGs、docs/checklists。                          | 作为场景和 oracle 输入；mock E2E、截图或测试存在不证明 runtime capability 或 KATANA pass。 |

README 的 51 page/53 route/48 service/409+/234+ 等是单独保存的 **[README claim]**。确定性路径数、README 语义数和归并后的 capability 数必须分列；没有任何一个可作为完成度分母。

### 4.1.2 页面与能力覆盖口径

Capability Inventory 必须覆盖以下入口族，并为每个入口族关联 page/composite、route/service、数据契约、KATANA surface 与 release slice：

- **入口与账户**：Home/Mission Control、Launchpad、Login/Register/Reset、Account/Profile、Settings、Saved Views、Notifications、role presets。
- **市场与 Security Hub**：Market View、Watchlist、Hotlists、Chart Workstation、Multi-Timeframe、Split Compare、DOM、Time & Sales、Market Heatmap、Security Hub、Financial Analysis、Earnings、Ownership、Estimates、Peers、ESG、Corporate Actions、Insider、Dividends。
- **研究与选股**：Screener、Formula/Query Builder、Factor Dashboard、Relative Strength、Sector Rotation、Catalysts/Conviction、Research Library、News/Sentiment、Intelligence Timeline。
- **组合、风险与交易**：Portfolio、Portfolio Lab、Optimizer、Risk Dashboard、Correlation、Stress、Cockpit、Position Sizer、PAPER intent preview、Trade Journal、Alerts、OMS/Compliance、Ops/Data Quality。
- **量化与模型**：Backtesting、Model Lab/Governance、Algorithm Framework、Statistical/Pair Trading、Strategy Export、Tear-sheets、Leaderboards、Robustness/Walk-forward/Monte Carlo。
- **F&O 与跨资产**：Option Chain、Greeks/IV/OI/PCR/Flow/Heatmap、Strategy Builder、Futures/Expiry、Commodities、FX、Crypto、ETF/Funds、Bonds/Yield Curve、Economics/Macro。
- **智能、扩展与兼容**：AI Research/Debate/Strategy Lab、Plugins/OpenScript、MCP read-only、TV/Web browser-bound surface、provider/cache/realtime/health/admin contracts。

重复 route、redirect、container page 和内部 helper 保留 source refs 后归并或标记 `INTERNAL/DEPRECATED/REJECTED` 及理由；这保证 source coverage，不要求复制每个文件。

### 4.1.3 上游成熟度 caveats

以下 source-observed caveats 是产品输入而非实现细节，任何受影响 capability 在修复并取证前只能 `claimed-only`、`blocked` 或 `rejected`：

- economic data 的 mock fallback、stock emotion 的 lexical fallback、Cockpit 的 sample values/“scanner not fully integrated”、plugin marketplace placeholder、data-quality scan 的内存态历史；
- provider config 与 registry 对 US primary/fallback 的分歧、只注册未挂载的 route、time/hash-dependent chart fallback、default-filled 或 zero-Greeks 数据；
- localStorage bearer token、未验证 reset、dev auth bypass、宽泛 exempt path 和部分 mutator/legacy portfolio resource 的 role/tenant 隔离缺口；
- 进程内 plugin import/Python exec、任意 webhook URL/secret 引发的 sandbox/SSRF/secret 风险；
- AI `read_only` 仅有 metadata/prompt 而未在 runtime tool authorization 强制，以及外部 MCP/provider 的 trust/data boundary 未闭合；
- mock API 的 Playwright 通过只证明屏幕 contract，README gallery/screenshot 只证明视觉意图，Code Intel anchor 完整只证明导航基线。

### 4.2 Adopt / Adapt / Replace / Reject 规则

1. **Adopt**：上游能力已定义清晰的用户结果、数据字段、状态和可验证行为，且不冲突 KATANAview 语义；直接纳入 Capability Manifest 和用户流程。
2. **Adapt**：能力价值成立，但页面、路由、状态管理、权限、主题、数据源或执行边界与 KATANAview 冲突；保留结果和契约，映射到 KATANAview Shell/Workspace/PanelSpec/kd-feed/RiskGate。
3. **Replace**：上游的具体 runtime、provider、缓存、数据库、UI 组件、模型服务或算法实现不属于用户契约，或无法满足 Native/安全/性能/许可证要求；用等价或更强的 KATANAview 方案重建，并用 contract/evidence 证明。
4. **Reject**：能力会破坏 PAPER/RiskGate、隐私、最小权限、可追溯性、产品身份或明确非目标；必须记录理由，不得静默删除。上游偶然的 hack、重复页面、无来源随机值、真实下单旁路、未沙箱脚本和不可审计 AI 工具属于 Reject。
5. **判断顺序**：先问“用户能否完成同一工作并获得同等可解释结果”，再问“数据/失败/权限是否一致”，最后才问“是否复用代码”。

### 4.3 产品决策与 Architecture 决策边界

| 产品在本文中决定                                                           | Architecture 在不改变产品契约的前提下决定                                              |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 用户/部署 release slice、能力范围与 A/A/R/R disposition                    | crate/module/process ownership、GPUI view composition、executor/event routing          |
| Native primary、允许的 service/WebView exception、offline/degraded outcome | IPC/HTTP/WebSocket/SSE、supervision、retry/backpressure/cache/scheduler 机制           |
| PanelSpec/PanelInstance、A/B/C/D、GO→A、provenance、PAPER、AI read-only    | 数据库/ORM/file format、schema migration/transaction/backup/encryption 的具体实现      |
| 身份/ownership/retention/export/delete 的用户承诺                          | auth/session/token/secret store/crypto/audit store 技术                                |
| 市场/资产 lane、许可前置条件、状态和数据契约                               | provider adapter、quant/Greeks/risk/backtest implementation 与参考库选择               |
| 插件/脚本的 analysis-only 权限结果与 enable gate                           | sandbox/process/WASM/ABI/signing/package enforcement 机制                              |
| accessibility、performance、evidence、distribution 和 cutover pass 条件    | platform accessibility mapping、measurement tooling、installer/update/signing pipeline |

Architecture 不得用技术选择弱化 §1.2、§9 或 §11；机制级候选与风险背景保存在 `addendum.md`。

## 5. Features 与 Functional Requirements

### 5.1 Terminal Shell、Workspace 与设计系统

**Description：** KATANAview 提供统一 Native Shell，并把上游 Mission Control、Launchpad、快捷入口和 saved workspace 结果纳入既有 Workspace/PanelSpec 语义。实现 UJ-1、UJ-3、UJ-7。

#### FR-1：统一 Terminal Shell

用户可以从 MKT/DESK/LAB、Mission Control、Launchpad、Ticker、GO Bar、Command Palette、Workspace Tabs 和 Status Footer 进入所有已通过 parity 的能力。

**Consequences (testable)：**

- Shell 启动后先呈现当前 Workspace 与来源/CASE/EVIDENCE/PAPER 状态，不依赖某个上游页面路由。
- GO Bar 支持 bare symbol、别名、动词命令和能力路由；bare symbol 永远只更新 A 组。
- Command Palette、F1-F9、Ctrl/Cmd+G/K/J、Esc 等快捷键在冲突时有确定性优先级并可在设置中查看。
- 失去焦点、刷新数据和恢复 Workspace 不得把用户送回默认首页或丢失当前面板。

#### FR-2：Workspace、PanelSpec 与 Saved View

用户可以创建、切换、重命名、保存、恢复和迁移 Workspace/Saved View，并在其中组合上游能力。

**Consequences (testable)：**

- PanelInstance 的 type、id、container、Tab Stack、group、config、filters、universe、theme 和数据状态可恢复。
- singleton 与 multi-instance 按 PanelSpec 规则工作；未知能力只可在有原因的降级态显示，不能静默消失。
- Saved View 恢复页面/面板、标的、时间周期、筛选、列、绘图、比较对象和研究上下文。
- 非法或旧版本存档不能阻止进入可用 Workspace，迁移结果要显示 warning 和 provenance。

#### FR-3：设计系统与可访问性语义

所有 Native/兼容页面共享 KATANAview 密度、主题、状态标签、焦点和键盘语义。

**Consequences (testable)：**

- LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR/LOCKED 不只依靠颜色表达。
- GO、Tabs、表格行、设置、Replay、图表和危险操作有可见焦点和语义标签。
- dark/light/tv 主题不改变红绿状态的语义；CJK 字体、Roboto Mono、图标和 fallback 资源在发行物中可验证。
- reduced motion、窄窗口和不可用数据有明确行为，不通过隐藏内容制造“成功”。

### 5.2 市场、图表与 Security Hub

**Description：** 吸收 Market View、Watchlist、Chart Workstation、Security Hub 和完整技术/基本面研究结果；实现 UJ-1、UJ-2、UJ-3、UJ-4。

#### FR-4：多市场行情与 Watchlist

用户可以按市场和 universe 查看、排序、筛选、选择和路由股票、ETF、基金、期货、外汇、加密、商品和债券标的。

**Consequences (testable)：**

- 行显示 symbol、名称、价格、变化、时间、市场、货币和 DataStatus；无值显示 NULL/EMPTY 而不是 0。
- 选择标的通过 Link Group/GO Bar 规则路由到对应 Chart、DOM、News、Security Hub、筛选或回测。
- 大数据列表只渲染可见窗口，键盘导航、列配置和选择在增量更新后保持。
- provider、缓存时间、fallback 和单位在面板或详细状态中可追溯。

#### FR-5：Chart Workstation 与技术分析

用户可以使用最多九个同步图表、多时间周期、经 manifest 逐项批准的指标/绘图、volume profile、比较、替代图表、Replay 和导出。README 的“70+ indicators”是 breadth claim，不是本 FR 的预置完成数。

**Consequences (testable)：**

- 指标/周期/绘图/导出能力按 source-observed contract 进入 Capability Inventory；每项只有在确定性 fixture 或获许可的 provider evidence 通过后才可进入发布声明。
- 增量 tick/bar 更新不重置 viewport、zoom、crosshair、指标参数或绘图；明确加载新标的时可显示显式 fit/reset。
- Replay 默认暂停，step/seek 使用共享 seq/clock；导出的 PNG/SVG/CSV 标记范围、时间和来源。
- 指标输入不足、数据空窗或 provider 失败显示 PARTIAL/UNAVAILABLE 和下一步，不填造指标。

#### FR-6：Security Hub 与公司研究

用户可以在 overview、financials、chart、news/sentiment、ownership、estimates、peers、ESG、earnings、corporate actions 和 insider 工作流中研究标的。

**Consequences (testable)：**

- 每个 Tab 有真实数据/fixture/empty/error 结构和来源，不以通用空卡片通过。
- 财务指标、期间、币种、as-reported 时间和修订状态可见；point-in-time 数据不能产生 look-ahead 误导。
- Peer、ownership、insider、earnings 和 corporate action 能路由到相关新闻、事件、因子和告警记录。
- 研究结果可保存为 Research Artifact，包含请求参数、数据版本、计算时间和缺失字段。

#### FR-7：订单流、DOM、Tape 与回放

用户可以在同一工作区使用 K 线、14×2 DOM、44 行 Tape、Footprint、Liquidity、Heatmap 和 Flow Summary。

**Consequences (testable)：**

- 这些热点面板订阅同一 kd-feed symbol、seq、clock 和 DataStatus；不能各自产生随机价格或独立定时器。
- DOM 深度、spread、imbalance、Tape freeze/pending、Footprint POC/Delta、Liquidity 历史密度和 viewport 规则有确定性证据。
- Replay、STALE、DISCONNECTED、PARTIAL、EMPTY、ERROR 的数据行为和视觉标签不同。
- DOM 的买卖/撤单等操作只产生 RiskGate intent，不造成真实或隐式模拟交易副作用。

### 5.3 研究、筛选、因子与情报

**Description：** 用户从查询和数据解释进入可保存的研究产物，并把新闻、情绪、告警和事件聚合到 Intelligence Timeline。实现 UJ-2、UJ-4、UJ-7。

#### FR-8：Advanced Screener 与公式引擎

用户可以构建、保存、加载、分享和运行多市场筛选，使用预设、算术/自定义公式、复合条件和稳定排名。

**Consequences (testable)：**

- 查询的字段、操作符、公式版本、universe、时间点和数据状态在运行记录中可见。
- 结果支持表格、sparkline、treemap、heatmap、scatter、radar、box、bubble、waterfall、RRG、gauge、histogram、stacked area 等已纳入 manifest 的视图；视图缺失不影响原始结果可读。
- score/rank 稳定、可解释、可重放；“why-ranked”能够指向输入字段和贡献。
- 公式错误、超时、部分字段缺失和 provider 失败返回可行动错误，不执行任意未经授权的脚本。

#### FR-9：Factor、Relative Strength 与 Sector Rotation

用户可以查看 Value、Momentum、Quality、Low-Vol 等因子、行业相对强弱、轮动和排名解释。

**Consequences (testable)：**

- 因子定义、标准化窗口、基准、行业分组、权重和数据时间戳随结果保存。
- point-in-time fundamentals 与普通当前值严格区分；回测/筛选发现未来数据时必须失败或标记 invalid。
- US/India 及其他市场 universe 的单位、交易日、时区和缺失字段可见。
- 结果可一键路由到 Security Hub、Chart、Portfolio Lab 或 Backtest，并保留来源。
- 因子/回测必须使用 point-in-time universe 与 symbol master，覆盖 IPO、退市、ticker history、delisting、corporate-action-adjusted total return 和 universe-as-of；缺失时标记 INVALID。

#### FR-10：News、Sentiment 与 Intelligence Timeline

用户可以查看 ticker-specific news、market-wide feed、情绪、AI Emotion、insider、earnings、alerts、corporate action 和 model signals 的统一时间线。

**Consequences (testable)：**

- 每条事件有来源、发布时间、抓取时间、symbol/market、去重键和情绪/模型状态。
- Stock emotion 使用模型或 lexical fallback 时必须显示 method/model、来源和状态；README 提到的 Gemma/LM Studio/FinBERT 组合只作为 claim，未经 source/runtime evidence 不进入已支持列表。
- 跨资产、时区和重复新闻合并规则稳定；无法确认的事件显示 unknown。
- 时间线可按标的/市场/事件/严重度筛选，并支持保存视图和审计查询。

#### FR-11：Alert Builder 与 Breakout Scanner

用户可以创建多条件 AND/OR 告警、breakout scanner、冷却/过期/最大触发次数，以及 in-app 与经产品批准的外部送达配置。Source-observed webhook/Telegram/Discord 和任何 email/chat 扩展均需逐 channel gate。

**Consequences (testable)：**

- 创建/修改/暂停/触发/重试/过期/删除均有审计事件和权限检查。
- 送达测试不会被误认为真实触发；每次送达显示 channel、时间、响应、重试和失败原因。
- WebSocket push、桌面通知和离线恢复不会重复触发同一事件，dedup/cooldown 可测试。
- provider、规则数据不足或计算异常进入 ALERT_DEGRADED/ERROR，不无依据触发交易。

### 5.4 Portfolio、Risk、交易与 Journal

**Description：** 吸收多组合、持仓、成本基础、归因、基准、风险、压力、相关性、税 lot、股息、Position Sizer、Paper Trading、TCA 和 Journal；实现 UJ-5、UJ-7。

#### FR-12：Portfolio CRUD 与研究记录

用户可以在权限范围内创建/查看/编辑/归档组合、持仓、交易记录、成本基础、税 lot、股息和 Trade Journal。

**Consequences (testable)：**

- 每项变更记录 actor、时间、前后值、来源和版本；归档不删除审计历史。
- 组合计算明确基准、货币、估值时间、未实现/已实现收益和 corporate action 处理。
- Trade Journal 可关联 chart、news、research artifact、策略、订单意图和结果，但默认不触发订单。
- 未授权账户只能看到最小必要字段，跨用户/跨组合读取被拒绝且可审计。

#### FR-13：Portfolio Lab、归因与基准

用户可以查看 allocation、contributor/detractor、benchmark overlay、factor exposure、rolling history 和 strategy blend 结果。

**Consequences (testable)：**

- 归因总和、权重、基准差异和期间边界可复核；舍入误差有明确容差。
- 结果引用组合快照、市场数据版本、因子版本和计算参数。
- 失败/缺失数据不显示看似完整的 100% 结论；显示 PARTIAL 或 INVALID。
- 可保存并比较多个结果，不能覆盖原始运行。

#### FR-14：Risk Engine 与 Stress Testing

用户可以运行 VaR/CVaR、EWMA volatility、rolling correlation、PCA/factor exposure、预设/自定义压力、Monte Carlo 和历史事件重放。

**Consequences (testable)：**

- 置信水平、窗口、模型、场景 shock、随机种子、样本、输入组合和版本显示在结果中。
- 结果包含风险指标、压力损益、暴露热图、限制触发和局限；输入不足时失败而不填 0。
- 同一 fixture/seed/版本可重复；随机模拟明确“模型结果”而非预测事实。
- 风险阈值和 kill switch 只允许具备权限的管理员变更，变更产生审计事件。

#### FR-15：PAPER Trading、Position Sizer 与 TCA

用户可以在 PAPER 中构建、预览、校验和复盘虚拟订单意图，查看滑点、部分成交、延迟、market impact、position size 和 TCA；默认不会提交虚拟 fill 或产生模拟状态副作用。

**Consequences (testable)：**

- 默认锁定；所有交易意图返回 RiskGate verdict，`LOCKED` 下无外部调用、订单、持仓或数据流副作用。
- PAPER fill、slippage、commission、latency、partial fill 和 TCA 的分析契约必须使用明确 fixture/模型版本并可复现；在当前锁定边界下只展示预览或历史 fixture，任何可变更的隔离模拟 namespace 需要独立产品决策。
- 任何未来真实执行授权都必须显式显示账户、环境、订单预览、权限、二次确认和审计，不得由本 FR 默认为可用。
- Replay、AI、插件和脚本不能绕过 RiskGate 或隐式调用交易能力。
- RiskGate timeout/crash/restart/schema mismatch/audit failure 或无效、过期、缺失 verdict 一律按 `REJECTED` 处理；verdict 必须绑定 intent/payload/account/environment/nonce/expiry，检查与任何 effect 原子化，注入故障时所有 side effects 必须为零。

### 5.5 回测、Model Lab 与策略治理

**Description：** 用户可以从策略模板、脚本或因子进入回测、参数 sweep、pair trading、walk-forward、Monte Carlo、leaderboard、tearsheet 和 model governance；实现 UJ-4、UJ-5、UJ-8。

#### FR-16：Backtest 与 Strategy Templates

用户可以运行已注册策略模板、intraday/daily 到 monthly 周期、session-aware 数据、交易成本和执行模型。

**Consequences (testable)：**

- 策略、参数、数据集、版本、时间范围、手续费、滑点、partial fill、latency、impact 和 benchmark 可复现。
- 结果显示交易、equity、drawdown、monthly return、rolling Sharpe、MAE/MFE、turnover 和失败记录。
- provider、数据质量、样本外边界和 look-ahead 检查失败时结果标记 INVALID/PARTIAL。
- Quant/Risk passed evidence 必须引用独立 trusted oracle/reference vectors、公式版本、容差和不变量，并覆盖 NaN/Inf、极端值、单位/币种、calendar/day-count、费用、滑点、multiplier 与随机分布检验。
- 16+ 上游声称策略模板只在逐项有行为证据后被标记 `passed`，不能以模板数量通过。

#### FR-17：Pair Trading、Statistical Lab 与 Robustness

用户可以运行 cointegration、hedge ratio、spread z-score、half-life、均值回归、walk-forward、permutation 和多窗口 robustness。

**Consequences (testable)：**

- 统计假设、样本、窗口、检验、p-value、阈值、交易成本和 OOS 结果保存为 Research Artifact。
- 不满足统计前提时显示“不足/未验证”，不能将相关性直接称为 edge。
- 同一输入可重复；随机过程记录 seed 和运行版本。
- 结果能被 AI/Portfolio Lab 读取，但不能自动晋级为真实执行。

#### FR-18：Model Lab、Sweep、Leaderboard 与治理

用户可以创建、运行、比较、标记和审批模型/策略版本。

**Consequences (testable)：**

- 运行有唯一 id、code/data hash、依赖、owner、状态、指标和产物链接。
- leaderboard 支持稳定排序与筛选，但不隐藏失败、过拟合或 OOS 结果。
- promotion 需要权限、审批、风险限制和 human-in-the-loop；“promote to PAPER”与真实执行严格分离。
- model registry 可回滚、归档和审计，历史结果不可被静默改写。

#### FR-19：Portfolio Backtest、Blends 与 Tear-sheets

用户可以对最多上游声明的资产规模、权重模式、策略 blend、rebalance 频率和归因运行组合回测并生成标准报告。

**Consequences (testable)：**

- 资产数、权重、rebalance、现金、基准、交易成本、流动性和缺失数据都在 run spec 中明确。
- 报告包含 equity/drawdown/Sharpe/monthly/benchmark/turnover/attribution/rebalance log，导出结果带版本。
- 运行超时、资源不足和输入不一致显示可重试状态，不返回截断但像完整的报告。
- 量化结果必须同时通过独立参考向量和 universe-as-of/survivorship fixtures；可重复不等于正确，未通过独立复核只能标 `UNVERIFIED`。
- 报告与 Model Lab/Portfolio/Journal 的关联可追溯。

### 5.6 Futures & Options（F&O）

**Description：** F&O 是完整分析能力层，不因 KATANAview 当前面板较少而删除；实现 UJ-6。

#### FR-20：Option Chain、Greeks 与 IV

用户可以按 underlying/expiry 查看期权链、Delta/Gamma/Theta/Vega/Rho、IV、term structure 和 Greeks calculator。

**Consequences (testable)：**

- 合约、strike、expiry、contract multiplier、currency、quote time、model、rate、volatility input 和 DataStatus 可见。
- 缺少 quote、rate、volatility 或 contract metadata 时显示 PARTIAL/UNAVAILABLE，不以默认 0 伪造 Greeks。
- 计算结果能用固定 fixture 与参考值重放，并显示数值容差和版本。
- 结果可路由到 strategy builder、risk、backtest 和 journal，但不自动下单。

#### FR-21：F&O Strategy Builder 与 Flow

用户可以构建多腿 spread、butterfly、straddle、strangle，查看 payoff、Greeks、OI/volume/premium、flow 和 bullish/bearish 分类。

**Consequences (testable)：**

- 每条腿、方向、数量、价格、到期、最大损益、break-even、保证金假设和流动性状态可编辑/复现。
- 无法支持的腿组合、过期合约和低流动性显示阻断或警告，不静默舍入。
- options flow 的异常阈值、时间窗、volume/OI ratio、热度和分类来源可见。
- 策略草案是 Research Artifact/PAPER 预览意图；当前只允许历史 fixture、backtest 或无副作用预览，不得进入可变更模拟执行。任何隔离模拟 namespace 需要独立产品决策、独立权限和独立 evidence。

#### FR-22：OI、PCR、Heatmap、Futures 与 Expiry

用户可以分析 OI buildup、PCR、IV/volume/OI heatmap、futures term structure、basis、contract specs、expiry calendar 和 roll suggestion。

**Consequences (testable)：**

- 热力图色阶、单位、时区、基准和缺失值规则可读；数据不足时显示遮罩/标记。
- basis、roll 和 PCR 计算说明输入和时间窗口，不把启发式建议写成交易指令。
- expiry/contract metadata 版本化，过期或市场关闭状态显式显示。
- F&O 页面、服务和数据契约进入 Capability Manifest，并有失败/延迟证据。

### 5.7 Cross-Asset 与 Macro

**Description：** 统一商品、外汇、加密、ETF、共同基金、债券、收益率曲线、经济日历和行业轮动的 instrument、单位和时区；实现 UJ-7。

#### FR-23：跨资产工作区

用户可以在同一 Workspace 中浏览和比较多资产类别，使用各自的市场状态、行情、图表、基本面和风险字段。

**Consequences (testable)：**

- instrument 类型、交易日历、currency、单位、lot/multiplier、时区和 provider 明确。
- 跨资产联动不会把股票 symbol、外汇 pair、债券 CUSIP、期货合约和加密 market 混为同一类型。
- 不支持的能力在该资产层显示有原因的 UNAVAILABLE，不隐藏页面或假造统一指标。
- 比较、筛选、保存视图和告警保留资产类别上下文。

#### FR-24：Macro、Yield Curve 与 Sector Rotation

用户可以查看经济事件、全球宏观指标、Treasury yield curve、2s10s、bond analytics、RRG/sector rotation 和历史比较。

**Consequences (testable)：**

- 发布时刻、实际/预期/前值、影响级别、时区和修订状态可见。
- yield/curve/bond duration/spread 的单位和输入明确，缺失 tenor 不插值冒充实际观测。
- RRG/rotation 的窗口、基准和 trailing period 随结果保存。
- 宏观事件可进入 Intelligence Timeline 和 Alert，但不能直接生成交易意图。

### 5.8 AI Research Agent 与 AI 安全

**Description：** AI 是只读研究加速器，不是执行主体；实现 UJ-2、UJ-4、UJ-5、UJ-8。

#### FR-25：只读工具调用与屏幕上下文

用户可以打开 AI Research Agent，向其请求 screener、snapshot、compare、technicals、backtest 和 Research Library 查询。

**Consequences (testable)：**

- 每次工具调用显示工具名、输入范围、数据时间、响应状态和来源；默认只读权限。
- screen-aware context 必须显示当前 symbol/market/filter，并允许用户取消或缩小范围。
- agent 超时、429、空 completion、provider 不可用和工具失败有可重试/降级状态。
- AI 输出标记为分析/推断，不得伪装为行情、事实或保证。
- AI capability class 仅可为 `read_data` 或受限 `execute_bounded_compute`；`persist_research` 必须由用户显式动作完成，`mutate_governance` 与 `trade` 永远不可用。每次调用重新执行 tenant/role/scope/argument 授权。
- 新闻、网页、Research Artifact、tool output 和模型生成参数均视为不可信输入；prompt injection、cross-tenant id、argument smuggling、MCP impersonation 和 remote fallback 必须有 deny evidence。

#### FR-26：Multi-Agent Debate 与研究证据

用户可以选择 fundamental/sentiment/technical analyst、bull/bear debate 和 portfolio-manager resolution，并查看证据链与反证。

**Consequences (testable)：**

- 每个角色的输入、工具调用、时间、模型、观点、置信度和冲突可展开。
- `BUY/HOLD/SELL` 只能作为研究观点，必须显示局限、非投资建议和数据时效；不能产生订单。
- partial role、模型失败或数据冲突不会被隐藏为一致结论。
- 结果可保存为 Research Artifact，支持重新运行而不覆盖原结果。

#### FR-27：Strategy Lab 的受限研究循环

用户可以让 AI 提议策略、运行回测、一次只改一个变量、执行强制样本外验证并获得 honest verdict。

**Consequences (testable)：**

- round count、wall-clock、数据范围、执行模型、permutation/multi-window robustness 都有硬上限并可审计。
- AI 不能自行扩大权限、引入未批准工具或跳过 OOS；无 validated edge 时必须明确拒绝夸大结论。
- 研究循环始终只读，不修改 portfolio/order/model approval 状态。
- AI 可以产生有配额、可取消、可审计的 bounded compute run，但不能自行授予持久化、治理或交易权限；保存结果必须展示目标、差异和用户确认。
- 每轮产出可关联 Model Lab/Backtest/Journal，并显示停止原因。

#### FR-28：Provider、模型和本地隐私

用户可以配置允许的 OpenRouter/OpenAI/LM Studio/local provider 与 fallback chain。

**Consequences (testable)：**

- 当前 provider、model、fallback、token/latency、prompt/data boundary 和本地/远程状态可见。
- 本地 Gemma/LM Studio 模式下，新闻、prompt 和结果不离开本机；远程 provider 需显示数据发送范围并受权限控制。
- 速率限制、模型不存在和结构化输出失败有可预期 fallback；不静默切到未经批准的远程服务。
- AI tool registry 与 MCP 只暴露经过授权的只读工具。

### 5.9 Plugins、OpenScript 与扩展安全

**Description：** 插件和脚本是完整目标中的后续 analysis-only capability；首个安全发布不加载它们。启用时不能成为绕过数据、权限、交易或审计的旁路；实现 UJ-8、UJ-9。

#### FR-29：插件生命周期与能力权限

当该 release slice 经产品与安全批准后，管理员可以安装、启用、停用、升级、回滚和查看插件清单、版本、作者、权限、依赖和证据。

**Consequences (testable)：**

- 首个安全发布的 deterministic runtime inventory 中不存在 plugin loading path；后续插件只能请求 manifest 声明的 analysis capability，默认 deny。
- 未签名/不兼容/权限升级插件进入 QUARANTINED，不自动执行；上游 marketplace placeholder 不得呈现为可用市场。
- 插件错误、超时、资源超限和卸载不会破坏 Shell、Workspace、kd-feed 或审计。
- RSI Divergence、Sector Rotation、Unusual Volume 等上游 example manifests 是 extension-shape evidence，必须逐项审批，不能因“Plugin API 存在”而通过。
- disable/quarantine/rollback 必须原子吊销 capability token、取消排队任务、终止沙箱/worker、关闭出网连接并验证无残留进程/句柄；重启后不得复活。race、crash-recovery、queued-job 和 stale-token 证据缺失时保持 BLOCKED。

#### FR-30：Python/OpenScript 沙箱

当脚本 release slice 经产品与安全批准后，授权用户可以运行受限 Python/OpenScript 分析并保存脚本版本和结果。

**Consequences (testable)：**

- 文件、网络、进程、环境变量、交易、数据库写入和 secrets 默认不可用；超时/内存/CPU 限制可验证。
- 脚本输入、依赖、输出、日志、异常和版本可审计；脚本不会产生随机未标记行情。
- OpenScript 指标/模板共享要经过权限、版本和来源检查。
- 脚本结果默认 Research Artifact/PAPER，不自动修改模型或下单。

### 5.10 FastAPI/API、数据管线与数据契约

**Description：** 吸收上游 REST、WebSocket、SSE、服务和 provider waterfall 的业务能力；不要求 KATANAview 复制 FastAPI 文件。实现所有 UJ。

#### FR-31：能力 API 契约

每个 Capability Record 必须定义用户可观察的请求输入、响应/事件输出、版本、权限、状态、错误、空态、延迟和 provenance；Native Client、后台服务和兼容客户端使用同一契约。

**Consequences (testable)：**

- Deterministic inventory 中 77 个 `backend/api/routes` modules、53 个 `backend/services` files 及其他 domain routes/services 都有 source record，并被归并到 capability-level contract；README 的“53 route modules/48 services”只保留为 claim。
- 契约测试覆盖成功、空、部分、错误、超时、权限拒绝、provider fallback 和 schema evolution。
- API/服务重建可以换 transport，但不能改变用户结果、状态或安全边界而不更新 PRD/manifest。
- 版本化、弃用、兼容窗口和破坏性变更有 owner 与迁移说明。

#### FR-32：统一数据管线与 Provider Waterfall

系统从 tick/provider/cache 形成可追溯 quote/bar/orderflow/研究数据，按可配置 waterfall 降级。

**Consequences (testable)：**

- 每条数据记录携带 instrument、source、retrieved_at、event_time、quality、sequence、version 和 freshness。
- 缓存命中、provider 成功、fallback、限流、schema mismatch 和 503 的行为可观测；fallback 不伪称 primary/live。
- tick 到 candle aggregation 的 interval/session/timezone 规则可复现，重连不会重复或倒退 seq。
- kd-feed 的热点数据与研究/回测数据在边界处明确，不允许 panel 自建随机源。

#### FR-33：实时、批处理与离线降级

用户可以在实时、fixture、replay、离线或 provider 部分可用时完成不依赖缺失能力的工作。

**Consequences (testable)：**

- Live feed 断开时冻结最后有效状态并转 STALE/DISCONNECTED；恢复必须收到新鲜 frame 后才转 LIVE。
- 离线启动可加载缓存/fixture 和已保存 Workspace，并明确哪些动作不可用。
- 批处理/回测/报告显示 QUEUED/RUNNING/SUCCEEDED/PARTIAL/FAILED/CANCELLED 和进度/取消规则。
- 长任务、WebSocket/SSE 和页面刷新不丢失 run id、审计或用户上下文。

#### FR-34：数据质量、校准和 provenance

系统为行情、基本面、衍生品、新闻、计算、模型和 AI 结果提供统一的数据质量和来源查询。

**Consequences (testable)：**

- completeness、freshness、duplicates、outliers、unit/currency、calendar、corporate action 和 schema checks 结果可见。
- 任何视觉或 AI 结论都能回到输入、来源、版本、时间和计算/模型参数；无法追溯则标记 unverified。
- 聚合结果保留 provenance DAG/输入快照清单、逐字段/逐腿 source/as-of/version 和统一 as-of cut；混合 LIVE/STALE/FIXTURE/REPLAY/PARTIAL 时按最弱/最旧输入 fail-closed，任一 fixture/replay/unverified 参与不得标 LIVE/verified。
- 数据质量失败不会被 UI 中的默认值覆盖；用户可以看到影响范围。
- 管理员可以 quarantine、重试、切换 provider 或记录豁免，所有操作审计。

### 5.11 认证、授权、存储、设置与通知

**Description：** 首个安全发布是 Windows 本地 single-user；后续 team/account release 才吸收 login/profile/RBAC 结果。任何身份模式都不继承上游不安全默认。

#### FR-35：认证与最小权限

本地 release 使用可验证的 OS 用户/本地资源边界而不显示虚假账户控制；team release 用户可以登录、注销、恢复会话、管理 profile/settings，管理员可以管理用户/角色/权限。

**Consequences (testable)：**

- 当前 release 必须声明 `local-single-user` 或 `team-multi-user`；两者不能混合形成无 ownership 的网络服务。
- local mode 的服务仅按批准边界暴露，本地敏感文件和 secret 受 OS 用户隔离；team mode 的 bootstrap/admin、密码/credential、刷新、失效和注销可审计且不泄露明文。
- 每个 API、Panel、数据集、脚本、插件、模型、Portfolio 和高风险动作执行适合该模式的 server/runtime authorization；隐藏 UI 不能替代拒绝。
- team mode 覆盖 session expiry、401/403、tenant ownership、CSRF/CORS/来源和 replay；localStorage token、dev bypass、未验证 reset 和宽泛 exempt path 均为 release blocker。

#### FR-36：持久化、缓存、迁移与删除

用户的 Workspace、Saved View、Research Artifact、Portfolio、Journal、Alerts、Settings 和审计记录可持久化、迁移、备份和恢复。

**Consequences (testable)：**

- SQLite/PostgreSQL/缓存/会话的具体实现可替换，但数据分类、版本、租户/用户归属、保留和删除语义固定。
- cutover wave 禁止不可逆 schema migration；必须使用 expand/contract、版本化 reader、前向兼容窗口、备份校验和真实旧版本 restore drill。无法满足时 capability/release 保持 BLOCKED。
- 缓存数据带 TTL/来源/签名或完整性状态；不能把旧缓存标成实时。
- 用户请求删除/导出时按保留政策区分个人数据、交易/审计证据和系统日志。

#### FR-37：通知、偏好和可恢复配置

用户可以配置主题、快捷键、显示、数据源偏好、通知渠道、AI provider、Saved Views 和工作区 preset。

**Consequences (testable)：**

- 配置按用户/Workspace/PanelInstance 层级有明确优先级并可恢复默认。
- notification preference 不会绕过高严重度安全/合规告警；发送状态和退订可见。
- 配置冲突、未知字段和旧版本有迁移/冲突提示；不会让客户端无法启动。
- 高风险设置的变更要求权限、确认、版本和审计。

### 5.12 Ops、OMS、合规与可观测性

**Description：** 运维/合规是完整产品能力，不是发布后脚本；实现 UJ-9 和所有高风险工作流。

#### FR-38：Ops 与 Data Quality Dashboard

管理员可以查看服务、provider、WebSocket、缓存、任务、数据质量、延迟、错误率和资源健康。

**Consequences (testable)：**

- 每个健康信号显示当前状态、最近更新时间、阈值、来源、责任 owner 和恢复动作。
- 异常进入 degraded/error 并关联影响的 Capability Records/PanelInstances。
- kill switch、provider disable、重试和恢复动作需要权限、确认和审计。
- Dashboard 自身不可用时仍能通过日志/health endpoint 发现关键故障。

#### FR-39：OMS、Restricted List 与审计

受授权管理员可以查看订单意图/状态、restricted list、风控规则、审计 trail 和合规事件。

**Consequences (testable)：**

- 默认 PAPER/LOCKED；OMS 不得成为 DOM、AI、插件或脚本的绕过路径。
- 每个意图记录 actor、role、account/environment、instrument、payload hash、RiskGate verdict、时间、provider 响应和最终状态。
- restricted list、limits、kill switch 和审批变更立即可见并可回滚/审计。
- 审计记录不可由普通用户删除或修改，查询按最小权限和保留策略执行。
- 审计存储必须 append-only/tamper-evident，使用 hash chain/签名或独立只增存储；管理员/服务/迁移工具的 privileged access 也需审计，备份恢复和回滚验证连续性，缺口 fail-closed。

#### FR-40：模型治理、审批与合规状态

管理员可以注册模型/策略/插件版本，执行审批、风险限制、监控、回滚和证据归档。

**Consequences (testable)：**

- 模型卡/策略卡包含目的、输入、训练/数据时间、已知限制、评估、owner、审批和允许环境。
- 未审批模型只能在隔离研究/fixture/PAPER 环境使用；不会自动出现在真实执行路径。
- 监控发现 drift、数据缺失、性能/风险越界时触发告警和降级/停用。
- 审批、例外、撤销和回滚都可重放，AI 生成内容不能替代审批。

### 5.13 Migration、Capability Parity 与 Safe Cutover

**Description：** Capability Inventory 完成 source coverage、semantic dedup 和产品 decision；release authority 只由既有 panel matrix、behavior matrix 和 visual manifest 扩展承载。当前 42/42 panel rows 与 18/18 behavior rows 均 pending，五个 fixture-mounted Native views 只可作为 Golden Slice 起点。

#### FR-41：完整 Capability Inventory 与 authority crosswalk

产品团队必须覆盖上游 UI primitives、page/composites、domain services、infrastructure 和 test/evidence paths，归并为稳定 capability records，并把每个 in-scope outcome 映射到单一既有 evidence framework。

**Consequences (testable)：**

- Inventory 至少记录 `capability_id`、layer、observed source refs、README claim（如有）、user outcome、KATANA mapping、decision/reason、release slice、owner、contract、安全/数据/provenance 边界和 authority refs。
- tracked-path counts 与 README claims 分列；116 pages paths、194 component TSX、77 api/routes、53 services、86/29/168 test files等只证明 source breadth，不是 feature 或 completion denominator。
- 同一能力可关联多个 page/route/service/test paths；重复、redirect、container、placeholder、内部或废弃项保留 source refs，并标记 `INTERNAL/DEPRECATED/REJECTED/CLAIMED_ONLY/BLOCKED` 及理由。
- Capability Inventory 本身没有可人工填写的 release `passed`；panel outcome、non-panel behavior/NFR 与 visual region 分别 crosswalk 到下述 authority。

#### FR-42：单一 Parity Evidence Gate

所有 capability 的 release verdict 从扩展后的三项 authority 派生，任何 required evidence 不允许被 parallel checklist 或人工状态替代。

**Consequences (testable)：**

- `panel-parity-matrix.json` 承载既有或新增 in-workspace PanelSpec outcome；`behavior-parity-matrix.json` 承载 shell/service/account/storage/journey/NFR/child probes；`visual-baseline-manifest.json` 承载 required visual themes/regions/fixtures。
- 行为证据覆盖适用的 success、empty、partial/stale、error/timeout、recovery、permission deny、ordering/dedup、persistence；expected 与 normalized actual trace 一致。
- 视觉证据固定 canonical web 1280×900、product crop 1232×742（x=48、y=96）、theme/font/resource/fixture/DataStatus；geometry ≤2px、required region changed pixels ≤2%、whole product ≤5%。非视觉能力标明 visual N/A，并以 contract/trace/report/security evidence 替代。
- 数据证据包含 schema/fixture 或 replay、source/event/retrieved time、unit/currency、freshness/quality/sequence/version 和状态转换；fixture/replay/synthetic 永远不能标 LIVE。
- failure/security evidence 注入 provider/cache/stream/task/auth/AI/plugin/script/service/WebView/persistence 等适用故障，证明状态、恢复与 side effects；validator metadata 检查不能替代 artifact/diff/payload 内容审阅。
- `pending/planned/lane-ready`、source/test 存在、generic shell/card、placeholder、README claim、mock E2E 或截图都不能通过；缺失、失败、过期或内容不匹配即 BLOCK。
- `evidence_status` 只能由不可变 evidence bundle digest 派生；digest 至少覆盖 upstream commit/tree、dirty diff、KATANA commit/build、PanelSpec/API/schema、fixture/clock、validator version、model/provider config、platform 和全部 artifact hashes。任一输入改变自动使旧 evidence 失效并回到 `pending`。

#### FR-43：既有 authority 的扩展与继承

现有 42 panel rows、18 behavior rows 和 visual geometry/threshold contract 原样保持阻断权；新增能力只扩展同一 authority。

**Consequences (testable)：**

- 复用既有 PanelSpec 的能力通过 reviewed scope/interaction/state/fixture evolution 更新该 canonical row；不会创建“upstream parity”重复 row。
- 真正新的 in-workspace capability 先经产品批准成为唯一 PanelSpec，再在同一 panel matrix 新增 row；`known_panel_count` 与唯一 registry count 同步，原 42 rows 继续存在并阻断。
- shell/service/account/storage/NFR capability 在同一 behavior matrix 新增 FR/NFR/child probe，并链接受影响 panel rows 与 evidence artifacts；visual requirement 扩展同一 visual manifest。
- registry、Inventory、panel/behavior/visual authority 的集合、ID、namespace 或 cross-reference 漂移即 BLOCK；一个 panel screenshot 不能证明它承载的多个 capability contracts。
- Native PanelSpec registry、旧 TSX registry、panel matrix 必须做 type/commands/quote_bound/multi_instance/lane/settings 双向集合与契约比较；当前 `positions`/`ticket` 漂移必须在 authority crosswalk 中显式处理，新增 `ticket` row 前相关结果保持 `pending`，不得只按 count 通过。
- 五个 fixture-backed Native views 的 Golden Slice pass 只证明对应 fixture lane；不会改变其余 37 panel rows、18 behavior rows 或 full-product verdict。

#### FR-44：Safe Cutover、发布和回滚

KATANAview 只有在当前 release scope 及依赖通过 §11.2 的发布 gate 后才可启用该 capability；只有全部完整目标 rows 通过后才可宣称 full-product Native cutover。

**Consequences (testable)：**

- Golden slices 至少覆盖 Shell/Workspace/market hot path、Security/Screener、Backtest/Portfolio Risk、F&O、AI read-only、Ops/identity，每条含正常/降级/安全/恢复证据。
- release 可按 capability/role/environment/cohort 分阶段启用；未通过项从 launch claim/navigation 移除或显示有原因的 BLOCKED/UNAVAILABLE，不以旧 Web 静默 fallback。
- 任何 false-LIVE、交易/AI/plugin side effect、data corruption、required evidence regression、unapproved runtime/service/WebView 或不可恢复 migration 立即回滚。
- Browser-bound WebView 默认拒绝网络、外部导航、自定义协议、下载、credential/cookie/clipboard sharing 和未签名 host bridge；仅 allowlisted resource 与 typed read-only bridge 可用。重定向、弹窗、协议跳转、cookie 注入和 host-message fuzz 必须证明零交易/配置/secret/data side effects。
- 回滚保留 Workspace、Saved View、Research Artifact、审计和 provenance；不长期维护双主运行时。

## 6. Non-Goals（Explicit）

- 不把 tracked 的 568 个 frontend `src` TS/TSX、其中 116 个 pages paths 或 194 个 component TSX paths 一一当作可复用组件/产品能力；page composite、primitive 与 test evidence 必须分层。
- 不机械复制上游 React/Vite、FastAPI、TanStack/Zustand、SQLite/Redis 或目录结构；这些属于 Replace/Adapt 决策范围。
- 不删除或重命名 KATANAview 的 PanelSpec、PanelInstance、Workspace、A/B/C/D、GO Bar、kd-feed、Evidence、PAPER/RiskGate 语义。
- 不通过占位卡、通用表格、空 shell、静态截图、primitive count、pending/lane-ready 或“接口已接通”宣称能力完成。
- 不默认支持真实订单、自动执行、AI 下单、插件下单、脚本下单或绕过 RiskGate 的后台路径。
- 不把上游自述测试数量转移为 KATANAview 已验证质量；测试需要在目标行为和目标边界上重新运行/重建。
- 不把上游 provider、远程模型、第三方新闻、券商密钥或真实用户数据强制带入本地/Native 发布物。
- 不在本 PRD 中决定具体 Rust crate、Python service、数据库品牌、部署编排、网络拓扑或算法库；这些写入 architecture/addendum 并必须服从本产品契约。

## 7. Delivery Scope

“完整产品能力”是最终目标，不是可静默删除的 v2；交付波次用于降低切换风险。部分 wave 可以供内部验证，但不得标为 full-product cutover。

### 7.1 First Safe Release（内部 evidence slice）

- Windows local-single-user Native Shell；PanelSpec/PanelInstance、A/B/C/D、GO→A、kd-feed、PAPER reject-only、AI read-only 与 truthful provenance 保持可用。
- Capability Inventory 完成全 source coverage、semantic dedup、A/A/R/R、release slice、owner 与 authority crosswalk；现有 42 panel/18 behavior rows 仍 fail-closed。
- 五个当前 fixture-mounted views 与 Shell 形成 S1 Golden Slice，并补一条 Security/Screener、Backtest/Portfolio Risk、F&O、AI read-only、Ops/local-identity 的 deterministic lane；这只证明相应 lane。
- 第一条 provider-backed lane 仅使用已许可的 US/India equity source；其他资产在 provider/license gate 前只允许 FIXTURE/REPLAY/UNAVAILABLE。
- 第三方 plugin/script loading 关闭；外部服务/WebView 只有既有 allowlist；PAPER/AI/provenance/offline/recovery gate 先于便利功能。

### 7.2 Full-target waves

1. **S0 Inventory/freeze** — authority commit/dirty overlay、layered inventory、semantic mapping、42/18 baseline、contracts、fixture/clock、product decisions。
2. **S1 Golden Slice** — 五个现有 Native hotspot views + Shell 的 behavior/data/visual/failure/security evidence。
3. **S2 Lane slices** — market/data、research/quant、portfolio/safety、F&O/cross-asset、AI、ops/alerts、browser-bound 各一条 end-to-end lane。
4. **S3 Windows internal canary** — signed artifact、capability/role flags、diagnostics、resource/runtime scan、recovery 与 rollback rehearsal。
5. **S4 Progressive cohorts** — 按角色/环境扩大并使用预定 observation window、failure threshold 和 automatic rollback；team identity、remote AI、plugin/script 只在自身 gate 通过后加入。
6. **S5 Native full-product cutover** — 全部目标 panel/behavior/visual authority rows 通过，Native 成为唯一主入口；旧 Web 仅保留 rollback artifact，browser-bound exception 逐项列明。

每波次只启用已通过单一 gate 的能力；`pending/blocked` 不是 Reject，但必须从 release claim/navigation 移除或明确显示原因。

## 8. Cross-Cutting NFRs

以下数值是 downstream 必须验证的 release budget，不是对当前五个 fixture-mounted views 的性能事实；reference hardware/workload 和 measurement artifact 在 implementation gate 前由 Architecture/QA 固化。

### 8.1 性能与实时性

- **NFR-1**：Windows canonical baseline 上 Shell/Workspace cold start 到可交互 ≤5 秒；已保存或降级 Workspace 恢复到可用 Shell ≤3 秒。
- **NFR-2**：普通键盘、GO Bar、Tab、筛选、Panel 设置等本地交互 p95 ≤100ms；长计算进入可见 queued/running，不阻塞 Shell。
- **NFR-3**：5,000-row table virtualization 与 Golden Slice 在声明 workload 下 p95 frame time ≤16.7ms；有效 frame 到可见更新 p95 ≤250ms；更新不重置 viewport/crosshair/config。
- **NFR-4**：provider freshness、延迟、队列、缓存命中、降级和丢帧可观测；超出阈值必须改变 DataStatus 或显示告警。

### 8.2 数据、离线与可恢复

- **NFR-5**：所有外部/缓存/fixture/Replay/计算/模型数据都带 provenance；无法追溯的数据不得标 LIVE/verified。
- **NFR-6**：主 provider、fallback、缓存、WebSocket、SSE、长任务和 AI provider 失败都有确定性空/错误/降级路径；无随机或静默默认值。
- **NFR-7**：应用重启、网络短断、provider 切换和迁移失败不丢失已确认的 Workspace、Saved View、Research Artifact、审计或 run id。
- **NFR-8**：同一 fixture、版本、输入和 seed 的回放、指标、风险、回测和模型结果可重复；容差由能力 manifest 记录。

### 8.3 可靠性、扩展与运维

- **NFR-9**：每个 retained service/data stream 在其 release slice 前声明 availability window、RTO/RPO、retry/idempotency、soak workload 和 rollback；不得把外部 provider 可用性冒充 KATANA SLO。
- **NFR-10**：长任务支持取消/超时/重试/幂等；事件与告警 dedup，不能因重连造成重复交易意图或重复通知。
- **NFR-11**：插件、脚本、AI tool 和第三方 provider 的资源、网络、权限和版本边界可监控，不影响主 Shell。
- **NFR-12**：发布物可在 Windows first 环境自包含必要字体、图标、主题、模型/数据配置说明和兼容边界；缺失资源在启动前报告。

### 8.4 安全、隐私与合规

- **NFR-13**：最小权限、默认 deny、secret 不进入日志/截图/Research Artifact；权限拒绝可解释且可审计。
- **NFR-14**：身份、Portfolio、审计、新闻/Prompt、模型和插件数据按敏感级别、租户/用户和保留政策隔离。
- **NFR-15**：CORS/来源、会话、CSRF、重放、输入验证、限流、依赖/插件签名和供应链检查覆盖所有 API/工具/脚本边界。
- **NFR-16**：交易/模型/插件/权限/kill switch/数据源配置变更至少记录 actor、时间、前后值/摘要、理由、审批、环境和结果；审计不可由普通用户篡改。
- **NFR-17**：如部署到受监管市场，Compliance/Legal 必须在正式外部发布前确认适用制度、数据驻留、保留、审计和用户披露；本 PRD 不假设已完成监管认证。

### 8.5 可访问性、可观测性与迁移性

- **NFR-18**：键盘可达、可见焦点、语义标签、稳定数字文本、颜色之外的状态和 CJK fallback 是所有核心工作流的最低要求。
- **NFR-19**：日志、指标、trace、audit、data quality 和 evidence 具有关联 id/capability_id/run_id；用户能从错误态到诊断动作。
- **NFR-20**：上游能力变更、provider 变更、schema 变更和 KATANAview mapping 变更能追溯到 manifest、FR、owner、contract 和发布版本。
- **NFR-21**：可迁移性以用户结果/契约为中心；替换上游实现不要求用户重建 Workspace 或重新解释历史 Research Artifact。

## 9. 交易与 AI 安全 Guardrails

1. **PAPER 默认锁定**：启动、恢复、Replay、AI、插件、脚本和所有 DOM/OMS 入口默认不产生真实或隐式模拟副作用；LOCKED 状态持续可见。
2. **RiskGate 唯一边界**：买、卖、撤单、改单、策略 promotion、provider 切换、kill switch 和高风险配置必须先获得 RiskGate verdict；任何旁路是 release blocker。
3. **真实执行不是本 PRD 的默认能力**：未来如需开放，必须新增明确的产品决策、角色/账户授权、订单预览、二次确认、限额、审计、kill switch、回滚/撤回策略和合规签字。
4. **AI 默认 read-only**：AI 工具不能写 Portfolio、Order、Settings、Model Approval、Plugin、数据库或外部系统；MCP 只暴露授权只读工具。
5. **Human-in-the-loop**：AI 研究结论、debate、strategy loop 和风险建议必须由人确认才可保存为治理状态；“BUY/HOLD/SELL”只是带来源和局限的研究观点。
6. **诚实失败**：模型空回答、provider 429、数据冲突、OOS 未通过、统计前提不满足、工具超时和局部角色失败必须可见，不得用高置信度文本掩盖。
7. **脚本/插件隔离**：默认无网络、进程、secret、交易和任意文件/DB 权限；权限升级、签名、版本、资源上限和审计为硬门槛。

## 10. 成功指标

### Primary

- **SM-1：Inventory coverage** — 每个 deterministic source record 均有 layer、source ref、semantic capability mapping 或 `INTERNAL/DEPRECATED/REJECTED` 理由、owner 和 release slice；目标 100%，验证 FR-41。
- **SM-2：Parity evidence** — 当前 release 的 required panel/behavior/visual authority entries 全部 `passed`；full-product cutover 要求既有 42 panel rows、18 behavior rows、全部新增 in-scope probes/regions 的 pending 数为 0，验证 FR-42/FR-43。
- **SM-3：关键旅程 gate** — 当前 release scope 涉及的 UJ-1 至 UJ-9 deterministic required steps 全部通过（100%）；任何 required failure 都是 BLOCK，而不是用成功率平均，验证 FR-1 至 FR-44。
- **SM-4：Provenance coverage** — production/fixture/replay/calculation/AI 的用户可见结果带可查询 provenance 的比例 100%，验证 FR-31/32/34。
- **SM-5：安全零旁路** — 未授权 Real Order、AI/plugin/script write、false LIVE 和未审计高风险变更目标 0；任何一项即阻断发布，验证 FR-15/25/29/39。
- **SM-6：恢复可靠性** — Workspace、Saved View、Research Artifact、Audit 和 run state 在 release/restart/disconnect/rollback drills 中恢复比例 100%，验证 FR-2/36/44。

### Secondary

- **SM-7：性能预算** — canonical baseline 满足 NFR-1 至 NFR-4 的已确认目标；热点面板不因增量更新发生 viewport/config 重置。
- **SM-8：降级质量** — provider/AI/cache/服务故障演练中，正确显示 STALE/PARTIAL/ERROR/UNAVAILABLE 且无伪 LIVE 的场景比例目标 100%。
- **SM-9：研究复现** — 相同 fixture/输入/seed 的回测、风险、指标、AI tool trace 能重放并落在 manifest 容差内的比例目标 100%。
- **SM-10：发布可回滚** — 每个 capability wave 均可在演练中回滚而不丢用户数据、审计和来源链；目标 100%。

### Counter-metrics（不优化）

- **SM-C1：代码/组件数量** — 不以复制 TSX、组件、route 或 service 数量衡量产品完成度；防止机械迁移。
- **SM-C2：页面覆盖幻觉** — 不以页面能打开、截图相似或通用卡片数量代替行为/数据/失败/安全证据。
- **SM-C3：AI 结论数量/速度** — 不优化回答数量、低延迟或 BUY/HOLD/SELL 比例来牺牲证据、局限和人审。
- **SM-C4：交易便利性** — 不以减少确认、解锁步骤或旁路 RiskGate 提升转化。
- **SM-C5：默认值填充率** — 不以“页面始终有数字”优化，空/部分/错误状态必须诚实。

## 11. Rollout、发布门禁与回滚

### 11.1 每项能力的必备 evidence

每个 Capability Record 至少必须引用：

- **确定性行为证据**：固定输入/fixture 下的成功、空、部分、错误、超时、恢复、权限拒绝、持久化和重复/排序行为。
- **视觉证据（适用时）**：固定窗口、主题、font/resource、fixture、数据状态、截图 crop、比较结果和 tolerance。非视觉 API/后台能力用 trace、contract test、报告和审计 evidence 替代。
- **数据契约**：输入/输出/事件 schema、单位、币种、时区、版本、freshness、sequence、错误和 provenance。
- **失败/空/延迟证据**：provider 缺失、缓存命中、fallback、断网、限流、任务排队、AI 空回答、计算不足和恢复。
- **安全证据**：身份/权限、PAPER/RiskGate、AI read-only、插件/脚本 sandbox、审计和数据发送范围。
- **可迁移证据**：旧 Workspace/Saved View/Research Artifact 仍可恢复或有明确 migration/blocked 结果。

### 11.2 发布 gate

发布必须满足：

1. manifest 与上游 source inventory 对账，没有未知能力被静默忽略。
2. 当前波次目标 records、依赖 records、42-panel rows 和所有 golden slices `passed`。
3. behavior、visual（适用时）、contract、data/provenance、failure/latency、安全、性能和资源证据均存在且可重现。
4. 关键用户旅程、权限拒绝、PAPER 锁、AI/插件隔离、provider waterfall、离线/恢复和回滚演练通过。
5. Product、UX、Engineering、Data/Quant、Security/Compliance、Operations 责任人签署；缺少任一必需签署不得 cutover。

### 11.3 分阶段启用与回滚

- 以 capability/role/environment 为单位逐步启用，先 fixture/PAPER，再内部用户，再受控生产数据；未通过能力显示 BLOCKED/UNAVAILABLE 与原因。
- 兼容边界（如 TV/Web）只能作为独立、受控 browser-bound surface，不能拥有 Shell、Workspace 或主数据状态。
- 任何高风险 evidence 失败都可以单独 disable capability，不应迫使整套 KATANAview 回滚；若数据迁移或安全边界失败则回滚整个发行物。
- 回滚必须保留 Workspace、Saved View、Research Artifact、审计和 provenance；恢复上一发行物后仍能读取最新兼容数据。

## 12. 风险、依赖与优先级

| 风险/依赖                                                  | 影响                                        | 缓解/门禁                                                                                                                                                         | 责任方向            |
| ---------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 上游 README 数量/能力自述与源码实际不一致                  | 漏项或虚假完成                              | Code inventory、Capability Manifest、source path 对账；数量只做待验证基线                                                                                         | Product/Engineering |
| 上游 README 能力与实际 stub/mock/synthetic fallback 不一致 | 把 claimed-only 当成完成，产生数据/视觉幻觉 | 以源码+运行 contract 对账；固定 clock/fixture；mock、未挂载 route、zero-Greeks、default-filled 和 time/hash-dependent fallback 只能 blocked/rejected，不能 passed | Product/Data/QA     |
| Rust/GPUI Native 与上游 React/Vite 页面交互差异            | 用户工作流断裂                              | 以用户结果和行为/视觉 evidence 验证，Adapt/Replace，不复制 JSX                                                                                                    | UX/Engineering      |
| 数据 provider、API key、市场日历和授权不稳定               | 错误结果/无法复现                           | Provider Waterfall、DataStatus、fixture、provenance、数据质量 gate                                                                                                | Data/Ops            |
| 量化/Greeks/Risk 计算误差或 look-ahead                     | 误导研究/风险决策                           | 参考值、seed、版本、point-in-time、OOS 和独立复核                                                                                                                 | Quant/Risk          |
| 真实交易旁路、插件或 AI 越权                               | 资金/合规事故                               | PAPER/RiskGate、default deny、sandbox、权限和审计，零旁路 gate                                                                                                    | Security/Compliance |
| 本地模型/远程 provider 隐私边界不清                        | 数据泄露                                    | provider/data boundary 可见、远程默认受限、本地 fallback、secret redaction                                                                                        | Security            |
| 认证/存储/迁移损坏工作区或审计                             | 用户数据丢失                                | migration fixtures、备份/恢复、RPO/RTO、不可篡改审计                                                                                                              | Platform/Ops        |
| 计算/长任务拖垮 Shell                                      | 交互不可用                                  | queue/cancel/timeout/resource budget、Native UI 与后台解耦                                                                                                        | Engineering         |
| 上游 MIT 与第三方依赖许可证/供应链变化                     | 不能发布                                    | License inventory、SBOM、签名/依赖扫描、Replace/Reject 规则                                                                                                       | Legal/Engineering   |
| 能力过宽导致波次不可控                                     | 延期/半成品                                 | manifest 全量但按 wave 交付；任何 pending 不能 cutover                                                                                                            | Product             |

**Priority rule：** P0 为安全、数据诚实、KATANA 语义、manifest/evidence/gate、认证和恢复；P1 为 Terminal/市场/图表/研究入口；P2 为量化/组合风险/F&O/跨资产；P3 为 AI、插件、Ops/治理增强。P3 不是永久非目标，只有通过前置安全/数据契约后才能启用。

## 13. Residual Downstream Approvals and Owners

§1.2 的平台、首发身份模式、市场 lane 原则、PAPER/LIVE、AI read-only、插件首发禁用、WebView 默认 allowlist 和视觉 authority 已关闭，不在本节重复提问。以下事项只要求下游给出 owner、批准或可测参数；在闭合前 `implementation_gate` 保持 `pending`。
这些 residual 仅阻断 implementation/cutover，不重新打开已最终确定的产品契约，也不阻断 UX、Architecture 与 Epics/Stories 交接。

| ID    | 尚待闭合的 residual                                                                                                                                        | Owner / revisit condition                                                          |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| OQ-1  | 为每个 provider-backed market/asset lane 确认 provider、数据许可、允许环境和 fixture-only 边界。                                                           | Data + Legal；任何 lane 从 FIXTURE/REPLAY 升为 LIVE 前。                           |
| OQ-2  | 确认 F&O Greeks、risk、backtest 的参考实现、fixture oracle、数值容差和签署人。                                                                             | Quant + Risk；FR-14/16/20 对应 behavior/data probe 建立前。                        |
| OQ-3  | 决定是否存在必须兼容的外部 API 客户端；若无，则只承诺 capability-level versioned contract。                                                                | Product + Architecture；FR-31 contract freeze 前。                                 |
| OQ-4  | 设定 Workspace/Saved View/Research Artifact/Portfolio/Journal/Alert/Model/Audit 的保留、导出、删除、驻留和跨版本兼容期限。                                 | Product + Legal + Security；FR-36 与 §11.2 persistence/migration evidence 设计前。 |
| OQ-5  | 冻结 Windows reference hardware、soak workload，以及 startup/interaction/update/queue/AI measurement procedure；NFR 数值变更必须回写 PRD。                 | Architecture + QA/Performance；implementation gate 解除前。                        |
| OQ-6  | 具体化 kd-feed hot-data 与 cold/research-data 的 ownership/contract boundary。                                                                             | Data + Architecture；FR-32 architecture decision 前。                              |
| OQ-7  | 指定后续 analysis-only plugin/script 的治理 owner、审核/签名、兼容窗口和 sandbox sign-off；首个安全发布仍无 loading path。                                 | Product + Security；任何 S4 plugin/script capability 启用前。                      |
| OQ-8  | 外部 MCP 默认不暴露；若未来批准，确定只读工具 allowlist、数据范围、身份、审计和信任边界。                                                                  | Product + Security/AI；任何 external MCP listener 发布前。                         |
| OQ-9  | 分配 42 panel rows、18 behavior rows、新增 probes/visual regions 与 Inventory crosswalk 的 owner/sign-off 矩阵，并指定语义冲突裁决人和 decision-log 位置。 | Product + QA/Release；S0 authority freeze 前。                                     |
| OQ-10 | 明确外部市场、AI、投资研究、数据驻留与 MIT/第三方依赖的 Legal/Compliance cutover checklist。                                                               | Legal + Compliance；任何外部 cohort 或 provider-backed release 前。                |
| OQ-11 | 为既有 `tvterminal`/`web` exception 指定资源、网络 allowlist 与 sandbox signer；任何新增 browser-bound capability 必须另行产品批准。                       | Security + Architecture；§11.2 service/WebView evidence freeze 前。                |
| OQ-12 | 确认 AI debate/Strategy Lab 的 readiness owner、默认 feature flag 与关闭条件；README/config 差异不能决定产品默认。                                         | Product + AI Safety；相关 S4 capability 进入 navigation 前。                       |

## 14. Assumptions Index

- **A-1**：本项目是长期内部产品化/Native 工作站建设，完整能力是最终目标，波次是交付策略，不是静默删 scope。
- **A-2**：上游 README 的 51 page、53 route、48 service、409+/234+ 测试数字是自述待核验基线；Code Intel artifact 证明扫描完成，不等于功能已迁移。
- **A-3**：当前 checkout 的唯一确定性 frontend 计数口径是 tracked paths：`frontend/src` 568 个 TS/TSX、其中 `src/components` 194 个 TSX、`src/pages` 116 个 TS/TSX；这些数字明确取代早期约 399/182/18 的 preliminary scan，且仍不代表可复用组件数或产品能力数。
- **A-4**：Windows desktop 是第一目标；其他平台需要另行确认 NFR 和 evidence。
- **A-5**：PAPER 默认锁定、RiskGate 唯一边界、AI read-only 和 human-in-the-loop 在全产品范围内保持不变。
- **A-6**：上游所有用户可观察能力都进入 manifest；代码盘点后可把内部实现/重复/过时项标记为 REJECTED/INTERNAL/DEPRECATED，但不静默删除。
- **A-7**：KATANAview 的 CONTEXT.md、已有 UX/视觉基线和 42-panel matrix 是当前产品语义权威；本 PRD 扩展而不覆盖它们。
- **A-8**：具体数据 provider、存储、API transport、模型和脚本 runtime 可被替换，前提是 capability contract、provenance、安全和行为保持可验证。
- **A-9**：NFR 中带数值的性能、可用性目标是待硬件/部署确认的初始假设。
- **A-10**：本 PRD 不宣称当前已有任何上游能力已迁移或任何 42-panel evidence 已通过；所有未有 evidence 的状态继续 pending。
- **A-11**：本 PRD 的产品化/长期交付判断是 Fast path 推断，若目标改为一次性 demo，应重新校准 scope、NFR 和 gate。
- **A-12**：NFR-1 至 NFR-3 的启动、交互、刷新和帧预算数值是待基准确认的初始假设，不是当前实现承诺。
- **A-13**：NFR-9 要求每个 retained service/data stream 在 release slice 前声明并验证 availability window、RTO/RPO、soak 与 rollback；SM-3 要求当前 release scope 的 deterministic required journey steps 100% 通过。
- **A-14**：视觉 evidence 的 canonical 尺寸和阈值沿用当前 migration baseline；若产品批准不同窗口或 crop，必须先更新 authority manifest 再更新验收。

## 15. Downstream Handoff

- **UX**：以 UJ-1 至 UJ-9、能力分层、状态/失败语义、Saved View、焦点/键盘、视觉 evidence 规则为输入；不重新发明 KATANAview Shell。
- **Architecture**：以 Adopt/Adapt/Replace/Reject、Capability Record、数据/API/security/provenance contracts、PAPER/RiskGate、plugin/AI boundary 和 rollout gate 为输入；技术选择写入 architecture，不回写为产品假设。
- **Epics/Stories**：以 FR-1 至 FR-44、NFR-1 至 NFR-21、SM、manifest 字段和波次优先级切分；每个 story 必须引用 capability_id、FR、UJ 和 evidence 类型。
- **QA/Release**：以 FR-41 至 FR-44 和 §11 为发布门禁；42-panel parity 仍是固定子门禁，不能被新清单替代。

## /autoplan Review Run — Phase 0 Intake

- Run date: 2026-08-24
- Branch/base: `main` / `main`
- Hosting detection: custom Git remote; authenticated `gh` available, so GitHub Enterprise-compatible tooling was detected, but repository metadata falls back to git-native `origin/main`.
- External restore point: `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/main-autoplan-restore-20260824-024757.md`
- YAML compatibility: the restore marker was inserted immediately after the closing frontmatter delimiter rather than before the opening `---`, preserving YAML recognition as explicitly required.
- Repository context: no root `CLAUDE.md`, `TODOS.md`, `DESIGN.md`, or `MOTION.md` was present at intake. The working tree contains substantial user work; this review does not alter source code or migration baselines.
- Prerequisite handling: no prior gstack design doc was found. Spawned-session policy auto-selected the recommended `/office-hours` prerequisite. It produced `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/Administrator-main-design-20260824-030500.md` from the PRD and existing repository only.
- Scope detection: **UI yes** (native views, panels, layouts, dashboards, interaction states, visual evidence); **DX yes** (APIs, provider/service contracts, MCP, AI agent tools, errors, operations and integration surfaces).
- Loaded in full: `autoplan`, `plan-ceo-review`, CEO `sections/review-sections.md`, `plan-design-review`, `plan-eng-review`, `plan-devex-review`, `/office-hours`, and `design-pipeline`.
- Design-pipeline integration: the independent evidence workstreams under `design/changes/openterminalui-product-migration/` are intentionally neither read nor consumed in Phase 0/1. Phase 2 must read, validate, and reconcile `foundation-audit.md`, `component-routing/`, `ux-state-evidence/`, and `reference-evidence/` after the human premise gate.
- Codex preflight: `codex-cli 0.149.0`, authentication probe passed, Codex voices available.
- Baseline preserved: PRD `status: final` remains distinct from `implementation_gate: pending`; 42/42 panel rows and 18/18 behavior rows remain pending; five native views remain fixture-mounted.

<!-- AUTONOMOUS DECISION LOG -->

## Decision Audit Trail

| #   | Phase        | Decision                                                                                            | Classification           | Principle                           | Rationale                                                                                                                                                                      | Rejected                                                                                                                   |
| --- | ------------ | --------------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | Phase 0      | Place restore marker after YAML frontmatter                                                         | Mechanical               | Explicit over clever                | Preserves YAML recognition while retaining an exact external restore path.                                                                                                     | Prepending before `---`, which would break frontmatter detection.                                                          |
| 2   | Phase 0      | Run `/office-hours` prerequisite                                                                    | Mechanical               | Completeness                        | No prior gstack design doc existed; the recommended prerequisite makes the premise and alternatives explicit.                                                                  | Proceeding without a design artifact.                                                                                      |
| 3   | Phase 0      | Detect UI and DX scope                                                                              | Mechanical               | Completeness                        | The PRD repeatedly specifies native visual surfaces and developer/agent/provider contracts; both later review lenses apply.                                                    | Skipping Design or DX on narrow keyword interpretation.                                                                    |
| 4   | Phase 1      | Use SELECTIVE EXPANSION                                                                             | Mechanical               | Pragmatic                           | This is an extension of an existing native kernel with already broad scope; preserve the baseline while accepting only blast-radius expansions.                                | Full expansion, hold-only, or scope reduction.                                                                             |
| 5   | Phase 1      | Prefer evidence-gated native vertical slices                                                        | Taste                    | Completeness + explicit over clever | It delivers whole user journeys on one kernel and one authority without creating a compatibility product.                                                                      | Inventory-only shell routing and a long-lived embedded upstream runtime.                                                   |
| 6   | Phase 1      | Add executable capability→authority integrity checks                                                | Mechanical               | Completeness                        | Directly closes FR-41/43 blast radius while preserving the existing authority.                                                                                                 | Manual crosswalk reconciliation.                                                                                           |
| 7   | Phase 1      | Add a finite per-slice evidence packet and closure budget                                           | Mechanical               | Boil lakes                          | Converts theme waves into reviewable units that can enable, revoke and roll back independently.                                                                                | Treating an entire wave as one implementation unit.                                                                        |
| 8   | Phase 1      | Add a central DataStatus honesty probe                                                              | Mechanical               | Completeness                        | Existing shared status contracts make a single invariant cheaper and safer than per-panel labeling.                                                                            | UI-only labels and per-feature checks.                                                                                     |
| 9   | Phase 1      | Add a durable-artifact migration corpus                                                             | Mechanical               | Boil lakes                          | Workspace and research persistence are direct blast-radius promises of every capability wave.                                                                                  | Feature-local migration fixtures.                                                                                          |
| 10  | Phase 1      | Keep plugin/script loading out of the first safe release                                            | Mechanical               | Pragmatic                           | No sandbox, signing, permission, compatibility or revocation authority exists yet.                                                                                             | Shipping a placeholder marketplace or in-process execution.                                                                |
| 11  | Phase 1      | Keep non-Windows release commitments deferred                                                       | Mechanical               | Pragmatic                           | Current hardware, accessibility and visual evidence are Windows-specific.                                                                                                      | Unverified cross-platform promises.                                                                                        |
| 12  | Phase 1      | Keep `status: final` and `implementation_gate: pending`                                             | Mechanical               | Explicit over clever                | Product intent is complete enough to review; premises, first slice and residual authorities are not implementation-ready.                                                      | Conflating final PRD status with permission to build.                                                                      |
| 13  | Phase 1      | Require runtime authorization on every AI/tool/order-like action                                    | Mechanical               | Completeness                        | UI metadata cannot enforce read-only or PAPER; negative side-effect evidence must come from the runtime boundary.                                                              | Prompt-only or disabled-control enforcement.                                                                               |
| 14  | Phase 1      | Use capability-scoped disable/revoke/rollback                                                       | Taste                    | Pragmatic                           | Limits blast radius while the full-product claim remains blocked by global parity.                                                                                             | Whole-product rollback for an isolated non-migration capability failure.                                                   |
| 15  | Phase 1      | Preserve native primary and reject a dual-master compatibility shell                                | Mechanical               | DRY + explicit over clever          | A second shell duplicates state, auth, routing and evidence authority.                                                                                                         | Long-lived embedded upstream runtime.                                                                                      |
| 16  | Phase 1      | Confirm all eight premises as written; preserve full-breadth absorption                             | Human Premise            | User decision D1=A                  | The user explicitly confirmed P1-P8 and preserved the original full-breadth product direction. CEO risks and evidence recommendations remain review inputs, not scope changes. | Six CEO User Challenges requesting split/narrow/rename/additional scope gates were rejected for scope change at this gate. |
| 17  | Phase 2      | Treat fresh ready foundation receipts as current authority                                          | Mechanical               | Explicit over clever                | Direct DESIGN, MOTION and aggregate checkers report ready; the older blocked audit is historical evidence.                                                                     | Treating generation-time absence as current state.                                                                         |
| 18  | Phase 2      | Adopt Dense Evidence Cockpit as the design direction                                                | Taste                    | Explicit over clever + completeness | It preserves Operate-mode density, full breadth, native identity, truth hierarchy and one authority.                                                                           | Generic dashboard, upstream page skin, or spacious card launcher.                                                          |
| 19  | Phase 2      | Adopt minimal operational motion with `reveal.trim-line` only for verified determinate progress     | Taste                    | Explicit over clever                | Motion explains state without manufacturing liveness, delaying content or weakening reduced motion.                                                                            | Decorative motion, tick animation, perpetual loaders, or web animation runtime.                                            |
| 20  | Phase 2      | Route all 44 component capabilities to project-owned GPUI contracts                                 | Mechanical               | DRY                                 | Repaired routing resolves 17 governed + 27 extension capabilities with 0 adoption-required routes.                                                                             | Importing React/Astryx/other web providers into GPUI.                                                                      |
| 21  | Phase 2      | Preserve component verification as blocked                                                          | Mechanical               | Completeness                        | 17 governed capabilities still lack all 27 required interaction evidence checks; ownership is not conformance.                                                                 | Claiming readiness from names, source, or screenshots.                                                                     |
| 22  | Phase 2      | Make MKT/DESK/LAB persistent; Mission Control/Launchpad entry or Saved Workspace views              | Mechanical               | Explicit over clever                | One shell hierarchy prevents competing permanent navigation roots while retaining full breadth.                                                                                | Parallel page-only homes or equal-weight launchers.                                                                        |
| 23  | Phase 2      | Bind all surfaces to one hierarchy, state, shortcut, focus, grid, dialog and provenance vocabulary  | Mechanical               | Completeness                        | Shared visual language must be an observable behavior contract.                                                                                                                | Per-page interaction systems.                                                                                              |
| 24  | Phase 2      | Use Windows operational adaptation and require measured minimum-window/scaling evidence             | Mechanical               | Completeness                        | Windows-first is confirmed; no mobile primary client or unmeasured minimum is invented.                                                                                        | Inferring responsive success from upstream mobile or raster dimensions.                                                    |
| 25  | Phase 2      | Use Windows UI Automation with Narrator as the baseline native smoke path                           | Mechanical               | Pragmatic + completeness            | Names a reproducible built-in assistive-technology target without treating DOM ARIA as GPUI proof.                                                                             | Unnamed “assistive-tech smoke.”                                                                                            |
| 26  | Phase 2      | Scope status to the smallest affected panel/result; global only for global impact                   | Mechanical               | Explicit over clever                | Prevents contradictory global LIVE/fixture labels and banner fatigue.                                                                                                          | Duplicated or shell-wide status for local faults.                                                                          |
| 27  | Phase 2      | Preserve last valid content during refresh with localized Updating state                            | Mechanical               | Completeness                        | Prevents blank-shell resets and preserves focus, viewport, draft and context.                                                                                                  | Generic skeleton cards or full-surface clearing.                                                                           |
| 28  | Phase 2      | Standardize long-task lifecycle and immutable attempt evidence                                      | Mechanical               | Completeness                        | QUEUED/RUNNING/terminal states need run id, progress/phase, cancel, retry/resume and linked attempts.                                                                          | Overwriting prior results or fake progress.                                                                                |
| 29  | Phase 2      | Separate local-single-user from later team permission UX                                            | Mechanical               | Explicit over clever                | Avoids fake login/RBAC while keeping denied actions honest in team mode.                                                                                                       | Empty-as-denied or placeholder account theater.                                                                            |
| 30  | Phase 2      | Specify object-level save/conflict/migration/rollback semantics                                     | Mechanical               | Completeness                        | Saved Views and Research Artifacts must state captured context and exclude secrets/execution authority.                                                                        | Generic success toast or ambiguous “Save.”                                                                                 |
| 31  | Phase 2      | Standardize PAPER verdict as `REJECTED` with exact no-side-effect consequence                       | Mechanical               | Completeness                        | Preserves D1's PAPER premise without implying fills or success.                                                                                                                | ARMED/success styling or stale verdict reuse.                                                                              |
| 32  | Phase 2      | Omit/block derived values with missing required inputs                                              | Mechanical               | Completeness                        | PARTIAL/UNAVAILABLE must name missing dependencies and never fill zero/default.                                                                                                | Plausible but false completeness.                                                                                          |
| 33  | Phase 2      | Make AI context an editable pre-submit read-only scope                                              | Mechanical               | Completeness                        | Users see symbol/filter/artifact/tool/provider/data boundary; saving remains a separate action.                                                                                | Hidden context expansion or write-class theater.                                                                           |
| 34  | Phase 2      | Keep TEST/TRIGGERED/DELIVERED/PARTIAL/FAILED/SUPPRESSED alert states distinct                       | Mechanical               | Completeness                        | Test, trigger and delivery are different user outcomes.                                                                                                                        | Generic success or duplicated reconnection alerts.                                                                         |
| 35  | Phase 2      | Show first-release plugins/scripts as explicitly UNAVAILABLE                                        | Mechanical               | Explicit over clever                | Full target is preserved without fabricating a marketplace or install path.                                                                                                    | Empty marketplace or disabled install affordance.                                                                          |
| 36  | Phase 2      | Distinguish Ops unknown/not-integrated/no-history from healthy/empty                                | Mechanical               | Completeness                        | Last-known health is stale and dashboard failure needs an alternate diagnostic route.                                                                                          | Sample values or false healthy state.                                                                                      |
| 37  | Phase 2      | Reserve success for requested durable transitions                                                   | Mechanical               | Explicit over clever                | Data arrival, AI output, query results and RiskGate rejection keep exact domain states.                                                                                        | Generic green success toasts.                                                                                              |
| 38  | Phase 2      | Use compact status + source + as-of/fallback with one-action provenance detail                      | Mechanical               | Pragmatic                           | Keeps full lineage usable at terminal density.                                                                                                                                 | Hidden provenance or repeated verbose chrome.                                                                              |
| 39  | Phase 2      | Require text plus stable geometry and structured alternatives for visual data                       | Mechanical               | Completeness                        | Color, icons, hover and motion cannot carry state alone.                                                                                                                       | Color-only status or inaccessible charts.                                                                                  |
| 40  | Phase 2      | Remove ordinary product paths that suggest PAPER is ARMED                                           | Mechanical               | Completeness                        | D1 confirms reject-only PAPER; product UI cannot imply execution readiness.                                                                                                    | User-facing ARMED toggles or simulated fills.                                                                              |
| 41  | Phase 2      | Preserve reference evidence as contract-valid but blocked                                           | Mechanical               | Explicit over clever                | Approval, graybox and reconciliation are missing; no browser/native comparison exists.                                                                                         | Any verified/exact/complete visual claim.                                                                                  |
| 42  | Phase 2      | Treat reconciled synthesis state as needs-review, not implementation-ready                          | Mechanical               | Explicit over clever                | Current state is `needs-review / stage-3-design-spec`; `ready-to-implement` is synthesis-terminal only and implementation has not started.                                     | Reading the manifest label as permission to implement.                                                                     |
| 43  | Phase 3      | Accept full-breadth scope as-is                                                                     | Mechanical               | User decision D1=A                  | Engineering hardens the complete target; no capability family is cut.                                                                                                          | Reopening CEO scope reduction.                                                                                             |
| 44  | Phase 3      | Keep six-crate architecture and add a single WorkspaceRuntime/Reconciler                            | Taste                    | Explicit over clever                | Current crate ownership is sound; one reconciler closes state→Dock/subscription lifecycle without a second shell.                                                              | More global Shell callbacks or a new runtime.                                                                              |
| 45  | Phase 3      | Add immutable source-record ledger and namespaced authority references                              | Mechanical               | Completeness                        | Logical rows and unqualified FRs cannot prove full breadth or prevent cross-namespace evidence attachment.                                                                     | Directory-level coverage as completeness proof.                                                                            |
| 46  | Phase 3      | Replace cross-axis status aliases with orthogonal typed state machines and total projections        | Taste                    | Explicit over clever                | Data, task, capability, safety and delivery states coexist and must not be collapsed by lossy enums.                                                                           | Adding more ad-hoc status strings/converters.                                                                              |
| 47  | Phase 3      | Keep VBT as a supervised external compute seam                                                      | Taste                    | Pragmatic                           | OpenSpec already isolates compute; typed provenance, quotas, jobs and packaging are simpler than porting vectorbt into Rust.                                                   | In-process Python or premature quant-engine rewrite.                                                                       |
| 48  | Phase 3      | Fail closed on synthetic/unknown VBT source; never mark it LIVE                                     | Mechanical               | Completeness                        | Rust currently labels synthetic backtest/sweep results Live, violating the product invariant.                                                                                  | UI-only relabeling.                                                                                                        |
| 49  | Phase 3      | Thread request-scoped VBT provenance; remove process-global source state                            | Mechanical               | Explicit over clever                | FastAPI concurrent requests can cross-label results through `_last_data_source`.                                                                                               | Global mutable request metadata.                                                                                           |
| 50  | Phase 3      | Bound and queue cold compute with cancellation, quotas and finite validation                        | Mechanical               | Completeness                        | Bars/cache/parameters and 400 sequential sweeps can outlive client timeouts and starve the service.                                                                            | Synchronous unbounded request workers.                                                                                     |
| 51  | Phase 3      | Make Workspace persistence transactional and warning-bearing                                        | Mechanical               | Completeness                        | Direct Drop-time writes and silent default fallback can turn corruption into invisible data loss.                                                                              | Direct overwrite plus stderr-only failure.                                                                                 |
| 52  | Phase 3      | Round-trip unknown/future workspace records as opaque blocked entries                               | Mechanical               | Completeness                        | Current migration reports then drops unknown panels and related layout.                                                                                                        | Destructive downlevel save.                                                                                                |
| 53  | Phase 3      | Seal RiskGate around immutable bound intent envelopes and effect ports                              | Mechanical               | Completeness                        | Prefix tokens and prebuilt verdict inputs do not prove atomic zero effects or future identity binding.                                                                         | Return-value-only safety boundary.                                                                                         |
| 54  | Phase 3      | Compile reject-only PAPER without ordinary unlock/ARMED/Allowed paths                               | Mechanical               | Completeness                        | D1 fixes zero real and simulated effects; dormant affordances invite accidental wiring and mislead users.                                                                      | Keeping dead execution semantics in the release namespace.                                                                 |
| 55  | Phase 3      | Use bounded channels, coalescing, latest-sequence rejection and explicit subscriber disposal        | Mechanical               | Completeness                        | Synchronous callback fan-out has no backpressure or lifecycle contract.                                                                                                        | Unbounded callback vectors and per-panel queues.                                                                           |
| 56  | Phase 3      | Mount Workspace containers/instances through the registry instead of five literal kinds             | Mechanical               | DRY                                 | Default state seeds 14 panels while Shell mounts five first instances and ignores persisted composition.                                                                       | More hard-coded lane arrays.                                                                                               |
| 57  | Phase 3      | Introduce typed command execution outcomes                                                          | Mechanical               | Explicit over clever                | `submit_command` mutates only bare symbols while other accepted intents remain feedback text.                                                                                  | “COMMAND ACCEPTED” without effect/status ownership.                                                                        |
| 58  | Phase 3      | Default-deny generic Web embed and admit only signed exact-origin exceptions                        | Mechanical               | Completeness                        | Current legacy panel accepts arbitrary URLs with scripts/same-origin/popups, contradicting FR-44.                                                                              | CORS/sandbox string as authorization.                                                                                      |
| 59  | Phase 3      | Extend the sole visual authority validator to verify hashes, dimensions, comparisons and thresholds | Mechanical               | Completeness                        | Current validator checks paths/status but never computes declared native comparison thresholds.                                                                                | A fourth evidence checklist or manual sign-off.                                                                            |
| 60  | Phase 3      | Define reproducible Windows packaging/signing/update/rollback and package the VBT dependency        | Mechanical               | Completeness                        | No installer/signing pipeline exists and vectorbtpro resolves outside the repo.                                                                                                | “Signed artifact” as an unowned release step.                                                                              |
| 61  | Phase 3      | Treat every identified coverage gap as required, not deferred                                       | Mechanical               | Completeness                        | 42/42 panels, 18/18 behaviors, 27/27 component checks and critical fault paths remain pending.                                                                                 | Happy-path-only implementation.                                                                                            |
| 62  | Phase 3      | Reconcile the external CEO plan to canonical D1=A                                                   | Mechanical               | Explicit over clever                | The external CEO plan still shows ACTIVE conditional scope and UC-1..4 pending despite the canonical decision.                                                                 | Treating stale gstack prose as authority.                                                                                  |
| 63  | Phase 3      | Create no TODOS.md entries this phase                                                               | Mechanical               | Completeness                        | Every discovered item is either a fixed gate blocker or required blast-radius work; none is an honest follow-up.                                                               | Hiding release blockers in a backlog.                                                                                      |
| 64  | Phase 3      | Test capability/source ledger and namespace integrity                                               | Mechanical test decision | Completeness                        | Zero unmapped/multiply-owned paths and qualified FR refs are required for truthful authority aggregation.                                                                      | Schema smoke only.                                                                                                         |
| 65  | Phase 3      | Property/fault-test migration and transactional persistence                                         | Mechanical test decision | Completeness                        | v0/v1/v2/invalid/future, torn write, disk-full, lock, backup and downgrade branches are uncovered.                                                                             | Current invalid→default assertion.                                                                                         |
| 66  | Phase 3      | Exhaustively test status algebra and projections                                                    | Mechanical test decision | Completeness                        | DataMode/RenderStatus/QuantDataState mappings omit or collapse states.                                                                                                         | Selected label unit tests.                                                                                                 |
| 67  | Phase 3      | Contract-test market providers, fallback freshness and transport failures                           | Mechanical test decision | Completeness                        | Fallback, transport, market_api and modes have no direct tests.                                                                                                                | Parser happy paths only.                                                                                                   |
| 68  | Phase 3      | Concurrency/fault-test VBT service and Rust client                                                  | Mechanical test decision | Completeness                        | Synthetic/live, global provenance, cache bounds, limits, cancellation, NaN/Inf and provider failures are uncovered.                                                            | Fixture existence without consumption.                                                                                     |
| 69  | Phase 3      | Effect-observe every RiskGate/AI/plugin/WebView denial                                              | Mechanical test decision | Completeness                        | An empty verdict field does not prove zero network/filesystem/persistence/IPC side effects.                                                                                    | Return-value-only assertions.                                                                                              |
| 70  | Phase 3      | Integration-test WorkspaceRuntime/Dock/GO/link/subscription reconciliation                          | Mechanical test decision | Completeness                        | Domain state changes currently do not update mounted views.                                                                                                                    | Registry cardinality tests.                                                                                                |
| 71  | Phase 3      | Test all 42 PanelSpec dispatch/forms and Pending→Unavailable behavior                               | Mechanical test decision | Completeness                        | Five mounts and selected dispatch cases cannot cover full breadth.                                                                                                             | Claiming known Pending as an empty success.                                                                                |
| 72  | Phase 3      | Test table virtualization, no-copy interaction and short DOM snapshots                              | Mechanical test decision | Completeness                        | Table lane has no tests and DOM pads missing levels with invented price rows.                                                                                                  | Render/smoke coverage only.                                                                                                |
| 73  | Phase 3      | Benchmark native hot fan-out, buffers and nine-chart workload                                       | Mechanical test decision | Completeness                        | Legacy Node soaks and bounded capacities do not prove 16.7ms/250ms native budgets or allocations.                                                                              | Static capacity assertions.                                                                                                |
| 74  | Phase 3      | Close all 27 component checks plus native extension verification                                    | Mechanical test decision | Completeness                        | Project-owned routing is not keyboard/focus/state/accessibility conformance.                                                                                                   | Screenshots/source as interaction evidence.                                                                                |
| 75  | Phase 3      | Verify canonical native visual authority end to end                                                 | Mechanical test decision | Completeness                        | Approval/graybox/light/TV/native report and threshold computation remain missing.                                                                                              | Existence-only validator.                                                                                                  |
| 76  | Phase 3      | Verify Windows UIA/Narrator/focus/contrast/scale/DPI/reduced motion                                 | Mechanical test decision | Completeness                        | Design contracts have no native receipts.                                                                                                                                      | DOM ARIA or raster inference.                                                                                              |
| 77  | Phase 3      | Security-fuzz browser, provider, import/export and local service boundaries                         | Mechanical test decision | Completeness                        | Redirects, protocols, popups, host messages, paths, quotas and auth must fail closed.                                                                                          | Unit-only URL normalization.                                                                                               |
| 78  | Phase 3      | Test installer, clean machine, upgrade, rollback and old/new artifact compatibility                 | Mechanical test decision | Completeness                        | Deployment is not reproducible and rollback may strand newer state.                                                                                                            | Build-only release gate.                                                                                                   |
| 79  | Phase 3      | E2E-test all ten journey families and interruption/recovery branches                                | Mechanical test decision | Completeness                        | Full breadth requires real flows across 3+ components/services, not isolated crates.                                                                                           | Legacy oracle counts as native proof.                                                                                      |
| 80  | Phase 3      | Add AI quality/safety evals before any AI surface enables                                           | Mechanical test decision | Completeness                        | Read-only authorization, source citation, uncertainty, injection and bounded compute need evals plus deterministic security tests.                                             | Prompt snapshot or generic answer test.                                                                                    |
| 81  | Phase 3.5    | Infer primary persona as Windows-native quantitative product engineer                               | Mechanical               | Pragmatic                           | Cargo default, MSVC pin, GPUI target, VBT/provider seams and evidence duties define the actual maintainer.                                                                     | Next/v0 frontend developer as primary persona.                                                                             |
| 82  | Phase 3.5    | Use DX POLISH mode                                                                                  | Mechanical               | User instruction                    | Full scope is fixed; every existing developer touchpoint is hardened without product expansion.                                                                                | DX expansion or triage.                                                                                                    |
| 83  | Phase 3.5    | Define supported prepared-checkout TTHW <5m and separate first-machine bootstrap                    | Taste                    | Explicit over clever                | MSVC/Rust installation cannot honestly fit five minutes; a supported image can make clone→fixture deterministic.                                                               | Fabricated <5m clean-OS claim.                                                                                             |
| 84  | Phase 3.5    | Use one checked-in PowerShell DX front door                                                         | Taste                    | Pragmatic                           | Windows-first developers need doctor/bootstrap/up/test/evidence/debug/package while underlying commands remain visible.                                                        | Hidden orchestration or Node-first wrapper.                                                                                |
| 85  | Phase 3.5    | Deliver the magical moment as a deterministic Native fixture command                                | Taste                    | Explicit over clever                | Five honest linked GPUI views demonstrate the product without credentials or a hidden web sandbox.                                                                             | Browser playground as primary onboarding.                                                                                  |
| 86  | Phase 3.5    | Make root README Native-first and move Next/v0 to optional legacy evidence                          | Mechanical               | Explicit over clever                | Current README starts the wrong runtime and contradicts the product authority.                                                                                                 | Keeping two equal quickstarts.                                                                                             |
| 87  | Phase 3.5    | Standardize optional legacy web work on locked pnpm only                                            | Mechanical               | Pragmatic                           | Workspace protocol and pnpm lock make npm/yarn alternatives misleading.                                                                                                        | Three package-manager choices.                                                                                             |
| 88  | Phase 3.5    | Add Native CLI help/version/doctor/fixture/safe/debug escape hatches                                | Mechanical               | Completeness                        | Current binary has no arguments, discovery or diagnostics; safe overrides remain hidden.                                                                                       | Environment-variable archaeology.                                                                                          |
| 89  | Phase 3.5    | Version service APIs and use explicit product/domain nouns                                          | Taste                    | Explicit over clever                | `/aquote`, `/atrade`, `/amarket` and unversioned VBT routes are not guessable or governable.                                                                                   | More abbreviations and raw HTTP fallbacks.                                                                                 |
| 90  | Phase 3.5    | Standardize structured problem+cause+fix+docs+correlation errors                                    | Mechanical               | Completeness                        | Current Debug/plain-detail/stderr errors cannot guide or correlate recovery.                                                                                                   | Raw exception strings.                                                                                                     |
| 91  | Phase 3.5    | Create one Native developer-doc spine with copy-paste commands and expected output                  | Mechanical               | Completeness                        | Existing planning/UX docs are rich but not a findable setup/API/test/debug/release path.                                                                                       | More disconnected artifacts.                                                                                               |
| 92  | Phase 3.5    | Keep no-license fixture mode complete; require explicit managed VBT/provider entitlement channel    | Taste                    | Pragmatic                           | External proprietary/sibling paths cannot be a hidden clean-checkout prerequisite.                                                                                             | Redistributing or assuming ambient licensed assets.                                                                        |
| 93  | Phase 3.5    | Document TDX and TV as optional exact dependencies with doctor checks                               | Mechanical               | Completeness                        | TDX defaults to an undocumented local service and TV silently skips a missing sibling vendor.                                                                                  | Silent degraded developer setup.                                                                                           |
| 94  | Phase 3.5    | Add one fail-closed verification/evidence command                                                   | Mechanical               | Completeness                        | Cargo/Vitest/VBT/component/visual/accessibility/release checks are fragmented and ordinary tests are not authority verdicts.                                                   | A parallel checklist or npm-test-only signal.                                                                              |
| 95  | Phase 3.5    | Add structured cross-process logging and a redacted support bundle                                  | Mechanical               | Completeness                        | Native/VBT/provider diagnostics are uncorrelated stderr/print/no-op telemetry.                                                                                                 | Log scraping without run/context IDs.                                                                                      |
| 96  | Phase 3.5    | Publish release manifest, compatibility/deprecation policy and migration/rollback workflow          | Mechanical               | Completeness                        | Locks/migrations exist but no signed package/version/channel/upgrade or rollback developer path exists.                                                                        | Surprise breaking changes.                                                                                                 |
| 97  | Phase 3.5    | Preserve only safe escape hatches                                                                   | Mechanical               | Completeness                        | Fixture/offline/state-dir/cache/log/provider overrides aid development; none may bypass PAPER/AI/provenance/authority.                                                         | Execution/safety bypass flags.                                                                                             |
| 98  | Phase 3.5    | Treat ecosystem as internal contributor health until an approved plugin SDK exists                  | Mechanical               | Pragmatic                           | Repository is UNLICENSED and plugin loading is blocked; public community theater would be false.                                                                               | Premature public marketplace/community claims.                                                                             |
| 99  | Phase 3.5    | Instrument TTHW, setup failures, build/test latency, error codes and release drills                 | Mechanical               | Completeness                        | No current feedback loop can measure whether DX improves.                                                                                                                      | Anecdotal onboarding.                                                                                                      |
| 100 | Phase 3.5    | Reconcile stale README/package/VBT/CEO metadata to canonical authority                              | Mechanical               | Explicit over clever                | Stale Next/v0, material-web-starter, placeholder VBT description and ACTIVE CEO rows misdirect tools and humans.                                                               | Leaving contradictions as tribal knowledge.                                                                                |
| 101 | Phase 3.5    | Preserve Native GPUI as the only primary developer path                                             | Mechanical               | User decision D1=A                  | Faster web onboarding cannot justify a hidden second runtime.                                                                                                                  | Browser fallback for Native DX gaps.                                                                                       |
| 102 | Phase 3.5    | Create no new TODOs.md item                                                                         | Mechanical               | Completeness                        | All DX gaps are implementation-gate work; plugin-author SDK remains blocked within full-breadth plan, not an unrelated follow-up.                                              | Deferring blockers to backlog.                                                                                             |
| 103 | Phase 4 prep | Repair task artifact commit metadata to exact last-five commit SHA                                  | Mechanical               | Explicit over clever                | All four JSONLs stored a short SHA and would be excluded by the exact aggregator; the full reviewed commit is in the current window.                                           | Silently omitting every phase or weakening the filter.                                                                     |
| 104 | Phase 4 prep | Keep final approval separate from implementation authorization                                      | Mechanical               | Completeness                        | Human approval accepts the reviewed plan and taste recommendations; `implementation_gate` remains pending until evidence blockers close.                                       | Treating review approval as permission to implement or ship.                                                               |

## Phase 1 — CEO Review (Strategy & Scope)

### 0A. Premise Challenge

| Premise                                                                                               | Evaluation                                                                                                                                                                                                                                                                             | Stakes                                                                                                             | CEO recommendation                                                                                                                         |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| P1. Full upstream product-capability breadth is the right target                                      | **Unconfirmed.** Source breadth is proven, but demand for every workflow is not. The PRD correctly refuses to treat paths as capabilities, yet still assumes complete observed breadth belongs in the long-term product.                                                               | Wrong acceptance creates a multi-year inventory program that can crowd out the few journeys users actually repeat. | Accept only as a discovery/decision boundary; require disposition for every observed capability, not implementation of every retained one. |
| P2. KATANAview's native kernel is the right host                                                      | **Strongly supported.** `katana-domain` already owns PanelSpec/PanelInstance, link groups, GO routing, replay and PAPER policy; `katana-panels` consumes those contracts without owning workspace or RiskGate state.                                                                   | Reversing this creates a second shell and divergent safety semantics.                                              | Accept.                                                                                                                                    |
| P3. Capability completeness can be measured without code parity                                       | **Supported if the inventory is deterministic.** The PRD defines layered records and A/A/R/R, but the implementation gate still needs a frozen source snapshot, stable IDs, duplicate rules and blocked exit criteria.                                                                 | Two teams can claim “complete” from different inventories.                                                         | Accept with the executable inventory-integrity addition.                                                                                   |
| P4. One panel/behavior/visual release authority scales to the larger product                          | **Plausible but not yet proven.** The authority model is right; the crosswalk cardinality and revocation semantics are not implemented.                                                                                                                                                | A capability can be “covered” on paper while required behavior or evidence is orphaned.                            | Accept with referential-integrity and fail-closed wave-gate checks.                                                                        |
| P5. PAPER reject-only, no false LIVE, AI read-only and provenance remain invariant across all domains | **Correct and non-negotiable.** Existing code supports the direction, but `crates/katana-data/src/vbt_api.rs` currently constructs `DataMode::Live` for VBT records even when `data_source` defaults to `synthetic`; that is an implementation hazard, not proof the premise is false. | A false LIVE or hidden side effect destroys user trust and release safety.                                         | Accept; require a central honesty probe before any new slice enables.                                                                      |
| P6. Waves preserve full scope while making delivery finite                                            | **Incomplete.** Waves classify breadth but no first vertical slice is selected and no finite closure budget is frozen.                                                                                                                                                                 | “Everything later” becomes a permanent pending backlog with no user outcome shipped.                               | Revise: each wave must be decomposed into evidence-closed vertical slices, starting with one named journey.                                |
| P7. Windows-first is the correct initial platform                                                     | **Reasonable but human-dependent.** It matches the GPUI/native baseline and current NFR language; market/distribution evidence is not present.                                                                                                                                         | Wrong platform focus constrains adoption and makes later portability expensive.                                    | Accept for first release, explicitly not as a permanent platform conclusion.                                                               |
| P8. Users prefer one dense native research workstation over a faithful upstream clone                 | **Strategically coherent, demand unproven.** The product identity is clear, but no user-frequency, willingness-to-switch, or workflow-priority evidence appears in the record.                                                                                                         | The team may build a coherent product nobody chooses over existing tools.                                          | Confirm the product thesis, then validate the first paid/repeated wedge separately.                                                        |

**Premise result:** P2 and P5 are structural invariants with repository support. P3/P4/P6 require added closure mechanics. P1/P7/P8 require human product judgment and cannot be auto-decided.

### 0B. What Already Exists — Code Leverage Map

| Sub-problem                                   | Existing KATANAview leverage                                                                                                                                                                   | CEO implication                                                                                  |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Panel identity, registration and multiplicity | `crates/katana-domain/src/lib.rs` defines open `PanelType`, `PanelSpec`, `PanelInstance`; `crates/katana-panels/src/lib.rs` exposes 42 canonical specs and a single `PanelHost` dispatch seam. | Extend the registry and contracts; do not create page-level product identity.                    |
| Symbol linking and global entry               | `katana-domain` owns `LinkGroup`, A/B/C/D, `route_global_entry_symbol`, and instance-symbol resolution.                                                                                        | Every migrated surface consumes the same routing; no local page store may reinterpret GO.        |
| Workspace persistence and rescue              | `crates/katana-app/src/lib.rs` has versioned `WorkspaceStore` and `migrate_persisted_workspaces`, falling back to recoverable/default workspaces rather than failing startup.                  | Generalize the migration corpus; do not build a second persistence path.                         |
| Data mode/provenance                          | `crates/katana-data/src/lib.rs`, `modes.rs`, `records.rs`, and `fallback.rs` already model DataStatus, deterministic fixture/replay, fallback and explicit error/empty results.                | Reuse one status vocabulary and add invariant probes, not per-feature badges.                    |
| Market/provider boundary                      | `crates/katana-data/src/market_api.rs` and `transport.rs` provide typed envelopes and transport seams.                                                                                         | New providers fit typed data contracts; provider payloads never become product authority.        |
| Native view composition                       | `crates/katana-panels/src/{market_panels,orderflow_panels,table_panels,quant_panels}.rs` already separate view state, domain intents and status rendering.                                     | Build vertical slices in these boundaries rather than porting React pages.                       |
| PAPER/RiskGate                                | `katana-domain` owns order intents, lock state and `evaluate_intent`; market/quant panels emit requests/intents and explicitly avoid side effects.                                             | Keep every order-like control above the same reject-only boundary.                               |
| Render state/viewport                         | `crates/katana-render/src/lib.rs` preserves plot viewport as render state across updates.                                                                                                      | Reuse for chart/replay/high-frequency panels; incremental data must not reset interaction state. |
| VBT seam                                      | `crates/katana-data/src/vbt_api.rs` plus quant panels already carry backtest records, provenance and typed error states.                                                                       | Adapt the seam, but fix synthetic/LIVE classification before treating it as reusable evidence.   |
| Existing evidence fixture                     | `crates/katana-app/fixtures/golden-slice-coverage.json` names shell layers, layout, fixture counts and forbidden placeholders.                                                                 | Expand the same evidence discipline; do not infer parity from fixture mounting.                  |

### 0C. Dream-State Map

```text
CURRENT
Five fixture-mounted native views
42/42 panel evidence pending
18/18 behavior evidence pending
Strong kernel contracts, narrow delivered breadth
        |
        v
THIS PLAN
Deterministic capability census and A/A/R/R dispositions
Evidence-gated native vertical slices
One workspace, provenance, PAPER/AI boundary and release authority
        |
        v
12-MONTH IDEAL
Every retained capability is discoverable through one native shell
Every enabled slice has behavior/data/failure/security/visual evidence
New capabilities plug into stable domain/data/evidence contracts
Slices can be disabled or rolled back without state or provenance loss
No false LIVE, hidden side effects, dual runtime or second pass authority
```

**Dream-state delta:** the plan establishes the correct identity and authority model, but it stops short of choosing the first repeated user wedge, freezing the per-slice closure contract, and proving that the authority graph remains operable at full breadth. Those are the three deltas between an ambitious inventory and a compounding product platform.

### 0C-bis. Implementation Alternatives

| Approach                                                   | Summary                                                                                                                                      |                    Effort |   Risk | Pros                                                                                               | Cons                                                                                               | Reuses                                                                         |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------: | -----: | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A. Inventory-first minimum                                 | Freeze all capability records and expose named routes/statuses before deep implementation.                                                   |                         M | Medium | Smallest first diff; makes omissions visible; supports prioritization.                             | Easy to mistake named coverage for product value; placeholders can fossilize; no complete journey. | PRD FR-41, panel registry, evidence manifests.                                 |
| B. Evidence-gated native vertical slices **(recommended)** | Freeze inventory/authority integrity, then deliver one complete user journey per finite slice with data, state, rescue, safety and evidence. | XL overall, S/M per slice | Medium | Ships usable outcomes; preserves one kernel; makes progress measurable; supports disable/rollback. | Requires ruthless slice selection and authority ownership; broad target remains long.              | Domain/data/panel/render crates, WorkspaceStore, RiskGate, existing manifests. |
| C. Upstream compatibility shell                            | Embed/proxy the React/FastAPI product and gradually replace screens.                                                                         |  L initially, XL lifetime |   High | Fast visual breadth; upstream behavior remains available during transition.                        | Dual shell/state/auth/runtime; browser dependency; second authority; migration never ends.         | Upstream runtime, limited KATANA WebView seams.                                |

Recommendation: **B**. It is the only approach that combines completeness with the fixed product identity. A is a prerequisite inside B, not a releasable endpoint. C is rejected except for explicitly allowlisted, typed, read-only external seams.

### 0D. SELECTIVE EXPANSION Analysis

**Complexity check:** this program will touch far more than eight files and introduce multiple services. That is acceptable only at program level. Every implementation story must remain a finite vertical slice with one observable journey, one owner, explicit affected contracts, and a bounded evidence packet. A “wave” is too large to be a unit of implementation or acceptance.

**Minimum complete start:** (1) frozen source snapshot and deterministic Capability Inventory, (2) authority referential-integrity check, (3) one selected user journey, (4) central DataStatus honesty probe, (5) migration corpus, and (6) per-slice enable/disable/rollback contract. Anything less cannot honestly unlock `implementation_gate`.

**Selective expansion decisions:**

| Candidate                                    | Felt outcome                                                                                                      | Decision   | Why                                                                                          |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------- |
| Executable capability→authority graph        | A reviewer can answer “what evidence closes this capability?” without reconciling three spreadsheets.             | **Accept** | Direct FR-41 blast radius; no new authority.                                                 |
| Per-slice evidence packet and closure budget | Teams know exactly when a journey is done and cannot hide unbounded pending work inside a wave.                   | **Accept** | Converts the program into shippable units.                                                   |
| Central honesty invariant probe              | Any fixture/replay/synthetic/stale record that tries to become LIVE fails before users see it.                    | **Accept** | Reuses DataStatus and protects the product identity.                                         |
| Durable-artifact migration corpus            | Workspace and research state survive every capability wave and rollback without feature-specific migration drift. | **Accept** | Directly supports existing persistence promises.                                             |
| Embedded upstream compatibility shell        | Users see broad feature coverage quickly.                                                                         | **Reject** | The speed is deceptive; it creates the forbidden second product and authority.               |
| First-release plugin/script loading          | Power users extend analysis immediately.                                                                          | **Defer**  | Outside safe blast radius until sandbox, signing, permission and revocation ownership exist. |
| First-release non-Windows support            | Broader distribution.                                                                                             | **Defer**  | Requires a separate platform/NFR/evidence baseline.                                          |

### 0E. Temporal Interrogation

| Time                   | Human-team decision now | CC+gstack equivalent | Required answer before implementation                                                                                                       |
| ---------------------- | ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Hour 1, foundations    | 1-2 hours               | 5-10 minutes         | Frozen source snapshot, stable capability IDs, duplicate/compound rules, authority ID namespaces, first vertical journey.                   |
| Hours 2-3, core logic  | 2 hours                 | 10-20 minutes        | Hot kd-feed versus cold research ownership, typed service/WebView boundaries, capability authorization classes, artifact persistence owner. |
| Hours 4-5, integration | 2 hours                 | 10-20 minutes        | Error propagation, rescue behavior, disable/revoke/rollback state machine, migration compatibility, source-status transition rules.         |
| Hour 6+, polish/tests  | 2+ hours                | 10-20 minutes        | Windows hardware/workload, accessibility target, visual thresholds, soak duration, release signers, evidence retention.                     |

Decisions not safe to defer: the first vertical slice, capability/authority owners, provider legality, artifact retention, hot/cold boundary, and performance baseline. They already appear as residual approvals; `implementation_gate` must remain pending until the relevant subset closes.

### 0F. Mode Confirmation

**SELECTIVE EXPANSION** is confirmed for this review. The PRD's full target remains the baseline. Only four blast-radius closure mechanics are added. No user-visible product family is silently added or removed. The implementation approach remains evidence-gated native vertical slices.

## CEO Deep Review — Sections 1-11

### Section 1: Architecture Review

The product boundary is directionally sound: `katana-domain` owns observable state transitions and safety; `katana-data` owns typed data/provenance; `katana-panels` owns GPUI-facing composition; `katana-render` owns stable render state; `katana-app` owns lifecycle and persistence. This is a deep native kernel, and the PRD correctly refuses a page-for-page port.

```text
User input / GO / panel events
             |
             v
       katana-app shell
       /      |       \
Workspace  command   persistence
   |          |          |
   +----------v----------+
              |
       katana-domain
PanelSpec / PanelInstance / LinkGroup / Replay / RiskGate
              |
      intents | contracts
              v
       katana-data <------ typed provider/service adapters
DataStatus / provenance / records / fallback / clocks
              |
              v
       katana-panels
native panel view-state + bounded intents
              |
              v
       katana-render + katana-theme
              |
              v
panel / behavior / visual evidence authority
```

Coupling risk sits at the capability crosswalk and release gate, not inside the current crates. The plan must prevent a new mega-registry from becoming a runtime god object. Keep inventory/authority validation build-time or release-time; runtime panels consume only typed contracts and feature state. Scaling risk is breadth and ownership, not one hot codepath.

### Section 2: Error & Rescue Map

The PRD names many failure states, but a release slice needs one normalized registry tying each failure to user-visible state, rescue, observability and evidence. The central rule is fail honest, preserve the last confirmed artifact where safe, never invent defaults, and never upgrade fixture/synthetic/replay to LIVE.

| Failure point                                    | Detection                                    | User-visible result                                                   | Rescue                                                            | Evidence/owner                         |
| ------------------------------------------------ | -------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------- |
| Provider unavailable/timeout/429                 | Typed transport error, deadline, status code | `STALE`, `PARTIAL`, `ERROR` or `UNAVAILABLE`; source/time visible     | Ordered fallback, cached last-good within freshness policy, retry | Behavior probe + data owner            |
| Provider returns malformed/unit-mismatched data  | Decode/schema/unit validation                | Field-level unknown or panel error, never plausible fabricated values | Reject record, retain last confirmed state, provider disable      | Contract test + provider owner         |
| Fixture/replay/synthetic labeled LIVE            | Honesty invariant over DataStatus/provenance | Capability disabled; explicit evidence failure                        | Correct mode at adapter; no UI-only relabel                       | Critical behavior gate + release owner |
| Workspace archive unreadable/old                 | Parse/version/migration result               | Warning plus recoverable workspace/default entry                      | Quarantine original, migrate known records, export diagnostics    | Migration corpus + persistence owner   |
| Saved artifact write fails                       | Transaction/file/storage error               | Save failed; current in-memory work remains; retry/export offered     | Retry, alternate export, no false success toast                   | Behavior + audit event                 |
| AI provider/tool failure                         | Deadline, authorization, tool status         | Partial/failed analysis with tool/source trace; no fact claim         | Retry provider, narrow scope, save only explicit user action      | AI eval + authorization audit          |
| AI/plugin attempts unauthorized mutation         | Runtime capability authorization             | Denied with reason; no state/trade/config effect                      | Revoke tool/plugin, preserve audit record                         | Critical security probe                |
| PAPER/order intent reaches transport             | RiskGate boundary assertion/audit            | Rejected intent receipt; position/cash unchanged                      | Re-lock, disable capability, incident gate                        | Critical invariant test                |
| Service/WebView violates allowlist/bridge schema | Manifest/network/typed bridge enforcement    | Surface blocked with reason                                           | Disable exception, use native fallback if defined                 | Security fuzz + signer                 |
| Background task stalls/duplicates                | Run ID, heartbeat, idempotency key           | Pending/failed state, no duplicate artifact                           | Cancel/retry/resume by run ID                                     | Task-state behavior probe              |
| Evidence reference missing/revoked               | Referential-integrity check                  | Slice remains Disabled or becomes Revoked                             | Repair evidence and re-sign gate                                  | Release authority                      |
| Migration/rollback loses compatibility           | Preflight corpus and rollback drill          | Release blocked; previous version retained                            | Restore backup, rollback binary/schema                            | Critical migration gate                |

### Section 3: Security & Threat Model

Attack surface expands through providers, external services, WebViews, AI tools, plugin/script proposals, persisted artifacts, exports, notifications and admin controls. The PRD names the right principles but needs enforceable identities: every actor, tenant/user, tool, provider, capability and artifact must have a scoped authority and audit subject.

Highest threats are SSRF/credential leakage in provider and notification adapters; WebView navigation/protocol/clipboard/host-bridge escape; prompt or tool injection causing AI mutation or secret/data exfiltration; plugin arbitrary code; path traversal in import/export; cross-user artifact access in later team mode; and RiskGate bypass through a new panel or service. Default deny is correct. Plugin/script and external MCP remain `Blocked`; no loading/listener path exists until sandbox, signing, capability permission, revocation and audit are independently approved.

Security evidence must prove negative side effects: cash, positions, orders, settings, governance, files, secrets and external messages remain unchanged after denied actions. A UI disabled state is not authorization. Runtime authorization re-runs on every AI/tool call and every order-like intent.

### Section 4: Data Flow & Interaction Edge Cases

```text
1. UI FLOW
input -> shell focus/command precedence -> domain intent
      -> panel instance/link group -> typed view state -> render
      -> visible status/provenance -> evidence capture

2. API/DATA FLOW
provider/service -> transport deadline/auth -> decode/schema/unit checks
      -> DataStatus + provenance -> fallback/freshness policy
      -> typed record -> panel state -> visible mode/source/time

3. BACKGROUND FLOW
schedule/user run -> authorized job + idempotent run_id
      -> bounded compute/provider calls -> progress/heartbeat
      -> immutable result + lineage -> explicit user persistence
      -> notification/audit

4. FAILURE FLOW
fault -> typed error at owning boundary -> normalized failure class
      -> safe retained state or empty/error -> actionable rescue
      -> structured audit/evidence -> retry/disable/revoke/rollback
```

Adversarial interaction cases include rapid GO changes while results arrive out of order; symbol changes during AI or backtest runs; panel close during a callback; theme/density change during capture; workspace switch during persistence; stale cache after provider failover; partial multi-panel updates with mismatched sequence; keyboard conflicts; repeated destructive intent; and rollback with newer saved records. Each slice must define cancellation, sequence ownership, stale-result rejection and focus restoration.

### Section 5: Code Quality Review

The existing crate separation is a strong reuse boundary. New capability families should not create second status enums, second panel registries, page-local link routing, feature-local RiskGates, provider-specific provenance badges, or independent persistence stores. Those are the likely DRY failures.

Naming must keep product nouns stable: capability record, panel spec, panel instance, journey, evidence reference, data status, run, artifact and wave/slice must not blur together. “Ready,” “covered,” “mounted,” and “passed” require separate machine states. Keep generated inventory and evidence crosswalks declarative; avoid a clever runtime abstraction that interprets arbitrary upstream page metadata.

### Section 6: Test Review

```text
NEW UX FLOWS
  inventory discovery -> capability route -> vertical journey -> save/restore
  GO/watchlist -> A group -> synchronized panels
  AI invoke -> tool trace -> explicit save
  order-like control -> RiskGate rejection receipt

NEW DATA FLOWS
  provider -> typed record -> DataStatus/provenance -> panel
  run -> bounded compute -> artifact lineage
  persistence -> migration -> rollback compatibility

NEW CODEPATHS
  capability crosswalk validation
  slice enable/revoke/rollback gate
  provider/service/WebView adapters
  artifact retention/export/delete

NEW BRANCHES
  FIXTURE/REPLAY/LIVE/STALE/PARTIAL/EMPTY/ERROR/UNAVAILABLE
  Adopt/Adapt/Replace/Reject/Blocked
  authorized/denied/expired/revoked
  evidence complete/missing/revoked
```

Coverage required: domain unit tests for state transitions and RiskGate; adapter contract tests for schema/unit/status; property tests for capability crosswalk referential integrity and migration round trips; deterministic fixture/replay tests; component/panel interaction tests for focus, sequence and cancellation; security tests for authorization, SSRF, path and bridge boundaries; behavior-matrix journeys; visual region comparisons; Windows performance/soak; rollback drills. No existing upstream test count substitutes for these.

### Section 7: Performance Review

The main risk is high-frequency fan-out across many linked panels, not traditional N+1 database queries. Bound every queue, history window, cache and artifact list. Coalesce updates by symbol/sequence, virtualize tables, retain viewport/config outside incoming data, and prohibit per-panel independent timers/providers for shared hot data.

Cold research, AI, risk and backtest tasks need bounded concurrency, cancellation, progress and separate budgets from kd-feed. Provider fallback must not amplify requests. Visual/evidence capture must run outside latency-critical render paths. NFR numbers remain hypotheses until Windows hardware, dataset, panel count, update rate and measurement method are frozen.

### Section 8: Observability & Debuggability Review

Every journey needs a correlation chain: workspace ID, panel instance ID, link group, symbol/universe, capability ID, run ID, provider/source, data mode, sequence/clock, user/tool authority and evidence IDs. Structured events record state transitions, not raw secrets or unrestricted prompts.

Operators need to distinguish user error, provider fault, stale cache, authorization denial, migration rescue, render lag and evidence-gate failure. The Ops/Data Quality surface may summarize those signals, but it cannot be the only way to observe its own outage. Health/log/export paths remain available when the dashboard fails.

### Section 9: Deployment & Rollout Review

Use fail-closed per-slice feature state:

```text
Disabled -> Evidence Complete -> Enabled
   ^              |                |
   | missing      | revoked        | incident
   +--------------+-----------> Revoked
                                  |
                                  v
                              Rolled Back
```

No migration may require a dual-master runtime. Preflight reads all durable artifacts against the compatibility corpus; backups precede mutation; old binaries must retain a defined read path or the release blocks. Canary cohorts are appropriate only after provider/legal/security and deterministic evidence close. Any false LIVE, unauthorized side effect, corrupt migration, authority regression or unapproved runtime triggers immediate disable/rollback.

### Section 10: Long-Term Trajectory Review

The good path dependency is a deep capability kernel where every new feature reuses domain, data, panel, artifact and evidence contracts. The bad path dependency is an ever-growing manifest that becomes the product itself. Prevent that by measuring repeated user journeys and enabled evidence-closed slices, not inventory size.

Six-month regret scenarios: the team spends months classifying breadth without shipping a wedge; generic panels make every upstream workflow technically present but emotionally flat; service exceptions accumulate into a hidden web backend; “temporary” fixture/synthetic data leaks into LIVE; and evidence matrices become manually inconsistent. The accepted closure mechanics directly address these risks, but demand validation and first-slice selection remain human decisions.

### Section 11: Design & UX Review

The information hierarchy should remain: task/workspace and market context first, current data mode/source/time and risk posture always visible, analysis detail second, evidence/lineage available without overwhelming the primary workflow. The PRD names loading/empty/error/partial/stale/unavailable states, keyboard/focus, themes and reduced motion; Design Phase must turn those into per-surface contracts.

The largest UX risk is “capability breadth as navigation.” Do not expose the inventory as a 100-item menu. Use user jobs, command routing, contextual transitions and saved workspaces. The independent design-pipeline evidence artifacts are reserved for Phase 2 and must be validated there; none informed this CEO conclusion.

## Error & Rescue Registry

The normalized registry in Section 2 is authoritative for CEO Phase 1. Every implementation slice must instantiate all applicable rows and may add domain-specific failures; it may not omit provider, persistence, authorization, evidence or rollback rescue.

## Failure Modes Registry

| ID    | Failure mode                                                       | Severity | Prevention                                                          | Release consequence                  |
| ----- | ------------------------------------------------------------------ | -------: | ------------------------------------------------------------------- | ------------------------------------ |
| FM-1  | Fixture/replay/synthetic shown as LIVE                             | Critical | Central DataStatus/provenance invariant and adapter tests           | Block/disable slice                  |
| FM-2  | PAPER or denied intent changes cash/position/order                 | Critical | Sole RiskGate boundary and negative side-effect assertions          | Roll back release                    |
| FM-3  | AI/plugin/tool performs undeclared mutation                        | Critical | Per-call runtime authorization, default deny, audit                 | Disable capability; incident review  |
| FM-4  | Capability lacks authority evidence or references revoked evidence | Critical | Referential-integrity and wave-gate validation                      | Disabled/Revoked                     |
| FM-5  | Workspace/artifact migration loses or hides data                   | Critical | Compatibility corpus, backup, round-trip and rollback drills        | Roll back release                    |
| FM-6  | Dual runtime/service becomes a second product authority            |     High | Native-primary manifest, typed exception boundaries, no dual master | Reject architecture                  |
| FM-7  | Broad inventory delays a complete user wedge                       |     High | First-slice decision and closure budget                             | Keep implementation gate pending     |
| FM-8  | Linked panels diverge by symbol/sequence/clock                     |     High | One kd-feed stream, sequence checks, stale-result rejection         | Block journey evidence               |
| FM-9  | Provider failover causes request amplification or unit mismatch    |     High | Bounded waterfall, schema/unit checks, backoff                      | Disable provider lane                |
| FM-10 | Ops dashboard outage hides platform failure                        |   Medium | Independent logs/health/export                                      | Operational concern, not silent pass |

## NOT in Scope

- Long-lived embedded OpenTerminalUI shell/runtime: rejected because it creates a second product and authority.
- Real order execution or implicit simulated fills: rejected because PAPER/RiskGate is a fixed identity and safety boundary.
- First-safe-release plugin/script loading: deferred until a named user job and sandbox/signing/permission/revocation authority exist.
- External MCP listener: deferred and default-deny until an explicit tool/data/identity/audit trust boundary is approved.
- Non-Windows release commitment: deferred pending separate hardware, accessibility, distribution and evidence baselines.
- Mechanical parity with 568 frontend paths, 116 page paths, 194 component paths, or upstream test counts: rejected as a completion metric.
- A second “Capability Inventory passed” release checklist: rejected; Inventory only crosswalks to panel/behavior/visual authority.

## CEO Completion Summary

```text
+====================================================================+
|            MEGA PLAN REVIEW — COMPLETION SUMMARY                   |
+====================================================================+
| Mode                         SELECTIVE EXPANSION                    |
| Product direction            Coherent, premise confirmation needed |
| Recommended approach         Native evidence-gated vertical slices |
| Existing leverage            Strong domain/data/panel/render kernel|
| Accepted expansions          4 closure mechanics                   |
| Deferred/rejected            6 explicit boundaries                 |
| Critical failure modes       5                                    |
| Implementation gate          PENDING, intentionally unchanged      |
| Product document status      FINAL, intentionally unchanged        |
+====================================================================+
| Required human decision      Confirm/revise/reject named premises  |
| Required next product choice Select first repeated vertical wedge  |
| Phase 2 state                BLOCKED on human premise gate          |
+====================================================================+
```

## CLAUDE SUBAGENT (CEO — strategic independence)

Independent read, excluding all Phase 2 design-pipeline workstreams. **10 findings: 4 critical, 4 high, 2 medium.**

| #   | Severity | Independent finding                                                                                             | Recommended correction                                                                                      |
| --- | -------: | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| C1  | Critical | “Complete absorption” remains inventory-driven scope even though paths are not treated as capabilities.         | Split the core decision-workstation roadmap from an opportunity catalog with no automatic delivery promise. |
| C2  | Critical | Seven user types and nine journeys have no primary buyer or repeated job.                                       | Select one ICP and top three weekly jobs; treat other personas as separate investments.                     |
| C3  | Critical | Requiring all 42 rows for each local wave conflicts with progressive capability enablement.                     | Separate slice enablement from the full-product claim while preserving one authority.                       |
| C4  | Critical | No competitive thesis, switching reason, adoption or user-value metric exists.                                  | Add a wedge and before/after workflow, retention and trust metrics.                                         |
| C5  |     High | The 10x product is a traceable, replayable, falsifiable decision workstation, not a larger page catalog.        | Promote Verified Decision Trace ahead of domain expansion.                                                  |
| C6  |     High | S2 is seven product lanes, not an executable wave.                                                              | Split it into dependency-ordered investments with outcomes, exit metrics and kill criteria.                 |
| C7  |     High | One authority is right, but monolithic evidence invalidation will create an evidence avalanche.                 | Use capability-scoped immutable evidence bundles and a dependency DAG under the same verdict framework.     |
| C8  |     High | “Paper Trading” promises mutable simulation while PAPER explicitly rejects all real and simulated side effects. | Rename to Intent Preview/Research Portfolio; make any simulator a separate future decision.                 |
| C9  |   Medium | The plan rejects release WebViews correctly but may also suppress disposable workflow prototypes.               | Permit non-release prototypes that never become runtime/product authority.                                  |
| C10 |   Medium | Six-month regret is an evidence-perfect feature museum with no repeated user outcome.                           | Add a 6-8 week learning release, WIP/evidence budget and stop criteria.                                     |

Claude verdict: preserve PanelSpec/PanelInstance, A/B/C/D and GO→A, provenance/no false LIVE, PAPER reject-only, AI read-only, native primary and one release authority. Reopen breadth, ICP, wave structure, evidence scaling and user-value premises before implementation.

## CODEX SAYS (CEO — strategy challenge)

Codex ran after the Claude subagent with the required filesystem-boundary warning and independently excluded the Phase 2 workstreams. **13 findings: 5 critical and 8 high.**

| #   | Severity | Independent finding                                                                | Recommended correction                                                                                                                  |
| --- | -------: | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| X1  | Critical | Complete absorption is inherited upstream scope, not a validated product strategy. | Split 100% discovery inventory from demand-gated roadmap commitments; challenge A-1.                                                    |
| X2  | Critical | No primary customer or economic buyer is named.                                    | Center UJ-1 and move other journeys to validation backlog.                                                                              |
| X3  | Critical | S1 contains at least six unrelated product bets.                                   | Limit S1 to shell, five mounted views, UJ-1, one licensed equity lane and workspace recovery.                                           |
| X4  | Critical | Success metrics measure internal completion only.                                  | Add weekly workflow usage, time-to-conclusion, week-four retention and commitment gates.                                                |
| X5  |     High | “Paper Trading” conflicts with reject-only semantics.                              | Rename to Trade Intent Review/Execution Rehearsal; require a separate simulator decision.                                               |
| X6  |     High | The single authority is used as an all-or-nothing blockade.                        | Keep one authority with invariant, slice-enablement and full-product predicates.                                                        |
| X7  |     High | 22/23 capability groups have unassigned owners while release asks broad sign-off.  | Assign one release DRI and one DRI per active slice; no implementation with unassigned ownership.                                       |
| X8  |     High | Competitive strategy is absent.                                                    | Add substitutes, switching costs, defensibility and build/buy/integrate reasons.                                                        |
| X9  |     High | Windows-native architecture lacks an acquisition/distribution strategy.            | Define installer, update, artifact/diagnostics export and measure native retention.                                                     |
| X10 | Critical | Multi-asset/provider breadth has no entitlement or economic model.                 | Commit only the first licensed equity lane; require lane-level business cases.                                                          |
| X11 |     High | Bounded hybrid options were not evaluated.                                         | Consider typed remote compute, read-only artifact sharing and disposable prototypes while keeping one native authority.                 |
| X12 |     High | Web-pixel parity can become a permanent tax on native differentiation.             | Keep visual authority but privilege native semantic regions/state/density after native baseline approval.                               |
| X13 |     High | `status: final` can conceal unresolved strategy.                                   | Preserve final/pending distinction, define final as product-contract/editorial freeze, and keep strategy/implementation gates explicit. |

Codex ratings: premises 3/10; right problem 3/10; scope 1/10; alternatives 3/10; competition 1/10; six-month trajectory 2/10. Codex also independently identified the existing VBT synthetic-as-LIVE classification hazard.

## CEO DUAL VOICES — CONSENSUS TABLE

| Dimension                              | Claude                                                                 | Codex                                            | Consensus                                                                |
| -------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------ |
| 1. Premises valid?                     | Kernel/safety valid; breadth/waves unproven                            | Kernel/safety valid; product premises 3/10       | **CONFIRMED:** mixed; breadth and demand premises require human decision |
| 2. Right problem to solve?             | Reframe to verified decision workstation                               | Absorption precedes proof of customer problem    | **CONFIRMED:** current framing is source-led                             |
| 3. Scope calibration correct?          | Too broad; no primary ICP                                              | Scope 1/10; S1 is six bets                       | **CONFIRMED:** narrow first investment/wedge                             |
| 4. Alternatives sufficiently explored? | Opportunity catalog, bounded prototype and scoped evidence DAG missing | Bounded hybrids and demand-gated roadmap missing | **CONFIRMED:** alternatives incomplete                                   |
| 5. Competitive/market risks covered?   | No competitors, switching or value metrics                             | Competition 1/10; no buyer/economics             | **CONFIRMED:** absent                                                    |
| 6. Six-month trajectory sound?         | Risk of evidence-perfect feature museum                                | Risk of multi-year parity program                | **CONFIRMED:** trajectory unsafe without learning/stop gates             |

Consensus: **6/6 dimensions confirmed, 0 model disagreements.** The voices differ in how aggressively to rewrite the PRD, not in diagnosis. Because both independently recommend changing the user's stated full-breadth structure, the following are **User Challenges** and are not auto-decided:

1. Split the complete upstream opportunity inventory from demand-gated roadmap commitments.
2. Select one primary ICP/repeated vertical wedge before broad domain implementation.
3. Split S1/S2 into finite investments with adoption, exit and kill criteria.
4. Preserve one evidence authority but separate invariant, slice-enablement and full-product-claim predicates.
5. Rename reject-only “Paper Trading” outcomes so they do not promise a stateful simulator.
6. Add competitive, provider-economic and user-value evidence before expansion.

## Implementation Tasks (CEO Phase)

- [ ] **CEO-P1-01 (P1)** — executable capability-to-authority integrity checks.
- [ ] **CEO-P1-02 (P1)** — central DataStatus honesty probe.
- [ ] **CEO-P1-03 (P1)** — per-slice evidence packet and enable/revoke/rollback gate.
- [ ] **CEO-P1-04 (P1)** — durable-artifact migration compatibility corpus.
- [ ] **CEO-P1-05 (P1)** — human selection of the first repeated vertical wedge and value metric.

Machine-readable tasks: `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/tasks-ceo-review-20260824-025500.jsonl`.

## Phase 1 Stop State

**Phase 1 complete; human premise gate passed.** Codex: 13 concerns. Claude subagent: 10 issues. Consensus: 6/6 confirmed, 0 disagreements. D1=A confirms all eight premises and preserves full-breadth absorption. No Phase 2 evidence workstream was read or consumed in Phase 1.

## D1 — Human Premise Gate (ANSWERED: A — CONFIRMED)

**Issue, ELI10:** the native kernel and safety rules are credible, but the plan still assumes that every useful workflow found upstream belongs in KATANAview's committed long-term product. Both independent voices think that assumption could turn the project into a broad parity program before one customer, repeated job, competitive reason and provider economy are proven. This gate decides the problem to solve; it does not decide implementation details.

**Named premises requiring an explicit verdict:**

- P1 Breadth: complete observed upstream breadth is a product target, not only an opportunity catalog.
- P2 Kernel: KATANAview's PanelSpec/PanelInstance native kernel is the host.
- P3 Completeness: deterministic dispositions can prove coverage without code parity.
- P4 Authority: one panel/behavior/visual verdict framework can scale through scoped evidence.
- P5 Safety: no false LIVE, PAPER reject-only, AI read-only and provenance never weaken.
- P6 Delivery: evidence-closed vertical slices, not theme waves, make the target finite.
- P7 Platform: Windows-first native is the first release constraint.
- P8 Demand: users prefer one dense, trustworthy native decision workstation to a faithful upstream clone.

**Stakes if wrong:** accepting P1/P8 without demand evidence can consume months on low-frequency breadth; rejecting them too aggressively can discard a deliberate long-term cathedral that the human knows has internal demand. Weakening P2/P5 would create immediate safety and product-identity risk.

**Recommendation: B, because it preserves every named kernel/safety invariant and the complete discovery inventory while requiring demand, economics and finite slice evidence before a capability becomes a roadmap commitment.**

### Options for the parent to present

**A) Confirm all eight premises as written. Completeness: 7/10.** This preserves the PRD's full-breadth cathedral and treats the identified strategy gaps as downstream validation. It is the least disruptive choice and may be correct if the user has strong internal demand evidence that is not in the repository. It accepts the highest six-month scope and opportunity-cost risk.

**Human decision recorded:** **A — Confirm all eight premises as written.** P1-P8 are confirmed. The original full-breadth absorption direction stands. This human decision overrides the review recommendation to narrow or demand-gate roadmap scope.

**B) Confirm P2/P3/P4/P5/P7; revise P1/P6/P8 to a demand-gated roadmap (recommended). Completeness: 10/10.** Keep 100% upstream discovery and disposition coverage, but only promote capabilities into implementation after a primary ICP, repeated job, provider economics, value metric, slice evidence packet and kill criteria are explicit. Keep `status: final` and `implementation_gate: pending`; update the normative strategy only after the human approves this option. This best separates complete understanding from unvalidated delivery commitment.

**C) Reject the absorption strategy and rewrite around one UJ-1 native equity wedge. Completeness: 8/10.** This is the strongest focus and fastest learning path: shell, five mounted views, one licensed lane, workspace recovery and a verified decision trace. It risks throwing away an intentionally broad internal product mandate and would require a major PRD revision.

**D) Hold all strategy changes pending external demand/economic evidence. Completeness: 6/10.** Preserve the current final PRD and continue only non-committing S0 inventory/authority research; do not select Design or implementation scope. This avoids premature scope reduction but delays learning from a real vertical slice.

**Net:** A trusts the cathedral now; B preserves the cathedral as an opportunity map and earns roadmap scope one slice at a time; C replaces it with a focused product; D gathers evidence without committing.

### CEO User Challenge

**What the user said:** fully absorb OpenTerminalUI product capability while preserving the KATANAview kernel, safety/provenance invariants, native primary and one release authority.

**What both models recommend:** do not let “all observed capability” automatically mean “committed implementation.” Split discovery inventory from roadmap, select one primary user/repeated wedge, use finite slice and full-product predicates inside one authority, and rename reject-only PAPER outcomes so they do not imply a simulator.

**Why:** the repository proves a strong five-view native hot path and deep kernel contracts, not demand for nine journeys and every asset/AI/ops domain. The PRD has no primary buyer, competitor/substitute analysis, provider economics, adoption metric or first finite investment.

**What context the models might be missing:** a mandated internal workstation program, committed users, funded provider agreements, portfolio strategy, regulatory constraints, or an intentional multi-year platform charter may justify the full target.

**If the models are wrong, the cost is:** narrowing the committed roadmap could fragment a deliberate architecture program, force repeated strategic re-approval, and underinvest in shared infrastructure whose value appears only at full breadth.

**Gate state:** ANSWERED / CONFIRMED (`D1=A`). All eight premises are accepted as written. The six CEO User Challenges are rejected for scope change at this gate; retain their risks, evidence, and verification recommendations as non-normative review input. Phase 2 is unblocked by the premise gate but has not started in this turn.

## Phase 1 Transition Summary

**Phase 1 complete.** Codex: 13 concerns. Claude subagent: 10 issues. Consensus: 6/6 confirmed, 0 disagreements. Human decision: `D1=A`, confirming P1-P8 and preserving the full-breadth absorption direction. CEO User Challenges: 6/6 rejected for scope change; risks and evidence recommendations retained. **Ready to pass to Phase 2 after this turn; Design not started.**

## Phase 2 — Design Review

### Step 0 — Scope, Foundations, and Evidence Validation

**Surface classification:** APP UI. KATANAview is a Windows-first, high-density, task-focused native workstation. Browser-bound exceptions do not make the product hybrid because they cannot own Shell, Workspace, navigation, or primary state.

**Initial design completeness:** **8.6/10 for planning**, up from the evidence pack's historical **6.4/10**. The increase is from accepted product-level contracts, not implementation: root `DESIGN.md` and `MOTION.md` now exist and pass their direct checkers; component ownership is resolved; the ten journey-state families and C1-C20 are incorporated; motion, hierarchy, state, accessibility, and anti-template rules are explicit. This is not a visual-quality, accessibility-conformance, implementation-readiness, or release-parity score.

A 10/10 planning contract would additionally bind every retained capability to a primary surface form, applicable state rows, native accessibility semantics, motion policy, responsive minimum, authority evidence IDs, and an approved change-level reference/reconciliation contract. A 10/10 verified design would also require actual native/browser evidence; this review does not claim it.

#### Foundation receipts and supersession

| Evidence                   | Fresh result                                                                                                                                                                                   | Review interpretation                                                                                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Root `DESIGN.md`           | `ready`; `KATANAview Dense Evidence Cockpit`; SHA-256 `cc55900c53cd4543adf6aa090a30297aede6b879e4b44fd565cd6f75c65b8f26`                                                                       | Reusable design authority is ready; it does not replace runtime tokens or release evidence.                                                                        |
| Root `MOTION.md`           | `ready`; posture `minimal`; primitive registry `design-pipeline.motion-primitives.v1`; selected `reveal.trim-line`; SHA-256 `453a4c0d2c079e4df09e36039ed8620634675e45a251fdca6a80ae52afa81f31` | Motion language is ready; implementation and runtime evidence remain absent.                                                                                       |
| Aggregate foundation check | `ready` with both direct receipts                                                                                                                                                              | Foundation prerequisite is satisfied. It does not lift `implementation_gate`.                                                                                      |
| `foundation-audit.md`      | Historical `BLOCKED` when roots were absent                                                                                                                                                    | Explicitly superseded by the fresh direct and aggregate receipts; retained as chronology, not current state.                                                       |
| Reconciled synthesis state | Parent `needs-review / stage-3-design-spec`; `implementationStarted=false`                                                                                                                     | Coherent current planning state. Manifest `ready-to-implement` is synthesis-terminal only; downstream reviews and explicit gate lift still control implementation. |

#### Component-routing validation

- The repaired current inventory contains **90 existing entries** and every recorded file path exists. All remain `provenance: unverified` with no declared reusable capability contract.
- Ownership resolves **44/44** framework-neutral requirement capabilities to KATANAview project-owned contracts: 17 governed capabilities plus 27 migration extensions. There are **0 adoption-required** routes and no selected web package/provider.
- The 27 migration extensions are unsupported by the current generic component registry but explicitly project-owned. Unsupported vocabulary is an evidence/admission obligation, not a reason to model GPUI as DOM/React.
- Behavioral conformance remains blocked: **17 capabilities / 27 checks evidence-blocked**, with 0 passed, 0 failed, and 27 honestly missing checks. Project-owned origin is not implementation evidence.
- The consumed PRD snapshot hash `919ae8a71f600238f0f75504ecd46f794881a3130b02078975fcceb89d6fe550` matched the plan at Phase 2 intake. It remains a time-bound consumed snapshot; subsequent review edits intentionally make the live PRD mutable.

#### UX/state evidence validation

- All three evidence files were read. They cover **10 journey families**: Workspace/navigation; GO/linking; Chart/Security/research/screener; portfolio/risk/PAPER intent; F&O; backtest/model/statistical/portfolio labs; news/sentiment/timeline/alerts; AI/MCP; plugins/ops/compliance/admin; auth/settings/provider degradation.
- C1-C20 are accepted as product-level structural contracts without narrowing D1=A. They normalize hierarchy, states, focus, provenance, success, safety, responsive behavior, and recovery.
- Historical planning score **6.4/10** correctly recorded missing reusable foundations, decisions, and evidence at generation time. Ready roots and accepted clarifications supersede those planning gaps; native evidence gaps remain.

#### Reference-evidence validation

- `reference-evidence.json` is schema v2, contract-valid, route `2d`, confidence `0.98`, and uses the local dark `1232×742` crop as an **adaptive primary target**. OpenTerminalUI screenshots remain supporting references; logos/decorative assets remain inspiration-only.
- Fresh `reference check` returned exit 2: **blocked**, reason `approval-pending`, `contractValid: true`. Blockers are pending approval, missing layout-only graybox/structural comparison, and missing change `design.md` reconciliation.
- Light and TV canonical crops, canonical native comparison, interaction/state captures, responsive/accessibility proof, and the visual comparison report remain missing. There is **no browser/native visual verification, exactness, fidelity, or implementation-completeness claim**.

### Existing Pattern Map — What Already Exists

| Design concern        | Existing authority/pattern                                                       | Reuse decision                                                                            |
| --------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Product identity      | Root `DESIGN.md`: Dense Evidence Cockpit, Operate mode                           | Adopt as Phase 2 direction; no upstream visual skin.                                      |
| Runtime tokens        | `crates/katana-theme/src/lib.rs`                                                 | Sole runtime/product token authority; GPUI Component defaults stay subordinate.           |
| Motion                | Root `MOTION.md`: minimal, interruptible, latest-state-first                     | Use immediate semantic commit; `reveal.trim-line` only for verified determinate progress. |
| Composition           | PanelSpec/PanelInstance, Workspace/container/tab stack, MKT/DESK/LAB, GO/Command | Extend one shell; no second page router.                                                  |
| Information hierarchy | DESIGN Level 0-5 and UX evidence                                                 | Persistent truth/safety → context → active task → provenance → tools → diagnostics.       |
| State/recovery        | DESIGN shared state model and ten journey matrices                               | Preserve last valid context; classify; offer real rescue; revalidate; reconcile; audit.   |
| Dense surfaces        | Existing table, chart, DOM, Tape, Footprint, orderflow contracts                 | Keep stable geometry, viewport, focus, bounded history, structured alternatives.          |
| Visual target         | Local KATANA dark crop and baseline manifest                                     | Adaptive primary target only; no pass until reference blockers and evidence close.        |
| Components            | 44 project-owned capability routes                                               | No dependency adoption; bind source/symbol/keyboard/focus/state evidence later.           |

### Phase 2 Focus

All seven design dimensions were reviewed. Structural and coverage gaps were auto-decided with completeness and explicitness; full breadth remains unchanged. No mockups were generated because the only available reference route is blocked and this turn cannot honestly produce a visual verification claim.

## CLAUDE SUBAGENT (design — independent review)

The independent Claude designer read only the PRD, with no CEO, foundation, or design-pipeline context. **14 findings: 3 critical, 8 high, 3 medium.** It classified the product as APP UI and found: competing entry points; unresolved page/panel/workspace ontology; ambiguous state scope/precedence; duplicated persistent chrome; incomplete loading/empty/error/partial/success contracts; journey recovery gaps; no explicit emotional pacing; omnibus surfaces; missing narrow-window geometry; persona/start ambiguity; weak durable-success feedback; and insufficient composition/motion material rules.

Litmus result from the cold PRD read: brand **YES**; one anchor **NOT-SPEC'D**; headline scanning **NOT-SPEC'D**; one job per surface **NO**; cards **NOT-SPEC'D**; motion hierarchy **NOT-SPEC'D**; premium without shadows **NOT-SPEC'D**. Hard risks: generic launcher/card dashboard, second page-router shell, and decorative effects compensating for hierarchy.

## CODEX SAYS (design — UX challenge)

Codex ran after Claude with the exact filesystem-boundary prefix and only CEO findings as prior-phase context. **9 findings: 2 critical, 6 high, 1 medium.** It preserved D1=A and found: current shell identity omits KATANAview and can say `DESK · Live Market` beside fixture truth; entry points compete; state contracts are incomplete; responsive size/collapse rules are missing; accessibility is aspirational without a native interaction model; no dominant anchor; user-facing PAPER/ARMED language conflicts with reject-only semantics; web geometry can overconstrain native hierarchy; and global/local status ownership is ambiguous.

Codex litmus: brand **NO**; anchor **NO**; scanning **NO**; one job **NO**; cards **NOT-SPEC'D**; motion **NOT-SPEC'D**; premium without shadows **NOT-SPEC'D**. It triggered weak first-screen identity and unclear primary action; it did not claim a visual audit.

## Design Litmus — Dual-Voice Consensus

| Check                                          | Claude     | Codex      | Consensus after evidence validation                                                                                                                                                            |
| ---------------------------------------------- | ---------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Brand/product unmistakable in first screen? | YES        | NO         | **DISAGREE:** product vocabulary is specific, but current first-screen identity needs an explicit KATANAview/environment contract.                                                             |
| 2. One strong visual anchor?                   | NOT-SPEC'D | NO         | **GAP CONFIRMED:** root DESIGN now assigns active task/Workspace strongest contrast; implementation evidence pending.                                                                          |
| 3. Scannable by headings only?                 | NOT-SPEC'D | NO         | **GAP CONFIRMED:** require task-oriented surface titles and reading order, not capability-domain headings alone.                                                                               |
| 4. Each surface has one job?                   | NO         | NO         | **CONFIRMED FAILURE:** every active surface receives one dominant job; composites decompose into linked panels/workspaces.                                                                     |
| 5. Cards actually necessary?                   | NOT-SPEC'D | NOT-SPEC'D | **RESOLVED IN FOUNDATION:** cards only when the card is the interaction; generic launcher grids rejected.                                                                                      |
| 6. Motion improves hierarchy?                  | NOT-SPEC'D | NOT-SPEC'D | **RESOLVED IN MOTION FOUNDATION:** minimal operational motion only; implementation proof pending.                                                                                              |
| 7. Premium without decorative shadows?         | NOT-SPEC'D | NOT-SPEC'D | **RESOLVED IN FOUNDATION:** tonal layers and one-pixel dividers; shadows only for transient separation.                                                                                        |
| Hard rejection patterns                        | 3 risks    | 2 risks    | **2 high-confidence risks:** competing/unclear entry hierarchy and weak/contradictory first-screen truth. Adopted foundation rejects generic cards, second shell, and decorative compensation. |

Consensus count: **6/7 design dimensions align after evidence reconciliation; 1/7 voice disagreement** on whether product identity is already unmistakable. The disagreement is resolved structurally by requiring a visible KATANAview/environment identity while keeping all DataStatus text derived from one truth source.

## Pass 1 — Information Architecture: 9.2/10

The evidence establishes a user-centered hierarchy, but every capability still needs a primary form binding. Full breadth remains; it is organized rather than reduced.

```text
WINDOW
├─ Level 0: KATANAview identity + environment + PAPER · LOCKED + true global incident/data state
├─ Level 1: Workspace / container / tab + MKT | DESK | LAB + instrument/group/context
├─ Level 2: ACTIVE TASK CONTAINER  <— dominant area, contrast, focus and command ownership
│  ├─ primary PanelInstance / full-workspace lab
│  └─ subordinate linked evidence panels or tabs
├─ Level 3: compact status + source + as-of/fallback
│  └─ one-action provenance / limitations inspector
├─ Level 4: filters, display, compare/export, settings and history
└─ Level 5: diagnostics, audit, policy, migration and rollback

ROUTING
MKT/DESK/LAB context
   ├─ GO/Command: universal symbol, verb and capability route
   ├─ Workspace tabs: preserve ongoing work
   ├─ Mission Control/Launchpad: entry/Saved Workspace templates
   └─ Ops/Settings: role-gated governance, never a second shell
```

Primary surface forms are limited to `panel`, `workspace template`, `full-workspace lab`, `side inspector`, or `transient confirmation`. Each capability record must name one primary form, owner, minimum size, persistence unit, link behavior, active job, entry/back behavior, and applicable state/evidence IDs. No capability gets a parallel page-only home.

Examined card/grid and navigation risks. Generic SaaS card mosaics, equal-weight capability launchers, nested page routers, and duplicated permanent navigation are rejected. Remaining 0.8 is evidence: actual focus order, current shell identity, and complete capability-form binding are not yet proven.

## Pass 2 — Interaction State Coverage: 9.0/10

Ten journey families now share one state model. Every feature binds the applicable cells; “not applicable” requires a reason.

| Journey family                     | Loading/refresh                     | Empty                                | Error/denied                       | Success/result                     | Partial/stale/offline                  | Recovery                       |
| ---------------------------------- | ----------------------------------- | ------------------------------------ | ---------------------------------- | ---------------------------------- | -------------------------------------- | ------------------------------ |
| Workspace/navigation               | restore with stable shell           | no saved workspace                   | corrupt/unknown record warning     | durable save/version               | usable fallback workspace              | quarantine/export/restore      |
| GO and linking                     | retain input/context                | no match/ambiguous                   | parse/route failure                | affected group/panels named        | stale late result rejected             | correct input/retry            |
| Chart/Security/research/screener   | keep last valid content as Updating | no data/no matches/no saved research | provider/query/field error         | exact result; save separately      | weakest input; block dependent metrics | retry/change range/provider    |
| Portfolio/risk/PAPER intent        | preserve draft and current evidence | no portfolio/scenario                | invalid/stale/denied               | `REJECTED`; nothing changed        | missing inputs block consequence       | refresh/review/resubmit        |
| F&O                                | preserve legs/expiry                | no chain/contract                    | unit/model/provider failure        | hypothetical analysis result       | missing Greeks/legs explicit           | change expiry/provider/input   |
| Backtest/model/stat/portfolio labs | run id/phase/progress/cancel        | no runs/results                      | FAILED/INVALID/CANCELLED           | immutable SUCCEEDED result         | PARTIAL/OOS limitations                | linked retry/resume            |
| News/sentiment/timeline/alerts     | retain feed while Updating          | no events/rules                      | method/delivery failure            | TEST/TRIGGERED/DELIVERED distinct  | stale/dedup/suppressed/partial         | retry/pause/reconcile          |
| AI/MCP                             | visible queue/tool phase/cancel     | no authorized context/result         | timeout/429/tool/permission        | analysis-not-fact; save separately | partial tools/sources/uncertainty      | narrow/retry/provider fallback |
| Plugins/ops/compliance/admin       | explicit unavailable/loading        | no history/not integrated            | denied/failed/unknown              | audited durable transition only    | stale health/degraded dependencies     | alternate diagnostics/rollback |
| Auth/settings/provider degradation | preserve scoped draft/state         | not configured                       | validation/secret/provider failure | named object/version saved         | fallback/cache scope visible           | test/retry/restore             |

State axes remain separate: freshness, completeness, task lifecycle, permission/safety, and capability availability can coexist. Success is reserved for requested durable transitions. This is strong planning coverage; it is not component conformance because all 27 governed checks remain missing.

## Pass 3 — User Journey and Emotional Arc: 8.4/10

The target emotional arc is **uncertainty → orientation → controlled exploration → justified confidence → durable recovery**, never excitement → trade execution.

| Horizon/step     | User does                                          | Intended feeling                               | Design support                                                                                                       |
| ---------------- | -------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 5 seconds        | Re-enters last usable Workspace                    | Oriented, not surprised                        | KATANAview/environment identity, context, true DataStatus, PAPER lock and active task visible before optional detail |
| 30 seconds       | Routes symbol/job and checks linked surfaces       | In control                                     | GO→A, local B/C/D, stable viewport/focus, one dominant task, subordinate evidence                                    |
| 5 minutes        | Compares, filters, runs bounded analysis           | Productive without losing trust                | last-valid refresh, visible missing inputs, cancel, run id, compact provenance                                       |
| Decision point   | Reviews result/intent                              | Cautiously confident                           | weakest-state disclosure, limitations/counterevidence, exact no-side-effect verdict                                  |
| Durable close    | Saves artifact/workspace or records audited change | Work is reproducible, not “guaranteed correct” | object/version/destination receipt, immutable lineage, separate explicit save                                        |
| Failure/re-entry | Provider/job/save/restart fails                    | Recoverable, not reset                         | smallest-scope failure, inputs preserved, real retry/rollback, return to failed step                                 |
| 5 years          | Reopens evidence across migrations                 | Trust in continuity                            | versioned artifacts, migration warning, source/code/model/run lineage                                                |

Every UJ must bind entry failure, dependency failure, and save/commit failure with preserved context and resume point. Remaining gap is validation with actual users and native interaction evidence, not missing planning language.

## Pass 4 — AI Slop and Product Specificity: 9.5/10

The adopted contract is specific: warm-dark dense cockpit; Roboto Mono with verified Windows CJK fallback; compact rectangular panels; one-pixel separators; A/B/C/D text markers; `PAPER · LOCKED`; status/source/as-of adjacent to results; native chart/orderflow surfaces; active task strongest contrast; no entrance ceremony.

Hard rejections are explicit: generic launcher/card grids, stacked-card app shells, decorative purple/blue gradients, blobs/orbs, glass/blur, glow, identical icon-heading-copy tiles, rounded-everything, ornamental “technical” grids, decorative shadows, motion that manufactures liveness, and upstream screenshot/brand transplantation. Cards are allowed only when the card itself is the interaction. No issue found with marketing-page rules because this is not a marketing surface.

The missing 0.5 is rendered evidence: current source strings can still contradict the contract, and the blocked reference route prevents visual confirmation.

## Pass 5 — Design System Alignment: 9.3/10

Root `DESIGN.md` and `MOTION.md` are current, direct-checker ready, and aggregate ready. `katana-theme` remains executable token authority. GPUI Component is behavior/layout infrastructure only. Component routing is framework-neutral and project-owned; React/Next/Astryx/Vuetify0/React Aria/Ark UI are not selected.

The synthesis artifact set is now coherent: parent state is `needs-review / stage-3-design-spec`; implementation is false; next action is complete Autoplan reviews and receive an explicit gate lift. The historical audit and generation-time motion TODO are superseded, not deleted.

Remaining 0.7: change-level lowercase `design.md`/reconciliation is absent; 27 extension capabilities lack governed verification vocabulary; all 27 interaction checks are missing.

## Pass 6 — Responsive and Accessibility: 7.8/10

The design is intentionally Windows-responsive, not mobile-first. The canonical `1280×900` frame is an evidence target, not proof of other sizes. Collapse order is fixed: secondary labels → optional tool text/menus → nonessential columns → secondary tools/configuration → optional adjacent panels into existing tab stacks. Never hide PAPER, most-specific DataStatus, Workspace/task, instrument/group, essential values/units, recovery, or run cancel.

Accessibility planning requires Windows UI Automation, Narrator baseline smoke for core journeys, logical traversal Shell→Workspace/tabs→active container→active panel→status, inactive tabs removed from traversal, persistent visible focus, focus return, throttled announcements, structured chart/heatmap/orderflow alternatives, text+geometry state, 4.5:1 body contrast, 3:1 essential boundaries, 200% text scaling, DPI/monitor movement, long CJK fixtures, and direct reduced-motion substitution.

No measured minimum window, panel minimum matrix, actual UIA role/name/state mapping, focus trace, contrast receipt, 200% capture, DPI trace, Narrator result, or reduced-motion runtime evidence exists. The current native 24px target token is a dense visual token, not automatic proof of an accessible hit target. These are blockers, not silently auto-decided passes.

## Pass 7 — Unresolved Design Decisions: 7.6/10

| Decision/evidence needed                                                       | Current disposition            | If deferred                                                   |
| ------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------- |
| Approve adaptive primary target                                                | **BLOCKED: approval pending**  | Reference route cannot become ready.                          |
| Produce layout-only graybox and structural comparison                          | **BLOCKED: missing**           | Composition/reconciliation cannot be tested.                  |
| Write change-level `design.md` with Spec Reconciliation                        | **BLOCKED: missing**           | Ready project foundation cannot specialize this change.       |
| Bind all retained capabilities to primary surface/state/evidence IDs           | **Required design task**       | Full breadth becomes inconsistent page/panel implementations. |
| Close 27 governed component checks                                             | **Evidence-blocked**           | Ownership can be mistaken for conformance.                    |
| Admit or map 27 extension capabilities into governed verification              | **Evidence-blocked**           | Native-specific behaviors lack equivalent pure gates.         |
| Freeze measured Windows minimum/panel sizes/scaling matrix                     | **Evidence-blocked**           | Narrow-window promises remain aspirational.                   |
| Capture UIA/Narrator/focus/contrast/reduced-motion evidence                    | **Evidence-blocked**           | Accessibility remains a plan claim.                           |
| Replace contradictory first-screen `Live Market`/`PAPER ARMED` source behavior | **Future implementation task** | Violates truthful status and reject-only design.              |
| Create canonical native dark/light/TV and interaction/state evidence           | **Evidence-blocked**           | No visual or theme verification claim is supportable.         |

Structural choices are resolved by the foundations and audit log. The remaining items require artifacts, implementation, measurement, or explicit reference approval. No new User Challenge exists; none changes D1=A or product breadth.

## Design Review Scorecard

| Dimension                       |      Score | What makes it a 10                                                                    |
| ------------------------------- | ---------: | ------------------------------------------------------------------------------------- |
| Information architecture        |        9.2 | Every capability has a primary surface/form binding and verified focus/back behavior. |
| Interaction states              |        9.0 | All state bindings pass the 27 governed checks plus native extensions.                |
| Journey/emotional arc           |        8.4 | Actual users and native recovery traces validate the intended arc.                    |
| Product specificity / anti-slop |        9.5 | Approved graybox and native captures prove the contract.                              |
| Design system alignment         |        9.3 | Change design/reconciliation and component evidence are ready.                        |
| Responsive/accessibility        |        7.8 | Measured minimum/scaling/UIA/Narrator/contrast/motion evidence passes.                |
| Unresolved decisions            |        7.6 | Reference approval, graybox, evidence bindings, and native receipts close.            |
| **Overall planning score**      | **8.7/10** | Complete change-level binding and evidence, without inventing a pass.                 |

## Design Decisions Considered but NOT in Scope

- A mobile primary client or upstream mobile navigation: Windows operational adaptation remains authoritative.
- A second React/Next/FastAPI/WebView shell: explicitly rejected.
- Exact/1:1 upstream reconstruction or OpenTerminalUI branding: upstream remains supporting/inspiration evidence.
- New web UI/component dependencies: routing requires none.
- Decorative or ambient motion, tick animation, perpetual spinners, shadows/glow/glass as “premium”: rejected by DESIGN/MOTION.
- Browser/native visual verification, accessibility conformance, implementation readiness, or release parity in this planning turn: evidence is missing/blocked.
- Editing source, Cargo, baselines, root foundations, or design-pipeline evidence: prohibited for Phase 2.

## Implementation Tasks (Design Phase)

Synthesized from the seven passes; no padding.

- [ ] **DES-T1 (P1, human: ~2 days / CC: ~2h)** — Change design contract — author change-level `design.md` linked to ready roots, bind every retained capability family to a primary surface/state/evidence contract, and include Spec Reconciliation.
  - Surfaced by: Pass 1, Pass 2, Pass 5.
  - Verify: reference reconciliation and component binding checks.
- [ ] **DES-T2 (P1, human: ~1 day / CC: ~1h)** — Reference route — record approval, produce the runtime graybox and structural comparison, then re-run reference validation.
  - Surfaced by: reference validation, Pass 4, Pass 7.
  - Verify: `reference check` no longer blocked on approval/graybox/reconciliation.
- [ ] **DES-T3 (P1, human: ~3 days / CC: ~3h)** — Component evidence — bind target GPUI source/symbols and close the 27 governed keyboard/focus/state/semantics checks; add an equivalent governed contract for the 27 native extensions.
  - Surfaced by: routing validation, Pass 2, Pass 5.
  - Verify: component verification receipt is hash-bound and no required check is missing.
- [ ] **DES-T4 (P1, human: ~2 days / CC: ~2h)** — Windows accessibility/responsiveness — freeze measured minimums and produce UIA/Narrator/focus/contrast/200%-scale/DPI/reduced-motion receipts.
  - Surfaced by: Pass 6.
  - Verify: every core journey passes the declared native matrix.
- [ ] **DES-T5 (P1, human: ~1 day / CC: ~1h)** — Truthful first screen — make KATANAview/environment visible and derive all LIVE/status copy from one DataStatus; remove ordinary `PAPER ARMED` affordances.
  - Surfaced by: Codex finding 1/7, Pass 1, Pass 4.
  - Verify: fixture/replay states never render Live/Armed and RiskGate remains side-effect-free.
- [ ] **DES-T6 (P2, human: ~2 days / CC: ~2h)** — Native visual/state evidence — capture canonical dark/light/TV native surfaces and required state/interaction scenarios, then obtain independent comparison receipts.
  - Surfaced by: Pass 4, Pass 6, Pass 7.
  - Verify: visual authority has valid native artifacts; do not weaken existing thresholds without authority approval.

Machine-readable tasks: `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/tasks-design-review-20260824-194500.jsonl`.

## Design Completion Summary

```text
+====================================================================+
|         DESIGN PLAN REVIEW — COMPLETION SUMMARY                    |
+====================================================================+
| System audit           | DESIGN ready; MOTION ready; aggregate ready|
| Surface/mode           | APP UI / Operate / Dense Evidence Cockpit |
| Initial evidence score | 6.4/10 historical planning snapshot       |
| Current planning score | 8.7/10                                    |
| Pass 1 IA              | 9.2                                       |
| Pass 2 states          | 9.0                                       |
| Pass 3 journey/arc     | 8.4                                       |
| Pass 4 specificity     | 9.5                                       |
| Pass 5 system          | 9.3                                       |
| Pass 6 resp/a11y       | 7.8                                       |
| Pass 7 unresolved      | 7.6                                       |
| Auto-decisions         | 24 mechanical/structural                  |
| Taste decisions        | 2 (Dense Evidence; minimal motion)        |
| User Challenges        | 0                                         |
| Component ownership    | 44 project-owned; 0 adoption-required     |
| Component evidence     | 17 capabilities / 27 checks blocked       |
| Reference status       | contract-valid; BLOCKED                   |
| Visual verification    | NOT CLAIMED                               |
| Implementation gate    | PENDING, unchanged                        |
+====================================================================+
```

## Phase 2 Transition Summary

**Phase 2 complete.** Codex: 9 concerns. Claude subagent: 14 issues. Litmus consensus: 6/7 aligned after evidence reconciliation, 1 disagreement resolved structurally; hard risks are first-screen truth and competing entry hierarchy. Overall planning score: **8.7/10**. D1=A and full-breadth absorption remain authoritative. `status: final` and `implementation_gate: pending` remain unchanged. **Ready to pass to Phase 3 in a later turn; Engineering has not started.**

## Phase 3 — Engineering Review

### Step 0 — Scope Challenge

**Scope verdict:** accepted as-is. D1=A is authoritative; Engineering does not reduce complete product breadth. The challenge is executability: current code is a strong golden-slice kernel, not the full product. Six Cargo members contain 15,000+ Rust source lines, yet the Shell seeds 14 default `PanelInstance`s and mounts only five hard-coded first instances. The remaining breadth requires explicit runtime, process, state, evidence, security, persistence, performance and deployment contracts rather than more placeholder panel registrations.

**Complexity result:** the target necessarily spans more than eight files and two services. Control complexity by preserving current deep crate ownership, adding one WorkspaceRuntime/Reconciler and one release-authority graph, and parallelizing contract-bound lanes. Do not create a second shell, per-panel feed/runtime, per-feature evidence checklist, or generic plugin architecture.

### What Already Exists — Actual Code Leverage

| Sub-problem           | Actual code/artifact                                           | Existing proof                                                                | Required extension                                                                  |
| --------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Cargo architecture    | Root `Cargo.toml`; six crate manifests                         | Pinned GPUI/gpui-component; domain has no UI deps; data independent of panels | Keep graph; add external service/process and release ownership explicitly           |
| Panel contracts       | `katana-domain::{PanelSpec,PanelInstance,Workspace,LinkGroup}` | 42 specs, 59 aliases; singleton/multi-instance and GO→A unit tests            | Namespaced capability/surface/evidence bindings; exhaustive registry contract       |
| Panel dispatch        | `katana-panels::dispatch_panel`                                | One registry; known types map to Table/Market/Orderflow/Quant/Pending         | Known unimplemented types must be `UNAVAILABLE/BLOCKED`, not empty success          |
| Workspace transitions | Domain add/tab/close/move/split/config/group functions         | Selected transition tests                                                     | Runtime reconciler to Dock/subscriptions/focus; complete property matrix            |
| Persistence/migration | `migrate_persisted_workspaces`; `WorkspaceStore`               | v0/v1/v2/invalid artifacts exist; 3 narrow Rust tests                         | Opaque future records, transactional save, warning/quarantine, full corpus          |
| GO/replay/hotkeys     | Domain parsers and state machines                              | Selected parser/routing/replay/hotkey tests                                   | Typed command executor, mounted-view updates, lifecycle/fault integration           |
| PAPER/RiskGate        | Pure intent/verdict functions; panels emit intents             | Returned rejection and empty `side_effects` tests                             | Bound envelope, sealed effect port, audit/fault/zero-call evidence                  |
| Data truth            | `DataStatus`, provenance, parser/client/fallback seams         | 3 data tests; fixture/replay non-LIVE checks                                  | Full state algebra, source trust, freshness, fallback and transport tests           |
| Hot data              | `DataFeed`, market clients, render/panel update paths          | Deterministic fixture/replay; bounded selected buffers                        | Async bounded channels, coalescing/backpressure, disposal and overload status       |
| VBT                   | Rust client + external FastAPI/vectorbtpro service             | Typed records; request timeouts; health cache; fixture file                   | Request-scoped provenance, no synthetic LIVE, bounds/jobs/cancel/auth/package/tests |
| Native rendering      | `katana-render` chart/orderflow/heatmap; `katana-theme`        | Viewport retention, heatmap cap, primitive/state tests; three token themes    | Allocation/frame benchmarks, bounded candles, native pixels/UIA/scale evidence      |
| Native Shell          | `katana-app::Shell` and GPUI DockArea                          | Five fixture-mounted views; startup/store/fixture tests                       | Registry-driven 14+ composition, real subscriptions, truthful identity/status       |
| Authority             | panel/behavior/visual matrices and validator                   | 42/18 row cardinality; dark reference/threshold contract                      | Source ledger, qualified namespaces, evidence hashes/comparison/revocation          |
| Design pipeline       | Ready DESIGN/MOTION; component/reference/state evidence        | Planning foundations ready                                                    | Close design/reference/component/accessibility blockers; no false readiness         |
| Legacy oracle         | 36 frontend test files, 141 groups, 508 cases                  | Broad TS behavior coverage and Node data soaks                                | Translate observable contracts to Rust/native evidence; never count as native pass  |

### Proposed Architecture and Dependency Graph

```text
UPSTREAM DISCOVERY (non-gating)                 PRODUCT / RELEASE AUTHORITY
source-record ledger (path+hash+layer)          namespaced capability/FR/NFR graph
          | exactly-one mapping                            |
          v                                                v
Capability Inventory ------------------------> SliceManifest / dependency DAG
  A/A/R/R + owner + exit gate                  input digest + enable/revoke/rollback
                                                        |
                                      +-----------------+------------------+
                                      |                 |                  |
                                      v                 v                  v
                              panel authority    behavior authority   visual authority
                                      \                 |                  /
                                       \------ immutable evidence bundles /
                                                       |
                                               fail-closed verdict

RUNTIME
User/GO/keyboard/provider/run events
                  |
                  v
         katana-app Shell
                  |
        WorkspaceRuntime/Reconciler
      instance diff + subscription lifecycle
       focus/viewport + late-frame rejection
                  |
       +----------+-----------+
       |                      |
       v                      v
katana-domain             katana-data <---- bounded provider adapters
contracts/transitions     orthogonal status  <---- supervised VBT job service
RiskGate envelope         bounded hot channels     request-scoped provenance
       |                      |
       +----------+-----------+
                  v
           katana-panels
    project-owned views + typed intents
                  |
                  v
     katana-render + katana-theme
visible-range primitives / stable buffers / native tokens
                  |
          GPUI native surface + UIA

PERSISTENCE
Workspace/SavedView/ResearchArtifact/Audit
        -> validate -> temp+flush -> atomic replace -> last-known-good
        -> opaque future records + migration report + rollback reader/writer
```

Security boundary: only typed local/runtime ports may mutate durable state; RiskGate remains reject-only and sealed; AI/tool calls authorize every invocation; WebView/provider/service boundaries default deny; secrets, actor, environment, run/artifact IDs and audit ownership remain explicit. Distribution boundary: a self-contained signed Windows artifact owns the Rust binary, approved external services/runtime, resources, SBOM, update and rollback compatibility.

## CLAUDE SUBAGENT (eng — independent review)

The independent senior engineer read the PRD and actual source with no CEO/Design/evidence context. **12 findings: 2 critical, 6 high, 4 medium.**

| #   | Severity / confidence | Finding                                                                                                | Required correction                                                              |
| --- | --------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| C1  | Critical 10/10        | Rust VBT client marks synthetic backtest/sweep results `DataMode::Live`.                               | Trust-map source/freshness; synthetic explicit non-LIVE; contract tests.         |
| C2  | Critical 10/10        | RiskGate verdict is not bound to intent/account/env/nonce/expiry/hash and accepts prefix confirmation. | Sealed immutable envelope + sole effect port + atomic audit/rejection.           |
| C3  | High 10/10            | WorkspaceStore silently defaults on corruption and directly overwrites at Drop.                        | Transactional store, backup/checksum/quarantine/warnings/save checkpoints.       |
| C4  | High 9/10             | Migration reports then drops unknown future panel payload/layout.                                      | Opaque round-trip blocked entries; no destructive downlevel save.                |
| C5  | High 9/10             | VBT `_last_data_source` is shared mutable request metadata; cache unbounded.                           | Return request-scoped provenance; bounded concurrency-safe cache/single-flight.  |
| C6  | High 10/10            | VBT inputs/compute have no bars/memory/CPU/job cancellation bounds.                                    | Strict schemas, finite validation, queued jobs, deadlines, quotas, 429.          |
| C7  | High 9/10             | Provider failure silently becomes successful synthetic quantitative output.                            | Explicit fixture mode; provider-backed endpoint fails/partials honestly.         |
| C8  | High 8/10             | Local VBT HTTP boundary lacks auth/quota/audit.                                                        | Private supervised transport or launch credential; body/rate/concurrency limits. |
| C9  | Medium 9/10           | Fallback freshness is applied inconsistently and loses actual age.                                     | Validate freshness for every candidate and expose selected source/actual age.    |
| C10 | Medium 9/10           | Shell hard-codes five panels and ignores persisted multi-instance composition.                         | Registry-driven Workspace→Dock reconciliation.                                   |
| C11 | Medium 8/10           | Full-frame render primitives have no demonstrated 10x allocation/frame bounds.                         | Coalescing, dirty work, reusable buffers and native benchmark evidence.          |
| C12 | Medium 10/10          | Native tests are far below breadth/fault contracts.                                                    | Authority-aligned property/fault/integration/security/perf/E2E suites.           |

## CODEX SAYS (eng — architecture challenge)

Codex ran after Claude with the exact filesystem-boundary prefix and only CEO+Design consensus as prior context. **11 findings: 2 blockers, 6 critical, 3 high.**

| #   | Severity / confidence | Finding                                                                                     | Required correction                                                                    |
| --- | --------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| X1  | Blocker 10/10         | Logical capability rows and directory refs cannot prove every source record mapped.         | Immutable non-gating source ledger with zero unmapped/multiply-owned paths.            |
| X2  | Blocker 10/10         | Behavior matrix uses unqualified `FR-1..18` despite two namespaces.                         | Version schema; require `prd_namespace`, canonical `fr_ref`, probe/authority versions. |
| X3  | Critical 10/10        | Domain Workspace changes do not reconcile mounted Dock views/subscriptions.                 | Single WorkspaceRuntime/Reconciler with atomic switch and late-frame rejection.        |
| X4  | Critical 10/10        | Persistence makes torn/corrupt data look like default success.                              | Transactional storage and visible recovery/quarantine.                                 |
| X5  | High 10/10            | DataMode, RenderStatusKind and other axes are incompatible/lossy.                           | Orthogonal typed state machines and total tested projections.                          |
| X6  | Critical 10/10        | Legacy generic Web panel accepts arbitrary URLs with script/same-origin/popups.             | No generic first-release loader; signed exact-origin isolated exceptions only.         |
| X7  | Critical 10/10        | PAPER exposes unlock/ARMED/Allowed/prefix-token semantics.                                  | Reject-only compiled namespace; remove ordinary transition/allow affordances.          |
| X8  | High 9/10             | Hot DataFeed/transport is synchronous with no backpressure/lifecycle contract.              | Bounded async channels, coalescing, priorities, disposal and overload states.          |
| X9  | High 9/10             | Fixed web pixel thresholds conflate canonical structure with Native reflow/accessibility.   | Keep one authority; split structural/native-state/scale-accessibility evidence modes.  |
| X10 | Critical 10/10        | No executable Windows packaging/signing/rollback; VBT dependency is external editable path. | Self-contained reproducible signed release architecture and drills.                    |
| X11 | Critical 10/10        | Safety tests assert a manufactured empty field, not observed zero external effects.         | Effect spies/process deny tests across network/files/audit/IPC/providers.              |

## ENG DUAL VOICES — CONSENSUS TABLE

| Dimension                       | Claude             | Codex   | Consensus                                                                                               |
| ------------------------------- | ------------------ | ------- | ------------------------------------------------------------------------------------------------------- |
| 1. Architecture sound?          | RED                | BLOCKED | **CONFIRMED:** crate direction is good; runtime/authority/persistence/process contracts are incomplete. |
| 2. Test coverage sufficient?    | RED                | BLOCKED | **CONFIRMED:** 36 Rust tests and legacy oracles cannot close full-breadth/fault evidence.               |
| 3. Performance risks addressed? | RED                | BLOCKED | **CONFIRMED:** unbounded cold work and unproven synchronous hot fan-out violate 10x budgets.            |
| 4. Security threats covered?    | RED                | BLOCKED | **CONFIRMED:** reject-only core helps, but Web/service/effect/auth boundaries lack proof.               |
| 5. Error paths handled?         | RED                | BLOCKED | **CONFIRMED:** synthetic success, provenance races and silent persistence fallback fail honesty.        |
| 6. Deployment risk manageable?  | RED / gate pending | BLOCKED | **CONFIRMED:** no reproducible signed package/update/rollback boundary exists.                          |

Consensus: **6/6 confirmed, 0 disagreements.** Both voices preserve D1=A and identify **0 new User Challenges**. Their recommendations change mechanisms, contracts and evidence, not scope.

## Section 1 — Architecture Review

1. **[P0] (confidence 10/10) `vbt_api.rs:239-253,305-315`** quotes `data_source.unwrap_or_else(|| "synthetic".into())` followed by `mode: crate::DataMode::Live`. This is an existing false-LIVE bug and immediate release blocker. Map source/freshness at the Rust trust boundary; unknown fails closed.
2. **[P0] (10/10) `services/vbt-service/main.py:64-67,219-257,553-625`** quotes `_last_data_source: str = "synthetic"` and mutates/reads it around CPU-heavy requests. FastAPI sync endpoints can overlap, so provenance is request-racy. Return `LoadedOhlcv { frame, provenance }`.
3. **[P0] (10/10) `katana-app/src/lib.rs:393-480,570-575,592-594`** mounts a captured five-kind Workspace once; later symbol/workspace changes never reconcile views. Add one reconciler; panel subscriptions key by instance and reject obsolete sequence/context.
4. **[P0] (10/10) `katana-app/src/lib.rs:70-103,610-617`** silently defaults on read/parse failure and directly overwrites only at Drop. Introduce transaction, lock, backup, checksum, quarantine and warning-bearing load result.
5. **[P0] (10/10) `behavior-parity-matrix.json:3-14`** uses unqualified `FR-1`; `capability-parity-matrix.json:17-28,37` has pending hashes and directory refs. Freeze source ledger and namespaced authority schema before adding absorption evidence.
6. **[P0] (10/10) `katana-domain/src/lib.rs:3110-3123,3184-3214,3276-3292`** lacks envelope binding, accepts prefix tokens and accepts prebuilt verdicts. Seal the boundary while preserving reject-only behavior.
7. **[P0] (10/10) `web-embed.tsx:27-44,99-105`** loads arbitrary HTTPS and enables scripts/same-origin/popups. First release must remove the generic route; later exact-origin exceptions need isolated signed manifests and hostile tests.
8. **[P1] (10/10) `katana-data/src/modes.rs:14-22,37-42,85-107`; `transport.rs:42-55`** provides synchronous fan-out and I/O without unsubscribe/backpressure/cancel. Define bounded hot/cold scheduling and overload semantics.
9. **[P0] (10/10) `katana-app/Cargo.toml:1-15`; `services/vbt-service/pyproject.toml:12-13`** contains no packaging/signing/update contract and depends on an external editable vectorbt path. Freeze self-contained Windows distribution and rollback architecture.

Distribution failure scenario: a signed binary installs without the external VBT path/resources, starts partially, then rollback cannot read newer Workspace data. The plan now requires clean-machine packaging, bundled/licensed dependency decision, resource health, compatible reader/writer matrix and rollback drill.

## Section 2 — Code Quality, DRY, Naming and Coupling

1. **[P1] (10/10) state duplication.** `katana-domain::PanelMode` has four values; `katana-data::DataMode` has six; `katana-render::RenderStatusKind` has six different values and is aliased as `DataStatus`; `QuantDataState` introduces another vocabulary and maps Replay/Stale/Partial to Ready. Replace cross-axis aliases with orthogonal state types and one exhaustive projection module. Keep projection types only where they add render semantics.
2. **[P1] (10/10) `DataError` is not actionable.** `katana-data/src/lib.rs:200-203` quotes `write!(f, "{self:?}")`. Define stable error code, affected path/scope, retryability, cause and user-safe message; retain diagnostic source without debug-only UI text.
3. **[P1] (10/10) command acceptance is misleading.** `katana-app/src/lib.rs:564-581` mutates only `BareSymbol`; every other parsed intent falls through to summary/last step and can appear accepted. A typed executor returns Executed, Rejected, Unavailable or Failed with owner/run/evidence.
4. **[P1] (10/10) fixture composition is coupled to production Shell.** `default_workspace` seeds 14 types, `Shell::new` loops five literals, and `dispatch_panel` can return `Pending` for known types. Move fixture assembly behind Workspace data and a registry view factory; `Pending` means not implemented, while user state is `UNAVAILABLE/BLOCKED`.
5. **[P0] (9/10) DOM invents rows.** `market_panels.rs:600-622` pads short books with synthetic prices and zero quantity. For real/partial data, render only observed rows plus explicit missing slots without fabricated price levels; add short/empty-book tests.
6. **[P1] (9/10) hot-path allocation/copy.** `table_panels.rs:326-340` clones every visible row set, including selection; render/orderflow buffers repeatedly `drain(0..excess)`; chart `append_candle` has no cap. Use borrowed/filter index views, stable IDs and ring/deque buffers with measured caps.
7. **[P1] (10/10) shallow evidence validator.** `validate-visual-evidence.py:16-47` checks manifest/reference existence and pending statuses but does not read native image hashes/dimensions, comparison report, keypoints, colors or changed-pixel thresholds. Extend the sole validator; do not add a new checklist.
8. **[P2] (10/10) stale external CEO artifact.** Canonical PRD records D1=A, but the CEO plan frontmatter remains `status: ACTIVE` and its first scope table still shows UC-1..4 pending/conditional. Correct that external artifact through a reconciliation task; canonical PRD wins meanwhile.
9. **[P1] (8/10) module concentration.** `katana-domain/src/lib.rs` (3,413 lines), `katana-render/src/lib.rs` (2,237) and `quant_panels.rs` (2,086) contain several stable subdomains. Split within existing crates by contract/state machine while preserving a boring public facade. Do not create more crates or generic framework layers.

No DRY issue was found in the crate dependency direction: domain/data/render/theme/panels/app ownership is coherent and should be reused. The DRY defects are duplicated state vocabularies, hard-coded registry composition, and repeated evidence/state interpretation.

## Section 3 — Test Review (Never Compressed)

### Test Framework and Existing Coverage Census

- Six Cargo members; **9 Rust test modules/groups and 36 test functions**: domain 6, data 3, panels 12, render 5, theme 4, app 6.
- Direct Rust test gaps: `katana-data/src/{transport,fallback,vbt_api,market_api,records,modes}.rs`, `katana-panels/src/table_panels.rs`, and `katana-app/src/main.rs`.
- **36 legacy frontend test files, 141 `describe` groups, 508 cases** were independently counted. They are migration oracles only.
- `vitest.config.ts` uses Node and explicitly excludes component rendering proof. Five `tests/visual` files are deterministic data/soak regressions, not browser or Native pixels.
- VBT Python service has no project-owned test suite. `vbt-backtest.json` and all four migration fixtures are not consumed by current Rust tests.
- Canonical evidence remains 42/42 panel rows pending, 18/18 behavior rows pending, 27/27 component checks missing and visual/reference blocked.

### Every New UX Flow

| UX flow                                            | Existing Native coverage             | Missing coverage                                                              | Auto-decision                         |
| -------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------- |
| Startup, recover, switch and save Workspace        | basic invalid/default + round-trip   | warning/quarantine, all versions, Dock restore, save faults, restart/rollback | Add property/fault/integration/E2E    |
| GO/Watchlist→A; local B/C/D/Independent            | one domain routing test              | mounted-view update, rapid changes, late frames, focus/viewport               | Add unit matrix + reconciler E2E      |
| Panel add/remove/move/split/tab/multi-instance     | selected domain transitions          | all container/layout/focus/subscription branches                              | Add property + Dock integration       |
| Chart/Security/research/screener→Research Artifact | chart incremental test; no full flow | provider/state/why-ranked/save failure/recovery                               | Add component + cross-service E2E     |
| Portfolio/risk/PAPER intent                        | pure rejected verdict tests          | bound intent, audit failure, duplicate/expired, observed zero effects         | Add critical effect-spy/process tests |
| F&O hypothetical multi-leg analysis                | none Native                          | unit/currency/missing legs/numerical oracle/state/recovery                    | Add contract/property/E2E             |
| Backtest/model/stat/portfolio labs                 | 3 quant smoke tests                  | VBT service/client, jobs, source, oracle, cancel/retry/restart/save           | Add critical contract/integration/E2E |
| News/sentiment/timeline/alerts                     | none Native                          | method/source, dedup, TEST→delivery, reconnect and audit                      | Add contract/integration/E2E          |
| AI research/debate/Strategy Lab                    | none                                 | per-call auth, injection, tool faults, citations, uncertainty, explicit save  | Add security tests + eval + E2E       |
| Plugin unavailable/future lifecycle                | design contract                      | no-load first release; later signature/sandbox/quarantine/revoke              | Add default-deny + lifecycle security |
| Ops/compliance/admin                               | none                                 | unknown/stale health, kill/retry, audit/rollback, dashboard failure           | Add integration/E2E                   |
| Local auth/settings/provider degradation           | local store only                     | local/team split, secret handling, precedence, provider fallback              | Add boundary/security/E2E             |
| Reference/accessibility/responsive                 | planning artifacts only              | graybox/native captures/UIA/Narrator/scale/DPI/reduced motion                 | Add native evidence suites            |
| Install/update/rollback                            | none                                 | signed clean install, package health, state upgrade/downgrade                 | Add release E2E                       |

### Every New Data Flow

| Data flow                                 | Branches that must execute                                                                 | Existing test         | Gap decision                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------- | ---------------------------------------------- |
| Provider→transport→parser→DataStatus      | 2xx/non-2xx, timeout, network, invalid JSON, empty, malformed, stale, future, out-of-order | 3 selected data tests | Add complete contract/property/fault suite     |
| Primary→backup→previous→empty             | healthy/expired each source, actual age, both fail                                         | none                  | Add timestamp/source matrix                    |
| Fixture/replay→subscribers                | play/pause/step, slow consumer, dispose, burst, reconnect                                  | one replay unit       | Add bounded-channel integration/perf           |
| VBT provider/cache/synthetic→service→Rust | yahoo/binance/synthetic/unknown, cache hit/miss, concurrent request, timeout               | none                  | Add service/client concurrency and trust suite |
| Workspace bytes→migration→Dock→save       | v0/v1/v2/future/corrupt, duplicate, active mismatch, torn write                            | 3 narrow tests        | Add golden/property/filesystem fault/E2E       |
| PanelInstance/group/config→subscriptions  | create/update/remove/switch/late frame                                                     | none                  | Add reconciler state-machine suite             |
| Run→queue→compute→artifact                | validate/quota/queue/cancel/crash/retry/immutable lineage                                  | none                  | Add job integration/recovery/perf              |
| AI context→tool→result→explicit save      | authorized/denied/injection/partial/provider/save                                          | none                  | Add security+eval+attribution E2E              |
| Alert rule→trigger→dedup→delivery→audit   | test/trigger/partial/fail/suppress/reconnect                                               | none Native           | Add contract/integration/E2E                   |
| Evidence bundle→authority graph→verdict   | namespace, missing/dangling/stale/revoked/hash conflict                                    | shallow validator     | Add schema/property/release integration        |

### Every New or Changed Codepath

| Codepath                        | Existing coverage                      | Missing branches and required test                                                  |
| ------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------- |
| Source ledger/capability graph  | none                                   | zero/multiple mapping, dirty overlay, duplicate IDs/hashes, owner/exit, namespace   |
| Panel registry/dispatch         | cardinality + selected kinds           | all 42 fields/settings/aliases/forms, known blocked, unknown future                 |
| WorkspaceRuntime/Reconciler     | absent                                 | initial/diff/tab/switch/group/dispose/late frame/focus/viewport                     |
| GO parser + executor            | parser behaviors; app bare symbol only | every intent outcome, unavailable, cancel, stale context, error ownership           |
| Migration                       | one malformed unknown case             | every fixture, arbitrary ordering, duplicates, opaque unknown, round-trip/downgrade |
| WorkspaceStore                  | invalid/default + basic round-trip     | missing/corrupt distinction, lock, temp/flush/replace, disk-full, backup, crash     |
| Status algebra/projection       | selected fixture/live/replay labels    | empty/disconnected/unavailable, mixed axes, synthetic, reconnect, total mapping     |
| Fallback/SnapshotGate           | none                                   | primary/backup/previous/empty, expired backup, actual age, duplicate/future         |
| Market transport/client         | parser indirect                        | HTTP/network/timeout/cancel, malformed/partial/empty, bounds                        |
| VBT Rust/service                | none                                   | defaults, health, source trust, concurrency, limits, cache, cancel, NaN/Inf, oracle |
| RiskGate/effect boundary        | pure rejection                         | envelope binding, nonce/expiry/actor/env/hash, fault, audit, zero port calls        |
| TablePanelViewModel             | none                                   | filter/sort/select/focus/virtualization/config/0/1/5000/allocation                  |
| OrderBook rows                  | one full fixture                       | short/empty/invalid book without invented prices                                    |
| Chart/orderflow/heatmap render  | 5 render + panel tests                 | candle bound, burst, allocation/frame, all states, nine charts, resize/DPI          |
| Visual validator                | no validator test                      | native bytes/dims/hash/report/threshold/masks/theme/fixture/staleness               |
| Windows package/update/rollback | none                                   | clean/offline install, signing, services/resources, upgrade/downgrade/recovery      |

### Branch Families

| Branch family          | Required cases                                                                          | Coverage decision               |
| ---------------------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| Data truth             | LIVE/STALE/REPLAY/FIXTURE/PARTIAL/EMPTY/ERROR/DISCONNECTED/UNAVAILABLE + mixed axes     | Exhaustive table/property tests |
| Capability disposition | Adopt/Adapt/Replace/Reject/Internal/Deprecated/Blocked                                  | Authority schema tests          |
| Panel availability     | implemented/known-blocked/unknown/future/disabled/revoked                               | Registry + UI contract tests    |
| Link routing           | A/B/C/D/Independent, bare GO, panel local, missing group, rapid change                  | Domain + integration            |
| Task lifecycle         | queued/running/succeeded/partial/failed/cancelled/invalid/retry/resume/crash            | Job integration                 |
| Risk/authorization     | locked/replay/duplicate/expired/malformed/cross-env/audit fail/gate crash               | Critical security/fault         |
| Persistence            | missing/valid/corrupt/future/torn/locked/disk-full/backup/downgrade                     | Property/filesystem/E2E         |
| Provider               | primary/backup/cache/synthetic/unknown/timeout/429/schema drift/reconnect               | Contract/fault/perf             |
| UI interaction         | initial/refresh/empty/partial/error/denied/success/recovery/navigate away/double action | Component/E2E                   |
| Evidence               | missing/stale/revoked/hash mismatch/wrong namespace/threshold fail/capture error/pass   | Authority integration           |
| Responsive/a11y        | canonical/minimum/200%/DPI move/CJK/UIA/Narrator/reduced motion                         | Native evidence                 |
| Deployment             | clean install/upgrade/rollback/offline/missing resource/service fail/newer data         | Release E2E                     |

### Coverage Quality and Test-Gap Decisions

Existing Rust tests are useful ★★/★★★ unit seeds for selected invariants, but no percentage is presented because most planned full-breadth paths do not exist yet. Every gap above was auto-decided **ADD**, not defer. E2E applies to the ten journey families, persistence, security boundaries and release flows. Unit/property tests cover pure state/parser/migration/render logic. Contract/integration tests cover providers, VBT, jobs, authorities and processes. Performance tests cover hot/cold workloads. Visual/component/accessibility evidence uses the existing authorities.

AI requires both deterministic security tests and quality evals: citation/grounding, analysis-not-fact, uncertainty/counterevidence, prompt/tool injection, read-only tool/argument selection, partial/provider failure and bounded-compute reproducibility against frozen provider/model/version fixtures.

External test plan: `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/Administrator-main-eng-review-test-plan-20260824-200500.md`.

## Section 4 — Performance Review

1. **Hot fan-out/backpressure:** `DataFeed` holds synchronous callback vectors and invokes each subscriber inline; `DataTransport::send` is synchronous. Require bounded per-symbol channels, latest-value coalescing for quotes, lossless bounded sequencing only where contractually required, priority separation, queue age/depth metrics, cancellation and explicit overload `STALE/PARTIAL/ERROR`.
2. **Subscriber lifecycle:** subscriptions have no returned disposal token in `DataFeed::subscribe`; panel close/workspace switch can retain callbacks or receive late frames. WorkspaceRuntime owns cancellation keyed by PanelInstance/run/context generation.
3. **Render allocations:** full owned `RenderFrame` primitives, cloned strings/series and repeated `drain(0..excess)` can churn under nine charts/orderflow. Use reusable capacity, borrowed/interned labels, dirty/visible-range work and ring/deque buffers; measure rather than assume.
4. **Unbounded structures:** chart candle append has no production cap; VBT `_mem_cache` has TTL checks but no entry/byte eviction; table filtering clones full rows; run/artifact histories have no implemented bounds. Every structure must declare count+byte+age limits and eviction provenance.
5. **Provider amplification:** market clients have timeouts but no retry/backoff/single-flight/circuit-breaker ownership. A reconnect storm or many panels can duplicate upstream work. One provider coordinator owns dedupe, bounded waterfall, jitter and license quotas.
6. **Cold compute:** `/sweep` runs up to 400 sequential portfolios on a request worker; bars/params/init cash are unbounded; client timeout does not cancel service work. Queue jobs with finite validation, concurrency/memory/CPU quotas, cancellation and immutable attempts.
7. **Cache/storage:** VBT disk CSV writes are best-effort/non-atomic and cache provenance has no retrieved time; Workspace serializes the whole archive synchronously and only at Drop. Separate hot/cold storage ownership, atomic writes and visible save latency.
8. **Native budgets:** NFR p95 frame ≤16.7ms and visible update ≤250ms have no Native benchmark. Canonical workload is nine charts plus Watchlist/DOM/Tape/Footprint/Liquidity, one cold run, burst/reconnect and 200%/DPI movement; record startup, update, frame, queue, allocation, CPU/GPU, RSS and cleanup.
9. **Soak:** legacy Node fast-forward tests prove selected data bounds, not GPUI pixels/resources. Require short detector suite plus extended Native soak with canonical screenshots/state checks, heap/handle/thread/subscriber counts and post-close cleanup.
10. **N+1/database:** no ORM/database loop exists in the current Rust kernel, so no concrete N+1 was found. Future cold-data stores must batch artifact/list/history reads and paginate/virtualize; do not add caching without a measured query problem.

### Performance Gate

No numeric budget is marked passed. The architecture must define the workload/hardware and instrument it before optimization. Avoidable hot-path copies/front drains are source-backed findings and should be removed before scale testing, not hidden behind a larger cache.

## Failure Modes Registry

| ID     | Failure mode                                                           |             Severity | Existing handling/test                                | User-visible outcome today                   | Required closure                             |
| ------ | ---------------------------------------------------------------------- | -------------------: | ----------------------------------------------------- | -------------------------------------------- | -------------------------------------------- |
| EFM-1  | Synthetic VBT result labeled LIVE                                      |     **Critical gap** | None; no VBT tests                                    | Plausible complete live research             | Source trust mapping + contract tests        |
| EFM-2  | Concurrent VBT requests swap `_last_data_source`                       |     **Critical gap** | None                                                  | Wrong silent provenance                      | Request-scoped provenance + concurrency test |
| EFM-3  | Torn/direct Workspace write then silent default                        |     **Critical gap** | Default fallback test normalizes loss; stderr on save | User sees plausible default, loses work      | Transaction/backup/quarantine/fault suite    |
| EFM-4  | Workspace/GO state changes but mounted views remain old                |     **Critical gap** | No reconciler/test                                    | Shell and panels disagree silently           | Reconciler + late-frame E2E                  |
| EFM-5  | Source ledger incomplete or FR namespace misbound                      |     **Critical gap** | Authority blocked; no schema validator                | False full-breadth/release verdict           | Ledger + qualified schema/property tests     |
| EFM-6  | Caller/effect runs outside pure RiskGate assertion                     |     **Critical gap** | Return-value tests only                               | Potential unobserved durable/external effect | Sealed port + effect-spy/process tests       |
| EFM-7  | Generic Web embed navigates hostile origin/protocol/popup              |     **Critical gap** | Referrer policy/sandbox only; no security suite       | Exfiltration/phishing/bridge bypass          | Remove generic route + hostile fuzz          |
| EFM-8  | Visual validator passes statuses without computing declared comparison |     **Critical gap** | No validator tests/report                             | False visual evidence pass possible          | Hash/dimension/diff/threshold validation     |
| EFM-9  | Short DOM book padded with invented prices                             |     **Critical gap** | Full 14-level fixture only                            | Fabricated ladder levels appear real         | No invented rows + partial-state test        |
| EFM-10 | Known panel maps Pending and disappears/looks empty                    |                 High | Selected dispatch test                                | Capability appears blank rather than blocked | Registry-driven UNAVAILABLE + evidence       |
| EFM-11 | Command parsed but not executed                                        |                 High | Feedback only                                         | “Accepted” with no action                    | Typed execution result + integration         |
| EFM-12 | Expired backup appears PARTIAL not STALE                               |                 High | No fallback tests                                     | Misleading freshness                         | Total fallback age/source matrix             |
| EFM-13 | 10x hot burst blocks synchronous subscriber chain                      |                 High | Legacy deterministic soaks only                       | Frozen shell/stale-but-unlabeled data        | Backpressure/coalescing/perf evidence        |
| EFM-14 | Client timeout leaves 400-combo VBT work running                       |                 High | Request timeout only                                  | Queue starvation/resource exhaustion         | Cancelable job service/quotas                |
| EFM-15 | Unknown future panel dropped then save persists deletion               |                 High | Migration test expects drop                           | Rollback cannot recover layout/config        | Opaque round-trip blocked record             |
| EFM-16 | Missing fonts/icons/external vectorbt on clean machine                 |                 High | Theme records resources unbundled                     | Partial startup or broken UI/service         | Package resources/deps + clean install       |
| EFM-17 | AI/plugin/tool mutation bypass                                         | Critical future gate | No implementation/evidence                            | Must remain unavailable                      | Per-call auth + zero-effect security/evals   |
| EFM-18 | Accessibility/scale/reduced motion regression                          |            High gate | Design only; 27 checks missing                        | Unusable/inaccessible native surface         | UIA/Narrator/focus/scale/motion receipts     |

Critical-gap definition was applied literally: EFM-1..9 have no sufficient test and no safe handling and can be silent or falsely reassuring. EFM-17 remains unavailable and becomes critical only before that capability enables.

## Engineering NOT in Scope

- Reducing, splitting away or removing any D1=A product domain.
- Rewriting vectorbtpro in Rust; the supervised external compute seam remains.
- Creating new crates, a generic UI framework, a second shell or a fourth release authority.
- Real orders, mutable simulated fills, write-class AI, first-release plugins/scripts, or a generic Web browser.
- Optimizing without the canonical measured workload; speculative cache/framework work is rejected.
- Editing source, baselines, root foundations or design-pipeline evidence during this review.
- Claiming implementation, visual, accessibility, performance, security, packaging or release readiness.

## TODOs.md Updates

No `TODOS.md` was created or changed. Every genuine blast-radius finding is required to lift `implementation_gate` and is captured as a P0/P1 implementation task or evidence blocker. Deferring one to a follow-up would silently weaken completeness.

## Worktree Parallelization Strategy

| Step                                                 | Modules                                      | Depends on                   |
| ---------------------------------------------------- | -------------------------------------------- | ---------------------------- |
| A. Authority/source ledger                           | PRD artifacts, migration/baseline validators | canonical IDs/D1             |
| B. Domain status/RiskGate/migration                  | `katana-domain/`                             | authority contracts          |
| C. Data/provider/hot channels                        | `katana-data/`                               | status contract              |
| D. VBT service/client/jobs                           | `services/vbt-service/`, data client         | status/provenance contract   |
| E. Render buffers/bench harness                      | `katana-render/`                             | workload + status projection |
| F. Theme/resources/package metadata                  | `katana-theme/`, release tooling             | distribution decision        |
| G1-G4. Table/market/orderflow/quant panels           | separate `katana-panels` modules             | B+C+E stable APIs            |
| H. WorkspaceRuntime/Shell/persistence                | `katana-app/`                                | B+C+G contracts              |
| I. Design/reference/component/accessibility evidence | design artifacts, evidence adapters          | relevant views integrated    |
| J. Windows package/update/rollback                   | release/CI/service layout                    | H + D + resources            |
| K. Authority aggregation/cutover                     | baseline authorities                         | all required evidence        |

Parallel lanes:

- Lane A: authority/source schema → aggregation validator.
- Lane B: domain state/RiskGate/migration.
- Lane C: data/hot channels → VBT client; Lane D: VBT service/jobs runs parallel after shared provenance contract.
- Lane E: render buffers/bench; Lane F: theme/resources/package metadata in parallel.
- Wave after B/C/E: panel lanes G1 table, G2 market, G3 orderflow, G4 quant in parallel worktrees with one integration owner.
- H Shell/WorkspaceRuntime is the serialized mutation boundary after panel factories/contracts stabilize.
- I evidence lanes can prepare schemas concurrently but final receipts wait for H/G/J.
- J packaging waits on runtime/service/resource layout; K cutover waits on every required authority.

Conflict flags: all panel lanes share `katana-panels/src/lib.rs`; only the integration owner edits it. Authority lanes share matrix schemas; one authority owner merges. Shell/persistence/reconciler all touch `katana-app`; keep them one sequential lane.

## Engineering Implementation Tasks

- [ ] **ENG-T1 (P0, human: ~3d / CC: ~4h)** — Authority — freeze source-record ledger, qualified FR schemas, evidence DAG and full validator.
- [ ] **ENG-T2 (P0, human: ~4d / CC: ~5h)** — Runtime — implement registry-driven WorkspaceRuntime/Reconciler and typed command execution.
- [ ] **ENG-T3 (P0, human: ~3d / CC: ~4h)** — Persistence — transactional store, opaque future records, warning/quarantine and rollback corpus.
- [ ] **ENG-T4 (P0, human: ~3d / CC: ~4h)** — Truth model — orthogonal status algebra, exhaustive projections, fallback/source honesty and no synthetic LIVE.
- [ ] **ENG-T5 (P0, human: ~4d / CC: ~5h)** — Safety — sealed reject-only RiskGate envelope/effect ports and observed zero-effect fault suite.
- [ ] **ENG-T6 (P0, human: ~4d / CC: ~5h)** — VBT — request-scoped provenance, explicit fixture mode, bounded queue/cancel/cache/auth/audit and numerical tests.
- [ ] **ENG-T7 (P1, human: ~4d / CC: ~5h)** — Hot performance — bounded channels/subscribers/buffers, allocation fixes and canonical Native benchmarks/soak.
- [ ] **ENG-T8 (P0, human: ~2d / CC: ~3h)** — Security — remove generic Web loading and fuzz exact-origin browser/provider/import/export/service boundaries.
- [ ] **ENG-T9 (P1, human: ~5d / CC: ~6h)** — Panels — complete 42-spec availability, table/DOM correctness and four parallel panel lanes without placeholders.
- [ ] **ENG-T10 (P1, human: ~5d / CC: ~6h)** — Evidence — close component/reference/visual/UIA/Narrator/scale/DPI/motion gates in existing authorities.
- [ ] **ENG-T11 (P0, human: ~3d / CC: ~4h)** — Distribution — reproducible self-contained signed Windows installer/update/rollback with VBT/resources/SBOM.
- [ ] **ENG-T12 (P1, human: ~5d / CC: ~6h)** — Verification — implement the external test plan across all ten journey families and authority rows.
- [ ] **ENG-T13 (P2, human: ~30m / CC: ~10m)** — Artifact hygiene — reconcile external CEO plan conditional/PENDING rows to canonical D1=A.

Machine-readable tasks: `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/tasks-eng-review-20260824-201500.jsonl`.

## Engineering Scorecard and Completion Summary

| Dimension                            | Current score | Finding count / evidence                                                                |
| ------------------------------------ | ------------: | --------------------------------------------------------------------------------------- |
| Architecture                         |        4.0/10 | 9 primary issues; crate direction good, runtime/process/authority boundaries incomplete |
| Code quality                         |        5.0/10 | 9 findings; strong ownership, duplicated/lossy states and hard-coded integration        |
| Test readiness                       |        2.5/10 | 17 gap families; 36 Rust tests vs full pending authority                                |
| Performance evidence                 |        3.0/10 | 10 issues; no Native canonical benchmark/soak                                           |
| Security                             |        3.5/10 | Web/service/effect boundaries and zero-effect proof blocked                             |
| Error/recovery                       |        3.0/10 | false LIVE, provenance race, silent persistence and stale views                         |
| Deployment                           |        2.0/10 | no self-contained signed package/update/rollback                                        |
| **Overall implementation readiness** |    **3.3/10** | `implementation_gate` correctly remains pending                                         |

```text
+====================================================================+
|       ENGINEERING PLAN REVIEW — COMPLETION SUMMARY                 |
+====================================================================+
| Step 0 scope          | Full breadth accepted as-is (D1=A)         |
| Architecture          | 9 primary issues                           |
| Code quality          | 9 findings                                 |
| Test review           | full diagrams; 17 gap families, all ADD    |
| Performance           | 10 issues; no budgets marked passed        |
| Failure modes         | 18 registered; 9 current critical gaps     |
| Dual voices           | Claude 12; Codex 11; consensus 6/6         |
| Taste decisions       | 3                                          |
| User Challenges       | 0                                          |
| TODOs.md              | unchanged; 0 honest deferrals              |
| Parallelization       | 11 steps; 6 early parallel lanes + gates   |
| Lake score            | 17/17 test gap families chose completeness |
| Test plan             | Administrator-main-eng-review-test-plan... |
| Implementation gate   | PENDING, unchanged                         |
+====================================================================+
```

## Phase 3 Transition Summary

**Phase 3 complete.** Codex: 11 concerns. Claude subagent: 12 issues. Consensus: **6/6 confirmed, 0 disagreements**. Test review enumerated every new UX flow, data flow, codepath and branch family; all 17 gap families were auto-decided ADD. External test plan and machine-readable tasks were written. D1=A and all fixed invariants remain authoritative. `status: final` and `implementation_gate: pending` remain unchanged. **Ready to pass to Phase 3.5 in a later turn; DX has not started.**

## Phase 3.5 — Developer Experience Review (DX POLISH)

### Step 0A — Primary Developer Persona

```text
TARGET DEVELOPER PERSONA
========================
Who:       Internal Windows-native quantitative product/platform engineer
Context:   Adds or repairs one full-breadth capability across Rust/GPUI,
           provider/VBT seams, evidence authorities and Windows release gates
Tolerance: <5 minutes to an honest deterministic Native fixture on a supported
           developer image; one command to diagnose missing prerequisites
Expects:   Native-first README, locked toolchains, one DX command family,
           exact modes/provenance, focused tests, structured errors,
           support bundle, signed package and reversible migration
```

Evidence: Cargo defaults to `katana-app`; Rust 1.97.1 and `x86_64-pc-windows-msvc` are pinned; GPUI is the sole primary client; external VBT/TDX/TV and legacy TS are optional seams/oracles. The repository entrance incorrectly targets a Next/v0 frontend developer.

### Step 0B — Developer Empathy Narrative

I open the repository expecting a Windows-native KATANAview workstation. The README tells me it is a v0-generated Next.js project, offers three package managers without an install step, and sends me to `localhost:3000`. Nothing mentions Rust, MSVC, the Windows SDK, `katana-app`, or the five-view Native fixture. I inspect Cargo myself, notice the default member and pinned Windows target, and infer `cargo run -p katana-app`. When it works, the deterministic fixture is the first moment the architecture feels real, but I had to reverse-engineer the supported path.

Going further becomes archaeology again. VBT depends on a licensed tree three directories outside the checkout. TDX assumes a local service on port 7788 without launch instructions. TV silently looks for a sibling vendor checkout. Tests, component checks, visual evidence and packaging all use different commands. When something fails, I get raw `Debug`, stderr, FastAPI `detail`, or a boolean health result without a shared code, fix, docs link or correlation ID. The repository has good primitives—locked toolchains, fixtures, typed seams, authority matrices and state overrides—but no coherent developer journey. One Native-first PowerShell front door and one documentation spine would turn those pieces into a trustworthy product-maintainer workflow.

### Step 0C — Competitive DX Benchmark

| Tool/reference     | Supported first path                                     | Notable DX choice                                                  | Source                                                              |
| ------------------ | -------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Rust/Cargo         | `cargo new` → `cargo run` after toolchain install        | One canonical build/run vocabulary                                 | [Rust Getting Started](https://www.rust-lang.org/learn/get-started) |
| Tauri              | Explicit Windows C++/SDK/Rust prerequisites → create/run | Prerequisites are first-class, not discovered from compiler errors | [Tauri prerequisites](https://tauri.app/start/prerequisites/)       |
| uv                 | install uv → `uv sync --locked` → `uv run ...`           | Lock-aware Python/runtime bootstrap without manual venv activation | [uv projects](https://docs.astral.sh/uv/guides/projects/)           |
| KATANAview current | README → Next/v0 browser                                 | Wrong primary runtime; Native path inferred                        | `README.md`, Cargo                                                  |
| KATANAview target  | `dev.ps1 doctor` → `dev.ps1 up --fixture ...`            | One Native front door, honest optional seams, evidence receipt     | This review                                                         |

Target tier: **competitive under five minutes on the declared supported Windows developer image**. A completely unprepared Windows machine has a separate, honest MSVC/Rust bootstrap budget; it is not relabeled as a five-minute path.

### Step 0D — Magical Moment

The magical moment is a Native KATANAview window showing Watchlist, Chart, DOM, Tape and Footprint on one deterministic clock, with `SOURCE FIXTURE`, `PAPER · LOCKED`, and GO→A visibly correct. Delivery vehicle: one copy-paste PowerShell command. No browser sandbox, provider credential or VBT license is required. The command prints the exact fixture, state directory, build/version, evidence scope and the fact that 42/42 panel and 18/18 behavior authority rows remain pending.

### Step 0E — Mode

**DX POLISH.** Full product scope is correct and fixed. This phase makes every existing developer touchpoint explicit, consistent, diagnosable and measurable; it does not add another runtime or reduce D1=A breadth.

### Step 0F — Current and Target TTHW

**Current documented Native TTHW: BLOCKED / unbounded.** The only documented path is:

1. Clone from an unspecified URL.
2. Choose npm, yarn or pnpm.
3. Run a dev script without a documented install.
4. Open the legacy browser runtime.
5. Discover Cargo/Native entry by repository inspection.
6. Discover MSVC/SDK prerequisites from build failures.
7. Discover optional VBT/TDX/TV dependencies from source and sibling paths.

That path never reaches a supported Native hello world by following the docs.

**Target supported prepared-checkout TTHW: ≤5 minutes, three commands/steps.**

```powershell
git clone <canonical-url> KATANAview; cd KATANAview
.\scripts\dev.ps1 doctor
.\scripts\dev.ps1 up --fixture default-workspace-AAPL
```

Time budget: clone ≤60s, doctor ≤30s, locked bootstrap/build+launch ≤210s on the published developer image. Expected output names Rust/MSVC versions, build hash, state path, fixture/mode and the five mounted surfaces before opening the Native window. CI measures median/p95 and fails the supported-path budget. First-machine bootstrap documents the longer MSVC/Rust install separately. A signed evaluator fixture package must also reach the same honest window in under five minutes without source build.

### Step 0F — Nine-Stage Developer Journey Map

| Stage                      | Developer does today                   | Current friction                                                             | DX POLISH target                                                 | State   |
| -------------------------- | -------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------- |
| 1. Discover                | Reads root README                      | Next/v0 identity; Native absent                                              | Native product/status first; legacy clearly optional             | BLOCKED |
| 2. Clone                   | Guesses remote/branch/path             | No canonical URL, branch, sibling/LFS/license declaration                    | Copy-paste PowerShell clone and dependency boundary              | BLOCKED |
| 3. Prerequisites           | Inspects toolchain/build errors        | Rust pin exists; MSVC/SDK/Git/optional tools undocumented                    | Required vs optional table + non-mutating doctor                 | BLOCKED |
| 4. Bootstrap               | Guesses Cargo/pnpm/uv                  | No one command; three web package managers; external VBT path                | PowerShell front door delegates locked tools and prints commands | BLOCKED |
| 5. Native hello world      | Infers `cargo run -p katana-app`       | No docs/time/result receipt; current truth strings conflict                  | ≤5m honest fixture with expected output and evidence scope       | BLOCKED |
| 6. Fixture/VBT/provider    | Reads source/env constants             | VBT licensed sibling, TDX :7788, TV sibling vendor, synthetic/live ambiguity | Explicit mode matrix, entitlement channel, commands and status   | BLOCKED |
| 7. Tests/evidence          | Finds Cargo/Vitest/checkers separately | No unified command; ordinary tests confused with authority                   | `dev.ps1 test/evidence` with focused and full gates              | BLOCKED |
| 8. Debug                   | Reads stderr/prints/raw details        | No codes/fixes/docs/correlation/support bundle                               | Structured logs/errors, doctor and redacted bundle               | BLOCKED |
| 9. Package/update/rollback | No supported path                      | No CI/installer/signing/version/channel/rollback                             | Reproducible signed artifact and migration/rollback drill        | BLOCKED |

### Step 0G — First-Time Developer Confusion Report

```text
T+0:00  README says Next.js/v0; I assume browser is authoritative.
T+0:45  No install command; npm/yarn/pnpm choices conflict with workspace lock.
T+2:00  Browser starts, but this is not the confirmed GPUI product.
T+4:00  I inspect Cargo and infer the Native binary.
T+8:00+ Missing MSVC/SDK or cold build may block; no doctor points to a fix.
T+?     Native fixture may open, but no documented success/evidence receipt exists.
T+?     VBT fails because vectorbt.pro is outside the checkout; TDX/TV are hidden.
FINAL   Supported Native TTHW cannot be measured from current docs.
```

All confusion points are accepted for correction. None is dismissed as tribal knowledge.

## CLAUDE SUBAGENT (DX — independent review)

The independent Claude DX engineer read actual docs/config/code with no prior review context. **14 findings: 3 blockers, 5 high, 5 medium, 1 low.** It inferred a Windows-native quantitative product engineer, found Native TTHW unbounded, and highlighted the wrong README runtime, undisclosed prerequisites, external VBT checkout, package-manager contradiction, weak errors, misleading health/fallback, missing release path, hidden escape hatches, inconsistent API/defaults, evidence archaeology and stale metadata. Its eight scores ranged from 2/10 to 5/10. It suggested treating the VBT/provider entitlement channel as a product/legal decision; because the other voice did not challenge scope, this remains a required ownership blocker and taste decision, not a User Challenge.

## CODEX SAYS (DX — developer experience challenge)

Codex ran after Claude with the exact filesystem-boundary prefix and only CEO+Engineering consensus as prior context. **14 findings: 9 critical, 5 high.** It independently found the wrong runtime onboarding, no clean bootstrap or measured <5m path, fragmented commands, inconsistent API/config vocabulary, feedback-only Native commands, unsafe fixture/provider truth, non-actionable errors, unfindable docs, destructive migration, fragmented verification, ad-hoc logs, absent packaging and no DX feedback loop. It identified **no scope-changing User Challenge**.

## DX DUAL VOICES — CONSENSUS TABLE

| Dimension                         | Claude           | Codex   | Consensus                                                                               |
| --------------------------------- | ---------------- | ------- | --------------------------------------------------------------------------------------- |
| 1. Getting started < 5 min?       | BLOCK            | BLOCKED | **CONFIRMED:** no documented supported Native path or measurement.                      |
| 2. API/CLI naming guessable?      | Needs major work | BLOCKED | **CONFIRMED:** no Native CLI/front door; abbreviated/unversioned seams.                 |
| 3. Error messages actionable?     | BLOCK            | BLOCKED | **CONFIRMED:** fixes/docs/correlation absent and failures are swallowed.                |
| 4. Docs findable & complete?      | BLOCK            | BLOCKED | **CONFIRMED:** root docs actively route to the wrong runtime.                           |
| 5. Upgrade path safe?             | BLOCK            | BLOCKED | **CONFIRMED:** no package/version/deprecation/backup/rollback workflow.                 |
| 6. Dev environment friction-free? | BLOCK            | BLOCKED | **CONFIRMED:** prerequisites, external assets, CI and evidence commands are fragmented. |

Consensus: **6/6 confirmed, 0 disagreements, 0 User Challenges.** Both voices preserve Native GPUI primary and full breadth.

## Pass 1 — Getting Started Experience: 1.5/10 current → 8.5/10 planned

Current evidence fails every Stripe test: the README starts legacy Next/v0, omits install and Windows prerequisites, and never names the Native command/result. Native fixture startup can be credential-free, but it is not a developer contract.

Ideal supported sequence is the three-step PowerShell path in Step 0F. `doctor` is read-only and reports exact missing Git/rustup/Rust 1.97.1/MSVC workload/Windows SDK/resource conditions with a fix and docs link. `up --fixture` requires no Node, Python, VBT, TDX or TV. It prints expected output and opens the honest five-panel Native surface. A prepared Windows image and signed evaluator package make the under-five-minute target real; clean-OS tool installation remains separately timed and documented.

What prevents 10: no script, README, prepared-image receipt, signed package or measured median/p95 exists. The plan now has exact acceptance, but implementation is pending.

## Pass 2 — API/CLI/SDK Design and Escape Hatches: 3.0/10 current → 8.0/10 planned

### Developer command grammar

```text
.\scripts\dev.ps1 doctor [--json]
.\scripts\dev.ps1 bootstrap --locked
.\scripts\dev.ps1 up --fixture default-workspace-AAPL [--safe-mode]
.\scripts\dev.ps1 vbt doctor|up|smoke
.\scripts\dev.ps1 test --crate <name>|--all
.\scripts\dev.ps1 evidence --scope fixture|component|visual|release
.\scripts\dev.ps1 debug bundle --output <contained-path>
.\scripts\dev.ps1 package|upgrade|rollback
```

The wrapper prints/delegates underlying Cargo/uv/pnpm/checker commands; experts retain direct access. Native `katana-app` must expose `--help`, `--version`, `--fixture`, `--state-dir`, `--safe-mode`, `--offline`, `--log-level`, `--log-format json`, and `--diagnostics`. Escape hatches may change paths, logs, cache, fixture/offline mode and approved endpoints; they cannot enable real/simulated execution, AI writes, unsigned plugins, false LIVE or authority bypass.

### Service/API grammar

- Version product-owned contracts: `/api/v1/market/quotes`, `/api/v1/market/trades`, `/api/v1/market/summary`; `/v1/health`, `/v1/strategies`, `/v1/backtest-runs`, `/v1/sweep-runs`.
- Use nouns and immutable run IDs. POST starts a bounded run; GET reads status/result; DELETE requests cancellation. Mutations require idempotency/nonce where applicable.
- Keep one documented wire convention (snake_case is acceptable) and idiomatic generated/manual adapters. Expose OpenAPI/schema version, units, bounds, defaults, effective values, source/fallback, rate/concurrency limits and error envelope.
- Progressive disclosure: fixture Native startup → VBT health/catalog/simple backtest → advanced sweeps/provider lanes → evidence/release operations.

What prevents 10: the CLI/front door, versioned APIs, job semantics and generated contract tests do not exist.

## Pass 3 — Error Messages and Debugging: 2.0/10 current → 9.0/10 planned

Required cross-process envelope:

```json
{
  "code": "KATANA-STATE-2001",
  "problem": "Workspace archive could not be read",
  "cause": "JSON ended unexpectedly at byte 1824",
  "fix": "Open the quarantined copy or restore the last-known-good backup",
  "doc_url": "docs://troubleshooting/KATANA-STATE-2001",
  "correlation_id": "corr_...",
  "run_id": null,
  "scope": "workspace:ws-1",
  "retryable": false,
  "unchanged": ["original archive retained", "no panels were executed"]
}
```

| Error path                 | Current developer sees                       | Required problem + cause + fix + docs/correlation                                                       |
| -------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Data transport/parser      | `DataError` Debug representation             | Stable KATANA-DATA code, path/source/actual value, retry/provider action, docs, correlation             |
| Corrupt Workspace          | Silent default Workspace                     | Quarantine code, exact parser/version cause, backup/export/reset actions, retained path and correlation |
| VBT non-2xx/validation     | FastAPI `detail` becomes generic non-200     | Preserve service code/param/bounds/fix/docs/request ID through Rust/TS clients                          |
| VBT/TDX/TV prerequisite    | Missing sibling/external path or null health | Doctor names dependency, detected path/port/version/license owner and exact remediation                 |
| Native startup/persistence | `eprintln!` path/raw cause                   | Code, failed subsystem, required resource/tool, fix, docs and support-bundle command                    |
| GO command                 | Feedback can say accepted without execution  | Typed Executed/Rejected/Unavailable/Failed plus owner/context generation and next action                |

Structured logs share correlation, Workspace generation, PanelInstance, symbol/group, run/artifact, provider/source, queue age and DataStatus. A redacted support bundle contains versions, config provenance, state/migration summary, service health and recent structured events; never secrets or unrestricted prompts.

## Pass 4 — Documentation and Learning: 1.5/10 current → 9.0/10 planned

The root README is currently an anti-index. Replace it with a Native-first “what this is / current truth / quickstart / docs map” that a maintainer can scan in under two minutes:

1. Windows Native quickstart with prerequisites, commands, expected output and honest fixture scope.
2. Architecture/contracts: crate graph, PanelSpec/Workspace/status/RiskGate and external processes.
3. Data modes/providers/VBT/TDX/TV: required vs optional, entitlement, startup, examples and failure behavior.
4. Testing/evidence: focused tests, full verification, authority distinction and artifact locations.
5. Errors/debugging: error-code index, doctor, logs and support bundle.
6. Release/upgrade/rollback: versions, packages, migrations, compatibility and drills.
7. Legacy web/reference: optional oracle only, locked pnpm commands, never primary.

Every example states working directory, prerequisites, exact command, expected output, mode/provenance, common failure and recovery. Docs and examples are versioned with the release manifest and validated in CI. Root metadata becomes KATANAview-specific; stale v0/material-web/VBT placeholder descriptions and external CEO status are reconciled.

## Pass 5 — Upgrade and Migration Path: 2.0/10 current → 8.5/10 planned

Existing strengths are lockfiles, Rust toolchain pin and migration functions. Missing are a unified version, compatibility policy, deprecation signal, backup/dry-run, signed package and rollback.

Required release contract:

- One release manifest binds app/service/schema/API/authority/design/resource versions and digests.
- `katana-app --version` and doctor show channel/build/toolchain/service/schema compatibility.
- Expand/contract migrations preserve opaque future records, dry-run first, verify backup/checksum, write transactionally and emit warning/error codes.
- Deprecations carry introduced/removal versions, replacement, automated check/codemod where possible and a docs link; API version negotiation rejects silently incompatible clients.
- Clean/offline install, upgrade, downgrade and rollback drills retain the previous signed artifact and last compatible reader/writer. No Drop-time lossy save after failed recovery.

No migration or package is called safe until release-to-release receipts populate the existing authorities.

## Pass 6 — Developer Environment and Tooling: 2.5/10 current → 8.5/10 planned

Current strengths: Cargo/uv/pnpm locks, Rust/MSVC target pin, deterministic fixtures and crate boundaries. Current gaps: no prerequisite guide/doctor, no CI, no concrete Native transport wiring, no VBT tests, hidden TDX/TV dependencies and no unified verification/package path.

DX POLISH requires:

- A published Windows developer image definition plus a non-mutating doctor; explicit first-machine bootstrap.
- Locked Cargo/uv/pnpm commands. Node remains legacy/reference-only.
- VBT licensed source via an explicit managed artifact/private source or configured path with access owner; no-license fixture path remains complete.
- TDX `TDX_SERVE_URL` and TV sibling vendor are optional, diagnosed and documented, never silently mistaken for complete provider/browser support.
- CI lanes mirror Phase 3 worktrees: focused crate/service checks in parallel; one integration owner runs Native journeys, evidence aggregation and package gates.
- A single verification front door reports ordinary tests separately from panel/behavior/visual authority verdicts.
- Debugger/structured-log/support-bundle instructions and deterministic fixtures for offline work.

## Pass 7 — Community and Ecosystem: 1.5/10 current → 6.0/10 planned

KATANAview is currently `UNLICENSED` and an internal product. Public OSS/community/pricing theater is not appropriate. The relevant ecosystem is the internal contributor and governed provider/plugin ecosystem:

- Add contribution/ownership/review/testing/evidence conventions, issue/incident templates and runnable examples for each lane.
- Document which artifacts are source, oracle, authority and generated evidence.
- Publish internal support/rotation owners for Native, data, VBT/provider, evidence, security and release.
- Plugin/script authoring docs and compatibility SDK remain unavailable until sandbox/signing/permission/revocation contracts are approved. First release says UNAVAILABLE, not “community marketplace.”

A public community score cannot reach 10 without a separate product/legal decision; this is not a scope challenge in the current internal program.

## Pass 8 — DX Measurement and Feedback Loops: 1.0/10 current → 8.0/10 planned

Measure locally/CI without collecting code or secrets:

| Metric              | Definition / gate                                                                |
| ------------------- | -------------------------------------------------------------------------------- |
| TTHW                | clone→honest Native fixture window median/p95 on supported image; target <5m     |
| Doctor success      | percentage passing prerequisites first run; failures by stable code              |
| Bootstrap/build     | cold/warm dependency and Native build time                                       |
| Feedback loop       | edit→focused test duration per lane; flaky-test rate                             |
| Evidence            | time from code complete→authority receipt; missing/stale reason counts           |
| VBT/provider setup  | entitled setup completion, health/source correctness, no-license fixture success |
| Debug               | error-code→support-bundle success and time-to-root-cause                         |
| Release             | clean install/upgrade/rollback success and duration                              |
| Docs                | copy-paste examples executed in CI; broken-link/error-code coverage              |
| Developer sentiment | quarterly cognitive-load/flow survey plus structured friction report             |

`dev.ps1` writes a local redacted timing receipt and CI aggregates non-sensitive metrics. Run `/devex-review` after supported paths exist and compare measured reality with these targets.

## DX Implementation Checklist

### Getting started

- [ ] Root README identifies Native GPUI as sole primary and states current five-fixture/pending-authority truth.
- [ ] Canonical repository URL, branch/path constraints and required/optional dependencies are explicit.
- [ ] Read-only PowerShell doctor reports versions, cause, exact fix and docs.
- [ ] Supported developer image and signed evaluator fixture both meet measured <5m TTHW.
- [ ] Native fixture requires no Node, browser, Python, provider credential or vectorbt license.

### Commands, APIs and escape hatches

- [ ] One `dev.ps1` grammar covers doctor/bootstrap/up/VBT/test/evidence/debug/package/rollback.
- [ ] Native binary exposes help/version/fixture/offline/safe/state/log/diagnostics.
- [ ] Versioned explicit API nouns, schemas/defaults/limits and typed adapters are published.
- [ ] Safe overrides document precedence and provenance; no override weakens PAPER/AI/LIVE/authority.
- [ ] VBT/TDX/TV dependencies have explicit optional/entitled modes and doctor probes.

### Errors and debugging

- [ ] Every developer-facing error has stable code, problem, cause, fix, docs, correlation/run ID, retryability and unchanged state.
- [ ] Errors preserve service detail safely through adapters.
- [ ] Native/service/provider logs are structured and correlated.
- [ ] Redacted support bundle and error-code troubleshooting index exist.
- [ ] Workspace corruption is quarantined and recoverable, never silently defaulted.

### Docs and examples

- [ ] Root docs map is findable in under two minutes.
- [ ] Commands are copy-paste tested with expected output and common failures.
- [ ] Architecture, data modes, evidence, debugging and release docs match the release manifest.
- [ ] Legacy web instructions are optional/reference-only and use locked pnpm.
- [ ] Stale package/service/CEO metadata is reconciled to canonical authority.

### Upgrade, environment and measurement

- [ ] Signed self-contained Windows package, SBOM, resources and supervised services are reproducible.
- [ ] Compatibility/deprecation/migration/backup/dry-run/rollback policies and receipts exist.
- [ ] CI mirrors focused parallel lanes plus one fail-closed integration/authority gate.
- [ ] VBT service has tests, bounds, auth/audit, request-scoped provenance and licensed distribution.
- [ ] TTHW/build/test/evidence/debug/release metrics and developer friction feedback are reviewed per release.

## DX Implementation Tasks

- [ ] **DX-T1 (P0, human: ~1d / CC: ~1h)** — Onboarding — replace README/metadata with Native-first truth, docs map and copy-paste fixture quickstart.
- [ ] **DX-T2 (P0, human: ~2d / CC: ~2h)** — Tooling — implement `scripts/dev.ps1` doctor/bootstrap/up/test/evidence/debug/package command family and timing receipts.
- [ ] **DX-T3 (P1, human: ~2d / CC: ~2h)** — Native CLI — add help/version/fixture/offline/safe/state/log/diagnostics and expected-output contracts.
- [ ] **DX-T4 (P0, human: ~3d / CC: ~3h)** — Error platform — stable cross-process envelope, correlated structured logs, troubleshooting links and redacted support bundle.
- [ ] **DX-T5 (P0, human: ~3d / CC: ~3h)** — Services — version/namescape market+VBT APIs, publish schemas/defaults/jobs/errors and preserve request-scoped provenance.
- [ ] **DX-T6 (P0, human: ~2d / CC: ~2h)** — Licensed seams — define managed VBT/provider entitlement, no-license fixture mode, TDX/TV optional setup and health/doctor behavior.
- [ ] **DX-T7 (P1, human: ~2d / CC: ~2h)** — Verification — one command for focused/full tests and existing-authority evidence with honest statuses.
- [ ] **DX-T8 (P0, human: ~3d / CC: ~3h)** — Release DX — version manifest, Windows CI/package/sign/update/migrate/deprecate/rollback docs and commands.
- [ ] **DX-T9 (P1, human: ~2d / CC: ~2h)** — Contributor ecosystem — ownership, contribution, examples, incident/issue templates and lane runbooks.
- [ ] **DX-T10 (P1, human: ~1d / CC: ~1h)** — Measurement — instrument TTHW, prerequisite, build/test, evidence, error/debug and release-loop metrics.
- [ ] **DX-T11 (P2, human: ~30m / CC: ~10m)** — Artifact hygiene — reconcile stale CEO plan and developer-facing Next/v0/material-web/VBT placeholder metadata.

Machine-readable tasks: `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/tasks-devex-review-20260824-204500.jsonl`.

## DX TODOs.md Updates

No `TODOS.md` was created or changed. All DX findings are required to make the confirmed full-breadth program supportable or are already blocked by a named product/security gate. The future plugin/script author SDK remains inside the full target but cannot be specified honestly before its sandbox/signing/permission/revocation contract; it is not converted into an unowned backlog promise.

## DX Scorecard

| Dimension                        |    Current |   Planned contract | Remaining evidence                                    |
| -------------------------------- | ---------: | -----------------: | ----------------------------------------------------- |
| 1. Getting started               |     1.5/10 |             8.5/10 | README/script/image/package and measured <5m receipt  |
| 2. API/CLI/SDK + escape hatches  |     3.0/10 |             8.0/10 | CLI/front door/versioned APIs/job semantics           |
| 3. Errors and debugging          |     2.0/10 |             9.0/10 | envelope/log/docs/correlation/support bundle          |
| 4. Documentation and learning    |     1.5/10 |             9.0/10 | Native docs spine and CI-verified examples            |
| 5. Upgrade/migration/deprecation |     2.0/10 |             8.5/10 | signed release/migration/rollback receipts            |
| 6. Environment and tooling       |     2.5/10 |             8.5/10 | doctor/bootstrap/CI/VBT/provider/evidence commands    |
| 7. Community/ecosystem           |     1.5/10 |             6.0/10 | internal contribution/ownership/runbooks; plugin gate |
| 8. Measurement/feedback          |     1.0/10 |             8.0/10 | timing/error/friction instrumentation and review loop |
| **Overall**                      | **1.9/10** | **8.2/10 planned** | implementation and measured evidence remain blocked   |

## DX Completion Summary

```text
+====================================================================+
|       DEVELOPER EXPERIENCE REVIEW — COMPLETION SUMMARY             |
+====================================================================+
| Mode                  | DX POLISH                                  |
| Persona               | Windows-native quantitative product engineer|
| Product type          | Internal Native desktop + service/evidence |
| Current Native TTHW   | BLOCKED / unbounded from docs              |
| Target TTHW           | <5m on supported image; 3-step happy path  |
| Magical moment        | Honest five-panel Native fixture           |
| Current DX score      | 1.9/10                                     |
| Planned DX score      | 8.2/10 (not implementation evidence)       |
| Dual voices           | Claude 14; Codex 14; consensus 6/6         |
| Auto-decisions        | 17 mechanical                              |
| Taste decisions       | 5                                          |
| User Challenges       | 0                                          |
| Tasks                 | 11                                         |
| TODOS.md              | unchanged; 0 honest deferrals              |
| Implementation gate   | PENDING, unchanged                         |
+====================================================================+
```

## Phase 3.5 Transition Summary

**Phase 3.5 complete.** DX overall: **1.9/10 current → 8.2/10 planned contract**. TTHW: **blocked/unbounded → <5 minutes on the supported Windows developer image**. Codex: 14 concerns. Claude subagent: 14 issues. Consensus: **6/6 confirmed, 0 disagreements, 0 User Challenges**. D1=A, full breadth, Native GPUI primary, one release authority, PAPER reject-only, AI read-only, provenance and `implementation_gate: pending` remain unchanged. **Phase 4 pre-gate verification is now complete; Final Approval awaits the user.**

## Pre-Gate Verification

### Phase 1 — CEO

- [x] Premise challenge names and evaluates P1-P8.
- [x] Sections 1-11 each contain findings or an explicit examined rationale.
- [x] Error & Rescue Registry and Failure Modes Registry exist.
- [x] NOT in scope, What Already Exists, Dream-state delta and Completion Summary exist.
- [x] Claude then Codex ran; exact six-row consensus table exists.
- [x] D1=A is recorded; all six CEO User Challenges are resolved/rejected for scope change.

### Phase 2 — Design

- [x] All seven dimensions are scored with findings/decisions.
- [x] Claude then Codex ran; seven-row litmus table exists.
- [x] IA and state diagrams, pattern map, scorecard, completion and transition exist.
- [x] Ready foundation receipts and blocked component/reference/native evidence are distinguished honestly.

### Phase 3 — Engineering

- [x] Scope challenge and actual-code What Already Exists map exist.
- [x] Architecture/dependency graph exists.
- [x] Never-compressed UX/data/codepath/branch test diagrams exist.
- [x] External test plan exists at `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/Administrator-main-eng-review-test-plan-20260824-200500.md`.
- [x] Failure registry has 18 rows and 9 current critical gaps.
- [x] NOT in scope, performance, parallelization, completion and transition exist.
- [x] Claude then Codex ran; exact six-row consensus table exists.

### Phase 3.5 — DX

- [x] All eight DX dimensions have current and planned scores.
- [x] Nine-stage journey, developer empathy narrative, TTHW current/target and confusion trace exist.
- [x] API/CLI, errors/debugging, docs, migration, environment, ecosystem and feedback loops are evaluated.
- [x] DX Implementation Checklist, task list, scorecard, completion and transition exist.
- [x] Claude then Codex ran; exact six-row consensus table exists.

### Cross-Phase and Audit

- [x] Cross-Phase Themes are written below.
- [x] Decision Audit Trail contains rows 1-104: 91 mechanical/test, 12 taste and 1 Human Premise row.
- [x] CEO, Design, Eng and DX machine task artifacts exist and parse.
- [x] Task commit metadata and aggregator defects are explicitly reconciled; all 35 tasks are retained.
- [x] External CEO plan is reconciled to D1=A and status `REVIEWED_AWAITING_FINAL_GATE`.
- [x] PRD frontmatter remains `status: final`, `implementation_gate: pending`.

**Pre-gate result: 33/33 mandatory autoplan checks pass after one repair attempt.** No mandatory phase output remains missing. This is review completeness, not implementation readiness.

## Cross-Phase Themes

1. **Truthful state and provenance are the product's load-bearing differentiator.** CEO, Design, Eng and DX independently flagged false LIVE, synthetic fallback, duplicated status vocabularies, weak health labels and uncorrelated evidence. High-confidence action: one orthogonal truth model, request-scoped provenance and exhaustive projection/evidence tests.
2. **The Native kernel direction is strong; runtime reconciliation is not.** CEO found reusable domain/data/panel/render boundaries, Design made Workspace the anchor, Eng found 14 seeded panels versus five hard-coded mounts and no Dock reconciliation, and DX found accepted commands that do not visibly execute. High-confidence action: one registry-driven WorkspaceRuntime/Reconciler.
3. **One release authority is correct but materially incomplete.** Every phase preserved the single panel/behavior/visual framework. Cross-phase blockers are unqualified FR namespaces, no immutable source ledger, 42/42 + 18/18 pending, 27 component checks missing, blocked reference evidence and a shallow visual validator.
4. **Persistence, recovery and rollback cannot be afterthoughts.** CEO required durable artifact recovery, Design specified preserved context, Eng found direct Drop-time writes and destructive unknown-record migration, and DX found no actionable migration/package workflow. High-confidence action: transactional persistence, opaque future records and release-to-release rollback receipts.
5. **Safety needs observed boundaries, not labels.** PAPER reject-only and AI read-only survived every review. Design/DX found ARMED and command/status copy contradictions; Eng found prefix confirmations, generic Web loading and return-value-only zero-effect tests. High-confidence action: sealed effect ports, default-deny external seams and process-level zero-effect evidence.
6. **External services and licensed assets are hidden operational products.** VBT, TDX, TV and market providers recur across CEO risk, Eng architecture/security/performance and DX onboarding. High-confidence action: supervised process ownership, managed entitlement channels, explicit optional modes, quotas/auth/audit, packaging and no-license fixture completeness.
7. **Performance and operability must be measured on the real Native workload.** Design requires stable view/focus, Eng found synchronous fan-out, front drains and unbounded cold compute, and DX found no unified test/evidence/debug loop. High-confidence action: bounded queues/buffers, canonical nine-chart workload, Native soak and correlated support bundles.
8. **Planning foundations are ready; implementation evidence is not.** Root DESIGN/MOTION and synthesis state are coherent, but every later phase found missing change reconciliation, graybox/native visual, UIA/Narrator/scale, component and package receipts. No review converts those gaps into a pass.
9. **Developer-facing authority drift is itself a reliability bug.** Root README/package/VBT metadata and the external CEO artifact contradict the canonical PRD. Humans and agents will choose the wrong runtime/scope unless canonical status, error codes, docs and task metadata are reconciled.
10. **Full breadth is resolved, not re-opened.** Both CEO voices challenged breadth; D1=A explicitly overrode them. Later phases found no new User Challenge. Architecture, design, evidence and DX corrections organize and prove the complete target without reducing it.

## /autoplan Review Complete

### Plan Summary

KATANAview remains a full-breadth Windows-first Native Rust/GPUI workstation built on PanelSpec/PanelInstance, A/B/C/D + GO→A, truthful provenance, reject-only PAPER, read-only AI and one panel/behavior/visual authority. The reviewed plan is complete enough for human approval as a plan, but implementation remains blocked by the explicitly recorded architecture, evidence, security, performance, packaging and DX gates.

### Decisions Made: 109 total (91 auto-decided, 12 taste choices, 6 resolved user challenges)

Human premise decision: **D1=A** confirmed P1-P8 and preserved full-breadth absorption.

### Resolved User Challenges

The six CEO User Challenges proposed splitting/narrowing the opportunity inventory, personas, waves, release predicates, PAPER naming and investment gates. The user chose D1=A: **all six scope changes were rejected** and the original direction stands. Their opportunity-cost, evidence-scaling, competition, provider-economics and naming risks remain recorded inputs. Design, Engineering and DX produced **0 new User Challenges**.

### Your Choices (12 taste decisions; grouped because ambiguity count is 8+)

This plan had unusually high ambiguity (**12 taste decisions**). Review carefully.

#### CEO

1. **Evidence-gated Native vertical slices.** Recommend complete vertical slices on the existing kernel. Alternative: inventory-first routing or a compatibility shell; impact is placeholder fossilization or a forbidden second product/runtime.
2. **Capability-scoped disable/revoke/rollback.** Recommend isolating non-migration capability failures while full-product parity remains globally blocked. Alternative: whole-product rollback for every isolated failure; impact is larger operational blast radius.

#### Design

3. **Dense Evidence Cockpit.** Recommend the quiet, warm-dark, dense Operate direction with active task and truth hierarchy. Alternative: upstream skin/generic dashboard/card launcher; impact is loss of KATANA identity and scanability.
4. **Minimal operational motion.** Recommend immediate semantic state plus `reveal.trim-line` only for verified determinate progress. Alternative: expressive/decorative motion; impact is manufactured liveness, frame cost and weaker reduced motion.

#### Engineering

5. **Six crates + one WorkspaceRuntime/Reconciler.** Recommend preserving crate boundaries and adding one explicit integration owner. Alternative: more global Shell callbacks or a new runtime; impact is state/subscription divergence.
6. **Orthogonal typed state axes.** Recommend separate freshness/completeness/task/capability/safety/delivery types with total UI projections. Alternative: extend ad-hoc aliases; impact is contradictory EMPTY/REPLAY/LOCKED/LIVE semantics.
7. **Supervised external VBT seam.** Recommend keeping vectorbtpro out of Rust while adding request provenance, bounded jobs, packaging and security. Alternative: in-process Python or a quant-engine rewrite; impact is wider runtime and implementation risk.

#### DX

8. **Honest two-tier setup time.** Recommend <5m on the supported prepared Windows image, with first-machine MSVC/Rust bootstrap measured separately. Alternative: claim clean-OS <5m; impact is an unverifiable onboarding promise.
9. **Checked-in PowerShell front door.** Recommend `doctor/bootstrap/up/test/evidence/debug/package` with underlying commands printed. Alternative: raw-tool archaeology or Node wrapper; impact is fragmented Windows setup and a web-first bias.
10. **Native fixture magical moment.** Recommend one command opening the five honest linked fixture views. Alternative: browser playground; impact is a hidden second primary runtime.
11. **Versioned explicit service nouns.** Recommend product-owned `/v1` market/run resources with documented defaults and typed adapters. Alternative: preserve terse/unversioned endpoints; impact is unguessable ownership and unsafe evolution.
12. **Managed entitlement channel with complete no-license fixture mode.** Recommend explicit private artifact/configured source ownership for VBT/providers. Alternative: ambient sibling paths or redistribution assumptions; impact is broken clean checkouts and legal/operational ambiguity.

### Auto-Decided

**91 mechanical/coverage decisions** are recorded in the Decision Audit Trail. They preserve completeness, explicit boundaries and the D1=A scope.

### Review Scores

- **CEO:** strategy and kernel direction reviewed at full depth; D1=A confirmed full breadth. CEO Voices: Codex 13 concerns, Claude 10 issues, consensus **6/6**.
- **Design:** **8.7/10 planning**; current reference/component/accessibility evidence remains blocked. Design Voices: Codex 9 concerns, Claude 14 issues, **6/7 aligned with 1 resolved disagreement**.
- **Engineering:** **3.3/10 implementation readiness**; 9 architecture issues, 9 code-quality findings, 17 test-gap families, 10 performance issues and 9 current critical failure gaps. Eng Voices: Codex 11, Claude 12, consensus **6/6**.
- **DX:** **1.9/10 current → 8.2/10 planned contract**; TTHW blocked/unbounded → target <5m on supported image. DX Voices: Codex 14, Claude 14, consensus **6/6**.

### Cross-Phase Themes

Truth/provenance; one authority with missing evidence; Native kernel versus integration gap; transactional recovery; observed safety; external service/entitlement ownership; measured Native performance; pending visual/accessibility/component receipts; stale developer artifacts; and D1 full-breadth sovereignty all recur independently across two or more phases.

### Deferred to TODOS.md

_None._ No `TODOS.md` was created. Every discovered item is required implementation-gate work or is blocked inside a named future product/security gate.

### Task Artifact Staleness and Aggregator Result

The exact aggregator initially excluded all four phases because each JSONL stored short commit `bfe8d3a` while the last-five window compares full SHAs. The external task artifacts were mechanically repaired to reviewed commit `bfe8d3aa49409436fc42e3415d85555d9dc2d068`, which is in the current window (`a277a562...`, `d9d0c68e...`, `bfe8d3aa...`). Re-running the exact branch/commit/latest-run/exact-dedupe semantics included CEO **5**, Design **6**, Eng **13**, and DX **11** tasks. **35 collected, 35 after exact-match dedupe; no phase omitted.**

### Implementation Tasks (aggregated across phases)

- [ ] **ENG-T1 (P0, human: 3d / CC: 4h) — Authority** — Freeze source ledger, qualified FR schemas, evidence DAG and validator
  - Surfaced by: eng-review — Architecture findings A5/X1/X2 and shallow validator
  - Files: _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/capability-parity-matrix.json, migration/baseline/behavior-parity-matrix.json, migration/baseline/validate-visual-evidence.py
- [ ] **ENG-T11 (P0, human: 3d / CC: 4h) — Distribution** — Produce reproducible signed Windows install/update/rollback with packaged VBT/resources/SBOM
  - Surfaced by: eng-review — No release architecture and vectorbtpro is external editable path
  - Files: Cargo.toml, crates/katana-app/Cargo.toml, services/vbt-service/pyproject.toml
- [ ] **ENG-T3 (P0, human: 3d / CC: 4h) — Persistence** — Implement transactional store, opaque future records, quarantine and rollback corpus
  - Surfaced by: eng-review — Direct Drop write and silent default can destroy work
  - Files: crates/katana-app/src/lib.rs, crates/katana-domain/src/lib.rs, migration/baseline/migration-matrix.json
- [ ] **ENG-T2 (P0, human: 4d / CC: 5h) — Runtime** — Implement registry-driven WorkspaceRuntime/Reconciler and typed command execution
  - Surfaced by: eng-review — Workspace state and GO changes do not reconcile mounted Dock views
  - Files: crates/katana-app/src/lib.rs, crates/katana-panels/src/lib.rs, crates/katana-domain/src/lib.rs
- [ ] **ENG-T5 (P0, human: 4d / CC: 5h) — Safety** — Seal reject-only RiskGate envelope/effect ports and add observed zero-effect faults
  - Surfaced by: eng-review — Pure verdict tests do not observe external side effects or bind identity
  - Files: crates/katana-domain/src/lib.rs, crates/katana-app/src/lib.rs
- [ ] **ENG-T8 (P0, human: 2d / CC: 3h) — Security** — Remove generic Web loading and fuzz browser/provider/import/export/service boundaries
  - Surfaced by: eng-review — Legacy Web embed permits arbitrary scripted same-origin popup surfaces
  - Files: components/terminal/panels/web-embed.tsx, services/vbt-service/main.py
- [ ] **ENG-T4 (P0, human: 3d / CC: 4h) — Truth model** — Implement orthogonal status algebra, total projections and truthful fallback/source mapping
  - Surfaced by: eng-review — Synthetic VBT is Live and state enums are lossy
  - Files: crates/katana-data/src/lib.rs, crates/katana-data/src/fallback.rs, crates/katana-data/src/vbt_api.rs, crates/katana-render/src/lib.rs
- [ ] **ENG-T6 (P0, human: 4d / CC: 5h) — VBT** — Make provenance request-scoped and add bounded jobs, cancellation, cache, auth, audit and oracle tests
  - Surfaced by: eng-review — VBT global source race, unbounded compute and synthetic fallback
  - Files: services/vbt-service/main.py, services/vbt-service/pyproject.toml, crates/katana-data/src/vbt_api.rs
- [ ] **DX-T4 (P0, human: 3d / CC: 3h) — Error platform** — Add structured errors, correlated logs, troubleshooting links and support bundle
  - Surfaced by: devex-review — Errors lack problem+cause+fix+docs+correlation contract
  - Files: crates/katana-data/src/lib.rs, crates/katana-data/src/vbt_api.rs, crates/katana-app/src/lib.rs, services/vbt-service/main.py
- [ ] **DX-T6 (P0, human: 2d / CC: 2h) — Licensed seams** — Define managed VBT/provider entitlement, no-license fixture mode and TDX/TV optional setup
  - Surfaced by: devex-review — Clean checkout depends on undocumented external/sibling services and assets
  - Files: services/vbt-service/pyproject.toml, lib/tdx-serve.ts, scripts/sync-tv-vendor.mjs
- [ ] **DX-T1 (P0, human: 1d / CC: 1h) — Onboarding** — Replace README and metadata with Native-first docs and fixture quickstart
  - Surfaced by: devex-review — README currently launches Next/v0 and hides Native
  - Files: README.md, package.json, services/vbt-service/pyproject.toml
- [ ] **DX-T8 (P0, human: 3d / CC: 3h) — Release DX** — Add version manifest, Windows CI/package/sign/update/migrate/deprecate/rollback docs and commands
  - Surfaced by: devex-review — No signed packaging or upgrade/rollback developer path exists
  - Files: crates/katana-app/Cargo.toml, Cargo.toml, rust-toolchain.toml
- [ ] **DX-T5 (P0, human: 3d / CC: 3h) — Service API** — Version and namespace market/VBT APIs; publish schemas, defaults, jobs and errors
  - Surfaced by: devex-review — Abbreviated/unversioned routes and duplicated defaults are not discoverable
  - Files: app/api/aquote/route.ts, app/api/atrade/route.ts, app/api/amarket/route.ts, services/vbt-service/main.py, crates/katana-data/src/vbt_api.rs
- [ ] **DX-T2 (P0, human: 2d / CC: 2h) — Tooling** — Implement Windows doctor/bootstrap/up/test/evidence/debug/package command family
  - Surfaced by: devex-review — No clean-checkout bootstrap or unified command exists
  - Files: scripts/dev.ps1, rust-toolchain.toml, Cargo.toml
- [ ] **CEO-P1-01 (P1, human: 2-3 days / CC: 2-4 hours) — Capability authority** — Define executable capability-to-authority integrity checks
  - Surfaced by: ceo-review — One release authority needs referential integrity and scoped invalidation
  - Files: migration/baseline/panel-parity-matrix.json, migration/baseline/behavior-parity-matrix.json
- [ ] **CEO-P1-02 (P1, human: 1-2 days / CC: 1-2 hours) — Data honesty** — Add central fixture/replay/synthetic/stale/live invariant probe
  - Surfaced by: ceo-review — vbt_api can construct Live status while provenance defaults to synthetic
  - Files: crates/katana-data/src/lib.rs, crates/katana-data/src/modes.rs, crates/katana-data/src/vbt_api.rs
- [ ] **CEO-P1-04 (P1, human: 2-4 days / CC: 2-4 hours) — Persistence** — Freeze durable-artifact migration compatibility corpus
  - Surfaced by: ceo-review — Workspace and research artifacts must survive every wave and rollback
  - Files: crates/katana-app/src/lib.rs, crates/katana-domain/src/lib.rs
- [ ] **CEO-P1-05 (P1, human: 3-5 days research / CC: 2-4 hours synthesis) — Product strategy** — Select the first repeated vertical user wedge and value metric
  - Surfaced by: ceo-review — Breadth and evidence quality are specified but demand and first user outcome are unconfirmed
  - Files: _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md
- [ ] **CEO-P1-03 (P1, human: 1 day / CC: 30-60 min) — Release slicing** — Define slice evidence packet and enable-revoke-rollback gate
  - Surfaced by: ceo-review — Theme waves are not finite implementation or release units
  - Files: _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md
- [ ] **DES-T1 (P1, human: 2 days / CC: 2h) — Change design contract** — Author change-level design.md and bind every capability family to surface/state/evidence contracts
  - Surfaced by: design-review — Passes 1, 2, 5: project foundation needs change specialization and complete bindings
  - Files: design/changes/openterminalui-product-migration/design.md, _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/capability-parity-matrix.json
- [ ] **DES-T3 (P1, human: 3 days / CC: 3h) — Component evidence** — Close governed interaction checks and admit native extension vocabulary
  - Surfaced by: design-review — 17 capabilities and all 27 required checks are evidence-blocked; 27 extensions are unsupported by generic registry
  - Files: design/changes/openterminalui-product-migration/component-routing/component-verification-receipt.json, design/changes/openterminalui-product-migration/component-routing/component-verification.json, design/changes/openterminalui-product-migration/component-routing/component-ownership-map.json
- [ ] **DES-T2 (P1, human: 1 day / CC: 1h) — Reference route** — Approve reference and produce graybox, structural comparison, and reconciliation
  - Surfaced by: design-review — Reference check is contract-valid but blocked on approval, graybox, and design reconciliation
  - Files: design/changes/openterminalui-product-migration/reference-evidence/reference-evidence.json, design/changes/openterminalui-product-migration/reference-evidence/graybox.png, design/changes/openterminalui-product-migration/design.md
- [ ] **DES-T5 (P1, human: 1 day / CC: 1h) — Truthful first screen** — Expose KATANAview/environment and derive all LIVE/PAPER copy from authoritative state
  - Surfaced by: design-review — Dual voices found weak identity, Live Market beside fixture, and PAPER ARMED contradiction
  - Files: crates/katana-app/src/lib.rs, crates/katana-data/src/lib.rs, crates/katana-domain/src/lib.rs
- [ ] **DES-T4 (P1, human: 2 days / CC: 2h) — Windows accessibility/responsiveness** — Freeze measured minimums and produce native accessibility and scaling evidence
  - Surfaced by: design-review — Pass 6 remains 7.8/10 without UIA, Narrator, focus, contrast, 200%, DPI, and reduced-motion receipts
  - Files: design/changes/openterminalui-product-migration/qa.md, migration/baseline/visual-baseline-manifest.json
- [ ] **ENG-T10 (P1, human: 5d / CC: 6h) — Evidence** — Close component, reference, visual and Windows accessibility evidence gates
  - Surfaced by: eng-review — 27 checks, reference route and native evidence remain blocked
  - Files: design/changes/openterminalui-product-migration/component-routing/component-verification.json, design/changes/openterminalui-product-migration/reference-evidence/reference-evidence.json, migration/baseline/visual-baseline-manifest.json
- [ ] **ENG-T7 (P1, human: 4d / CC: 5h) — Hot performance** — Add bounded channels/subscribers/buffers and native benchmark/soak harness
  - Surfaced by: eng-review — Synchronous fan-out and avoidable copies lack 10x proof
  - Files: crates/katana-data/src/modes.rs, crates/katana-render/src/lib.rs, crates/katana-panels/src/table_panels.rs
- [ ] **ENG-T9 (P1, human: 5d / CC: 6h) — Panels** — Complete 42-spec availability, table/DOM correctness and four panel lanes
  - Surfaced by: eng-review — Only five views mount; Pending and invented DOM levels remain
  - Files: crates/katana-panels/src/lib.rs, crates/katana-panels/src/table_panels.rs, crates/katana-panels/src/market_panels.rs, crates/katana-panels/src/orderflow_panels.rs, crates/katana-panels/src/quant_panels.rs
- [ ] **ENG-T12 (P1, human: 5d / CC: 6h) — Verification** — Implement the external test plan across ten journeys and authority rows
  - Surfaced by: eng-review — 17 test gap families all require coverage
  - Files: C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/Administrator-main-eng-review-test-plan-20260824-200500.md, migration/baseline/panel-parity-matrix.json, migration/baseline/behavior-parity-matrix.json
- [ ] **DX-T9 (P1, human: 2d / CC: 2h) — Contributor ecosystem** — Add ownership, contribution, examples, incident templates and lane runbooks
  - Surfaced by: devex-review — Internal contributor ecosystem has no findable operating contract
  - Files: README.md, docs
- [ ] **DX-T10 (P1, human: 1d / CC: 1h) — DX measurement** — Instrument TTHW, prerequisite, build/test, evidence, error/debug and release-loop metrics
  - Surfaced by: devex-review — No feedback loop measures developer friction
  - Files: scripts/dev.ps1, docs
- [ ] **DX-T3 (P1, human: 2d / CC: 2h) — Native CLI** — Add help, version, fixture, offline, safe, state, logging and diagnostics flags
  - Surfaced by: devex-review — Native main accepts no arguments and escape hatches are hidden
  - Files: crates/katana-app/src/main.rs, crates/katana-app/src/lib.rs
- [ ] **DX-T7 (P1, human: 2d / CC: 2h) — Verification** — Add one focused/full test and evidence front door with honest authority statuses
  - Surfaced by: devex-review — Cargo/Vitest/VBT/component/visual/release checks are fragmented
  - Files: scripts/dev.ps1, migration/baseline/validate-visual-evidence.py
- [ ] **DES-T6 (P2, human: 2 days / CC: 2h) — Native visual evidence** — Capture canonical dark/light/TV and state interactions with independent comparisons
  - Surfaced by: design-review — Reference and visual evidence are blocked; no visual verification is supportable
  - Files: migration/baseline/visual-baseline-manifest.json, migration/baseline/visual-comparison-report.json
- [ ] **ENG-T13 (P2, human: 30m / CC: 10m) — Artifact hygiene** — Reconcile external CEO plan to canonical D1=A
  - Surfaced by: eng-review — External CEO plan still shows ACTIVE conditional/PENDING UC scope
  - Files: C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/ceo-plans/2026-08-24-openterminalui-product-absorption.md
- [ ] **DX-T11 (P2, human: 30m / CC: 10m) — Artifact hygiene** — Reconcile stale CEO and developer-facing Next/v0/material-web/VBT placeholder metadata
  - Surfaced by: devex-review — Stale artifacts contradict canonical D1 and Native primary
  - Files: C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/ceo-plans/2026-08-24-openterminalui-product-absorption.md, README.md, package.json, services/vbt-service/pyproject.toml

### Aggregator Defect and Repair

The literal skill filter is defective: inside `select`, `index(.commit)` evaluates `.commit` against the split commit array and errors; stderr is suppressed, so it emits zero tasks. Its priority map also omits P0. This gate preparation did not emit a false empty result. It normalized reviewed commit prefixes against the last-five full SHAs, selected the latest run per phase, exact-deduped `(component, sorted(files), title)`, and sorted **P0 → P1 → P2 → P3**, then phase order. External JSONL commit metadata was normalized to the full reviewed SHA. Result: **35/35 tasks retained, zero duplicates, all four phases present.**

### Unresolved Implementation and Evidence Concerns

- Source ledger, qualified FR namespaces and evidence DAG are absent.
- 42/42 panel rows, 18/18 behavior rows and 27/27 component checks remain pending/missing.
- WorkspaceRuntime/Reconciler, registry-driven full composition and typed command execution are absent.
- Synthetic VBT false LIVE, global provenance race, unbounded jobs/cache and unauthenticated service boundary remain.
- Workspace persistence is non-transactional; corruption is silent and future records are dropped.
- RiskGate/effect boundaries lack bound-envelope and observed zero-effect fault evidence.
- Generic Web loading violates the default-deny browser boundary.
- Reference approval, graybox, change reconciliation, Native dark/light/TV, UIA/Narrator/scale/DPI/motion receipts are absent.
- Native performance/backpressure/soak budgets are unproven.
- Signed self-contained Windows packaging/update/rollback and licensed dependency distribution are absent.
- Native-first README, doctor/bootstrap/CLI, structured errors/logs/support bundle and DX measurement are absent.
- Developer-facing Next/v0/material-web/VBT metadata remains stale; the external CEO plan was reconciled to D1=A during this pre-gate.

### Final Approval Options

**Recommendation: A because the plan is complete as a reviewed, fail-closed contract; approval does not lift `implementation_gate` or authorize implementation.**

Reply with one stable option letter:

- **A) Approve as-is** — accept all 12 taste recommendations and the reviewed gate posture.
- **B) Approve with overrides** — name taste-choice numbers to change; the affected phase will be reconciled.
- **C) Interrogate** — ask about any decision, finding, score, task or concern; the gate remains pending.
- **D) Revise** — specify plan changes; re-run only affected phases, maximum three cycles.
- **E) Reject** — reject this reviewed plan and start over.

Net: approve the plan contract, not the implementation. No B2 option is shown because D1 resolved all six CEO User Challenges and later phases found none.

## GSTACK REVIEW REPORT

| Review        | Trigger               | Why                               | Runs | Status                      | Findings                                                                                                           |
| ------------- | --------------------- | --------------------------------- | ---- | --------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| CEO Review    | `/autoplan` Phase 1   | Scope & strategy                  | 1    | COMPLETE — D1=A             | Claude 10 + Codex 13; 6/6 consensus; 6 User Challenges resolved in favor of original direction                     |
| Codex Voices  | `/autoplan` phases    | Independent cross-model challenge | 4    | COMPLETE — ISSUES OPEN      | CEO 13, Design 9, Eng 11, DX 14; exact filesystem-boundary prompt used                                             |
| Eng Review    | `/autoplan` Phase 3   | Architecture & tests              | 1    | COMPLETE — BLOCKED          | 9 architecture, 9 code quality, 17 test-gap families, 10 performance, 9 current critical gaps; 6/6 voice consensus |
| Design Review | `/autoplan` Phase 2   | UI/UX gaps                        | 1    | COMPLETE — EVIDENCE BLOCKED | 8.7/10 planning; component/reference/native/accessibility receipts pending; 6/7 voice alignment                    |
| DX Review     | `/autoplan` Phase 3.5 | Developer experience gaps         | 1    | COMPLETE — BLOCKED          | 1.9/10 current → 8.2/10 planned; TTHW blocked → <5m target; 6/6 voice consensus                                    |

- **PRE-GATE:** 33/33 mandatory checks pass after one repair attempt.
- **DECISIONS:** 91 mechanical/test auto-decisions, 12 grouped taste recommendations, 1 Human Premise row; 6 CEO User Challenges resolved by D1=A.
- **TASTE:** CEO 2, Design 2, Engineering 3, DX 5. All remain recommendations until Final Approval.
- **D1:** P1-P8 confirmed; full-breadth absorption stands. Later phases produced no new User Challenge.
- **SCORES:** CEO full-depth complete; Design 8.7/10 planning; Engineering 3.3/10 readiness; DX 1.9/10 current → 8.2/10 planned.
- **VOICES:** CEO 6/6, Eng 6/6, DX 6/6; Design 6/7 with one structurally resolved disagreement.
- **CROSS-MODEL:** truth/provenance, runtime reconciliation, persistence, evidence closure, observed safety, service ownership, Native performance, packaging and DX drift recur independently.
- **TODO STATE:** no `TODOS.md`; zero honest deferrals. Plugin/script authoring remains blocked inside the confirmed target.
- **TASK AGGREGATION:** literal skill jq has a scoping defect and missing P0 rank; repaired prefix-aware/current-window aggregation retains 35/35 exact tasks: CEO 5, Design 6, Eng 13, DX 11; P0 14, P1 18, P2 3, no duplicates.
- **AGGREGATED TASKS:** complete task markdown with priorities, efforts, phase sources and files is the immediately preceding `### Implementation Tasks (aggregated across phases)` section and `C:/Users/Administrator/.gstack/projects/claudeQWQ-KATANAview/autoplan-aggregated-tasks-20260824-211500.md`.
- **GATE POSTURE:** Human approval accepts or revises the reviewed plan only. It does not start implementation, lift `implementation_gate`, write approval logs, run telemetry/sync, or authorize release.
- **VERDICT:** REVIEW COMPLETE — AWAITING HUMAN FINAL APPROVAL; IMPLEMENTATION REMAINS BLOCKED.

### Open Implementation and Evidence Concerns

- Authority source ledger, qualified namespaces and complete validator do not exist.
- Panel 42/42, behavior 18/18 and component 27/27 checks remain pending/missing.
- Native runtime reconciliation, persistence, truth model, RiskGate effect proof and service security are incomplete.
- Reference/graybox/native visual/UIA/Narrator/scale/DPI/motion evidence is blocked.
- Native performance/soak and Windows package/update/rollback evidence is absent.
- Native-first onboarding, structured diagnostics and DX measurement are absent.
- Developer-facing Next/v0/material-web/VBT metadata still needs reconciliation.

**UNRESOLVED DECISIONS:**

- Choose Final Approval option A, B, C, D or E; no approval has been inferred.
- If choosing B, identify the numbered taste recommendations to override.
- Final human approval is unanswered; `implementation_gate: pending` remains authoritative.
