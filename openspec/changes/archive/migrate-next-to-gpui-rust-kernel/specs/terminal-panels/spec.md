## Purpose

定义 KATANAview 各类终端面板在原生客户端中的可见能力、数据状态、交互行为和高密度渲染边界，确保迁移保留现有面板语义而不是只复制静态外观。

## ADDED Requirements

### Requirement: Registered panel availability

系统 MUST 根据面板契约提供行情、图表、订单流、资讯、筛选、交易/风险、回测和可视化面板，并为每个面板提供稳定的类型、标题、命令别名、默认尺寸和可见状态。

#### Scenario: Open a panel by command alias
- **WHEN** 用户输入已注册的面板命令别名
- **THEN** 系统打开或聚焦对应面板实例，并将其放入当前工作区的有效容器

#### Scenario: Render an unavailable data panel
- **WHEN** 某面板需要的数据源不可用
- **THEN** 面板仍显示稳定的空态或降级数据，并明确标记数据不可用原因

### Requirement: High-density market table behavior

Watchlist、Screener、Positions、Order Book、Tape、Option Chain 和同类表格 MUST 支持高密度行列展示、排序/筛选、列宽调整、选中反馈和键盘导航；数据量增长时可见区域之外的行不得阻塞交互。

#### Scenario: Scroll a large table
- **WHEN** 用户滚动包含大量行情记录的表格
- **THEN** 可见行保持流畅更新，表格不因一次性创建所有行而失去交互响应

#### Scenario: Select a quote row
- **WHEN** 用户点击或通过键盘选择行情行
- **THEN** 系统更新选中状态，并按面板所属联动组规则广播品种变化

### Requirement: Chart and orderflow visualization

Price Chart、Footprint、Liquidity Heatmap、Orderflow Chart 和 Market Heatmap MUST 提供与现有产品一致的主要视觉语义，包括价格/时间轴、涨跌色、买卖方向、POC/VWAP、热力强度、大单标记、十字光标和关键提示。

#### Scenario: Update a live orderflow view
- **WHEN** 新的订单流数据到达
- **THEN** 相关图形增量更新，保留当前缩放、十字光标和面板配置，不重置用户视图

#### Scenario: Display an empty orderflow stream
- **WHEN** 订单流数据为空或已过期
- **THEN** 面板显示可解释的空态/过期态，不伪造新的实时成交

### Requirement: Panel settings and configuration

支持设置的面板 MUST 提供一致的设置入口，并将可配置项保存到对应 PanelInstance。设置变更 MUST 只影响目标面板实例或其所属联动组，不得意外覆盖其他面板配置。

#### Scenario: Change a panel threshold
- **WHEN** 用户修改订单流气泡阈值或图表设置
- **THEN** 目标面板立即按新配置刷新，并在工作区持久化后可恢复

#### Scenario: Configure two instances independently
- **WHEN** 用户为同类型的两个面板实例设置不同参数
- **THEN** 两个实例分别保留自己的设置，不发生跨实例覆盖

### Requirement: Trading and evidence boundaries in panels

交易、持仓、风险、Evidence 和回测面板 MUST 明确区分演示交易、回放数据、fixture 数据和真实数据；任何面板不得绕过全局交易锁直接创建交易副作用。

#### Scenario: Render a locked trade ticket
- **WHEN** 用户打开交易面板且交易锁处于锁定态
- **THEN** 交易控件显示锁定原因，点击买卖或撤单不会产生交易副作用

#### Scenario: Show fixture provenance
- **WHEN** 面板使用 fixture 或合成数据
- **THEN** 面板或统一状态区显示数据来源，不能将其标记为 LIVE

### Requirement: Full panel parity before native cutover

每个现有面板类型在正式切换前 MUST 拥有对应的原生视图、真实的面板内容、面板级交互和与旧产品一致的状态反馈。`pending`、`lane ready`、`fixture empty state` 或仅展示 primitive 数量的文本投影只能用于开发中间态，不能作为面板实现或验收结果。

#### Scenario: Render the default workspace
- **WHEN** 用户打开默认工作区
- **THEN** 每个默认面板显示对应的实际面板内容和交互，而不是统一 Shell 占位卡片或面板契约说明文字

#### Scenario: Reject a placeholder panel
- **WHEN** 某面板只返回 pending 文本、primitive 计数或未绑定面板视图
- **THEN** 集成门禁 MUST 将该面板视为未完成，不得允许 native-cutover 完成

#### Scenario: Preserve existing panel coverage
- **WHEN** 迁移完成并扫描现有面板注册表
- **THEN** 每个已注册类型都有唯一的原生实现映射，未知类型才允许进入明确的迁移错误/降级路径
