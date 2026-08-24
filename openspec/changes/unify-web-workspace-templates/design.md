## Context

见 `proposal.md` 的动机与两份 capability spec 的行为合同。当前 Web 实现已经有：`components/terminal/panel-registry.tsx` 中由 `PANEL_SPECS` 推导的 42 个 `PanelType` 与 `PANEL_META`；`PanelInstance`、`ContainerState` 和 12 列 react-grid-layout；`lib/workspace-templates.ts` 的扁平模板数组；`lib/orderflowPresets.ts` 的平行订单流 preset 定义；`components/terminal/terminal.tsx` 中 `terminal-workspaces-v2` 的 Workspace 存档；以及 `app/globals.css` / `app/terminal.css`、`lib/terminal-theme.ts`、`components/theme-selector.tsx` 提供的 Material/terminal 主题机制。

本变更涉及目录领域模型、布局策展、Workspace 存档、主题所有权和新建菜单。实现必须保持 Web-first；原生 change、原生类型和原生渲染均不是依赖。结构参考只能帮助确定“哪些信息应同时可见”，不能成为代码、名称、品牌、文案、色板、素材或数据 API 的来源。

## Goals / Non-Goals

**Goals:**

- 用一个可枚举、可校验的领域目录表达八个家族和 18 个 KATANAview 模板。
- 让模板只组合注册表已有面板，且每个初始布局在 12 列网格和 `PANEL_META` 最小尺寸约束下成立。
- 让模板身份、家族、主题和筛选成为 Workspace 自身状态，并通过现有存档生命周期可靠恢复。
- 让模板选择器和激活后的工作区继续使用现有 KATANAview Material/terminal 令牌。
- 通过纯目录契约、状态转换测试与浏览器场景分别证明静态完整性、持久化行为和真实 UI 行为。

**Non-Goals:**

- 不新增 `PanelType`、面板渲染器、数据 provider、行情 API 或第二套模板/preset 注册表。
- 不复刻结构参考的页面层级、品牌、文案、颜色、资产或逐像素外观。
- 不修改 Rust/原生工作区；原生后续移植稳定的目录语义，不反向约束本次 Web 实现。
- 不为 `filters` 发明通用查询引擎；只有既有消费者明确支持的键才产生行为，未知键仅透传持久化。
- 不改变现有面板内部交易、行情、回放或 Lab 业务逻辑。

## Decisions

### 1. 一个分组目录是唯一事实源，扁平目录由其派生

`lib/workspace-templates.ts` SHALL 导出：

```ts
export type WorkspaceTemplateFamilyId =
  | 'market-monitor'
  | 'capital-flow'
  | 'momentum'
  | 'review-auction'
  | 'orderflow'
  | 'research'
  | 'quant-risk'
  | 'multi-asset'

export type WorkspaceTemplateSource = {
  kind: 'project' | 'structural-reference'
  label: string
  codeCopied: false
}

export type WorkspaceFilters = Readonly<
  Record<string, string | number | boolean | readonly string[]>
>

export type WorkspaceTemplate = {
  // existing id/name/desc/icon/universe/panels/layout/caseId fields
  family: WorkspaceTemplateFamilyId
  theme: ThemeId
  source: WorkspaceTemplateSource
  containers?: readonly ContainerState[]
  filters?: WorkspaceFilters
}
```

`WORKSPACE_TEMPLATE_FAMILIES` 是有序的八家族数组，每项包含 `id`、KATANAview 名称/说明/图标和 `templates`。`WORKSPACE_TEMPLATES` 只能由该数组 `flatMap` 派生；`BLANK_TEMPLATE` 单独导出，不属于任何家族。模板对象在模块加载后视为只读策展数据，Workspace 创建处负责克隆。

18 个模板的家族归属严格采用 catalog spec 中的矩阵。稳定 ID 使用 kebab-case KATANA 语义，不包含外部品牌；现有用户可见的五个有效 KATANA 模板 ID 在语义仍一致时保持，带外部品牌的旧订单流 ID/名称不进入新目录。`lib/orderflowPresets.ts` 可继续持有 DOM/footprint 等面板 config 的低层 preset，但不再导出另一套公开 Workspace 目录；订单流 Workspace 也由统一家族目录消费。

选择理由：分组结构直接服务 UI，扁平结构兼容现有消费者，派生关系消除两个数组漂移。备选“继续维护扁平数组并在 UI 动态 groupBy”无法稳定家族顺序/元数据；备选“每家族一个模块”会为仅 18 个静态对象制造不必要的文件和循环依赖。

