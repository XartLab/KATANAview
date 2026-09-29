# 任务：把 main 并进 GPU 渲染分支并解冲突

本分支 `cere-371-integrate` 从 `cere-371-gpu-rect-pipeline` 开出。目标是让这条线能干净落回 `main`。

## 现状

`cere-371-gpu-rect-pipeline` 领先 `main` 十七个提交，内容是 OFC 渲染管线的证据采集与结构改造：draw-call 普查、golden 快照口径收紧（六份 recorder 并成一份）、`DrawBackend` 抽象与 `Canvas2DBackend`、经 vgpu 的 `GpuBackend`、字形图集、帧时间与面板数扫描，以及最后一条结论性提交——GpuBackend 默认关闭，因为四面板即超出 PRD 帧预算。

同时 `main` 已经前进：合入了一整批 TSP A 股面板改造，以及若干 OFC 修复与性能提交。两边都动了 OFC 渲染层。

`git merge main` 会产生五处冲突，全部在渲染引擎内部：

- `packages/ofc/src/engine.ts`
- `packages/ofc/src/engine.golden.test.ts`
- `packages/ofc/src/paint.ts`
- `packages/ofc/src/render/layers.ts`
- `packages/ofc/src/render/panes.ts`

这些是真实的语义冲突：`main` 侧是针对旧结构的定点修复与性能优化，本分支侧是把绘制下沉到 `DrawBackend` 的结构改造。不是 import 顺序那种琐碎冲突。

## 要求

**先读懂两边各自在解决什么问题，再决定合并结果。** 逐处冲突判断：`main` 那侧的修复在新结构下是否仍然必要、是否已经被结构改造覆盖、还是必须以新形态重新表达。不要按"取一边"的方式草率解决，也不要为了让编译通过而丢掉任一侧的行为。

对每一处冲突，在最终回复里说明：两侧各自的意图、你的取舍、以及为什么这个取舍不丢行为。

`engine.golden.test.ts` 与它的快照要特别小心。本分支刚把快照口径收紧、六份 recorder 并成一份，`main` 侧可能带着按旧口径录制的期望值。合并后必须让 golden 测试在**新口径**下通过，而不是把口径退回去。如果某条 golden 期望值确实需要重录，说明重录的理由和重录前后差异的性质。

## 验收

- `git status --porcelain` 为空，合并已提交
- `npx tsc --noEmit` 退出码 0
- `npx vitest run` 全绿，给出通过与失败计数
- `npx next build` 成功
- `packages/ofc` 的 golden 测试在收紧后的新口径下通过

注意：本机 `rtk` 会改写 `next`、`tsc`、`vitest` 的调用并把输出压缩成一行摘要，掩盖真实报错。**用 `npx <bin>` 直接调用**，或者 `rtk proxy <cmd>`，否则看不到真实诊断和退出码。

## 边界

- 不改 TSP 相关代码（`lib/tsp-*`、`lib/data-management*`、`app/api/data-management/`、TSP 消费面板）。那批刚合并并验证过，本任务只是把它带进来。
- 不重新开启 GpuBackend。默认关闭是 `6c85f40` 的结论：四面板即超出 PRD 帧预算。保持关闭。
- 不做与合并无关的重构或性能优化。本任务只解决"两条线合成一条且不丢行为"。
- 编辑器可能在提交后自动格式化，把单引号改双引号、补分号。本仓风格是**无分号加单引号**，这类改动是风格回退，提交前用 `git checkout -- <file>` 丢弃。

## 交付

在本分支提交，提交信息用正常中文散文。完成后在最终回复里给出：五处冲突各自的取舍与理由、验收命令的实际输出与退出码、以及任何你认为需要人来拍板的地方。

工单：父票 CERE-359，相关 CERE-371 / CERE-352 / CERE-353。提交正文末行写 `Closes CERE-371`。
