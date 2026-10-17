// SPDX-License-Identifier: AGPL-3.0-only
// 时刻怎么写给人看（#253）：图表的时间轴有「本地 / UTC」的时区设置（chartSpec 的 timezone），回放控制条的读数、回放交易面板里的时刻
// 都照它写，两边才对得上。本地是浏览器的本地时间，UTC 就是 UTC。

export type Zone = 'local' | 'utc'
export const ZONE_NAME: Record<Zone, string> = { local: '本地', utc: 'UTC' }

const pad = (value: number) => String(value).padStart(2, '0')

/** YYYY-MM-DD HH:MM:SS，按 zone 取年月日时分秒。 */
export function formatZoned(time: number, zone: Zone): string {
  const date = new Date(time)
  const [year, month, day, hour, minute, second] =
    zone === 'utc'
      ? [
          date.getUTCFullYear(),
          date.getUTCMonth(),
          date.getUTCDate(),
          date.getUTCHours(),
          date.getUTCMinutes(),
          date.getUTCSeconds(),
        ]
      : [date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
  return `${year}-${pad(month + 1)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}`
}
