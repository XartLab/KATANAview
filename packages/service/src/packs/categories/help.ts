// SPDX-License-Identifier: AGPL-3.0-only
// help：帮助文档（Markdown）。装载层只收文本；怎么渲染、是否过滤由前端决定（#2058）。
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import type { PackCategory } from '../types.ts'
import { itemId, packPath } from './shared.ts'

const schema = z
  .array(
    z
      .object({
        id: itemId,
        title: z.string().min(1).max(LIMITS.title),
        file: packPath.regex(/\.md$/, '帮助文档要是 .md 文件'),
      })
      .strict(),
  )
  .min(1)
  .max(LIMITS.helpEntries)

export const helpCategory: PackCategory<z.infer<typeof schema>> = {
  name: 'help',
  schema,
  async load(value, { files }) {
    const items = []
    for (const { id, title, file } of value)
      items.push({ id, data: { id, title, markdown: await files.readText(file) } })
    return { items }
  },
}
