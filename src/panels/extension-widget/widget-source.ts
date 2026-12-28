// SPDX-License-Identifier: AGPL-3.0-only
import { newRealmLabel, pagePath, widgetListingSchema, type WidgetListing } from '@katana/widget-sdk'
import type { ServiceEndpoint } from '../../connections/service/local-service'

// 扩展部件从本机服务的登记表取（GET /widgets，决策记录 0053）：登记表里有哪些部件、入口文件的哈希、包声明的联网域名。
// 页面与入口脚本由服务出在 `w-<随机>.localhost:<端口>` 这个子域名下，每个 realm 一个，浏览器按站点分进程。

// 用部件包自己那份 zod 的 .array()：应用和部件包装的 zod 版本不同，两份的类型不能混着用。
const listingsSchema = widgetListingSchema.array()

export type LocatedWidget = { listing: WidgetListing; src: string }

/** 部件页的地址：端口取本机服务的端口，子域名每个 realm 一个新的随机标签。 */
export function widgetPageUrl(port: string, listing: WidgetListing, label: string = newRealmLabel()): string {
  return `http://${label}.localhost:${port}${pagePath(listing.pack, listing.id, listing.hash)}`
}

export async function locateWidget(
  pack: string,
  widget: string,
  at: ServiceEndpoint,
  signal: AbortSignal,
): Promise<LocatedWidget> {
  const response = await fetch(`${at.url}/widgets`, { headers: { Authorization: `Bearer ${at.token}` }, signal })
  if (!response.ok) throw new Error(`取不到扩展部件列表（HTTP ${response.status}）`)
  const parsed = listingsSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) throw new Error('扩展部件列表的格式不对')
  const listing = parsed.data.find((row) => row.pack === pack && row.id === widget)
  if (!listing) throw new Error(`没有装扩展 ${pack} 的部件 ${widget}`)
  return { listing, src: widgetPageUrl(new URL(at.url).port, listing) }
}
