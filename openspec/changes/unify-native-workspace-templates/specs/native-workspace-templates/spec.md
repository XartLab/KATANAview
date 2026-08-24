## Purpose

定义 KATANAview 项目自有、可组合且可迁移的原生 Workspace 模板目录，使外部结构观察收敛为少量内部模板族，而不是产生逐页分叉或第二套运行时。

## ADDED Requirements

### Requirement: WorkspaceTemplate is a composition value
系统 SHALL 提供项目自有的 `WorkspaceTemplate` 组合值。模板的可实例化状态 MUST 仅包含 panels、containers、layout、universe、case、default filters 和 theme reference；preset id、显示名、模板族和来源记录 MUST 作为 catalog descriptor 元数据与组合值分离。

#### Scenario: Template round-trip preserves only maintainable composition
- **WHEN** catalog 中的任一 preset 被序列化并反序列化
- **THEN** 其组合值只恢复 panels、containers、layout、universe、case、default filters 和 theme reference，且不包含第三方品牌、源码、CSS、素材、远程组件或运行时 URL

#### Scenario: Preset metadata does not leak into Workspace state
- **WHEN** 用户从 preset 实例化 Workspace
- **THEN** Workspace 获得独立 id/name 和组合状态，catalog descriptor 的外部来源元数据不成为运行时依赖

### Requirement: Catalog converges 31 presets into eight families
系统 SHALL 暴露恰好 8 个内部模板族和恰好 31 个项目自有 presets。模板族 MUST 为 `live-market-monitor`、`capital-flow-map`、`limit-up-momentum`、`review-auction`、`sentiment-risk`、`multi-asset-compare`、`theme-research` 和 `event-intelligence`；每个 preset MUST 归属且仅归属一个模板族。

#### Scenario: Catalog inventory is complete and unique
- **WHEN** 调用方枚举模板目录
- **THEN** 返回 8 个非空模板族、31 个唯一 preset id，且不存在未归类、重复归类或第九个页面特例族

#### Scenario: Presets remain compositions rather than page implementations
- **WHEN** 两个外部观察项共享同一任务和模块组合
- **THEN** 它们通过同一模板族的 panels/containers/layout/config/filter/theme 差异表达，而不是创建独立页面类型、Shell 或主题系统

### Requirement: External observations are attributed structural evidence only
每个由外部观察产生的 catalog descriptor MUST 记录可审计来源、观察项标题或标识、采用的结构属性、拒绝的属性以及 `codeCopied: false`。系统 MUST NOT 把外部品牌、源代码、样式表、素材、接口依赖或远程页面作为模板资产。

#### Scenario: Source mapping is inspectable
- **WHEN** 维护者检查任一外部映射 preset
- **THEN** 能看到来源、采用的信息架构/模块组合、明确拒绝的品牌与实现属性以及未复制代码声明

#### Scenario: External source becomes unavailable
- **WHEN** 原观察 URL、公开 bundle 或站点不再可达
- **THEN** 已发布 preset 仍可完全从项目内 catalog 和 42 个原生 PanelSpec 实例化，不发生网络读取或功能降级

### Requirement: Templates compose the canonical PanelSpec registry
模板 panel type MUST 从规范的 42 项 `PanelSpec` 注册表解析，并遵守每项的 quote-bound、multi-instance、settings 和尺寸契约。只有当 8 个模板族共同需要且现有 42 项均无法表达某个完整能力时，系统 SHALL 通过一个自描述的深 `PanelSpec` 扩展注册表；系统 MUST NOT 为单个 preset 建立轻量包装面板或页面专属面板。

#### Scenario: Existing capability is reused
- **WHEN** preset 需要图表、表格、热力图、事件、资金、筛选、资讯或订单流等已有能力
- **THEN** preset 引用现有 PanelSpec 并通过 PanelInstance config、container/tab 和 filter 组合表达

#### Scenario: Unknown panel type is rejected
- **WHEN** 模板引用不在规范注册表中的 panel type
- **THEN** catalog 校验返回带 preset id、panel instance id 和未知 type 的诊断，且该模板不可实例化

#### Scenario: Singleton constraint is enforced
- **WHEN** 一个模板包含同一 `multiInstance: false` PanelSpec 的多个实例
- **THEN** 校验失败并指出冲突实例，且不生成部分 Workspace