### 2. 主题类型复用现有三主题，不创建模板色板

`ThemeId` 继续是 `light | dark | tv` 的唯一主题标识；模板和 Workspace 只保存这个标识。主题应用仍由现有 `applyTheme` 路径切换根类、写现有兼容主题 key 并派发 `terminal-theme-change`。模板目录本身不保存颜色值，CSS 仍只从 `--md-sys-color-*`、`--term-*` 与 `--link-group-*` 取色。

活动 Workspace 是终端页面上的主题所有者：

1. 水合后或活动 tab 改变时，应用 `activeWorkspace.theme`；缺失值归一为 `dark`。
2. 受控 `ThemeSelector` 变化时，先应用主题，再只更新活动 Workspace 的 `theme`。
3. 非终端独立页面仍可无 props 使用 `ThemeSelector` 的兼容内部行为。

选择理由：复用现有主题切换和图表通知，不引入第四套模板级 CSS。备选“模板仅保存 theme 但不应用”会制造无效元数据；备选“每个模板自带 palette”违反统一设计令牌和原创边界。

### 3. 容器先显式、后确定性派生，布局始终以容器为键

模板如果需要 tab stack，可显式给出 `containers`；否则调用共享纯函数按面板出现顺序对 `PanelInstance.containerId` 分组，`activeId` 取第一个成员。创建 Workspace 时深复制 panels、containers、layout、filters；不复用模板中的数组、嵌套 config 或筛选数组引用。

布局校验以容器为单位。容器的有效最小宽/高分别取其所有成员对应 `PANEL_META.minW/minH` 的最大值，因为任一 tab 激活时都必须可用。布局矩形使用半开区间检查 12 列边界和两两重叠，布局 `i`、容器 ID、成员 ID 和面板 `containerId` 必须形成一一可追踪的引用关系。

选择理由：保持 Dashboard 现有 layout→container 模型，同时允许 curated tab stacks。备选“布局继续指向 panel ID”会破坏现有容器抽象；备选“运行时依赖 RGL 自动扩容/compact”会掩盖坏目录并让初始截图不确定。

### 4. 校验器返回结构化、稳定排序的问题

`validateWorkspaceTemplateCatalog(families = WORKSPACE_TEMPLATE_FAMILIES)` 返回只读 `WorkspaceTemplateCatalogIssue[]`；每项至少包含 `code`、`message`，并在适用时包含 `familyId`、`templateId`、`objectId`。检查顺序固定为：家族合同、模板合同、元数据、panel/container 引用、layout 引用与几何、扁平派生一致性。内置目录在开发/测试入口被断言为空；校验器不静默修复，也不在浏览器 render 时反复运行。

选择理由：结构化结果既能给测试精确断言，也能在未来接入开发诊断。备选“第一处错误直接 throw”会降低一次修完目录的效率；备选“只靠 TypeScript”无法发现重复 ID、悬空引用、重叠或最小尺寸违规。

### 5. Workspace 以向后兼容的可选来源字段升级

`components/terminal/dashboard.tsx` 的 `Workspace` 增加：

```ts
templateId?: string
templateFamily?: WorkspaceTemplateFamilyId
theme?: ThemeId
filters?: WorkspaceFilters
```

字段在类型上保持 optional 以读取旧存档；由当前 UI 创建的新 Workspace 总是写入确定主题，curated Workspace 总是写完整四字段。空白 Workspace 使用 `templateId: 'blank'`、无 `templateFamily`、默认 `dark` 和空 filters。水合归一化仅验证主题枚举及 filters 的可序列化记录形状；不得依据名称或面板组合猜测旧 Workspace 的模板 ID/家族。

继续使用 `terminal-workspaces-v2` 单一存档对象和现有 hydrated 写保护。无需新 localStorage key 或强制版本迁移，因为新字段是兼容扩展；旧存档第一次正常保存时自然带上归一后的主题，其他未识别元数据保持可用。现有 v1/v0 迁移函数只需确保返回形状可被同一归一化步骤处理。

选择理由：兼容读、渐进写避免无收益的存档 key 升级。备选“升级为 v3 并复制整份存档”增加迁移和回滚风险；备选“模板元数据另存一张表”会产生跨 key 原子性和孤儿记录问题。

### 6. 模板选择器按家族导航，不一次铺满 18 个重型预览

