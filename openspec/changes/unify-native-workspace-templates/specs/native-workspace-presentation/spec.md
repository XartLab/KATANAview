## Purpose

定义原生 Workspace 模板在 KATANAview Shell 中的统一视觉、Dock、主题、状态与交互表现，使每个 preset 共享同一项目设计语言和可持久化运行模型。

## ADDED Requirements

### Requirement: All presets use the KATANAview workspace design language
所有模板 SHALL 呈现为同一个 Windows 原生 Rust/GPUI Shell 内的密集证据驾驶舱，而不是独立页面。Shell MUST 保持 truth/safety、operator context、active task、status/provenance、secondary tools 的优先级；panel header、dense rows、tab stack、12 列间距、数据对齐、focus、missingness 和 structured alternative MUST 遵守项目 DESIGN/MOTION 契约。

#### Scenario: Switching between unrelated template families
- **WHEN** 用户从资金流模板切换到复盘或多资产模板
- **THEN** Shell、Workspace tabs、Panel header、状态/来源语言、键盘/focus 规则和密度保持一致，仅 panel 组合、布局、filter 和任务上下文改变

#### Scenario: Reduced motion is active
- **WHEN** 用户实例化模板、切换 Workspace、移动或切换 Tab 且 reduced motion 生效
- **THEN** 目标状态立即提交并保留 focus，系统不执行依赖动画的移动、重排、闪烁、脉冲或入场序列

### Requirement: Theme tokens have one runtime authority
所有 Shell、Dock、Panel、Table、Chart、Heatmap、Orderflow、状态和交互颜色/字体/间距/密度 MUST 从活动 Workspace theme reference 解析到项目 `ThemeKind` 和完整 `ThemeTokens`。项目运行时令牌的唯一权威 MUST 是 `crates/katana-theme/src/lib.rs`；系统 MUST NOT 复制外部模板色板、硬编码第二组涨跌色或以 GPUI Component 默认主题替换产品值。

#### Scenario: Template requests a supported theme
- **WHEN** 活动 Workspace theme reference 为 light、dark 或 terminal
- **THEN** Shell 与每个已挂载 panel/render surface 在同一更新中消费对应的完整 ThemeTokens，包括 theme-defined up/down、chart、heatmap、orderflow、link group、focus 和 state roles

#### Scenario: External preset suggests a branded palette
- **WHEN** 来源映射包含外部品牌色、装饰性渐变、玻璃效果或相反的硬编码涨跌色
- **THEN** 原生 preset 只保留结构意图并使用 KATANAview 语义 token，不创建、复制或加载该色板

### Requirement: DockArea consumes the complete active Workspace graph
原生 Dock adapter SHALL 从活动 Workspace 的 containers、member order、active tab、layout 和 PanelInstance 构建 Dock；每个 mounted panel MUST 接收其 instance id、type、config、link group、解析后的 symbol/universe/filter/case 上下文和活动 ThemeTokens。系统 MUST NOT 依赖固定 panel type 列表、固定五面板 golden-slice 分支或忽略持久化几何。

#### Scenario: Container has multiple tabs
- **WHEN** 活动 Workspace container 包含多个 memberIds 并指定 activeId
- **THEN** DockArea 生成一个保持成员顺序和活动项的真实 tab stack，非活动内容退出键盘遍历，切换 Tab 后活动项可持久化

#### Scenario: Panel config and group differ between instances
- **WHEN** 同一 multi-instance PanelSpec 在两个 container 中具有不同 config 和 A/B/C/D/Independent group
- **THEN** 两个原生 view 分别消费各自配置和解析后的 quote 上下文，不共享错误的全局配置或 symbol

#### Scenario: Workspace contains all supported panel types
- **WHEN** Workspace 引用任一规范 PanelSpec
- **THEN** Dock adapter 经统一 registry/dispatch 边界挂载其原生实现或返回明确的不可用诊断，绝不静默跳过、替换为无意义占位或阻止其他 container 使用

### Requirement: Dock geometry reflects the 12-column layout
原生 Dock layout SHALL 以 Workspace 的 12 列 x/y/w/h 和 minW/minH 为权威，确定 container 的横向 split、纵向 row、尺寸比例和最小约束；同一有效 Workspace 在重建、切换和恢复后 MUST 保持等价 container 几何与 tab membership。

#### Scenario: Workspace has multiple rows and unequal columns
- **WHEN** layout 描述多行且各 container 的 x/w 不同
- **THEN** DockArea 按 y/h 形成纵向区域、按 x/w 形成横向区域，并以列/行比例而非硬编码像素列表计算 split

