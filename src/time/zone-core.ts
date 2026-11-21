// SPDX-License-Identifier: AGPL-3.0-only
// 显示时区的数据部分（类型、默认值、解析）。不碰 Lingui：画图 Worker 的 time/current 只用到这里，不经 zone.ts 的标签。
import { isValidTimeZone, type TimeZoneMode } from '@katanaview/chart'

/** 'local' 跟电脑一致，'utc'，或 IANA 时区名（Asia/Shanghai）。 */
export type DisplayZone = TimeZoneMode

/** 用户 2026-10-17 定的默认值：本地（所有面板一个钟，跟电脑一致）。 */
export const DEFAULT_DISPLAY_ZONE: DisplayZone = 'local'

/** 值 → 显示时区；不是个认得的时区是 null。IANA 名换成浏览器认的规范写法，UTC 的各种别名归到 'utc'。 */
export function parseDisplayZone(value: unknown): DisplayZone | null {
  if (typeof value !== 'string') return null
  if (value === 'local' || value === 'utc') return value
  if (!isValidTimeZone(value)) return null
  const canonical = new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone
  return canonical === 'UTC' || canonical === 'Etc/UTC' ? 'utc' : canonical
}

/** 存档里读出来的值 → 显示时区；不认识的回默认（旧存档里没有这一项也走这里，不写迁移）。 */
export const decodeDisplayZone = (value: unknown): DisplayZone => parseDisplayZone(value) ?? DEFAULT_DISPLAY_ZONE

// 格式器只建一次：绘图层每次读时区都问一遍，每次新建一个会随面板数线性变慢（#1418）。进程里系统时区改了要刷新页面才跟上。
let localFormatter: Intl.DateTimeFormat | undefined

/** 这台电脑的 IANA 时区名（'本地'指的就是它）。 */
export const localZoneName = (): string => (localFormatter ??= new Intl.DateTimeFormat()).resolvedOptions().timeZone

/** 显示时区对应的 IANA 名：'local' 换成这台电脑的，'utc' 是 UTC。要把显示时区交给别处（本机服务、Intl）时用。 */
export const ianaZoneName = (zone: DisplayZone): string =>
  zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone
