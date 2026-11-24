// SPDX-License-Identifier: AGPL-3.0-only
// boards：看板 / 工作区模板（决策记录 0001），一份 JSON 文件一个。
// 只查外壳（name、layout.panes 是数组）；ConsoleWorkspace 的深校验在应用的 src/workspace（服务不能引应用），前端接入（#2058）导入时再校验。
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import type { PackCategory } from '../types.ts'
import { itemId, packPath, parseFile, readJson } from './shared.ts'

const schema = z
  .array(z.object({ id: itemId, file: packPath }).strict())
  .min(1)
  .max(LIMITS.boardEntries)

const board = z
  .object({
    name: z.string().min(1).max(LIMITS.name),
    layout: z.object({ panes: z.array(z.unknown()).min(1).max(LIMITS.boardPanes) }).passthrough(),
  })
  .passthrough()

export const boardsCategory: PackCategory<z.infer<typeof schema>> = {
  name: 'boards',
  schema,
  async load(value, { files }) {
    const items = []
    for (const { id, file } of value)
      items.push({ id, data: { id, template: parseFile(board, await readJson(files, file), file) } })
    return { items }
  },
}
