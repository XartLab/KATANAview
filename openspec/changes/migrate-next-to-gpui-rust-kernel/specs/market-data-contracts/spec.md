## Purpose

统一原生客户端消费行情、回放、订单流、量化服务和 fixture 数据的可观察契约，使数据源切换不会改变面板语义、状态标识或用户对数据可信度的判断。

## ADDED Requirements

### Requirement: Unified market data records

系统 MUST 为报价、指数、新闻、逐笔成交、订单簿、订单流、回测统计和曲线数据提供稳定的字段语义、时间字段和来源标识。客户端不得因上游适配器不同而改变面板所需的核心语义。

#### Scenario: Consume a quote update
- **WHEN** 数据源返回一个有效报价更新
- **THEN** 客户端更新对应标的的价格、涨跌、成交量、时间和来源状态

#### Scenario: Reject malformed data
- **WHEN** 上游返回缺失关键标识、非法数值或不可解析时间的数据
- **THEN** 客户端丢弃该条记录并保留上一条有效状态，同时记录可诊断的错误

### Requirement: Fixture and replay data modes

系统 MUST 支持 fixture、实时轮询和回放三种可区分的数据模式。回放模式 MUST 提供确定性的时间推进、播放/暂停和状态订阅；fixture 数据 MUST 不能伪装成实时数据。

#### Scenario: Enter replay mode
- **WHEN** 用户从终端进入回放模式
- **THEN** 所有订阅面板按照回放时钟消费数据，状态区显示回放状态，且实时交易快捷键被静默或拦截

#### Scenario: Pause and resume replay
- **WHEN** 用户暂停或继续回放
- **THEN** 数据时间游标和面板内容对应停止或继续推进，不重置当前工作区布局和面板视图

### Requirement: Live source fallback

系统 MUST 按既有数据源优先级消费实时行情，并在上游不可达、超时或返回空结果时降级到可声明的备用源或空态。降级过程 MUST 对用户可见。

#### Scenario: Primary source unavailable
- **WHEN** 主实时行情源超时或无法连接
- **THEN** 客户端尝试已配置的备用源；若备用源也不可用，则保持上一有效快照并显示 STALE/不可用状态

#### Scenario: Recover the primary source
- **WHEN** 主行情源恢复并返回有效数据
- **THEN** 客户端恢复消费主源并更新来源状态，不重复插入旧时间戳数据

### Requirement: External backtest service contract

系统 MUST 能调用现有回测服务的健康检查、策略目录、单次回测和参数扫描能力，并将服务错误、超时、数据来源和 fixture 回退状态传递到量化面板。

#### Scenario: Run a successful backtest
- **WHEN** 用户提交有效品种、策略和参数且服务可用
- **THEN** 客户端显示统计、交易记录、权益曲线、回撤、月度收益和来源信息

#### Scenario: Backtest service unavailable
- **WHEN** 回测服务健康检查失败或请求超时
- **THEN** 客户端不崩溃，明确显示服务不可用，并按面板规则使用标记为 fixture 的演示数据或空态

### Requirement: Data freshness and provenance

系统 MUST 为每个数据流维护可判断的新鲜度和来源状态，至少区分 LIVE、STALE、REPLAY、FIXTURE、PARTIAL、ERROR 或等价状态。

#### Scenario: Mark a stale stream
- **WHEN** 某数据流超过其新鲜度阈值未收到有效更新
- **THEN** 系统将该流标记为 STALE，并阻止 UI 将旧数据描述为实时

#### Scenario: Expose data provenance
- **WHEN** 用户查看行情、订单流或回测结果
- **THEN** 用户可以看到数据来自实时源、回放、fixture、合成数据或回测服务
