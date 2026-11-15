// SPDX-License-Identifier: MIT
import { z } from 'zod'

// 清单里的 contributes.widgets（规格 #2056 第 10 条）：代码部件是扩展包里唯一能带 JS 的一类。
// 清单类别的形状是「类别 = schema + load(登记项, ctx) 返回撤销函数」（规格 #2056 实现决定第 2、5 条，与 M1 装载层对上后只改 ctx 的来源）。

/** 能联网的域名：只认小写主机名（不带协议、端口、路径、通配），拼进 CSP 的 connect-src 前先过这道，防止往指令里塞分号与空格。 */
export const NETWORK_HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export const networkSchema = z
  .array(z.string().regex(NETWORK_HOST, 'lowercase hostnames only, e.g. api.example.com'))
  .max(20)

/** 部件 id 与扩展 id：小写字母开头，字母数字与短横线。 */
export const WIDGET_ID = /^[a-z][a-z0-9-]{0,47}$/
/** 入口文件：扩展目录里的相对路径，只许 .js，不许绝对路径与 ..。 */
export const WIDGET_ENTRY = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9_./-]{1,200}\.js$/

export const widgetEntrySchema = z
  .object({
    id: z.string().regex(WIDGET_ID),
    name: z.string().min(1).max(60),
    entry: z.string().regex(WIDGET_ENTRY),
    description: z.string().max(200).optional(),
  })
  .strict()
export type WidgetEntry = z.infer<typeof widgetEntrySchema>

export const widgetsSchema = z
  .array(widgetEntrySchema)
  .max(32)
  .refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, 'duplicate widget id')

/** 装载一个扩展的 widgets 时拿到的东西。 */
export type WidgetLoadContext = {
  extension: { id: string; version: string; network: readonly string[] }
  registry: WidgetRegistry
}

/** 登记表：装载时登记、卸载时撤销（返回的函数）。 */
export type WidgetRegistry = {
  add(definition: WidgetDefinition): () => void
}

/** 登记进表里的一个部件：扩展与部件的 id、入口相对路径、清单里声明的联网域名。 */
export type WidgetDefinition = {
  extension: string
  version: string
  id: string
  name: string
  entry: string
  network: readonly string[]
}

/** 清单类别：schema 验登记项，load 登记并返回撤销函数。 */
export type ContributionCategory<Entry, Context> = {
  readonly key: string
  readonly schema: z.ZodType<Entry>
  load(entries: Entry, context: Context): () => void
}

export const widgetsCategory: ContributionCategory<WidgetEntry[], WidgetLoadContext> = {
  key: 'widgets',
  schema: widgetsSchema,
  load(entries, { extension, registry }) {
    const undo = entries.map((entry) =>
      registry.add({
        extension: extension.id,
        version: extension.version,
        id: entry.id,
        name: entry.name,
        entry: entry.entry,
        network: extension.network,
      }),
    )
    return () => {
      // 倒着撤：后登记的先撤。
      for (const remove of undo.reverse()) remove()
    }
  },
}

/** package.json 里 katana 字段中本类别用到的两处：permissions.network 与 contributes.widgets。别的类别与字段由装载层管，这里不认也不拒。 */
export const widgetPackageSchema = z
  .object({
    name: z.string().min(1).max(214),
    version: z.string().min(1).max(64),
    katana: z
      .object({
        id: z.string().regex(WIDGET_ID),
        permissions: z.object({ network: networkSchema.optional() }).passthrough().optional(),
        contributes: z.object({ widgets: widgetsSchema.optional() }).passthrough().optional(),
      })
      .passthrough(),
  })
  .passthrough()
