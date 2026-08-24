## Context

当前主终端入口为 `app/page.tsx` → `components/terminal/terminal.tsx` → `Dashboard`/面板注册表。工作区、面板实例、联动组、GO Bar、Replay、Hotkey、RiskGate 和数据适配已经在 TypeScript 中形成相对明确的领域边界；视觉语言主要分布在 `app/globals.css`、`app/terminal.css`、`app/backtest.css` 和终端组件样式中。`app/api/*` 与 `services/vbt-service` 已经提供可复用的数据服务边界。

本变更采用 GPUI Component 的两层模型：底层行为与布局基础设施负责复杂交互，应用层负责 KATANAview 的视觉和组合。最终主客户端为 Rust 原生桌面应用；旧 Next 前端只作为迁移期间的行为/视觉基线，不进入最终主客户端运行时。

## Golden Slice Gate

在启动四组面板并行迁移前，必须先完成固定 1280x900 raw window 和 `migration/baseline/default-web-product-crop.png`（由 `migration/baseline/visual-baseline-manifest.json` 定义的 1232x742 product crop，x=48/y=96）的真实垂直切片：原生 Shell 的 MKT/DESK/LAB、GO 输入、ticker、replay/case/source ribbon、workspace tab、status footer，加上默认 12 列布局第一行的 Watchlist、Price Chart、DOM、Tape，以及 Footprint 主体。该切片必须消费确定性 fixture，并显示至少 8 个真实 Watchlist 行、Chart candle/quote strip、14 档 DOM 双侧深度、44 行 Tape、48 根 Footprint/POC/Delta；必须验证 A 组品种广播、GO bare symbol、Replay 步进/退出、Tape freeze、Chart/Orderflow viewport 保持、DOM RiskGate 拒绝和布局坐标恢复。切片通过前不得把任何“契约完成”当作面板完成，也不得继续扩大并行面板范围。

完整默认布局不只验证第一行：`migration/baseline/default-layout-manifest.json` 冻结 14 个容器的 x/y/w/h、rowHeight=26、margin=8、containerPadding=8、最小尺寸和 Tab Stack membership；FR-2/cutover gate 必须逐项比较 row1 至 row5。

## Goals / Non-Goals

**Goals:**

- 在不改变 KATANAview 产品语义和视觉语言的前提下，将主客户端运行时切换为 Rust + GPUI。
- 将工作区、Dock、Tab、面板契约、联动组、命令、Hotkey、Replay、RiskGate 和持久化变成可测试的 Rust 领域能力。
- 复刻现有主题 token、终端密度、面板层级、涨跌/买卖/状态色和关键视觉状态，而不是套用 GPUI Component 默认皮肤。
- 将高密度表格、虚拟列表、图表和订单流绘制纳入统一的原生渲染模型。
- 保留现有行情和回测 HTTP 契约，允许 Rust 客户端直接消费服务并保持数据来源与新鲜度标识。
- 用契约测试、领域测试、渲染/视觉基线和原生构建门禁证明切换完整性。

**Non-Goals:**

- 不重新设计 KATANAview 的产品信息架构、面板语义、命令语法或金融终端视觉方向。
- 不建立长期的 Next/React 与 GPUI 双主运行时；迁移完成后只有 Rust 原生客户端是主入口。
- 不把现有 TypeScript 代码机械翻译为 Rust；只迁移其可观察领域行为、数据契约和视觉语义。
- 不在本变更中重写 `vectorbt.pro` 计算引擎；`vbt-service` 继续作为外部计算服务，Rust 只替换客户端接入。
- 不为未被现有产品使用的 GPUI 组件建立展示性样例或通用组件库。

## Decisions

### 1. 建立 Rust Cargo workspace，并按领域边界拆分 crate

目标结构为：

```text
crates/
├── katana-app          # 原生入口、窗口、Shell、全局生命周期
├── katana-theme        # KATANAview 视觉 token 与主题
├── katana-domain       # Workspace、PanelSpec、命令、联动、风控、回放
├── katana-data         # 数据契约、适配器、服务客户端、缓存
├── katana-render       # 图表、订单流、热力图和跨光标绘制
└── katana-panels       # 面板组合与面板级 UI
```

