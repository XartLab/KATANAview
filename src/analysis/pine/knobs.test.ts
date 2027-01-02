// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findKnobs, spotsOf, turnKnobs } from './knobs'

const SOURCE = `//@version=6
strategy("均线 9", overlay=true, initial_capital=10000)
// f = ta.ema(close, 99)
f = ta.ema(close, 9)
var float s = ta.ema(close, 21)
r = ta.rsi(close[3], 14)
if ta.crossover(f, s) and r < 70
    strategy.entry("多 5", strategy.long, qty=2)
b = ta.stdev(close, 20) * 2.0
`

describe('能拧的数', () => {
  it('ta. 函数里和大于小于号后面的数能拧，声明、注释、字符串、下标、数量不碰', () => {
    const knobs = findKnobs(SOURCE, [], {})
    expect(knobs.map(({ name, value }) => [name, value])).toEqual([
      ['f', 9],
      ['s', 21],
      ['r', 14],
      ['70', 70],
      ['b', 20],
    ])
  })

  it('换两个数，别处一个字不动；换完再找，次序和名字不变', () => {
    const [f, s] = findKnobs(SOURCE, [], {})
    const { source } = turnKnobs(SOURCE, {}, [
      [f!, 12],
      [s!, 105],
    ])
    expect(source).toBe(
      SOURCE.replace('\nf = ta.ema(close, 9)', '\nf = ta.ema(close, 12)').replace('close, 21', 'close, 105'),
    )
    expect(findKnobs(source, [], {}).map((knob) => knob.id)).toEqual(['#0', '#1', '#2', '#3', '#4'])
  })

  it('脚本声明的参数排在前面，用图上现在的值，带选项的不拧', () => {
    const input = { id: 'i0', title: '快线', kind: 'int', default: 9, min: 1, max: null, step: null, options: null }
    const schema = [input, { ...input, id: 'i1', options: [1, 2] }, { ...input, id: 'i2', kind: 'bool', default: true }]
    const knobs = findKnobs('x = ta.sma(close, 5)', schema as never, { i0: 12 })
    expect(knobs.map(({ id, value, min }) => [id, value, min])).toEqual([
      ['i0', 12, 1],
      ['#0', 5, 1],
    ])
    expect(turnKnobs('x', { i0: 12, z: true }, [[knobs[0]!, 15]])).toEqual({ source: 'x', inputs: { i0: 15, z: true } })
  })

  it('在源码里认得出这几个数；参数指它的默认值，声明对不上就不标', () => {
    const source = 'fast = input.int(9, "快线")\nslow = input(defval=21)\n// input.int(5)\ns = ta.sma(close, 30)'
    const input = { id: 'i0', title: '快线', kind: 'int', default: 9, min: 1, max: null, step: null, options: null }
    const schema = [input, { ...input, id: 'i1', default: 21 }] as never
    const knobs = findKnobs(source, schema, {})
    const text = spotsOf(source, schema, knobs).map((spot) => spot && source.slice(spot.start, spot.end))
    expect(text).toEqual(['9', '21', '30'])
    expect(spotsOf(source, [input] as never, knobs.slice(0, 1))).toEqual([null])
  })

  it('默认值写成算式、或跟声明的对不上，就不给点，别的照给', () => {
    const source = 'a = input.int(60 * 24, "一天")\nb = input.int(9)\nc = input.int(7)'
    const input = { id: 'i0', title: '', kind: 'int', default: 1440, min: 1, max: null, step: null, options: null }
    const schema = [input, { ...input, id: 'i1', default: 9 }, { ...input, id: 'i2', default: 8 }] as never
    const knobs = findKnobs(source, schema, {}).filter(({ kind }) => kind === 'input')
    const text = spotsOf(source, schema, knobs).map((spot) => spot && source.slice(spot.start, spot.end))
    expect(text).toEqual([null, '9', null])
  })
})
