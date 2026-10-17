# 0023 — 包发布到 npm 的范围、构建与解析方式，图表包从 Console 单向同步到 KatanaViewChart

**状态：** 已采纳 · **来源：** #373，2026-10-17；KatanaViewChart 保留作对外主页、源码头、npm 作用域由用户确认，其余由 Claude 调研后提议、主会话同意（见 [decisions.md](../../decisions.md)）

## 背景

仓库要开源，包要整理成业内规范。四个包原来都是 `private`，`exports` 直接指向 `src/*.ts`，没有构建产物，字段也不全。
图表包另外带历史拆到 KatanaViewChart（[图表的 0008](../../../packages/chart/docs/architecture/adr/0008-source-in-console-split-with-history.md)），该记录写的是「等图表要对外时再把源头换过去」。
调研了 TanStack、Vite、lightweight-charts、Changesets、SvelteKit、Zod、Grafana、Nextcloud 的做法，细节与出处见 [包规范](../../contributing/packages.md)。

## 决定

- 发布 `@katanaview/chart`、`@katanaview/market`；`@katanaview/service`、`@katanaview/desktop` 与根应用保持 `private`。
- 构建用 Vite+ 的 `vp pack`，只出 ESM 加 `.d.ts`。仓库里 `exports` 仍指向 `src`，`publishConfig.exports` 写发布时的 `dist`；包只用 pnpm 打包与发布。
- 对 `pnpm pack` 出的 tarball 跑 `publint --strict` 与 `attw --profile esm-only`，进 `pnpm test` 与 CI。
- 版本与发布用 Changesets，CI 里走 npm 可信发布。
- 图表包的真源仍在 Console，KatanaViewChart 是对外主页，只收 Console 的 `git subtree split` 快进推送；外部 PR 在 Console 里带作者信息应用，使用者的 issue 开在 KatanaViewChart。
- 每个源码文件一行 `SPDX-License-Identifier: AGPL-3.0-only`，脚本检查。

## 后果与取舍

- 仓库内的工具链不用为解析发布产物改配置；代价是发布物与仓库里的 `package.json` 不同，所以检查必须对打好的 tarball 跑。
- 图表包的 `repository` 指向 KatanaViewChart，npm 的可信发布与 provenance 很可能要求发布工作流也在那个仓库里跑，会让 chart 的发布与 market 的发布分在两个仓库；第 4 项先验证再定。
- 单向同步让 KatanaViewChart 上的外部 PR 不能直接点合并，贡献者体验差一些；换来的是不分叉，不强推。
- 约 840 个源码文件多一行头，批量加头的提交从 blame 里去掉。

## 不变量

**KatanaViewChart 的 `main` 永远是 Console 里 `packages/chart` 历史的快进；发布的包都带 `LICENSE` / `NOTICE`，`pnpm pack` 出来的 tarball 过 publint 与 attw。**
