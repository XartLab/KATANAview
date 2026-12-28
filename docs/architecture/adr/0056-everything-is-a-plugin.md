# 0056 — 一切皆插件：内核只留宿主与契约，内置功能是随应用发的包，扩展点成表

**状态：** 提议中（等用户看；这一篇不改代码） · **来源：** #2161。用户 2026-11-20：「先把基础的玩法做好，剩下的交给用户玩家」「跟 DSH 一样，一切皆插件」「这个玩法就是要继续去做的」。
**取号：** 目录里最大是 0055，取 0056（0050 被 #1946 占用）。
**读数：** 下面的数与路径是 2026-11-20 在 `origin/main` 的 `b984dc9a` 上读代码、跑命令得出的；数的命令列在 PR 正文。没在界面上逐项走过。标「待核对」的是没查到证据的格子。

## 背景

- 用户给的参照是 DeepSeek Harness（deepseek-ai/deepseek-harness，MIT）与它的第三方导读 [Lzhtommy/dsh-architecture-guide](https://github.com/Lzhtommy/dsh-architecture-guide)（提交 `c738b41`，2026-11-20 读 `index.html`）：没有特权核心、服务按接口编号挂、四种事件、登记可撤销、缝合部、拒绝优先、profile 加补丁。DSH 本体这次没重读，细节以 [0052](./0052-extension-packs-format-and-loader.md) 记下的 2026-11-15 读数为准。
- 现状一句话：服务端的扩展包已经跑在 Cordis 上、能登记 9 类内容；前端的内置功能是 `src/panels/registry.ts` 里 40 行静态 `import`，走的是另一条路，关不掉、换不了、别人加不了。
- #2161 正文的提案是「给应用加几个扩展点」；这一篇照它最后一条评论抬一层：应用本身是一组包。

## 跟已有决定的关系

| 已有决定 | 关系 | 说明 |
| --- | --- | --- |
| [0003](./0003-panels-talk-through-controller-and-host.md) 面板修改只走控制器 | 沿用 | `panelAction` 仍是唯一入口；第 3 步的命令是它上面的一层名字，不是旁路。 |
| [0006](./0006-single-execution-gateway.md)、[0029](./0029-gateway-lock-and-risk-live-in-the-service.md) 唯一网关 | 沿用 | 网关、台账、凭证归内置的交易包，外来的包换不掉。 |
| [0018](./0018-agent-permissions-and-single-gate.md) Agent 唯一关口 | 沿用 | 关口留在内核；`window.katana` 的操作以后由包登记，仍过同一个 guard。 |
| [0030](./0030-data-panels-are-analysis-tools.md) 分析工具、数据集契约、封闭的视图目录 | 沿用 | 分析工具是第一个做成的扩展点（声明式）。「视图目录封闭」不动：内置包可以加组件，外来的包不能。 |
| [0036](./0036-indicator-scripts-compile-to-wasm.md) 脚本编译成 WASM | 细化 | 0036 写「以后要 Pine，就写一个编译到同一接口的前端」；2026-11-19 落地的 Pine 是另一个引擎（`packages/pine-wasm`），没有编到 0036 的接口。这一篇把「脚本运行时」写成一条缝、两个实现。**要用户定**，见「要定的」第 5 条。 |
| [0037](./0037-workbench-is-a-host.md) 工作台是宿主 | 细化 | 0037 定了扩展只交内容、画法归工作台；这一篇把「宿主」写成具体的登记接口与扩展点表。 |
| [0052](./0052-extension-packs-format-and-loader.md)、[0053](./0053-extension-widget-sandbox.md)、[0054](./0054-extension-runners-over-mcp.md)、[0055](./0055-extension-packs-frontend.md) 扩展包 v1 | 沿用并扩大 | 清单格式、类别注册表、沙箱、运行器都不动。扩大的是：内置功能也进同一张登记表；profile 要列内置包。 |
| #2056「不做」：扩展新加面板种类 | 细化，**要用户定** | 改成：随应用发的包可以登记面板种类；外来的包仍不能，照旧住在「扩展部件」格子里。见「要定的」第 4 条。 |
| #2056 实现决定第 3 条：「`registry.ts` 里的静态导入照旧（那是面板种类，不是扩展内容）」 | **推翻，要用户定** | 第 2 步就是把这张导入表搬到宿主上。 |
| decisions.md 2026-11-15「扩展包 v1」 | 沿用 | 「内置与第三方同一套登记接口」从内容扩到面板、命令等。 |
| decisions.md 2026-10-30「量化交易与投资结合的 Blender」 | 沿用 | 那条写的「每个动作可脚本化、可绑快捷键」就是第 3 步的命令表。 |
| decisions.md 2026-11-19「用 degenview 的 Rust」 | 沿用 | Pine 引擎是 GPL-3.0-only，单独成包；这一篇里它是内置包 `pine`，不并进别的包。 |
| [0011](./0011-analysis-components-are-a2ui.md)「不执行 Agent 写的代码」 | 沿用 | 进程内的包只有随应用发的。 |

## 现状

### 内置面板怎么登记

- `src/panels/registry.ts`（113 行）：40 行 `import { xxxSpec } from './<目录>/spec'`，放进数组 `BUILT`，建 `BY_KIND`；出口是 `isBuilt`、`specFor`、`panelName`、`MENU_CATALOG`。
- 规范是 `PanelSpec`（`src/panels/kit/types.ts`）：`kind`、`tabs`、`fields`、`columns`、`tools`、`Body`、`dialogs`、`status` 等。
- `src/panels/` 下 42 个目录：40 个面板各一个（各有 `spec.tsx`），加共用的 `kit/`（176 个文件）与 `ledger-tables/`（55 个文件）。
- 引 `registry.ts` 的文件 22 个：非测试 12 个（`src/shell/` 4、`src/workspace/` 5、`src/agent/ops.ts`、`src/panels/CatalogItems.tsx`、`e2e/harness/panel.tsx`），测试 10 个。
- 目录 `src/panels/catalog.ts`（755 行，纯数据）：82 项 = 46 个面板种类 + 36 个内置分析工具的快捷入口（6 个通用、30 个 A 股）；10 个分组、2 条分隔线。来源标记：ATAS X 15、OpenMarket 11、KATANA 56。
- 46 个面板种类里 40 个实装、6 个未实装（走 `kit/UnbuiltBody.tsx`，正式构建不列）：`copyTrading`、`hyperliquid`、`news`、`fundamentals`、`factorResearch`、`decisionQueue`。
- 面板之间的引用只剩 1 条记在 `.dependency-cruiser-known-violations.json`：`src/panels/replay-trading/replay-zone.ts` → `src/panels/chart/spec.tsx`。
- 画布面板另有一张表 `src/painters.ts`：11 个画家（面板种类 → `PainterFactory`），在 `src/paint-worker.ts` 里用。

40 个面板与目录：

| kind | 目录 | kind | 目录 | kind | 目录 | kind | 目录 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `chart` | `chart/` | `dom` | `dom/` | `smartTape` | `tape/` | `bidAskTape` | `bid-ask-tape/` |
| `allPrices` | `all-prices/` | `heatmap` | `heatmap/` | `bookDelta` | `book-delta/` | `tradesLiquidations` | `trades-liquidations/` |
| `volumeStats` | `volume-stats/` | `liquidityStats` | `liquidity-stats/` | `marketStats` | `market-stats/` | `depthChart` | `depth-chart/` |
| `watchlist` | `watchlist/` | `symbolDetails` | `symbol-details/` | `tickerTape` | `ticker-tape/` | `screener` | `screener/` |
| `accounts` | `accounts/` | `positions` | `positions/` | `orders` | `orders/` | `trades` | `trades/` |
| `journal` | `journal/` | `riskManager` | `loss-limits/` | `riskBoard` | `risk-board/` | `rebalanceDesk` | `rebalance/` |
| `orderTicket` | `order-ticket/` | `replayTrading` | `replay-trading/` | `alerts` | `alerts/` | `inbox` | `inbox/` |
| `analysis` | `analysis/` | `whiteboard` | `whiteboard/` | `backtest` | `backtest/` | `scriptScreener` | `script-screener/` |
| `editor` | `editor/` | `objects` | `object-tree/` | `aliceSession` | `alice-session/` | `runCenter` | `run-center/` |
| `logs` | `logs/` | `help` | `help/` | `web` | `external-widget/` | `extensionWidget` | `extension-widget/` |

### 扩展包现在能登记的类别

9 类：7 类在 `packages/service/src/packs/categories/`，`runners`、`widgets` 各在自己的目录；都在 `packages/service/src/packs/index.ts` 的 `createDefaultPackRegistry` 里登记。清单外壳在 `packs/manifest.ts`，JSON Schema 在 `packs/katana-pack.schema.json`。

| 类别（文件） | 登记什么 | 清单字段 | 校验了什么 | 前端在哪消费 |
| --- | --- | --- | --- | --- |
| `datasets`（`categories/datasets.ts`） | 数据集的能力声明，或一份按配置接数据源的 YAML | `{ spec }` 或 `{ source }` | `datasetSpecSchema`；YAML 过 `exchanges/custom/config.ts` 的 `parseConfig`；上游域名要在 `permissions.network` 里 | 只在「设置 › 扩展」详情里列出。**没查到把它建成连接或数据集的代码**（`DatasetItemData` 只有 `packs/author.ts` 的试取在读）。 |
| `tools`（`categories/tools.ts`） | 分析工具定义 | `{ id, file }` | 服务只查外壳；前端 `src/analysis/pack-tools.ts` 过 `checkDefinition` | 「+ 新面板」的「扩展」组（`src/panels/pack-catalog.ts`），存档键 `ext:<包>:<工具>` |
| `boards`（`categories/boards.ts`） | 看板 / 工作区模板 | `{ id, file }` | 服务只查外壳；前端 `src/workspace/templates/pack-boards.ts` 的 `checkBoard` | 工作区管理的「从模板新建…」（`src/shell/workspace/WorkspaceManagerDialog.tsx`） |
| `scripts`（`categories/scripts.ts`） | 指标脚本：JSON 声明加 WASM | `{ id, declaration, wasm }` | 能编译；只导入 `katana` 下 6 个名字；导出 `onBar` | 只在「设置 › 扩展」详情里列出。WASM 不送前端（`packs/admin.ts` 的 `wire` 摘掉），**没查到加进指标库的代码**。另：这里只认 6 个导入，0036 在 2026-11-15 已扩到 9 个，带策略的脚本会被拒。 |
| `i18n`（`categories/i18n.ts`） | `.po` 语言包 | `{ locale, file }` | 只认 `zh-CN`、`en`；要有 `msgid` / `msgstr` | `src/workspace/follow/follow-packs.ts` → `catalogs.registerPack`，只收 `pack.<包>.` 开头的条目 |
| `palettes`（`categories/palettes.ts`） | 配色 token 集 | `{ id, file }` | 值是颜色白名单，token 名小写短横线（服务与 `src/styles/appearance.ts` 各判一遍） | 设置 › 外观 › 扩展配色 |
| `help`（`categories/help.ts`） | Markdown 帮助 | `{ id, title, file }` | `.md` 后缀，只收文本 | 帮助面板（`src/panels/help/help-docs.ts`） |
| `runners`（`packages/service/src/runners/category.ts`） | 进程外运行器，它的 MCP tool 就是数据集 | 清单在 `runners/manifest.ts` | 命令要在 `permissions.runner`；数据集字段对得上；非标准编号带包前缀 | 运行器的数据源并进数据源清单（`production.ts` 传进去的 `RunnerHost`），分析工具用 `query` 取 |
| `widgets`（`packages/service/src/widgets/category.ts`） | 前端代码部件的入口与内容哈希 | 清单在 `packages/widget-sdk/src/manifest.ts` | 入口存在、不越界、取 sha256 | 「扩展部件」面板（`src/panels/extension-widget/`），跨源 iframe |

现有的包：内置 1 个（`packages/service/builtin-packs/macro-calendar`：1 个工具、2 份语言、1 篇帮助）；样板 2 个（`packages/service/example-packs/ashare-market`：4 工具 2 看板；`example-packs/uzi`：1 运行器 4 工具 1 看板）；模板 `templates/katana-pack`（1 数据集 1 工具 1 看板，`optional/` 下有运行器与部件）。

#2056 的 6 个票（#2056–#2061）都已关闭。没落地的两条：实现决定第 3 条的「A 股市场包是第一个内置包」（30 个 A 股工具仍在 `src/analysis/ashare-tools.ts`，不是包）；M4 的「模板仓库」（模板还在本仓库的 `templates/katana-pack`，`katana-pack` 命令要在本仓库的检出里跑）。

### 不写包就能自定义的

| 东西 | 存在哪 | 能不能导出 |
| --- | --- | --- |
| 自定义数据源（YAML 映射） | 本机服务数据目录的 `data-sources/`；编辑在 `src/shell/connections/CustomSourceEditor.tsx` | 能，单份 YAML |
| 每个数据集用哪个源 | 偏好 `datasetSources` | 没有 |
| 面板工具条的显隐与顺序 | 面板配置 `PanelConfig.toolbar`，跟工作区存 | 随工作区或面板模板一起 |
| 面板模板（每种面板一本） | `localStorage` 的 `katana.console.templates.v1` | 能，单个 JSON，能导入（`src/panels/kit/settings/TemplatesDialog.tsx`） |
| 图表的指标模板 | 偏好 `indicatorTemplates` | 没查到 |
| 快捷键 | 偏好 `hotkeys`，只存改过的（`src/hotkeys/bindings.ts`） | 没有 |
| 工作区布局 | `localStorage` 的 `katana.console.workspace.v1`，最多 8 个工作区、每个 16 格 | 能，JSON 导出导入（`src/shell/workspace/WorkspaceManagerDialog.tsx`）。#2161 里「待核对」的那条：代码里有。 |
| 布局预设 | 内置 36 个（`src/workspace/pane/split-tree.ts` 的 `LAYOUT_PRESETS`） | 用户不能加 |
| 联动组与同步开关 | 面板实例的 `group`、工作区的 `sync` | 随工作区 |
| 「我的」页 | 3 个页签：脚本、图表模板、工作区（`src/shell/workspace/my-stuff.ts`） | 页面注明不做发布、分享、导入（`src/shell/workspace/MyStuff.tsx`） |
| 我的脚本 | 偏好 `scripts`，最多 100 份 | 没有 |
| 我的工具（分析工具） | 偏好 `myTools`，最多 50 份；「我的」页还没接 | 没有 |
| 主题 | 偏好 `appearance`；2 个内置主题（`src/styles/appearance.ts` 的 `THEMES`） | 用户不能加主题 |
| 配色 | 只能来自扩展包的 `palettes` | 要写包 |
| 翻译与自加语言 | 偏好 `translations`，用户语言在 `src/i18n/user-locales.ts` | 能，`.po`（`src/shell/settings/TranslationsSettingsPage.tsx`） |
| 自选列表 | 偏好 `watchlists` | 能（`src/panels/watchlist/ListsDialog.tsx`） |
| 提示音开关与音量 | 偏好 `sound`、`soundEvents` | 没有 |

偏好一共 35 个字段（`src/panels/kit/host.ts` 的 `Prefs`），存在 `localStorage` 的 `katana.console.prefs.v1`；没有整份导出。

### profile、补丁、`--dump` 做到哪

- **profile：做了一半。** `packages/service/src/packs/manager.ts`：只有 `default`，文件是数据目录的 `packs/profiles/default.yaml`，内容是装进来的包名与人确认过的权限。**内置包不在 profile 里**：`packs/admin.ts` 的 `start()` 直接扫 `builtin-packs/` 目录装载。
- **补丁：做了，只能改扩展包登记的行。** `packs/patch.yaml`，键是「类别/包/项 id」，能 `disabled: true`、能 `set:`。只在服务启动时读一次（`manager.ts` 的 `start()`）；另有一个 `applyPatch()`，产品代码里没有调用方；没有监听，改完要重启服务（按代码读的，没实跑）。没有界面，没有 HTTP 接口。不能关整个包，不能换实现。
- **`--dump`：做了，命令行看不到内置包。** `packs/cli.ts` 建注册表时没传内置包目录；2026-11-20 在空数据目录实跑，只打出 profile 与补丁两行，没有 `macro-calendar` 的行。运行中的服务没有 dump 出口。
- 每一行的层写的是 `pack:<id> > profile:default`，内置包的行也这么写（`packs/registry.ts`），不区分。
- **Cordis：只用了撤销。** `packs/registry.ts` 只引 `Context` 与 `Fiber`，一个包一根 fiber；`inject`、按依赖排序、四种事件都没用（文件头注释自己写明）。

### 前端有没有插件宿主

没有。前端能跑外来内容的只有两样：声明式的分析工具（`src/analysis/`，不执行代码）与跨源 iframe 里的代码部件（`src/panels/extension-widget/` 加 `packages/widget-sdk`）。别的都是编译时的静态表。

## 决定

### 一、内核留什么

内核 = 没有它包就没法登记、没法画、没法存的东西。别的都是包。

| 留在内核的 | 为什么 | 现在在哪 |
| --- | --- | --- |
| 插件宿主（服务端） | 装、卸、撤销、权限确认要有一个地方管 | `packages/service/src/packs/`（`registry.ts`、`manager.ts`、`admin.ts`、`route.ts`） |
| 插件宿主（前端） | 同上；现在没有 | 没有，第 2 步新写 |
| 扩展点的规范（类型） | 包与内核之间只认它 | 现在散在各层，见扩展点表的「规范」一列 |
| 工作区外壳：分格、标签、布局、存档、试穿 | 所有面板共用，换不得 | `src/workspace/`（`model.ts`、`split-tree.ts`、`store.ts`、`PaneFrame.tsx`、`WorkspaceCanvas.tsx`） |
| 面板框架：设置栏、模板、工具条、空态、联动 | 面板只交 schema 与主体，其余由它出（0003） | `src/panels/kit/`（契约在 `types.ts`、`host.ts`） |
| 控制器的唯一修改入口 | 界面、Agent、以后的命令都走它 | `src/workspace/store.ts` 的 `panelAction` 等 |
| 图表引擎 | 是库不是包；`core-chart` 包用它 | `packages/chart` |
| 数据总线：记录流与数据集的契约、联动通道 | 换数据源不改上层靠它 | `packages/market/src/wire/`、`src/panels/kit/link-bus.ts`、`packages/service/src/sources.ts` |
| 本机服务的链路与三关 | 包的内容都从这条路来 | `src/connections/service/local-service.ts`、`packages/service/src/server.ts`、`access.ts` |
| 设置与存储 | 包的设置要有地方存 | `src/workspace/store.ts`（偏好）、`packages/service/src/data-dir.ts` |
| 国际化 | 语言目录分层（用户 › 包 › 内置 › 源文） | `src/i18n/`（`layers.ts`、`catalogs.ts`） |
| 快捷键的匹配与改键 | 表里的条目以后由包登记，匹配留内核 | `src/hotkeys/`（`match.ts`、`bindings.ts`） |
| 主题与 token 管线 | 画法归工作台（0037） | `@katana-ui/tokens`、`src/styles/appearance.ts` |
| Agent 关口 | 所有调用过一个 guard（0018） | `src/agent/gate.ts` |
| 日志、时间与时区、基础组件 | 最底层，谁都用 | `src/logging/`、`src/time/`、`src/ui/` |

不在内核里的两样要点名：**执行网关、台账、凭证**是内置包 `core-trading` 的东西（见「三」）；**内置面板、指标、画图工具、A 股内容**都是包。

### 二、扩展点全表

列的意思：

- **外来能否**：装进数据目录的包现在能不能登记。
- **信任档**：这类东西在哪跑。进程内 = 只有随应用发的包；声明式 = 数据，不执行；iframe、WASM、进程外 = 外来的包可以。
- **状态**：已有 = 外来的包能登记而且有使用方；部分 = 有规范或内部的表，外来的包登记不了，或登记了没人用；没有 = 没有表，写死在代码里。

| # | 名字 | 登记的是什么 | 规范在哪 | 现有的内置实现 | 使用方 | 外来能否 | 信任档 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 面板种类 | 一种格子：设置 schema、列、工具条、主体 | `PanelSpec`，`src/panels/kit/types.ts` | 40 个，`src/panels/*/spec.tsx`，表在 `src/panels/registry.ts` | `specFor` 的 12 个非测试文件 | 不能 | 进程内 | 部分 |
| 2 | 面板目录项 | 「+ 新面板」里的一行：名字、分组、市场、参照 | `CatalogEntry`，`src/panels/catalog.ts` | 82 项、10 组 | `src/panels/CatalogItems.tsx`、`src/agent/ops.ts` 的 `catalog`、命令搜索 | 只有分析工具能进「扩展」组（`src/panels/pack-catalog.ts`） | 声明式 | 部分 |
| 3 | 面板的设置字段 | 一个设置项，设置界面由它生成 | `FieldSpec`，`src/panels/kit/types.ts`（7 种类型） | 各 `spec.tsx` 的 `fields` | `src/panels/kit/settings/SettingsContent.tsx`、`window.katana` 的 `schema` | 不能 | 声明式 | 部分 |
| 4 | 表格列 | 一列：id、宽、对齐 | `ColumnSpec`，同上 | 各 `spec.tsx` 的 `columns` | `src/panels/kit/table/DataTable.tsx` | 不能 | 声明式 | 部分 |
| 5 | 面板工具条项 | 工具条上的一个件，放不下时进「⋮」 | `ToolSpec`，同上 | 各 `spec.tsx` 的 `tools`，共用的在 `src/panels/kit/toolbar/common-tools.tsx` | `src/panels/kit/toolbar/PanelToolbar.tsx`；用户能改显隐与顺序 | 不能 | 进程内 | 部分 |
| 6 | 菜单项 | 主菜单、面板菜单、右键菜单的一行 | 只有行的形状 `MenuEntry`（同上）；没有登记口，要新写 | 写死：`src/shell/menus/MainMenu.tsx`、`src/panels/panel-menu.tsx`、`src/panels/chart/context-menu.ts` | 各菜单自己 | 不能 | 进程内 | 没有 |
| 7 | 命令 | 一个有名字的操作：说明、可用条件、怎么做 | 没有，要新写。现有三处各管一截：`PanelAction`（28 种，`src/panels/kit/types.ts`）、`HotkeyDef`、`QuickSearchEntry`（`src/shell/menus/quick-search-model.ts`，6 类） | 见 8、9 行 | 工具条、菜单、快捷键、命令搜索、`window.katana` 各取各的 | 不能 | 进程内；外来的只能声明式 | 没有 |
| 8 | 快捷键 | 动作 id、名字、分类、作用范围、默认键 | `HotkeyDef`，`src/hotkeys/hotkey-table.ts` | 114 个动作、12 类、10 个作用范围 | `src/hotkeys/match.ts`、`src/workspace/follow/follow-hotkeys.ts`、`src/shell/settings/HotkeySettingsPage.tsx`；用户能改键 | 不能 | 声明式 | 部分 |
| 9 | 命令搜索的条目 | Ctrl/⌘+K 里的一行 | `QuickSearchEntry`，`src/shell/menus/quick-search-model.ts` | 从画图工具、指标、周期、设置项、面板目录现算 | `src/shell/menus/QuickSearch.tsx` | 不能 | 进程内 | 部分 |
| 10 | 设置页 | 设置窗左栏的一页 | `SettingsPage`，`src/shell/settings/settings-types.ts` | 10 页，`src/shell/settings/settings-pages.ts` | `src/shell/settings/AppSettingsDialog.tsx` | 不能 | 进程内 | 部分 |
| 11 | 外壳对话框 | 面板能请外壳开的对话框 | `ShellDialog` 联合类型，`src/panels/kit/types.ts` | 写死在 `src/shell/ShellDialogs.tsx` | `ctx.openDialog` | 不能 | 进程内 | 没有 |
| 12 | 顶栏与状态栏项 | 常驻的小件（服务状态、交易锁、声音） | 没有，要新写。仓库里没有状态栏组件 | 写死：`src/shell/connections/LocalServiceStatus.tsx`、`TradeLockToggle.tsx`、`SoundToggle.tsx` | `src/shell/App.tsx` | 不能 | 进程内 | 没有 |
| 13 | 指标（JS 内置） | 一个指标：参数、算法、画成什么 | `StudyDef`，`packages/chart/src/studies/types.ts`；目录项 `IndicatorDef`，`src/panels/chart/indicators/indicators.ts` | 引擎里 212 个（`packages/chart/src/studies/registry.ts`）；指标库 259 项、7 类 | `src/panels/chart/indicators/IndicatorDialog.tsx`、`src/panels/chart/indicators/studies.ts` | 不能 | 进程内 | 部分 |
| 14 | 指标预设与指标模板 | 一组指标 | `IndicatorPreset`，`src/panels/chart/indicators/indicators.ts`；用户的在 `src/panels/kit/settings/indicator-templates.ts` | 6 个预设 | 指标库、`src/panels/chart/indicators/IndicatorTemplatesDialog.tsx` | 不能 | 声明式 | 部分 |
| 15 | 脚本（AssemblyScript → WASM） | JSON 声明加 WASM 模块 | 0036；宿主 `packages/script/src/engine.ts`（9 个导入），声明 `src/analysis/script/definition.ts` | 6 个示例（`src/analysis/script/examples.ts`） | `src/script-worker.ts`、`src/analysis/script/study.ts`、`packages/service/src/research/script-runner.ts` | 能登记（`scripts` 类别），**没有使用方**；我的脚本只能存偏好 | WASM | 部分 |
| 16 | 脚本（Pine） | `.pine` 源码 | `packages/pine-wasm`（GPL-3.0-only），协议 `src/analysis/pine/protocol.ts` | 20 个自带指标（`src/panels/chart/indicators/pine-bundled.ts`） | `src/pine-worker.ts`、`src/analysis/pine/study.ts`、`src/panels/editor/` | 不能（清单没有这一类） | WASM | 部分 |
| 17 | 脚本运行时 | 一门脚本语言的编译与逐根执行 | 没有共同的规范：两个运行时各有协议（`src/analysis/script/protocol.ts`、`src/analysis/pine/protocol.ts`），要新写 | 2 个：AssemblyScript、Pine | `src/panels/chart/indicators/studies.ts` 按图层的 `ref`（`script`、`pine`）分支 | 不能 | WASM | 没有 |
| 18 | 画图工具 | 一个绘图工具：名字、图标、几个点、画法 | 目录项 `DrawingTool`，`src/panels/chart/drawings/drawings.ts`；画法在 `packages/chart/src/drawings/kinds/` | 104 个工具、9 组 | 绘图栏、命令搜索、`PanelAction` 的 `drawingTool` | 不能 | 进程内 | 部分 |
| 19 | 图表类型与柱型 | 一种主图画法；一种建柱方式 | `CHART_TYPES`、`BAR_TYPES`，`src/panels/chart/shared.ts`（数组，没有类型化的登记口） | 17 种图型、10 种柱型 | `src/panels/chart/appearance/chart-type-menu.tsx` | 不能 | 进程内 | 部分 |
| 20 | 覆盖层 | 画在图上的一层（成交、持仓线、告警线、策略标记） | 引擎的可画层 `packages/chart/src/primitives/primitive.ts`；应用里没有登记口，要新写 | 写死在图表面板里：`TradeOverlay.tsx`、`StrategyOverlay.tsx`、`PineStrategyOverlay.tsx`、`alert-lines.ts`、`position-lines.ts`、`limit-lines.ts` | `src/panels/chart/ChartBody.tsx` | 不能（#2056 列为待定） | 进程内；外来的只能声明式 | 没有 |
| 21 | 画家 | 画布面板在 Worker 里的画法 | `PainterFactory`，`src/panels/kit/paint/paint-protocol.ts` | 11 个，`src/painters.ts` | `src/paint-worker.ts`、`e2e/harness/panel.tsx` | 不能 | 进程内（Worker） | 部分 |
| 22 | 周期预设 | 工具条上的一个周期 | `src/panels/kit/timeframe-presets.ts` | 待核对（没数） | 图表的周期工具；用户能加自定义周期（偏好 `customIntervals`） | 不能 | 声明式 | 部分 |
| 23 | 标准数据集 | 一张表的口径：编号、参数、字段、单位、角色 | `DatasetDefinition`，`packages/market/src/wire/dataset.ts` | A 股 22 个（`wire/cn/datasets.ts`）、宏观 1 个（`wire/macro.ts`）、加密 3 个（`wire/crypto.ts`） | `src/analysis/functions.ts` 的 `query`、`src/agent/datasets.ts`、部件的 `query` | 定义本身不能（`docs/contributing/packs.md`：提 PR）；用户的 YAML 源能映射到全部标准数据集（#2258，`crypto.*`、`us.*`、`macro.*`、`cn.*`） | 声明式 | 部分 |
| 24 | 数据集（运行器提供） | 进程外算出来的一张表 | 0054；`packages/service/src/runners/table.ts`、`runners/manifest.ts` | 样板 `example-packs/uzi`（4 张表） | 同上 | 能 | 进程外 | 已有 |
| 25 | 数据集（声明或 YAML 映射，随包发） | 能力声明，或一份 HTTP 映射 | `packs/categories/datasets.ts`；YAML 的 schema 在 `packages/service/src/exchanges/custom/config.ts` | 模板里 1 份 | **没查到使用方** | 能登记，没人用；用户的源（第 26 行）能映射到全部标准数据集，登记前不过套件（表格数据集没有套件） | 声明式 | 部分 |
| 26 | 自定义数据源（用户自己加） | 同一份 YAML 映射 | 同上 | 用户在「连接」里建 | `packages/service/src/exchanges/custom/sources.ts` | 用户能（#2258：加记录型 schema、场所、本地文件源，登记前过 0044 的一致性套件，不合格拒绝并写明哪条哪一行）；包还不能 | 声明式 | 部分 |
| 27 | 数据源与交易所适配器 | 一家行情：记录的请求与订阅 | `DataSource`，`packages/market/src/wire/standard/source.ts`（0044）；服务侧 `ServedSource`，`wire/source.ts` | 7 个目录：`packages/service/src/exchanges/` 下 `alpaca`、`ashare`、`binance`、`custom`、`nasdaq`、`okx`、`qmt`；开发用的模拟在 `packages/market/src/sim/` | `packages/service/src/sources.ts`、`connections-compose.ts` | 用户能经 YAML 登记（第 26 行，声明式，历史 + 轮询实时）；包与进程外适配器还不能：登记路径与准入（同一套一致性套件）已经在，缺的是包的入口 | 进程内（服务） | 部分 |
| 28 | 场所与品种目录 | 一家交易所：代码、名字、产品 | `Venue`，`packages/market/src/catalog.ts`；品种主表 `instrument-master.ts`（0047） | 22 家 | 品种搜索、连接 | 不能 | 声明式 | 部分 |
| 29 | 市场规则 | 时段、涨跌幅、申报数量、最小变动价位、交收 | `TradingRules`、`RuleLayer`，`packages/market/src/rules.ts`（0019） | `packages/market/src/rules-cn.ts`（沪深、北交所两套加分层）、`wire/us.ts` 的美股时段、`packages/service/src/exchanges/qmt/rules.ts` | `packages/execution/src/ashare-rules.ts`、`packages/market/src/market-status.ts` | 不能 | 声明式 | 部分 |
| 30 | 费率与保证金规则 | 手续费、维持保证金档 | `MarginRules`，`packages/execution/src/margin-rules.ts`；模拟盘默认值 `paper-defaults.ts` | 按场所写死 | `packages/execution/src/gateway.ts`、`margin.ts` | 不能 | 声明式 | 部分 |
| 31 | 交易日历 | 一个市场的休市日 | `TRADING_CALENDARS`，`packages/market/src/rules-cn.ts` | A 股 | 市场状态、`packages/service/src/warehouse/calendar.ts` | 不能 | 声明式 | 部分 |
| 32 | 品种徽标 | 场所与资产的图标 | 没有，要新写 | 写死：`src/ui/VenueLogo.tsx`、`src/ui/AssetIcon.tsx` | 自选、品种搜索、表格 | 不能 | 声明式 | 没有 |
| 33 | 分析工具 | 一份声明式的工具定义 | `AnalysisDefinition` 与 `checkDefinition`，`src/analysis/definition.ts`（0011、0039） | 54 个内置（`src/analysis/tools.ts`：6 通用、30 A 股、18 等数据），内置包里 1 个 | `src/panels/analysis/` | 能（`tools` 类别） | 声明式 | 已有 |
| 34 | 分析组件（视图目录） | 工具里能用的一种组件 | `COMPONENT_NAMES`，`src/analysis/definition.ts`；实现在 `src/analysis/katana-catalog.tsx` 与 `src/analysis/views/` | 22 个 | 分析工具的渲染 | 不能（0030：目录封闭） | 进程内 | 部分 |
| 35 | 平台函数 | 工具里能调的一个函数 | `createFunctions`，`src/analysis/functions.ts` | 14 个 | 分析组件；部件的 `call` 只开了 `closes` 一个 | 不能 | 进程内 | 部分 |
| 36 | 联动通道 | 同组面板一起变的一个量 | `LINK_CHANNELS`，`src/analysis/functions.ts`；`SyncChannel`，`src/panels/kit/types.ts`；通道 `src/panels/kit/link-bus.ts` | 3 个（品种、板块、交易日）加周期 | 面板设置的 `sync`、表格点一格 | 不能 | 进程内 | 部分 |
| 37 | 看板模板 | 一份摆好的工作区 | `ConsoleWorkspace`，`src/workspace/model.ts`；校验 `src/workspace/templates/pack-boards.ts` | 7 个（`src/workspace/templates/templates.ts`：6 个看板加「多股同屏」） | 工作区管理 | 能（`boards` 类别） | 声明式 | 已有 |
| 38 | 布局预设 | 一种分格方式 | `LAYOUT_PRESETS`，`src/workspace/pane/split-tree.ts` | 36 个 | `src/shell/menus/LayoutMenu.tsx` | 不能 | 声明式 | 部分 |
| 39 | 面板模板 | 一种面板的一套设置 | `TemplateBook`，`src/panels/kit/types.ts` | 用户自己存 | `src/panels/kit/settings/TemplatesDialog.tsx` | 包不能带，用户能导入 JSON | 声明式 | 部分 |
| 40 | 主题 | 一整套 token | `THEMES`，`src/styles/appearance.ts`；token 来自 `@katana-ui/tokens` | 2 个（Graphite、Console） | 设置 › 外观 | 不能 | 声明式 | 部分 |
| 41 | 配色 | 盖在主题上的一组颜色 | `packs/categories/palettes.ts`；前端 `PackPalette`，`src/styles/appearance.ts` | 0 个内置 | 设置 › 外观 › 扩展配色 | 能 | 声明式 | 已有 |
| 42 | 语言包 | 一种语言的文案 | `.po`；分层 `src/i18n/layers.ts` | 2 种（`src/i18n/locales/`） | `src/i18n/catalogs.ts` | 能，只能补包自己的文案，不能加语言 | 声明式 | 已有 |
| 43 | 帮助 | 一篇文档 | `packs/categories/help.ts` | 22 篇（`src/panels/help/help-docs.ts`） | 帮助面板 | 能 | 声明式 | 已有 |
| 44 | 提示音与声音事件 | 一个音；一个会响的事件 | `Sound`，`src/panels/kit/alerts/alert-sound.ts`；`SoundEvent`，`src/panels/kit/alerts/sound-events.ts` | 6 个合成音、9 个事件 | `src/workspace/follow/follow-sound.ts`、设置 › 声音 | 不能 | 声明式 | 部分 |
| 45 | 告警条件 | 一种触发条件 | `AlertCondition`，`packages/alerts/src/types.ts`；判定 `judge.ts` | 13 种 | `packages/service/src/monitor/`、`src/shell/alerts/AlertDialog.tsx` | 不能 | 进程内（纯函数） | 部分 |
| 46 | 告警渠道 | 告警送到哪 | `Destination`，`packages/service/src/alerts/router.ts`（只有 Webhook 一种形状） | Webhook（`alerts/webhook.ts`）、桌面通知（`src/shell/alerts/alert-notify.ts`）、应用内提示（`src/shell/alerts/AlertToasts.tsx`）、日志 | 告警路由 | 不能 | 进程内（服务） | 部分 |
| 47 | 执行场所 | 一家能下单的地方 | `Venue`、`VenueFactory`，`packages/execution/src/types.ts`（出口 `venues.ts`） | 4 个：回放（`packages/execution/src/replay-venue.ts`）、模拟盘（`packages/service/src/trading/paper.ts`）、OKX（`exchanges/okx/trade/venue.ts`）、QMT（`exchanges/qmt/venue.ts`）。Alpaca 没有场所（0051：只接行情） | 只有 `packages/execution/src/gateway.ts` | 永远不能 | 进程内（服务） | 部分 |
| 48 | 下单守卫（风控规则） | 下单前的一道检查 | 没有登记口，要新写。现有：限额种类 `LimitKind`（`packages/execution/src/risk/types.ts`）、`risk-guard.ts`、`ashare-rules.ts` 的 `checkAshareOrder` | 6 种限额、A 股规则、保证金 | `packages/execution/src/gateway.ts` | 不能；以后只许「只能拒绝」的 | 进程内（服务） | 没有 |
| 49 | 下单策略与外部引擎 | 自动下单的实例；接进来的引擎 | 0042；`packages/market/src/wire/engine.ts`、`packages/service/src/engines/instance-budgets.ts` | Nautilus 桥（`engines/nautilus-bridge.ts`） | 运行中心 | 不能 | 进程外，经网关 | 部分 |
| 50 | Agent 工具（`window.katana`） | Agent 能调的一个操作 | `Spec`、`SpecTree`，`src/agent/ops.ts` | 35 个（23 读、3 自有、9 写） | `src/agent/gate.ts` | 不能 | 进程内 | 部分 |
| 51 | 对话后端与模型 | 一家模型服务 | `src/connections/agent/chat-backend.ts`；预设 `packages/service/src/chat/presets.ts` | 自带对话、OpenAlice、模拟（`src/connections/agent/builtin-chat.ts`、`alice.ts`、`alice-sim.ts`） | 会话面板 | 不能 | 进程内（服务） | 部分 |
| 52 | 运行器 | 一个进程外的命令 | 0054；`packages/service/src/runners/manifest.ts` | 样板 1 个 | `packages/service/src/runners/host.ts` | 能 | 进程外 | 已有 |
| 53 | 代码部件 | 一段前端代码 | 0053；`packages/widget-sdk/src/manifest.ts`、`protocol.ts` | 模板里 1 个 | `src/panels/extension-widget/` | 能 | iframe | 已有 |
| 54 | 外部小组件 | 嵌进来的第三方小组件 | `WIDGET_IDS`，`src/panels/external-widget/external-widget-model.ts`（0040） | 13 种 | `src/panels/external-widget/` | 不能 | iframe | 部分 |
| 55 | 导出格式 | 把数据写成文件 | 没有，要新写 | 写死：13 个文件各自调 `downloadText`（CSV、JSON、`.po`、文本）；服务有 `packages/service/src/warehouse/export-parquet.ts` | 各面板 | 不能 | 进程内 | 没有 |
| 56 | 连接的提供方 | 「连接」窗里能加的一种连接 | 待核对（`src/connections/connect/connection-registry.ts`、`src/shell/connections/ProviderCards.tsx` 没细读） | 待核对 | 连接窗 | 不能 | 进程内 | 待核对 |
| 57 | 「我的」页的类别 | 用户自己做的一类东西 | `MY_STUFF_TABS`，`src/shell/workspace/my-stuff.ts` | 3 类 | `src/shell/workspace/MyStuff.tsx` | 不能 | 进程内 | 部分 |
| 58 | 扩展包类别 | `contributes` 下的一个键 | `PackCategory`，`packages/service/src/packs/types.ts` | 9 类 | `packages/service/src/packs/registry.ts` | 不能（类别只在 `createDefaultPackRegistry` 里登记） | 进程内（服务） | 部分 |

小计：58 行。已有 8、部分 40、没有 9、待核对 1。

### 三、缝合部

DSH 的说法：一条缝 = 规范 + 实现 + 使用方，换实现不改使用方。现在事实上已有的缝：

| 缝 | 规范 | 实现 | 使用方 | 缺什么 |
| --- | --- | --- | --- | --- |
| 行情记录流 | `packages/market/src/wire/standard/source.ts`（`DataSource`，0044） | `packages/service/src/exchanges/` 的 7 个目录；`packages/market/src/sim/`（开发） | `packages/service/src/sources.ts` → `src/connections/sources/service-feeds.ts` → 面板 | 适配器的装配写在 `connections-compose.ts`、`production.ts` 里，不是登记 |
| 数据集（表） | `packages/market/src/wire/dataset.ts`（`DatasetSpec`、`DatasetTable`，0030） | `exchanges/ashare/datasets.ts`、`exchanges/custom/query.ts`、`exchanges/nasdaq/calendar.ts`、`runners/table.ts` | `src/analysis/functions.ts` 的 `query`、`src/agent/datasets.ts`、部件 SDK | 包的 `datasets` 类别没接上 |
| 下单 | `packages/execution/src/types.ts`（`Venue`、`OrderRequest`、`GatewayResult`） | 回放、模拟盘、OKX、QMT 4 个场所 | `packages/execution/src/gateway.ts` ← `packages/service/src/trading/ops.ts` ← `src/execution/client.ts` | 不缺；这条缝只对内置包开 |
| 下单前的检查 | 没有成文的守卫接口 | `risk-guard.ts`、`ashare-rules.ts`、`margin.ts` | `gateway.ts` | 守卫接口（只能拒绝或弃权） |
| 脚本运行时 | 0036 的 WASM 接口只管 AssemblyScript | `packages/script`、`packages/pine-wasm` | `src/panels/chart/indicators/studies.ts`、`src/panels/backtest/`、`src/panels/script-screener/`、`packages/service/src/research/script-runner.ts` | 两个实现共同的规范 |
| 存储 | 工作区与偏好：`StoragePort`（`src/workspace/model.ts`）；台账：`LedgerPort`（`packages/ledger/src/port.ts`） | 浏览器 `localStorage`、`src/ledger/idb-store.ts`（IndexedDB）；服务 `packages/service/src/trading/store.ts`（SQLite）、`warehouse/`（DBN 文件）、`secrets/vault.ts` | 控制器、网关、仓库 | 包自己的存储：没有 |
| 告警投递 | `packages/alerts/src/types.ts`（`AlertTrigger`）；路由 `packages/service/src/alerts/router.ts` | Webhook、桌面通知、应用内提示、提示音、日志 | `packages/service/src/monitor/service.ts` | 渠道接口（现在只有 Webhook 的形状） |
| 面板 ↔ 宿主 | `src/panels/kit/host.ts`（`PanelHost`）、`kit/types.ts`（`PanelSpec`、`PanelAction`） | `src/workspace/store.ts` 的控制器 | 40 个面板、`src/agent/gate.ts` | 面板的登记口（第 2 步） |
| 画布画法 | `src/panels/kit/paint/paint-protocol.ts` | 11 个画家 | `src/paint-worker.ts` | 登记口 |
| 扩展包装载 | `packages/service/src/packs/types.ts`（`PackCategory`） | 9 个类别 | `packs/registry.ts` | 前端没有对应的一层 |
| 代码部件通道 | `packages/widget-sdk/src/protocol.ts` | `src/panels/extension-widget/` | 包里的部件 | 不缺 |
| 进程外运行器 | 0054 的 MCP 约定 | 包里的运行器 | `packages/service/src/runners/host.ts` | 进程级的网络隔离（#2068） |
| 对话后端 | `src/connections/agent/chat-backend.ts` | 自带对话、OpenAlice、模拟 | `src/panels/alice-session/` | 登记口 |
| 语言目录 | `src/i18n/layers.ts`（用户 › 包 › 内置 › 源文） | 内置 2 种、包、用户 | 全应用 | 不缺 |
| Agent 操作 | `src/agent/ops.ts`（`Spec`） | 35 个操作 | `src/agent/gate.ts` | 登记口 |

### 四、两档信任，一份清单

- **随应用发的包：进程内。** 跟应用一起编译、一起过门禁；能登记上表里任何一行。
- **外来的包：声明式、WASM、iframe、进程外，四选。** 能登记的只有「信任档」不是「进程内」的行；清单与权限确认照 0052 不变。
- **执行网关、台账、凭证属于内置包 `core-trading`。** 外来的包拿不到下单、账户、密钥，换不掉网关；以后给它开的只有第 48 行的「只能拒绝」的守卫：返回拒绝或弃权，不能批准，不能改单。
- **判据：** 一个内置功能写不成包，说明缺一个扩展点；补扩展点，不给它开后门。

现有的强制点（搬成包以后一条都不能少）：

| 管什么 | 在哪 |
| --- | --- |
| 前端的依赖图里没有网关与场所 | `.dependency-cruiser.cjs` 的 `frontend-not-execution`、`frontend-not-service` |
| 服务里只有一个文件对网关说话 | `service-trading-only-via-ops` |
| 场所只有网关能引 | `execution-venues-only-via-gateway` |
| 风控的存储与下锁只经网关 | `risk-store-only-via-gateway`、`risk-guard-only-via-gateway` |
| 交易所 SDK 关在几个文件里 | `okx-api-behind-interface` |
| 台账的适配器写入口只有网关占 | `packages/execution/src/single-entrance.test.ts` |
| Agent 的关口只有入口能引 | `agent-entry-only-main` |
| 装载层不引网关、台账、密钥库 | 0052 第 8 条（靠 `packs/` 的导入，没有专门的依赖规则；**建议补一条**） |
| 清单里没有 trade 权限 | `packages/service/src/packs/manifest.ts` |
| 代码部件的沙箱 | 0053：`sandbox="allow-scripts"`、一个 realm 一个子域、入口哈希的 CSP、心跳与洪泛闸；数据集只放行情与分析类的命名空间 |
| 装与卸载只有人能做 | 0055：`/packs` 的写接口对 Agent 角色回 403 |

### 五、内置功能分成哪些包

16 个包。40 个面板各归一个，6 个未实装的也写了去处。

| 内置包 | 面板（kind） | 还带什么 | 未实装的去处 |
| --- | --- | --- | --- |
| `workbench` | `logs`、`help`、`dataStatus`（3） | `src/logging/` 的界面、内置帮助 22 篇、数据状态（#2377） | |
| `widgets` | `extensionWidget`、`web`（2） | 部件宿主那一半（`packages/widget-sdk/src/host/`）、13 种外部小组件 | |
| `core-chart` | `chart`、`objects`（2） | `src/panels/chart/`（303 个文件）、JS 指标、画图工具、图表类型、覆盖层 | |
| `market-watch` | `watchlist`、`symbolDetails`、`tickerTape`、`screener`（4） | | `news` |
| `orderflow` | `dom`、`smartTape`、`bidAskTape`、`allPrices`、`heatmap`、`orderBook`、`bookDelta`、`tradesLiquidations`、`volumeStats`、`liquidityStats`、`marketStats`、`depthChart`（12） | `src/painters.ts` 的 11 个画家（`orderBook` 复用 Delta 和 DOM 画家）、`src/flow-worker.ts` | |
| `core-trading` | `orderTicket`、`limitUpOrders`、`accounts`、`positions`、`orders`、`trades`、`journal`、`riskManager`、`riskBoard`、`rebalanceDesk`、`replayTrading`（11） | `src/panels/ledger-tables/`、`src/execution/`、`src/ledger/`、`packages/execution`、`packages/ledger`、`packages/service/src/trading/`、`secrets/` | `copyTrading` |
| `alerts` | `alerts`、`inbox`（2） | `packages/alerts`、`packages/service/src/alerts/`、`monitor/`、`inbox/` | |
| `analysis` | `analysis`、`whiteboard`（2） | `src/analysis/`（除 `script/`、`pine/`、`ashare-tools.ts`）、6 个通用工具 | `fundamentals` |
| `scripting` | `backtest`、`scriptScreener`（2） | `packages/script`、`src/analysis/script/`、`src/script-worker.ts` | `factorResearch` |
| `pine` | `editor`（1） | `packages/pine-wasm`、`src/analysis/pine/`、`src/pine-worker.ts`、20 个自带指标 | |
| `agent` | `aliceSession`（1） | `src/connections/` 的对话后端、`packages/service/src/chat/` | `decisionQueue` |
| `automation` | `runCenter`（1） | `packages/service/src/engines/`、`tasks/` | |
| `market-ashare` | 没有面板 | 30 个 A 股工具与 18 个等数据的（`src/analysis/ashare-tools.ts`）、7 个看板模板、22 个数据集、`exchanges/ashare/`、`exchanges/qmt/`、`rules-cn.ts` | |
| `market-crypto` | 没有面板 | `exchanges/binance/`、`exchanges/okx/`、3 个数据集 | `hyperliquid` |
| `market-us` | 没有面板 | `exchanges/alpaca/`、`exchanges/nasdaq/` | |
| `macro-calendar` | 没有面板 | 已经是包：1 个工具、帮助、语言 | |

面板数：2 + 2 + 2 + 4 + 11 + 10 + 2 + 2 + 2 + 1 + 1 + 1 = 40。

待核对的归属：`scriptScreener` 同时引了两个运行时（`src/analysis/script/` 与 `src/analysis/pine/client.ts`），放 `scripting` 还是 `pine` 要看它主要用哪个；`dom` 能下单，归 `orderflow` 但要依赖 `core-trading`；`replayTrading` 现在引了 `chart/spec.tsx`（唯一一条已知的跨面板引用），搬之前要先拆。

### 六、profile 与补丁

- **`default` profile 列全部内置包**（上表 16 个）加用户装的包；内置包不再靠扫目录装载。一份 profile，前端与服务读同一份。
- **补丁能做三件事：**
  1. 关：关整个包（现在没有，要加）；关一行（已有）。
  2. 换：同一条缝有几个实现时选哪个，例如某个数据集用哪个源（现在是偏好 `datasetSources`，以后是补丁的一行）。
  3. 改默认：改一行的字段（已有的 `set:`），例如默认布局、默认主题、工具条默认顺序。
- **关不掉的：** `core-trading` 里的网关、台账、交易锁、风控；`workbench`。补丁写了也不生效，`--dump` 里标出来。
- **`--dump` 打全：** 内置包的行也要有，层写成 `pack:<id>（builtin）> profile:default > patch`；运行中的服务也要能出（设置 › 扩展里看）。
- **「导出为扩展包」= 用户这层打包：** 自己写的脚本、工具、看板、配色、数据源映射，加上自己的补丁行，生成一个包目录。它是第 4 步的事，依赖第 2、3 步的登记表。

## 迁移顺序

照 #2161 评论的六步。

| 步 | 做什么 | 改哪些文件 | 行为变不变 | 验收 | 估计动的文件 |
| --- | --- | --- | --- | --- | --- |
| 1 | 这一篇 | `docs/architecture/adr/`、`docs/decisions.md` | 不变 | `pnpm lint:docs` | 3 |
| 2 | 前端插件宿主，面板登记搬上去 | 见下 | 不变 | 见下 | 新写约 20，改约 6 |
| 3 | 命令这条缝 | 新的命令表；`src/hotkeys/hotkey-table.ts`、`src/shell/menus/quick-search-model.ts`、`src/shell/menus/MainMenu.tsx`、`src/panels/panel-menu.tsx`、`src/agent/ops.ts`、各 `spec.tsx` 的 `tools` | 不该变；改动面最大，先写规格 | `src/hotkeys/*.test.ts`、`e2e/keyboard-basics.spec.ts`、`e2e/main-menu.spec.ts` | 没估（要先写规格） |
| 4 | 导出为扩展包、从文件安装 | `src/shell/workspace/MyStuff.tsx`、`src/shell/settings/PacksSettingsPage.tsx`、`packages/service/src/packs/admin.ts`、`route.ts`；先把 `datasets`、`scripts` 两类接上使用方 | 新功能 | `e2e/pack-sdk.spec.ts` 加一条：导出 → 卸载 → 从文件装回 → 格子还在 | 没估 |
| 5 | Pine 做成内置包 | `src/panels/chart/indicators/pine-bundled.ts`、`src/panels/chart/indicators/studies.ts`、`packs/categories/` 加 `.pine` 一类；写脚本运行时的共同规范 | 20 个指标照旧在指标库里 | 现有的 Pine 单测；`e2e/impact.json` 里 `packages/pine-wasm/**` 对应的 spec | 没估 |
| 6 | 其余内置功能分批搬 | 按「五」的表，一批一个包 | 不变 | 每批：该包面板的单测与 e2e | 没估 |

### 第 2 步的细节（能直接派工）

**放哪。** 新开顶层目录 `src/plugins/`，最底层（同 `src/hotkeys/`：不依赖应用里别的目录）；在 `.dependency-cruiser.cjs` 的 `app-dir-has-layer` 里登记，另加一条 `app-plugins-is-base`。内置包的清单放 `src/panels/packs/<包>.ts`，`panels-not-sibling` 的例外里加 `packs`（理由：它就是 `registry.ts` 那张导入表拆成几份）。名字不叫 host：`src/panels/kit/host.ts` 的 `PanelHost` 已经占了这个词。

**接口草案**（写在这里，不建文件）：

```ts
// src/plugins/types.ts
/** 撤销：调几次都只生效一次。 */
export type Undo = () => void

/** 一个扩展点：名字加登记项的类型。规范（T）留在它所在的那一层。 */
export type ExtensionPoint<T> = { readonly name: string; readonly __type?: T }
export const definePoint = <T>(name: string): ExtensionPoint<T> => ({ name })

/** 登记表的一行。键是（扩展点、项 id）；同一个扩展点里 id 重复报错。 */
export type Registered<T> = {
  readonly point: string
  readonly id: string
  readonly pack: string
  readonly value: T
  /** 这一行从哪几层来：pack:<id>、profile:<名字>、patch（同服务端 RegisteredItem.layers）。 */
  readonly layers: readonly string[]
}

export type PackInfo = { readonly id: string; readonly version: string; readonly builtin: boolean }

export type PluginContext = {
  readonly pack: PackInfo
  /** 登记一项。返回撤销；包停用时宿主替它撤销，不用自己记。 */
  register<T>(point: ExtensionPoint<T>, id: string, value: T): Undo
  /** 登记项之外要收拾的东西（订阅、定时器）。 */
  onDispose(undo: Undo): void
}

export type Plugin = PackInfo & {
  /** 要排在这些包之后激活（停用时反过来）；同服务端 PackCategory.after。 */
  readonly after?: readonly string[]
  /** 同步：面板的规范在渲染里同步读，激活不能是异步的。 */
  activate(ctx: PluginContext): void
}

export type PluginHost = {
  /** 激活一个包；中途抛错就把它已经登记的全撤掉再抛。重复激活报错。 */
  activate(plugin: Plugin): void
  deactivate(id: string): void
  packs(): readonly PackInfo[]
  get<T>(point: ExtensionPoint<T>, id: string): Registered<T> | undefined
  items<T>(point: ExtensionPoint<T>): readonly Registered<T>[]
  /** 登记表变了就调；给 useSyncExternalStore 用。 */
  subscribe(listener: () => void): Undo
  readonly revision: number
  /** 每一行从哪来，含被补丁摘掉的。 */
  dump(): readonly (Registered<unknown> & { disabled: boolean })[]
}

// src/panels/kit/points.ts：扩展点常量跟着规范走
export const PANELS = definePoint<PanelSpec>('panels')
```

**`registry.ts` 改完的样子**（出口不变，所以 22 个引它的文件不用改）：

```ts
import { createPluginHost } from '../plugins/host'
import { catalogItem, visibleCatalog, type CatalogEntry, type PanelKind } from './catalog'
import { PANELS } from './kit/points'
import { UnbuiltBody } from './kit/UnbuiltBody'
import type { PanelSpec } from './kit/types'
import { DEFAULT_PROFILE } from './packs/profile'

export const plugins = createPluginHost()
for (const pack of DEFAULT_PROFILE) plugins.activate(pack)

const unbuiltSpecs = new Map<PanelKind, PanelSpec>()

export const isBuilt = (kind: PanelKind): boolean => plugins.get(PANELS, kind) !== undefined

export function specFor(kind: PanelKind): PanelSpec {
  const built = plugins.get(PANELS, kind)
  if (built) return built.value
  // 未实装的面板照旧：统一的「未实装」卡
  let spec = unbuiltSpecs.get(kind)
  if (!spec) unbuiltSpecs.set(kind, (spec = { kind, tabs: [], fields: [], Body: UnbuiltBody }))
  return spec
}

export const panelName = (kind: PanelKind): string => catalogItem(kind)?.name ?? kind
export const MENU_CATALOG: readonly CatalogEntry[] = visibleCatalog(import.meta.env.PROD, isBuilt)
```

一个内置包的样子：

```ts
// src/panels/packs/orderflow.ts
export const orderflow: Plugin = {
  id: 'orderflow',
  version: '1.0.0',
  builtin: true,
  activate(ctx) {
    for (const spec of [domSpec, tapeSpec, bidAskSpec /* …共 11 个 */]) ctx.register(PANELS, spec.kind, spec)
  },
}
```

**分几批搬**（一个 PR，按步骤分提交）：

| 批 | 做什么 | 验收 |
| --- | --- | --- |
| 0 | `src/plugins/`：宿主与单测（登记、重复 id 报错、撤销、激活失败整包回滚、`after` 排序、`dump`）；依赖规则登记 | 新单测；`pnpm test` 的结构检查 |
| 1 | `registry.ts` 改成读宿主；40 个 spec 先原样放进一个临时包 `builtin` | `src/panels/catalog.test.ts`、`src/panels/menu-depth.test.ts` 与其余 8 个引 `registry.ts` 的测试一条不改全过；冒烟集 `dpr-1` |
| 2 | 把 `builtin` 拆成「五」里有面板的 12 个包；加一条测试：40 个 kind 各恰好属于一个包，`DEFAULT_PROFILE` 的顺序固定 | 同上；新测试临时删掉一个包确认会红 |
| 3 | 目录项跟着包走：`catalog.ts` 的 82 项改由各包登记（分组、次序、市场一并带上） | 先把现在的 `CATALOG`（顺序、分组、每项的 kind 与 tool）写成期望值，搬完逐项相等；`src/panels/catalog.test.ts` |
| 4（可另开） | `src/painters.ts` 的 11 个画家同样按包登记（Worker 里另起一个宿主实例） | `e2e/harness/panel.tsx` 用的那几条面板测试 |

**这一步不做的：** 不按包懒加载（现在 40 个 spec 都是静态导入，只有 `analysis`、`whiteboard` 两个面板里有 `lazy`）；不做包的开关界面；不接服务端的 profile；不动任何面板自己的代码。

## 要定的

| # | 要定什么 | 建议 | 理由 |
| --- | --- | --- | --- |
| 1 | 前端宿主用不用 Cordis | **先不用**，自写一个同形的登记表（上面的草案，估 150 行以内），接口照 Cordis 的 `register` 返回撤销 | 体积不是问题：量出来压缩后 29.3 kB、gzip 10.0 kB（`cordis` 4.0.0-rc.12 连带用到的 `cosmokit`；打的是 `new Context()` 一句的入口）。问题在两处：面板规范在渲染里同步读，而服务端用 Cordis 时装载是异步的 effect（`packs/registry.ts` 注释：「Cordis 不等异步 effect」）；Cordis 没有稳定版，npm 上 169 个版本里没有不带预发布后缀的 4.0.0，`latest` 指 rc.13，我们钉在 rc.12，服务端也只用了它的撤销。等第 3 步真要「可改写、可截断」的事件时再评估换。**没做的：** 没在浏览器里做 Cordis 的尖刺，同步激活行不行没验证。 |
| 2 | 内置包的粒度 | 照「五」的 16 个 | 按用户会一起关掉的东西分，不按目录分；一个包大约对应一个模块的 worker。再细（一个面板一个包）补丁行太多，再粗（`core` 一个包）关不掉东西。 |
| 3 | 包名 | 照 #2161 评论里的（`core-chart`、`core-trading`、`orderflow`、`analysis`、`pine`、`market-*`、`macro-calendar`），补 `workbench`、`widgets`、`market-watch`、`alerts`、`scripting`、`agent`、`automation`、`market-us` | 评论里的 `tables` 没单列：台账表格都要网关与台账，并进 `core-trading`。 |
| 4 | 改 #2056「扩展不能新加面板种类」 | 改成「外来的包不能；随应用发的包可以」 | 不改的话内置面板成不了包。外来的包照旧用「扩展部件」格子。 |
| 5 | 改 0036 里「Pine 编到同一个 WASM 接口」 | 改成「脚本运行时是一条缝，AssemblyScript 与 Pine 是两个实现」，第 5 步写共同的规范 | 2026-11-19 落地的 Pine 是独立引擎，事实已经是两个实现。 |
| 6 | 推翻 #2056 实现决定第 3 条（`registry.ts` 的静态导入照旧） | 推翻 | 第 2 步的全部内容。 |
| 7 | 外来的包能不能加下单守卫 | 能，但放到第 6 步之后，而且只许声明式（阈值规则），不许代码 | 守卫在服务进程里、网关前面跑；外来的代码进不了那里。只能拒绝的声明式规则加不出风险。 |
| 8 | profile 归谁管 | 一份，服务管，前端启动时取；服务不在时前端用编译进去的默认值 | 两份会对不上。代价：前端的包开关要等服务回话，离线时全开。 |
| 9 | 第 3 步（命令）之前要不要单独的规格 | 要 | 114 个快捷键动作、28 种面板动作、35 个 Agent 操作要对成一张表，改动面比第 2 步大。 |
| 10 | 先修的两个缺口 | `datasets`、`scripts` 两类登记了没有使用方；`scripts` 的导入白名单还是 6 个（0036 已是 9 个）。并进第 4 步 | 「导出为扩展包」导出的脚本与数据源映射，装回去要真的能用。 |

## 不做的

- 外来的包在页面进程里跑代码；外来的包下单、读账户、读密钥、换网关（0006、0029、0053 不变）。
- 兼容层：登记方式变了直接换，不留旧的 `BUILT` 数组（AGENTS.md）。
- 一步到位把 58 行都做成扩展点：只在某个内置功能搬成包时补它要的那几个。
- DSH 的四种事件、bundle、多 profile、`inject` 排序：等有第二个用处再说（0052 已经这么定）。
- 扩展市场、签名、包之间互相依赖（#2056 的待定，不在这一篇）。

## 风险

- **第 2 步面大。** 40 个面板的登记方式一起变。对策：出口不变、只搬登记、分批；第 1 批是纯机械替换。
- **第 3 批（目录项）最容易漏。** 82 项的顺序与分组是照 ATAS 的目录排的，搬散以后要能拼回一模一样。对策：先写期望值再搬。
- **验收靠的浏览器测试可能变少。** 开着的 #2148（取代 #2136）要把应用的浏览器测试缩到冒烟集；它合了以后第 2 步的浏览器验收只剩 `e2e/impact.json` 的 14 条冒烟。
- **内置包之间的依赖没摸清。** 已知两条：`dom` → 交易、`replay-trading` → `chart`；别的要到第 6 步逐包看。包的依赖次序现在只有 `after`，没有 DSH 的 `inject`。
- **两个宿主两套代码。** 服务端 Cordis、前端自写，概念同形但实现两份；建议 1 的代价。
- **表会过期。** 这张表是 2026-11-20 的读数；每搬一个包，在同一个 PR 里改它的行（照「文档同步」）。

## 不变量

**内核只认扩展点的规范，不认是哪个包登记的；随应用发的包与外来的包用同一份清单，差别只在信任档；执行网关、台账、凭证属于内置的交易包，外来的包只能加「只能拒绝」的守卫。**

## 修订 2026-11-21 · 第 23、25–27 行：用户能登记，准入靠一致性测试（#2258，用户同日定）

- **改了什么：** 上表第 23、25–27 行的「不能」不再成立：用户在「连接」里写一份 v2 YAML，就能登记行情源（`ohlcv-*`、`trades`、`mbp-1`、`definition`、`statistics`、`x-liquidation` 的历史，声明了 `poll` 的有轮询实时）、自己的场所（`venues.json`）、本地文件源（DBN、Parquet、CSV）。细节见 [0044 的「用户源」一节](./0044-data-interface-standard-v1.md#用户源2026-11-21--2258)与 [用户文档](../../user/custom-data-sources.md)。
- **准入：** 不靠人审。每项能力登记前跑同一套 0044 一致性套件（`packages/market/src/conformance/`），不合格的拒绝登记并写明 schema、规则、哪一行。
- **没做：** 包（扩展包）与进程外适配器登记数据源的入口（第 27 行的后半），声明式 WebSocket 实时，ccxt 内置适配器，执行场所（第 47 行，涉及交易底线，用户另定）。
## 修订 2026-12-27 · Harness Engineering 边界收敛、10 项决定收口与 Step 2.5 落地

本修订结合工程约束系统（Harness Engineering）的四套对照范式——DeepSeek Harness（DSH，微内核、接口化服务、可撤销登记、profile + patch、拒绝优先）、OpenAI Harness Engineering（机器可读仓库契约与报错注入修复提示）、Claude Code（确定性前置/后置钩子与只读隔离）及 Claude Dev / Cline（显式人工审批闸与能力边界）——将「一切皆插件」收敛为**有界微内核（Bounded Microkernel）+ 四档能力沙箱 + 确定性门禁**：

### 事实修正与架构收口

1. **Cordis 版本校正：** `packages/service/package.json` 实际运行在 `cordis@4.0.0-rc.15`（现升至 `4.0.0-rc.16`），前端宿主保持自写同步登记表（约 150 行），不引入未定稿预发布包。
2. **ADR 编号校正：** 当前目录最高编号为 [0066](./0066-pine-margin-and-ruin.md)，第 3 步「命令系统规格」改占 **ADR 0067**（`0059` 已被版式语法占用）。
3. **新增不变量——第三方自由文本零注入 Agent 上下文：** 第三方扩展包提供的自由文本（`help`、包标题、描述、自定义工具说明）不得直接拼入 `src/agent/` 的系统提示或只读上下文，防范间接提示注入与技能投毒；Agent 仅读取经过内核 schema 校验的结构化元数据，且全部写操作仍严格经 `src/agent/gate.ts` 唯一关口（[0018](./0018-agent-permissions-and-single-gate.md)）。
4. **Step 2.5 落地项（本修订已合入代码）：**
   - 统一 WASM 脚本宿主导入白名单：`@katanaview/script` 导出唯一真源 `SCRIPT_WASM_IMPORTS`（全部 9 项：`out`、`input`、`seg`、`rect`、`stop`、`remove`、`entry`、`close`、`close_all`），`packages/script/src/engine.ts` 与 `packages/service/src/packs/categories/scripts.ts` 共同消费，消除 6 vs 9 漂移。
   - 补齐装载层依赖防火墙：在 `.dependency-cruiser.cjs` 新增 `packs-no-trading-internals`，并在 `scripts/decisions/guard.mjs` 新增 AST 拦截规则，确保 `packages/service/src/packs/` 静态不可触达 `@katanaview/execution`、`@katanaview/ledger`、`trading/` 与 `secrets/`。

### 「要定的」10 项收敛结论

| # | 议题 | 收敛结论 | 执行落点 |
| --- | --- | --- | --- |
| 1 | 前端宿主选型 | 自写同步登记表（同形 `register → Undo`），不引 Cordis 预发布版 | 第 2 步 `src/plugins/` |
| 2 | 内置包粒度 | 采纳 16 个内置包划分，按用户可整体开关的业务域切分 | 第 2 步 & 第 6 步 |
| 3 | 包名 | 采纳「五」表 16 个包名，`ledger-tables` 并入 `core-trading` | 第 2 步 `src/panels/packs/` |
| 4 | 面板种类扩展权 | 内置随应用包可登记面板种类；第三方包仅限声明式、WASM、iframe 部件与进程外运行器 | 第 2 步 |
| 5 | 脚本运行时 | 明确为一条缝（ScriptRuntime）、两个 WASM 实现（AssemblyScript 与 Pine GPL-3.0 隔离） | 第 5 步 |
| 6 | `registry.ts` 静态导入 | 推翻旧决定，迁至前端 `PluginHost` 登记（外部导出签名不变） | 第 2 步 |
| 7 | 第三方下单守卫 | 延后至第 6 步之后，且仅允许声明式、拒绝优先（`deny | abstain`）阈值规则，绝不执行第三方代码 | 第 6 步之后 |
| 8 | profile 归属 | 单一真源归服务，前端启动拉取，离线回退编译期内置默认 profile | 第 4 步 |
| 9 | 第 3 步命令规格 | 单独起草 **ADR 0067**，统一 `HotkeyDef`、`PanelAction`、`QuickSearchEntry` 与 `window.katana` 操作表 | 第 3 步前置 |
| 10 | 两大缺口修复 | `scripts` 9 导入白名单已在 Step 2.5 统一；`datasets` / `scripts` 消费接线随第 4 步「导出与安装」闭环 | Step 2.5（已完成白名单）+ 第 4 步 |
