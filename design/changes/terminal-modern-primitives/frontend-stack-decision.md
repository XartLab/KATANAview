# Frontend Stack Decision — Terminal Modern Primitives

日期：2026-09-05

## Authority

本文档是 KATANAview 前端组件/UI 库栈选型的唯一权威记录，取代此前三份互相矛盾、从未被合并裁决的记录。此前没有任何一份文档被明确标记为“上级”，导致同一个问题（前端到底用什么组件库）在仓库里存在三个不同答案，且没有一个答案与实际安装状态完全一致。本文档存在的目的就是把这三份记录摆在一起、给出一个可执行的裁决，并把尚未解决的依赖显式记录为阻塞项，而不是假装它不存在。

在此之后，任何关于"KATANAview 前端应该用什么 UI 库/表格库/图表库/布局库"的问题，都以本文档为准；出现新证据需要修订裁决时，应更新本文档而不是复活下表中的旧记录。

## 三份互相矛盾的记录

下表按时间顺序列出三份记录、各自的选型结论，以及记录它们的文件路径，使分歧可审计、可追溯。

| # | 记录 | 日期 | 产出方式 | 选型结论 | 文件路径 |
|---|---|---|---|---|---|
| 1 | Design pipeline 自动决策 | 2026-08-24 | 设计流水线工具自动产出（`design-pipeline.frontend-stack-decision.v1` schema） | UI 库 = `react-aria`（React Aria，Apache-2.0）；样式方案 = `postcss-only` | `design/changes/workspace-system-rewrite/frontend-stack-decision.json` |
| 2 | 人工调研笔记 | 2026-09-01 | 人工调研、逐库对比 | Base UI 做交互原语 + TanStack Table/Virtual 做表格 + Lightweight Charts/自有 orderflow renderer 做图表 + FlexLayout 作为后续壳层迁移目标；React Aria 仅作局部兜底；Material Web "先保留、逐步退场" | `.scratch/frontend-design/component-library-research.md` |
| 3 | 实际安装状态 | 持续 | `package.json` 声明的依赖 + 代码实际 import | 已安装 `@material/web ^2.5.0`、`@base-ui/react ^1.7.0`、`react-grid-layout ^2.2.4`；**没有安装 `react-aria`**；package 名称仍是 `material-web-starter` | `package.json` |

这三份记录彼此不一致：记录 1 选了记录 3 从未安装、记录 2 也不打算采用的 React Aria；记录 2 想让 Material Web "逐步退场"，但记录 3 显示 Material Web 的 `--md-sys-color-*` token 体系目前在 `app/terminal.css` 中被引用超过 600 次，是无法简单摘除的基础设施；记录 2 计划用 FlexLayout 取代 `react-grid-layout`，但记录 3 显示 `react-grid-layout` 不仅被 `app/globals.css` 引入了样式（`@import 'react-grid-layout/css/styles.css'`），还被 `components/terminal/dashboard.tsx`、`components/terminal/terminal.tsx`、`components/terminal/workspace-migration.ts`、`lib/workspace-template-catalog.ts` 等多处实际代码消费，是当前工作区布局的实现基础——这与 `design/changes/workspace-system-rewrite/design.md` 第 88 行"Reject `react-grid-layout` as the durable Workspace model"的既有裁决直接冲突。

## 裁决：分层策略（沿用记录 2，附带修正）

本文档采纳记录 2（`.scratch/frontend-design/component-library-research.md`）给出的分层策略作为裁决基础，因为它是三份记录中唯一与实际安装状态部分吻合、并且明确划定了每个库的职责边界的一份。裁决内容如下：

- **Base UI** 承担行为原语：菜单、弹层、Dialog、Tabs、Tooltip 等交互状态、focus 管理与 portal 行为。仓库已安装 `@base-ui/react ^1.7.0`，目前在 `components/terminal/panel-container.tsx` 一处被引用；本裁决确认这是正确方向，后续新增交互原语应继续使用 Base UI，而不是引入第二套无样式组件库。
- **TanStack Table + TanStack Virtual** 承担表格层：自选股、筛选、订单、逐笔数据的行列模型与虚拟化。仓库已安装（`@tanstack/react-table`、`@tanstack/react-virtual`），继续保留为 headless 表格实现，focus/ARIA/键盘导航仍由 KATANAview 自行实现。
- **Lightweight Charts + 项目自有 orderflow renderer** 承担图表/盘口渲染：K 线、DOM、Footprint 等继续由项目自有渲染代码与 `lightweight-charts`/`lightweight-orderflow-charts` 承担，不引入通用图表组件库接管这一领域。
- **FlexLayout** 作为后续终端壳层迁移目标：用于取代当前仅解决网格摆放问题的 `react-grid-layout`，实现 tabs、split、dock、maximize、popout 与移动端布局语义。这是一个后续步骤，不在本文档中排期。
- **KATANAview CSS token** 是唯一的视觉权威：颜色、间距、边框、状态色由项目自有 token/CSS 决定，任何组件库都不得成为产品皮肤。