#### Scenario: Window is constrained
- **WHEN** 可用窗口小于模板的理想尺寸
- **THEN** 系统优先保留 truth/safety、活动任务、tab 和最小尺寸语义，通过项目允许的滚动/收缩行为降级，不改变持久化 layout、不把桌面模板变成移动页面

### Requirement: Workspace changes rebuild the active Dock coherently
实例化、切换、恢复或编辑活动 Workspace 后，Shell SHALL 从最新 Workspace 快照重建或增量同步 Dock，并拒绝来自旧 Workspace、旧 panel instance 或旧主题的迟到回调。未受影响的用户状态 MUST 按 DESIGN/MOTION 连续性规则保存。

#### Scenario: User switches Workspace
- **WHEN** 用户切换到另一个已保存 Workspace
- **THEN** active Workspace id、Dock graph、theme、filters、universe/case、group quotes 和可见状态一起切换，旧 Workspace 的迟到事件不能重新挂载或重标当前 panel

#### Scenario: User returns to a Workspace
- **WHEN** 用户切走后再次返回
- **THEN** container membership、active tabs、layout、panel configs/groups、filters、theme 和 group quotes 从该 Workspace 的持久化状态恢复

### Requirement: Theme selection is workspace-scoped and persistent
主题选择 SHALL 更新活动 Workspace 的 theme reference、立即重新解析 ThemeTokens、传播给全部已挂载 views/renderers 并通过 WorkspaceStore 持久化。其他 Workspace 的主题 MUST 保持不变；重启后活动和非活动 Workspace MUST 恢复各自主题。

#### Scenario: User cycles theme control
- **WHEN** 用户在一个 Workspace 中从 dark 切换到 terminal
- **THEN** Shell、Dock 和所有 panel 在一次逻辑状态变更中使用 terminal tokens，该 Workspace 保存 terminal 引用，其他 Workspace 不改变

#### Scenario: Application restarts
- **WHEN** Workspace 集合保存后重新加载
- **THEN** 每个 Workspace 的 theme reference 被恢复并在其激活时解析为权威 ThemeTokens，不依赖进程级临时默认值

### Requirement: THEME command executes the same theme action
GO Bar 的 `THEME` 命令 SHALL 走与可见主题控件相同的 workspace-scoped action boundary，而不是只返回说明文字。无参数 `THEME` MUST 按 light → dark → terminal → light 循环；解析或执行结果 MUST 在 command feedback 中明确显示目标主题。

#### Scenario: User submits THEME
- **WHEN** 活动 Workspace 为 dark 且用户提交 `THEME`
- **THEN** 活动 Workspace 切换并持久化 terminal，所有消费者收到 terminal ThemeTokens，反馈明确包含 `THEME terminal`

#### Scenario: Visible control and command are interleaved
- **WHEN** 用户交替使用主题控件和 THEME 命令
- **THEN** 两个入口共享同一顺序、持久化和传播语义，不产生 Shell 主题与 panel 主题不一致

### Requirement: Replay uses the replay semantic state
当数据或运行状态为 Replay 时，所有 panel/render status MUST 映射到 `ThemeTokens.states.replay`/Replay visual state，并显示 `REPLAY` 文本及 replay clock/sequence；Replay MUST NOT 被映射为 Fixture、Partial、Live、Error 或涨跌方向色。退出 Replay 后状态 MUST 由当前权威数据状态重新计算。

#### Scenario: Orderflow enters replay
- **WHEN** orderflow 数据模式变为 Replay
- **THEN** RenderStatus kind 为 Replay，标签包含 REPLAY 及可用来源/时钟信息，颜色从活动 ThemeTokens 的 `states.replay` 读取

#### Scenario: Market panel enters replay
- **WHEN** chart、table、market 或 quant panel 消费 replay 数据
- **THEN** 它们使用相同 Replay semantic state，交易路径保持不可用，并且不因底层 fixture 来源而显示 Fixture 或 Partial 色义

#### Scenario: Replay exits
- **WHEN** replay 状态机退出并恢复先前数据模式
- **THEN** 所有 mounted panel 直接显示恢复后的准确状态，Replay 颜色和标签不残留、不播放退出动画

### Requirement: Persistence failures remain honest and non-destructive
Workspace、theme、filters、layout 或 active tab 的保存失败 MUST 保留当前内存状态并给出可定位错误；系统 MUST NOT 声称已保存、清空现有 archive 或用模板默认值覆盖用户工作区。

#### Scenario: WorkspaceStore write fails
- **WHEN** 主题或 Dock 状态改变后持久化写入失败
- **THEN** 当前会话继续使用已接受的状态，Shell 显示保存失败及目标路径/原因，原有可读持久化文件不被替换为部分内容
