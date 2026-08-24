## Why

KATANAview 已有 42 个原生 `PanelSpec` 和可持久化的 `PanelInstance`/`Workspace`，但原生 Shell 仍以硬编码五面板切片装配 Dock，主题、模板和布局状态没有形成一个可维护的原生组合入口。现在需要把 31 个外部观察项收敛为项目自有的少量模板族，避免把参考页面逐页复制成第二套产品、主题或运行时。

## What Changes

- 建立统一的原生 Workspace 模板设计语言：密集证据驾驶舱、12 列容器布局、可持久化 Tab Stack、明确状态/来源和 `katana-theme` 令牌消费。
- 新增项目自有的 `WorkspaceTemplate`、模板目录和实例化边界；模板组合现有 42 个 `PanelSpec`，只保存 panels、containers、layout、universe、case、default filters 和主题引用。
- 将 31 个带来源的外部结构观察项映射为 8 个内部模板族和 31 个 presets；只采纳信息架构、模块组合和交互意图，不复制第三方代码、品牌、主题令牌或素材。
- 在模板实例化时校验面板类型、单例约束、容器成员/活动 Tab、12 列几何、重叠、`minW`/`minH`、过滤器和主题引用，并生成稳定且不冲突的 Workspace/Panel/Container id。
- 让原生 `DockArea` 按活动 Workspace 的 containers、tabs、layout、panel config 和 link group 实际装配，并在工作区切换或实例化后重建一致的 Dock 树。
- 将活动 Workspace 的主题引用解析为 `crates/katana-theme/src/lib.rs` 的 `ThemeKind`/`ThemeTokens`，传播到 Shell、Panel、Chart、Orderflow、Table 和状态表现，并随 Workspace 版本化持久化。
- 让 `THEME` GO 命令执行真实主题切换；让 Replay 状态使用 `ThemeTokens.states.replay`，不再降级为 fixture/partial 色义。
- 扩展版本化迁移和兼容读取：旧 v0/v1/v2 Workspace 缺少 filters/theme 时补安全默认值，未知模板或面板以可诊断方式降级，现有用户 Workspace 不被模板更新覆盖。

## Capabilities

### New Capabilities

- `native-workspace-templates`: 项目自有模板模型、目录、8 个模板族、31 个 presets、来源映射、实例化校验与持久化迁移契约。
- `native-workspace-presentation`: 统一设计语言、真实 Dock/Tab/Layout 消费、主题传播、THEME 命令和 Replay 状态视觉契约。

### Modified Capabilities

- 无。现有规范仅存在于仍进行中的原生迁移变更中；本变更以新的增量能力补充它们，不建立并行主规范。

## Impact

- 主要影响 `crates/katana-domain/src/lib.rs`（模板、校验、实例化、Workspace schema/迁移）和 `crates/katana-app/src/lib.rs`（目录入口、Dock 适配、主题/命令/持久化）。
- 按缺口影响 `crates/katana-panels/src/lib.rs`、具体 panel 文件和 `crates/katana-render/src/lib.rs`（统一实例配置/联动上下文与 Replay 主题状态）；`crates/katana-theme/src/lib.rs` 继续是唯一令牌权威。
- 更新相应 crate 的定向契约测试、应用 smoke/视觉基线清单和迁移 fixture；不新增 Web 运行时、第三方模板依赖或第二套主题资源。
- React/Next 及外部公开页面只保留为只读迁移/结构证据，不是实现依赖、视觉权威或发布产物。
