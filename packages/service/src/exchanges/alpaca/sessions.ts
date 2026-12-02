// SPDX-License-Identifier: AGPL-3.0-only
// 交易时段（数据集 us.sessions，#1995）：Alpaca 的 calendar 接口给每个交易日的常规时段（open、close，HH:MM）与扩展时段
// （session_open、session_close，HHMM，通常 0400 到 2000），clock 接口给「现在」（服务器时间，asOf 用它：不信本机时钟）。
// 时间都是美东当地时间的文字，不换成毫秒：夏令时的换算由用到它的一侧按 America/New_York 做。
// calendar 的查询参数名 start、end 是照 Alpaca 通用的写法，这次没读到 calendar 页的参数正文，待核对（响应字段读到了，endpoints.ts 的出处）。

import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { AlpacaError, type RestClient } from './rest.ts'

type CalendarDay = {
  date?: unknown
  open?: unknown
  close?: unknown
  session_open?: unknown
  session_close?: unknown
}

const hhmm = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const colon = /^(\d{2}):(\d{2})$/.exec(value)
  if (colon) return value
  const plain = /^(\d{2})(\d{2})$/.exec(value)
  return plain ? `${plain[1]}:${plain[2]}` : null
}

const DAY = 86_400_000
/** 美东日期（YYYY-MM-DD，en-CA 的写法）：盘后到晚上 8 点，UTC 已经是第二天，不能用 UTC 日期。 */
const ET_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })

export function createSessions(rest: RestClient, now: () => number = Date.now) {
  return {
    /** 取 [from, to] 里的交易日（YYYY-MM-DD，美东）；不给从今天起往后两周。 */
    async table(params: { from?: string; to?: string }, signal: AbortSignal): Promise<DatasetTable> {
      const clock = (await rest.get('trading', '/v2/clock', {}, signal)) as { timestamp?: unknown }
      const stamp = typeof clock.timestamp === 'string' ? Date.parse(clock.timestamp) : NaN
      const asOf = Number.isFinite(stamp) ? stamp : now()
      const from = params.from ?? ET_DATE.format(asOf)
      const to = params.to ?? ET_DATE.format(asOf + 14 * DAY)
      const body = await rest.get('trading', '/v2/calendar', { start: from, end: to }, signal)
      if (!Array.isArray(body)) throw new AlpacaError('format', 'Alpaca 的 calendar 不是数组')
      const rows = (body as CalendarDay[]).flatMap((day) => {
        const date = typeof day.date === 'string' ? day.date : null
        const open = hhmm(day.open)
        const close = hhmm(day.close)
        const preOpen = hhmm(day.session_open)
        const postClose = hhmm(day.session_close)
        return date && open && close && preOpen && postClose ? [{ date, preOpen, open, close, postClose }] : []
      })
      if (rows.length < body.length)
        throw new WireError('source_error', 'Alpaca 的 calendar 有几行读不懂', {
          code: 'format_changed',
          text: 'Alpaca calendar rows are not in the documented shape',
        })
      return {
        dataset: 'us.sessions',
        asOf,
        availableAt: asOf,
        source: { provider: 'alpaca', fallback: false },
        rows,
      }
    },
  }
}
