## Purpose

将 KATANAview 的主产品入口从浏览器前端切换为 Rust 原生客户端，并以可验证的行为、视觉、数据和构建门槛完成一次完整切换，而不是留下两套互相漂移的主运行时。

## ADDED Requirements

### Requirement: Native client is the primary runtime

完成切换后，KATANAview 主产品 MUST 由 Rust 原生客户端启动和承载，用户不需要运行 Next 开发服务器、浏览器页面或 JavaScript runtime 才能使用主终端。

#### Scenario: Start the product
- **WHEN** 用户按产品运行入口启动 KATANAview
- **THEN** 系统直接启动 Rust 原生主终端并显示完整工作区

#### Scenario: Run without the legacy web toolchain
- **WHEN** 构建环境没有 Node.js、pnpm 或 Next.js
- **THEN** 主客户端仍可以通过 Rust/Cargo 构建和启动，且不依赖旧 Web 工具链

### Requirement: Legacy runtime dependencies are removed from the main client

最终主客户端 MUST 不再加载 Next app、React 组件、Material Web、`react-grid-layout`、TypeScript 订单流运行时或主 Shell 的浏览器专用 runtime。`TV_TERMINAL_SPEC` 和 `WEB_EMBED_SPEC` 可以使用经过 parity matrix 标记的隔离 WebView 兼容面板，但 WebView 不得承载主 Shell、主 Workspace 状态、主数据流或默认启动 runtime；旧前端文件可以作为迁移归档或基线保留。

#### Scenario: Inspect the native dependency graph
- **WHEN** 构建并启动最终主客户端
- **THEN** 运行时依赖图不包含 Next/React/主 DOM/旧 JavaScript UI 包；只有 parity matrix 明确标记的 TV/Web browser-bound 面板允许加载隔离 WebView

#### Scenario: Prevent accidental legacy startup
- **WHEN** 维护者执行默认产品启动命令
- **THEN** 命令启动原生客户端，不再启动 `next dev` 或打开 Web 终端

### Requirement: End-to-end behavior parity

最终客户端 MUST 覆盖现有主终端的核心用户行为：工作区、Dock、Tab、GO Bar、面板命令、联动组、行情刷新、Replay、Hotkey、PAPER 锁、配置持久化和错误/空态反馈。

#### Scenario: Execute a representative terminal workflow
- **WHEN** 用户启动应用、切换品种、打开面板、移动面板、进入回放并触发交易快捷键
- **THEN** 每一步产生与既有语义一致的结果，且回放或锁定态不产生交易副作用

#### Scenario: Restore after cutover
- **WHEN** 用户从旧客户端迁移到新客户端并启动
- **THEN** 可兼容的工作区、主题、面板配置和联动组被迁移或明确降级，不要求用户从零配置

### Requirement: Native build and distribution contract

系统 MUST 提供可重复的 Rust 构建、测试、打包和启动入口，并至少验证 Windows 目标平台；构建失败、资源缺失和平台初始化错误 MUST 在发布前暴露。

#### Scenario: Build a release artifact
- **WHEN** 维护者执行正式构建流程
- **THEN** 系统生成可启动的原生桌面发行物，并包含字体、图标、主题和必要资源

#### Scenario: Run the validation gate
- **WHEN** 提交包含 Rust、视觉、领域、面板或数据变更
- **THEN** 验证流程执行格式检查、编译、领域/契约测试和关键视觉基线检查，任一失败都阻止切换

### Requirement: Cutover completion gate

系统 MUST 只有在行为契约、视觉契约、数据契约、原生构建和运行时依赖检查全部通过时，才允许删除旧主入口并将 Rust 客户端标记为正式主产品。

#### Scenario: Block an incomplete cutover
- **WHEN** 仍有关键面板未实现、视觉基线漂移、数据来源未标识或旧运行时被主客户端加载
- **THEN** 系统不进入正式切换状态，保留迁移基线并报告未完成项

#### Scenario: Complete the cutover
- **WHEN** 所有关键门槛通过且代表性工作流验证成功
- **THEN** Rust 客户端成为唯一主入口，旧 Web 运行时从产品启动路径移除

### Requirement: Placeholder projections cannot pass cutover

系统 MUST 将统一 Shell 占位卡片、`pending` 文本、`lane ready` 文本、primitive 计数、空壳 fixture 或未绑定真实视图视为未完成实现；这些投影不得满足 native-cutover 的面板完成条件。

#### Scenario: Block a shell-only panel
- **WHEN** 某已注册面板在 Dock 中只渲染标题和迁移状态说明
- **THEN** cutover gate MUST 失败，并报告该面板缺少实际内容或交互

#### Scenario: Require complete registered coverage
- **WHEN** 扫描 domain panel registry 与 native dispatch mapping
- **THEN** 每个已知 panel type MUST 映射到可渲染、可交互的原生实现；只有未知归档类型可以进入降级路径
