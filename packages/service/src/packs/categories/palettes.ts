// SPDX-License-Identifier: AGPL-3.0-only
// palettes：配色（token 集），一份 JSON 一套。值只许是颜色一类的短文本：含 url(、@import、分号、花括号的拒绝，
// 配色进页面的 CSS 变量，不能借它取外部资源（0037：扩展不带 CSS）。
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import type { PackCategory } from '../types.ts'
import { itemId, packPath, parseFile, readJson } from './shared.ts'

const schema = z
  .array(z.object({ id: itemId, file: packPath }).strict())
  .min(1)
  .max(LIMITS.paletteEntries)

const palette = z
  .object({
    name: z.string().min(1).max(LIMITS.name),
    mode: z.enum(['dark', 'light']),
    tokens: z
      .record(
        z
          .string()
          .max(LIMITS.tokenName)
          .regex(/^[A-Za-z0-9_.-]+$/, 'token 名只含字母、数字、点、下划线、短横线'),
        z
          .string()
          .min(1)
          .max(LIMITS.tokenValue)
          .refine((value) => !/url\s*\(|@import|[;{}]/i.test(value), '配色值不能含 url(、@import、分号与花括号'),
      )
      .refine(
        (tokens) => Object.keys(tokens).length > 0 && Object.keys(tokens).length <= LIMITS.paletteTokens,
        `token 数要在 1 到 ${LIMITS.paletteTokens} 之间`,
      ),
  })
  .strict()

export const palettesCategory: PackCategory<z.infer<typeof schema>> = {
  name: 'palettes',
  schema,
  async load(value, { files }) {
    const items = []
    for (const { id, file } of value)
      items.push({ id, data: { id, ...parseFile(palette, await readJson(files, file), file) } })
    return { items }
  },
}
