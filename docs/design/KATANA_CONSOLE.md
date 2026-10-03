# KATANA Console（设计系统提案）与现行文档的关系

> 状态：**proposal / needs-human-decision**。来源：2026-10-03 claude.ai 会话（artifact「KATANA Console」Version 36）。本页只做索引与冲突清单；凡与 `DESIGN.md`、`../ux/RENDERING_DOCTRINE.md`、`../architecture/TRADING_PLATFORM_WHEELS.md` 不一致的条目，未经人裁定并记入 `../ux/UX_DECISION_LEDGER.md` 前，不构成产品承诺。

## 在哪里

源文件在 `design/katana-console/`（markdownlint 忽略该目录）：

- `project/`：设计系统本体（27 页文档、`tokens.json`、105 张组件卡）
- `project/spec.md`、`project/tools.md`：规格层——系统边界、数据契约、公共状态、12 个 MVP 工具的验收表与 Agent Artifact、组件库补全进度
- `project/atas.md`、`project/coverage.md`：ATAS X 218 项覆盖矩阵（目标范围），与 `../ux/ATAS_COMPATIBILITY_MATRIX.md`（现有代码状态）并读
- `prototypes/`：`@katana/chart` 自研图表引擎样机、Footprint 实装、像素基地、四层联动样机
- `research/`：两份调研报告、ATAS 能力重分类清单、外部规格包原稿、Vela 评估记录

目录说明见 `design/katana-console/README.md`。

## 与现行文档的冲突（待裁定）

| # | 条目 | 现行文档 | KATANA Console 提案 | 需要谁定 |
|---|---|---|---|---|
| 1 | K 线主图引擎 | `RENDERING_DOCTRINE.md` Level 1「有轮子不自研」：lightweight-charts 经 `ChartEngineAdapter`；README 另有 TradingView Charting Library 封装 `@katana/terminal` | 自研 `@katana/chart`（序号轴、多 pane、六种样式、绘图、回放画面；Footprint / DOM / Heatmap 共用一个坐标系）；lightweight-charts / Vela / TV Charting Library 均不引入，无署名 | 产品负责人；裁定后改 `RENDERING_DOCTRINE.md` 或改提案 |
| 2 | 布局内核 | `react-grid-layout`（可拖拽网格） | 外壳 split 树 + 面板交换，禁 docking 库（`project/wheels.md` §8） | 同上 |
| 3 | 交互基元与组件库 | Material Web 2 | Base UI（无样式基元）+ 自有皮肤；禁整套组件库 | 同上 |
| 4 | 视觉方向 | `DESIGN.md`「Dense Evidence Cockpit」 | 「工业控制台材质 + Apple 式物理交互」：点阵 / LCD / LED / 弹簧手感；两者的证据语言（Facts / Hypotheses / Forecasts / Plans / Outcomes、PAPER / REPLAY / FIXTURE 永久标）一致，材质与手感不同 | 同上 |
| 5 | 指标脚本 | — | 指标全部在 Katana / 本机引擎算，前端只画；PineTS（AGPL）仅作后端候选，许可证未定前只参考 | 许可证决定 |
| 6 | 因子公式编辑器 | — | 规格包要求应用内编辑器；`project/research.md` 定「代码在仓库，前端无脚本编辑器」 | `project/spec.md` §0 冲突 1 |
| 7 | 回放 | — | 后端统一虚拟时钟，回放流与 live 同一消息类型，前端不写第二套组件 | 与 `TRADING_SERVER_FOUNDATION.md` 对齐 |

一致、可直接沿用的部分：Evidence / PAPER 安全边界；fixture 不冒充 live；Submit ≠ Accepted ≠ Fill；所有写命令经唯一 Execution Gateway；ATAS / TradingView 成熟语义优先（提案把 ATAS X 218 项整理成了目标范围表）。

## 怎么用这份提案

1. 先裁定上表 1–4（它们决定代码往哪边走），记入 `../ux/UX_DECISION_LEDGER.md`。
2. 裁定后，`project/tools.md` 的 MVP 表 + `project/engineering.md` 的四层 DoD 可作为逐工具施工与验收的输入；每个工具最后交 `tools.md` §15 的 PASS / FAIL / BLOCKED 表。
3. 未裁定前，`design/katana-console/` 只读，不改业务代码。