### Requirement: Template graph integrity is validated atomically
实例化前系统 MUST 原子校验 panel id、container id 和 layout item id 唯一；每个 panel MUST 指向一个存在的 container；每个 container MUST 至少有一个存在且不重复的 member，`activeId` MUST 属于 member；每个 panel MUST 恰好出现于其 container；每个 retained container MUST 恰好有一个同 id 的 layout item。

#### Scenario: Valid tab stack is accepted
- **WHEN** container 的 memberIds 全部指向同 container 的 panel，activeId 为其中一项且 layout item 使用 container id
- **THEN** 实例化保留成员顺序、活动 Tab、panel config 和 link group

#### Scenario: Broken graph is rejected without partial output
- **WHEN** 模板存在孤儿 panel、空 container、重复成员、错误 activeId、重复 id、缺少 layout item 或孤儿 layout item
- **THEN** 实例化返回全部可定位诊断且不创建、不持久化任何 Workspace

### Requirement: Layout obeys the canonical 12-column contract
每个 layout item MUST 使用 container id，且满足 `x >= 0`、`y >= 0`、`w > 0`、`h > 0`、`x + w <= 12`。同层 container 矩形 MUST NOT 重叠。有效 `minW`/`minH` MUST 不小于 container 内所有 PanelSpec 最小尺寸的逐轴最大值，且 item 的 `w`/`h` MUST 满足有效最小尺寸。

#### Scenario: Valid multi-row layout is accepted
- **WHEN** 所有 container 都位于 12 列边界内、矩形不重叠并满足成员面板最小尺寸
- **THEN** 实例化保留 x/y/w/h 和归一化后的 minW/minH

#### Scenario: Width exceeds grid
- **WHEN** item 的 x 与 w 使右边界超过第 12 列
- **THEN** 校验指出 preset、container 和越界几何并拒绝实例化

#### Scenario: Tab stack requires larger minimum
- **WHEN** container 中任一 PanelSpec 的 minW 或 minH 大于模板声明或实际 item 尺寸
- **THEN** 校验指出造成约束的 panel type 和所需最小尺寸并拒绝实例化

### Requirement: Instantiation creates independent Workspace state
实例化 SHALL 接收 preset、目标 Workspace id/name 和初始 symbol，上下文无关地生成独立 Workspace。生成过程 MUST 重映射所有 PanelInstance、Container 和 layout 引用为稳定且在目标 Workspace 内唯一的 id，填充 A/B/C/D group quotes，应用 universe、case、default filters 和 theme reference，并且 MUST NOT 修改 catalog 模板。

#### Scenario: Same preset is instantiated twice
- **WHEN** 用户两次实例化同一 preset
- **THEN** 两个 Workspace 的语义组合相同但 Workspace/Panel/Container id 不冲突，修改其中一个不改变另一个或 catalog

#### Scenario: Defaults reach runtime state
- **WHEN** preset 声明 universe、case、default filters 和 theme reference
- **THEN** 新 Workspace 直接包含这些值，所有 A/B/C/D 初始 quote 使用调用方提供的 symbol，Independent 实例只使用其显式配置

### Requirement: Workspace persistence remains backward compatible
版本化 Workspace 持久化 SHALL 保存 panels、containers、layout、universe、case、filters、theme reference、group quotes 和 active workspace。读取旧 v0/v1/v2 记录时 MUST 保留所有可恢复数据，为缺少的 filters 使用空映射、为缺少或无效的 theme reference 使用 Dark，并继续隔离未知 panel type；catalog 更新 MUST NOT 覆盖用户已实例化和编辑的 Workspace。

#### Scenario: Legacy archive has no template fields
- **WHEN** 读取没有 filters 和 theme reference 的可恢复 v0/v1/v2 Workspace
- **THEN** 迁移保留 panel/container/layout/universe/case/group 数据，补空 filters 和 Dark theme reference，并报告所做默认化

#### Scenario: Persisted user workspace outlives preset update
- **WHEN** catalog 中对应 preset 后续改变或删除
- **THEN** 已保存 Workspace 仍按自身持久化组合恢复，不从 catalog 静默重建或覆盖

#### Scenario: No valid panels remain
- **WHEN** 迁移后没有任何已知 panel 可恢复
- **THEN** 系统按既有安全回退恢复项目默认 Workspace，并给出未知类型和回退原因，而不是产生不可用空壳