`components/terminal/workspace-tabs.tsx` 使用 `WORKSPACE_TEMPLATE_FAMILIES` 渲染可键盘操作的家族导航和当前家族模板行；空白入口固定独立。每一行展示 KATANAview 名称、简述和现有 Material icon，不加载面板缩略图或外部图片。打开菜单时默认选中第一个家族；家族选择、模板选择、Escape 和点击外部沿用现有菜单交互，选择模板后关闭菜单并激活新 Workspace。

选择理由：18 个纯文字/图标条目足以做出清晰信息层级，不为模板预览实例化 42 种面板或引入截图资产。备选“所有家族和模板平铺”在窄屏上不可扫描；备选“实时缩略工作区”会造成显著渲染和数据订阅成本。

### 7. 验收按静态合同、状态合同、真实浏览器三层执行

- `lib/workspace-templates.test.ts`（并收敛 `lib/orderflowPresets.test.ts`）验证精确家族/模板矩阵、唯一性、来源和校验器的成功/失败 fixture。
- `components/terminal/workspace-transitions.test.ts` 或一个相邻的 `terminal-workspace-templates.test.tsx` 验证模板深复制、旧存档归一、主题/filters 更新不串 Workspace；不通过源码文本断言实现。
- 浏览器在桌面视口清空相关 localStorage 后执行以下场景：
  1. 打开“新建工作区”，确认独立空白入口、八家族顺序和跨家族合计 18 个唯一模板；用键盘完成家族与模板选择。
  2. 每个家族至少创建一个代表模板；确认新 tab 名称、对应面板标题、无初始横向溢出/重叠，orderflow 代表模板满足 DOM/Footprint/Liquidity 的重点布局。
  3. 创建两个不同主题的模板 Workspace，在 tab 间切换并检查根主题类、Material 表面和图表颜色同步；再由主题选择器修改活动 Workspace，确认另一 Workspace 不变。
  4. 对带 filters 的模板创建 Workspace，调整主题后刷新；确认活动 tab、面板/布局、`templateId`、`templateFamily`、`theme`、`filters` 从 `terminal-workspaces-v2` 恢复。
  5. 注入一个缺少新字段的合法 v2 fixture 后刷新；确认旧 Workspace 正常打开、默认主题确定、既有面板/布局不丢且没有伪造 curated 模板身份。

## Risks / Trade-offs

- [18 个静态布局容易随 `PANEL_META` 调整失效] → 将最小尺寸和重叠检查集中在目录校验器并在契约测试中覆盖全部模板。
- [同容器多 tab 的最小尺寸只按 active tab 检查会漏错] → 校验时取所有成员 minima 的最大值。
- [模板对象嵌套 config/filters 被 Workspace 修改污染目录] → 创建路径对面板 config、容器数组、布局项和 filters 做结构化深复制，并以两次创建同模板的隔离测试证明。
- [Workspace 主题和旧全局 `terminal-theme` key 竞争] → 终端水合完成后以活动 Workspace 为准；独立页面继续使用全局 key 的兼容行为。
- [旧存档含非法 theme 或非序列化 filters] → 水合边界归一 theme，filters 只接受 JSON 数据形状；保留可识别键，不执行未知键。
- [结构参考导致产品边界模糊] → 每个模板强制 source 元数据和 `codeCopied:false`，并禁止外部品牌 ID、外部可见文案、palette、asset、API。
- [菜单一次显示 18 个模板造成可访问性和窄屏问题] → 只渲染当前家族列表，使用语义 role、aria-selected、键盘路径和现有滚动表面。

## Migration Plan

1. 先落地统一类型、八家族/18 模板目录、派生的扁平导出、空白模板和校验器；迁移所有 Web 模板消费者，移除公开的旧平行 Workspace preset 列表。
2. 扩展 Workspace 类型和纯创建/归一逻辑，再接入 `terminal.tsx` 的创建、水合、持久化和活动主题同步；旧存档继续从同一 key 读取。
3. 将模板菜单切到家族目录，并只用现有 CSS tokens 完成响应式与可访问交互。
4. 运行定向目录/状态测试，然后执行设计中五个浏览器场景。原生 change 不作为任何步骤的前置条件。
5. 若需回滚 UI，可恢复旧菜单消费者，同时保留可选 Workspace 字段，旧代码会忽略它们；若需回滚目录，则先确保没有消费者依赖新 family 导出。不得删除或重置用户现有 localStorage 存档。
