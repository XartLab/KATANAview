// SPDX-License-Identifier: AGPL-3.0-only
import { checkWatch, type AlertSeries, type PriceAlert } from '@katanaview/alerts'
import { describe, expect, it } from 'vite-plus/test'
import type { WatchLine, WatchOffer } from '../../panels/kit/alerts/watch-offer'
import {
  chooseLeft,
  chooseRight,
  chooseWatchCondition,
  initialWatch,
  offerOf,
  waitsFor,
  watchFields,
} from './watch-form'

const study = (plot: string): AlertSeries => ({ kind: 'study', layer: 'l1', study: 'rsi', inputs: {}, plot })
const line = (series: AlertSeries, label: string, last: number | null, mark = false): WatchLine => ({
  series,
  label,
  last,
  mark,
})
const price = line({ kind: 'price' }, '价格', 100)
const rsi = line(study('rsi'), 'RSI 14', 63.2)
const buy = line(study('shape:arrow-up'), '均线交叉 · 向上的标记', null, true)
const offer = (more: Partial<WatchOffer>): WatchOffer => ({
  interval: 'M5',
  panel: 'w',
  lines: [rsi],
  left: 0,
  right: 'value',
  value: 70,
  ...more,
})
const save = (from: WatchOffer, form = initialWatch(from, null)) => {
  const fields = watchFields(from, form)
  expect(checkWatch(fields, fields.watch)).toBeNull()
  return fields
}

describe('建提醒窗里看图上东西的那几格', () => {
  it('默认收盘后判断；RSI 63 对 70 是上穿，对 30 是下穿', () => {
    expect(save(offer({}))).toMatchObject({
      condition: 'above',
      price: 70,
      watch: { timing: 'close', label: 'RSI 14', interval: 'M5' },
    })
    expect(save(offer({ value: 30 })).condition).toBe('below')
  })

  it('往左平移过的线只能收盘后判', () => {
    const shifted = {
      ...rsi,
      series: { kind: 'study', layer: 'm', study: 'sma', inputs: { offset: -2 }, plot: 'sma' },
    } as const
    const chosen = offer({ lines: [shifted], value: 70 })
    expect(waitsFor(chosen, { left: 0, right: 'value' })).toBe(2)
    expect(chooseWatchCondition(initialWatch(chosen, null), 'above').timing).toBe('close')
    expect(chooseRight(chosen, { ...initialWatch(chosen, null), timing: 'live' }, 'value').timing).toBe('close')
  })

  it('价格跟均线、跟画线比是穿越；跟通道比是进入；标记是出现', () => {
    expect(save(offer({ lines: [price, rsi], right: 1, value: null }))).toMatchObject({
      condition: 'cross',
      watch: { right: rsi.series, against: 'RSI 14' },
    })
    const drawn = {
      drawing: 'd',
      shape: 'level' as const,
      points: [{ time: 1, price: 1 }],
      extend: [true, true] as [boolean, boolean],
      coeffs: [],
      log: false,
    }
    expect(save(offer({ lines: [price], line: { line: drawn, label: '水平线' } }))).toMatchObject({
      condition: 'cross',
      watch: { line: drawn, against: '水平线' },
    })
    expect(
      save(
        offer({
          lines: [price],
          line: { line: { ...drawn, shape: 'box', points: [...drawn.points, { time: 2, price: 2 }] }, label: '矩形' },
        }),
      ).condition,
    ).toBe('enter')
    expect(save(offer({ lines: [buy, price] })).condition).toBe('signal')
  })

  it('换一条线：条件配不上的跟着换，数跟着填成那条线现在的值', () => {
    const from = offer({ lines: [buy, price, rsi] })
    const form = chooseLeft(from, initialWatch(from, null), 2)
    expect(save(from, form)).toMatchObject({ price: 63.2, watch: { left: rsi.series } })
    expect(save(from, form).condition).not.toBe('signal')
    // 选成跟自己比的那条，回到跟一个数比。
    const both = offer({ lines: [price, rsi], right: 1 })
    expect(chooseLeft(both, initialWatch(both, null), 1).right).toBe('value')
  })

  it('进入一段区间：上沿默认高过下沿，负数也是；跟另一条线比没有区间，退回穿越', () => {
    const from = offer({ lines: [rsi, price], value: -20 })
    const form = chooseWatchCondition(initialWatch(from, null), 'enter')
    const saved = save(from, form)
    expect(saved).toMatchObject({ condition: 'enter', price: -20 })
    expect(saved.upper!).toBeGreaterThan(-20)
    expect(chooseRight(from, form, 1).condition).toBe('cross')
  })

  it('编辑已有的：从存着的拼回来，原样存回去不变', () => {
    const from = offer({ lines: [price, rsi], right: 1 })
    const fields = watchFields(from, { ...initialWatch(from, null), condition: 'below', timing: 'live' })
    const alert = { ...fields, watch: { ...fields.watch, orphan: false } } as unknown as PriceAlert
    const again = offerOf(alert)!
    expect(watchFields(again, initialWatch(again, alert))).toEqual(fields)
  })
})
