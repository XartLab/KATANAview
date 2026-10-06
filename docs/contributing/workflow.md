# 工作流程

## 先定规范，再写代码

1. **先查参考**：功能看 ATAS，交互与布局看 TradingView / OpenMarket，图表工程看 lightweight-charts / Vela。读、量、记出处，不抄代码。
2. **先对齐方向**：拿不准的先说清楚再动手，不一次出几版样机。
3. **先补测试**：改行为前先写测试，并确认功能关掉时测试会失败（见 [测试](testing.md)）。
4. **跑门禁**：`pnpm test`（含结构检查）、`pnpm typecheck`、`pnpm build`，动了图表再跑 `pnpm test:e2e`。
5. **同步文档**：改了行为、接口、规则，同一个提交里改 `docs/` 对应的页；架构上的决定加一条决策记录；用户确认的决定记进 `decisions.md`。
6. **记 CHANGELOG**：用户能感觉到的改动，在「Unreleased」下面记一条。

## 一次提交只做一件事

一个修复、一个功能、一次重构或一次文档改动。提交说明里要用「和」连起两件事，就拆开。

## 提交说明

`feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀 + 中文主题，正文写改了什么、为什么。

## 版本

语义化版本。1.0 之前公开接口还会变；破坏性的改动在 CHANGELOG 的 Changed 里标 **Breaking**。打版本时把「Unreleased」改成版本号与日期。

## 推送

- KatanaConsole：`git push origin main`。
- 图表仓库：源头在 `packages/chart`，用 `git subtree split --prefix=packages/chart -b chart-split` 拆出历史，
  `git push chart chart-split:main`。图表仓库被直接改过时，先用 subtree 的 rejoin 方式合回，保证是快进，不强推。
  详见图表的 [工作流程](../../packages/chart/docs/contributing/workflow.md)。
