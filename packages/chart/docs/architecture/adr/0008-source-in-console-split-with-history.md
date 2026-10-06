# 0008 — 源头在 Console，带历史拆到图表仓库

**状态：** 已采纳 · **来源：** 2026-10-06，用户确认单独开仓库；同步方式为 Claude 提议

## 背景

图表要单独开仓库给别人看、以后单独维护；但现在它跟 Console 的面板一起改最顺手。

## 决定

- 源头留在 KatanaConsole 的 `packages/chart`，用 `git subtree split` 带历史同步到 KatanaViewChart。
- 图表包自带配置、测试与依赖，单独克隆就能装依赖、跑单测、类型检查与浏览器测试。
- 图表仓库被直接提交过（例如改 README）时，先在 Console 里用 subtree 的 rejoin 方式合回 `packages/chart`，
  保证之后的拆分仍是快进推送，不强推。

## 后果与取舍

- 结构检查（命名、分层）暂时只在 Console 的门禁里跑：在图表包里单独放一份 pnpm 配置会让 pnpm 把它当成独立项目另装依赖。
- 等图表要对外或有人单独维护时，再把源头换到图表仓库，并把规则搬过去。

## 不变量

**图表仓库的 `main` 永远是 Console 里 `packages/chart` 历史的快进；不对图表仓库强推。**
