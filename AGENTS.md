# KATANAview agent guidance

本文件只定义 KATANAview 的项目级约定；全局执行、安全与 OMX 规则由用户环境维护。

## Before work

0. **`crates/` 是冻结档案（ADR-0001 / 台账 D-012）：勿读、勿改、不得作为现状判断依据。**
   Web（Next/React）是唯一产品运行时。改动冻结档案会让 `docs/frozen-archive.test.ts` 变红，
   解冻必须走 ADR-0001 的六条条件，不得改测试或清单消红。
0.1 **先读 `docs/AI_NAVIGATION.md`** —— 子系统唯一入口表、加面板/加指标/加 lane 的文件清单、
   god file 的区段锚点、三条门禁命令。没有它就会去整读 4000 行的引擎或全仓 grep。
1. 读取 `CONTEXT.md`，使用其中的领域语言。
2. 涉及 UX、订单流或产品承诺时，读取 `docs/ux/README.md`、`docs/ux/UX_DECISION_LEDGER.md` 和 `docs/ux/ATAS_COMPATIBILITY_MATRIX.md`。
3. 以 `docs/DEVELOPMENT_PIPELINE.md` 作为大型改动的执行管线。
4. 仓库理解、架构扫描或高风险改动前运行 Code Intel Pipeline，按 `summary.md → hospital.md → understanding.md` 读取最新 artifact。
5. 产品级 change 读取 `docs/PRODUCTIZATION_READINESS.md`；多 Agent 或跨机器工作再读取 `docs/FLEET_COLLABORATION.md`。
6. 保持 ATAS / TradingView 成熟产品语义优先；复用现有轮子，只有 `docs/ux/RENDERING_DOCTRINE.md` 允许的能力才自研渲染。

## Agent skills

### Issue tracker

任务和规格的可变状态使用 Local Markdown，保存在 `.scratch/<feature>/`。详见 `docs/agents/issue-tracker.md`。

### Triage labels

使用 `needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。详见 `docs/agents/triage-labels.md`。

### Domain docs

采用 single-context：根目录 `CONTEXT.md` 与 `docs/adr/`。详见 `docs/agents/domain.md`。

## Delivery rules

- 当前 program 先兑现已确认的 ATAS / TradingView 承诺，再扩张新功能。
- Wayfinder 负责澄清大项目路线；路线明确后，每个可交付变更使用 OpenSpec OPSX。
- 新增或修改行为先补测试；至少运行相关测试和 `pnpm build`。
- **结构闸是棘轮**：`pnpm lint:structure`（= `code-intel sentrux check .`）以 `.sentrux/baseline.json`
  为准，god file 数 / 耦合分 / 环数只许持平或下降。新增 800 行以上的文件会让它变红——那是刻意的，
  不要靠 `gate_save` 把基线抬高来"修复"，抬基线只有在 principal 明确同意"接受这笔债"时才做。
- **层间边界门是 oxlint，不是 sentrux**：`.sentrux/rules.toml` 的 `[[boundaries]]` 在本构建只算 Rust crate 边，
  对 TS import 一律放行（已实测）。真门是 `oxlintrc.json` 的 `no-restricted-imports` overrides，由 `pnpm lint:code`
  （显式 `-c oxlintrc.json`）执行：`lib/**`、`app/api/**` 不得 import `components/**`；`packages/tv-chart/**` 不得
  import `app/**`、`components/**`；`*.test.*` 豁免。工作区形状从 `@/lib/workspace-model` 取。
- 订单流改动按 `docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md` 验收。
- 所有订单执行入口必须经过唯一 Execution Gateway；不得让面板、vendor adapter 或 mock broker 绕过全局交易锁和账户权威。
- 不得把 fixture、模拟交易账户、回放账户、实盘交易账户或交易锁混为同一模式。
- 模型输出只能作为带 provenance 的 hypothesis 或 review；未经人类接受，不得写成产品承诺或已确认决策。
- 跨机器派发固定 base SHA、owned paths、权限和验收；每个 worker 使用独立 worktree/branch 并返回验证回执。
- 不提交 TradingView 受许可限制的 vendor bundle。
- 代码风格是无分号 + 单引号。**不要跑 `pnpm format` 或 `vp fmt --write`**：本仓从未做过全量格式化，即使有 `vite.config.ts` 里的 `fmt` 契约兜住引号、分号与行宽，仍有约 300 个文件与 oxfmt 其余默认值不一致，跑一次就是数百文件的纯风格 diff。交付前用 `git diff` 确认没有单引号改双引号、补分号这类风格回退，有就 `git checkout -- <file>` 丢弃。

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
