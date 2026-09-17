# ADR-0001：冻结 Rust/GPUI 内核，Web 为唯一运行时

- **状态**：**已接受**（principal 2026-09-17 接受，并要求从严执行）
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

## Follow-through（已于 2026-09-17 全部执行）

- [x] `docs/ux/UX_DECISION_LEDGER.md` 追加 D-012，指向本 ADR
- [x] `AGENTS.md` 与 `docs/AI_NAVIGATION.md` 写死「`crates/` 是冻结档案，勿读勿改」
- [x] `openspec/changes/migrate-next-to-gpui-rust-kernel` 移入 `openspec/changes/archive/`
- [ ] ~~把 7 个 Rust god file 移出结构闸统计口径~~ —— **做不到，已放弃**。实测 sentrux 的
      `pollution_exclusions` 不影响 god file 统计（加 `crates` 后仍是 28），工具当前没有
      「把某目录移出坏味道口径」的配置键。误导性的改动已回滚。**后果**：结构闸的 28 个 god file
      里有 7 个是冻结代码，坏味道预算被它们占着但永远不会被还。这是已知缺口，不掩盖；
      真正阻止改动冻结档案的是下一条的 sha256 闸，不是结构闸
- [x] `docs/frozen-archive.test.ts` + `0001-frozen-archive-manifest.json` 上闸，并实测能变红
- [x] `docs/ai-navigation.test.ts` 增断言：地图必须含冻结声明，且 `crates/` 不出现在入口表内

## 冻结的执行闸（不只是文档）

只写进文档的冻结会被下一个 agent 忽略——它看不到裁定过程，只看到一堆看起来能改的代码。
因此冻结带牙：

- `docs/adr/0001-frozen-archive-manifest.json` 记录 **34 个冻结文件**（`crates/**`、`Cargo.toml`、
  `Cargo.lock`，共 830,838 字节）的 sha256
- `docs/frozen-archive.test.ts` 逐个校验：**增、删、改任意一个文件都会让全量测试变红**，
  失败信息直接指回本 ADR 的解冻条件
- 已实测该闸能变红：给 `crates/katana-theme/src/lib.rs` 追加一行注释 → 1 failed；回滚 → 36 passed

这不是「不许碰」的道德要求，是「碰了会被发现」的机制。解冻是合法动作，但必须走下面的流程，
**不能靠某次提交顺手改掉**。

## 解冻条件（从严，principal 2026-09-17 要求）

以下 **六条全部满足**才允许解冻，且必须以**新 ADR** 记录；本 ADR 不接受"局部例外"或"临时解冻"：

1. principal 明确立项，并给出原生端要解决的、Web 侧**已证明**做不到的具体问题——
   「性能可能更好」不算，要有 Web 侧实测数字证明触到上限
2. `cargo check` 与 `cargo test` 进入 `pnpm lint` 同级门禁，且**先证明能变红**再算数
3. 与当时有效的全部产品裁定（D-010 TV 对齐、OpenAlice 内置、OFC GPU 路线等）做显式冲突审查，
   冲突项逐条给出处置
4. 解冻范围**按文件列举**写进新 ADR，不接受「解冻 `crates/`」这种整目录措辞
5. 解冻同时更新 `docs/adr/0001-frozen-archive-manifest.json`，并在提交里记录移出冻结的文件清单
6. 结构闸口径复核：冻结期间这些文件**并未**被移出 god file 统计（工具不支持，见 Follow-through），
   所以解冻不需要"重新计入"；但必须复核解冻后的 god file 数不因解冻而恶化

**任何一条不满足，`docs/frozen-archive.test.ts` 变红即视为违规**，不得通过修改测试或清单来消红。

## Evidence

本 ADR 的所有数字均可用以下命令复算（2026-09-17 实测）：

```bash
git ls-files 'crates/**/*.rs' | xargs wc -l          # 19551 total / 20 files
git log --since=90.days --oneline -- crates | wc -l  # 7
git log --since=90.days --oneline -- components lib app packages | wc -l  # 306
grep -c '\- \[ \]' openspec/changes/migrate-next-to-gpui-rust-kernel/tasks.md  # 71
grep -c '\- \[x\]' openspec/changes/migrate-next-to-gpui-rust-kernel/tasks.md  # 0
```
