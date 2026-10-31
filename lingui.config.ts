// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from '@lingui/cli'
import { formatter } from '@lingui/format-po'

// 国际化（#382，决策记录 0034）：源语言是简体中文，文案就写在代码里（`t`、`<Trans>`），id 由源文生成；
// `pnpm i18n:extract` 把它们抽进 src/i18n/locales 的 PO 目录，`pnpm lint:i18n` 查目录与源码同步、英文不缺译。
export default defineConfig({
  sourceLocale: 'zh-CN',
  locales: ['zh-CN', 'en'],
  catalogs: [
    {
      path: '<rootDir>/src/i18n/locales/{locale}',
      // 包（不引 Lingui 运行时）里给用户看的文字是带 i18n 注释的消息描述符，抽取器照样抽（docs/contributing/i18n.md「包里的文案」）。
      include: [
        '<rootDir>/src',
        ...['alerts', 'ledger', 'execution', 'market', 'service'].map((name) => `<rootDir>/packages/${name}/src`),
      ],
      exclude: ['**/*.test.ts', '**/*.test.tsx'],
    },
  ],
  format: formatter({ lineNumbers: false }),
})
