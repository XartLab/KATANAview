// SPDX-License-Identifier: AGPL-3.0-only
// i18n：语言包与功能介绍（.po，决策记录 0034）。语言只认 0034 的两种；文件里至少要有一条 msgid / msgstr。
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import { PackError, type PackCategory } from '../types.ts'
import { packPath } from './shared.ts'

export const PACK_LOCALES = ['zh-CN', 'en'] as const
const schema = z
  .array(z.object({ locale: z.enum(PACK_LOCALES), file: packPath.regex(/\.po$/, '语言包要是 .po 文件') }).strict())
  .min(1)
  .max(LIMITS.i18nEntries)

export const i18nCategory: PackCategory<z.infer<typeof schema>> = {
  name: 'i18n',
  schema,
  async load(value, { files }) {
    const items = []
    for (const { locale, file } of value) {
      const text = await files.readText(file)
      if (!/^msgid\s+"/m.test(text) || !/^msgstr\s+"/m.test(text))
        throw new PackError(`${file} 不像 .po 文件：找不到 msgid / msgstr`)
      items.push({ id: `${locale}:${file}`, data: { locale, file, text } })
    }
    return { items }
  },
}