依赖方向固定为：

```text
katana-app → katana-panels → katana-domain
                         ↘ katana-render
katana-app → katana-data → katana-domain
katana-theme → katana-panels / katana-app / katana-render
```

`katana-domain` 不依赖 GPUI，保证领域规则可以在无窗口环境中测试；`katana-data` 不依赖具体面板；面板只能通过领域和数据公开接口消费状态。这样可以让视觉、数据、领域和面板 agent 并行工作，避免互相修改同一层。

**Alternatives considered:** 将所有代码放入一个 `katana-desktop` crate 初期更快，但会让面板直接拥有数据和工作区状态，无法形成可验证的并行边界；本变更选择多 crate 的稳定边界。

### 2. 用契约先行，而不是让 agent 从现有 TS 文件自行猜测

在实现 agent 启动前，先固定以下共享契约：

- `PanelSpec`：类型、标题、图标、默认尺寸、命令、quote-bound、singleton/multi-instance、设置字段。
- `PanelInstance`：稳定 id、panel type、container、link group、config。
- `Workspace`：工作区 id/name、panels、containers、layout、universe、case、group quotes。
- `QuoteState` 与 `DataStatus`：字段语义、时间单位、来源、LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR。
- `CommandPlan`：GO Bar 输入、解析结果、执行意图和错误结果。
- `RiskVerdict`：允许/拦截、理由和交易副作用边界。
- `ThemeTokens`：颜色、字号、间距、密度、边框、状态和图表 token。

这些契约写入 Rust 公共类型、JSON fixture 或测试数据，并在任务清单中作为并行 agent 的输入。agent 不得在缺少契约时自行发明字段或改变语义。

**Alternatives considered:** 让每个面板从现有组件局部推导数据结构会减少前期文档，但会造成字段命名、时间单位、来源状态和联动语义漂移；不采用。

### 3. 视觉层采用 KATANAview 自有 token，GPUI 只提供行为基础设施

先从现有 CSS 和组件中提取视觉 token，再创建 Rust 主题层。GPUI Component 的 Button、Table、Dock、Dialog、Input、Tab 等只作为交互和结构基础；最终颜色、字体、密度、标题栏、状态色、边框和图表绘制参数全部由 `katana-theme` 提供。

主题必须覆盖：

- dark、light、terminal/TV 三种既有主题语义；
- Shell、Dock、Panel Header、Table、Chart、Orderflow、Dialog、StatusBar；
- hover、active、focused、selected、disabled、locked、stale、replay、error；
- CJK 与 Roboto Mono 等现有字体层级的等价资源。

视觉基线使用固定窗口尺寸、固定 fixture 和固定主题进行对照。视觉差异门禁只关注产品关键区域，不把 GPUI 内部实现细节作为验收标准。

**Alternatives considered:** 直接使用 `gpui-component` 默认主题实施成本最低，但会改变产品识别度和终端密度；不采用。直接复用 CSS 在原生 GPUI 中不可行，也不符合最终无 Web runtime 的目标。

### 4. 领域模型和面板渲染分离

Rust 领域层只描述状态、意图和转换；面板层负责把状态投影成 UI。面板不得直接修改全局工作区、联动组或 RiskGate 状态，必须通过领域命令/转换接口提交意图。

状态流向固定为：

```text
用户输入 / 数据事件
        ↓
领域命令或数据更新
        ↓
领域状态转换与校验
        ↓
面板订阅并渲染
        ↓
视觉状态反馈
```

这样可以把 `workspace-transitions`、`command-registry`、`risk-gate`、`replay-control` 的既有行为分别迁移和测试，而不是把它们散落在 GPUI 回调中。

### 5. 现有服务 API 作为数据边界，Rust 负责客户端迁移

Rust 客户端保留现有服务的请求语义和来源状态：

- `/api/aquote`
- `/api/atrade`
- `/api/amarket`
- `vbt-service /health`
- `vbt-service /strategies`
- `vbt-service /backtest`
- `vbt-service /sweep`

每个适配器输出统一的领域数据和 `DataStatus`。上游不可用时使用明确的备用源、上一有效快照、fixture 或空态；不得在客户端静默伪造 LIVE 状态。

