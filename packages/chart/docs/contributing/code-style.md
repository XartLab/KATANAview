# 代码规范

- TypeScript strict；无分号、单引号；不跑全量格式化。
- 文件与目录名一律短横线小写（`price-scale.ts`），一个文件一个职责；单测跟源文件放在一起（`price-scale.test.ts`）。命名由 ls-lint 检查。
- 注释写「为什么」与出处（例：「照 OpenMarket 的 …，2026-10-06 读自其源码」），常数集中、带单位。
- 不保留兼容层与旧路径：接口改了直接改调用方。
- 用成熟的轮子降低复杂度（指标计算用 MIT 的 `@ixjb94/indicators`）；新依赖先确认现有依赖做不到。
- 提交信息：`feat: / fix: / docs: / test: / chore:` 前缀 + 中文主题，正文写改了什么、为什么。

## 文件放哪一层

先读 [架构总览](../architecture/overview.md) 的「往哪里加东西」。依赖方向由 dependency-cruiser 检查，规则清单见
[边界与不变量](../architecture/boundaries.md)。
