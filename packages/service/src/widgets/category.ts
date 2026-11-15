// SPDX-License-Identifier: AGPL-3.0-only
// widgets：扩展的前端代码部件（决策记录 0053，#2061）。装载层只登记「有哪些部件、入口文件的哈希」，
// 代码本身在浏览器的沙箱里跑（packages/widget-sdk）。这里的 schema 要与 widget-sdk 的 `widgetsSchema` 保持一致：
// 服务端用 zod 4、widget-sdk 用 zod 3，两边各写一份，widgets/category.test.ts 与 widget-sdk 的 manifest.test.ts 用同一组预期对着验。
import { z } from 'zod'
import type { PackCategory } from '../packs/types.ts'

/** 部件 id、入口文件的写法（同 widget-sdk 的 WIDGET_ID、WIDGET_ENTRY）。 */
const WIDGET_ID = /^[a-z][a-z0-9-]{0,47}$/
const WIDGET_ENTRY = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9_./-]{1,200}\.js$/

const schema = z
  .array(
    z
      .object({
        id: z.string().regex(WIDGET_ID),
        name: z.string().min(1).max(60),
        entry: z.string().regex(WIDGET_ENTRY),
        description: z.string().max(200).optional(),
      })
      .strict(),
  )
  .min(1)
  // 一个包最多 32 个部件：与 widget-sdk 一致，待定（#2061 测量票）。
  .max(32)
  .refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, 'duplicate widget id')

/** 登记进表里的一项：前端按 hash 拼资源地址（内容变了地址就变，缓存与 CSP 都按它走）。 */
export type WidgetItem = {
  id: string
  name: string
  description?: string
  /** 入口文件在包里的相对路径。 */
  entry: string
  /** 入口文件内容的 sha256（十六进制）。 */
  hash: string
  /** 包声明的联网域名：部件页的 connect-src 只开这些；空就是不能联网。 */
  network: readonly string[]
  pack: string
  version: string
}

export const widgetsCategory: PackCategory<z.infer<typeof schema>> = {
  name: 'widgets',
  schema,
  // 联网域名由包的 permissions.network 给（装载层已确认过），部件这一段自己不申请权限。
  async load(value, { pack, files }) {
    const items = []
    for (const { id, name, description, entry } of value) {
      // hash 会先 stat：入口不存在、超限、越界、符号链接指到包外都在这里拒绝。
      const hash = await files.hash(entry)
      const data: WidgetItem = {
        id,
        name,
        ...(description === undefined ? {} : { description }),
        entry,
        hash,
        network: pack.permissions.network,
        pack: pack.id,
        version: pack.version,
      }
      items.push({ id, data })
    }
    return { items }
  },
}
