## Purpose

将现有 KATANAview 的视觉语言转化为可验证、可复用的视觉契约，保证运行时从 Web/DOM 切换为原生桌面后仍然呈现同一产品，而不是套用基础组件库默认外观。

## ADDED Requirements

### Requirement: Preserve visual tokens

系统 MUST 保持现有终端的颜色、字体层级、字号、字重、间距、密度、边框、分隔线、圆角、面板标题栏和状态色语义。所有核心面板 MUST 使用统一 token，不得各自定义冲突的同义颜色或尺寸。

#### Scenario: Render the same semantic state
- **WHEN** 两个不同面板展示相同的涨跌、警告、过期或锁定状态
- **THEN** 两个面板使用相同的语义颜色、文本层级和状态反馈

#### Scenario: Add a new panel
- **WHEN** 新面板接入终端
- **THEN** 新面板能够使用统一视觉 token 完成标题栏、内容密度、边界和状态呈现，不需要复制另一面板的私有样式

### Requirement: Preserve supported themes

系统 MUST 支持现有 light、dark 和 terminal/TV 主题语义，并保持主题切换对主 Shell、面板、图表、菜单、弹层和状态栏的一致影响。

#### Scenario: Switch from dark to light
- **WHEN** 用户在终端中切换主题
- **THEN** 所有可见区域同步更新主题，且当前工作区、面板状态和数据不丢失

#### Scenario: Restart with a saved theme
- **WHEN** 用户重新启动应用
- **THEN** 应用在首次显示主要内容前恢复上次保存的主题，避免先显示错误主题再闪回

### Requirement: Preserve terminal density and hierarchy

系统 MUST 保持金融终端需要的信息密度、标题层级、数值对齐、买卖列关系和面板之间的视觉分区；默认布局不得退化为大间距、低信息密度的通用管理后台。

#### Scenario: Display a quote-heavy workspace
- **WHEN** 用户打开默认行情工作区
- **THEN** 行情、盘口、逐笔、图表和订单流在首屏保持既有信息层级与紧凑布局

#### Scenario: Resize the window
- **WHEN** 用户调整窗口尺寸
- **THEN** 面板按已定义的最小尺寸和布局规则重排，不出现文字遮挡、关键数据不可读或无边界溢出

### Requirement: Preserve interaction visual states

系统 MUST 为 hover、active、focused、selected、disabled、locked、stale、replay 和 error 状态提供一致且可辨识的视觉反馈。

#### Scenario: Focus a command input
- **WHEN** GO Bar 获得键盘焦点
- **THEN** 用户可以看到明确的 focus 状态，且该状态符合终端主题和输入层级

#### Scenario: Lock a trading surface
- **WHEN** 交易面板进入锁定态
- **THEN** 锁定状态在控件、面板标题或状态区中可见，且视觉反馈不依赖鼠标悬停

### Requirement: Visual baseline verification

系统 MUST 对关键桌面视图建立可重复的视觉基线，并在视觉 token、布局或高频绘制变更后对照验证关键区域。

#### Scenario: Compare the default workspace
- **WHEN** 使用固定数据和固定窗口尺寸渲染默认工作区
- **THEN** 验收结果可以对比 Shell、面板边界、标题栏、表格密度、图表色彩和状态栏等关键区域

#### Scenario: Detect an unintended style drift
- **WHEN** 迁移导致关键颜色、间距或层级超出允许差异
- **THEN** 验收 MUST 标记视觉回归并阻止该变更进入最终切换
