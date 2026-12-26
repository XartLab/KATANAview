// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import type { FlowClient } from '../../kit/paint/flow-client'
import type { SeriesEvent } from '../../kit/order/trade-series'
import { attachTradeBars, progressNote, type ChartStatus } from './trade-feed'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const bar = (time: number): Bar => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1 })

describe('非时间柱接到图上：还差多少收柱（#110）', () => {
  it('写法：笔、量（按币）、跳；不知道时不写', () => {
    expect(progressNote({ unit: 'trades', left: 12 })).toBe('还差 12 笔')
    expect(progressNote({ unit: 'ticks', left: 3 })).toBe('还差 3 跳')
    expect(progressNote({ unit: 'volume', left: 0.5321 })).toBe('还差 0.532')
    expect(progressNote({ unit: 'delta', left: 12.5 })).toBe('还差 12.50')
    expect(progressNote(null)).toBeNull()
  })

  it('整份与实时更新都把还差多少写到现价标签的第二行；没变不重写，断开时擦掉', () => {
    let emit: (event: SeriesEvent) => void = () => {}
    const client: FlowClient = {
      open: (_init, onEvent) => {
        emit = onEvent
        return () => {}
      },
    }
    const notes: (string | null)[] = []
    const chart = {
      mainSeries: () => ({ setData() {}, prependData: () => 0, update() {}, pop() {} }),
      applyOptions(patch: { lastPrice: { note: string | null } }) {
        notes.push(patch.lastPrice.note)
      },
    }
    const detach = attachTradeBars(
      chart,
      client,
      { source: 'sim', symbol: 'X', rule: { type: 'tick', trades: 5 }, tickSize: 1, days: 1, since: null },
      () => {},
    )
    emit({ type: 'bars', bars: [bar(0)], progress: { unit: 'trades', left: 4 } })
    emit({ type: 'update', from: 0, bars: [bar(0)], progress: { unit: 'trades', left: 4 } })
    emit({ type: 'update', from: 0, bars: [bar(0)], progress: { unit: 'trades', left: 3 } })
    emit({ type: 'update', from: 0, bars: [bar(0)], progress: null })
    expect(notes).toEqual(['还差 4 笔', '还差 3 笔', null])
    emit({ type: 'update', from: 1, bars: [bar(1)], progress: { unit: 'trades', left: 4 } })
    detach()
    expect(notes.at(-1)).toBeNull()
  })

  it('更新从收完的柱起时，每一根都换到自己的位置，不都落在最后一根上', () => {
    let emit: (event: SeriesEvent) => void = () => {}
    const client: FlowClient = {
      open: (_init, onEvent) => {
        emit = onEvent
        return () => {}
      },
    }
    const calls: unknown[][] = []
    let state = ''
    const chart = {
      mainSeries: () => ({
        setData() {},
        prependData: () => 0,
        update: (item: Bar, ...how: unknown[]) => void calls.push([item.time, ...how]),
        pop: (count: number) => void calls.push(['pop', count]),
      }),
      applyOptions() {},
    }
    attachTradeBars(
      chart,
      client,
      { source: 'sim', symbol: 'X', rule: { type: 'tick', trades: 2 }, tickSize: 1, days: 1, since: null },
      (status) => (state = status.state),
    )
    emit({ type: 'bars', bars: [bar(0), bar(1), bar(2)], progress: null })
    emit({ type: 'update', from: 1, bars: [bar(1), bar(2), bar(3)], progress: null })
    expect(calls).toEqual([
      [1, 'replace', 1],
      [2, 'replace', 0],
      [3, 'append'],
    ])
    // 柱变少：先拿掉多出来的，再换剩下的；一根都没有要换的也要拿。
    calls.length = 0
    emit({ type: 'update', from: 1, bars: [bar(1)], progress: null })
    emit({ type: 'update', from: 1, bars: [], progress: null })
    expect(calls).toEqual([
      ['pop', 2],
      [1, 'replace', 0],
      ['pop', 1],
    ])
    // 一根都不剩是空图；左边有更早的几天时不是。
    emit({ type: 'update', from: 0, bars: [], progress: null })
    expect(state).toBe('empty')
    emit({ type: 'update', from: 0, bars: [bar(1)], progress: null })
    expect(state).toBe('ready')
    emit({ type: 'older', bars: [bar(0)] })
    emit({ type: 'update', from: 0, bars: [], progress: null })
    expect(state).toBe('ready')
  })

  it('存着的逐笔还在往回补：写补到哪儿，不叠「正在补」；第一份空着也不算没数据，更早的接上就出图', () => {
    let emit: (event: SeriesEvent) => void = () => {}
    const client: FlowClient = { open: (_init, onEvent) => ((emit = onEvent), () => {}) }
    const chart = {
      mainSeries: () => ({ setData() {}, prependData: () => 0, update() {}, pop() {} }),
      applyOptions() {},
    }
    const reports: ChartStatus[] = []
    attachTradeBars(
      chart,
      client,
      { source: 'okx', symbol: 'X', rule: { type: 'time', ms: 60_000 }, tickSize: 1, days: 1, since: null },
      (status) => reports.push(status),
    )
    const coverage = { at: 10, from: 5, filling: true, ended: false, lost: [] }
    emit({ type: 'bars', bars: [], progress: null })
    emit({ type: 'coverage', coverage })
    emit({ type: 'building', day: 1, done: 0 })
    expect(reports.at(-1)).toMatchObject({ recorded: coverage, loadingHistory: false })
    emit({ type: 'older', bars: [bar(0)] })
    expect(reports.at(-1)!.state).toBe('ready')
  })
})
