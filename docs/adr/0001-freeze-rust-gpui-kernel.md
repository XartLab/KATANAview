# ADR-0001：冻结 Rust/GPUI 内核，Web 为唯一运行时

- **状态**：草案（待 principal 接受）
- **日期**：2026-09-17
- **裁定人**：用户（选项 A）
- **相关**：`openspec/changes/migrate-next-to-gpui-rust-kernel`、`docs/ux/UX_DECISION_LEDGER.md` D-010、
  `docs/AI_NAVIGATION.md`、`.sentrux/baseline.json`

## Context

仓内同时存在两套终端实现，且**三处声明互相矛盾**：

| 载体 | 主张 | 状态 |
|---|---|---|
| `openspec/changes/migrate-next-to-gpui-rust-kernel/proposal.md` | 「最终主客户端不再依赖 Next/React 作为主运行时」，Web 仅作隔离 WebView 兼容边界 | 任务 **0/71 完成** |
| `docs/ux/UX_DECISION_LEDGER.md` D-010（2026-09-11） | 前端以 TradingView 图表页为功能与手感对齐目标（Web 侧） | 已裁定 |
| 项目记忆 `ofc-gpu-pipeline-ruling`（2026-09-05） | Web-first + OFC 光栅上 GPU | 已裁定 |

台账里关于 gpui/rust 的条目为 **0 条**——运行时归属从未被裁定过，而 19,551 行 Rust 代码已经在仓里。

### 实测对照（2026-09-17）

| 维度 | Web（Next/React） | Rust/GPUI（`crates/`） |
|---|---|---|
| 代码量 | 317 个非测试源文件 | 19,551 行 / 20 个 `.rs` |
| 近 30 天提交 | 178 | 7 |
| 近 90 天提交 | 306 | 7（全部集中在 2026-08-24 至 09-08，之后静默） |
| 面板覆盖 | `PANEL_SPECS` 64 条 | `render_*` 28 个 |
| 测试 | 3698 条 / 14s，进 `pnpm lint` 与门禁 | 67 个 `#[test]`，**无任何脚本触发** |
| 构建接线 | `pnpm build` / `dev` / `test` | 独立 Cargo workspace，JS 侧零引用 |
| 结构闸 god file 占比 | 21 / 28 | 7 / 28（最大 `katana-domain/src/lib.rs` 3656 行） |

### 为什么这是「看懂」的头号卡点

不是文件大——是**读懂了也不知道算不算数**。agent 完全可能正确读懂并修改
`crates/katana-panels/src/orderflow_panels.rs`（1744 行），而那段代码近三个月不会被任何人运行。
文件大只是慢，语义不唯一是白干。

可验证推论：Rust 侧 67 个测试**永远不会红**（没有执行入口），该实现连"能不能编过"都无人监控——
最后一次提交的标题本身就是「Rust workspace 之前编不过」。

## Decision

**Web（Next/React）是 KATANAview 唯一的产品运行时。`crates/` 转为冻结档案。**

1. `crates/` 及 `Cargo.toml` / `Cargo.lock` **保留在仓内**（保存已投入的 19,551 行），但标记为
   **冻结档案：勿读、勿改、不作为任何现状判断的依据**。
2. `openspec/changes/migrate-next-to-gpui-rust-kernel` 归档，不再作为待办来源。
3. 所有产品裁定、对齐目标与门禁**只落在 Web 侧**。
4. 需要原生桌面端时，**从冻结档案重启一条新线并重新立项**，而不是恢复半活状态。

## Consequences

**接受的代价**

- 放弃 19,551 行 Rust 的短期价值；将来做原生端要重新起势。
- 冻结档案仍占仓库体积与 clone 时间。

**换来的**

- 语义唯一：agent 读到的每一处实现都是活的，「看懂」的结论可信。
- 门禁诚实：结构闸的坏味道预算不再被 7 个永不执行的 Rust god file 占用。
- 不必为一个停更三周的实现付双运行时维护税（双份门禁、每条裁定都要问落在哪侧）。

**明确不做的**

- 不删除 `crates/`（删除不可逆，且档案本身有价值）。
- 不把 `cargo check` / `cargo test` 接进 CI——冻结档案不需要门禁；若将来解冻，接门禁是解冻的前置条件而非事后补救。

## Follow-through（本 ADR 被接受后执行）

- [ ] `docs/ux/UX_DECISION_LEDGER.md` 追加裁定条目，指向本 ADR
- [ ] `AGENTS.md` 与 `docs/AI_NAVIGATION.md` 写死「`crates/` 是冻结档案，勿读勿改」
- [ ] `openspec/changes/migrate-next-to-gpui-rust-kernel` 移入 `openspec/changes/archive/`
- [ ] `.sentrux/baseline.json` 把 7 个 Rust god file 移出统计口径（冻结代码不占坏味道预算），
      并在同一提交里记录移出前后的数字
- [ ] `docs/ai-navigation.test.ts` 增断言：地图中出现「冻结档案」声明，且 `crates/` 不出现在
      「子系统唯一入口」表内

## 解冻条件（写死，避免悄悄复活）

同时满足才允许解冻，且需新的 ADR：

1. principal 明确立项，并给出原生端要解决的、Web 侧**已证明**做不到的具体问题
2. `cargo check` 与 `cargo test` 进入 `pnpm lint` 同级门禁
3. 与当时有效的产品裁定（TV 对齐、OpenAlice 内置等）做一次显式冲突审查

## Evidence

本 ADR 的所有数字均可用以下命令复算（2026-09-17 实测）：

```bash
git ls-files 'crates/**/*.rs' | xargs wc -l          # 19551 total / 20 files
git log --since=90.days --oneline -- crates | wc -l  # 7
git log --since=90.days --oneline -- components lib app packages | wc -l  # 306
grep -c '\- \[ \]' openspec/changes/migrate-next-to-gpui-rust-kernel/tasks.md  # 71
grep -c '\- \[x\]' openspec/changes/migrate-next-to-gpui-rust-kernel/tasks.md  # 0
```