**Alternatives considered:** 先重写所有后端服务会扩大变更边界、延迟 UI 内核切换且没有必要；不采用。将 HTTP 请求逻辑散落在面板中会让面板不可测试；不采用。

### 6. 图表和订单流使用 Rust 原生绘制路径

Chart、Footprint、Liquidity Heatmap、Orderflow 和跨光标进入 `katana-render`，采用增量数据更新和稳定视图状态：缩放、滚动、十字光标、面板配置和可见窗口不得因单次数据更新被重置。

现有 `@katana/ofc`、`lightweight-charts` adapter 和 TradingView JavaScript runtime 只作为行为/视觉参考；Chart/Footprint/Liquidity/Orderflow 主路径必须在 Rust/GPUI 中实现。只有 `TV_TERMINAL_SPEC` 与 `WEB_EMBED_SPEC` 可通过 parity matrix 明确标记的隔离 WebView 兼容边界保留浏览器内容，且不得进入主 Shell、主 Workspace 状态或主数据流。

高频绘制接口与面板状态分离：

```text
OrderflowSnapshot / ChartSeries
          ↓
   katana-render primitive
          ↓
       GPUI element
```

这样图表绘制 agent 可以在不修改面板注册表和行情协议的情况下工作。

### 7. 持久化采用版本化迁移，不直接复用 localStorage 实现

Rust 端使用版本化序列化 schema，读取现有工作区的可兼容字段，并支持：

- 旧版单工作区 panels/layout；
- v1 workspace；
- v2 workspace containers/group/config；
- 非法 group、缺失字段和未知 panel type 的降级。

迁移逻辑必须是纯函数或无窗口服务，先通过 fixture 测试，再由 Shell 接入。旧数据迁移失败不得阻止应用进入默认可用工作区。

### 8. 并行 agent 采用“契约先行 + 文件所有权”约束

任务拆分为以下波次：

**Wave 0：集成边界（串行）**

- Cargo workspace 骨架、公共契约、主题 token 清单、迁移矩阵、测试 fixture、构建命令。
- 该波次完成前不得启动依赖公共类型的面板 agent。

**Wave 1：互不阻塞的基础能力（并行）**

- `katana-theme`：只拥有主题 token、字体/图标资源和视觉快照。
- `katana-domain`：只拥有领域类型、状态转换、命令、联动、Replay、RiskGate。
- `katana-data`：只拥有统一数据模型、适配器、HTTP 客户端和数据状态。
- `katana-render`：只拥有图表/订单流绘制 primitive，不接 Shell 和面板注册表。

**Wave 2：面板实现（按依赖分组并行）**

- 数据表格组：Watchlist、Screener、News、Positions、Option Chain。
- 行情组：Chart、Order Book、Tape。
- 订单流组：Footprint、Liquidity、Orderflow、Heatmap。
- 量化组：Backtest、VBT、Evidence、Analytics。

每组只消费 Wave 0/1 的公共接口，不修改其他组的文件；共享注册表由集成 owner 统一接线。

每个面板 agent 的交付必须是完整的垂直面板实现：PanelInstance 配置、数据输入、真实原生视图、交互 intent、空态/错误态和局部行为测试。仅返回 `pending`、`lane ready`、primitive 数量、统一 Shell 卡片或未绑定的 render descriptor 不算交付；这些状态只能表示上游数据暂时不可用，不能表示面板代码尚未实现。Wave 3 integration owner 不得把未完成 lane 包装成可验收面板。

**Wave 3：Shell 集成（串行集成边界）**

- `katana-app` 接入主题、领域、数据、渲染和面板。
- 只有集成 owner 修改主窗口、Dock、全局状态和最终 panel registry，避免多个 agent 同时修改同一文件。

**Wave 4：切换门禁（串行）**

- 行为契约、数据契约、视觉基线、Windows 构建、运行时依赖扫描和代表性工作流。
- 所有门禁通过后，才移除旧主启动路径。

每个 agent 的任务必须声明：输入契约、拥有文件、禁止修改的区域、产出接口、验收命令和失败边界。agent MUST skip project-wide formatter/linter/test suite until integration wave; 每个 agent 只运行自己 crate 或明确的契约测试。

