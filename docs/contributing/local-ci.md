# 本地 CI：门禁以本机为准

2026-12-14 用户定：不等托管或自建 runner 的 CI，门禁在本机跑，结果贴进 PR。CI 排队、红灯不拦合并；本机门禁没过才拦。

## 跑什么

和 [门禁](../../AGENTS.md#门禁) 同一套，不另立标准：

| 场景 | 命令 |
| --- | --- |
| 边改边跑 | `pnpm test:quick` |
| 每个 PR 推送前 | `pnpm test:quick`、`pnpm typecheck` |
| 一批 PR 合并前 | `pnpm merge:batch <PR号...>`（在合出来的结果上跑一次全套，红了自己二分） |
| 本机并行检查 | `pnpm gate` 包含与快检、全量相同的 `lint:structure`，不含全部单测和生产构建 |
| 全套 | `pnpm test && pnpm typecheck && pnpm build && pnpm lint:first-screen`，涉及界面、图表、启动或连接时加跑对应的浏览器测试 |
| 只改文案 | `pnpm lint:docs` / `pnpm lint:i18n` |

## PR 里贴的回执

每个合进 main 的 PR 有且只有一条回执评论，之后是编辑，不追加：

```
本机门禁 · <commit SHA> · <日期>
跑了：test:quick / typecheck / build / e2e（写实际跑的）
结果：通过 / 未过（列出哪项、为什么不挡合并）
机器：<几核，用时>
```

没有这条回执的 PR，不合。CI 恰好是绿的，也在回执里写一句，但不代替回执。

## CI 还在的作用

- DCO 与密钥扫描继续由仓库变量指的 runner 跑（`RUNS_ON_LIGHT`、`RUNS_ON`），它们很轻。
- 重的作业（门禁、浏览器分片）有 runner 就跑，当参考，不当闸。
- 想看 CI 健康度用 `pnpm ci:health`；红灯先量后修，见 [CI runner](ci-runner.md)。

## PR 与票的评论规范

- 一个 PR 一条回执评论，改它而不是再发一条。
- 诊断、复盘写在票里，PR 里只放结论和票号。
- 关闭或合并别的 PR 时注明去向：合在哪个提交、被哪个 PR 取代。
- 机器人和定时任务的评论同样遵守：重复的旧评论由发它的任务自己删，不留着堆。

## 合并前的两条补充

- **锁文件会各自绿、合起来坏。** 改 `pnpm-lock.yaml` 或 `pnpm-workspace.yaml` 的 PR（依赖机器人的更新、升版本）不单独合，进批合；批合完在合出来的结果上跑 `pnpm install --frozen-lockfile`。来由：2026-12-14 #2608 的门禁在旧基线上是绿的，合进 main 后装依赖直接报 `ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY`，用 #2838 还原。
- **一口气合很多个，合完立刻验。** 每合几个，在最新 main 上跑 `pnpm install --frozen-lockfile` 和 `vp check`；合并过程中 `mergeable_state` 会变，先等它不是 `unknown` 再合。
