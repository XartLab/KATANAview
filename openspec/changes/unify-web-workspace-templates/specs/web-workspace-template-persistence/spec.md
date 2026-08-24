## Purpose

定义 Web Workspace 如何继承并保存模板身份、家族、主题和筛选元数据，使模板创建、工作区切换与浏览器刷新保持一致，同时兼容已有本地存档。

## ADDED Requirements

### Requirement: Creating a workspace preserves template provenance and state
用户从非空白模板创建 Workspace 时，系统 SHALL 将模板的 `id`、`family`、`theme`、`filters` 分别写为 Workspace 的 `templateId`、`templateFamily`、`theme`、`filters`，并 SHALL 复制模板的面板、容器、布局和筛选数据，使后续 Workspace 内修改不会改变只读模板目录。用户从空白入口创建 Workspace 时，系统 SHALL 使用空白模板身份与受支持的默认主题，并 SHALL 创建空面板、空容器和空布局。

#### Scenario: User creates a curated workspace
- **WHEN** 用户选择任一 18 个 curated 模板
- **THEN** 新 Workspace 立即成为活动工作区，具有所选模板的身份、家族、主题和筛选元数据，并渲染该模板的独立面板、容器和布局副本

#### Scenario: User modifies a created workspace
- **WHEN** 用户在已创建 Workspace 中移动面板、调整布局或改变筛选值
- **THEN** 只修改该 Workspace，模板目录及从同一模板创建的其他 Workspace 保持不变

#### Scenario: User creates a blank workspace
- **WHEN** 用户选择空白工作区
- **THEN** 系统创建可识别为空白模板来源且没有面板、容器和布局的 Workspace，并应用受支持的默认主题

### Requirement: Template metadata persists with the existing workspace archive
系统 SHALL 将每个 Workspace 的 `templateId`、`templateFamily`、`theme`、`filters` 与现有 Workspace 字段一起写入同一浏览器 localStorage 工作区存档，不得建立第二套模板存储。重新水合时，系统 SHALL 恢复这些字段及活动 Workspace 标识，而不改变用户保存的面板、容器、布局或筛选值。

#### Scenario: Browser reload restores a templated workspace
- **WHEN** 用户从 curated 模板创建 Workspace、改变其主题或筛选，然后刷新页面
- **THEN** 系统从现有工作区存档恢复同一活动 Workspace、模板身份、家族、主题、筛选、面板、容器和布局

#### Scenario: Multiple workspaces are restored
- **WHEN** 存档包含来自不同家族且使用不同主题或筛选的多个 Workspace
- **THEN** 水合后每个 Workspace 保留自己的元数据，并恢复存档指定的活动 Workspace

### Requirement: Existing archives remain usable
系统读取缺少 `templateId`、`templateFamily`、`theme` 或 `filters` 的既有 Web Workspace 存档时 SHALL 保留其名称、面板、容器、布局、universe、case 和联动组数据，并 SHALL 为缺失主题选择受支持的默认值。系统 SHALL NOT 因无法推断模板身份而把旧 Workspace 冒充为某个 curated 模板。

#### Scenario: Legacy workspace without template metadata is hydrated
- **WHEN** 浏览器存档包含一个有效但没有新模板元数据的 Workspace
- **THEN** Workspace 可正常打开，既有交易桌状态不丢失，主题有确定默认值，模板身份及家族保持未指定

#### Scenario: Legacy workspace is saved after hydration
- **WHEN** 用户打开旧 Workspace 并触发下一次正常持久化
- **THEN** 新元数据形状与既有 Workspace 数据一起写回同一存档，且不创建额外 localStorage key

### Requirement: Active workspace owns the applied theme
系统 SHALL 将当前活动 Workspace 的 `theme` 应用于 Web 根主题类和统一 Material/terminal CSS tokens。切换 Workspace SHALL 应用目标 Workspace 保存的主题；用户通过现有主题选择器改主题 SHALL 同时更新根主题和当前活动 Workspace 的 `theme`，并继续派发既有主题变更通知供图表重新取色。

#### Scenario: User switches between differently themed workspaces
- **WHEN** 用户在两个保存了不同主题的 Workspace tab 间切换
- **THEN** 根主题、工作区框架和面板图表随活动 Workspace 同步切换，非活动 Workspace 的主题元数据不被覆盖

#### Scenario: User changes the active workspace theme
- **WHEN** 用户在主题选择器中选择另一个受支持主题
- **THEN** 页面立即应用该主题，当前 Workspace 的 `theme` 更新并被持久化，依赖主题变更事件的图表立即重新取色

### Requirement: Workspace filters preserve template intent without inventing a data API
`filters` SHALL 是可序列化的 Workspace 元数据，创建时从模板复制，水合时原样恢复，并由已存在、明确支持相应键的 Web 消费方选择性读取。未知筛选键 SHALL 保留在存档中但 SHALL NOT 触发外部请求、改变数据源或导致 Workspace 无法打开。

#### Scenario: Known template filters are restored
- **WHEN** 一个模板声明的市场、品种或视图筛选被复制到 Workspace 并经历浏览器刷新
- **THEN** 已支持这些键的现有组件读取恢复值，且存档中的筛选内容保持可序列化

#### Scenario: Archive contains an unknown filter key
- **WHEN** 水合的 Workspace `filters` 含当前 Web 版本不识别的键
- **THEN** Workspace 正常打开并在下次保存时保留该键，系统不为它调用新的或外部数据 API
