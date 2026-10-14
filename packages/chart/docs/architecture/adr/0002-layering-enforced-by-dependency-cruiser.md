# 0002 — 照 lightweight-charts 分层，依赖方向写成检查

**状态：** 已采纳 · **来源：** 2026-10-06，用户同意（拆分与命名见 `docs/decisions.md`）

## 背景

引擎最早是一个 929 行的 `chart.ts` 加一个 843 行的 `render.ts`，组装、动画、交互、公开接口、画法混在一起。往上加多序列、绘图、订单流时，
所有改动都会挤进这两个文件。约定写在文档里拦不住：一次顺手的 import 就把层重新缠在一起。

## 决定

- 照 lightweight-charts 的 model / renderers / gui / api 分成 `motion`、`model`（含 `studies`）、`render`、`primitives`、`view`、`api`、`data`，
  依赖只往下走。
- 依赖方向写成 dependency-cruiser 规则，`pnpm test` 先跑，违反即门禁红。规则清单见 [边界与不变量](../boundaries.md)。
- 新增一层或放宽一条规则，必须改规则文件，让改动在评审里看得见。

## 后果与取舍

- 加功能前先回答「属于哪一层」，答不上来说明设计没想清楚。
- 偶尔会被规则拦住、觉得别扭；那正是规则在教边界。
- dependency-cruiser 还不支持 TypeScript 7 的编译器接口，暂用 swc 解析（能分出 `import type`）。
  - 2026-10-14 修订（#281）：swc 的原生包在部分 Windows 机器上加载失败（缓存目录权限检查不过），dependency-cruiser 悄悄退回
    不认 TypeScript 的解析器，`import type` 被当成普通依赖。改用 TypeScript 编译器接口解析（`parser: 'tsc'`），只给
    dependency-cruiser 配一份 TypeScript 6；图表包单独成仓库时连这份配置一起搬。

## 不变量

**`model` 不依赖 `render`、`primitives`、`view`、`api`、`data`；`render` 只认可画层的接口类型；`view` 不依赖 `api`；包外只从出口引入；
没有运行时的循环依赖。以上由 dependency-cruiser 在门禁里检查。**
