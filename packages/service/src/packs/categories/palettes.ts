// SPDX-License-Identifier: AGPL-3.0-only
// palettes：配色（token 集），一份 JSON 一套。值是白名单：只认颜色（十六进制、颜色关键字、rgb/hsl/hwb/lab/lch/oklab/oklch 函数，
// 函数里只许数字、百分号、单位字母、逗号、斜杠），别的一律拒（含 image-set(、url(、引号、var()）。
// 配色进页面的 CSS 变量，黑名单拦不住 image-set 这类取外部资源的写法（0037：扩展不带 CSS，#2087 审阅 1）。前端 styles/appearance.ts 有同一份判断。
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import type { PackCategory } from '../types.ts'
import { itemId, packPath, parseFile, readJson } from './shared.ts'

const schema = z
  .array(z.object({ id: itemId, file: packPath }).strict())
  .min(1)
  .max(LIMITS.paletteEntries)

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const KEYWORD = /^[a-z]{3,30}$/i
const FUNCTION = /^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(\s*[0-9a-z.%+\-\s,/]*\)$/i
/** 颜色白名单：函数里没有括号、引号、冒号，所以写不出 image-set(、url(、var()。 */
export const isSafeColor = (value: string): boolean =>
  HEX.test(value) || KEYWORD.test(value) || (FUNCTION.test(value) && value.length <= 80)

const palette = z
  .object({
    name: z.string().min(1).max(LIMITS.name),
    mode: z.enum(['dark', 'light']),
    tokens: z
      .record(
        z
          .string()
          .max(LIMITS.tokenName)
          .regex(/^[a-z][a-z0-9-]*$/, 'token 名只含小写字母、数字、短横线，字母开头'),
        z
          .string()
          .min(1)
          .max(LIMITS.tokenValue)
          .refine(isSafeColor, '配色值只能是颜色：十六进制、颜色关键字或 rgb()/hsl()/oklch() 等颜色函数'),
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
