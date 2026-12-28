# 代码规范

- TypeScript strict；无分号、单引号、行宽 120。格式交给 Oxfmt（配置在 `vite.config.ts` 的 `fmt`）：改完跑 `pnpm exec vp check --fix`，
  `pnpm test` 会查。Markdown、脚本生成的 `tokens.css`、`design/` 不格式化（原因写在配置旁边）；Markdown 照周围的写法。
- 代码检查（Oxlint，带类型信息，配置在 `vite.config.ts` 的 `lint`）有一条提示就不过。关掉的规则在配置旁边写了为什么；真要豁免一处，
  写 `// oxlint-disable-next-line <规则>`，上一行写为什么（用不上的豁免也会报）。
- React：由 props 推导的状态在渲染时调整（跟上一次的值比）或换 key 重来，不用 effect 去同步；effect 里要读最新值又不想因它重跑，
  用 `useEffectEvent`；不在渲染里写 ref、不在渲染里取时间（照 [React 文档](https://react.dev/learn/you-might-not-need-an-effect)）。
- 新增或修改行为先补测试。
- 注释写「为什么」与出处（例：「照 OpenMarket 的 …，2026-10-06 读自其源码」），常数集中、带单位。
- 不保留兼容层：接口、存档格式改了直接换，不写迁移、不留旧名字。
- 用成熟的轮子降低复杂度；加依赖前先确认现有依赖做不到，查文档和类型定义，不凭印象断定某个库没有某个能力。

## 文件命名（ls-lint + `scripts/check-components.mjs`）

- React 组件文件首字母大写，文件名等于它导出的组件名（`ChartBody.tsx` 导出 `ChartBody`），一个组件一个文件。
  紧密配套、只在一起用的小组件可以放在同一个文件（`PanelToolbar.tsx` 里的 `ToolButton`）。
- 其他文件与目录一律短横线小写（`settings-model.ts`、`split-tree.ts`）。
- 单测跟源文件放在一起：`settings-model.test.ts`、`Toggle.test.tsx`。
- 全仓都管（`.ls-lint.yml`，`pnpm lint:structure` 会跑）：`docs/`、`scripts/`（含子目录）、`.github/`、`public/`、各包根目录、`e2e/` 的文件和目录
  一律短横线小写；Python 脚本用 snake_case（`scripts/parity/verify.py`）。
- 例外是外部约定定死的名字，不改名：`README.md`、`CHANGELOG.md`、`AGENTS.md`、`CLAUDE.md`、`CONTRIBUTING.md`、`SECURITY.md`、`CODE_OF_CONDUCT.md`、`GLOSSARY.md`（图表包）、
  `THIRD_PARTY_NOTICES.md`、`LICENSE`、`NOTICE`；`.github/pull_request_template.md`；
  `.github/ISSUE_TEMPLATE/<n>.<name>.yml`；changie 的版本与片段文件名（`.changes/`）。`design/` 是设计稿存档，整个不管。
  例外的完整清单写在 `.ls-lint.yml` 顶部注释里，要加例外先改那里并写理由。

## 放在哪一层

先看 [架构总览](../architecture/overview.md)，依赖规则见 [边界与不变量](../architecture/boundaries.md)。
不确定放哪层，说明职责没想清楚，先想清楚再写。

## 外观

- 优先复用 KatanaUI 与组件卡。没有卡的操作基础件暂参考 OpenMarket 实测样式。应用适配放在 `src/ui/`，
  颜色用 `@katana-ui/tokens` 的 token，不写死颜色。组件和 token 的归属见 [0049 修订](../architecture/adr/0049-self-built-ui-framework.md)。
- 动效我们自己做（菜单从触发处轻升、对话框升起、弹簧滑移），不做「减少动态效果」，不跟系统的 `prefers-reduced-motion`。

## 界面文案

- 提示一句话说清「这是什么、选了会怎样」，不超过 120 字。口径、公式、阈值放 `docs/user/`，界面不展开。
- 不写来源（照 TradingView、ATAS）、issue 号、实现细节。出处写在代码注释里。
- 给 Agent 读的校验报错不受字数限制。`scripts/copy-guard.test.ts` 查这几条，超长的只许减不许增。