在此基础上，本文档对记录 2 做以下修正与补充：

### React Aria 不被采纳

记录 1（2026-08-24 的 pipeline JSON）选择的 `react-aria` 在此明确作废。它从未被安装到 `package.json`，Base UI 已经占据了它原本要承担的交互原语角色，仓库中也没有任何代码依赖它。为避免未来有 agent 或人类翻到那份旧 JSON、误以为它仍然有效并重新引入 React Aria，这里明确写下：**不要从 `design/changes/workspace-system-rewrite/frontend-stack-decision.json` 复活 React Aria 选型**。记录 2 中"React Aria 仅作局部兜底（仅在 Base UI 语义不足时使用）"的表述保留为一个理论上的例外路径，但截至本文档写作时，仓库中没有任何实际使用，也没有已知的、Base UI 无法覆盖而必须引入 React Aria 的具体场景。

### Material Web 的退场是一个尚未解决的阻塞项

记录 2 提出 Material Web "先保留、逐步退场"，但这个措辞掩盖了一个更硬的事实：Material Web 现在不只是一个可以单独替换的组件库，它的 `--md-sys-color-*` Material 3 token 体系是 `app/terminal.css` 的视觉权威来源，被引用超过 600 次；`app/globals.css` 顶部定义了完整的 `--md-sys-color-*` 与 `--term-*` token 集合。也就是说，只要这套 token 体系还没有被抽取成项目自有的、不依赖 Material Web 命名/语义的 token，`@material/web` 就无法被移除——移除它不是"换一个组件库"的问题，而是要先解决"谁定义颜色变量"的问题。

本文档在此把这一点记录为一个**尚未解决的阻塞项**，而不是提出解决方案或时间表：

> **阻塞项**：`@material/web` 的移除依赖于把 `--md-sys-color-*` token 体系抽取为项目自有的 token 定义。在这一步完成之前，Material Web 的"逐步退场"没有可执行的下一步动作。本文档不在此提出抽取方案或排期，只记录约束本身。

### 已安装状态与声明状态的偏差（事实记录）

以下事实按现状记录，供后续任何决策参考：

- `@base-ui/react` 已安装（`^1.7.0`），仓库中仅在 `components/terminal/panel-container.tsx` 一个文件中被 import。
- `@material/web` 已安装（`^2.5.0`），仓库中仅在 `components/material-web-loader.tsx` 一个文件中被 import。
- `package.json` 的 `name` 字段仍是 `material-web-starter`，与项目实际名称、当前技术选型均不一致，是历史遗留命名。
- `app/globals.css` 顶部有 `@import 'react-grid-layout/css/styles.css'`，且 `react-grid-layout` 还被 `components/terminal/dashboard.tsx`、`components/terminal/terminal.tsx`、`components/terminal/workspace-migration.ts`（及其测试）、`lib/workspace-template-catalog.ts`（及其测试）、`lib/saved-views.ts` 等多处代码实际消费；这与 `design/changes/workspace-system-rewrite/design.md` 中"Reject `react-grid-layout` as the durable Workspace model"的既有裁决直接冲突——`react-grid-layout` 目前既是被拒绝的模型，又是正在运行的实现。这个冲突本身不在本文档中解决，仅作为事实记录，留给 FlexLayout 迁移工作去处理。

## Not decided here

本文档只解决"用哪个组件/表格/图表/布局库、以及三份旧记录如何被裁决"这一个问题。以下问题本文档不作出裁决，需要单独的变更文档：

- 渲染管线与 GPU 相关工作（例如 WebGPU 光栅化）不在本文档范围内，与 UI 组件库选型无关。
- Workspace 持久化 schema（工作区/面板状态如何存储、版本化）不在本文档范围内。
- FlexLayout 迁移的具体时间点不在本文档范围内；本文档只确认它是既定的后续方向，不排期、不设条件触发点。

## 参考

- `design/changes/workspace-system-rewrite/frontend-stack-decision.json`（记录 1，2026-08-24，历史存档，不再权威）
- `.scratch/frontend-design/component-library-research.md`（记录 2，2026-09-01，人工调研，裁决基础）
- `package.json`（记录 3，安装状态事实来源）
- `design/changes/workspace-system-rewrite/design.md`（第 88 行，`react-grid-layout` 拒绝裁决，与当前安装状态冲突）
- `app/globals.css`、`app/terminal.css`（Material 3 token 引用规模的事实来源）
