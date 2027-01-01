// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { beijingDate } from '../../analysis/rps-card'
import { intradayPoints } from '../../analysis/stock-rail-model'
import { ashareUpDown } from '../../styles/appearance'
import { usePanelHost } from '../kit/host'
import { moveOf } from './theme-text'
import { type BoardTable, useBoardDataset } from './use-board-dataset'

export const MASTHEAD_INDICES = ['000001.XSHG', '399001.XSHE', '399006.XSHE'] as const

const W = 54
const H = 18
/** 一天 241 个点画在 54 像素里：隔几分钟取一个，线不糊成一团。 */
const EVERY = 4

/** 一条小走势：横轴是一整天，没走到的留空；纵轴从最低到最高，昨收那条虚线一定在里面。 */
export function indexPath(values: readonly (number | null)[]): { path: string; zero: string } {
  const known = values.flatMap((value) => value ?? [])
  const low = Math.min(0, ...known)
  const high = Math.max(0, ...known)
  const y = (value: number) => (H - 1 - ((value - low) / (high - low || 1)) * (H - 2)).toFixed(1)
  const path = values
    .map((value, at) => ({ value, at }))
    .filter(({ value, at }) => value !== null && (at % EVERY === 0 || at === values.length - 1))
    .map(({ value, at }, order) => `${order === 0 ? 'M' : 'L'}${((at / 240) * W).toFixed(1)} ${y(value!)}`)
    .join('')
  return { path, zero: y(0) }
}

/** 工具条上的三个指数：涨跌幅取看的那天的，走势只有最近一个交易日有。 */
export function useIndexLines(tradeDate: string) {
  const dated = useMemo((): Record<string, string> => (tradeDate ? { date: tradeDate } : {}), [tradeDate])
  const none = useMemo(() => ({}), [])
  const quotes = useBoardDataset('cn.indices', dated)
  const minutes = useBoardDataset('cn.intraday', none)
  const updown = useSelector(usePanelHost().store, (state) => ashareUpDown(state.prefs.appearance.updownChoice))
  return useMemo(() => indexLines(tradeDate, quotes, minutes, updown), [quotes, minutes, tradeDate, updown])
}

export function indexLines(
  tradeDate: string,
  quotes: BoardTable,
  minutes: BoardTable,
  updown: ReturnType<typeof ashareUpDown>,
) {
  const day = tradeDate || (minutes.status === 'ready' ? beijingDate(minutes.asOf) : '')
  const lines = MASTHEAD_INDICES.map((symbol) => {
    const row = quotes.status === 'ready' ? quotes.rows.find((item) => item.symbol === symbol) : undefined
    const change = typeof row?.changePercent === 'number' ? row.changePercent : null
    const points = minutes.status === 'ready' ? intradayPoints(minutes.rows, symbol, day) : []
    const move = moveOf(change)
    return {
      symbol,
      text: change === null ? null : move.text,
      tone: move.tone,
      last: typeof row?.last === 'number' ? row.last.toFixed(2) : null,
      updown,
      ...(points.length > 0 ? indexPath(points.map((point) => point.value)) : { path: '', zero: '0' }),
    }
  })
  return {
    lines,
    quotesStopped: quotes.status === 'ready' && !!quotes.stopped,
    minutesStopped: minutes.status === 'ready' && !!minutes.stopped && lines.some((line) => line.path !== ''),
  }
}
