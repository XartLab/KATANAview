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
      include: ['<rootDir>/src'],
      exclude: ['**/*.test.ts', '**/*.test.tsx'],
    },
  ],
  format: formatter({ lineNumbers: false }),
})
