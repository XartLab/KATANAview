// SPDX-License-Identifier: AGPL-3.0-only
// tools：分析工具定义（AnalysisDefinition，决策记录 0011 / 0039），一个工具一份 JSON 文件。
// 这里只查外壳形状（title、components 里每项有 id 与 component、dataModel 是对象）：AnalysisDefinition 的类型与深校验
// （组件名、数只来自平台函数、不含网址）在应用的 src/analysis/definition.ts，服务不能引应用（依赖规则 service-standalone），
// 所以前端接入（#2058）拿到定义后必须再过一遍 checkDefinition，过不了的不进目录。
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import type { PackCategory } from '../types.ts'
import { itemId, packPath, parseFile, readJson } from './shared.ts'

const schema = z
  .array(z.object({ id: itemId, file: packPath }).strict())
  .min(1)
  .max(LIMITS.toolEntries)

const definition = z
  .object({
    title: z.string().min(1).max(LIMITS.title),
    components: z
      .array(z.object({ id: z.string().min(1), component: z.string().min(1) }).passthrough())
      .min(1)
      .max(LIMITS.toolComponents),
    dataModel: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

export const toolsCategory: PackCategory<z.infer<typeof schema>> = {
  name: 'tools',
  schema,
  async load(value, { files }) {
    const items = []
    for (const { id, file } of value)
      items.push({ id, data: { id, definition: parseFile(definition, await readJson(files, file), file) } })
    return { items }
  },
}
