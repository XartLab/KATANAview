## Purpose

定义 KATANAview 终端的核心领域语义，使面板、工作区、命令、联动组、快捷键、回放和 PAPER 风控在运行时迁移后保持同一套可测试规则。

## ADDED Requirements

### Requirement: Panel contract and instance identity

系统 MUST 将面板类型契约与面板实例身份分离。面板类型描述能力和默认元数据，面板实例拥有独立 id、容器、联动组和配置；同一类型 MUST 支持多个相互独立的实例，除非该类型声明为单例。

#### Scenario: Open multiple instances
- **WHEN** 用户两次打开允许多实例的面板类型
- **THEN** 系统创建两个不同 id 的面板实例，分别保存布局、品种和配置

#### Scenario: Enforce a singleton panel
- **WHEN** 用户尝试再次打开声明为单例的面板类型
- **THEN** 系统聚焦已有实例，不创建第二个实例

### Requirement: Link-group symbol propagation

系统 MUST 支持 A、B、C、D 和独立五种品种联动语义。属于同一联动组的报价面板共享该组品种；独立面板只更新自身品种；GO Bar bare symbol 和自选股选择 MUST 只驱动主组 A。

#### Scenario: Update a linked group
- **WHEN** 用户在 B 组面板上切换品种
- **THEN** B 组所有报价绑定面板显示新标的，A、C、D 组和独立面板不变

#### Scenario: Select a symbol from the command bar
- **WHEN** 用户通过 GO Bar 输入 bare symbol 或从自选股选择标的
- **THEN** 系统更新 A 组品种，不修改 B、C、D 和独立面板

### Requirement: Command plan behavior

系统 MUST 解析并执行现有 GO Bar 动词命令，包括回测、运行审阅、资讯、风险和主题命令；无法识别的命令 MUST 按既有 bare symbol、面板别名或错误提示规则处理。

#### Scenario: Run a backtest command
- **WHEN** 用户输入 `bt <strategy> <symbol>` 且策略别名有效
- **THEN** 系统切换到量化工作区或实验室上下文，绑定标的和策略，并显示可追踪的执行计划

#### Scenario: Reject an unknown strategy
- **WHEN** 用户输入未知策略别名
- **THEN** 系统不执行回测，不改变当前工作区，并给出明确的未识别命令反馈

### Requirement: Replay and hotkey semantics

系统 MUST 保持回放态、播放/暂停、全局快捷键、面板作用域和交易类快捷键的既有语义。回放态下交易类快捷键不得产生真实或模拟下单副作用。

#### Scenario: Toggle replay playback
- **WHEN** 用户已经进入回放态并触发播放/暂停快捷键
- **THEN** 系统只切换回放播放状态，不改变日常 fixture 直播态

#### Scenario: Suppress trading shortcuts during replay
- **WHEN** 用户处于回放态并触发交易类快捷键
- **THEN** 系统不创建订单、不修改持仓，只保留必要的状态反馈

### Requirement: PAPER risk gate

系统 MUST 在所有交易意图进入执行边界前经过统一的 PAPER/RiskGate 判断。默认锁定态下，交易意图 MUST 被拦截并返回可见原因。

#### Scenario: Block a locked trade intent
- **WHEN** 用户在默认演示锁定态触发买入、卖出或撤单意图
- **THEN** 系统不执行交易副作用，并显示“演示模式：交易已锁定”或等价明确原因

#### Scenario: Evaluate a non-trading intent
- **WHEN** 用户触发面板打开、工作区切换或主题快捷键
- **THEN** 系统不经过交易拦截路径，并正常执行对应 UI 意图

### Requirement: Domain state migration compatibility

系统 MUST 能读取现有工作区存档中的可兼容字段，并将旧版单工作区、v1/v2 工作区和非法联动组值转换为当前领域模型。

#### Scenario: Migrate a legacy workspace
- **WHEN** 用户首次启动新客户端且存在旧版工作区存档
- **THEN** 系统迁移面板、布局、活动工作区和可识别配置，并保留可恢复的用户数据

#### Scenario: Normalize invalid link-group data
- **WHEN** 存档包含未知联动组或缺失组品种映射
- **THEN** 系统将非法值降级为独立或默认组，不因单个坏字段阻止应用启动
