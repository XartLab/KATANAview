// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from '@lingui/cli'
import { formatter } from '@lingui/format-po'

// 国际化（#382，决策记录 0034）：源语言是简体中文，文案就写在代码里（`t`、`<Trans>`），id 由源文生成；
// `pnpm i18n:extract` 把它们抽进 PO 目录，`pnpm lint:i18n` 查目录与源码同步；除连接、启停、风控那条路（scripts/check-i18n-catalogs.mjs）外，英文缺译不进门禁，缺的显示中文源文（2026-11-14 用户定：先做中文），`pnpm i18n:missing` 列出缺哪些。
// 目录按面板拆（#1320）：每个 src/panels/<面板>/ 一份（locales/ 在它自己下面），其余在 src/i18n/locales。
// 这样改一个面板文案的 PR 只碰它自己的 .po，不再都挤在同一份大文件里冲突。出处：Lingui 文档「catalogs」一节的 {name} 占位符，
// 2026-11-01 读自 @lingui/conf 6.9.0 的 catalog 配置与本票。运行时把这些目录合成内置层，见 src/i18n/i18n.ts。
const TESTS = ['**/*.test.ts', '**/*.test.tsx']

// 目录排序：照 Lingui 默认的 orderBy 'message'（先文案、再上下文，en-US 排序规则；@lingui/cli 6.11.0 的 api/catalog.js），
// 再按 id 定次序。默认的两条相同时保留提取顺序，而提取顺序随系统的文件遍历变：显式 id 与生成 id 同一句文案
// （如 `indicator.placement.pane.title` 与「副图」）在 Windows 与 Linux 上排得不一样，本机 `lingui check sync` 就红（#1878）。
type OrderByFn = Extract<NonNullable<Parameters<typeof defineConfig>[0]['orderBy']>, (...args: never[]) => number>
const collator = new Intl.Collator('en-US')
const orderBy: OrderByFn = (a, b) =>
  collator.compare(a.entry.message ?? '', b.entry.message ?? '') ||
  collator.compare(a.entry.context ?? '', b.entry.context ?? '') ||
  collator.compare(a.messageId, b.messageId)

export default defineConfig({
  sourceLocale: 'zh-CN',
  orderBy,
  locales: ['zh-CN', 'en'],
  catalogs: [
    {
      path: '<rootDir>/src/panels/{name}/locales/{locale}',
      include: ['<rootDir>/src/panels/{name}/'],
      exclude: TESTS,
    },
    {
      path: '<rootDir>/src/i18n/locales/{locale}',
      // 包（不引 Lingui 运行时）里给用户看的文字是带 i18n 注释的消息描述符，抽取器照样抽（docs/contributing/i18n.md「包里的文案」）。
      include: [
        '<rootDir>/src',
        ...['alerts', 'ledger', 'execution', 'market', 'service', 'desktop'].map(
          (name) => `<rootDir>/packages/${name}/src`,
        ),
      ],
      // 面板目录里的归上一项；src/panels/ 顶层的文件（catalog.ts 等）不属于任何一个面板，留在这一份。
      exclude: [...TESTS, '<rootDir>/src/panels/*/**'],
    },
  ],
  format: formatter({ lineNumbers: false }),
})
