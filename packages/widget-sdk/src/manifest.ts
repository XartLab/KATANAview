// SPDX-License-Identifier: MIT
import { z } from 'zod/v4'

// 清单里的 contributes.widgets（规格 #2056 第 10 条）：代码部件是扩展包里唯一能带 JS 的一类。
// 这个文件不碰 DOM、只依赖 zod（v4）：本机服务的 `widgets` 类别（packages/service/src/widgets/）直接用这里的 schema，清单的写法只有这一份。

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
  .min(1)
  .max(32)
  .refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, 'duplicate widget id')

/** 内容哈希：sha256 的 64 位小写十六进制。 */
export const CONTENT_HASH = /^[0-9a-f]{64}$/

/** 登记表里一个部件在 GET /widgets 里的样子：前端据此拼页面地址（哈希在路径里，内容变了地址就变）。 */
export const widgetListingSchema = z
  .object({
    pack: z.string().min(1).max(100),
    id: z.string().regex(WIDGET_ID),
    name: z.string().min(1).max(60),
    description: z.string().max(200).optional(),
    entry: z.string().regex(WIDGET_ENTRY),
    hash: z.string().regex(CONTENT_HASH),
    /** 包声明的联网域名：页面的 connect-src 只开这些；空就是不能联网。 */
    network: networkSchema,
    version: z.string().min(1).max(64),
  })
  .strict()
export type WidgetListing = z.infer<typeof widgetListingSchema>
