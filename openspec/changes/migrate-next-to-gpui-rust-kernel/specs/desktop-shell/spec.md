## Purpose

为 KATANAview 提供一个以原生窗口为承载的完整终端壳，使用户能够在桌面环境中使用与现有产品一致的工作区、面板布局、主题和状态反馈。

## ADDED Requirements

### Requirement: Native terminal application launch

系统 MUST 提供一个原生桌面入口，启动后直接进入 KATANAview 主终端，而不是依赖浏览器页面或开发服务器。

#### Scenario: Launch into the terminal
- **WHEN** 用户启动 KATANAview 桌面应用
- **THEN** 应用打开主窗口并显示终端 Shell、当前工作区和默认面板布局

#### Scenario: Launch failure is actionable
- **WHEN** 应用无法初始化窗口、字体或图形资源
- **THEN** 应用 MUST 显示可识别的错误原因并以非零状态退出，而不是静默显示空窗口

### Requirement: Workspace dock interaction

系统 MUST 支持用户对工作区内的面板执行打开、关闭、移动、调整大小、堆叠和 Tab 切换操作。

#### Scenario: Move and resize a panel
- **WHEN** 用户拖动面板或调整面板边界
- **THEN** 面板位置和尺寸立即更新，其他面板保持可见且布局不产生未声明的跳变

#### Scenario: Stack panels as tabs
- **WHEN** 用户将一个面板放入已有面板容器
- **THEN** 容器显示面板 Tab，用户可以切换活动面板且每个面板实例的状态保持独立

### Requirement: Workspace persistence

系统 MUST 持久化当前工作区集合、活动工作区、面板实例、面板容器、布局、联动组和面板配置，并在下次启动时恢复。

#### Scenario: Restore a saved workspace
- **WHEN** 用户关闭应用后再次启动
- **THEN** 系统恢复上次保存的活动工作区、布局、面板 Tab、联动组和配置

#### Scenario: Recover from an invalid workspace record
- **WHEN** 持久化记录缺失、版本过旧或字段非法
- **THEN** 系统 MUST 保留可恢复字段，无法恢复的部分降级到默认值，并继续进入可用终端

### Requirement: Terminal shell status feedback

系统 MUST 在主 Shell 中提供 GO Bar、行情带、回放控制、市场案例提示、工作区 Tab 和状态栏，并持续反映当前工作区与数据源状态。

#### Scenario: Reflect active workspace state
- **WHEN** 用户切换工作区或切换面板品种
- **THEN** GO Bar、市场案例提示、面板数量和状态栏显示当前状态

#### Scenario: Reflect data source health
- **WHEN** 行情源变为实时、过期、回放或 fixture
- **THEN** 状态栏显示对应状态，且不得将 fixture 数据标记为实时行情
