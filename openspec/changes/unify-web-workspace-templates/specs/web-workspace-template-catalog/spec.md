## Purpose

定义 KATANAview Web 端可浏览、可组合、可验证的工作区模板目录，使产品只用既有面板与主题令牌交付一致的八家族体验，并与任何结构参考保持明确的原创边界。

## ADDED Requirements

### Requirement: Catalog exposes exactly eight ordered template families
系统 SHALL 公开按以下顺序排列的八个工作区模板家族，家族标识 SHALL 精确为 `market-monitor`、`capital-flow`、`momentum`、`review-auction`、`orderflow`、`research`、`quant-risk`、`multi-asset`。每个家族 SHALL 提供面向用户的 KATANAview 自有名称、说明、图标和该家族的模板列表，并且扁平模板目录 SHALL 保持相同的家族顺序及家族内顺序。

#### Scenario: Consumer reads family and flat catalogs
- **WHEN** Web 新建工作区界面读取模板目录
- **THEN** 它获得八个不重复且顺序稳定的家族，并能从这些家族无遗漏、无重复地展平出同一个模板目录

### Requirement: Catalog contains exactly eighteen curated KATANAview presets
系统 SHALL 只在模板目录中发布以下 18 个非空白模板，并 SHALL 按以下家族归属策展：`market-monitor` 包含“A股盯盘”“盘中综合”；`capital-flow` 包含“盘中资金动向”“题材资金”；`momentum` 包含“连板天梯”“涨停晋级”；`review-auction` 包含“每日复盘”“集合竞价”；`orderflow` 包含“Crypto订单流”“期货订单流”“DOM Scalp”“Footprint Focus”“Liquidity Hunter”；`research` 包含“研究桌”“题材雷达”；`quant-risk` 包含“回测实验室”；`multi-asset` 包含“全球指数”“多股对比”。空白工作区 SHALL 作为独立入口存在，且 SHALL NOT 被计入任一家族或 18 个模板。

#### Scenario: User opens the template chooser
- **WHEN** 用户打开新建工作区模板选择器
- **THEN** 界面按八个家族展示且仅展示上述 18 个模板，并在家族目录之外展示一个空白工作区入口

#### Scenario: User browses every family
- **WHEN** 用户依次选择八个家族
- **THEN** 每个家族显示其规定模板，全部家族合计恰好 18 个互不重复的模板

### Requirement: Every template has complete typed metadata
每个非空白模板 SHALL 具有唯一稳定的 `id`、用户可见名称与说明、图标、市场 universe、面板实例、12 列布局，以及 required `family`、`theme`、`source`。`family` SHALL 是八个家族标识之一；`theme` SHALL 是 Web 端支持的主题标识；`source` SHALL 具有 `{kind:'project'|'structural-reference', label:string, codeCopied:false}` 形状。模板 MAY 提供初始 `containers` 和 `filters`，但提供时 SHALL 与面板实例及 Workspace 可持久化形状兼容。

#### Scenario: Consumer inspects template metadata
- **WHEN** 任一目录模板被读取
- **THEN** 其 required 元数据均存在、家族和主题可识别、来源标签非空且 `codeCopied` 恒为 `false`

### Requirement: Templates compose only registered Web panels
每个模板面板 SHALL 使用 Web 面板注册表已有的 42 个 `PanelType` 之一，并 SHALL 复用现有 `PanelInstance` 语义。目录 SHALL NOT 创建另一套面板类型、渲染器或模板专用面板。每个面板 ID SHALL 在模板内唯一，每个面板 SHALL 恰好属于一个有效容器；模板省略 `containers` 时，系统 SHALL 从 `PanelInstance.containerId` 确定性派生容器。

#### Scenario: Template is instantiated
- **WHEN** 用户从目录创建任一 curated 模板
- **THEN** 每个面板都由现有注册表渲染，容器成员只引用该模板内的面板，且不存在孤立或重复归属的面板

### Requirement: Every curated layout is valid on the twelve-column grid
每个模板布局项 SHALL 引用一个且仅一个有效容器， SHALL 满足 `x >= 0`、`y >= 0`、`w > 0`、`h > 0` 与 `x + w <= 12`，并 SHALL 使其承载面板满足注册表 `PANEL_META` 的 `minW` 和 `minH`。同一初始布局中的矩形 SHALL NOT 重叠。

#### Scenario: Catalog layouts are checked against panel minima
- **WHEN** 系统校验全部 18 个模板
- **THEN** 所有布局项都在 12 列边界内、不重叠、引用有效容器，并满足容器中每个面板类型的最小宽高

### Requirement: Catalog validation is deterministic and comprehensive
系统 SHALL 提供一个可调用的目录校验入口，一次检查家族集合和顺序、18 个模板的精确名称与归属、家族及模板 ID 唯一性、扁平与分组目录一致性、required 元数据、来源边界、已注册面板类型、面板/容器/布局引用、12 列边界、矩形重叠和 `PANEL_META` 最小尺寸。对同一目录重复调用 SHALL 产生相同且按确定顺序排列的结果；内置目录 SHALL 产生零个问题。

#### Scenario: Built-in catalog is validated
- **WHEN** 目录契约测试调用校验入口
- **THEN** 校验完成且返回零个问题

#### Scenario: Invalid fixture is validated
- **WHEN** 校验器接收含重复 ID、未知面板、悬空容器、越界或小于最小尺寸布局的目录 fixture
- **THEN** 它为每类违规返回可定位到家族、模板和对象 ID 的确定性问题，而不是静默修正数据

### Requirement: Template presentation uses only KATANAview theme tokens
模板选择器、模板创建后的工作区框架和面板容器 SHALL 仅使用现有 Material system tokens 与 terminal semantic tokens 表达背景、表面、边框、文字、主色、涨跌、图表和联动组语义。所有模板 SHALL 保持同一 KATANAview 组件语言，并 SHALL NOT 引入外部品牌、外部文案、外部素材、外部色板或外部数据 API。

#### Scenario: User previews and creates structurally referenced templates
- **WHEN** 用户浏览或创建 `source.kind` 为 `structural-reference` 的模板
- **THEN** 界面仍只呈现 KATANAview 名称、组件、令牌和现有数据源，且来源元数据明确 `codeCopied:false`

#### Scenario: User changes supported theme
- **WHEN** 用户在模板工作区切换受支持主题
- **THEN** 工作区框架与所有面板通过统一令牌同步更新，涨跌语义继续分别取 terminal 的 up/down token
