// SPDX-License-Identifier: AGPL-3.0-only
// widgets：扩展的前端代码部件（决策记录 0053，#2061）。装载层只登记「有哪些部件、入口文件的哈希」，
// 代码本身在浏览器的沙箱里跑（packages/widget-sdk）。清单的写法只有一份，在 widget-sdk 的 manifest.ts（zod 4 写法，服务端直接用）。
import { widgetsSchema, type WidgetListing } from '@katana/widget-sdk'
import type { z } from 'zod'
import type { PackCategory } from '../packs/types.ts'

export type WidgetItem = WidgetListing

export const widgetsCategory: PackCategory<z.infer<typeof widgetsSchema>> = {
  name: 'widgets',
  schema: widgetsSchema as unknown as z.ZodType<z.infer<typeof widgetsSchema>>,
  // 联网域名由包的 permissions.network 给（装载层已确认过），部件这一段自己不申请权限。
  async load(value, { pack, files }) {
    const items = []
    for (const { id, name, description, entry } of value) {
      // hash 会先 stat：入口不存在、超限、越界、符号链接指到包外都在这里拒绝。
      const hash = await files.hash(entry)
      const data: WidgetItem = {
        pack: pack.id,
        id,
        name,
        ...(description === undefined ? {} : { description }),
        entry,
        hash,
        network: [...pack.permissions.network],
        version: pack.version,
      }
      items.push({ id, data })
    }
    return { items }
  },
}