### 9. 测试门禁按行为而不是源文本

测试分层：

- `katana-domain`：状态转换、命令解析、联动组、迁移、Replay、RiskGate。
- `katana-data`：API JSON、字段校验、超时/降级、来源和新鲜度。
- `katana-render`：固定快照、坐标/尺度、增量更新和视图状态保持。
- `katana-panels`：面板交互、配置隔离、空态和锁定态。
- `katana-app`：启动、工作区恢复、Dock、快捷键和代表性工作流。
- cutover：无 Node/Next 启动、Cargo release 构建、运行时依赖扫描和视觉基线。

测试 MUST 能在合理的错误实现下失败，不以“文件中出现某个字符串”作为主要验收方式。

## Risks / Trade-offs

- **[Risk] GPUI/Zed 依赖构建链和 Windows 原生资源增加构建复杂度。** → Wave 0 固定 Rust toolchain、Cargo lock、Windows 构建命令和最小启动 smoke test；构建问题在面板开发前暴露。
- **[Risk] 直接把默认 GPUI Component 样式当成迁移结果会造成视觉漂移。** → 主题 token 单独归属 `katana-theme`，先建立视觉基线，再允许面板接入。
- **[Risk] 面板 agent 自行发明领域字段，导致联动、时间单位或来源状态不一致。** → 所有公共类型和 fixture 在 Wave 0 固定；面板只消费公共接口，注册表由集成 owner 接线。
- **[Risk] 高频订单流绘制全量重算导致原生客户端仍然卡顿。** → 渲染层要求增量快照、可见窗口和稳定视图状态；使用固定数据流和渲染基准测试验证。
- **[Risk] 现有 TradingView JavaScript runtime 无法直接迁移。** → 最终实现以产品可观察图表语义为契约，在 Rust/GPUI 中重建绘制，不把浏览器 runtime 引入主客户端。
- **[Risk] 旧工作区存档无法完整迁移。** → 使用版本化 schema、纯迁移函数、坏字段降级和迁移 fixture；无法识别的面板明确报告，不阻塞默认工作区。
- **[Risk] 单次切换时旧 Web 基线与 Rust 实现出现行为差异。** → 旧前端只作为固定基线，代表性工作流、契约测试和视觉快照全部通过后才执行 cutover。
- **[Risk] 删除 Next 入口过早会失去对照和诊断工具。** → 在变更完成前保留旧代码作为归档/基线，但默认产品入口和最终运行时只允许 Rust；回滚通过上一版本发行物或 Git 版本完成，不维护双主运行时。
- **[Risk] 字体、图标或主题资源在发行包中缺失。** → 资源由 `katana-theme`/app 统一声明，release smoke test 在干净资源目录中启动并检查关键字体、图标和主题加载。

## Migration Plan

1. **冻结迁移输入**：生成现有默认工作区、主题、面板清单、命令清单、数据 fixture、关键截图和代表性工作流记录。
2. **完成 Wave 0**：建立 Cargo workspace、公共契约、主题 token 清单、迁移 schema、fixture 和构建门禁。
3. **并行实现 Wave 1**：主题、领域、数据、渲染四个 crate 按文件所有权独立实现并运行局部测试。
4. **并行实现 Wave 2**：各面板组只消费稳定公共接口，使用固定 fixture 验证状态、交互和视觉。
5. **集成 Wave 3**：由单一 integration owner 接线主窗口、Dock、工作区、全局状态和 panel registry，执行端到端工作流。
6. **执行 Wave 4 门禁**：运行 Rust 测试、契约测试、视觉基线、Windows release 构建、资源检查和运行时依赖扫描。
7. **完成正式切换**：更新默认启动入口为 Rust 原生应用，移除 Next/React/DOM 运行时依赖和旧 Web 启动路径。
8. **回滚策略**：如果切换门禁失败，保持 Git 中旧 Web 入口和上一版本发行物可恢复，但不在最终客户端中保留双运行时；修复后重新执行门禁。

## Open Questions

无。目标运行时、视觉保留原则、服务边界、并行拆分和最终切换门槛已经确定；剩余差异属于任务执行阶段的实现细节，不改变本设计。
