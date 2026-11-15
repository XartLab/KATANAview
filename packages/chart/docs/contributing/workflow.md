# 工作流程

## 用 issue 和 PR 干活

开发的每件事先在 KatanaConsole 开 issue（目标、参考出处、要定的决定、验收标准），每个改动走 PR（`Closes #N`、CI 全绿、squash 合并）。
上下文都留在 issue 和 PR 里，下次接手先读它们。细则见 KatanaConsole 的 `docs/contributing/workflow.md`。

## 一次提交只做一件事

一个修复、一个功能、一次重构或一次文档改动。提交说明里要用「和」连起两件事，就拆开。

## 先定规范，再写代码

1. 先查参考项目（TradingView / lightweight-charts / Vela / OpenMarket / ATAS）怎么做：商业产品只读、量、记出处，不抄代码；许可证兼容的开源项目（如 lightweight-charts，Apache-2.0）可以照搬实现，文件头写出处，做法见 Console 的 [工作流程](../../../../docs/contributing/workflow.md)。
2. 改行为前先补测试，并确认测试在功能关掉时会失败（见 [测试](testing.md)）。
3. 改完跑门禁：`bun run test`、`bun run typecheck`、`pnpm e2e`（在 Console 根目录还有 `bun run build`）。
4. 同步文档：改了公开接口、选项、默认值、画法或手感参数，同一个提交里改 `docs/` 对应的页；改了架构决定，加一条决策记录。
5. 用户能感觉到的改动，在 KatanaConsole 根目录用 `bun run changelog:new` 记一条 CHANGELOG 片段（项目选 `chart`；CHANGELOG 发版时生成，不手改）。

## 提交说明

`feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀 + 中文主题，正文写改了什么、为什么。

```text
fix: 实时 K 线补间后现价标签颜色跟上最新一根

1 秒周期补间时，标签颜色按插值的那根算，涨跌翻转时会闪一下。改成按真实的最新一根算。
```

## 跟图表仓库同步

源头在 KatanaConsole 的 `packages/chart`（见 [0008](../architecture/adr/0008-source-in-console-split-with-history.md)）：

```bash
git subtree split --prefix=packages/chart -b chart-split
git push chart chart-split:main
```

推之前确认图表仓库的 `main` 是 `chart-split` 的祖先；不是（有人直接改了图表仓库），先用 subtree 的 rejoin 方式合回 Console，
不强推。
